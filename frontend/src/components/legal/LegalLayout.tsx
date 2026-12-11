import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';

interface Props {
  title: string;
  lastUpdated: string;
  children: React.ReactNode;
}

// Public, like the rest of the app: a prospective user can read these before creating an account.
export default function LegalLayout({ title, lastUpdated, children }: Props) {
  return (
    <div className="min-h-dvh w-full bg-canvas">
      <div className="safe-top flex items-center gap-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] py-3 border-b border-line sticky top-0 bg-black/95 backdrop-blur z-10">
        <Link to="/" aria-label="Back" className="tap-target -ml-2 text-white flex items-center justify-center">
          <ArrowLeft size={22} />
        </Link>
        <div>
          <h1 className="text-white font-semibold text-base">{title}</h1>
          <p className="text-fg-faint text-xs">Last updated {lastUpdated}</p>
        </div>
      </div>
      <div className="max-w-2xl mx-auto px-5 py-6 pb-16 text-fg text-sm leading-relaxed space-y-5 [&_h2]:text-white [&_h2]:font-semibold [&_h2]:text-base [&_h2]:pt-3 [&_h2]:mb-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-brand-amber [&_a]:underline">
        {children}
      </div>
    </div>
  );
}
