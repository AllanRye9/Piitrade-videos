import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart3, Bell, Download, Megaphone, Power, RotateCcw, Save, Search, ShieldCheck, Smartphone, ToggleRight, Upload, UserCheck, Wrench, X } from 'lucide-react';
import { adminApi, SiteSettings } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useFetch } from '../hooks';
import { ADMIN_BASE } from '../paths';
import { Badge, Button, Card, ErrorState, Field, PageHeader, Select, Spinner, cx, fmtDateTime, inputCls, useToast } from '../ui';

/** Sections of the settings document that this page edits (rewards and promotions live in Admin → Points). */
type Key = 'features' | 'guestPrompt' | 'announcement' | 'maintenance' | 'appPopup' | 'app' | 'analytics';
const KEYS: Key[] = ['features', 'guestPrompt', 'announcement', 'maintenance', 'appPopup', 'app', 'analytics'];

interface SectionDef {
  key: Key;
  label: string;
  icon: typeof Power;
  blurb: string;
  /** Extra words the search box also matches. */
  words: string;
}
const SECTIONS: SectionDef[] = [
  { key: 'features', label: 'Access & features', icon: ToggleRight, blurb: 'Open or close parts of the product without a deploy.', words: 'signups uploads comments partner applications switch close' },
  { key: 'guestPrompt', label: 'Sign-in prompts', icon: UserCheck, blurb: 'When guests are invited to create an account.', words: 'guest login register watch time card' },
  { key: 'announcement', label: 'Announcement banner', icon: Megaphone, blurb: 'A short notice at the top of the site and app.', words: 'banner message notice news link' },
  { key: 'maintenance', label: 'Maintenance mode', icon: Wrench, blurb: 'Pause every write while people keep watching.', words: 'pause downtime offline readonly' },
  { key: 'appPopup', label: 'App download pop-up', icon: Bell, blurb: 'Invite website visitors to download the Android app.', words: 'apk download popup reminder interval android install' },
  { key: 'app', label: 'App update rules', icon: Smartphone, blurb: 'Force or suggest updates inside the mobile app.', words: 'version minimum latest update force' },
  { key: 'analytics', label: 'Privacy & analytics', icon: BarChart3, blurb: 'Visitor tracking and how long it is kept.', words: 'tracking visitors retention do not track privacy' },
];

const LABELS: Record<string, string> = {
  'features.signups': 'New sign-ups', 'features.uploads': 'Video uploads', 'features.comments': 'Comments', 'features.partnerApplications': 'Partner applications',
  'guestPrompt.enabled': 'Sign-in prompt', 'guestPrompt.firstAfterSeconds': 'First prompt after (s)', 'guestPrompt.baseGapSeconds': 'Next gap (s)', 'guestPrompt.backoff': 'Gap multiplier', 'guestPrompt.maxPerSession': 'Max per visit', 'guestPrompt.autoHideSeconds': 'Auto-hide after (s)',
  'announcement.enabled': 'Banner on', 'announcement.text': 'Banner message', 'announcement.level': 'Banner style', 'announcement.link': 'Banner link',
  'maintenance.enabled': 'Maintenance mode', 'maintenance.message': 'Maintenance message',
  'appPopup.enabled': 'Pop-up on', 'appPopup.firstAfterSeconds': 'First pop-up after (s)', 'appPopup.repeatEveryHours': 'Repeat every (h)', 'appPopup.maxTimes': 'Max times per person', 'appPopup.quietDaysAfterDownload': 'Quiet days after download', 'appPopup.audience': 'Shown to', 'appPopup.title': 'Pop-up title', 'appPopup.message': 'Pop-up message', 'appPopup.buttonLabel': 'Pop-up button', 'appPopup.showAgain': 'Show again to everyone',
  'app.minVersion': 'Minimum app version', 'app.latestVersion': 'Latest version (override)', 'app.updateUrl': 'Update link (override)', 'app.updateMessage': 'Update message',
  'analytics.enabled': 'Visitor tracking', 'analytics.retentionDays': 'Keep data (days)', 'analytics.respectDoNotTrack': 'Respect Do Not Track',
};

