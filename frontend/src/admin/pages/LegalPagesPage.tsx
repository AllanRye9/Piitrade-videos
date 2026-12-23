import { useEffect, useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { renderToStaticMarkup } from 'react-dom/server';
import { ExternalLink, FileText, RotateCcw, Save } from 'lucide-react';
import { adminApi, LegalPageSummary, LegalSlugName } from '../adminApi';
import { useAdminAuth } from '../AdminAuthContext';
import { useFetch } from '../hooks';
import { htmlToMarkdown } from '../legalFromHtml';
import { LegalMarkdown } from '../../lib/legalMarkdown';
import { Badge, Button, Card, ConfirmDialog, ErrorState, Field, PageHeader, Spinner, cx, fmtDateTime, inputCls, useToast } from '../ui';
import { errorMessage } from '../../lib/errors';

/** The built-in text of each page, loaded only when the editor needs it. */
const BUILT_IN: Record<LegalSlugName, { label: string; path: string; title: string; load: () => Promise<{ Body: () => JSX.Element }> }> = {
  terms: { label: 'Terms of Service', path: '/legal/terms', title: 'Terms of Service', load: () => import('../../components/legal/TermsPage').then((m) => ({ Body: m.TermsBody })) },
  privacy: { label: 'Privacy Policy', path: '/legal/privacy', title: 'Privacy Policy', load: () => import('../../components/legal/PrivacyPage').then((m) => ({ Body: m.PrivacyBody })) },
  dmca: { label: 'Copyright & DMCA Policy', path: '/legal/dmca', title: 'Copyright & DMCA Policy', load: () => import('../../components/legal/DmcaPage').then((m) => ({ Body: m.DmcaBody })) },
};
const SLUGS = Object.keys(BUILT_IN) as LegalSlugName[];
const today = () => new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

async function builtInMarkdown(slug: LegalSlugName): Promise<string> {
  const { Body } = await BUILT_IN[slug].load();
  return htmlToMarkdown(renderToStaticMarkup(<MemoryRouter><Body /></MemoryRouter>));
}

/** Admin → Legal pages: edit the Terms, Privacy Policy and Copyright pages shown at /legal/*. */
export default function LegalPagesPage() {
  const toast = useToast();
  const { can } = useAdminAuth();
  const edit = can('settings.edit');
  const list = useFetch(() => adminApi.listLegalPages(), []);
  const [slug, setSlug] = useState<LegalSlugName>('terms');
  const [title, setTitle] = useState('');
  const [lastUpdated, setLastUpdated] = useState('');
  const [body, setBody] = useState('');
  const [base, setBase] = useState<{ title: string; lastUpdated: string; body: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmBuiltIn, setConfirmBuiltIn] = useState(false);

  const summary: LegalPageSummary | undefined = list.data?.pages.find((p) => p.slug === slug);
  const limits = list.data?.limits;

  // Load the chosen page: the saved replacement, or the built-in text as the starting point.
  useEffect(() => {
    let live = true;
    setLoading(true);
    (async () => {
      try {
        const rec = await adminApi.getLegalPage(slug);
        if (!live) return;
        if (rec.custom) {
          setTitle(rec.title); setLastUpdated(rec.lastUpdated); setBody(rec.body);
          setBase({ title: rec.title, lastUpdated: rec.lastUpdated, body: rec.body });
        } else {
          const md = await builtInMarkdown(slug);
          if (!live) return;
          setTitle(BUILT_IN[slug].title); setLastUpdated(today()); setBody(md);
          setBase({ title: BUILT_IN[slug].title, lastUpdated: today(), body: md });
        }
      } catch (err) {
        if (live) toast(errorMessage(err, 'Could not load the page'), 'error');
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const dirty = useMemo(() => !!base && (base.title !== title || base.lastUpdated !== lastUpdated || base.body !== body), [base, title, lastUpdated, body]);
  const [switchTo, setSwitchTo] = useState<LegalSlugName | null>(null);
  const choose = (next: LegalSlugName) => {
    if (next === slug) return;
    if (dirty) setSwitchTo(next); else setSlug(next);
  };

  async function save() {
    setSaving(true);
    try {
      const rec = await adminApi.saveLegalPage(slug, { title, lastUpdated, body });
      setBase({ title: rec.title, lastUpdated: rec.lastUpdated, body: rec.body });
      toast('Saved. The page is live.');
      list.reload();
    } catch (err) {
      toast(errorMessage(err, 'Could not save'), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function revert() {
    await adminApi.resetLegalPage(slug);
    toast('Back to the built-in text');
    const md = await builtInMarkdown(slug);
    setBody(md);
    setTitle(BUILT_IN[slug].title);
    setLastUpdated(today());
    setBase({ title: BUILT_IN[slug].title, lastUpdated: today(), body: md });
    list.reload();
  }

  async function useBuiltIn() {
    setBody(await builtInMarkdown(slug));
    setTitle(BUILT_IN[slug].title);
  }

  if (list.loading && !list.data) return <Spinner />;
  if (list.error) return <ErrorState message={list.error} onRetry={list.reload} />;

  return (
    <div className="space-y-5">
      <PageHeader title="Legal pages" subtitle="Edit the Terms, Privacy Policy and Copyright pages. Saved changes are live straight away." />

      <div className="flex flex-wrap gap-2">
        {SLUGS.map((s) => {
          const p = list.data?.pages.find((x) => x.slug === s);
          return (
            <button key={s} type="button" onClick={() => choose(s)} className={cx('flex items-center gap-2 rounded-tile border px-3 py-2 text-sm', s === slug ? 'border-brand-amber text-white bg-white/5' : 'border-line text-fg-muted hover:text-white')}>
              <FileText size={15} /> {BUILT_IN[s].label}
              {p?.custom && <Badge tone="amber">Edited</Badge>}
            </button>
          );
        })}
      </div>

      <Card className="p-5 space-y-4">
        {loading ? <Spinner /> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-fg-muted">
                {summary?.custom
                  ? <>Showing your edited text{summary.updatedBy ? <> — saved by {summary.updatedBy}</> : null}{summary.updatedAt ? <> on {fmtDateTime(summary.updatedAt)}</> : null}.</>
                  : <>Showing the built-in text. Nothing is changed until you save.</>}
              </p>
              <a href={BUILT_IN[slug].path} target="_blank" rel="noopener noreferrer" className="text-sm text-brand-amber underline inline-flex items-center gap-1">View live page <ExternalLink size={13} /></a>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Page title" hint="Shown at the top of the page."><input value={title} maxLength={limits?.title ?? 120} disabled={!edit} onChange={(e) => setTitle(e.target.value)} className={inputCls} /></Field>
              <Field label="Last updated" hint="Shown under the title, for example 22 December 2026."><input value={lastUpdated} maxLength={limits?.lastUpdated ?? 40} disabled={!edit} onChange={(e) => setLastUpdated(e.target.value)} className={inputCls} /></Field>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-white">Text</span>
              <div className="flex gap-1">
                <Button size="sm" variant={preview ? 'secondary' : 'primary'} onClick={() => setPreview(false)}>Write</Button>
                <Button size="sm" variant={preview ? 'primary' : 'secondary'} onClick={() => setPreview(true)}>Preview</Button>
              </div>
            </div>
            {preview ? (
              <div className="rounded-tile border border-line bg-black/40 p-5 text-fg text-sm leading-relaxed space-y-5 [&_h2]:text-white [&_h2]:font-semibold [&_h2]:text-base [&_h2]:pt-3 [&_h2]:mb-2 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-brand-amber [&_a]:underline min-h-[12rem]">
                <LegalMarkdown source={body} />
              </div>
            ) : (
              <>
                <textarea value={body} disabled={!edit} onChange={(e) => setBody(e.target.value)} rows={24} spellCheck className={cx(inputCls, 'font-mono text-[13px] leading-relaxed')} />
                <p className="text-xs text-fg-faint">
                  Formatting: <code>## Heading</code>, <code>### Smaller heading</code>, <code>- bullet</code>, <code>1. numbered</code>, <code>**bold**</code>, <code>*italic*</code>, <code>[link text](https://example.com)</code>. A blank line starts a new paragraph. HTML is not used. {body.length.toLocaleString('en')} / {(limits?.body ?? 100000).toLocaleString('en')} characters.
                </p>
              </>
            )}

            {edit && (
              <div className="flex flex-wrap gap-2 pt-1">
                <Button onClick={save} loading={saving} disabled={(!dirty && !!summary?.custom) || !title.trim() || !lastUpdated.trim() || !body.trim()}><Save size={15} /> Save and publish</Button>
                <Button variant="secondary" onClick={() => setConfirmBuiltIn(true)}>Load built-in text</Button>
                {summary?.custom && <Button variant="secondary" onClick={() => setConfirmReset(true)}><RotateCcw size={15} /> Revert to built-in text</Button>}
              </div>
            )}
            {!edit && <p className="text-sm text-fg-muted">You can view this page but not change it.</p>}
          </>
        )}
      </Card>

      {confirmReset && (
        <ConfirmDialog title="Revert to the built-in text?" message="Your edited version is deleted and the original wording is shown to everyone at once." confirmLabel="Revert" danger onConfirm={revert} onClose={() => setConfirmReset(false)} />
      )}
      {confirmBuiltIn && (
        <ConfirmDialog title="Replace the text in the editor?" message="The editor is filled with the built-in wording. Nothing goes live until you save." confirmLabel="Load built-in text" onConfirm={useBuiltIn} onClose={() => setConfirmBuiltIn(false)} />
      )}
      {switchTo && (
        <ConfirmDialog title="Discard unsaved changes?" message="You have changes to this page that are not saved." confirmLabel="Discard" danger onConfirm={() => { setSlug(switchTo); }} onClose={() => setSwitchTo(null)} />
      )}
    </div>
  );
}
