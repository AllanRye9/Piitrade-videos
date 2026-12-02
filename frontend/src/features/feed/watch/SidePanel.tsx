import type { Video } from '../../../lib/types';
import CommentsPanel from './CommentsPanel';
import RelatedPanel from './RelatedPanel';
import type { NodeRef, Tab } from './types';

const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['comments', 'Comments'],
  ['related', 'You may like'],
];

interface Props {
  video: Video;
  tab: Tab;
  onTab: (tab: Tab) => void;
  panelRef: NodeRef<HTMLElement>;
  onCountChange: (videoId: string, count: number) => void;
  onPickRelated: (v: Video) => void;
  onNotify: (message: string) => void;
}

/** Right-hand panel (below the video on small screens): "Comments" and "You may like" tabs. */
export default function SidePanel({ video, tab, onTab, panelRef, onCountChange, onPickRelated, onNotify }: Props) {
  return (
    <aside ref={panelRef} className="shrink-0 lg:w-[420px] xl:w-[460px] lg:border-l border-white/10 flex flex-col min-h-[70dvh] lg:min-h-0 lg:h-full bg-black">
      <div role="tablist" aria-label="Video details" className="mx-6 flex border-b border-white/10 shrink-0">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => onTab(key)}
            className={`flex-1 py-4 text-[17px] font-semibold border-b-2 -mb-px transition-colors ${tab === key ? 'text-white border-white' : 'text-white/50 border-transparent hover:text-white/80'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 relative">
        <div role="tabpanel" className={tab === 'comments' ? 'h-full' : 'hidden'}>
          <CommentsPanel videoId={video.id} commentCount={video.comments} active={tab === 'comments'} onCountChange={onCountChange} />
        </div>
        <div role="tabpanel" className={tab === 'related' ? 'h-full overflow-y-auto px-6 py-5' : 'hidden'}>
          <RelatedPanel videoId={video.id} hashtags={video.hashtags} uploaderHandle={video.uploader?.handle} active={tab === 'related'} onPick={onPickRelated} onNotify={onNotify} />
        </div>
      </div>
    </aside>
  );
}
