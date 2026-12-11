import { ReactNode } from 'react';

/** Centered card used by the admin sign-in and register screens. */
export default function AuthShell({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-canvas bg-[radial-gradient(60%_45%_at_50%_0%,rgba(245,89,6,0.16),transparent)] flex items-center justify-center px-4 py-10">
      <div className="w-full max-w-sm">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <span className="w-10 h-10 rounded-[12px] bg-brand-orange grid place-items-center text-white font-extrabold">P</span>
          <span className="text-white font-bold text-lg">Piitrade Admin</span>
        </div>
        <div className="bg-raised ring-1 ring-line shadow-float rounded-card p-6 space-y-4">
          <div>
            <h1 className="text-fg text-xl font-extrabold tracking-tight">{title}</h1>
            {subtitle && <p className="text-fg-muted text-sm mt-1">{subtitle}</p>}
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}
