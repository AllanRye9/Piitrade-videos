import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import { UPLOAD_ROOT } from '../../paths';
import { HttpError } from '../core/httpError';

/**
 * Chunked, resumable uploads.
 *
 * A big file sent as ONE request is the weak point of every upload: one dropped packet on a mobile connection and
 * the whole thing starts again, proxies cut requests that take too long, and the person sees a bar that never
 * finishes. Here the browser cuts the file into CHUNK_BYTES pieces and sends each as its own small request, so:
 *   - a failed piece is retried on its own (the rest is never re-sent);
 *   - after a refresh, a lost connection or a server restart the browser asks which pieces already arrived and sends
 *     only the missing ones;
 *   - no single request runs long enough for a proxy to cut it.
 *
 * Pieces are kept in UPLOAD_ROOT/.staging/<id>/ until `assemble` joins them into the final file.
 */
export const STAGING_DIR = path.join(UPLOAD_ROOT, '.staging');
export const CHUNK_BYTES = 8 * 1024 * 1024;

export type StageKind = 'video' | 'audio' | 'apk';

export interface StageMeta {
  id: string;
  /** Who started it (X-Session-Id for people, admin id for admins) — only the owner can continue or finish it. */
  owner: string;
  kind: StageKind;
  fileName: string;
  size: number;
  chunkSize: number;
  totalChunks: number;
  createdAt: number;
}

const ID_RE = /^[a-f0-9]{24}$/;
const dirOf = (id: string) => path.join(STAGING_DIR, id);
const metaPath = (id: string) => path.join(dirOf(id), 'meta.json');

export function createStage(input: { owner: string; kind: StageKind; fileName: string; size: number; maxBytes: number; allowedExtensions: Set<string> }): StageMeta {
  const size = Math.floor(Number(input.size));
  if (!Number.isFinite(size) || size <= 0) throw new HttpError(400, 'The file is empty.', { code: 'EMPTY_FILE' });
  if (size > input.maxBytes) {
    throw new HttpError(413, `This file is too large (limit ${Math.round(input.maxBytes / (1024 * 1024))} MB).`, { code: 'FILE_TOO_LARGE' });
  }
  const ext = path.extname(String(input.fileName || '')).toLowerCase();
  if (!input.allowedExtensions.has(ext)) {
    throw new HttpError(400, `Unsupported file type. Supported: ${[...input.allowedExtensions].join(', ')}`, { code: 'UNSUPPORTED_TYPE' });
  }
  const id = crypto.randomBytes(12).toString('hex');
  const totalChunks = Math.ceil(size / CHUNK_BYTES);
  const meta: StageMeta = { id, owner: input.owner, kind: input.kind, fileName: path.basename(String(input.fileName)).slice(0, 200), size, chunkSize: CHUNK_BYTES, totalChunks, createdAt: Date.now() };
  fs.mkdirSync(dirOf(id), { recursive: true });
  fs.writeFileSync(metaPath(id), JSON.stringify(meta));
  return meta;
}

export function loadStage(id: string, owner: string, kind?: StageKind): StageMeta {
  if (!ID_RE.test(String(id))) throw new HttpError(404, 'Upload not found', { code: 'UPLOAD_NOT_FOUND' });
  let meta: StageMeta;
  try {
    meta = JSON.parse(fs.readFileSync(metaPath(id), 'utf8')) as StageMeta;
  } catch {
    throw new HttpError(404, 'This upload is no longer available — please start it again.', { code: 'UPLOAD_NOT_FOUND' });
  }
  if (meta.owner !== owner || (kind && meta.kind !== kind)) throw new HttpError(404, 'Upload not found', { code: 'UPLOAD_NOT_FOUND' });
  return meta;
}

/** Which pieces have fully arrived (a piece is only listed once it was completely written and size-checked). */
export function receivedChunks(meta: StageMeta): number[] {
  const done: number[] = [];
  for (let i = 0; i < meta.totalChunks; i++) {
    if (fs.existsSync(path.join(dirOf(meta.id), `${i}.part`))) done.push(i);
  }
  return done;
}

