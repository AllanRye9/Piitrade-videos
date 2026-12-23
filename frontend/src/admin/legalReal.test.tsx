import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { htmlToMarkdown } from './legalFromHtml';
import { LegalMarkdown } from '../lib/legalMarkdown';
import { TermsBody } from '../components/legal/TermsPage';
import { PrivacyBody } from '../components/legal/PrivacyPage';
import { DmcaBody } from '../components/legal/DmcaPage';

// Every built-in page must survive the editor round trip: built-in text -> Markdown -> page, with no text lost.
const words = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,;:])/g, '$1').trim();
describe.each([['terms', TermsBody], ['privacy', PrivacyBody], ['dmca', DmcaBody]] as const)('%s built-in text', (_n, Body) => {
  it('keeps all of its words when loaded into the editor', () => {
    const original = renderToStaticMarkup(<MemoryRouter><Body /></MemoryRouter>);
    const md = htmlToMarkdown(original);
    expect(md.length).toBeGreaterThan(500);
    expect(words(renderToStaticMarkup(<LegalMarkdown source={md} />))).toBe(words(original));
  });
});
