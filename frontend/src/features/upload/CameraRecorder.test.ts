import { describe, expect, it } from 'vitest';
import { pickRecorderMime, recordingName } from './CameraRecorder';

describe('pickRecorderMime', () => {
  it('prefers mp4 when supported', () => {
    expect(pickRecorderMime(() => true)).toEqual({ mime: 'video/mp4;codecs=avc1,mp4a.40.2', ext: 'mp4' });
  });
  it('falls back to webm', () => {
    expect(pickRecorderMime((t) => t.startsWith('video/webm'))?.ext).toBe('webm');
  });
  it('returns null when nothing is supported', () => {
    expect(pickRecorderMime(() => false)).toBeNull();
  });
});

describe('recordingName', () => {
  it('uses an extension the upload flow accepts', () => {
    expect(recordingName('webm', new Date(2026, 11, 19, 9, 5, 7))).toBe('recording-20261219-090507.webm');
  });
});
