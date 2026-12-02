import { Play, Volume2, VolumeX, X } from 'lucide-react';
import type { Video, VideoProduct } from '../../../lib/types';
import { creatorName, media, shortDate, UNTITLED, videoTitle } from './format';
import type { VideoPlayer } from './hooks/useVideoPlayer';
import ProductTags from './ProductTags';
import ProgressBar from './ProgressBar';

interface Props {
  video: Video;
  player: VideoPlayer;
  onClose?: () => void;
  onOpenAccount: () => void;
  onOpenTag?: (tag: string) => void;
  onOpenProduct: (p: VideoProduct) => void;
}

const circleButton = 'pointer-events-auto w-9 h-9 rounded-full bg-black/40 hover:bg-black/60 flex items-center justify-center';

/** The rounded video with its play/mute/close controls, caption, hashtags, product tags and seek bar. */
export default function VideoStage({ video, player, onClose, onOpenAccount, onOpenTag, onOpenProduct }: Props) {
  const { videoEl, muted, playing, playFailed, setPlaying, setPlayFailed, tryPlay, togglePlay, toggleMute, reload } = player;
  const date = shortDate(video.createdAt);

  return (
    <div className="relative h-full w-full lg:w-auto lg:aspect-[9/16] bg-black lg:rounded-2xl overflow-hidden">
      <video
        key={video.id}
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
          setPlayFailed(false);
          tryPlay();
        }}
        onError={() => setPlayFailed(true)}
      />

      {!playing && !playFailed && (
        <button type="button" onClick={togglePlay} aria-label="Play" className="absolute inset-0 flex items-center justify-center">
          <span className="w-16 h-16 rounded-full bg-black/50 flex items-center justify-center">
            <Play size={30} fill="currentColor" />
          </span>
        </button>
      )}

      {playFailed && (
        <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/70 p-6 text-center">
          <p className="text-sm text-white/80">This video can’t be played right now.</p>
          <button type="button" onClick={reload} className="px-4 py-2 rounded-full bg-white/15 hover:bg-white/25 text-sm font-semibold">
            Try again
          </button>
        </div>
      )}

      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none">
        <button type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} className={circleButton}>
          {muted ? <VolumeX size={18} /> : <Volume2 size={18} />}
        </button>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Close" className={circleButton}>
            <X size={18} />
          </button>
        )}
      </div>

      {/* creator, caption, product tags */}
      <div className="absolute inset-x-0 bottom-0 pt-24 pb-5 pl-4 pr-20 lg:pr-4 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none">
        <ProductTags video={video} videoEl={videoEl} onOpen={onOpenProduct} />
        <p className="text-[15px] font-bold drop-shadow">
          <button type="button" onClick={onOpenAccount} disabled={!video.uploader} className="pointer-events-auto hover:underline disabled:no-underline">
            {creatorName(video)}
          </button>
          {date && <span className="font-normal text-white/70"> · {date}</span>}
        </p>
        {videoTitle(video) !== UNTITLED && (
          <p className="mt-1 text-sm text-white/90 drop-shadow break-words" style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
            {videoTitle(video)}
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

      <ProgressBar videoEl={videoEl} videoId={video.id} />
    </div>
  );
}
