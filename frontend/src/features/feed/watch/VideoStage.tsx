import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Volume2, VolumeX, X } from 'lucide-react';
import { shortDate } from '../../../lib/format';
import type { Video, VideoProduct } from '../../../lib/types';
import { creatorName, media, videoTitle } from './helpers';
import ProductChips from './ProductChips';
import ProgressBar from './ProgressBar';

interface Props {
  video: Video;
  muted: boolean;
  onToggleMute: () => void;
  onOpenAccount: () => void;
  onOpenProduct: (p: VideoProduct) => void;
  /** When given, hashtags become buttons; otherwise they are plain text. */
  onOpenTag?: (tag: string) => void;
  onClose?: () => void;
}

/**
 * The video itself with everything drawn over it: play button, error message, mute/close, product tags, creator,
 * caption, hashtags and the seek bar. Render it with `key={video.id}` so each video starts from a clean state.
 */
export default function VideoStage({ video, muted, onToggleMute, onOpenAccount, onOpenProduct, onOpenTag, onClose }: Props) {
  const videoEl = useRef<HTMLVideoElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);

  const tryPlay = useCallback(() => {
    const el = videoEl.current;
    if (!el) return;
    try {
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => setPlaying(false));
    } catch {
      setPlaying(false);
    }
  }, []);

  const togglePlay = () => {
    const el = videoEl.current;
    if (!el) return;
    if (el.paused) tryPlay();
    else el.pause();
  };

  useEffect(() => {
    if (videoEl.current) videoEl.current.muted = muted;
  }, [muted]);

  const date = shortDate(video.createdAt);
  const title = videoTitle(video);

  return (
    <div className="relative h-full w-full lg:w-auto lg:aspect-[9/16] bg-black lg:rounded-2xl overflow-hidden">
      <video
        ref={videoEl}
        src={media(video.url)}
        poster={media(video.poster)}
        className="absolute inset-0 w-full h-full object-contain bg-black"
        autoPlay
        muted={muted}
        loop
        playsInline
        preload="auto"
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onLoadedData={() => {
          setFailed(false);
          tryPlay();
        }}
        onError={() => setFailed(true)}
      />

      {!playing && !failed && (
        <button type="button" onClick={togglePlay} aria-label="Play" className="absolute inset-0 flex items-center justify-center">
          <span className="w-16 h-16 rounded-full bg-black/50 flex items-center justify-center">
            <Play size={30} fill="currentColor" />
          </span>
        </button>
      )}

      {failed && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-6 text-center">
          <p className="text-sm text-white/80">This video can’t be played right now.</p>
          <button
            type="button"
            onClick={() => {
              setFailed(false);
              videoEl.current?.load();
              tryPlay();
            }}
            className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold"
          >
            Try again
          </button>
        </div>
      )}

      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <button type="button" onClick={onToggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className="pointer-events-auto w-9 h-9 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center">
          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close" className="pointer-events-auto w-9 h-9 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center">
            <X size={18} />
          </button>
        )}
      </div>

      {/* product tags, creator, caption, hashtags */}
      <div className="absolute inset-x-0 bottom-0 pt-24 pb-5 pl-4 pr-20 lg:pr-4 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none">
        <ProductChips videoRef={videoEl} products={video.products ?? []} onOpen={onOpenProduct} />
        <p className="text-[15px] font-bold drop-shadow">
          <button type="button" onClick={onOpenAccount} disabled={!video.uploader} className="pointer-events-auto hover:underline disabled:no-underline">
            {creatorName(video)}
          </button>
          {date && <span className="font-normal text-white/70"> · {date}</span>}
        </p>
        {title !== 'Untitled video' && (
          <p className="mt-1 text-sm text-white/90 drop-shadow break-words" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {title}
          </p>
        )}
        {video.hashtags.length > 0 && (
          <p className="mt-1 text-sm font-semibold text-white/90 pointer-events-auto break-words">
            {video.hashtags.map((t) =>
              onOpenTag ? (
                <button key={t} type="button" onClick={() => onOpenTag(t)} className="mr-2 hover:underline">
                  #{t}
                </button>
              ) : (
                <span key={t} className="mr-2">
                  #{t}
                </span>
              )
            )}
          </p>
        )}
      </div>

      <ProgressBar videoRef={videoEl} />
    </div>
  );
}