export function expectedChunkSize(meta: StageMeta, index: number): number {
  return index === meta.totalChunks - 1 ? meta.size - meta.chunkSize * (meta.totalChunks - 1) : meta.chunkSize;
}

/** Streams one piece to disk. Re-sending a piece that already arrived is harmless (it is simply replaced). */
export async function writeChunk(meta: StageMeta, index: number, body: Readable): Promise<void> {
  if (!Number.isInteger(index) || index < 0 || index >= meta.totalChunks) throw new HttpError(400, 'Bad chunk number', { code: 'BAD_CHUNK' });
  const expected = expectedChunkSize(meta, index);
  const tmp = path.join(dirOf(meta.id), `${index}.part.tmp`);
  const final = path.join(dirOf(meta.id), `${index}.part`);
  let seen = 0;
  const counter = new Transform({
    transform(chunk, _enc, cb) {
      seen += chunk.length;
      if (seen > expected) cb(new HttpError(400, 'This piece is larger than expected.', { code: 'BAD_CHUNK' }));
      else cb(null, chunk);
    },
  });
  try {
    await pipeline(body, counter, fs.createWriteStream(tmp));
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err instanceof HttpError ? err : new HttpError(400, 'The piece did not arrive completely — it will be sent again.', { code: 'CHUNK_INTERRUPTED' });
  }
  if (seen !== expected) {
    fs.rmSync(tmp, { force: true });
    throw new HttpError(400, 'The piece did not arrive completely — it will be sent again.', { code: 'CHUNK_INTERRUPTED' });
  }
  fs.renameSync(tmp, final);
}

/** Joins every piece, in order, into `destPath` and deletes the staging folder. */
export async function assemble(meta: StageMeta, destPath: string): Promise<number> {
  const missing = meta.totalChunks - receivedChunks(meta).length;
  if (missing > 0) throw new HttpError(409, `${missing} piece${missing === 1 ? '' : 's'} of the file ${missing === 1 ? 'has' : 'have'} not arrived yet.`, { code: 'UPLOAD_INCOMPLETE' });
  const out = fs.createWriteStream(destPath);
  try {
    for (let i = 0; i < meta.totalChunks; i++) {
      await new Promise<void>((resolve, reject) => {
        const src = fs.createReadStream(path.join(dirOf(meta.id), `${i}.part`));
        src.on('error', reject);
        src.on('end', resolve);
        src.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      out.on('error', reject);
      out.end(resolve);
    });
  } catch (err) {
    out.destroy();
    fs.rmSync(destPath, { force: true });
    throw err;
  }
  const size = fs.statSync(destPath).size;
  if (size !== meta.size) {
    fs.rmSync(destPath, { force: true });
    throw new HttpError(422, 'The file did not assemble correctly — please upload it again.', { code: 'UPLOAD_CORRUPT' });
  }
  discardStage(meta.id);
  return size;
}

export function discardStage(id: string): void {
  if (ID_RE.test(id)) fs.rmSync(dirOf(id), { recursive: true, force: true });
}

/** Removes half-finished uploads nobody came back to. */
export function sweepStaging(maxAgeMs = 24 * 60 * 60 * 1000): number {
  let removed = 0;
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(STAGING_DIR);
  } catch {
    return 0;
  }
  for (const name of entries) {
    const dir = path.join(STAGING_DIR, name);
    try {
      const age = Date.now() - fs.statSync(dir).mtimeMs;
      if (age > maxAgeMs) {
        fs.rmSync(dir, { recursive: true, force: true });
        removed++;
      }
    } catch {
      /* gone already */
    }
  }
  return removed;
}

export function startStagingSweeper(): void {
  fs.mkdirSync(STAGING_DIR, { recursive: true });
  sweepStaging();
  setInterval(() => sweepStaging(), 60 * 60 * 1000).unref();
}
