import { errorMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { adminApi, PaymentRecord } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useDebounced, useFetch } from '../hooks';
import { Badge, Button, Card, EmptyState, ErrorState, Field, FormModal, Modal, PageHeader, Pagination, SearchInput, Select, Spinner, Table, Td, Th, Toolbar, fmtDateTime, inputCls, useToast } from '../ui';
import { NETWORK_LABEL, PAYMENT_LABEL, PaymentBadge, Section, Stat, Timeline, fmtUgx } from './rewardsShared';

const EVENT_LABEL: Record<string, string> = {
  created: 'Payment started', request_sent: 'Request sent to the network', request_unconfirmed: 'Could not confirm the request arrived', callback_received: 'Network sent a callback',
  status_check: 'Asked the network for the status', status_error: 'Status check failed', successful: 'Paid', failed: 'Failed', expired: 'Request expired', cancelled: 'Cancelled by an admin',
  marked_received: 'Marked as received by hand', follow_up_flagged: 'Flagged for follow-up', follow_up_resolved: 'Follow-up resolved',
};

function Setup() {
  const { data } = useFetch(() => adminApi.paymentSetup(), []);
  if (!data) return null;
  const row = (name: string, ok: boolean) => <li className="flex items-center gap-2 text-sm"><Badge tone={ok ? 'green' : 'amber'}>{ok ? 'Connected' : 'Not set up'}</Badge><span className="text-white/80">{name}</span></li>;
  return (
    <Card className="p-4 mb-5">
      <h2 className="text-white font-semibold text-sm mb-2">Mobile-money connections</h2>
      <ul className="space-y-1.5">
        {row('MTN Mobile Money', data.mtn.configured)}
        {row('Airtel Money', data.airtel.configured)}
        {data.mock && <li className="text-amber-300 text-sm">Test mode is on: payments are simulated and no money moves.</li>}
      </ul>
      {(!data.mtn.configured || !data.airtel.configured) && !data.mock && <p className="text-white/45 text-xs mt-2">Add the keys from MTN and Airtel to the server settings (see <code>.env.example</code>). A network that is not set up is hidden from users.</p>}
      {data.airtelCallbackUrl ? (
        <p className="text-white/55 text-xs mt-3 break-all">Airtel callback address to register on the Airtel developer portal:<br /><span className="text-white/80 select-all">{data.airtelCallbackUrl}</span></p>
      ) : (
        <p className="text-white/45 text-xs mt-3">Set <code>PUBLIC_API_URL</code> (an https address) so MTN and Airtel can call back. Without it payments are still confirmed, by checking every few seconds.</p>
      )}
    </Card>
  );
}

function Details({ id, onClose }: { id: string; onClose: () => void }) {
  const { data, loading, error, reload } = useFetch(() => adminApi.getPayment(id), [id]);
  const p = data?.payment;
  return (
    <Modal title={p ? `Payment ${p.ref}` : 'Payment'} size="lg" onClose={onClose}>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {p && data && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-2 items-center"><PaymentBadge status={p.status} />{p.manual && <Badge tone="blue">Recorded by hand</Badge>}</div>
          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div><dt className="text-white/40 text-xs">Amount</dt><dd className="text-white tabular-nums">{fmtUgx(p.amountUgx)}</dd></div>
            <div><dt className="text-white/40 text-xs">Network and number</dt><dd className="text-white">{NETWORK_LABEL[p.provider] ?? p.provider} · {p.phone}</dd></div>
            <div><dt className="text-white/40 text-xs">Payer</dt><dd className="text-white">{p.payer?.handle ? `@${p.payer.handle}` : '—'}</dd></div>
            <div><dt className="text-white/40 text-xs">For</dt><dd className="text-white">{p.application ? `${p.application.ref} · ${p.application.title}` : '—'}</dd></div>
            <div><dt className="text-white/40 text-xs">Network’s reference</dt><dd className="text-white break-all">{p.providerRef ?? '—'}</dd></div>
            <div><dt className="text-white/40 text-xs">Last checked with the network</dt><dd className="text-white">{p.lastCheckedAt ? fmtDateTime(p.lastCheckedAt) : 'Not yet'}</dd></div>
            {p.failureReason && p.status !== 'successful' && <div className="sm:col-span-2"><dt className="text-white/40 text-xs">Why it did not go through</dt><dd className="text-red-300">{p.failureReason}</dd></div>}
            {p.followUp && <div className="sm:col-span-2"><dt className="text-white/40 text-xs">Follow-up {p.followUpResolvedAt ? '(resolved)' : ''}</dt><dd className={p.followUpResolvedAt ? 'text-white/60' : 'text-amber-300'}>{p.followUp}</dd></div>}
          </dl>
          <Section title="What happened">
            <Timeline items={data.events.map((e) => ({ id: e.id, title: EVENT_LABEL[e.type] ?? e.type, detail: e.detail, meta: e.actor, at: e.createdAt }))} />
          </Section>
        </div>
      )}
    </Modal>
  );
}

