import type { ReactNode } from 'react';
import { Bookmark, Heart, MessageCircle, Plus, Share2 } from 'lucide-react';
import Avatar from '../../../components/Avatar';
import { compactCount } from '../../../lib/format';
import type { Video } from '../../../lib/types';
import { creatorName } from './helpers';

function RailButton({ label, caption, active, onClick, children }: { label: string; caption: string; active?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-pressed={active}
        className="w-12 h-12 rounded-full bg-neutral-800/90 hover:bg-neutral-700 flex items-center justify-center text-white transition-colors"
      >
        {children}
      </button>
      <span className="text-xs font-semibold text-white/90 min-h-[1rem]">{caption}</span>
    </div>
  );
}

interface Props {
  video: Video;
  /** Show the "+" badge on the creator's picture. */
  showFollow: boolean;
  onOpenAccount: () => void;
  onFollow: () => void;
  onLike: () => void;
  onComments: () => void;
  onFavorite: () => void;
  onShare: () => void;
}

/** The column of round buttons beside the video: creator, like, comments, save, share. */
export default function ActionRail({ video, showFollow, onOpenAccount, onFollow, onLike, onComments, onFavorite, onShare }: Props) {
  return (
    <div className="absolute right-2 bottom-24 z-10 lg:static lg:self-end lg:pb-3 flex flex-col items-center gap-4">
      {video.uploader && (
        <div className="relative mb-2">
          <button type="button" onClick={onOpenAccount} aria-label={`Open ${creatorName(video)}`} className="block w-12 h-12 rounded-full overflow-hidden ring-1 ring-white/30 bg-white">
            <Avatar src={video.uploader.avatar} size={48} alt={creatorName(video)} />
          </button>
          {showFollow && (
            <button type="button" onClick={onFollow} aria-label={`Follow ${creatorName(video)}`} className="absolute -bottom-2 left-1/2 -translate-x-1/2 w-6 h-6 rounded-full bg-[#fe2c55] flex items-center justify-center">
              <Plus size={14} strokeWidth={3} />
            </button>
          )}
        </div>
      )}
      <RailButton label={video.liked ? 'Unlike' : 'Like'} caption={compactCount(video.likes)} active={video.liked} onClick={onLike}>
        <Heart size={22} className={video.liked ? 'text-[#fe2c55]' : undefined} fill="currentColor" />
      </RailButton>
      <RailButton label="Comments" caption={compactCount(video.comments)} onClick={onComments}>
        <MessageCircle size={22} fill="currentColor" />
      </RailButton>
      <RailButton label={video.favorited ? 'Remove from favorites' : 'Add to favorites'} caption={video.favorited ? 'Saved' : 'Save'} active={video.favorited} onClick={onFavorite}>
        <Bookmark size={22} className={video.favorited ? 'text-brand-amber' : undefined} fill="currentColor" />
      </RailButton>
      <RailButton label="Share" caption={video.shares > 0 ? compactCount(video.shares) : 'Share'} onClick={onShare}>
        <Share2 size={22} fill="currentColor" />
      </RailButton>
    </div>
  );
}
