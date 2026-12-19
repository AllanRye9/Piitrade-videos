import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import type { TrimRange } from '../../lib/api';
import type { ProductPin, SiteInfo } from '../../lib/types';
import { isUploadBusy, startUpload } from './uploadManager';
import { useAudioSync } from './useAudioSync';
import type { AudioPreview } from './useAudioSync';
import { MAX_UPLOAD_BYTES, MAX_VIDEO_SECONDS, PIITRADE_PATHS, piitradeUrl } from '../../lib/config';
// The cutter (Mediabunny) is large and only needed for a long or unplayable video, so it loads on first use, not with the dialog.
const loadCutter = () => import('../../lib/deviceCut');
import { storedSize } from '../../lib/frameStandard';
import VideoTrimmer from './VideoTrimmer';
import VideoEditor from './VideoEditor';
import { buildEditsPayload, defaultEdit, describeEdit, isUnedited, outputSeconds, rebaseEdit } from './editModel';
import type { EditState, Range } from './editModel';
import AudioPanel from './AudioPanel';
import ProductsEditor from '../products/ProductsEditor';
import type { AudioSelection } from './AudioPanel';
import { X, Camera, Scissors, UploadCloud, ShoppingBag, ChevronDown, Wand2, Film, Store, PlusCircle, ExternalLink, RefreshCw } from 'lucide-react';

const CameraRecorder = lazy(() => import('./CameraRecorder'));

interface Props {
  onClose: () => void;
}

// Matches the tolerance the backend applies (lib/videoLimits.ts) so a
// clip the server would accept is never sent to the trim editor.
const LIMIT_EPSILON = 0.05;

// Formats that can be read and cut on the device. AVI, WMV and FLV cannot be, so they are refused at once instead of after an upload.
const SUPPORTED_EXTENSIONS = ['.mp4', '.mov', '.webm', '.m4v', '.3gp', '.mkv'];

const AUDIO_EXTENSIONS = ['.mp3', '.m4a', '.aac', '.wav', '.ogg', '.oga', '.opus', '.flac', '.weba'];
const MAX_AUDIO_MB = 50;

function hasSupportedAudioExtension(f: File): boolean {
  const lower = f.name.toLowerCase();
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** The plain preview for a video that's already within the limit (no trim
 *  needed) — with any added audio playing along, so the mix can be heard. */
function PlainPreview({ src, audio }: { src: string; audio: AudioPreview | null }) {
  const ref = useRef<HTMLVideoElement>(null);
  useAudioSync(ref, audio, 0, false);
  return <video ref={ref} src={src} controls playsInline className="w-full aspect-video rounded-card bg-black" />;
}

