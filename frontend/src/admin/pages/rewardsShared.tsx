import { ReactNode } from 'react';
import { PaymentStatus, PromotionStatus } from '../adminApi';
import { Badge, Card, fmtDateTime } from '../ui';

export const fmtUgx = (n: number) => `UGX ${n.toLocaleString('en-US')}`;

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="p-4">
      <p className="text-white/50 text-xs font-medium uppercase tracking-wide">{label}</p>
      <p className="text-white text-xl font-bold mt-2 tabular-nums break-words">{value}</p>
      {sub && <p className="text-white/40 text-xs mt-1">{sub}</p>}
    </Card>
  );
}

type Tone = 'neutral' | 'green' | 'red' | 'amber' | 'orange' | 'blue';

export const PROMOTION_LABEL: Record<PromotionStatus, string> = {
  pending_review: 'Needs review',
  approved: 'Awaiting payment',
  active: 'Live',
  suspended: 'Paused',
  completed: 'Finished',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
  lapsed: 'Not paid in time',
};
const PROMOTION_TONE: Record<PromotionStatus, Tone> = { pending_review: 'amber', approved: 'blue', active: 'green', suspended: 'orange', completed: 'neutral', rejected: 'red', cancelled: 'neutral', lapsed: 'neutral' };
export const PromotionBadge = ({ status }: { status: PromotionStatus }) => <Badge tone={PROMOTION_TONE[status]}>{PROMOTION_LABEL[status]}</Badge>;

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  initiated: 'Starting',
  pending: 'Waiting for payer',
  successful: 'Paid',
  failed: 'Failed',
  expired: 'Expired',
  cancelled: 'Cancelled',
};
const PAYMENT_TONE: Record<PaymentStatus, Tone> = { initiated: 'amber', pending: 'amber', successful: 'green', failed: 'red', expired: 'neutral', cancelled: 'neutral' };
export const PaymentBadge = ({ status }: { status: PaymentStatus }) => <Badge tone={PAYMENT_TONE[status]}>{PAYMENT_LABEL[status]}</Badge>;

export const NETWORK_LABEL: Record<string, string> = { mtn: 'MTN', airtel: 'Airtel', mock: 'Test' };

/** A vertical trail of dated entries — used for an application's follow-up history and a payment's event log. */
export function Timeline({ items }: { items: Array<{ id: string; title: string; detail?: string; meta: string; at: string; tone?: 'internal' }> }) {
  if (items.length === 0) return <p className="text-white/40 text-sm">Nothing yet.</p>;
  return (
    <ol className="space-y-3 border-l border-white/10 ml-1.5 pl-4">
      {items.map((it) => (
        <li key={it.id} className="relative">
          <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-white/40" />
          <p className="text-white text-sm font-medium">
            {it.title}
            {it.tone === 'internal' && <span className="ml-2 align-middle"><Badge tone="amber">Team only</Badge></span>}
          </p>
          {it.detail && <p className="text-white/65 text-sm break-words">{it.detail}</p>}
          <p className="text-white/35 text-xs">{it.meta} · {fmtDateTime(it.at)}</p>
        </li>
      ))}
    </ol>
  );
}

export function Section({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-white font-semibold text-sm">{title}</h3>
        {actions}
      </div>
      {children}
    </section>
  );
}

export const TabBar = ({ tabs, value, onChange }: { tabs: Array<{ id: string; label: string }>; value: string; onChange: (id: string) => void }) => (
  <div role="tablist" className="flex gap-1 border-b border-white/10 mb-5 overflow-x-auto">
    {tabs.map((t) => (
      <button
        key={t.id}
        role="tab"
        aria-selected={value === t.id}
        onClick={() => onChange(t.id)}
        className={`px-3.5 py-2 text-sm font-semibold whitespace-nowrap -mb-px border-b-2 ${value === t.id ? 'text-white border-brand-orange' : 'text-white/50 border-transparent hover:text-white/80'}`}
      >
        {t.label}
      </button>
    ))}
  </div>
);
