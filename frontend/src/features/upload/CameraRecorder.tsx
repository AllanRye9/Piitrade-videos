import { useCallback, useEffect, useRef, useState } from 'react';
import { X, Circle, Square, SwitchCamera, Check, RotateCcw } from 'lucide-react';
import { MAX_VIDEO_SECONDS } from '../../lib/config';

interface Props {
  /** Called with the finished recording as a File the upload flow already accepts. */
  onRecorded: (file: File) => void;
  onClose: () => void;
}

/** Best container the browser can record: MP4 (Safari/newer Chrome) or WebM. */
export function pickRecorderMime(isSupported: (t: string) => boolean): { mime: string; ext: string } | null {
  const options: Array<[string, string]> = [
    ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm'],
  ];
  for (const [mime, ext] of options) if (isSupported(mime)) return { mime, ext };
  return null;
}

export function recordingName(ext: string, now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `recording-${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.${ext}`;
}

function errorMessage(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Camera access was blocked. Allow camera and microphone in your browser settings, then try again.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No camera was found on this device.';
  if (name === 'NotReadableError') return 'The camera is being used by another app. Close it and try again.';
  return 'Could not start the camera.';
}

type Phase = 'starting' | 'ready' | 'recording' | 'review';

export default function CameraRecorder({ onRecorded, onClose }: Props) {
  const liveRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const startedAt = useRef(0);
  const extRef = useRef('webm');
  const [phase, setPhase] = useState<Phase>('starting');
  const [facing, setFacing] = useState<'user' | 'environment'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [result, setResult] = useState<{ file: File; url: string } | null>(null);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const clearTimer = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current);
    timerRef.current = null;
  };

  const startStream = useCallback(
    async (mode: 'user' | 'environment') => {
      setError(null);
      setPhase('starting');
      stopStream();
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setError('Recording is not supported in this browser. Use "Select video" instead.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: mode, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        streamRef.current = stream;
        const el = liveRef.current;
        if (el) {
          el.srcObject = stream;
          el.muted = true; // never play the mic back through the speaker
          await el.play().catch(() => {});
        }
        setPhase('ready');
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [stopStream],
  );

  useEffect(() => {
    void startStream(facing);
    // Re-open only when the user flips the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facing]);

  useEffect(
    () => () => {
      clearTimer();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.onstop = null;
        try { recorderRef.current.stop(); } catch { /* already stopped */ }
      }
      stopStream();
    },
    [stopStream],
  );

  // Free the review preview when it is replaced or the recorder closes.
  useEffect(() => () => { if (result) URL.revokeObjectURL(result.url); }, [result]);

  function stopRecording() {
    clearTimer();
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') rec.stop();
  }

  function startRecording() {
    const stream = streamRef.current;
    if (!stream) return;
    const picked = pickRecorderMime((t) => MediaRecorder.isTypeSupported(t));
    let rec: MediaRecorder;
    try {
      rec = picked ? new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: 4_000_000 }) : new MediaRecorder(stream);
    } catch {
      setError('This browser cannot record video. Use "Select video" instead.');
      return;
    }
    extRef.current = picked?.ext ?? (rec.mimeType.includes('mp4') ? 'mp4' : 'webm');
    chunksRef.current = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    rec.onstop = () => {
      const type = rec.mimeType || picked?.mime || 'video/webm';
      const blob = new Blob(chunksRef.current, { type });
      chunksRef.current = [];
      if (blob.size === 0) {
        setError('Nothing was recorded. Try again.');
        setPhase('ready');
        return;
      }
      const file = new File([blob], recordingName(extRef.current), { type: type.split(';')[0] });
      setResult({ file, url: URL.createObjectURL(blob) });
      stopStream();
      setPhase('review');
    };
    recorderRef.current = rec;
    rec.start(1000);
    startedAt.current = Date.now();
    setSeconds(0);
    setPhase('recording');
    timerRef.current = window.setInterval(() => {
      const s = (Date.now() - startedAt.current) / 1000;
      setSeconds(s);
      if (s >= MAX_VIDEO_SECONDS) stopRecording(); // the platform limit is a hard stop
    }, 200);
  }

  function retake() {
    setResult(null);
    void startStream(facing);
  }

  const mm = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const remaining = Math.max(0, MAX_VIDEO_SECONDS - seconds);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black" role="dialog" aria-modal="true" aria-label="Record video">
      <div className="safe-top flex items-center justify-between px-4 py-3 text-white">
        <button type="button" onClick={onClose} aria-label="Close camera" className="tap-target -ml-2 rounded-full hover:bg-white/10">
          <X size={22} />
        </button>
        <span className={`rounded-full px-3 py-1 text-sm font-semibold tabular-nums ${phase === 'recording' ? 'bg-red-600' : 'bg-white/10'}`}>
          {phase === 'recording' ? `${mm(seconds)} · ${Math.ceil(remaining)}s left` : `Up to ${MAX_VIDEO_SECONDS}s`}
        </span>
        {phase === 'ready' ? (
          <button type="button" onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))} aria-label="Switch camera" className="tap-target -mr-2 rounded-full hover:bg-white/10">
            <SwitchCamera size={22} />
          </button>
        ) : (
          <span className="w-10" />
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        {phase === 'review' && result ? (
          <video src={result.url} controls playsInline autoPlay loop className="h-full w-full object-contain" />
        ) : (
          <video ref={liveRef} playsInline muted className={`h-full w-full object-cover ${facing === 'user' ? '-scale-x-100' : ''}`} />
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 p-6 text-center">
            <div>
              <p className="text-sm text-white">{error}</p>
              <button type="button" onClick={onClose} className="mt-4 rounded-full bg-white px-5 py-2 text-sm font-bold text-black">
                Close
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="safe-bottom flex items-center justify-center gap-8 px-6 py-5 text-white">
        {phase === 'review' && result ? (
          <>
            <button type="button" onClick={retake} className="flex flex-col items-center gap-1 text-xs">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15"><RotateCcw size={22} /></span>
              Retake
            </button>
            <button type="button" onClick={() => onRecorded(result.file)} className="flex flex-col items-center gap-1 text-xs">
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-brand-orange to-brand-amber"><Check size={30} /></span>
              Use video
            </button>
          </>
        ) : phase === 'recording' ? (
          <button type="button" onClick={stopRecording} aria-label="Stop recording" className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white">
            <Square size={28} className="fill-red-600 text-red-600" />
          </button>
        ) : (
          <button
            type="button"
            onClick={startRecording}
            disabled={phase !== 'ready'}
            aria-label="Start recording"
            className="flex h-20 w-20 items-center justify-center rounded-full border-4 border-white disabled:opacity-40"
          >
            <Circle size={52} className="fill-red-600 text-red-600" />
          </button>
        )}
      </div>
    </div>
  );
}
