import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { Video } from '../../lib/types';
import CommentsPanel from './watch/CommentsPanel';
import RelatedPanel from './watch/RelatedPanel';
import type { Tab } from './watch/SidePanel';

interface Props {
  video: Video;
  onClose: () => void;
  onCountChange: (count: number) => void;
  /** Called when a suggestion is picked: the feed jumps to it if it is already in the list, otherwise opens it. */
  onPickRelated: (video: Video) => void;
}

const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['comments', 'Comments'],
  ['related', 'You may like'],
];

/**
 * The panel beside the feed (desktop): the "Comments" tab and, right next to it, a "You may like" tab of videos
 * related to the one being watched. Both stay mounted so switching back does not reload; "You may like" loads only
 * once it is first opened.
 */
export default function DesktopCommentsPanel({ video, onClose, onCountChange, onPickRelated }: Props) {
  const [tab, setTab] = useState<Tab>('comments');
  const [notice, setNotice] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function notify(message: string) {
    setNotice(message);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNotice(null), 2200);
  }

  return (
    <aside aria-label={`Comments and suggestions for ${video.title || 'video'}`} className="hidden h-full w-[380px] shrink-0 flex-col border-l border-white/10 bg-black lg:flex xl:w-[420px]">
      <header className="flex h-[68px] shrink-0 items-center gap-3 border-b border-white/10 px-5">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-bold text-white">{tab === 'comments' ? 'Comments' : 'You may like'}</h2>
          {video.title && <p className="truncate text-xs text-white/50">{video.title}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close panel" className="tap-target flex items-center justify-center rounded-full text-white/60 hover:bg-white/10 hover:text-white">
          <X size={20} />
        </button>
      </header>
      <div role="tablist" aria-label="Video details" className="mx-5 flex shrink-0 border-b border-white/10">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`flex-1 border-b-2 -mb-px py-3 text-[15px] font-semibold transition-colors ${tab === key ? 'border-white text-white' : 'border-transparent text-white/50 hover:text-white/80'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="relative min-h-0 flex-1">
        <div role="tabpanel" className={tab === 'comments' ? 'h-full' : 'hidden'}>
          <CommentsPanel video={video} active={tab === 'comments'} onCountChange={onCountChange} />
        </div>
        <div role="tabpanel" className={tab === 'related' ? 'h-full overflow-y-auto px-5 py-4' : 'hidden'}>
          <RelatedPanel video={video} active={tab === 'related'} onPick={onPickRelated} onNotify={notify} />
        </div>
        {notice && (
          <div role="status" className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-neutral-800 px-4 py-2 text-sm text-white shadow-lg">
            {notice}
          </div>
        )}
      </div>
    </aside>
  );
}
