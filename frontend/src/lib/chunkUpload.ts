/**
 * Sends a large file to the server as many small, independent pieces (see backend/src/lib/uploads/staging.ts).
 *
 * Why not one request: a single long request has one way to fail — and it fails near the end. Here every piece
 * is retried on its own, the browser remembers which upload it was in the middle of (so a refresh or a dropped
 * connection continues from the last good piece instead of starting again), and a piece that stops moving is
 * detected and re-sent instead of leaving a progress bar frozen forever.
 */
export interface ChunkIO {
  /** Opens (or re-opens) a staged upload on the server. */
  start(fileName: string, size: number, kind: 'video' | 'audio' | 'apk'): Promise<{ uploadId: string; chunkSize: number; totalChunks: number }>;
  /** Which pieces the server already has for an upload; rejects with `code: 'UPLOAD_NOT_FOUND'` when it no longer exists. */
  status(uploadId: string): Promise<{ received: number[]; chunkSize: number; totalChunks: number; size: number }>;
  /** Sends one piece. Reports bytes sent so far through `onBytes`; rejects with `retryable` set on the error. */
  put(uploadId: string, index: number, piece: Blob, onBytes: (sent: number) => void): Promise<void>;
}

export interface ChunkOptions {
  kind: 'video' | 'audio' | 'apk';
  /** Called as bytes get through, with the total for THIS file. */
  onBytes: (sent: number, total: number) => void;
  /** How many pieces travel at once. */
  parallel?: number;
  /** Where to remember the unfinished upload (defaults to localStorage). */
  store?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
}

export class ChunkError extends Error {
  retryable: boolean;
  code?: string;
  constructor(message: string, retryable: boolean, code?: string) {
    super(message);
    this.retryable = retryable;
    this.code = code;
  }
}

const RETRY_DELAYS_MS = [1000, 2000, 4000, 8000, 15000, 30000];
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

function memoryStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}

function safeStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    const probe = '__piitrade_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return localStorage;
  } catch {
    return memoryStore();
  }
}

/** Identifies "the same file" across page loads without reading it. */
export function fileFingerprint(file: File, kind: string): string {
  return `piitrade_upload_${kind}_${file.size}_${file.lastModified}_${file.name}`.slice(0, 180);
}

/** The id of the staged upload to finish with, after every piece has arrived. */
export async function uploadInChunks(file: File, io: ChunkIO, opts: ChunkOptions): Promise<string> {
  const store = opts.store ?? safeStore();
  const key = fileFingerprint(file, opts.kind);

  async function open(): Promise<{ uploadId: string; chunkSize: number; totalChunks: number; received: Set<number> }> {
    const saved = store.getItem(key);
    if (saved) {
      try {
        const s = await io.status(saved);
        if (s.size === file.size) return { uploadId: saved, chunkSize: s.chunkSize, totalChunks: s.totalChunks, received: new Set(s.received) };
      } catch (e) {
        if (!(e instanceof ChunkError) || e.code !== 'UPLOAD_NOT_FOUND') {
          // The server could not be asked (offline): do not throw the saved id away — fall through to a fresh start only if it is gone.
          if (e instanceof ChunkError && e.retryable) throw e;
        }
      }
      store.removeItem(key);
    }
    const started = await io.start(file.name, file.size, opts.kind);
    store.setItem(key, started.uploadId);
    return { ...started, received: new Set<number>() };
  }

  let session = await open();
  const total = file.size;
  const sizeOf = (i: number) => Math.min(session.chunkSize, total - i * session.chunkSize);
  const confirmed = new Map<number, number>(); // index → bytes confirmed
  const inFlight = new Map<number, number>(); // index → bytes sent so far
  for (const i of session.received) confirmed.set(i, sizeOf(i));
  const report = () => {
    let sum = 0;
    for (const v of confirmed.values()) sum += v;
    for (const v of inFlight.values()) sum += v;
    opts.onBytes(Math.min(total, sum), total);
  };
  report();

  const pending: number[] = [];
  for (let i = 0; i < session.totalChunks; i++) if (!session.received.has(i)) pending.push(i);

  let restarted = false;
  async function sendPiece(index: number): Promise<void> {
    const start = index * session.chunkSize;
    const piece = file.slice(start, start + sizeOf(index));
    for (let attempt = 0; ; attempt++) {
      try {
        inFlight.set(index, 0);
        await io.put(session.uploadId, index, piece, (sent) => {
          inFlight.set(index, sent);
          report();
        });
        inFlight.delete(index);
        confirmed.set(index, sizeOf(index));
        report();
        return;
      } catch (err) {
        inFlight.delete(index);
        report();
        const e = err instanceof ChunkError ? err : new ChunkError(err instanceof Error ? err.message : 'Upload failed', true);
        if (e.code === 'UPLOAD_NOT_FOUND') throw e; // the server dropped it: handled by the caller (one fresh start)
        if (!e.retryable || attempt >= RETRY_DELAYS_MS.length) throw e;
        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  async function worker(): Promise<void> {
    for (;;) {
      const next = pending.shift();
      if (next === undefined) return;
      await sendPiece(next);
    }
  }

  async function runAll(): Promise<void> {
    const n = Math.max(1, Math.min(opts.parallel ?? 3, pending.length || 1));
    await Promise.all(Array.from({ length: n }, () => worker()));
  }

  try {
    await runAll();
  } catch (err) {
    if (err instanceof ChunkError && err.code === 'UPLOAD_NOT_FOUND' && !restarted) {
      // The server forgot this upload (cleaned up, or restarted): begin again once, from the beginning.
      restarted = true;
      store.removeItem(key);
      confirmed.clear();
      inFlight.clear();
      session = { ...(await io.start(file.name, file.size, opts.kind)), received: new Set<number>() };
      store.setItem(key, session.uploadId);
      pending.length = 0;
      for (let i = 0; i < session.totalChunks; i++) pending.push(i);
      report();
      await runAll();
    } else {
      throw err;
    }
  }
  return session.uploadId;
}

/** Forget the remembered upload once the server has taken it over. */
export function forgetUpload(file: File, kind: string, store?: Pick<Storage, 'removeItem'>): void {
  try {
    (store ?? localStorage).removeItem(fileFingerprint(file, kind));
  } catch {
    /* storage unavailable: nothing was remembered */
  }
}
