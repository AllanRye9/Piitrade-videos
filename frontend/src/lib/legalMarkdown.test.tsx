import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalMarkdown, isSafeUrl, parseBlocks } from './legalMarkdown';
import { htmlToMarkdown } from '../admin/legalFromHtml';

const html = (md: string) => renderToStaticMarkup(<LegalMarkdown source={md} />);

describe('legal markdown', () => {
  it('parses headings, paragraphs and lists', () => {
    expect(parseBlocks('## One\n\nHello\nworld\n\n- a\n- b\n\n1. x\n2. y')).toEqual([
      { type: 'h2', text: 'One' },
      { type: 'p', lines: ['Hello', 'world'] },
      { type: 'ul', items: ['a', 'b'] },
      { type: 'ol', items: ['x', 'y'] },
    ]);
  });

  it('renders inline formatting and safe links', () => {
    const out = html('**Bold** and *soft* and `code` and [site](https://example.com) and [mail](mailto:a@b.co)');
    expect(out).toContain('<strong>Bold</strong>');
    expect(out).toContain('<em>soft</em>');
    expect(out).toContain('<code>code</code>');
    expect(out).toContain('href="https://example.com"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('href="mailto:a@b.co"');
  });

  it('never makes a link from a script URL and never passes HTML through', () => {
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('//evil.example')).toBe(false);
    expect(isSafeUrl('/legal/privacy')).toBe(true);
    const out = html('[click](javascript:alert(1))\n\n<script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(out).not.toContain('href="javascript');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;script&gt;');
  });

  it('a line ending in two spaces is a line break', () => {
    expect(html('one  \ntwo')).toContain('<br/>');
    expect(html('one\ntwo')).not.toContain('<br/>');
  });

  it('turns the built-in HTML into Markdown that renders back to the same structure', () => {
    const built = '<p>Intro <strong>bold</strong> and <a href="https://x.co">link</a>.</p><h2>1. Part</h2><ul><li>one</li><li>two <code>c</code></li></ul><p>a<br/>b</p>';
    const md = htmlToMarkdown(built);
    expect(md).toContain('## 1. Part');
    expect(md).toContain('- one');
    expect(md).toContain('Intro **bold** and [link](https://x.co).');
    const back = html(md);
    expect(back).toContain('<h2>1. Part</h2>');
    expect(back).toContain('<li>two <code>c</code></li>');
    expect(back).toContain('<br/>');
  });
});
