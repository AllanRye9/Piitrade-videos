import type { FrameSearchResponse, MarketplaceSearchResponse, VisualSearchResult } from '../../types';
import { bool, collect, isObj, num, rows, str, strOrNull } from './primitives';

function normalizeResult(raw: unknown): VisualSearchResult | null {
  if (!isObj(raw)) return null;
  const listingUrl = str(raw.listingUrl).trim();
  if (!listingUrl) return null;
  const shopRaw = raw.shop;
  const shop = isObj(shopRaw) && str(shopRaw.id).trim() ? { id: str(shopRaw.id), name: str(shopRaw.name) || str(shopRaw.id) } : undefined;
  return {
    ...(raw as object),
    id: str(raw.id).trim() || listingUrl,
    name: str(raw.name, 'Listing'),
    price: str(raw.price),
    category: str(raw.category),
    image: str(raw.image),
    listingUrl,
    promoted: bool(raw.promoted),
    shop,
  } as VisualSearchResult;
}

function normalizeShops(raw: unknown): MarketplaceSearchResponse['shops'] {
  if (!isObj(raw)) return undefined;
  return {
    searched: rows(raw.searched).map((s) => ({ id: str(s.id), name: str(s.name) || str(s.id), count: num(s.count) })),
    failed: rows(raw.failed).map((s) => ({ id: str(s.id), name: str(s.name) || str(s.id) })),
  };
}

/** Results are always a list of rows that can be opened (they have a link); the optional extras keep their type. */
export function normalizeMarketplaceResponse(raw: unknown): MarketplaceSearchResponse {
  const r = isObj(raw) ? raw : {};
  const out: MarketplaceSearchResponse = { results: collect(r.results, normalizeResult, (v) => v.id) };
  if (typeof r.identification === 'string') out.identification = r.identification;
  if (r.matchedQuery !== undefined) out.matchedQuery = strOrNull(r.matchedQuery);
  if (typeof r.browseUrl === 'string' && r.browseUrl) out.browseUrl = r.browseUrl;
  const shops = normalizeShops(r.shops);
  if (shops) out.shops = shops;
  return out;
}

export function normalizeFrameResponse(raw: unknown): FrameSearchResponse {
  const r = isObj(raw) ? raw : {};
  const out: FrameSearchResponse = {
    ...normalizeMarketplaceResponse(raw),
    source: r.source === 'frame' ? 'frame' : 'title',
    attempts: rows(r.attempts).map((a) => ({
      atMs: num(a.atMs),
      identification: strOrNull(a.identification),
      results: num(a.results),
      ...(typeof a.stopped === 'string' ? { stopped: a.stopped } : {}),
    })),
  };
  if (typeof r.note === 'string') out.note = r.note;
  if (typeof r.query === 'string') out.query = r.query;
  if (typeof r.frame === 'string' && r.frame) out.frame = r.frame;
  if (r.atMs !== undefined && r.atMs !== null) out.atMs = num(r.atMs);
  return out;
}
