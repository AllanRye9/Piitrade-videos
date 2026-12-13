import { useSyncExternalStore } from 'react';
import { ApiError, AudioUpload, LocalFile, TrimRange, api } from '../api';
import type { Video } from '../types';
import { MAX_VIDEO_SECONDS } from '../config';
import { CutSource, cutOnPhone, discardCut } from '../lib/deviceCut';

/**
 * Uploads run here, not inside the upload popup: the popup hands over the
 * file and closes at once, and <UploadStatus /> shows live progress while
 * the person keeps watching.
 */
export type UploadPhase = 'idle' | 'uploading' | 'processing' | 'done' | 'error';

/** Enough of the popup's state to reopen it after a "too long" rejection. */
export interface UploadDraft {
  file: LocalFile;
  uri: string;
  duration: number | null;
  title: string;
  description: string;
}

export interface UploadParams {
  file: LocalFile;
  title: string;
  description: string;
  trim: TrimRange | null;
  /** Editor settings (see lib/editModel.ts); null for a plain upload or trim. */
  edits?: Record<string, unknown> | null;
  audio: AudioUpload | null;
  draft: UploadDraft;
  /** When set, this section is cut out of `file` on the phone first and only the cut clip is uploaded (`trim` is then null and `edits` already counts from the clip's start). */
  cut?: { source: CutSource; start: number; end: number };
}

export interface UploadState {
  phase: UploadPhase;
  progress: number;
  title: string;
  error: string | null;
  /** What the server is doing right now, shown under the title while processing. */
  stage: string;
  /** Set when the server measured a longer clip than the phone reported. */
  tooLongDraft: UploadDraft | null;
  video: Video | null;
}

const IDLE: UploadState = { phase: 'idle', progress: 0, title: '', error: null, stage: '', tooLongDraft: null, video: null };

let state: UploadState = IDLE;
let lastParams: UploadParams | null = null;
let lastKey: string | null = null;
/** The clip already cut for the current upload, so a retry doesn't cut it again. */
let cutClip: LocalFile | null = null;

/** Unique per upload attempt (not a secret — it only de-duplicates retries). */
function newUploadKey(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 12)}`;
}
const listeners = new Set<() => void>();

function set(patch: Partial<UploadState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function startUpload(params: UploadParams, onDone?: (v: Video) => void, key?: string): void {
  if (state.phase === 'uploading' || state.phase === 'processing') return;
  // A different upload (not a retry of the same one) must never reuse the clip cut for an earlier attempt — e.g. after a
  // "too long" rejection the person picks another section, and that new section has to be cut afresh.
  if (params !== lastParams) {
    discardCut(cutClip);
    cutClip = null;
  }
  lastParams = params;
  lastKey = key ?? newUploadKey();
  set({ ...IDLE, phase: 'uploading', title: params.title });
  const fail = (err: unknown) => {
    if (err instanceof ApiError && err.code === 'VIDEO_TOO_LONG' && err.duration) {
      set({
        phase: 'error',
        error: `This video is ${Math.round(err.duration)}s — the limit is ${MAX_VIDEO_SECONDS}s. Choose which part to post.`,
        tooLongDraft: { ...params.draft, duration: err.duration },
      });
      return;
    }
    set({ phase: 'error', error: err instanceof Error ? err.message : 'Upload failed' });
  };
  // Cut on the phone first (when asked to): the long original never leaves the phone.
  const prepare = async (): Promise<LocalFile> => {
    if (!params.cut) return params.file;
    if (cutClip) return cutClip;
    set({ stage: 'cutting', progress: 0 });
    cutClip = await cutOnPhone(params.cut.source, params.cut.start, params.cut.end);
    return cutClip;
  };
  prepare()
    .then((file) =>
      api.uploadVideo(file, params.title, params.description, (pct, info) => set({ progress: pct, phase: info?.phase ?? (pct >= 100 ? 'processing' : 'uploading'), stage: info?.stage ?? '' }), params.cut ? null : params.trim, params.audio, lastKey ?? undefined, undefined, params.edits)
    )
    .then((res) => {
      lastParams = null;
      lastKey = null;
      discardCut(cutClip);
      cutClip = null;
      set({ phase: 'done', progress: 100, video: res.video });
      onDone?.(res.video);
    })
    .catch(fail);
}

export function retryUpload(): void {
  if (state.phase !== 'error' || !lastParams || state.tooLongDraft) return;
  startUpload(lastParams, undefined, lastKey ?? undefined); // same key → no duplicate if the first attempt actually landed
}

export function dismissUpload(): void {
  if (state.phase === 'uploading' || state.phase === 'processing') return;
  lastParams = null;
  lastKey = null;
  discardCut(cutClip);
  cutClip = null;
  set(IDLE);
}

export function isUploadBusy(): boolean {
  return state.phase === 'uploading' || state.phase === 'processing';
}

export function useUploadState(): UploadState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => {
        listeners.delete(l);
      };
    },
    () => state
  );
}