function hasSupportedExtension(f: File): boolean {
  const lower = f.name.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export default function UploadModal({ onClose }: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [recording, setRecording] = useState(false);
  const canRecord = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined';
  // While the chosen section is being cut out of a long video on this device (nothing is uploaded until it is done).
  const [cutting, setCutting] = useState<{ pct: number; stage: 'cutting' | 'shrinking' } | null>(null);
  const cutAbort = useRef<AbortController | null>(null);
  useEffect(() => () => cutAbort.current?.abort(), []);

  // Set once we know the source is longer than MAX_VIDEO_SECONDS —
  // either measured in the browser, or reported by the server for
  // formats a browser can't read. While set, the trim editor is shown
  // and `trim` is what gets posted.
  const [sourceDuration, setSourceDuration] = useState<number | null>(null);
  const [trim, setTrim] = useState<TrimRange | null>(null);
  // Length of the chosen video as the browser reads it (null if it can't).
  const [probedDuration, setProbedDuration] = useState<number | null>(null);
  // Frame size as the browser reads it — used to tell the uploader what it will be stored as, and for the editor's crop.
  const [probedSize, setProbedSize] = useState<{ width: number; height: number } | null>(null);

  // Video editor (cuts, speed, crop, look, text…). `shortWindow` is the trim window of a video that is within the
  // limit (a longer one uses `trim`). Without edits the upload sends plain trimStart/trimEnd exactly as before.
  const [edit, setEdit] = useState<EditState>(defaultEdit);
  const [shortWindow, setShortWindow] = useState<Range | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  // Shop products pinned to the video (optional). Sent with the upload and checked by the server
  // before any processing, so a bad link fails fast.
  const [pins, setPins] = useState<ProductPin[]>([]);
  const [sites, setSites] = useState<SiteInfo[]>([]);
  const [showProducts, setShowProducts] = useState(false);
  const [pinNote, setPinNote] = useState<string | null>(null);
  useEffect(() => {
    api.getSites().then((r) => setSites(r.sites)).catch(() => {});
  }, []);

  // Audio added to the video, if any.
  const [audio, setAudio] = useState<AudioSelection | null>(null);
  const [audioError, setAudioError] = useState<string | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  const needsTrim = trim !== null && sourceDuration !== null;
  const trimLength = trim ? trim.end - trim.start : 0;
  const sourceLength = sourceDuration ?? probedDuration;
  const clipWindow: Range | null = trim ?? shortWindow ?? (probedDuration ? { start: 0, end: probedDuration } : null);
  const editedByTools = !isUnedited(edit);
  const editedLength = clipWindow && editedByTools ? outputSeconds(clipWindow, edit) : null;
  const trimValid = editedLength !== null
    ? editedLength >= 1 - LIMIT_EPSILON && editedLength <= MAX_VIDEO_SECONDS + LIMIT_EPSILON
    : !needsTrim || (trimLength >= 1 - LIMIT_EPSILON && trimLength <= MAX_VIDEO_SECONDS + LIMIT_EPSILON);

  function dropAudio() {
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    audioUrlRef.current = null;
    setAudio(null);
    setAudioError(null);
  }

  function handleAudioPick(f: File) {
    setAudioError(null);
    if (!hasSupportedAudioExtension(f)) {
      setAudioError('Unsupported audio format. Supported: MP3, M4A, AAC, WAV, OGG, Opus, FLAC.');
      return;
    }
    if (f.size > MAX_AUDIO_MB * 1024 * 1024) {
      setAudioError(`That audio file is too large (max ${MAX_AUDIO_MB}MB).`);
      return;
    }
    if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    const url = URL.createObjectURL(f);
    audioUrlRef.current = url;
    const base: AudioSelection = { file: f, url, duration: null, audioVolume: 0.7, start: 0 };
    setAudio(base);

    // Read the length from the header, like the video probe does. If the
    // browser can't decode this format there is simply no preview and no
    // start slider — the server still reads and mixes it.
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      if (audioUrlRef.current !== url) return;
      setAudio((cur) => (cur && cur.url === url ? { ...cur, duration: Number.isFinite(probe.duration) ? probe.duration : null } : cur));
    };
    probe.onerror = () => {
      if (audioUrlRef.current !== url) return;
      setAudio((cur) => (cur && cur.url === url ? { ...cur, url: null } : cur));
    };
    probe.src = url;
  }

  function resetTrim() {
    setSourceDuration(null);
    setTrim(null);
    setEdit(defaultEdit());
    setShortWindow(null);
  }

  function requireTrim(duration: number) {
    setSourceDuration(duration);
    // Start with the first 60 seconds selected; the uploader adjusts from there.
    setTrim({ start: 0, end: Math.min(duration, MAX_VIDEO_SECONDS) });
  }

  function rejectFile(message: string, url: string | null) {
    if (url) URL.revokeObjectURL(url);
    setFile(null);
    setPreviewUrl(null);
    resetTrim();
    setError(message);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function acceptFile(f: File, url: string | null) {
    setChecking(false);
    setFile(f);
    setPreviewUrl(url);
    if (!title) setTitle(f.name.replace(/\.[^/.]+$/, ''));
  }

  function handleFile(f: File | null) {
    setError(null);
    resetTrim();
    setProbedDuration(null);
    setProbedSize(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (!f) {
      setFile(null);
      setPreviewUrl(null);
      return;
    }
    if (!hasSupportedExtension(f)) {
      rejectFile('Unsupported format. Please use MP4, MOV, M4V, 3GP, WebM or MKV.', null);
      return;
    }

    // Check the clip's length before anything is uploaded. First ask the browser (a throwaway <video> reading only the header,
    // which also gives a preview); if it can't play the file, read the length from the file's own data instead.
    //
    // A clip longer than MAX_VIDEO_SECONDS is NOT rejected: it opens the trim editor, and the chosen section is cut out on this
    // device — only that section is ever uploaded. A file whose length can't be read either way is refused with a clear message.
    const url = URL.createObjectURL(f);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      const duration = probe.duration;
      if (Number.isFinite(duration)) setProbedDuration(duration);
      if (probe.videoWidth > 0 && probe.videoHeight > 0) setProbedSize({ width: probe.videoWidth, height: probe.videoHeight });
      if (Number.isFinite(duration) && duration > MAX_VIDEO_SECONDS + LIMIT_EPSILON) {
        requireTrim(duration);
      }
      acceptFile(f, url);
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      // The browser can't play this file (MKV and some phone formats) — but its length can still be read from the file's own
      // data, so a long one gets the trimmer (without a preview) and is cut on this device, never uploaded whole.
      void loadCutter().then((m) => m.probeDuration(f)).catch(() => null).then((d) => {
        if (d === null) {
          rejectFile('This video cannot be read on your device. Please use MP4, MOV, M4V, 3GP, WebM or MKV.', null);
          return;
        }
        setProbedDuration(d);
        if (d > MAX_VIDEO_SECONDS + LIMIT_EPSILON) requireTrim(d);
        acceptFile(f, null);
      });
    };
    setChecking(true);
    probe.src = url;
  }

  async function submit() {
    if (!file) {
      setError('Choose a video first.');
      return;
    }
    if (!trimValid) {
      setError(`Choose a section between 1 and ${MAX_VIDEO_SECONDS} seconds.`);
      return;
    }
    if (isUploadBusy()) {
      setError('Another video is still uploading — wait for it to finish.');
      return;
    }
    if (cutting) return;
    setError(null);

    // A video longer than the limit — or a short one too big for the server — is cut (and if needed shrunk) HERE, on this
    // device. Only the finished clip is uploaded; the long original never leaves the device.
    let uploadFile = file;
    let uploadTrim: Range | null = needsTrim ? null : shortWindow;
    let uploadEdit = edit;
    let editWindow: Range | null = clipWindow;
    if (needsTrim || file.size > MAX_UPLOAD_BYTES) {
      const w: Range = clipWindow ?? { start: 0, end: probedDuration ?? MAX_VIDEO_SECONDS };
      const controller = new AbortController();
      cutAbort.current = controller;
      setCutting({ pct: 0, stage: 'cutting' });
      try {
        const cutter = await loadCutter();
        uploadFile = await cutter.cutOnDevice(file, {
          start: w.start,
          end: w.end,
          signal: controller.signal,
          onProgress: (fraction, stage) => setCutting({ pct: Math.round(fraction * 100), stage }),
        });
        const made = await cutter.probeDuration(uploadFile);
        // The new file starts at 0, so the edit tools' cuts move back by where the section began.
        uploadEdit = rebaseEdit(edit, w.start);
        editWindow = { start: 0, end: made ?? w.end - w.start };
        uploadTrim = null;
      } catch (e) {
        setCutting(null);
        cutAbort.current = null;
        if ((e as { code?: string }).code === 'CANCELED' && e instanceof Error && e.name === 'CutError') return;
        setError(e instanceof Error ? e.message : 'Could not cut this video on your device.');
        return;
      }
      setCutting(null);
      cutAbort.current = null;
    }

    // Hand the file to the background upload manager and get out of the
    // way: progress shows in the floating <UploadStatus /> card.
    // Edits go as one JSON field and replace the plain trim; without edits the trim window (if any) is sent as before.
    const edits = editWindow && probedSize && editedByTools ? buildEditsPayload(editWindow, uploadEdit, probedSize) : null;
    startUpload({
      file: uploadFile,
      title: title || 'Untitled',
      description,
      edits,
      trim: edits ? null : uploadTrim,
      products: pins.length ? pins.map((p) => ({ url: p.url, title: p.title.trim(), startMs: p.startMs, endMs: p.endMs })) : undefined,
      audio: audio
        ? {
            file: audio.file,
            audioVolume: audio.audioVolume,
            // never ask to start past the end of a track we could measure
            audioStart: audio.duration !== null ? Math.min(audio.start, Math.max(0, audio.duration - 1)) : audio.start,
          }
        : null,
    });
    onClose();
  }

  // Dropping a file works over the whole modal, not just the dropzone
  // box, so the user doesn't have to aim precisely. onDragOver must
  // call preventDefault() too — without it the browser's default drop
  // behavior (opening the file in a new tab/navigating away) wins and
  // the onDrop handler never fires at all.
  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!checking) setIsDraggingOver(true);
  }

  function handleDragLeave(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    // Only clear the highlight once the pointer actually leaves the
    // modal (not just moving between two child elements inside it,
    // which also fires dragleave/dragenter pairs).
    if (e.currentTarget === e.target || !(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) {
      setIsDraggingOver(false);
    }
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    if (checking) return;
    const dropped = e.dataTransfer.files?.[0] || null;
    if (dropped) handleFile(dropped);
  }

  const uploading = false; // uploads run in the background once Post is tapped
  const clipLength = editedLength ?? (needsTrim ? trimLength : shortWindow ? shortWindow.end - shortWindow.start : probedDuration);

  // Pin times are measured on the clip as posted. If the trim changes so that a pin no longer fits,
  // fit it (or drop it if it would start after the end) rather than failing the upload later.
  useEffect(() => {
    if (!clipLength || clipLength <= 0) return;
    const maxMs = Math.round(clipLength * 1000);
    setPins((cur) => {
      const next = cur
        .filter((p) => p.startMs <= maxMs - 1000)
        .map((p) => (p.endMs !== null && p.endMs > maxMs ? { ...p, endMs: maxMs } : p));
      const changed = next.length !== cur.length || next.some((p, i) => p !== cur[i]);
      if (changed) setPinNote('Some pinned products were adjusted to fit your trimmed clip.');
      return changed ? next : cur;
    });
  }, [clipLength]);
  const audioPreview: AudioPreview | null = audio
    ? { url: audio.url, start: audio.start, audioVolume: audio.audioVolume }
    : null;

  const stepTitle = needsTrim ? 'Trim your video' : file ? 'Edit your video' : 'Upload video';
  const stepHint = file ? 'Add a title, then post' : 'Share a short clip with the community';
  const lengthLabel = clipLength ? `${Math.round(clipLength * 10) / 10}s` : null;
  const card = 'rounded-card bg-white/[0.04] ring-1 ring-line';
  const field =
    'w-full rounded-card bg-white/[0.06] px-3.5 py-3 text-sm text-white outline-none ring-1 ring-line transition-shadow placeholder:text-fg-faint focus:ring-2 focus:ring-brand-orange/70';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center sm:justify-center scrim backdrop-blur-sm">
      <div
        className="animate-sheet-in safe-bottom safe-left safe-right modal-max-h-90 w-full sm:max-w-lg bg-sheet ring-1 ring-line shadow-float rounded-t-sheet sm:rounded-sheet overflow-y-auto"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-sheet/95 px-4 py-3.5 backdrop-blur">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-orange to-brand-amber text-white shadow-lg shadow-brand-orange/25">
            <Film size={20} strokeWidth={2.2} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-bold leading-tight text-white">{stepTitle}</h2>
            <p className="truncate text-xs text-fg-faint">{stepHint}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close upload dialog" className="tap-target -mr-2 rounded-full text-fg-muted hover:bg-white/10 hover:text-white">
            <X size={20} />
          </button>
        </div>

        <div className="space-y-5 p-4">
          {!file ? (
            <>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={checking}
                className={`group relative w-full overflow-hidden rounded-sheet border-2 border-dashed px-5 py-9 text-center transition-all disabled:opacity-60 ${
                  isDraggingOver
                    ? 'border-brand-orange bg-brand-orange/15 scale-[1.01]'
                    : 'border-white/15 bg-gradient-to-b from-white/[0.05] to-transparent hover:border-brand-orange/60 hover:bg-brand-orange/[0.06]'
                }`}
              >
                <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-br from-brand-orange to-brand-amber text-white shadow-lg shadow-brand-orange/30 transition-transform group-hover:scale-105">
                  <UploadCloud size={30} strokeWidth={2} />
                </span>
                <span className="block text-base font-bold text-white">
                  {checking ? 'Checking video…' : isDraggingOver ? 'Drop to upload' : 'Drag a video here'}
                </span>
                <span className="mt-1 block text-sm text-fg-muted">or tap to choose one from your device</span>
                <span className="mt-4 inline-flex items-center gap-2 rounded-full bg-white px-5 py-2 text-sm font-bold text-black">
                  Select video
                </span>
                <span className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] text-fg-faint">
                  <span className="rounded-full bg-white/[0.07] px-2.5 py-1">MP4 · MOV · WebM &amp; more</span>
                  <span className="rounded-full bg-white/[0.07] px-2.5 py-1">Up to {MAX_VIDEO_SECONDS}s</span>
                  <span className="rounded-full bg-white/[0.07] px-2.5 py-1">Trim &amp; add audio</span>
                </span>
              </button>

              {canRecord && (
                <button
                  type="button"
                  onClick={() => setRecording(true)}
                  disabled={checking}
                  className="flex w-full items-center justify-center gap-2 rounded-card bg-white/[0.08] px-4 py-3.5 text-sm font-bold text-white ring-1 ring-line transition-colors hover:bg-white/[0.12] disabled:opacity-60"
                >
                  <Camera size={18} />
                  Record with camera
                </button>
              )}

              <div>
                <div className="mb-3 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-wider text-fg-faint">
                  <span className="h-px flex-1 bg-line" />
                  Or head to Piitrade
                  <span className="h-px flex-1 bg-line" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <a
                    href={piitradeUrl(PIITRADE_PATHS.browse)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`group relative flex flex-col gap-2 p-3.5 transition-colors hover:bg-white/[0.08] ${card}`}
                  >
                    <ExternalLink size={14} className="absolute right-3 top-3 text-fg-faint group-hover:text-fg-muted" />
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-orange/15 text-brand-orange">
                      <Store size={18} />
                    </span>
                    <span>
                      <span className="block text-sm font-bold text-white">Browse listings</span>
                      <span className="block text-xs text-fg-faint">Find something to buy</span>
                    </span>
                  </a>
                  <a
                    href={piitradeUrl(PIITRADE_PATHS.sell)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`group relative flex flex-col gap-2 p-3.5 transition-colors hover:bg-white/[0.08] ${card}`}
                  >
                    <ExternalLink size={14} className="absolute right-3 top-3 text-fg-faint group-hover:text-fg-muted" />
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-orange/15 text-brand-orange">
                      <PlusCircle size={18} />
                    </span>
                    <span>
                      <span className="block text-sm font-bold text-white">Sell something</span>
                      <span className="block text-xs text-fg-faint">Post a listing</span>
                    </span>
                  </a>
                </div>
              </div>
            </>
          ) : needsTrim && trim && sourceDuration !== null && !editedByTools ? (
            <>
              <div className="flex items-start gap-3 rounded-card border border-brand-orange/30 bg-brand-orange/10 px-3.5 py-3">
                <Scissors size={16} className="mt-0.5 shrink-0 text-brand-orange" />
                <p className="text-xs leading-relaxed text-fg">
                  Videos on Piitrade can be up to {MAX_VIDEO_SECONDS} seconds. Yours is {Math.round(sourceDuration)}s — choose the part to post.
                </p>
              </div>
              <VideoTrimmer
                previewUrl={previewUrl}
                duration={sourceDuration}
                maxSeconds={MAX_VIDEO_SECONDS}
                value={trim}
                onChange={setTrim}
                audio={audioPreview}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
                className="inline-flex items-center gap-1.5 text-xs text-fg-muted hover:text-white disabled:opacity-40"
              >
                <RefreshCw size={13} /> Choose a different file
              </button>
            </>
          ) : previewUrl ? (
            <div className="relative">
              <PlainPreview src={previewUrl} audio={audioPreview} />
              {lengthLabel && (
                <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-[11px] font-bold text-white backdrop-blur">
                  {lengthLabel}
                </span>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="absolute right-3 top-3 inline-flex items-center gap-1.5 rounded-full bg-black/65 px-3 py-1 text-[11px] font-bold text-white backdrop-blur hover:bg-black/80"
              >
                <RefreshCw size={12} /> Change
              </button>
            </div>
          ) : (
            // Chosen, but this browser can't decode it well enough to
            // preview locally (see handleFile's probe.onerror) — the
            // file is still valid and will be measured/converted
            // server-side on upload.
            <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded-card bg-raised px-4 text-center text-sm text-fg-muted ring-1 ring-line">
              <span className="font-semibold text-white break-all">{file.name}</span>
              <span className="text-xs text-fg-faint">Preview isn't available for this format in-browser — it'll still upload fine.</span>
              <button type="button" onClick={() => fileInputRef.current?.click()} className="mt-1 inline-flex items-center gap-1.5 text-xs text-brand-amber underline">
                <RefreshCw size={12} /> Choose a different file
              </button>
            </div>
          )}

          {file && previewUrl && clipWindow && sourceLength !== null && probedSize && (
            <div className={`${card} p-3`}>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-amber/15 text-brand-amber">
                  <Wand2 size={17} />
                </span>
                <button type="button" onClick={() => setEditorOpen(true)} className="min-w-0 flex-1 text-left">
                  <span className="block text-sm font-bold text-white">{editedByTools ? 'Edit again' : 'Edit video'}</span>
                  <span className="block truncate text-xs text-fg-faint">Cut · speed · crop · colour · text</span>
                </button>
                {editedByTools ? (
                  <button type="button" onClick={() => { setEdit(defaultEdit()); setShortWindow(null); }} className="shrink-0 text-[11px] text-fg-muted underline hover:text-white">
                    Remove edits
                  </button>
                ) : (
                  <button type="button" onClick={() => setEditorOpen(true)} className="shrink-0 rounded-full bg-white/10 px-3.5 py-1.5 text-xs font-bold text-white hover:bg-white/15">
                    Open
                  </button>
                )}
              </div>
              {editedByTools && <p className="mt-2 text-xs text-brand-amber">{describeEdit(clipWindow, edit)} · {Math.round((editedLength ?? 0) * 10) / 10}s</p>}
              {editedByTools && editedLength !== null && !trimValid && (
                <p role="alert" className="mt-1 text-xs text-red-300">The edited video must be between 1 and {MAX_VIDEO_SECONDS} seconds — open the editor to shorten it.</p>
              )}
              {storedSize(probedSize.width, probedSize.height).changed && (
                <p className="mt-2 text-[11px] text-fg-faint">
                  This video is {probedSize.width}×{probedSize.height}. It will be stored at {storedSize(probedSize.width, probedSize.height).width}×{storedSize(probedSize.width, probedSize.height).height} so it plays smoothly.
                </p>
              )}
            </div>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp4,.mov,.webm,.m4v,.3gp,.mkv,video/*"
            className="hidden"
            onChange={(e) => handleFile(e.target.files?.[0] || null)}
          />
          {recording && (
            <Suspense fallback={null}>
              <CameraRecorder
                onClose={() => setRecording(false)}
                onRecorded={(f) => {
                  setRecording(false);
                  handleFile(f);
                }}
              />
            </Suspense>
          )}

          {file && (
            <AudioPanel
              audio={audio}
              clipLength={clipLength}
              error={audioError}
              disabled={uploading}
              canPreview={Boolean(previewUrl) && audio?.url !== null}
              onPick={handleAudioPick}
              onChange={setAudio}
              onRemove={dropAudio}
            />
          )}

          {file && (
            <div className={card}>
              <button
                type="button"
                onClick={() => setShowProducts((v) => !v)}
                aria-expanded={showProducts}
                className="flex w-full items-center gap-3 p-3 text-left"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-amber/15 text-brand-amber">
                  <ShoppingBag size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-white">Shop products{pins.length ? ` (${pins.length})` : ''}</span>
                  <span className="block text-xs text-fg-faint">Optional · link items shown in the video</span>
                </span>
                <ChevronDown size={18} className={`shrink-0 text-fg-muted transition-transform ${showProducts ? 'rotate-180' : ''}`} />
              </button>
              {showProducts && (
                <div className="border-t border-line p-3">
                  <ProductsEditor pins={pins} onChange={setPins} sites={sites} durationMs={clipLength ? Math.round(clipLength * 1000) : null} />
                  {pinNote && <p role="status" className="mt-2 text-xs text-brand-amber">{pinNote}</p>}
                  <p className="mt-2 text-[11px] text-fg-faint">AI suggestions are available after the video is posted: open More → Pin products.</p>
                </div>
              )}
            </div>
          )}

          {file && (
            <div className="space-y-3">
              <div>
                <label htmlFor="upload-title" className="mb-1.5 flex items-center justify-between text-xs font-semibold text-fg-muted">
                  Title
                  <span className="font-normal text-fg-faint">{title.length}/200</span>
                </label>
                <input
                  id="upload-title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Give your video a title"
                  maxLength={200}
                  className={field}
                />
              </div>
              <div>
                <label htmlFor="upload-description" className="mb-1.5 flex items-center justify-between text-xs font-semibold text-fg-muted">
                  Description
                  <span className="font-normal text-fg-faint">{description.length}/1000</span>
                </label>
                <textarea
                  id="upload-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Mention what you're selling or showing — add #hashtags so people can find it"
                  rows={3}
                  maxLength={1000}
                  className={`${field} resize-none`}
                />
              </div>
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-card border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">
              {error}
            </p>
          )}
        </div>

        {/* Sticky footer: the primary action is always reachable, even when
            the trimmer and audio panel make the dialog scroll. */}
        <div className="sticky bottom-0 border-t border-line bg-sheet/95 px-4 py-3 backdrop-blur">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => { cutAbort.current?.abort(); onClose(); }} className="h-12 shrink-0 rounded-full px-5 text-sm font-bold text-fg-muted hover:bg-white/10 hover:text-white">
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!file || checking || !trimValid || !!cutting}
              className="flex h-12 flex-1 items-center justify-center gap-2 rounded-full bg-gradient-to-r from-brand-orange to-brand-amber text-sm font-bold text-white shadow-lg shadow-brand-orange/25 transition hover:brightness-110 disabled:bg-none disabled:bg-white/10 disabled:text-fg-faint disabled:shadow-none"
            >
              <UploadCloud size={18} />
              {cutting ? `${cutting.stage === 'shrinking' ? 'Shrinking' : 'Cutting'} your clip… ${cutting.pct}%` : needsTrim || editedByTools || shortWindow ? `Post ${Math.round((clipLength ?? 0) * 10) / 10}s clip` : 'Post video'}
            </button>
          </div>
          <p className="mt-2 text-center text-[11px] text-fg-faint">
            {cutting ? 'Cutting happens on your device — only the finished clip is uploaded.' : 'You can keep browsing while it uploads.'}
          </p>
        </div>
      </div>
      {editorOpen && previewUrl && clipWindow && sourceLength !== null && (
        <VideoEditor
          previewUrl={previewUrl}
          duration={sourceLength}
          maxSeconds={MAX_VIDEO_SECONDS}
          window={clipWindow}
          edit={edit}
          audio={audioPreview}
          onClose={() => setEditorOpen(false)}
          onApply={(w, e) => {
            if (needsTrim) setTrim(w);
            else setShortWindow(w);
            setEdit(e);
            setEditorOpen(false);
          }}
        />
      )}
    </div>
  );
}
