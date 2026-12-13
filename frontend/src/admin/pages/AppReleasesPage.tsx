import { useRef, useState } from 'react';
import { Check, Copy, Download, FileUp, Loader2, Smartphone, Star, Trash2 } from 'lucide-react';
import { adminApi, AppReleaseRecord } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useFetch } from '../hooks';
import { API_BASE } from '../../lib/config';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Field, IconButton, PageHeader, Spinner, Table, Td, Th, cx, fmtDateTime, fmtNum, inputCls, useToast } from '../ui';

const fmtSize = (b: number) => (b >= 1024 * 1024 ? `${(b / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const absolute = (path: string) => (/^https?:\/\//i.test(path) ? path : `${API_BASE || window.location.origin}${path}`);

/** Admin → Mobile app: upload an APK, choose which release people get, and see how often each was downloaded. */
export default function AppReleasesPage() {
  const toast = useToast();
  const { can } = useAdminAuth();
  const { data, loading, error, reload } = useFetch(() => adminApi.listAppReleases(), []);
  const [file, setFile] = useState<File | null>(null);
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [mandatory, setMandatory] = useState(false);
  const [publish, setPublish] = useState(true);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'saving'>('idle');
  const [pct, setPct] = useState(0);
  const [deleting, setDeleting] = useState<AppReleaseRecord | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const pick = useRef<HTMLInputElement>(null);

  if (loading && !data) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  const releases = data?.releases ?? [];
  const latest = releases.find((r) => r.isLatest && r.published);
  const busy = phase !== 'idle';
  const versionOk = /^\d+(\.\d+){1,3}$/.test(version.trim());

  async function submit() {
    if (!file || !versionOk) return;
    setPhase('uploading');
    setPct(0);
    try {
      const uploadId = await adminApi.uploadApk(file, setPct);
      setPhase('saving');
      await adminApi.createAppRelease({ uploadId, version: version.trim(), notes, mandatory, publish });
      toast(`Version ${version.trim()} uploaded${publish ? ' and live for download' : ''}`);
      setFile(null);
      setVersion('');
      setNotes('');
      setMandatory(false);
      if (pick.current) pick.current.value = '';
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Upload failed — choose the file again to continue where it stopped', 'error');
    } finally {
      setPhase('idle');
    }
  }

  async function update(r: AppReleaseRecord, body: Parameters<typeof adminApi.updateAppRelease>[1], message: string) {
    try {
      await adminApi.updateAppRelease(r.id, body);
      toast(message);
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save', 'error');
    }
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(key);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      toast('Copy failed — select the link and copy it manually', 'error');
    }
  }

  return (
    <>
      <PageHeader title="Mobile app" subtitle="Upload the Android app (APK). The release marked Latest is what the website's download pop-up, the in-app update prompt and the download link give to people." />

      <Card className="p-5 mb-4">
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-tile bg-white/5 grid place-items-center text-brand-amber shrink-0"><Smartphone size={20} /></span>
          <div className="min-w-0 flex-1">
            {latest ? (
              <>
                <p className="text-white font-semibold">Version {latest.version} is live <Badge tone="green">Latest</Badge></p>
                <p className="text-fg-muted text-sm">{fmtSize(latest.size)} · {fmtNum(latest.downloads)} downloads · uploaded {fmtDateTime(latest.createdAt)}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <code className="text-xs text-fg-muted bg-white/5 rounded-tile px-2 py-1 break-all">{absolute('/api/app/download/latest')}</code>
                  <Button size="sm" onClick={() => copy(absolute('/api/app/download/latest'), 'latest')}>
                    {copied === 'latest' ? <Check size={14} /> : <Copy size={14} />} {copied === 'latest' ? 'Copied' : 'Copy link'}
                  </Button>
                  <a href={`${API_BASE}/api/app/download/latest`} className="inline-flex items-center gap-1.5 rounded-tile bg-white/10 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-white/15">
                    <Download size={14} /> Test download
                  </a>
                </div>
              </>
            ) : (
              <>
                <p className="text-white font-semibold">No app is published yet</p>
                <p className="text-fg-muted text-sm">Upload an APK below. Until one is published the download pop-up stays hidden.</p>
              </>
            )}
          </div>
        </div>
      </Card>

      {can('app.create') && (
        <Card className="p-5 mb-4">
          <h2 className="text-white font-semibold mb-1">Upload a new version</h2>
          <p className="text-fg-muted text-sm mb-4">The file is sent in small pieces, so a big APK (up to {data?.maxMb ?? 400} MB) survives a weak connection — if it stops, choose the same file again and it continues.</p>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="APK file">
              <label className={cx(inputCls, 'flex items-center gap-2 cursor-pointer', busy && 'opacity-60 pointer-events-none')}>
                <FileUp size={16} className="text-brand-amber shrink-0" />
                <span className="truncate">{file ? `${file.name} · ${fmtSize(file.size)}` : 'Choose the .apk file…'}</span>
                <input ref={pick} type="file" accept=".apk,application/vnd.android.package-archive" className="sr-only" disabled={busy} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
            </Field>
            <Field label="Version" hint="e.g. 1.4.0 — each number can be used once">
              <input className={inputCls} placeholder="1.4.0" value={version} disabled={busy} onChange={(e) => setVersion(e.target.value)} />
            </Field>
          </div>
          <div className="mt-3">
            <Field label="What's new (optional)" hint={`${notes.length}/1000`}>
              <textarea rows={2} maxLength={1000} className={inputCls} value={notes} disabled={busy} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </div>
          <div className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm text-white">
            <label className="flex items-center gap-2"><input type="checkbox" checked={publish} disabled={busy} onChange={(e) => setPublish(e.target.checked)} /> Publish now (make it the latest download)</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={mandatory} disabled={busy} onChange={(e) => setMandatory(e.target.checked)} /> Required update</label>
          </div>
          {busy && (
            <div className="mt-4">
              <div className="h-2 rounded bg-white/10 overflow-hidden"><div className="h-full bg-gradient-to-r from-brand-orange to-brand-amber transition-[width]" style={{ width: `${phase === 'saving' ? 100 : pct}%` }} /></div>
              <p className="mt-1 text-xs text-fg-muted flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" /> {phase === 'saving' ? 'Checking and saving the file…' : `Uploading… ${pct}%`}</p>
            </div>
          )}
          <div className="mt-4 flex justify-end">
            <Button variant="primary" disabled={!file || !versionOk || busy} loading={busy} onClick={submit}>Upload version</Button>
          </div>
        </Card>
      )}

      {releases.length === 0 ? (
        <EmptyState title="No versions yet" hint="Upload your first APK above." />
      ) : (
        <Table>
          <thead>
            <tr><Th>Version</Th><Th>File</Th><Th>Status</Th><Th>Downloads</Th><Th>Uploaded</Th><Th className="text-right">Actions</Th></tr>
          </thead>
          <tbody>
            {releases.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <Td>
                  <p className="text-white font-semibold">{r.version}</p>
                  {r.notes && <p className="text-fg-faint text-xs max-w-[260px] truncate" title={r.notes}>{r.notes}</p>}
                </Td>
                <Td><p className="text-fg-muted text-xs">{fmtSize(r.size)}</p><p className="text-fg-faint text-[11px] truncate max-w-[160px]" title={r.fileName}>{r.fileName}</p></Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {r.isLatest && <Badge tone="green">Latest</Badge>}
                    <Badge tone={r.published ? 'blue' : 'neutral'}>{r.published ? 'Published' : 'Hidden'}</Badge>
                    {r.mandatory && <Badge tone="amber">Required</Badge>}
                  </div>
                </Td>
                <Td className="tabular-nums">{fmtNum(r.downloads)}</Td>
                <Td className="text-fg-muted text-xs">{fmtDateTime(r.createdAt)}<br />{r.uploadedBy}</Td>
                <Td className="text-right whitespace-nowrap">
                  <IconButton label="Copy this version's link" onClick={() => copy(absolute(r.downloadUrl), r.id)}>{copied === r.id ? <Check size={16} /> : <Copy size={16} />}</IconButton>
                  {can('app.edit') && !r.isLatest && <IconButton label="Make this the latest" onClick={() => update(r, { isLatest: true }, `${r.version} is now the latest`)}><Star size={16} className="text-amber-300" /></IconButton>}
                  {can('app.edit') && <Button size="sm" className="ml-1" onClick={() => update(r, { published: !r.published }, r.published ? `${r.version} hidden` : `${r.version} published`)}>{r.published ? 'Hide' : 'Publish'}</Button>}
                  {can('app.delete') && <IconButton label="Delete" danger onClick={() => setDeleting(r)}><Trash2 size={16} /></IconButton>}
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}

      {deleting && (
        <ConfirmDialog
          danger
          title="Delete this version"
          confirmLabel="Delete"
          message={<>Delete version <b>{deleting.version}</b> and its file? People can no longer download it.{deleting.isLatest ? ' The newest remaining published version becomes the latest.' : ''}</>}
          onConfirm={async () => {
            await adminApi.deleteAppRelease(deleting.id);
            toast('Version deleted');
            reload();
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </>
  );
}
