import type { ReactNode } from 'react';

/**
 * A small Markdown renderer for the legal pages an admin edits (Admin → Legal pages).
 *
 * Supported: `## heading`, `### subheading`, paragraphs, `- ` bullet lists, `1. ` numbered lists, **bold**, *italic*,
 * `code`, [links](https://…) and a line break (end a line with two spaces). Raw HTML is never interpreted, and a link is
 * only made for http(s), mailto, tel or a site path, so the text an admin pastes cannot run script on the page.
 */
export type Block =
  | { type: 'h2'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'p'; lines: string[] }
  | { type: 'ul'; items: string[] }
  | { type: 'ol'; items: string[] };

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;

export function parseBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  let list: Extract<Block, { items: string[] }> | null = null;
  const flush = () => {
    if (para.length) blocks.push({ type: 'p', lines: para });
    if (list) blocks.push(list);
    para = [];
    list = null;
  };
  for (const raw of source.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, (m) => (m.length >= 2 ? '  ' : '')); // keep a two-space hard break, drop other trailing space
    if (!line.trim()) { flush(); continue; }
    const h = /^(#{1,3})\s+(.*\S)\s*$/.exec(line);
    if (h) { flush(); blocks.push({ type: h[1].length === 3 ? 'h3' : 'h2', text: h[2] }); continue; }
    const b = BULLET.exec(line);
    const n = b ? null : NUMBERED.exec(line);
    if (b || n) {
      const type = b ? 'ul' : 'ol';
      if (para.length) { blocks.push({ type: 'p', lines: para }); para = []; }
      if (list && list.type !== type) { blocks.push(list); list = null; }
      const target: Extract<Block, { items: string[] }> = list ?? { type, items: [] };
      list = target;
      target.items.push((b ?? n)![1].trim());
      continue;
    }
    if (list && /^\s+\S/.test(line)) { list.items[list.items.length - 1] += ' ' + line.trim(); continue; } // a wrapped list item
    if (list) { blocks.push(list); list = null; }
    para.push(line);
  }
  flush();
  return blocks;
}

const SAFE_URL = /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i;
export const isSafeUrl = (url: string): boolean => SAFE_URL.test(url.trim());

const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)\s]+\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_)/;

function inline(text: string, keyPrefix: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (!part) return null;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return <strong key={key}>{inline(part.slice(2, -2), key)}</strong>;
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return <code key={key}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      if (!isSafeUrl(link[2])) return link[1];
      const external = /^https?:\/\//i.test(link[2]);
      return <a key={key} href={link[2]} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{link[1]}</a>;
    }
    if ((part.startsWith('*') && part.endsWith('*') && part.length > 2) || (part.startsWith('_') && part.endsWith('_') && part.length > 2)) {
      return <em key={key}>{inline(part.slice(1, -1), key)}</em>;
    }
    return part;
  });
}

export function LegalMarkdown({ source }: { source: string }) {
  return (
    <>
      {parseBlocks(source).map((b, i) => {
        const key = `b${i}`;
        if (b.type === 'h2') return <h2 key={key}>{inline(b.text, key)}</h2>;
        if (b.type === 'h3') return <h3 key={key} className="text-white font-medium">{inline(b.text, key)}</h3>;
        if (b.type === 'ul') return <ul key={key}>{b.items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}</ul>;
        if (b.type === 'ol') return <ol key={key} className="list-decimal pl-5 space-y-1">{b.items.map((t, j) => <li key={j}>{inline(t, `${key}-${j}`)}</li>)}</ol>;
        return (
          <p key={key}>
            {b.lines.map((line, j) => (
              <span key={j}>
                {inline(line.trim(), `${key}-${j}`)}
                {j < b.lines.length - 1 ? (line.endsWith('  ') ? <br /> : ' ') : null}
              </span>
            ))}
          </p>
        );
      })}
    </>
  );
}
