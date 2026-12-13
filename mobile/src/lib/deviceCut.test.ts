import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native-video-trim', () => ({ compress: vi.fn(), deleteFile: vi.fn(), isValidFile: vi.fn(), trim: vi.fn() }));

import { shrinkPlan } from './deviceCut';

const MB = 1024 * 1024;

describe('shrinkPlan', () => {
  it('leaves a small 1080p cut alone', () => {
    expect(shrinkPlan({ estimatedBytes: 20 * MB, width: 1080, height: 1920 }).shrink).toBe(false);
  });
  it('shrinks a cut that is too big to upload sensibly, keeping the aspect ratio', () => {
    expect(shrinkPlan({ estimatedBytes: 300 * MB, width: 1080, height: 1920 })).toEqual({ shrink: true, width: -1, height: -1 });
  });
  it('caps a 4K portrait video at 1920 on its long side', () => {
    expect(shrinkPlan({ estimatedBytes: 10 * MB, width: 2160, height: 3840 })).toEqual({ shrink: true, width: -1, height: 1920 });
  });
  it('caps a 4K landscape video at 1920 on its long side', () => {
    expect(shrinkPlan({ estimatedBytes: 10 * MB, width: 3840, height: 2160 })).toEqual({ shrink: true, width: 1920, height: -1 });
  });
  it('shrinks when the size is big but the frame size is unknown', () => {
    expect(shrinkPlan({ estimatedBytes: 300 * MB, width: null, height: null })).toEqual({ shrink: true, width: -1, height: -1 });
  });
});