type Action = { kind: 'received' | 'cancel' | 'resolve'; payment: PaymentRecord };

function ActionDialog({ action, onClose, onDone }: { action: Action; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const [ref, setRef] = useState('');
  const p = action.payment;
  const copy = {
    received: { title: 'Record money received', submit: 'Mark as paid', hint: `Only use this when you have seen ${fmtUgx(p.amountUgx)} arrive in the account (for example on the MTN or Airtel statement) but the network never confirmed it. The promotion goes live and this is recorded under your name.`, label: 'How you confirmed it' },
    cancel: { title: 'Stop waiting for this payment', submit: 'Cancel payment', hint: 'The network may still complete it if the payer approves. Use this only if you are sure it will not be paid.', label: 'Reason (optional)' },
    resolve: { title: 'Resolve follow-up', submit: 'Mark resolved', hint: p.followUp, label: 'What you did (for example: refunded UGX 20,000 by mobile money)' },
  }[action.kind];
  return (
    <FormModal
      title={copy.title}
      submitLabel={copy.submit}
      onClose={onClose}
      onSubmit={async () => {
        if (action.kind === 'received') await adminApi.markPaymentReceived(p.id, { providerRef: ref.trim() || undefined, note: note.trim() });
        else if (action.kind === 'cancel') await adminApi.cancelPayment(p.id, note.trim());
        else await adminApi.resolvePaymentFollowUp(p.id, note.trim());
        toast('Done');
        onDone();
      }}
    >
      <p className="text-white/60 text-sm">{copy.hint}</p>
      {action.kind === 'received' && <Field label="Network’s transaction reference (optional)"><input value={ref} maxLength={80} onChange={(e) => setRef(e.target.value)} className={inputCls} /></Field>}
      <Field label={copy.label}><textarea required={action.kind === 'received'} minLength={action.kind === 'received' ? 3 : undefined} rows={3} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} autoFocus /></Field>
    </FormModal>
  );
}

