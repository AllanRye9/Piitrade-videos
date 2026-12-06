import type { VideoProduct } from '../types';

const MAX_CHIPS = 3;

/**
 * The ids of the products tagged for this moment of the video, joined into one string so a component can keep it in
 * state and re-render only when the set changes (a missing end time means "until the video ends").
 */
export function activeProductKey(products: readonly VideoProduct[], ms: number): string {
  return products
    .filter((p) => p.startMs <= ms && (p.endMs === null || ms < p.endMs))
    .slice(0, MAX_CHIPS)
    .map((p) => p.id)
    .join('|');
}

/** The products named by a key from `activeProductKey`, in video order. */
export function productsForKey(products: readonly VideoProduct[], key: string): VideoProduct[] {
  if (!key) return [];
  const ids = new Set(key.split('|'));
  return products.filter((p) => ids.has(p.id));
}
