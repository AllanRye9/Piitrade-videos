import { prisma } from '../../db';
import { normalizeProductUrl } from '../shops/attribution';

/**
 * Puts products with a live paid promotion first in a result list and flags them (`promoted: true`) so the app can label
 * them. Order inside each group is unchanged. If promotions can't be read, the list is returned as it was.
 */
export async function markPromoted<T extends { listingUrl: string; promoted?: boolean }>(results: T[]): Promise<T[]> {
  if (results.length === 0) return results;
  try {
    const now = new Date();
    const rows: Array<{ urlKey: string }> = await prisma.promotionApplication.findMany({
      where: { status: 'active', startsAt: { lte: now }, endsAt: { gt: now } },
      select: { urlKey: true },
      take: 200,
    });
    if (rows.length === 0) return results;
    const live = new Set(rows.map((r) => r.urlKey));
    const flagged = results.map((r) => ({ r, hit: live.has(normalizeProductUrl(r.listingUrl) ?? '') }));
    return [...flagged.filter((x) => x.hit), ...flagged.filter((x) => !x.hit)].map((x) => (x.hit ? { ...x.r, promoted: true } : x.r));
  } catch (err) {
    console.error('could not apply promotions to search results', err);
    return results;
  }
}