function Toggle({ checked, onChange, label, hint, disabled, danger }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean; danger?: boolean }) {
  return (
    <div className={cx('flex items-start gap-3 py-1', disabled && 'opacity-60')}>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)} className={cx('relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors', checked ? (danger ? 'bg-red-500' : 'bg-brand-orange') : 'bg-white/15')}>
        <span className={cx('absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white transition-transform', checked && 'translate-x-5')} />
      </button>
      <span className="min-w-0 cursor-pointer" onClick={() => !disabled && onChange(!checked)}>
        <span className="block text-white text-sm font-medium">{label}</span>
        {hint && <span className="block text-fg-faint text-xs mt-0.5">{hint}</span>}
      </span>
    </div>
  );
}

function Num({ label, hint, value, onChange, min, max, step, disabled, suffix }: { label: string; hint?: string; value: number; onChange: (n: number) => void; min: number; max: number; step?: number; disabled?: boolean; suffix?: string }) {
  return (
    <Field label={label} hint={hint}>
      <div className="relative">
        <input type="number" className={inputCls} value={Number.isFinite(value) ? value : ''} min={min} max={max} step={step ?? 1} disabled={disabled} onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
        {suffix && <span className="pointer-events-none absolute right-8 top-1/2 -translate-y-1/2 text-xs text-fg-faint">{suffix}</span>}
      </div>
    </Field>
  );
}

function flat(obj: unknown, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) Object.assign(out, flat(v, prefix ? `${prefix}.${k}` : k));
  } else out[prefix] = obj;
  return out;
}
const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : v === '' || v === undefined ? '(empty)' : String(v));

function scheduleText(g: SiteSettings['guestPrompt']): string {
  if (!g.enabled) return 'Sign-in prompts are off. People can watch indefinitely without being asked.';
  if (g.maxPerSession === 0) return 'No prompts will be shown.';
  const times: number[] = [];
  let at = g.firstAfterSeconds;
  for (let i = 0; i < Math.min(g.maxPerSession, 4); i++) {
    times.push(Math.round(at));
    at += g.baseGapSeconds * Math.pow(g.backoff, i);
  }
  const fmt = (s: number) => (s >= 120 ? `${Math.floor(s / 60)}m${s % 60 ? ` ${s % 60}s` : ''}` : `${s}s`);
  return `A guest watches first. The card appears after ${times.map(fmt).join(', then ')}${g.maxPerSession > times.length ? '…' : ''} of watching (max ${g.maxPerSession} per visit) and hides itself after ${g.autoHideSeconds}s.`;
}

function popupText(p: SiteSettings['appPopup']): string {
  if (!p.enabled) return 'The pop-up is off.';
  const who = p.audience === 'android' ? 'Android phones and tablets' : p.audience === 'mobile' ? 'any phone or tablet' : 'every visitor';
  const rep = p.repeatEveryHours >= 48 ? `${Math.round(p.repeatEveryHours / 24)} days` : `${p.repeatEveryHours} hour${p.repeatEveryHours === 1 ? '' : 's'}`;
  return `Shown to ${who} ${p.firstAfterSeconds}s after they open the home page, then again every ${rep} if they close it${p.maxTimes ? ` (at most ${p.maxTimes} times per person)` : ''}. ${p.quietDaysAfterDownload ? `Nobody who taps Download sees it again for ${p.quietDaysAfterDownload} days.` : ''} It only appears while an app is published.`;
}

function Section({ def, children, changed, hidden }: { def: SectionDef; children: React.ReactNode; changed: number; hidden: boolean }) {
  if (hidden) return null;
  return (
    <Card className="p-5 scroll-mt-20" >
      <div id={`s-${def.key}`} className="flex items-start gap-3 mb-4 scroll-mt-24">
        <span className="w-9 h-9 rounded-tile bg-white/5 flex items-center justify-center text-brand-amber shrink-0"><def.icon size={18} /></span>
        <div className="flex-1 min-w-0">
          <h2 className="text-white font-semibold">{def.label}</h2>
          <p className="text-fg-muted text-sm">{def.blurb}</p>
        </div>
        {changed > 0 && <Badge tone="amber">{changed} unsaved</Badge>}
      </div>
      <div className="space-y-4">{children}</div>
    </Card>
  );
}

