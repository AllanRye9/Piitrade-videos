import { ChevronDown, ChevronUp } from 'lucide-react';

const arrow = 'w-14 h-14 rounded-full bg-neutral-800/90 hover:bg-neutral-700 disabled:opacity-30 disabled:hover:bg-neutral-800/90 flex items-center justify-center';

/** Previous / next video buttons (desktop layout only). */
export default function NavArrows({ canGoPrev, canGoNext, onGo }: { canGoPrev: boolean; canGoNext: boolean; onGo: (delta: number) => void }) {
  return (
    <div className="hidden lg:flex absolute right-6 top-1/2 -translate-y-1/2 flex-col gap-3">
      <button type="button" onClick={() => onGo(-1)} disabled={!canGoPrev} aria-label="Previous video" className={arrow}>
        <ChevronUp size={26} />
      </button>
      <button type="button" onClick={() => onGo(1)} disabled={!canGoNext} aria-label="Next video" className={arrow}>
        <ChevronDown size={26} />
      </button>
    </div>
  );
}
