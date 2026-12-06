/**
 * Building blocks for the response normalisers (see ./index.ts).
 *
 * Server responses are cleaned once, at the API boundary, so every screen can rely on the shapes in types.ts.
 * A row missing a field, a number sent as a string (raw SQL counts) or a `null` entry would otherwise crash
 * whichever screen maps over it.
 */

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Any value as text (`null`/`undefined` become `fallback`). */
export const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : v === null || v === undefined ? fallback : String(v));

/** A non-empty string, or null. */
export const strOrNull = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/** A finite number; numeric strings are accepted. */
export const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : fallback;
};

export const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = num(v, Number.NaN);
  return Number.isFinite(n) ? n : null;
};

export const bool = (v: unknown): boolean => v === true || v === 'true' || v === 1;

/** A timestamp string; an unreadable or missing one becomes the epoch, which `new Date()` can still format. */
export const timestamp = (v: unknown): string => str(v, new Date(0).toISOString());

export const normalizeCursor = (raw: unknown): string | null => strOrNull(raw);

/** `raw[key]` when `raw` is an object, otherwise undefined (a response can be missing or not an object at all). */
export const pluck = (raw: unknown, key: string): unknown => (isObj(raw) ? raw[key] : undefined);

/** The object entries of a list; anything else (not a list, `null`, strings…) is an empty list. */
export const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

/** `value` if it is one of `allowed`, otherwise undefined. */
export const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined => allowed.find((a) => a === value);

/**
 * Normalises every entry of a list. Entries `normalize` rejects (returns null for) are dropped, and when `keyOf`
 * is given the first entry per key wins. Anything that is not a list is an empty list.
 */
export function collect<T>(raw: unknown, normalize: (item: unknown) => T | null, keyOf?: (value: T) => string): T[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of raw) {
    const value = normalize(item);
    if (value === null) continue;
    if (keyOf) {
      const key = keyOf(value);
      if (seen.has(key)) continue;
      seen.add(key);
    }
    out.push(value);
  }
  return out;
}

type Normalizer = (raw: unknown) => unknown;

/**
 * Builds the normaliser for a response object: each field is read from the response (which may be missing or not
 * an object at all) and cleaned by its own normaliser.
 *   shape({ videos: normalizeVideos, nextCursor: normalizeCursor })
 */
export function shape<S extends Record<string, Normalizer>>(spec: S): (raw: unknown) => { [K in keyof S]: ReturnType<S[K]> } {
  return (raw) => {
    const source: Obj = isObj(raw) ? raw : {};
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(spec)) out[key] = spec[key](source[key]);
    return out as { [K in keyof S]: ReturnType<S[K]> };
  };
}

/** A finite number above zero (a pixel size), otherwise null. */
export const positiveOrNull = (v: unknown): number | null => {
  const n = numOrNull(v);
  return n !== null && n > 0 ? Math.round(n) : null;
};
