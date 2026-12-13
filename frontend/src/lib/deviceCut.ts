import { BlobSource, BufferTarget, Conversion, Input, MATROSKA, MP4, Mp4OutputFormat, Output, QTFF, WEBM, WebMOutputFormat, canEncodeVideo } from 'mediabunny';
import { MAX_UPLOAD_BYTES, MAX_VIDEO_SECONDS } from './config';

/**
 * Cuts (and, when needed, shrinks) a video on the visitor's own device, so only the part that will be posted is ever
 * uploaded. Built on Mediabunny, which reads the file straight from disk in pieces (a 2 GB file does not load into memory).
 *
 * Two ways to cut, chosen automatically:
 *  - COPY (default): the existing video and audio data is cut out without re-encoding — nearly instant, lossless, and it
 *    starts on exactly the frame chosen (the data before it is kept but hidden by the file's own start offset).
 *  - RE-ENCODE: used only when the result would otherwise be too big to upload sensibly (a 4K phone recording is ~400 MB a
 *    minute) or when the file is over the upload limit even though it is short. Uses the browser's own hardware encoder.
 *
 * A file this module cannot read at all (AVI, WMV, FLV…) is reported as such, so the person is told at once instead of
 * after a long upload.
 */

export class CutError extends Error {
  code: 'UNREADABLE' | 'TOO_BIG' | 'FAILED' | 'CANCELED';
  constructor(code: CutError['code'], message: string) {
    super(message);
    this.name = 'CutError';
    this.code = code;
  }
}

/** Above this size a cut is re-encoded smaller (when the browser can), because uploading it as-is would take too long. */
export const SHRINK_ABOVE_BYTES = 80 * 1024 * 1024;
/** Largest straight copy attempted in a browser that cannot re-encode (the result is built in memory). */
const NO_ENCODER_MAX_BYTES = 250 * 1024 * 1024;
/** Re-encoded output ceiling: matches what the server stores anyway (1080p, ~5 Mbit/s). */
const TARGET_HEIGHT = 1080;
const TARGET_BITRATE = 5_000_000;
/** The server accepts a hair over the limit; the cut stays under it so nothing is ever refused for a rounding error. */
const END_MARGIN = 0.1;

export interface CutPlan {
  start: number;
  end: number;
  /** Best guess of the output size, from the file's average data rate. */
  estimatedBytes: number;
  /** True when the result must be re-encoded smaller (too big to upload as a straight copy). */
  shrink: boolean;
  /** True when it cannot be done at all with this browser: too big and no encoder to shrink it. */
  impossible: boolean;
}

/** Pure decision logic (no I/O), so it is easy to test. */
export function planCut(input: { fileBytes: number; duration: number; start: number; end: number; canEncode: boolean }): CutPlan {
  const duration = Math.max(0.1, input.duration);
  const start = Math.min(Math.max(0, input.start), Math.max(0, duration - 0.1));
  const end = Math.min(input.end, start + MAX_VIDEO_SECONDS - END_MARGIN, duration);
  const kept = Math.max(0.1, end - start);
  const estimatedBytes = Math.round((input.fileBytes / duration) * kept);
  const shrink = estimatedBytes > SHRINK_ABOVE_BYTES || input.fileBytes > MAX_UPLOAD_BYTES;
  // Without a hardware encoder the cut is held in memory as it is made, so a very big straight copy is refused up front
  // instead of crashing the tab part-way.
  return { start, end, estimatedBytes, shrink, impossible: shrink && !input.canEncode && estimatedBytes > NO_ENCODER_MAX_BYTES };
}

async function openInput(blob: Blob): Promise<Input> {
  return new Input({ source: new BlobSource(blob), formats: [MP4, QTFF, MATROSKA, WEBM] });
}

/** Length in seconds, read from the file's own data (no playback needed), or null if the format can't be read. */
export async function probeDuration(file: Blob): Promise<number | null> {
  try {
    const input = await openInput(file);
    const fromMeta = await input.getDurationFromMetadata();
    const d = fromMeta ?? (await input.computeDuration());
    return Number.isFinite(d) && d > 0 ? d : null;
  } catch {
    return null;
  }
}

export interface CutOptions {
  start: number;
  end: number;
  onProgress?: (fraction: number, stage: 'cutting' | 'shrinking') => void;
  signal?: AbortSignal;
}

