import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import path from 'path';
import { randomUUID as uuid } from 'crypto';
import { requireAccount } from '../middleware/requireAccount';
import { uploadLimiter } from '../middleware/rateLimit';
import { ACCEPTED_AUDIO_EXTENSIONS, ACCEPTED_VIDEO_EXTENSIONS, MAX_VIDEO_UPLOAD_BYTES, uploadVideoWithAudio } from '../middleware/upload';
import { MAX_AUDIO_BYTES } from '../lib/video/audioMix';
import { VIDEOS_DIR } from '../paths';
import { HttpError } from '../lib/core/httpError';
import { assemble, createStage, discardStage, loadStage, receivedChunks, writeChunk } from '../lib/uploads/staging';
import { getJob, jobByKey, queuePosition, startJob } from '../lib/video/jobs';
import { getSessionId, produceVideo, videoAlreadyUploaded } from './videos';

/**
 * Resumable upload + background processing for videos (see lib/uploads/staging.ts and lib/video/jobs.ts).
 *
 *   POST   /api/videos/uploads                     start: { fileName, size, kind: 'video' | 'audio' } → { uploadId, chunkSize, totalChunks }
 *   GET    /api/videos/uploads/:id                 which pieces have arrived (to resume)
 *   PUT    /api/videos/uploads/:id/chunks/:index   one piece, raw bytes
 *   DELETE /api/videos/uploads/:id                 cancel
 *   POST   /api/videos/jobs                        finish: JSON { videoUploadId, audioUploadId?, title, … } OR the old multipart form → 202 { jobId }
 *   GET    /api/videos/jobs/:id                    progress → { status, stage, progress, video?, error? }
 */
const router = Router();
const noStore = (res: Response) => res.set('Cache-Control', 'no-store');

// Starting a video upload counts against the hourly upload limit; the audio that goes with it does not count twice.
const limitVideoStarts = (req: Request, res: Response, next: NextFunction) => (req.body?.kind === 'audio' ? next() : uploadLimiter(req, res, next));

router.post('/uploads', requireAccount, limitVideoStarts, async (req: Request, res: Response) => {
  const kind = req.body?.kind === 'audio' ? 'audio' : 'video';
  const meta = createStage({
    owner: getSessionId(req),
    kind,
    fileName: String(req.body?.fileName || ''),
    size: Number(req.body?.size),
    maxBytes: kind === 'audio' ? MAX_AUDIO_BYTES : MAX_VIDEO_UPLOAD_BYTES,
    allowedExtensions: kind === 'audio' ? ACCEPTED_AUDIO_EXTENSIONS : ACCEPTED_VIDEO_EXTENSIONS,
  });
  noStore(res).status(201).json({ uploadId: meta.id, chunkSize: meta.chunkSize, totalChunks: meta.totalChunks });
});

router.get('/uploads/:id', requireAccount, async (req: Request, res: Response) => {
  const meta = loadStage(req.params.id, getSessionId(req));
  noStore(res).json({ uploadId: meta.id, size: meta.size, chunkSize: meta.chunkSize, totalChunks: meta.totalChunks, received: receivedChunks(meta) });
});

router.put('/uploads/:id/chunks/:index', requireAccount, async (req: Request, res: Response) => {
  const meta = loadStage(req.params.id, getSessionId(req));
  await writeChunk(meta, Number(req.params.index), req);
  noStore(res).json({ ok: true, index: Number(req.params.index) });
});

router.delete('/uploads/:id', requireAccount, async (req: Request, res: Response) => {
  const meta = loadStage(req.params.id, getSessionId(req));
  discardStage(meta.id);
  res.status(204).end();
});

const withMultipart = (req: Request, res: Response, next: NextFunction) => (req.is('multipart/form-data') ? uploadVideoWithAudio(req, res, next) : next());
const limitMultipart = (req: Request, res: Response, next: NextFunction) => (req.is('multipart/form-data') ? uploadLimiter(req, res, next) : next());

type Files = { [field: string]: Express.Multer.File[] };

/** Turns the JSON "finish" body into the same fields the multipart form carried, so one processing path serves both. */
function formFields(body: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...body };
  if (body.products !== undefined && typeof body.products !== 'string') out.products = JSON.stringify(body.products);
  return out;
}

