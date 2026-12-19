import { useState } from 'react';
import { Bookmark, Download, EyeOff, Flag, ChevronLeft, ShoppingBag, Tag } from 'lucide-react';
import { Sheet } from '../../components/ui';

type ReportReason = 'spam' | 'inappropriate' | 'copyright' | 'other';

interface Props {
  favorited: boolean;
  reported: boolean;
  reportBusy: boolean;
  onFavorite: () => void;
  onDownload: () => void;
  onReport: (reason: ReportReason) => void;
  /** Offered on other people's videos in the feeds: drop this video and show less like it. */
  onNotInterested?: () => void;
  /** The viewer is this video's creator: offer product pinning. */
  isOwn?: boolean;
  onPinProducts?: () => void;
  onOpenSaved: () => void;
  onClose: () => void;
}

const REASONS: ReportReason[] = ['spam', 'inappropriate', 'copyright', 'other'];

/**
 * The less-used per-video actions (favorite, download, report) live
 * here instead of each being its own icon stacked on the video —
 * that stack was most of the clutter on the right edge. Opens only
 * when asked for, so the video itself stays clear.
 */
export default function VideoMoreSheet({ favorited, reported, reportBusy, onFavorite, onDownload, onReport, onNotInterested, isOwn, onPinProducts, onOpenSaved, onClose }: Props) {
  const [view, setView] = useState<'menu' | 'report'>('menu');
  const row = 'flex items-center gap-3.5 w-full px-4 py-3.5 text-left hover:bg-white/5 disabled:opacity-50';

  return (
    <Sheet
      title="More"
      closeLabel="Close"
      onClose={onClose}
      widthClass="sm:max-w-sm"
      headerLeft={
        view === 'report' ? (
          <button type="button" onClick={() => setView('menu')} className="flex items-center gap-1 text-fg text-[15px] font-bold">
            <ChevronLeft size={18} /> Report this video
          </button>
        ) : undefined
      }
    >
        {view === 'menu' ? (
          <div className="py-1">
            <button
              type="button"
              onClick={() => {
                onFavorite();
                onClose();
              }}
              className={row}
            >
              <Bookmark size={20} className={favorited ? 'text-brand-amber' : 'text-fg-muted'} fill={favorited ? 'currentColor' : 'none'} />
              <span className="text-fg text-sm font-semibold">{favorited ? 'Remove from favorites' : 'Add to favorites'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDownload();
                onClose();
              }}
              className={row}
            >
              <Download size={20} className="text-fg-muted" />
              <span>
                <span className="block text-fg text-sm font-semibold">Download</span>
                <span className="block text-fg-faint text-xs">Saved with a piitrade.com watermark. You can also hold the video for 3 seconds.</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onOpenSaved();
                onClose();
              }}
              className={row}
            >
              <ShoppingBag size={20} className="text-fg-muted" />
              <span className="text-fg text-sm font-semibold">Saved items</span>
            </button>
            {isOwn && onPinProducts && (
              <button
                type="button"
                onClick={() => {
                  onPinProducts();
                  onClose();
                }}
                className={row}
              >
                <Tag size={20} className="text-fg-muted" />
                <span>
                  <span className="block text-fg text-sm font-semibold">Pin products to this video</span>
                  <span className="block text-fg-faint text-xs">Show shop tags at the right moments and earn points on sales.</span>
                </span>
              </button>
            )}
            {!isOwn && onNotInterested && (
              <button
                type="button"
                onClick={() => {
                  onNotInterested();
                  onClose();
                }}
                className={row}
              >
                <EyeOff size={20} className="text-fg-muted" />
                <span>
                  <span className="block text-fg text-sm font-semibold">Not interested</span>
                  <span className="block text-fg-faint text-xs">See fewer videos like this.</span>
                </span>
              </button>
            )}
            <button type="button" onClick={() => setView('report')} disabled={reported} className={row}>
              <Flag size={20} className={reported ? 'text-brand-orange' : 'text-fg-muted'} fill={reported ? 'currentColor' : 'none'} />
              <span className="text-fg text-sm font-semibold">{reported ? 'Reported — thank you' : 'Report'}</span>
            </button>
          </div>
        ) : (
          <div className="py-1">
            {REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                disabled={reportBusy}
                onClick={() => {
                  onReport(reason);
                  onClose();
                }}
                className={`${row} text-fg text-sm font-semibold capitalize`}
              >
                {reason}
              </button>
            ))}
          </div>
        )}
    </Sheet>
  );
}