function outputName(name: string): string {
  return `${name.replace(/\.[^/.]+$/, '') || 'video'}-clip.mp4`;
}

async function runConversion(file: Blob, opts: CutOptions, plan: CutPlan, transcode: boolean): Promise<Blob> {
  const input = await openInput(file);
  const format = await input.getFormat();
  const toWebm = /webm/i.test(format.name) && !transcode;
  const target = new BufferTarget();
  const output = new Output({ format: toWebm ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const conversion = await Conversion.init({
    input,
    output,
    trim: { start: plan.start, end: plan.end },
    showWarnings: false,
    ...(transcode
      ? {
          copy: false as const,
          video: async (track: { displayHeight?: number; getDisplayHeight?: () => number | Promise<number> }) => {
            const h = Number(track.displayHeight ?? (await track.getDisplayHeight?.()) ?? TARGET_HEIGHT);
            return { codec: 'avc' as const, height: Math.min(TARGET_HEIGHT, h > 0 ? h : TARGET_HEIGHT), bitrate: TARGET_BITRATE, forceTranscode: true };
          },
          audio: { codec: 'aac' as const, bitrate: 128_000 },
        }
      : {}),
  });
  if (!conversion.isValid) throw new CutError('FAILED', 'This video uses a format that cannot be cut here.');
  const stage = transcode ? 'shrinking' : 'cutting';
  conversion.onProgress = (p: number) => opts.onProgress?.(Math.min(1, Math.max(0, p)), stage);
  const onAbort = () => void conversion.cancel();
  opts.signal?.addEventListener('abort', onAbort, { once: true });
  try {
    await conversion.execute();
  } catch (e) {
    if (opts.signal?.aborted) throw new CutError('CANCELED', 'Cancelled.');
    throw e;
  } finally {
    opts.signal?.removeEventListener('abort', onAbort);
  }
  const buf = target.buffer;
  if (!buf) throw new CutError('FAILED', 'Nothing was produced.');
  return new Blob([buf], { type: toWebm ? 'video/webm' : 'video/mp4' });
}

/**
 * Returns a new File holding just [start, end] of `file` (at most 60 s), small enough to upload.
 * Throws CutError with a message fit to show the person.
 */
export async function cutOnDevice(file: File, opts: CutOptions): Promise<File> {
  const duration = await probeDuration(file);
  if (duration === null) throw new CutError('UNREADABLE', 'This video format cannot be read on your device. Please use MP4, MOV, WebM or MKV.');
  let canEncode = false;
  try {
    canEncode = await canEncodeVideo('avc');
  } catch {
    canEncode = false;
  }
  const plan = planCut({ fileBytes: file.size, duration, start: opts.start, end: opts.end, canEncode });
  if (plan.impossible) {
    throw new CutError('TOO_BIG', 'This video is too large to cut in this browser. Try Chrome or Safari (up to date), or use the Piitrade app.');
  }
  try {
    let blob: Blob;
    if (plan.shrink && canEncode) {
      try {
        blob = await runConversion(file, opts, plan, true);
      } catch (e) {
        if (e instanceof CutError && e.code === 'CANCELED') throw e;
        // The encoder refused (some devices do): a plain cut is still fine when it is small enough.
        if (plan.estimatedBytes > MAX_UPLOAD_BYTES * 0.9) throw e;
        blob = await runConversion(file, opts, plan, false);
      }
    } else {
      blob = await runConversion(file, opts, plan, false);
    }
    // Measure what came out, never trust the request: a straight copy can be a few frames long.
    const made = await probeDuration(blob);
    if (made !== null && made > MAX_VIDEO_SECONDS + 0.3) {
      throw new CutError('FAILED', `The cut came out ${Math.round(made)}s long. Please choose a slightly shorter section.`);
    }
    if (blob.size > MAX_UPLOAD_BYTES) throw new CutError('TOO_BIG', 'The cut clip is still too large to upload. Choose a shorter section.');
    return new File([blob], outputName(file.name), { type: blob.type });
  } catch (e) {
    if (e instanceof CutError) throw e;
    throw new CutError('FAILED', 'Could not cut this video on your device. Try a different file or browser.');
  }
}
