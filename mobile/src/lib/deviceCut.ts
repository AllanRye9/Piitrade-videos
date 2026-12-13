import { compress, deleteFile, isValidFile, trim } from 'react-native-video-trim';
import type { LocalFile } from '../api';
import { MAX_UPLOAD_BYTES, MAX_VIDEO_SECONDS } from '../config';

/**
 * Cuts (and, when needed, shrinks) a video on the phone itself, so only the part that will be posted is uploaded.
 * Uses the phone's hardware video encoder through react-native-video-trim. Nothing here talks to the server.
 *
 * The cut is always frame-accurate (a re-encode at the source's own quality), because a plain keyframe copy can start
 * seconds early and push a 60-second section over the limit. A phone recording that is bigger than the server accepts
 * for its length — typically 4K — is then shrunk to 1080p-class before upload.
 */
export class PhoneCutError extends Error {}

/** Above this the cut clip is re-encoded smaller before upload. */
const SHRINK_ABOVE_BYTES = 80 * 1024 * 1024;
const LONG_SIDE_PX = 1920;
const TARGET_BITRATE = 5_000_000;
const END_MARGIN = 0.1;

export interface CutSource {
  file: LocalFile;
  /** Seconds, if known. */
  duration: number | null;
  bytes: number | null;
  width: number | null;
  height: number | null;
}

/** Pure: should a cut clip of this estimated size be shrunk, and to what? */
export function shrinkPlan(input: { estimatedBytes: number; width: number | null; height: number | null }): { shrink: boolean; width: number; height: number } {
  const w = input.width ?? 0;
  const h = input.height ?? 0;
  const longSide = Math.max(w, h);
  const tooBig = input.estimatedBytes > SHRINK_ABOVE_BYTES || longSide > LONG_SIDE_PX;
  if (!tooBig) return { shrink: false, width: -1, height: -1 };
  // Cap the long side; the other side follows the aspect ratio.
  if (longSide <= LONG_SIDE_PX || longSide === 0) return { shrink: true, width: -1, height: -1 };
  return h >= w ? { shrink: true, width: -1, height: LONG_SIDE_PX } : { shrink: true, width: LONG_SIDE_PX, height: -1 };
}

/** Length of a video in seconds, read by the phone's own media code (null if it cannot be read). */
export async function probeDuration(uri: string): Promise<number | null> {
  try {
    const r = await isValidFile(uri);
    return r.isValid && r.duration > 0 ? r.duration / 1000 : null;
  } catch {
    return null;
  }
}

const asPath = (uri: string) => uri.replace(/^file:\/\//, '');
const asUri = (path: string) => (path.startsWith('file://') ? path : `file://${path}`);

/** Cuts [start, end] (seconds, at most 60) out of the video and returns the new, small file. */
export async function cutOnPhone(src: CutSource, start: number, end: number): Promise<LocalFile> {
  const s = Math.max(0, start);
  const e = Math.min(end, s + MAX_VIDEO_SECONDS - END_MARGIN, src.duration ?? Infinity);
  if (!(e > s)) throw new PhoneCutError('Choose a section of the video to post.');
  let cutPath: string;
  let cutMs: number;
  try {
    const r = await trim(asPath(src.file.uri), { startTime: Math.round(s * 1000), endTime: Math.round(e * 1000), enablePreciseTrimming: true, outputExt: 'mp4' });
    if (!r.success || !r.outputPath) throw new Error('trim failed');
    cutPath = r.outputPath;
    cutMs = r.duration;
  } catch {
    throw new PhoneCutError('Could not cut this video on your phone. Try a different video.');
  }
  if (cutMs / 1000 > MAX_VIDEO_SECONDS + 0.3) {
    await deleteFile(cutPath).catch(() => {});
    throw new PhoneCutError('The cut came out too long. Choose a slightly shorter section.');
  }

  const kept = e - s;
  const estimatedBytes = src.bytes && src.duration ? Math.round((src.bytes / src.duration) * kept) : 0;
  const plan = shrinkPlan({ estimatedBytes, width: src.width, height: src.height });
  if (plan.shrink) {
    try {
      const c = await compress(cutPath, { bitrate: TARGET_BITRATE, width: plan.width, height: plan.height, outputExt: 'mp4' });
      await deleteFile(cutPath).catch(() => {});
      cutPath = c.outputPath;
    } catch {
      // Keep the plain cut unless it is certainly too big for the server.
      if (estimatedBytes > MAX_UPLOAD_BYTES * 0.9) throw new PhoneCutError('This video is too large to prepare on your phone. Try a shorter section.');
    }
  }
  return { uri: asUri(cutPath), name: 'clip.mp4', type: 'video/mp4' };
}

/** Frees a cut clip once it has been uploaded (or abandoned). */
export function discardCut(file: LocalFile | null): void {
  if (file) void deleteFile(asPath(file.uri)).catch(() => {});
}
