import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api } from '../../lib/api';
import type { LegalSlug, LegalPageContent } from '../../lib/api';
import { LegalMarkdown } from '../../lib/legalMarkdown';
import LegalLayout from './LegalLayout';

interface Props {
  slug: LegalSlug;
  title: string;
  lastUpdated: string;
  /** The built-in text, shown unless an admin has replaced it in Admin → Legal pages. */
  children: ReactNode;
}

/** A legal page: the admin's replacement text when there is one, otherwise the built-in text. */
export default function LegalPage({ slug, title, lastUpdated, children }: Props) {
  // undefined = still asking; null = use the built-in text. The built-in text waits for the answer so a page never
  // flashes the old wording and then swaps it.
  const [custom, setCustom] = useState<LegalPageContent | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api.getLegalPage(slug).then((p) => live && setCustom(p)).catch(() => live && setCustom(null));
    return () => { live = false; };
  }, [slug]);

  if (custom === undefined) return <LegalLayout title={title} lastUpdated="…">{null}</LegalLayout>;
  if (custom) return <LegalLayout title={custom.title} lastUpdated={custom.lastUpdated}><LegalMarkdown source={custom.body} /></LegalLayout>;
  return <LegalLayout title={title} lastUpdated={lastUpdated}>{children}</LegalLayout>;
}
