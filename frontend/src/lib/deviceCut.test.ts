import { describe, expect, it } from 'vitest';
import { planCut, SHRINK_ABOVE_BYTES } from './deviceCut';
import { MAX_UPLOAD_BYTES, MAX_VIDEO_SECONDS } from './config';

const MB = 1024 * 1024;

describe('planCut', () => {
  it('never keeps more than the 60-second limit, wherever the section starts', () => {
    const p = planCut({ fileBytes: 200 * MB, duration: 600, start: 100, end: 400, canEncode: true });
    expect(p.start).toBe(100);
    expect(p.end - p.start).toBeLessThan(MAX_VIDEO_SECONDS);
  });

  it('clamps a window that runs past the end of the video', () => {
    const p = planCut({ fileBytes: 50 * MB, duration: 90, start: 80, end: 140, canEncode: true });
    expect(p.end).toBeLessThanOrEqual(90);
    expect(p.start).toBeLessThan(p.end);
  });

  it('copies a small cut as it is, and shrinks one that would be too big to upload', () => {
    // 10 MB/min source: the 60 s cut is ~10 MB → copy
    expect(planCut({ fileBytes: 100 * MB, duration: 600, start: 0, end: 60, canEncode: true }).shrink).toBe(false);
    // 4K phone video, ~400 MB/min: the cut alone is far above the shrink threshold
    const big = planCut({ fileBytes: 4000 * MB, duration: 600, start: 0, end: 60, canEncode: true });
    expect(big.estimatedBytes).toBeGreaterThan(SHRINK_ABOVE_BYTES);
    expect(big.shrink).toBe(true);
    expect(big.impossible).toBe(false);
  });

  it('shrinks a short video that is over the upload size limit', () => {
    const p = planCut({ fileBytes: MAX_UPLOAD_BYTES + MB, duration: 50, start: 0, end: 50, canEncode: true });
    expect(p.shrink).toBe(true);
  });

  it('refuses up front when a big cut cannot be shrunk and would not fit in memory', () => {
    const p = planCut({ fileBytes: 4000 * MB, duration: 600, start: 0, end: 60, canEncode: false });
    expect(p.shrink).toBe(true);
    expect(p.impossible).toBe(true);
    // …but a modest cut still works without an encoder
    expect(planCut({ fileBytes: 900 * MB, duration: 600, start: 0, end: 60, canEncode: false }).impossible).toBe(false);
  });
});
