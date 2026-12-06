import { errorMessage } from '../../lib/errors';
import { useEffect, useState } from 'react';
import { adminApi, PromotionApplicationRecord, PromotionPackage, PromotionStatus } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useDebounced, useFetch } from '../hooks';
import { Badge, Button, ConfirmDialog, EmptyState, ErrorState, Field, FormModal, Modal, PageHeader, Pagination, SearchInput, Select, Spinner, Table, Td, Th, Toolbar, fmtDate, fmtDateTime, inputCls, useToast } from '../ui';
import { NETWORK_LABEL, PROMOTION_LABEL, PaymentBadge, PromotionBadge, Section, TabBar, Timeline, fmtUgx } from './rewardsShared';

const STATUS_ORDER: PromotionStatus[] = ['pending_review', 'approved', 'active', 'suspended', 'completed', 'rejected', 'cancelled', 'lapsed'];

type Dialog = 'approve' | 'reject' | 'suspend' | 'extend' | 'cancel' | 'note' | 'resume' | null;

function ApproveDialog({ app, onClose, onDone }: { app: PromotionApplicationRecord; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [fee, setFee] = useState(String(app.package?.feeUgx ?? 0));
  const [pts, setPts] = useState(String(app.package?.pointsCost ?? 0));
  const [note, setNote] = useState('');
  return (
    <FormModal
      title={`Approve · ${app.title}`}
      submitLabel={Number(fee) === 0 ? 'Approve and go live' : 'Approve'}
      onClose={onClose}
      onSubmit={async () => {
        await adminApi.approvePromotion(app.id, { feeUgx: Number(fee), pointsCost: Number(pts), note: note.trim() || undefined });
        toast(Number(fee) === 0 ? 'Approved — the promotion is live' : 'Approved — the applicant has been asked to pay');
        onDone();
      }}
    >
      <p className="text-white/60 text-sm">The applicant is told the fee and has the payment window to pay it. Nothing is charged until they do.</p>
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Fee (UGX)" hint="Set 0 to sponsor this promotion: it goes live straight away.">
          <input required type="number" min={0} step={1} value={fee} onChange={(e) => setFee(e.target.value)} className={inputCls} />
        </Field>
        <Field label="Price in points" hint="0 = cannot be paid with points.">
          <input required type="number" min={0} step={1} value={pts} onChange={(e) => setPts(e.target.value)} className={inputCls} />
        </Field>
      </div>
      <Field label="Message to the applicant (optional)">
        <textarea rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} />
      </Field>
    </FormModal>
  );
}

function ReasonDialog({ title, label, submit, cta, danger, onClose, onSubmit }: { title: string; label: string; submit: string; cta?: string; danger?: boolean; onClose: () => void; onSubmit: (text: string) => Promise<void> }) {
  const [text, setText] = useState('');
  return (
    <FormModal title={title} submitLabel={submit} onClose={onClose} onSubmit={() => onSubmit(text.trim())}>
      {cta && <p className={danger ? 'text-red-300 text-sm' : 'text-white/60 text-sm'}>{cta}</p>}
      <Field label={label}>
        <textarea required minLength={3} rows={3} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} autoFocus />
      </Field>
    </FormModal>
  );
}

function ApplicationModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const { can } = useAdminAuth();
  const { data, loading, error, reload } = useFetch(() => adminApi.getPromotion(id), [id]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [days, setDays] = useState('7');
  const [refund, setRefund] = useState(true);
  const [noteText, setNoteText] = useState('');
  const [visible, setVisible] = useState(false);
  const manage = can('promotions.manage');
  const done = (msg: string) => () => { if (msg) toast(msg); setDialog(null); reload(); onChanged(); };

  const app = data?.application;
  return (
    <Modal title={app ? `${app.ref} · ${app.title}` : 'Application'} size="xl" onClose={onClose}>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {app && data && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <PromotionBadge status={app.status} />
            {app.paidWith && <Badge tone="green">Paid with {app.paidWith === 'momo' ? 'mobile money' : app.paidWith}</Badge>}
          </div>

          <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-3 text-sm">
            <div><dt className="text-white/40 text-xs">Applicant</dt><dd className="text-white">{app.applicant?.handle ? `@${app.applicant.handle}` : '—'}</dd></div>
            <div><dt className="text-white/40 text-xs">Shop</dt><dd className="text-white">{app.shop?.name ?? '—'}</dd></div>
            <div className="sm:col-span-2"><dt className="text-white/40 text-xs">Product</dt><dd><a href={app.productUrl} target="_blank" rel="noreferrer noopener" className="text-sky-300 underline break-all">{app.productUrl}</a></dd></div>
            {app.description && <div className="sm:col-span-2"><dt className="text-white/40 text-xs">Description</dt><dd className="text-white/85 whitespace-pre-wrap">{app.description}</dd></div>}
            <div><dt className="text-white/40 text-xs">Package</dt><dd className="text-white">{app.package ? `${app.package.name} · ${app.package.durationDays} days` : '—'}</dd></div>
            <div><dt className="text-white/40 text-xs">Fee</dt><dd className="text-white tabular-nums">{app.status === 'pending_review' && app.package ? `${fmtUgx(app.package.feeUgx)} (package price)` : `${fmtUgx(app.feeUgx)}${app.pointsCost ? ` or ${app.pointsCost} points` : ''}`}</dd></div>
            {app.payBy && app.status === 'approved' && <div><dt className="text-white/40 text-xs">Pay by</dt><dd className="text-white">{fmtDateTime(app.payBy)}</dd></div>}
            {app.startsAt && <div><dt className="text-white/40 text-xs">Runs</dt><dd className="text-white">{fmtDate(app.startsAt)} → {fmtDate(app.endsAt)}</dd></div>}
            {app.status !== 'pending_review' && <div><dt className="text-white/40 text-xs">Clicks while live</dt><dd className="text-white tabular-nums">{app.clicks}</dd></div>}
            {app.reviewNote && <div className="sm:col-span-2"><dt className="text-white/40 text-xs">Message to applicant</dt><dd className="text-white/85">{app.reviewNote}</dd></div>}
          </dl>

          {manage && (
            <div className="flex flex-wrap gap-2">
              {app.status === 'pending_review' && <><Button variant="primary" onClick={() => setDialog('approve')}>Approve…</Button><Button variant="danger" onClick={() => setDialog('reject')}>Reject…</Button></>}
              {app.status === 'active' && <Button onClick={() => setDialog('suspend')}>Pause…</Button>}
              {app.status === 'suspended' && <Button onClick={() => setDialog('resume')}>Resume</Button>}
              {(app.status === 'active' || app.status === 'suspended') && <Button onClick={() => setDialog('extend')}>Extend…</Button>}
              {['pending_review', 'approved', 'active', 'suspended', 'lapsed'].includes(app.status) && <Button variant="danger" onClick={() => setDialog('cancel')}>Cancel…</Button>}
            </div>
          )}

          <Section title="Payments">
            {data.payments.length === 0 ? <p className="text-white/40 text-sm">No payment attempts yet.</p> : (
              <ul className="space-y-2">
                {data.payments.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm bg-white/5 rounded-lg px-3 py-2">
                    <span className="text-white font-medium tabular-nums">{fmtUgx(p.amountUgx)}</span>
                    <span className="text-white/60">{NETWORK_LABEL[p.provider] ?? p.provider} · {p.phone}</span>
                    <PaymentBadge status={p.status} />
                    {p.manual && <Badge tone="blue">Recorded by hand</Badge>}
                    <span className="text-white/35 text-xs ml-auto">{p.ref} · {fmtDateTime(p.createdAt)}</span>
                    {p.failureReason && p.status !== 'successful' && <span className="basis-full text-red-300/80 text-xs">{p.failureReason}</span>}
                    {p.followUp && !p.followUpResolvedAt && <span className="basis-full text-amber-300 text-xs">Needs follow-up: {p.followUp}</span>}
                  </li>
                ))}
              </ul>
            )}
          </Section>

          <Section title="Follow-up history">
            <Timeline items={data.events.map((e) => ({ id: e.id, title: e.label, detail: e.detail, meta: e.actor, at: e.createdAt, tone: e.internal ? 'internal' : undefined }))} />
          </Section>

          {manage && (
            <Section title="Add a note">
              <textarea rows={2} maxLength={400} value={noteText} onChange={(e) => setNoteText(e.target.value)} placeholder="What happened, who you spoke to, what comes next…" className={inputCls} />
              <div className="flex flex-wrap items-center justify-between gap-3 mt-2">
                <label className="flex items-center gap-2 text-sm text-white/70"><input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} /> Also send this to the applicant</label>
                <Button disabled={!noteText.trim()} onClick={async () => {
                  try { await adminApi.notePromotion(app.id, noteText.trim(), visible); setNoteText(''); toast('Note added'); reload(); } catch (e) { toast(errorMessage(e, 'Could not add note'), 'error'); }
                }}>Add note</Button>
              </div>
            </Section>
          )}
        </div>
      )}

      {app && dialog === 'approve' && <ApproveDialog app={app} onClose={() => setDialog(null)} onDone={done('')} />}
      {app && dialog === 'reject' && <ReasonDialog title="Reject application" label="Reason (the applicant will see this)" submit="Reject" danger cta="Rejecting is final: they would need to apply again." onClose={() => setDialog(null)} onSubmit={async (t) => { await adminApi.rejectPromotion(app.id, t); done('Rejected')(); }} />}
      {app && dialog === 'suspend' && <ReasonDialog title="Pause promotion" label="Reason (the applicant will see this)" submit="Pause" cta="The product stops being promoted. The time left is kept and added back when you resume." onClose={() => setDialog(null)} onSubmit={async (t) => { await adminApi.suspendPromotion(app.id, t); done('Paused')(); }} />}
      {app && dialog === 'cancel' && (
        <FormModal title={`Cancel ${app.ref}`} submitLabel="Cancel promotion" onClose={() => setDialog(null)} onSubmit={async () => { await adminApi.cancelPromotion(app.id, { note: noteText.trim(), refund }); done('Cancelled')(); }}>
          <p className="text-red-300 text-sm">This ends the application. It cannot be undone.</p>
          <Field label="Reason (the applicant will see this)"><textarea required minLength={3} rows={3} maxLength={300} value={noteText} onChange={(e) => setNoteText(e.target.value)} className={inputCls} autoFocus /></Field>
          {app.paidWith && app.paidWith !== 'free' && (
            <label className="flex items-start gap-2 text-sm text-white/80">
              <input type="checkbox" className="mt-1" checked={refund} onChange={(e) => setRefund(e.target.checked)} />
              <span>{app.paidWith === 'points' ? 'Give the points back' : 'Flag the mobile-money payment for a refund'}<span className="block text-white/40 text-xs">{app.paidWith === 'points' ? 'The points return to the applicant straight away.' : 'Money is not sent back automatically: finance sends it by hand and clears the flag in Payments.'}</span></span>
            </label>
          )}
        </FormModal>
      )}
      {app && dialog === 'extend' && (
        <FormModal title="Extend promotion" submitLabel="Extend" onClose={() => setDialog(null)} onSubmit={async () => { await adminApi.extendPromotion(app.id, Number(days)); done('Extended')(); }}>
          <Field label="Add days"><input required type="number" min={1} max={365} step={1} value={days} onChange={(e) => setDays(e.target.value)} className={inputCls} /></Field>
        </FormModal>
      )}
      {app && dialog === 'resume' && <ConfirmDialog title="Resume promotion" confirmLabel="Resume" message="Put this promotion back live? The paused time is added to its end date." onConfirm={async () => { await adminApi.resumePromotion(app.id); done('Resumed')(); }} onClose={() => setDialog(null)} />}
    </Modal>
  );
}