export default function SettingsPage() {
  const toast = useToast();
  const { can } = useAdminAuth();
  const canEdit = can('settings.edit');
  const { data, loading, error, reload } = useFetch(() => adminApi.getSettings(), []);
  const { data: apps } = useFetch(() => (can('app.view') ? adminApi.listAppReleases() : Promise.resolve(null)), []);
  const [saved, setSaved] = useState<SiteSettings | null>(null);
  const [draft, setDraft] = useState<SiteSettings | null>(null);
  const [meta, setMeta] = useState<{ at: string | null; by: string }>({ at: null, by: '' });
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [review, setReview] = useState(false);
  const [active, setActive] = useState<Key>('features');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (data) {
      setSaved(data.settings);
      setDraft(data.settings);
      setMeta({ at: data.updatedAt, by: data.updatedBy });
    }
  }, [data]);

  const changes = useMemo(() => {
    if (!saved || !draft) return [] as Array<{ path: string; from: unknown; to: unknown; section: Key }>;
    const a = flat(Object.fromEntries(KEYS.map((k) => [k, saved[k]])));
    const b = flat(Object.fromEntries(KEYS.map((k) => [k, draft[k]])));
    return Object.keys(b)
      .filter((p) => a[p] !== b[p] && p !== 'appPopup.version' && p !== 'announcement.version')
      .map((p) => ({ path: p, from: a[p], to: b[p], section: p.split('.')[0] as Key }));
  }, [saved, draft]);
  const perSection = (k: Key) => changes.filter((c) => c.section === k).length;
  const dirty = changes.length > 0;

  async function save() {
    if (!draft || !saved || !dirty || saving) return;
    const dirtyKeys = KEYS.filter((k) => perSection(k) > 0);
    if (dirtyKeys.includes('maintenance') && draft.maintenance.enabled && !saved.maintenance.enabled && !window.confirm('Turn maintenance mode ON? Nobody will be able to like, comment, follow or upload until you turn it off. Watching keeps working.')) return;
    setSaving(true);
    try {
      const patch = Object.fromEntries(dirtyKeys.map((k) => [k, draft[k]]));
      const r = await adminApi.saveSettings(patch);
      setSaved(r.settings);
      setDraft(r.settings);
      setMeta({ at: r.updatedAt, by: r.updatedBy });
      setReview(false);
      toast(`Saved ${dirtyKeys.length} section${dirtyKeys.length === 1 ? '' : 's'} — live within a few seconds`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not save', 'error');
    } finally {
      setSaving(false);
    }
  }
  const saveRef = useRef(save);
  saveRef.current = save;

  // Ctrl/Cmd+S saves, and leaving with unsaved changes asks first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && canEdit) {
        e.preventDefault();
        void saveRef.current();
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [dirty, canEdit]);

  // Highlight the section being read in the side list.
  useEffect(() => {
    if (!draft) return;
    const obs = new IntersectionObserver((entries) => {
      const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (top) setActive(top.target.id.replace('s-', '') as Key);
    }, { rootMargin: '-80px 0px -60% 0px' });
    KEYS.forEach((k) => {
      const el = document.getElementById(`s-${k}`);
      if (el) obs.observe(el);
    });
    return () => obs.disconnect();
  }, [draft, query]);

  if (loading && !draft) return <Spinner />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!draft || !saved) return null;

  const edit = <K extends Key>(k: K, patch: Partial<SiteSettings[K]>) => setDraft({ ...draft, [k]: { ...draft[k], ...patch } });
  const matches = (d: SectionDef) => !query.trim() || `${d.label} ${d.blurb} ${d.words}`.toLowerCase().includes(query.trim().toLowerCase());
  const visible = SECTIONS.filter(matches);
  const g = draft.guestPrompt;
  const an = draft.announcement;
  const f = draft.features;
  const pp = draft.appPopup;
  const ap = draft.app;
  const ax = draft.analytics;
  const latest = apps?.releases.find((r) => r.isLatest && r.published);
  const dis = !canEdit;

  function exportJson() {
    const blob = new Blob([JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, saved![k]])), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `piitrade-settings-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }
  async function importJson(file: File) {
    try {
      const doc = JSON.parse(await file.text()) as Partial<SiteSettings>;
      const next = { ...draft! };
      for (const k of KEYS) if (doc[k] && typeof doc[k] === 'object') (next as Record<string, unknown>)[k] = { ...draft![k], ...(doc[k] as object), ...(k === 'appPopup' ? { version: draft!.appPopup.version } : {}), ...(k === 'announcement' ? { version: draft!.announcement.version } : {}) };
      setDraft(next);
      toast('Imported into the form — review the changes, then save');
    } catch {
      toast('That file is not a valid settings export', 'error');
    }
  }

  return (
    <>
      <PageHeader
        title="Settings"
        subtitle={meta.at ? `Applies to the website and the mobile app. Last saved ${fmtDateTime(meta.at)}${meta.by ? ` by ${meta.by}` : ''}.` : 'Applies to the website and the mobile app. Nothing has been customised yet — defaults are in use.'}
        actions={
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={exportJson}><Download size={14} /> Export</Button>
            {canEdit && <Button size="sm" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import</Button>}
            <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" onChange={(e) => { const file = e.target.files?.[0]; if (file) void importJson(file); e.target.value = ''; }} />
          </div>
        }
      />
      {!canEdit && <p className="mb-4 text-sm text-amber-300">You can view these settings but not change them.</p>}

      <div className="lg:grid lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-6 items-start pb-24">
        <aside className="lg:sticky lg:top-20 mb-4 lg:mb-0 space-y-3">
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-fg-faint" />
            <input className={cx(inputCls, 'pl-9')} placeholder="Search settings…" value={query} onChange={(e) => setQuery(e.target.value)} />
            {query && <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 text-fg-faint hover:text-white"><X size={14} /></button>}
          </div>
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
            {SECTIONS.map((d) => {
              const n = perSection(d.key);
              return (
                <a
                  key={d.key}
                  href={`#s-${d.key}`}
                  onClick={(e) => { e.preventDefault(); document.getElementById(`s-${d.key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}
                  className={cx('flex items-center gap-2.5 whitespace-nowrap rounded-tile px-3 py-2 text-sm font-medium', matches(d) ? (active === d.key ? 'bg-brand-orange/15 text-brand-amber' : 'text-fg-muted hover:bg-white/5 hover:text-white') : 'opacity-30')}
                >
                  <d.icon size={16} /> <span className="flex-1">{d.label}</span>
                  {n > 0 && <span className="h-2 w-2 rounded-full bg-amber-400" aria-label="unsaved changes" />}
                </a>
              );
            })}
          </nav>
        </aside>

        <div className="space-y-4 min-w-0">
          {visible.length === 0 && <Card className="p-6 text-center text-fg-muted text-sm">No settings match “{query}”.</Card>}

          <Section def={SECTIONS[0]} hidden={!matches(SECTIONS[0])} changed={perSection('features')}>
            <Toggle label="New sign-ups" hint="Existing accounts can still sign in." checked={f.signups} disabled={dis} onChange={(v) => edit('features', { signups: v })} />
            <Toggle label="Video uploads" checked={f.uploads} disabled={dis} onChange={(v) => edit('features', { uploads: v })} />
            <Toggle label="Comments" hint="Posting only — existing comments stay visible." checked={f.comments} disabled={dis} onChange={(v) => edit('features', { comments: v })} />
            <Toggle label="Partner applications" hint="The /partners form." checked={f.partnerApplications} disabled={dis} onChange={(v) => edit('features', { partnerApplications: v })} />
          </Section>

          <Section def={SECTIONS[1]} hidden={!matches(SECTIONS[1])} changed={perSection('guestPrompt')}>
            <Toggle label="Invite guests to sign in" checked={g.enabled} disabled={dis} onChange={(v) => edit('guestPrompt', { enabled: v })} />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Num label="First prompt after" suffix="s" hint="of actual watching" value={g.firstAfterSeconds} min={3} max={3600} disabled={dis || !g.enabled} onChange={(n) => edit('guestPrompt', { firstAfterSeconds: n })} />
              <Num label="Next gap" suffix="s" hint="then × the multiplier" value={g.baseGapSeconds} min={10} max={7200} disabled={dis || !g.enabled} onChange={(n) => edit('guestPrompt', { baseGapSeconds: n })} />
              <Num label="Gap multiplier" hint="1 = same gap each time" value={g.backoff} min={1} max={5} step={0.1} disabled={dis || !g.enabled} onChange={(n) => edit('guestPrompt', { backoff: n })} />
              <Num label="Max per visit" hint="0 = never" value={g.maxPerSession} min={0} max={50} disabled={dis || !g.enabled} onChange={(n) => edit('guestPrompt', { maxPerSession: n })} />
              <Num label="Auto-hide after" suffix="s" value={g.autoHideSeconds} min={3} max={120} disabled={dis || !g.enabled} onChange={(n) => edit('guestPrompt', { autoHideSeconds: n })} />
            </div>
            <p className="text-xs text-fg-muted bg-white/5 rounded-tile p-3">{scheduleText(g)}</p>
          </Section>

          <Section def={SECTIONS[2]} hidden={!matches(SECTIONS[2])} changed={perSection('announcement')}>
            <Toggle label="Show the banner" checked={an.enabled} disabled={dis} onChange={(v) => edit('announcement', { enabled: v })} hint="People can dismiss it; it comes back only when you change it." />
            <Field label="Message" hint={`${an.text.length}/280`}>
              <textarea rows={2} maxLength={280} className={inputCls} value={an.text} disabled={dis} onChange={(e) => edit('announcement', { text: e.target.value })} />
            </Field>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Style">
                <Select value={an.level} disabled={dis} onChange={(e) => edit('announcement', { level: e.target.value as SiteSettings['announcement']['level'] })}>
                  <option value="info">Info</option><option value="success">Good news</option><option value="warning">Warning</option>
                </Select>
              </Field>
              <Field label="“Learn more” link (optional)"><input className={inputCls} placeholder="https://…" value={an.link} disabled={dis} onChange={(e) => edit('announcement', { link: e.target.value })} /></Field>
            </div>
            {an.text && (
              <div className={cx('rounded-tile border px-3 py-2 text-xs', an.level === 'success' ? 'bg-emerald-500/15 text-emerald-100 border-emerald-400/30' : an.level === 'warning' ? 'bg-amber-500/15 text-amber-100 border-amber-400/30' : 'bg-sky-500/15 text-sky-100 border-sky-400/30')}>
                <span className="opacity-60 mr-2">Preview</span>{an.text}{an.link && <span className="underline font-semibold ml-1">Learn more</span>}
              </div>
            )}
          </Section>

          <Section def={SECTIONS[3]} hidden={!matches(SECTIONS[3])} changed={perSection('maintenance')}>
            <Toggle danger label="Maintenance mode" checked={draft.maintenance.enabled} disabled={dis} onChange={(v) => edit('maintenance', { enabled: v })} hint={draft.maintenance.enabled ? 'ON — likes, comments, follows, uploads and sign-ups are refused with a notice.' : 'Off — everything works normally. Admin, partner sale reports and analytics always keep working.'} />
            <Field label="Message shown to visitors" hint={`${draft.maintenance.message.length}/300`}>
              <textarea rows={2} maxLength={300} className={inputCls} value={draft.maintenance.message} disabled={dis} onChange={(e) => edit('maintenance', { message: e.target.value })} />
            </Field>
          </Section>

          <Section def={SECTIONS[4]} hidden={!matches(SECTIONS[4])} changed={perSection('appPopup')}>
            {latest ? (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 rounded-tile p-3">Version {latest.version} is published and will be offered. <Link className="underline" to={`${ADMIN_BASE}/app`}>Manage releases</Link></p>
            ) : (
              <p className="text-xs text-amber-200 bg-amber-500/10 rounded-tile p-3">No app is published yet, so the pop-up stays hidden. <Link className="underline" to={`${ADMIN_BASE}/app`}>Upload an APK</Link></p>
            )}
            <Toggle label="Show the download pop-up on the home page" checked={pp.enabled} disabled={dis} onChange={(v) => edit('appPopup', { enabled: v })} />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Num label="First pop-up after" suffix="s" hint="on the home page" value={pp.firstAfterSeconds} min={0} max={3600} disabled={dis || !pp.enabled} onChange={(n) => edit('appPopup', { firstAfterSeconds: n })} />
              <Num label="Come back every" suffix="hours" hint="after it is closed" value={pp.repeatEveryHours} min={0.1} max={2160} step={0.5} disabled={dis || !pp.enabled} onChange={(n) => edit('appPopup', { repeatEveryHours: n })} />
              <Num label="Max times per person" hint="0 = no limit" value={pp.maxTimes} min={0} max={1000} disabled={dis || !pp.enabled} onChange={(n) => edit('appPopup', { maxTimes: n })} />
              <Num label="Quiet after download" suffix="days" value={pp.quietDaysAfterDownload} min={0} max={365} disabled={dis || !pp.enabled} onChange={(n) => edit('appPopup', { quietDaysAfterDownload: n })} />
              <Field label="Shown to">
                <Select value={pp.audience} disabled={dis || !pp.enabled} onChange={(e) => edit('appPopup', { audience: e.target.value as SiteSettings['appPopup']['audience'] })}>
                  <option value="android">Android devices only</option><option value="mobile">Any phone or tablet</option><option value="all">Everyone</option>
                </Select>
              </Field>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Title" hint={`${pp.title.length}/80`}><input className={inputCls} maxLength={80} value={pp.title} disabled={dis} onChange={(e) => edit('appPopup', { title: e.target.value })} /></Field>
              <Field label="Button text" hint={`${pp.buttonLabel.length}/30`}><input className={inputCls} maxLength={30} value={pp.buttonLabel} disabled={dis} onChange={(e) => edit('appPopup', { buttonLabel: e.target.value })} /></Field>
            </div>
            <Field label="Message" hint={`${pp.message.length}/240`}><textarea rows={2} maxLength={240} className={inputCls} value={pp.message} disabled={dis} onChange={(e) => edit('appPopup', { message: e.target.value })} /></Field>
            <div className="rounded-card border border-line bg-sheet p-4 max-w-xs">
              <p className="text-[10px] uppercase tracking-wider text-fg-faint mb-2">Preview</p>
              <div className="flex gap-3">
                <span className="w-10 h-10 shrink-0 rounded-tile bg-brand-orange grid place-items-center text-white"><Smartphone size={20} /></span>
                <div className="min-w-0"><p className="text-fg font-extrabold leading-tight">{pp.title || 'Title'}</p><p className="text-fg-muted text-xs mt-0.5">{pp.message}</p></div>
              </div>
              <div className="mt-3 rounded-full bg-brand-orange py-2 text-center text-xs font-bold text-white">{pp.buttonLabel || 'Download'}</div>
            </div>
            <p className="text-xs text-fg-muted bg-white/5 rounded-tile p-3">{popupText(pp)}</p>
            {canEdit && (
              <div className="flex items-center gap-3">
                <Button size="sm" disabled={!pp.enabled} onClick={() => edit('appPopup', { showAgain: !pp.showAgain })}>
                  <RotateCcw size={14} /> {pp.showAgain ? 'Will show again to everyone ✓' : 'Show again to everyone'}
                </Button>
                <span className="text-xs text-fg-faint">Forgets who already closed it, on the next save.</span>
              </div>
            )}
          </Section>

          <Section def={SECTIONS[5]} hidden={!matches(SECTIONS[5])} changed={perSection('app')}>
            <Field label="Minimum version" hint="Apps older than this show an update screen and can't be used. Leave blank for no rule.">
              <input className={inputCls} placeholder="1.0.0" value={ap.minVersion} disabled={dis} onChange={(e) => edit('app', { minVersion: e.target.value })} />
            </Field>
            <Field label="Update message"><input className={inputCls} maxLength={300} value={ap.updateMessage} disabled={dis} onChange={(e) => edit('app', { updateMessage: e.target.value })} /></Field>
            <p className="text-xs text-fg-muted bg-white/5 rounded-tile p-3">
              The latest version and download link come from the release marked Latest in <Link className="underline" to={`${ADMIN_BASE}/app`}>Mobile app</Link>{latest ? ` (now ${latest.version})` : ''}. Only fill the two fields below to point apps somewhere else, such as a Play Store link.
            </p>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Latest version (override)"><input className={inputCls} placeholder="from Mobile app" value={ap.latestVersion} disabled={dis} onChange={(e) => edit('app', { latestVersion: e.target.value })} /></Field>
              <Field label="Update link (override)"><input className={inputCls} placeholder="https://play.google.com/…" value={ap.updateUrl} disabled={dis} onChange={(e) => edit('app', { updateUrl: e.target.value })} /></Field>
            </div>
          </Section>

          <Section def={SECTIONS[6]} hidden={!matches(SECTIONS[6])} changed={perSection('analytics')}>
            <Toggle label="Track visitors and their behaviour" hint="Pages, time on page, sources and actions. Anonymous — no IP address, name or e-mail is stored. Report: Visitors." checked={ax.enabled} disabled={dis} onChange={(v) => edit('analytics', { enabled: v })} />
            <Toggle label="Respect the browser's “Do Not Track” setting" checked={ax.respectDoNotTrack} disabled={dis || !ax.enabled} onChange={(v) => edit('analytics', { respectDoNotTrack: v })} />
            <div className="max-w-[220px]"><Num label="Keep tracking data for" suffix="days" hint="older records are deleted" value={ax.retentionDays} min={7} max={730} disabled={dis || !ax.enabled} onChange={(n) => edit('analytics', { retentionDays: n })} /></div>
            <p className="flex items-center gap-2 text-xs text-fg-muted"><ShieldCheck size={14} className="text-emerald-400" /> Mention this in your privacy policy.</p>
          </Section>
        </div>
      </div>

      {canEdit && dirty && (
        <div className="fixed bottom-0 left-0 right-0 lg:left-60 z-30 border-t border-line bg-canvas/95 backdrop-blur px-4 sm:px-6 py-3">
          {review && (
            <div className="max-h-56 overflow-y-auto mb-3 rounded-tile bg-white/5 p-3 text-xs">
              {changes.map((c) => (
                <div key={c.path} className="flex flex-wrap gap-x-2 py-0.5">
                  <span className="text-white font-medium">{LABELS[c.path] ?? c.path}</span>
                  <span className="text-fg-faint line-through">{show(c.from)}</span><span className="text-fg-faint">→</span><span className="text-emerald-300 break-all">{show(c.to)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 max-w-[1400px]">
            <p className="text-sm text-white flex-1 min-w-0 truncate">{changes.length} unsaved change{changes.length === 1 ? '' : 's'}</p>
            <Button size="sm" variant="ghost" onClick={() => setReview((v) => !v)}>{review ? 'Hide' : 'Review'}</Button>
            <Button size="sm" onClick={() => { setDraft(saved); setReview(false); }} disabled={saving}><RotateCcw size={14} /> Discard</Button>
            <Button size="sm" variant="primary" onClick={save} loading={saving}><Save size={14} /> Save changes</Button>
          </div>
        </div>
      )}
    </>
  );
}
