/**
 * Turns the built-in legal text (rendered to static HTML) into the Markdown the editor works with, so an admin can start
 * from the current wording instead of a blank box. Handles the elements the legal pages use: h2, h3, p, ul, ol, li,
 * strong, em, code, a and br.
 */
function inline(node: Node): string {
  let out = '';
  node.childNodes.forEach((n) => {
    if (n.nodeType === 3) { out += (n.textContent ?? '').replace(/\s+/g, ' '); return; }
    if (n.nodeType !== 1) return;
    const el = n as HTMLElement;
    const inner = inline(el);
    switch (el.tagName.toLowerCase()) {
      case 'strong': case 'b': out += inner.trim() ? `**${inner.trim()}**` : ''; break;
      case 'em': case 'i': out += inner.trim() ? `*${inner.trim()}*` : ''; break;
      case 'code': out += `\`${inner}\``; break;
      case 'a': {
        // A placeholder link such as mailto:[CONTACT EMAIL] can't be written as a Markdown link: keep its visible text.
        const href = el.getAttribute('href') ?? '';
        out += /[\s\[\]()]/.test(href) || !href ? inner : `[${inner.trim()}](${href})`;
        break;
      }
      case 'br': out = out.replace(/ +$/, '') + '  \n'; break;
      default: out += inner;
    }
  });
  return out;
}

export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const blocks: string[] = [];
  doc.body.childNodes.forEach((n) => {
    if (n.nodeType !== 1) return;
    const el = n as HTMLElement;
    const tag = el.tagName.toLowerCase();
    if (tag === 'h2') blocks.push(`## ${inline(el).trim()}`);
    else if (tag === 'h3') blocks.push(`### ${inline(el).trim()}`);
    else if (tag === 'ul' || tag === 'ol') {
      const items = Array.from(el.children).map((li, i) => `${tag === 'ul' ? '-' : `${i + 1}.`} ${inline(li).trim()}`);
      blocks.push(items.join('\n'));
    } else {
      const text = inline(el).split('\n').map((l) => l.replace(/^ +(?=\S)/, '')).join('\n').trim();
      if (text) blocks.push(text);
    }
  });
  return blocks.join('\n\n') + '\n';
}
