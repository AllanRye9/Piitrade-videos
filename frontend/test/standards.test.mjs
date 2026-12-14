import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import tailwindConfig from '../tailwind.config.js';

const publicRoot = new URL('../public/', import.meta.url);
const readPublic = (path) => readFile(new URL(path, publicRoot), 'utf8');

test('llms.txt has a title and absolute links', async () => {
  const contents = await readPublic('llms.txt');
  assert.match(contents, /^# .+/m);

  const links = [...contents.matchAll(/\[[^\]]+\]\((https?:\/\/[^)\s]+)\)/g)];
  assert.ok(links.length > 0, 'expected at least one absolute Markdown link');
  for (const [, href] of links) assert.equal(new URL(href).protocol, 'https:');
});

test('ARD manifest contains valid, discoverable entries', async () => {
  const manifest = JSON.parse(await readPublic('.well-known/ard.json'));
  assert.ok(Array.isArray(manifest.entries) && manifest.entries.length > 0);

  for (const entry of manifest.entries) {
    assert.match(entry.identifier, /^urn:air:[a-zA-Z0-9.-]+:/);
    assert.ok(entry.displayName?.trim());
    assert.match(entry.type, /^[\w.+-]+\/[\w.+-]+$/);
    assert.equal(Boolean(entry.url) === Boolean(entry.data), false, 'entry must have exactly one of url or data');
    if (entry.url) assert.equal(new URL(entry.url).protocol, 'https:');
    assert.ok(entry.representativeQueries?.length >= 2, 'entries should have representative queries');
  }
});

test('HTML exposes canonical, mobile, and ARD discovery metadata', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]+"/);
  assert.match(html, /<meta name="viewport" content="[^"]*width=device-width/);
  assert.match(html, /<link rel="canonical" href="https:\/\//);
  assert.match(html, /<link rel="ard" href="\/\.well-known\/ard\.json"/);
});

function rgb(color) {
  const hex = color.match(/^#([0-9a-f]{6})$/i);
  if (hex) return hex[1].match(/../g).map((part) => parseInt(part, 16));

  const rgba = color.match(/^rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)$/);
  assert.ok(rgba, `unsupported color format: ${color}`);
  return {
    channels: rgba.slice(1, 4).map(Number),
    alpha: rgba[4] === undefined ? 1 : Number(rgba[4]),
  };
}

function composite(foreground, background) {
  const fg = rgb(foreground);
  const bg = rgb(background);
  if (Array.isArray(fg)) return fg;
  const bgChannels = Array.isArray(bg) ? bg : bg.channels;
  return fg.channels.map((channel, index) => channel * fg.alpha + bgChannels[index] * (1 - fg.alpha));
}

function luminance(channels) {
  const [r, g, b] = channels.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground, background) {
  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test('faint text and upload-button text meet WCAG AA contrast', () => {
  const colors = tailwindConfig.theme.extend.colors;
  for (const surface of [colors.canvas, colors.raised, colors.sheet, colors.hover]) {
    assert.ok(
      contrastRatio(composite(colors.fg.faint, surface), rgb(surface)) >= 4.5,
      `faint text does not meet 4.5:1 contrast on ${surface}`
    );
  }
  assert.ok(contrastRatio(rgb(colors.canvas), rgb(colors.brand.orange)) >= 4.5);
});

test('inactive feed cards do not load video files or eagerly preload the active file', async () => {
  const source = await readFile(new URL('../src/features/feed/VideoCard.tsx', import.meta.url), 'utf8');
  assert.match(source, /src=\{active \? mediaUrl\(video\.url\) : undefined\}/);
  assert.match(source, /preload=\{active \? 'metadata' : 'none'\}/);
});
