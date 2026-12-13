import crypto from 'crypto';
import { HttpError } from '../core/httpError';

/**
 * Background processing for uploaded videos.
 *
 * Turning an upload into a published video (probe → transcode → poster → storage → database) can take a minute or
 * more for a big file. Doing that inside the HTTP request that carried the upload meant the request stayed open the
 * whole time: a proxy that cuts long requests made the upload "fail" even though it had worked, and the app showed
 * "processing" with nothing to tell it when to stop. Now the request ends as soon as the file has arrived; the work
 * runs here, the app asks for progress every second or two, and every ending — done, failed, or timed out — is
 * reported explicitly.
 *
 * Jobs live in memory (one backend process). If the server restarts mid-job the app is told the job is gone and offers
 * to retry; the idempotency key (Video.uploadKey) guarantees a retry can never post the same video twice.
 */
export type JobStatus = 'queued' | 'processing' | 'done' | 'error';

export interface JobError {
  status: number;
  message: string;
  code?: string;
  details?: Record<string, unknown>;
}

export interface Job {
  id: string;
  owner: string;
  key: string | null;
  status: JobStatus;
  /** What it is doing right now, in words the app can show. */
  stage: string;
  /** 0–100 across the whole job. */
  progress: number;
  result: unknown;
  error: JobError | null;
  createdAt: number;
  updatedAt: number;
}

export interface JobControl {
  setStage(stage: string, progress?: number): void;
  setProgress(progress: number): void;
}

const jobs = new Map<string, Job>();
const byKey = new Map<string, string>();
const waiting: Array<() => void> = [];
let running = 0;

const MAX_PARALLEL = Math.max(1, Number(process.env.TRANSCODE_CONCURRENCY) || 2);
const KEEP_FINISHED_MS = 2 * 60 * 60 * 1000;
/** A job that has not moved for this long is declared failed rather than left spinning. */
const STALL_LIMIT_MS = Number(process.env.JOB_STALL_MS) || 10 * 60 * 1000;

function toJobError(err: unknown): JobError {
  if (err instanceof HttpError) return { status: err.status, message: err.message, code: err.code, details: err.details };
  console.error('Video job failed:', err);
  return { status: 500, message: 'Something went wrong while processing this video. Please try again.' };
}

export function startJob(owner: string, key: string | null, run: (ctl: JobControl) => Promise<unknown>): Job {
  if (key) {
    const existingId = byKey.get(`${owner}:${key}`);
    const existing = existingId ? jobs.get(existingId) : undefined;
    // The same upload asked for again: hand back the job already running (or finished) instead of starting a second.
    if (existing && existing.status !== 'error') return existing;
  }
  const job: Job = {
    id: crypto.randomBytes(12).toString('hex'),
    owner,
    key,
    status: 'queued',
    stage: 'Waiting for a free slot',
    progress: 0,
    result: null,
    error: null,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  jobs.set(job.id, job);
  if (key) byKey.set(`${owner}:${key}`, job.id);

  const ctl: JobControl = {
    setStage(stage, progress) {
      job.stage = stage;
      if (typeof progress === 'number') job.progress = Math.max(job.progress, Math.min(99, Math.round(progress)));
      job.updatedAt = Date.now();
    },
    setProgress(progress) {
      job.progress = Math.max(job.progress, Math.min(99, Math.round(progress)));
      job.updatedAt = Date.now();
    },
  };

  const go = () => {
    running++;
    job.status = 'processing';
    job.stage = 'Starting';
    job.updatedAt = Date.now();
    run(ctl)
      .then((result) => {
        if (job.status === 'error') return; // the stall watchdog already gave up on it
        job.result = result;
        job.status = 'done';
        job.stage = 'Done';
        job.progress = 100;
      })
      .catch((err) => {
        if (job.status === 'error') return;
        job.error = toJobError(err);
        job.status = 'error';
        job.stage = 'Failed';
      })
      .finally(() => {
        job.updatedAt = Date.now();
        running--;
        waiting.shift()?.();
      });
  };

  if (running < MAX_PARALLEL) go();
  else waiting.push(go);
  return job;
}

/** The job started earlier for this upload, if there is one that has not failed. */
export function jobByKey(owner: string, key: string): Job | null {
  const id = byKey.get(`${owner}:${key}`);
  const job = id ? jobs.get(id) : undefined;
  return job && job.status !== 'error' ? job : null;
}

export function getJob(id: string, owner: string): Job | null {
  const job = jobs.get(id);
  return job && job.owner === owner ? job : null;
}

/** How many jobs are ahead of this one, for the "waiting" message. */
export function queuePosition(job: Job): number {
  if (job.status !== 'queued') return 0;
  const queued = [...jobs.values()].filter((j) => j.status === 'queued').sort((a, b) => a.createdAt - b.createdAt);
  return queued.findIndex((j) => j.id === job.id) + 1;
}

/** Fails jobs that stopped moving and forgets old finished ones. */
export function startJobJanitor(): void {
  setInterval(() => {
    const now = Date.now();
    for (const [id, job] of jobs) {
      if (job.status === 'processing' && now - job.updatedAt > STALL_LIMIT_MS) {
        job.status = 'error';
        job.stage = 'Failed';
        job.error = { status: 504, message: 'Processing this video took too long and was stopped. Try a shorter or smaller clip.', code: 'PROCESSING_TIMEOUT' };
        job.updatedAt = now;
      }
      if ((job.status === 'done' || job.status === 'error') && now - job.updatedAt > KEEP_FINISHED_MS) {
        jobs.delete(id);
        if (job.key) byKey.delete(`${job.owner}:${job.key}`);
      }
    }
  }, 30_000).unref();
}
