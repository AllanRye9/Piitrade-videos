import { X } from 'lucide-react';
import type { Video } from '../../lib/types';
import CommentsPanel from './watch/CommentsPanel';

interface Props {
  video: Video;
  onClose: () => void;
  onCountChange: (count: number) => void;
}

export default function DesktopCommentsPanel({ video, onClose, onCountChange }: Props) {
  return (
    <aside aria-label={`Comments for ${video.title || 'video'}`} className="hidden h-full w-[380px] shrink-0 flex-col border-l border-white/10 bg-black lg:flex xl:w-[420px]">
      <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-white/10 px-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-white">Comments</h2>
          {video.title && <p className="truncate text-xs text-white/50">{video.title}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close comments" className="tap-target flex items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
          <X size={20} />
        </button>
      </header>
      <div className="min-h-0 flex-1">
        <CommentsPanel video={video} active onCountChange={onCountChange} />
      </div>
    </aside>
  );
}
