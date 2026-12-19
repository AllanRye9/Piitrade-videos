import { Router, Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import { randomUUID as uuid } from 'crypto';
import { prisma } from '../../db';
import { uploadVideoWithAudio } from '../../middleware/upload';
import { extractPoster, getVideoDuration } from '../../lib/video/thumbnail';
import { transcodeToMp4, TranscodeOptions, findOverlayFont } from '../../lib/video/videoTranscode';
import { probeVideo } from '../../lib/video/videoStandard';
import { EditPlan, isPlainCut, resolveEdits } from '../../lib/video/videoEdit';
import { MAX_VIDEO_SECONDS, resolveTrimWindow, withinLimit, TrimWindow } from '../../lib/video/videoLimits';
import { MAX_AUDIO_BYTES, resolveAudioMix } from '../../lib/video/audioMix';
import { uploadToR2 } from '../../lib/core/r2';
import { VIDEOS_DIR, POSTERS_DIR } from '../../paths';
import { HttpError } from '../../lib/core/httpError';
import { ensureHandle } from '../profile';
import { uploadLimiter } from '../../middleware/rateLimit';
import { extractHashtags } from '../../lib/feed/hashtags';
import { requireAccount } from '../../middleware/requireAccount';
import { attachProducts, loadActiveSites, replaceVideoProducts } from '../../lib/shops/videoProducts';
import { CleanProduct, validateProducts } from '../../lib/shops/shoppable';
import { VideoRecord, getSessionId, serialize, fetchUploadersFor } from './shared';

const router = Router();

// POST /api/videos  (multipart: video, title, description, trimStart?,
//                    trimEnd?, audio?, audioVolume?, audioStart?)
//
// Videos are capped at MAX_VIDEO_SECONDS (60s). A longer source is
// rejected with code VIDEO_TOO_LONG unless the uploader supplies a
// trim window (trimStart/trimEnd, in seconds, from the editor in the
// upload dialog) that brings it to 60s or less — the cut itself is
// done here with ffmpeg while the file is being normalized, so it
// works for every accepted format, including ones a browser can't
// decode and therefore can't trim locally.
//
// The editor can also add an audio track (`audio`): it replaces the
// video's own sound, at `audioVolume`, starting `audioStart` seconds into
// the audio, and cut to the clip's length.
/** What the processing code reports back to whoever is waiting on it (the background job); a no-op for the old one-request upload. */
export interface ProduceHooks {
  stage?: (stage: string, progress?: number) => void;
  progress?: (percent: number) => void;
}

export async function produceVideo(req: Request, hooks: ProduceHooks = {}): Promise<Record<string, unknown>> {
  const files = (req.files || {}) as { [field: string]: Express.Multer.File[] };
  const file = files.video?.[0];
  const audioFile = files.audio?.[0];

  // Every exit path below must delete whichever temporary uploads still
  // exist — never leave an unmixed original lying in the uploads dir.
  const cleanup = () => {
    for (const f of [file, audioFile]) {
      if (f && fs.existsSync(f.path)) fs.unlinkSync(f.path);
    }
  };

  if (!file) {
    cleanup();
    throw new HttpError(400, 'No video file uploaded');
  }

  const sessionId = getSessionId(req);
  const title = String(req.body.title || 'Untitled').slice(0, 200);
  const description = String(req.body.description || '').slice(0, 1000);

  // Read the duration first, before doing any (comparatively expensive)
  // transcode/poster work — an over-length or unreadable clip is
  // rejected immediately instead of wasting an ffmpeg pass on a file
  // we're about to delete anyway. ffprobe reads this straight from the
  // container regardless of format, so this works for every format
  // middleware/upload.ts accepts, not just mp4.
  const sourceDuration = await getVideoDuration(file.path);
  if (sourceDuration === null) {
    cleanup();
    throw new HttpError(422, 'Could not read this video — please upload a valid video file');
  }

  // What the file actually contains (frame size, frame rate, sound). The frame standard is applied from this
  // (see lib/video/videoStandard.ts), and an unreadable video stream is caught here rather than inside ffmpeg.
  const probe = await probeVideo(file.path);
  if (!probe) {
    cleanup();
    throw new HttpError(422, 'Could not read this video — please upload a valid video file');
  }

  // Edits (several kept sections, speed, rotate/flip, crop, look, fades, text) arrive as JSON in `edits`.
  // Without them the older trimStart/trimEnd fields decide the kept section exactly as before. A set of edits
  // that only cuts one section is treated as that plain trim, so it takes the simple path.
  let keep: TrimWindow;
  let editPlan: EditPlan | undefined;
  try {
    const rawEdits = typeof req.body.edits === 'string' ? req.body.edits.trim() : req.body.edits;
    if (rawEdits) {
      const plan = resolveEdits(rawEdits, sourceDuration);
      const first = plan.edits.segments[0];
      if (isPlainCut(plan.edits)) {
        keep = { start: first.start, length: plan.outputSeconds, trimmed: first.start > 0.05 || first.end < sourceDuration - 0.05 };
      } else {
        editPlan = plan;
        // Pinned-product times and the length cap are measured on the edited clip, which is what gets published.
        keep = { start: first.start, length: plan.outputSeconds, trimmed: true };
      }
    } else {
      keep = resolveTrimWindow(sourceDuration, req.body.trimStart, req.body.trimEnd);
    }
  } catch (err) {
    cleanup();
    throw err;
  }

  const overlayFont = editPlan && editPlan.edits.texts.length ? findOverlayFont() : null;
  if (editPlan && editPlan.edits.texts.length && !overlayFont) {
    cleanup();
    throw new HttpError(422, 'Text overlays are not available on this server right now (no font installed). Remove the text and try again.', { code: 'TEXT_UNAVAILABLE' });
  }

  // Pinned products (optional JSON array): validated now, before any transcoding, so a bad
  // link costs nothing. Saved below once the video row exists.
  let cleanProducts: CleanProduct[] = [];
  if (req.body.products) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(req.body.products));
    } catch {
      cleanup();
      throw new HttpError(400, 'products must be valid JSON', { code: 'INVALID_PRODUCTS' });
    }
    // Pin times are relative to the video as posted, so they're checked against the kept section, not the source.
    const checked = validateProducts(parsed, await loadActiveSites(), keep.length);
    if ('error' in checked) {
      cleanup();
      throw new HttpError(400, checked.error, { code: 'INVALID_PRODUCTS' });
    }
    cleanProducts = checked.products;
  }

  // Added audio: validate the file and the mix settings before spending
  // an ffmpeg pass on anything.
  let audio: TranscodeOptions['audio'];
  if (audioFile) {
    if (audioFile.size > MAX_AUDIO_BYTES) {
      cleanup();
      throw new HttpError(400, `The audio file is too large (max ${Math.round(MAX_AUDIO_BYTES / (1024 * 1024))}MB)`, { code: 'INVALID_AUDIO' });
    }
    const audioDuration = await getVideoDuration(audioFile.path);
    if (audioDuration === null) {
      cleanup();
      throw new HttpError(422, 'Could not read this audio file — please choose a valid audio file', { code: 'INVALID_AUDIO' });
    }
    try {
      const mix = resolveAudioMix(req.body, audioDuration);
      audio = {
        path: audioFile.path,
        startSeconds: mix.audioStart,
        audioVolume: mix.audioVolume,
      };
    } catch (err) {
      cleanup();
      throw err;
    }
  }

  // Normalize every upload to H.264/AAC MP4, whatever format it
  // arrived in. This guarantees the stored file is playable in every
  // browser's <video> tag and that its audio track is explicitly
  // preserved (never re-encoded with -an) — see lib/video/videoTranscode.ts.
  const transcodedFilename = `${uuid()}.mp4`;
  const transcodedPath = path.join(VIDEOS_DIR, transcodedFilename);
  const transcodeOptions: TranscodeOptions = { probe };
  if (editPlan) {
    transcodeOptions.edit = editPlan;
    transcodeOptions.fontFile = overlayFont;
  } else if (keep.trimmed || audio) {
    // With added audio the output length must always be bounded: the
    // padded audio would otherwise never end.
    transcodeOptions.startSeconds = keep.start;
    transcodeOptions.durationSeconds = keep.length;
  }
  if (audio) transcodeOptions.audio = audio;
  transcodeOptions.expectedSeconds = keep.length;
  // The transcode is the long part: it owns 8%–88% of the bar.
  transcodeOptions.onProgress = (pct) => hooks.progress?.(8 + pct * 0.8);
  hooks.stage?.('Optimising your video', 8);
  try {
    await transcodeToMp4(file.path, transcodedPath, transcodeOptions);
  } catch (err) {
    if (fs.existsSync(transcodedPath)) fs.unlinkSync(transcodedPath);
    console.error('Video transcode failed:', (err as Error).message);
    // A problem we already described (e.g. text overlays without a font) is more useful than the generic line below.
    if (err instanceof HttpError) throw err;
    throw new HttpError(422, audio ? 'Could not add this audio to the video — try a different audio file' : 'Could not process this video — please upload a valid video file');
  } finally {
    // The originals (whatever format they were) are never served —
    // only the normalized transcodedPath is, from here on.
    cleanup();
  }

  // Defense in depth: measure what was actually produced rather than
  // trusting the requested window, so nothing over the cap can ever
  // be stored even if an encoder overshoots or a trim was mis-sent.
  const duration = (await getVideoDuration(transcodedPath)) ?? keep.length;
  if (!withinLimit(duration)) {
    fs.unlinkSync(transcodedPath);
    throw new HttpError(
      400,
      `Videos can be at most ${MAX_VIDEO_SECONDS} seconds (this one came out at ${Math.round(duration)}s). Trim it and try again.`,
      { code: 'VIDEO_TOO_LONG', details: { duration, maxSeconds: MAX_VIDEO_SECONDS } }
    );
  }

  hooks.stage?.('Creating the cover image', 90);
  let posterFilename: string | null = null;
  try {
    const posterName = `${path.parse(transcodedFilename).name}.jpg`;
    await extractPoster(transcodedPath, POSTERS_DIR, posterName);
    if (fs.existsSync(path.join(POSTERS_DIR, posterName))) {
      posterFilename = posterName;
    }
  } catch (err) {
    // Poster generation is best-effort — the video still saves without one.
    console.warn('Poster generation failed:', (err as Error).message);
  }

  // The stored/served file is now the transcoded output, not the
  // original upload — record its actual size, not file.size.
  const transcodedSize = fs.statSync(transcodedPath).size;

  // Both `filename` and `posterFilename` end up holding either a local
  // disk filename or a full public URL — see serialize()'s
  // resolveAssetUrl(), which handles either transparently. When R2 is
  // configured and the upload succeeds, the local copies are removed
  // since R2 is the source of truth; on any failure (not configured,
  // or the upload call itself fails) the local files stay in place and
  // are served locally instead, so a misconfigured or briefly-down
  // bucket never blocks a video posting.
  // The size the file was stored at, so the apps can pick the right fit before the first frame loads. Measured BEFORE the
  // local copy is deleted after the cloud upload — measuring afterwards found no file and always stored no size.
  const storedProbe = await probeVideo(transcodedPath).catch(() => null);

  hooks.stage?.('Saving to storage', 94);
  let finalVideoFilename: string = transcodedFilename;
  let finalPosterFilename: string | null = posterFilename;
  try {
    const uploaded = await uploadToR2({ filePath: transcodedPath }, transcodedFilename, 'videos');
    if (uploaded) {
      finalVideoFilename = uploaded.url;
      fs.unlinkSync(transcodedPath);

      if (posterFilename) {
        const posterPathOnDisk = path.join(POSTERS_DIR, posterFilename);
        const uploadedPoster = await uploadToR2({ filePath: posterPathOnDisk }, posterFilename, 'posters');
        if (uploadedPoster) {
          finalPosterFilename = uploadedPoster.url;
          fs.unlinkSync(posterPathOnDisk);
        }
      }
    }
  } catch (err) {
    // R2 is configured but the upload itself failed (network, auth,
    // quota, etc). Fall back to the local copies already on disk
    // rather than losing the upload the viewer just waited for.
    console.warn('R2 upload failed, keeping local copy:', err instanceof Error ? err.message : err);
  }

  // Real sessions ('anonymous' means no X-Session-Id header at all,
  // which shouldn't happen from the app itself) get a public handle
  // so the video they're about to post is immediately discoverable at
  // /u/:handle instead of only becoming so the next time they open
  // Settings.
  if (sessionId !== 'anonymous') {
    await ensureHandle(sessionId);
  }

  hooks.stage?.('Publishing', 98);
  const video = await prisma.video.create({
    data: {
      title,
      description,
      filename: finalVideoFilename,
      posterFilename: finalPosterFilename,
      mimeType: 'video/mp4', // always true post-transcode, regardless of the original upload's format
      size: transcodedSize,
      duration,
      width: storedProbe?.width ?? null,
      height: storedProbe?.height ?? null,
      uploaderSessionId: sessionId !== 'anonymous' ? sessionId : null,
      uploadKey: ((req as any).uploadKey as string | null) ?? null,
      hashtags: extractHashtags(title, description),
    },
  });

  if (cleanProducts.length) await replaceVideoProducts(video.id, cleanProducts);

  const uploaderMap = await fetchUploadersFor([video], sessionId);
  return { video: (await attachProducts([serialize(video, undefined, video.uploaderSessionId ? uploaderMap.get(video.uploaderSessionId) : null)]))[0] };
}

