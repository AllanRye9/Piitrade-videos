import { errorMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { adminApi, PointLedgerEntry, SiteSettings } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useDebounced, useFetch } from '../hooks';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormModal, PageHeader, Pagination, SearchInput, Select, Spinner, Table, Td, Th, Toolbar, cx, fmtDateTime, fmtNum, inputCls, useToast } from '../ui';
import { Stat, TabBar } from './rewardsShared';

const KIND: Record<PointLedgerEntry['kind'], string> = { earn: 'Earned from a sale', spend: 'Used for a promotion', refund: 'Returned', reversal: 'Taken back (refund)', adjust: 'Adjusted by admin' };
const STATUS_TONE = { pending: 'amber', available: 'green', posted: 'neutral', void: 'red' } as const;
const STATUS_LABEL = { pending: 'On hold', available: 'Usable', posted: 'Posted', void: 'Cancelled' } as const;

function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cx('flex items-start gap-3 py-1', disabled ? 'opacity-60' : 'cursor-pointer')}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={cx('relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors', checked ? 'bg-brand-orange' : 'bg-white/15')}>
        <span className={cx('absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform', checked && 'translate-x-5')} />
      </button>
      <span className="min-w-0"><span className="block text-white text-sm font-medium">{label}</span>{hint && <span className="block text-fg-faint text-xs mt-0.5">{hint}</span>}</span>
    </label>
  );
}

function Rules() {
  const { can } = useAdminAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => adminApi.getSettings(), []);
  const [rw, setRw] = useState<SiteSettings['rewards'] | null>(null);
  const [pr, setPr] = useState<SiteSettings['promotions'] | null>(null);
  const [ci, setCi] = useState<SiteSettings['checkIn'] | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { if (data) { setRw(data.settings.rewards); setPr(data.settings.promotions); setCi(data.settings.checkIn); } }, [data]);
  const edit = can('settings.edit');
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!rw || !pr || !ci) return null;
  const num = (v: string) => (v === '' ? 0 : Number(v));
  const field = (label: string, key: keyof SiteSettings['rewards'], hint: string, min = 0) => (
    <Field label={label} hint={hint}><input type="number" min={min} step="any" disabled={!edit} value={rw[key] as number} onChange={(e) => setRw({ ...rw, [key]: num(e.target.value) })} className={inputCls} /></Field>
  );
  return (
    <form className="space-y-6 max-w-3xl" onSubmit={async (e) => {
      e.preventDefault();
      setSaving(true);
      try { await adminApi.saveSettings({ rewards: rw, promotions: pr, checkIn: ci }); toast('Saved'); reload(); } catch (err) { toast(errorMessage(err, 'Could not save'), 'error'); } finally { setSaving(false); }
    }}>
      <Card className="p-5 space-y-4">
        <h2 className="text-white font-semibold">How creators earn points</h2>
        <Toggle label="Points programme is on" hint="When off, sales are still recorded but earn nothing." checked={rw.enabled} onChange={(v) => setRw({ ...rw, enabled: v })} disabled={!edit} />
        <div className="grid sm:grid-cols-2 gap-4">
          {field('Order value per point', 'unitsPerPoint', 'Default for shops. 10,000 means a UGX 50,000 sale earns 5 points. A shop can have its own rate in Shops.', 1)}
          {field('Minimum points per sale', 'minPointsPerSale', 'Every credited sale earns at least this many. Points start at 1.', 1)}
          {field('Most points per sale', 'maxPointsPerSale', '0 = no limit. Stops one very large order from earning a huge amount.')}
          {field('Days on hold', 'holdDays', 'New points can’t be used for this long, so a refunded order can still cancel them. 0 = usable at once.')}
        </div>
      </Card>
      <Card className="p-5 space-y-4">
        <h2 className="text-white font-semibold">Daily check-in</h2>
        <Toggle label="Daily check-in is on" hint="Signed-in creators tap Check in once a day (Kampala time) and earn points at once. Missing a day restarts the streak." checked={ci.enabled} onChange={(v) => setCi({ ...ci, enabled: v })} disabled={!edit} />
        <div className="grid sm:grid-cols-3 gap-4">
          <Field label="Points per day"><input type="number" min={0} max={100} disabled={!edit} value={ci.dailyPoints} onChange={(e) => setCi({ ...ci, dailyPoints: num(e.target.value) })} className={inputCls} /></Field>
          <Field label="Streak length (days)" hint="Every this many days in a row earns the bonus. 0 = no bonus."><input type="number" min={0} max={60} disabled={!edit} value={ci.streakDays} onChange={(e) => setCi({ ...ci, streakDays: num(e.target.value) })} className={inputCls} /></Field>
          <Field label="Streak bonus (points)"><input type="number" min={0} max={1000} disabled={!edit} value={ci.streakBonus} onChange={(e) => setCi({ ...ci, streakBonus: num(e.target.value) })} className={inputCls} /></Field>
        </div>
      </Card>
      <Card className="p-5 space-y-4">
        <h2 className="text-white font-semibold">Using points to buy promotions</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          {field('Points needed before they can be used', 'redeemThreshold', 'A creator must have at least this many usable points, and enough to cover the price, to pay with points.')}
          <Field label="Hours to pay after approval" hint="After this the application lapses."><input type="number" min={1} max={720} disabled={!edit} value={pr.payWindowHours} onChange={(e) => setPr({ ...pr, payWindowHours: num(e.target.value) })} className={inputCls} /></Field>
          <Field label="Applications waiting per person" hint="Stops one person filling the review queue."><input type="number" min={1} max={50} disabled={!edit} value={pr.maxOpenPerUser} onChange={(e) => setPr({ ...pr, maxOpenPerUser: num(e.target.value) })} className={inputCls} /></Field>
        </div>
        <div className="space-y-1">
          <Toggle label="Product promotion is open" hint="When off, nobody can apply or pay with points. Live promotions keep running." checked={pr.enabled} onChange={(v) => setPr({ ...pr, enabled: v })} disabled={!edit} />
        </div>
      </Card>
      {edit && <Button type="submit" variant="primary" loading={saving}>Save changes</Button>}
    </form>
  );
}

