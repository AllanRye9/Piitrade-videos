import { beforeEach, describe, expect, it, vi } from 'vitest';

const cut = vi.hoisted(() => ({ cutOnPhone: vi.fn(), discardCut: vi.fn() }));
const upload = vi.hoisted(() => ({ uploadVideo: vi.fn() }));

vi.mock('react', () => ({ useSyncExternalStore: vi.fn() }));
vi.mock('../lib/deviceCut', () => cut);
vi.mock('../api', () => ({
  ApiError: class ApiError extends Error {
    code?: string;
    duration?: number;
  },
  api: upload,
}));

import { ApiError } from '../api';
import { dismissUpload, startUpload } from './uploads';

const file = (name: string) => ({ uri: `file:///${name}`, name, type: 'video/mp4' });
const source = { file: file('long.mp4'), duration: 300, bytes: 100, width: 1080, height: 1920 };
const params = (start: number) => ({
  file: file('long.mp4'),
  title: 't',
  description: '',
  trim: null,
  audio: null,
  draft: { file: file('long.mp4'), uri: 'file:///long.mp4', duration: 300, title: 't', description: '' },
  cut: { source, start, end: start + 60 },
});
const settle = () => new Promise((r) => setTimeout(r, 0));

describe('phone upload keeps the right cut clip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dismissUpload();
  });

  it('cuts a NEW section afresh after the previous attempt failed (no stale clip)', async () => {
    cut.cutOnPhone.mockResolvedValueOnce(file('clip-A.mp4')).mockResolvedValueOnce(file('clip-B.mp4'));
    // First attempt: server says it is too long, so the person goes back and chooses another section.
    const tooLong = Object.assign(new (ApiError as any)('too long'), { code: 'VIDEO_TOO_LONG', duration: 300 });
    upload.uploadVideo.mockRejectedValueOnce(tooLong);
    startUpload(params(0));
    await settle();

    upload.uploadVideo.mockResolvedValueOnce({ video: { id: 'v1' } });
    startUpload(params(120)); // a different section
    await settle();

    expect(cut.cutOnPhone).toHaveBeenCalledTimes(2);
    expect(upload.uploadVideo.mock.calls[1][0]).toEqual(file('clip-B.mp4'));
    expect(cut.discardCut).toHaveBeenCalledWith(file('clip-A.mp4')); // the stale clip was freed
  });

  it('does not cut again when the SAME upload is retried', async () => {
    cut.cutOnPhone.mockResolvedValue(file('clip-A.mp4'));
    upload.uploadVideo.mockRejectedValueOnce(new Error('offline'));
    const p = params(0);
    startUpload(p);
    await settle();
    upload.uploadVideo.mockResolvedValueOnce({ video: { id: 'v1' } });
    const { retryUpload } = await import('./uploads');
    retryUpload();
    await settle();
    expect(cut.cutOnPhone).toHaveBeenCalledTimes(1);
    expect(upload.uploadVideo.mock.calls[1][0]).toEqual(file('clip-A.mp4'));
  });
});