// The original one-request upload (multipart POST /api/videos): kept so apps that have not updated yet keep working.
const createVideo = async (req: Request, res: Response) => {
  res.status(201).json(await produceVideo(req));
};

// Uploads transcode inside the request, so a slow proxy can cut the connection after the
// video was in fact saved — and the app's "Retry" then posted it a second time. The app sends
// a per-attempt X-Idempotency-Key: a repeat returns the video already created (200), and a
// repeat while the first is still processing gets 409 instead of starting a second transcode.
const uploadsInFlight = new Set<string>();

/** The video an earlier attempt of this same upload already created (same person, same key), serialized — or null. */
export async function videoAlreadyUploaded(sessionId: string, key: string): Promise<Record<string, unknown> | null> {
  const existing: VideoRecord | null = await prisma.video.findUnique({ where: { uploadKey: key } });
  if (!existing || existing.uploaderSessionId !== sessionId) return null;
  const uploaderMap = await fetchUploadersFor([existing], sessionId);
  return { video: (await attachProducts([serialize(existing, undefined, existing.uploaderSessionId ? uploaderMap.get(existing.uploaderSessionId) : null)]))[0] };
}

router.post('/', requireAccount, uploadLimiter, uploadVideoWithAudio, async (req: Request, res: Response) => {
  const key = String(req.header('x-idempotency-key') || '').trim().slice(0, 64);
  if (!key) {
    await createVideo(req, res);
    return;
  }
  const sessionId = getSessionId(req);
  const dropTemp = () => {
    const files = (req.files || {}) as { [field: string]: Express.Multer.File[] };
    for (const f of Object.values(files).flat()) if (f && fs.existsSync(f.path)) fs.unlinkSync(f.path);
  };

  const existing: VideoRecord | null = await prisma.video.findUnique({ where: { uploadKey: key } });
  if (existing && existing.uploaderSessionId === sessionId) {
    dropTemp();
    const uploaderMap = await fetchUploadersFor([existing], sessionId);
    res.status(200).json({ video: (await attachProducts([serialize(existing, undefined, existing.uploaderSessionId ? uploaderMap.get(existing.uploaderSessionId) : null)]))[0] });
    return;
  }
  const flightKey = `${sessionId}:${key}`;
  if (uploadsInFlight.has(flightKey)) {
    dropTemp();
    throw new HttpError(409, 'This video is still being processed — check your profile in a moment.', { code: 'UPLOAD_IN_PROGRESS' });
  }
  uploadsInFlight.add(flightKey);
  (req as any).uploadKey = key;
  try {
    await createVideo(req, res);
  } finally {
    uploadsInFlight.delete(flightKey);
  }
});

export default router;