export default function PaymentsPage() {
  const { can } = useAdminAuth();
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [provider, setProvider] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [followUp, setFollowUp] = useState(false);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status, provider, dq, from, to, followUp]);
  const filters = { status, provider, q: dq, from, to, followUp };
  const summary = useFetch(() => adminApi.paymentSummary(), []);
  const { data, loading, error, reload } = useFetch(() => adminApi.listPayments({ ...filters, page, limit: 25 }), [status, provider, dq, from, to, followUp, page]);
  const [details, setDetails] = useState<string | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const manage = can('payments.manage');
  const refresh = () => { reload(); summary.reload(); };
  const s = summary.data;

  async function recheck(p: PaymentRecord) {
    setBusy(p.id);
    try {
      const r = await adminApi.recheckPayment(p.id);
      toast(`The network says: ${PAYMENT_LABEL[r.status].toLowerCase()}`);
      refresh();
    } catch (e) {
      toast(errorMessage(e, 'Could not check'), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle="Every promotion fee collected through MTN and Airtel mobile money, with the full trail for follow-up."
        actions={<Button onClick={() => adminApi.exportPayments(filters).catch((e) => toast(errorMessage(e, 'Export failed'), 'error'))}><Download size={14} /> Export CSV</Button>}
      />
      {manage && <Setup />}
      {s && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-6">
          <Stat label="Collected today" value={fmtUgx(s.collected.today.amountUgx)} sub={`${s.collected.today.count} payment${s.collected.today.count === 1 ? '' : 's'}`} />
          <Stat label="Last 7 days" value={fmtUgx(s.collected.last7Days.amountUgx)} sub={`${s.collected.last7Days.count} payments`} />
          <Stat label="Last 30 days" value={fmtUgx(s.collected.last30Days.amountUgx)} sub={s.byProvider.map((b) => `${NETWORK_LABEL[b.provider] ?? b.provider} ${fmtUgx(b.amountUgx)}`).join(' · ') || 'No payments yet'} />
          <Stat label="Success rate" value={s.successRate30d == null ? '—' : `${s.successRate30d}%`} sub="Finished payments, last 30 days" />
          <Stat label="Needs attention" value={String(s.needsFollowUp)} sub={`${s.waiting} waiting for payers`} />
        </div>
      )}
      <Toolbar>
        <SearchInput value={q} onChange={setQ} placeholder="Reference, network ref or phone number" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {Object.entries(PAYMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </Select>
        <Select value={provider} onChange={(e) => setProvider(e.target.value)} aria-label="Network">
          <option value="">MTN and Airtel</option>
          <option value="mtn">MTN</option>
          <option value="airtel">Airtel</option>
        </Select>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className={inputCls + ' !w-auto'} />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className={inputCls + ' !w-auto'} />
        <label className="flex items-center gap-2 text-sm text-white/75"><input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} /> Needs follow-up</label>
      </Toolbar>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {data && (data.payments.length === 0 ? (
        <EmptyState title="No payments" hint={status || provider || dq || from || to || followUp ? 'Nothing matches those filters.' : 'Payments appear here when approved applicants pay by mobile money.'} />
      ) : (
        <>
          <Table>
            <thead><tr><Th>Payment</Th><Th>Payer</Th><Th>For</Th><Th>Amount</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr></thead>
            <tbody>
              {data.payments.map((p) => {
                const open = p.status === 'initiated' || p.status === 'pending';
                return (
                  <tr key={p.id}>
                    <Td><p className="text-white font-mono text-xs">{p.ref}</p><p className="text-white/40 text-xs">{fmtDateTime(p.createdAt)}</p></Td>
                    <Td><p className="text-white">{p.payer?.handle ? `@${p.payer.handle}` : '—'}</p><p className="text-white/40 text-xs">{NETWORK_LABEL[p.provider] ?? p.provider} · {p.phone}</p></Td>
                    <Td className="max-w-[220px]"><p className="text-white/85 truncate">{p.application?.title ?? '—'}</p><p className="text-white/40 text-xs">{p.application?.ref}</p></Td>
                    <Td className="tabular-nums whitespace-nowrap">{fmtUgx(p.amountUgx)}</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1"><PaymentBadge status={p.status} />{p.manual && <Badge tone="blue">By hand</Badge>}{p.followUp && !p.followUpResolvedAt && <Badge tone="amber">Follow up</Badge>}</div>
                      {p.failureReason && p.status !== 'successful' && <p className="text-white/40 text-xs mt-1 max-w-[220px]">{p.failureReason}</p>}
                    </Td>
                    <Td className="text-right whitespace-nowrap">
                      <Button size="sm" onClick={() => setDetails(p.id)}>Details</Button>
                      {manage && (open || p.status === 'expired') && <Button size="sm" className="ml-1.5" loading={busy === p.id} onClick={() => recheck(p)}>Re-check</Button>}
                      {manage && p.status !== 'successful' && <Button size="sm" className="ml-1.5" onClick={() => setAction({ kind: 'received', payment: p })}>Mark received</Button>}
                      {manage && open && <Button size="sm" variant="danger" className="ml-1.5" onClick={() => setAction({ kind: 'cancel', payment: p })}>Cancel</Button>}
                      {manage && p.followUp && !p.followUpResolvedAt && <Button size="sm" variant="primary" className="ml-1.5" onClick={() => setAction({ kind: 'resolve', payment: p })}>Resolve</Button>}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
          <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit} onChange={setPage} />
        </>
      ))}
      {details && <Details id={details} onClose={() => setDetails(null)} />}
      {action && <ActionDialog action={action} onClose={() => setAction(null)} onDone={refresh} />}
    </>
  );
}