function PackageDialog({ pkg, onClose, onDone }: { pkg: PromotionPackage | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(pkg?.name ?? '');
  const [description, setDescription] = useState(pkg?.description ?? '');
  const [durationDays, setDays] = useState(String(pkg?.durationDays ?? 7));
  const [feeUgx, setFee] = useState(String(pkg?.feeUgx ?? 20000));
  const [pointsCost, setPts] = useState(String(pkg?.pointsCost ?? 100));
  const [sortOrder, setSort] = useState(String(pkg?.sortOrder ?? 0));
  const [active, setActive] = useState(pkg?.active ?? true);
  return (
    <FormModal
      title={pkg ? `Edit ${pkg.name}` : 'New package'}
      onClose={onClose}
      onSubmit={async () => {
        const body = { name, description, durationDays: Number(durationDays), feeUgx: Number(feeUgx), pointsCost: Number(pointsCost), sortOrder: Number(sortOrder), active };
        if (pkg) await adminApi.updatePromotionPackage(pkg.id, body); else await adminApi.createPromotionPackage(body);
        toast('Package saved');
        onDone();
      }}
    >
      <Field label="Name"><input required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field>
      <Field label="What the buyer gets"><input maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Duration (days)"><input required type="number" min={1} max={365} value={durationDays} onChange={(e) => setDays(e.target.value)} className={inputCls} /></Field>
        <Field label="Show order"><input type="number" min={0} value={sortOrder} onChange={(e) => setSort(e.target.value)} className={inputCls} /></Field>
        <Field label="Fee (UGX)" hint="0 = free"><input required type="number" min={0} step={1} value={feeUgx} onChange={(e) => setFee(e.target.value)} className={inputCls} /></Field>
        <Field label="Price in points" hint="0 = money only"><input required type="number" min={0} step={1} value={pointsCost} onChange={(e) => setPts(e.target.value)} className={inputCls} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-white/80"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Offered to users</label>
    </FormModal>
  );
}

function Packages() {
  const { can } = useAdminAuth();
  const toast = useToast();
  const { data, loading, error, reload } = useFetch(() => adminApi.listPromotionPackages(), []);
  const [edit, setEdit] = useState<PromotionPackage | 'new' | null>(null);
  const [del, setDel] = useState<PromotionPackage | null>(null);
  const manage = can('promotions.manage');
  return (
    <>
      <Toolbar>{manage && <Button variant="primary" onClick={() => setEdit('new')}>New package</Button>}</Toolbar>
      {loading && !data && <Spinner />}
      {error && <ErrorState message={error} onRetry={reload} />}
      {data && (data.packages.length === 0 ? <EmptyState title="No packages" hint="Add one so users can apply." /> : (
        <Table>
          <thead><tr><Th>Package</Th><Th>Duration</Th><Th>Fee</Th><Th>Points</Th><Th>Applications</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr></thead>
          <tbody>
            {data.packages.map((p) => (
              <tr key={p.id}>
                <Td><p className="text-white font-medium">{p.name}</p><p className="text-white/40 text-xs">{p.description}</p></Td>
                <Td className="tabular-nums">{p.durationDays} days</Td>
                <Td className="tabular-nums">{fmtUgx(p.feeUgx)}</Td>
                <Td className="tabular-nums">{p.pointsCost || <span className="text-white/35">money only</span>}</Td>
                <Td className="tabular-nums">{p.applications ?? 0}</Td>
                <Td><Badge tone={p.active ? 'green' : 'neutral'}>{p.active ? 'Offered' : 'Off'}</Badge></Td>
                <Td className="text-right whitespace-nowrap">
                  {manage && <><Button size="sm" onClick={() => setEdit(p)}>Edit</Button>{(p.applications ?? 0) === 0 && <Button size="sm" variant="danger" className="ml-1.5" onClick={() => setDel(p)}>Delete</Button>}</>}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ))}
      {edit && <PackageDialog pkg={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={reload} />}
      {del && <ConfirmDialog danger title="Delete package" confirmLabel="Delete" message={<>Delete <b>{del.name}</b>? Packages that already have applications can only be switched off.</>} onConfirm={async () => { await adminApi.deletePromotionPackage(del.id); toast('Package deleted'); reload(); }} onClose={() => setDel(null)} />}
    </>
  );
}

export default function PromotionsPage() {
  const [tab, setTab] = useState('applications');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const dq = useDebounced(q);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [status, dq]);
  const { data, loading, error, reload } = useFetch(() => adminApi.listPromotions({ status, q: dq, page, limit: 20 }), [status, dq, page]);
  const [open, setOpen] = useState<string | null>(null);
  const waiting = data?.counts.pending_review ?? 0;

  return (
    <>
      <PageHeader title="Promotions" subtitle="Users apply to have a product promoted. You review it and quote the fee; they pay with MTN or Airtel mobile money, or with points." />
      <TabBar value={tab} onChange={setTab} tabs={[{ id: 'applications', label: waiting ? `Applications (${waiting} to review)` : 'Applications' }, { id: 'packages', label: 'Packages' }]} />
      {tab === 'packages' ? <Packages /> : (
        <>
          <Toolbar>
            <SearchInput value={q} onChange={setQ} placeholder="Search reference, product or @handle" />
            <Select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
              <option value="">All statuses</option>
              {STATUS_ORDER.map((s) => <option key={s} value={s}>{PROMOTION_LABEL[s]}{data?.counts[s] ? ` (${data.counts[s]})` : ''}</option>)}
            </Select>
          </Toolbar>
          {loading && !data && <Spinner />}
          {error && <ErrorState message={error} onRetry={reload} />}
          {data && (data.applications.length === 0 ? (
            <EmptyState title="No applications" hint={status || dq ? 'Nothing matches those filters.' : 'They appear here when someone applies to promote a product.'} />
          ) : (
            <>
              <Table>
                <thead><tr><Th>Reference</Th><Th>Applicant</Th><Th>Product</Th><Th>Fee</Th><Th>Applied</Th><Th>Status</Th><Th className="text-right">Actions</Th></tr></thead>
                <tbody>
                  {data.applications.map((a) => (
                    <tr key={a.id}>
                      <Td className="text-white/70 font-mono text-xs">{a.ref}</Td>
                      <Td className="text-white">{a.applicant?.handle ? `@${a.applicant.handle}` : '—'}</Td>
                      <Td className="max-w-[260px]"><p className="text-white truncate">{a.title}</p><p className="text-white/40 text-xs truncate">{a.shop?.name} · {a.package?.name}</p></Td>
                      <Td className="tabular-nums whitespace-nowrap">{fmtUgx(a.status === 'pending_review' ? a.package?.feeUgx ?? 0 : a.feeUgx)}</Td>
                      <Td className="whitespace-nowrap">{fmtDateTime(a.createdAt)}</Td>
                      <Td><PromotionBadge status={a.status} /></Td>
                      <Td className="text-right"><Button size="sm" variant={a.status === 'pending_review' ? 'primary' : 'secondary'} onClick={() => setOpen(a.id)}>{a.status === 'pending_review' ? 'Review' : 'Open'}</Button></Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
              <Pagination page={data.page} pages={data.pages} total={data.total} limit={data.limit} onChange={setPage} />
            </>
          ))}
        </>
      )}
      {open && <ApplicationModal id={open} onClose={() => setOpen(null)} onChanged={reload} />}
    </>
  );
}