function AdjustDialog({ handle, onClose, onDone }: { handle?: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [h, setH] = useState(handle ?? '');
  const [points, setPoints] = useState('');
  const [note, setNote] = useState('');
  return (
    <FormModal title="Adjust points" submitLabel="Apply" onClose={onClose} onSubmit={async () => { await adminApi.adjustPoints({ handle: h.trim(), points: Number(points), note: note.trim() }); toast('Points adjusted'); onDone(); }}>
      <p className="text-fg-muted text-sm">For corrections and goodwill. It is recorded under your name and the creator is told.</p>
      <Field label="Creator’s @handle"><input required value={h} onChange={(e) => setH(e.target.value)} className={inputCls} placeholder="@maria" /></Field>
      <Field label="Points" hint="Use a minus sign to remove, for example -20. Balances can’t go below zero."><input required type="number" step={1} value={points} onChange={(e) => setPoints(e.target.value)} className={inputCls} /></Field>
      <Field label="Reason (the creator will see this)"><textarea required minLength={3} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Field>
    </FormModal>
  );
}

function Balances({ onAdjust }: { onAdjust: (h: string) => void }) {
  const { can } = useAdminAuth();
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const { data, loading, error, reload } = useFetch(() => adminApi.pointHolders(dq), [dq]);
  return (
    <>
      <Toolbar><SearchInput value={q} onChange={setQ} placeholder="Search @handle" /></Toolbar>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {data && (data.holders.length === 0 ? <EmptyState title="No balances yet" hint="Creators appear here once a shop reports a sale from one of their videos." /> : (
        <Table>
          <thead><tr><Th>Creator</Th><Th>Usable</Th><Th>On hold</Th><Th className="text-right">Actions</Th></tr></thead>
          <tbody>
            {data.holders.map((h) => (
              <tr key={h.sessionId}>
                <Td className="text-white font-medium">{h.handle ? `@${h.handle}` : '—'}</Td>
                <Td className="tabular-nums">{fmtNum(h.available)}</Td>
                <Td className="tabular-nums text-fg-muted">{fmtNum(h.pending)}</Td>
                <Td className="text-right">{can('points.manage') && h.handle && <Button size="sm" onClick={() => onAdjust(h.handle!)}>Adjust</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}
    </>
  );
}

function Ledger() {
  const { can } = useAdminAuth();
  const toast = useToast();
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [kind, status, dq]);
  const { data, loading, error, reload } = useFetch(() => adminApi.pointLedger({ kind, status, q: dq, page, limit: 25 }), [kind, status, dq, page]);
  const [reverse, setReverse] = useState<PointLedgerEntry | null>(null);
  const [note, setNote] = useState('');
  const manage = can('points.manage');
  return (
    <>
      <Toolbar>
        <SearchInput value={q} onChange={setQ} placeholder="Search @handle" />
        <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type"><option value="">All types</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="State"><option value="">All states</option>{Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
      </Toolbar>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {data && (data.entries.length === 0 ? <EmptyState title="No entries" hint="Every change to anyone’s points is listed here, and nothing is ever deleted." /> : (
        <>
          <Table>
            <thead><tr><Th>When</Th><Th>Creator</Th><Th>What</Th><Th>Points</Th><Th>State</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e.id}>
                  <Td className="whitespace-nowrap">{fmtDateTime(e.createdAt)}</Td>
                  <Td className="text-white">{e.creator ? `@${e.creator}` : '—'}</Td>
                  <Td><p className="text-fg">{KIND[e.kind]}</p>{(e.note || e.adminEmail) && <p className="text-fg-faint text-xs max-w-[280px] truncate">{e.note}{e.adminEmail ? ` · ${e.adminEmail}` : ''}</p>}</Td>
                  <Td className={cx('tabular-nums font-semibold', e.points < 0 ? 'text-red-300' : 'text-emerald-300')}>{e.points > 0 ? '+' : ''}{e.points}</Td>
                  <Td><Badge tone={STATUS_TONE[e.status]}>{STATUS_LABEL[e.status]}</Badge>{e.status === 'pending' && e.availableAt && <p className="text-fg-faint text-xs mt-1">Usable {fmtDateTime(e.availableAt)}</p>}</Td>
                  <Td className="text-right whitespace-nowrap">
                    {manage && e.kind === 'earn' && e.status === 'pending' && <Button size="sm" onClick={async () => { try { await adminApi.releasePoints(e.id); toast('Released'); reload(); } catch (err) { toast(errorMessage(err, 'Could not release'), 'error'); } }}>Release now</Button>}
                    {manage && e.kind === 'earn' && e.status !== 'void' && <Button size="sm" variant="danger" className="ml-1.5" onClick={() => { setNote(''); setReverse(e); }}>Take back</Button>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
          <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit} onChange={setPage} />
        </>
      ))}
      {reverse && (
        <FormModal title="Take back earned points" submitLabel="Take back" onClose={() => setReverse(null)} onSubmit={async () => { await adminApi.reversePoints(reverse.id, note.trim()); toast('Points taken back'); reload(); }}>
          <p className="text-fg-muted text-sm">{reverse.points} points {reverse.creator ? `earned by @${reverse.creator}` : ''} will be {reverse.status === 'pending' ? 'cancelled' : 'removed'}. If they have already been used the balance can go below zero.</p>
          <Field label="Reason"><textarea required minLength={3} rows={2} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} autoFocus /></Field>
        </FormModal>
      )}
    </>
  );
}

export default function PointsPage() {
  const { can } = useAdminAuth();
  const [tab, setTab] = useState('overview');
  const [adjust, setAdjust] = useState<string | null>(null);
  const summary = useFetch(() => adminApi.pointsSummary(), []);
  const s = summary.data;
  return (
    <>
      <PageHeader title="Points" subtitle="Creators earn points when a shop reports a sale that came from their video. Points can pay for a product promotion once they reach your threshold." actions={can('points.manage') ? <Button onClick={() => setAdjust('')}>Adjust points</Button> : undefined} />
      {s && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
          <Stat label="Usable now" value={fmtNum(s.outstanding)} sub={`Held by ${fmtNum(s.holders)} creator${s.holders === 1 ? '' : 's'}`} />
          <Stat label="On hold" value={fmtNum(s.pending)} sub="Not usable yet" />
          <Stat label="Earned, last 30 days" value={fmtNum(s.earnedLast30Days)} />
          <Stat label="Earned, ever" value={fmtNum(s.issued)} />
          <Stat label="Used for promotions" value={fmtNum(s.spent)} />
        </div>
      )}
      <TabBar value={tab} onChange={setTab} tabs={[{ id: 'overview', label: 'Rules' }, { id: 'balances', label: 'Balances' }, { id: 'ledger', label: 'Ledger' }]} />
      {tab === 'overview' && <Rules />}
      {tab === 'balances' && <Balances onAdjust={setAdjust} />}
      {tab === 'ledger' && <Ledger />}
      {adjust !== null && <AdjustDialog handle={adjust || undefined} onClose={() => setAdjust(null)} onDone={() => summary.reload()} />}
    </>
  );
}
