import { prisma } from '../../db';
import { HttpError } from './httpError';

/**
 * Editable legal pages (Terms, Privacy, Copyright). The built-in text ships with the web app; an admin can replace it
 * from Admin → Legal pages. A replacement is stored as one `AppSetting` row per page (`legal:<slug>`), so no migration
 * is needed, and deleting the row returns the page to the built-in text. The body is Markdown, rendered by the web app
 * without raw HTML.
 */
export const LEGAL_SLUGS = ['terms', 'privacy', 'dmca'] as const;
export type LegalSlug = (typeof LEGAL_SLUGS)[number];

export interface LegalPage { slug: LegalSlug; title: string; lastUpdated: string; body: string }
export interface LegalRecord extends LegalPage { updatedAt: Date | null; updatedBy: string }

export const LEGAL_LIMITS = { title: 120, lastUpdated: 40, body: 100_000 } as const;

const keyFor = (slug: LegalSlug) => `legal:${slug}`;

export function parseSlug(raw: unknown): LegalSlug {
  const s = String(raw ?? '');
  if ((LEGAL_SLUGS as readonly string[]).includes(s)) return s as LegalSlug;
  throw new HttpError(404, 'Page not found');
}

function parseStored(slug: LegalSlug, row: { value: string; updatedAt: Date; updatedBy: string } | null): LegalRecord | null {
  if (!row) return null;
  try {
    const v = JSON.parse(row.value);
    if (!v || typeof v.body !== 'string' || !v.body.trim()) return null; // unreadable or empty: fall back to the built-in text
    return { slug, title: String(v.title ?? ''), lastUpdated: String(v.lastUpdated ?? ''), body: v.body, updatedAt: row.updatedAt, updatedBy: row.updatedBy };
  } catch {
    return null;
  }
}

/** The admin's replacement text, or null when the built-in text applies. */
export async function getLegalPage(slug: LegalSlug): Promise<LegalRecord | null> {
  return parseStored(slug, await prisma.appSetting.findUnique({ where: { key: keyFor(slug) } }));
}

export function validateLegalInput(input: unknown): { title: string; lastUpdated: string; body: string } {
  const o = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const str = (v: unknown) => (typeof v === 'string' ? v.replace(/\r\n/g, '\n') : '');
  const title = str(o.title).trim();
  const lastUpdated = str(o.lastUpdated).trim();
  const body = str(o.body).trim();
  const bad = (m: string) => new HttpError(400, m, { code: 'INVALID_LEGAL_PAGE' });
  if (!title) throw bad('A title is required');
  if (title.length > LEGAL_LIMITS.title) throw bad(`The title can be at most ${LEGAL_LIMITS.title} characters`);
  if (!lastUpdated) throw bad('"Last updated" is required, for example 22 December 2026');
  if (lastUpdated.length > LEGAL_LIMITS.lastUpdated) throw bad(`"Last updated" can be at most ${LEGAL_LIMITS.lastUpdated} characters`);
  if (!body) throw bad('The page text cannot be empty. Use "Revert to built-in text" to go back to the original.');
  if (body.length > LEGAL_LIMITS.body) throw bad(`The text can be at most ${LEGAL_LIMITS.body.toLocaleString('en')} characters`);
  return { title, lastUpdated, body };
}

export async function saveLegalPage(slug: LegalSlug, input: unknown, adminEmail: string): Promise<LegalRecord> {
  const v = validateLegalInput(input);
  const row = await prisma.appSetting.upsert({
    where: { key: keyFor(slug) },
    create: { key: keyFor(slug), value: JSON.stringify(v), updatedBy: adminEmail },
    update: { value: JSON.stringify(v), updatedAt: new Date(), updatedBy: adminEmail },
  });
  return parseStored(slug, row)!;
}

/** Back to the built-in text. Safe when nothing was saved. */
export async function resetLegalPage(slug: LegalSlug): Promise<void> {
  await prisma.appSetting.deleteMany({ where: { key: keyFor(slug) } });
}