function fileFor(fieldname: 'video' | 'audio', filePath: string, originalname: string, size: number): Express.Multer.File {
  return { fieldname, originalname, encoding: '7bit', mimetype: fieldname === 'audio' ? 'audio/*' : 'video/*', destination: path.dirname(filePath), filename: path.basename(filePath), path: filePath, size } as Express.Multer.File;
}

router.post('/jobs', requireAccount, limitMultipart, withMultipart, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const isForm = !!req.is('multipart/form-data');
  const body = (req.body || {}) as Record<string, unknown>;
  const videoUploadId = isForm ? '' : String(body.videoUploadId || '');
  const audioUploadId = isForm ? '' : String(body.audioUploadId || '');
  const key = (isForm ? String(req.header('x-idempotency-key') || '') : videoUploadId).trim().slice(0, 64) || null;

  const dropFormFiles = () => {
    for (const f of Object.values((req.files || {}) as Files).flat()) if (f && fs.existsSync(f.path)) fs.unlinkSync(f.path);
  };

  // Asked for again (a retry after the answer was lost): hand back what is already running or already published.
  if (key) {
    const running = jobByKey(sessionId, key);
    if (running) {
      dropFormFiles();
      noStore(res).status(202).json({ jobId: running.id });
      return;
    }
    const done = await videoAlreadyUploaded(sessionId, key);
    if (done) {
      dropFormFiles();
      noStore(res).status(200).json({ jobId: null, status: 'done', ...done });
      return;
    }
  }

  let files: Files;
  let assembleLater: (() => Promise<Files>) | null = null;
  if (isForm) {
    files = (req.files || {}) as Files;
    if (!files.video?.[0]) throw new HttpError(400, 'No video file uploaded');
  } else {
    if (!videoUploadId) throw new HttpError(400, 'videoUploadId is required');
    const videoMeta = loadStage(videoUploadId, sessionId, 'video');
    const audioMeta = audioUploadId ? loadStage(audioUploadId, sessionId, 'audio') : null;
    assembleLater = async () => {
      const out: Files = {};
      const videoPath = path.join(VIDEOS_DIR, `${uuid()}${path.extname(videoMeta.fileName).toLowerCase()}`);
      await assemble(videoMeta, videoPath);
      out.video = [fileFor('video', videoPath, videoMeta.fileName, videoMeta.size)];
      if (audioMeta) {
        const audioPath = path.join(VIDEOS_DIR, `${uuid()}${path.extname(audioMeta.fileName).toLowerCase()}`);
        await assemble(audioMeta, audioPath);
        out.audio = [fileFor('audio', audioPath, audioMeta.fileName, audioMeta.size)];
      }
      return out;
    };
    files = {};
  }

  const fields = isForm ? body : formFields(body);
  const job = startJob(sessionId, key, async (ctl) => {
    if (assembleLater) {
      ctl.setStage('Putting your video together', 2);
      files = await assembleLater();
    }
    // The processing code reads the same things from a request that the one-request upload always gave it.
    const jobReq = { files, body: fields, header: (n: string) => req.header(n), headers: req.headers, uploadKey: key } as unknown as Request;
    return produceVideo(jobReq, { stage: (s, p) => ctl.setStage(s, p), progress: (p) => ctl.setProgress(p) });
  });
  noStore(res).status(202).json({ jobId: job.id });
});

router.get('/jobs/:id', async (req: Request, res: Response) => {
  const job = getJob(req.params.id, getSessionId(req));
  if (!job) throw new HttpError(404, 'This upload is no longer being tracked — the server may have restarted. Please try again.', { code: 'JOB_NOT_FOUND' });
  noStore(res).json({
    id: job.id,
    status: job.status,
    stage: job.stage,
    progress: job.progress,
    queuePosition: queuePosition(job),
    ...(job.status === 'done' ? (job.result as Record<string, unknown>) : {}),
    ...(job.status === 'error' && job.error
      ? { error: { message: job.error.message, code: job.error.code, httpStatus: job.error.status, ...(job.error.details ?? {}) } }
      : {}),
  });
});

export default router;
