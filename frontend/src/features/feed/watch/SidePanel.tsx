import type { RefObject } from 'react';
import type { Video } from '../../../lib/types';
import CommentsPanel from './CommentsPanel';
import RelatedPanel from './RelatedPanel';

export type Tab = 'comments' | 'related';

const TABS: ReadonlyArray<readonly [Tab, string]> = [
  ['comments', 'Comments'],
  ['related', 'You may like'],
];

interface Props {
  video: Video;
  tab: Tab;
  onTabChange: (tab: Tab) => void;
  onPickRelated: (v: Video) => void;
  onCommentCount: (n: number) => void;
  onNotify: (message: string) => void;
  panelRef: RefObject<HTMLElement>;
}

/**
 * The panel beside the video: "Comments" and "You may like" tabs. Both stay mounted (the hidden one is not drawn),
 * so switching back does not reload anything; each loads only once its tab is first opened.
 */
export default function SidePanel({ video, tab, onTabChange, onPickRelated, onCommentCount, onNotify, panelRef }: Props) {
  return (
    <aside ref={panelRef} className="shrink-0 lg:w-[420px] xl:w-[460px] lg:border-l border-white/10 flex flex-col min-h-[70dvh] lg:min-h-0 lg:h-full bg-black">
      <div role="tablist" aria-label="Video details" className="mx-6 flex border-b border-white/10 shrink-0">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            onClick={() => onTabChange(key)}
            className={`flex-1 py-4 text-[17px] font-semibold border-b-2 -mb-px transition-colors ${tab === key ? 'text-white border-white' : 'text-white/50 border-transparent hover:text-white/80'}`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 relative">
        <div role="tabpanel" className={tab === 'comments' ? 'h-full' : 'hidden'}>
          <CommentsPanel video={video} active={tab === 'comments'} onCountChange={onCommentCount} />
        </div>
        <div role="tabpanel" className={tab === 'related' ? 'h-full overflow-y-auto px-6 py-5' : 'hidden'}>
          <RelatedPanel video={video} active={tab === 'related'} onPick={onPickRelated} onNotify={onNotify} />
        </div>
      </div>
    </aside>
  );
}
