import type { ProductPin, ProductSuggestion, SavedItem, SiteInfo } from '../types';
import { collect, isObj, num, numOrNull, str, strOrNull, timestamp } from './primitives';

function normalizeSite(s: unknown): SiteInfo | null {
  if (!isObj(s) || !str(s.baseUrl).trim()) return null;
  return { id: str(s.id), name: str(s.name) || str(s.baseUrl), slug: str(s.slug), baseUrl: str(s.baseUrl), country: str(s.country), currency: str(s.currency) };
}

export const normalizeSites = (raw: unknown): SiteInfo[] => collect(raw, normalizeSite);

function normalizePin(p: unknown): ProductPin | null {
  if (!isObj(p) || !str(p.url).trim()) return null;
  const pin: ProductPin = { url: str(p.url), title: str(p.title), startMs: Math.max(0, num(p.startMs)), endMs: numOrNull(p.endMs) };
  if (p.x !== undefined) pin.x = numOrNull(p.x);
  if (p.y !== undefined) pin.y = numOrNull(p.y);
  return pin;
}

export const normalizePins = (raw: unknown): ProductPin[] => collect(raw, normalizePin);

function normalizeSuggestion(s: unknown): ProductSuggestion | null {
  if (!isObj(s)) return null;
  const url = str(s.url).trim();
  if (!url) return null;
  const startMs = Math.max(0, num(s.startMs));
  return {
    ...(typeof s.shop === 'string' && s.shop ? { shop: s.shop } : {}),
    title: str(s.title),
    url,
    image: str(s.image),
    price: str(s.price),
    startMs,
    endMs: Math.max(startMs, num(s.endMs, startMs)),
  };
}

export const normalizeSuggestions = (raw: unknown): ProductSuggestion[] => collect(raw, normalizeSuggestion, (s) => s.url);

function normalizeSavedItem(s: unknown): SavedItem | null {
  if (!isObj(s)) return null;
  const id = str(s.id).trim();
  const url = str(s.url).trim();
  if (!id || !url) return null;
  return {
    id,
    title: str(s.title),
    url,
    host: str(s.host),
    site: str(s.site),
    videoId: strOrNull(s.videoId),
    videoTitle: strOrNull(s.videoTitle),
    poster: strOrNull(s.poster),
    createdAt: timestamp(s.createdAt),
  };
}

export const normalizeSavedItems = (raw: unknown): SavedItem[] => collect(raw, normalizeSavedItem, (s) => s.id);
