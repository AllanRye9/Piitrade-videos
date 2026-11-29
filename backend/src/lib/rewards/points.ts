import { prisma } from '../../db';
import { HttpError } from '../core/httpError';

/**
 * The points ledger. Every change to a creator's points is a new PointEntry line; lines are never edited or deleted
 * (see the model comment in prisma/schema.prisma). Balance is always derived from the lines, never stored, so it can't drift.
 */

export const POINT_KINDS = ['earn', 'spend', 'refund', 'reversal', 'adjust'] as const;
export type PointKind = (typeof POINT_KINDS)[number];

const DAY_MS = 86_400_000;

/** Points for one sale: order value ÷ units-per-point, rounded down, but never below `min` ("starts from 1 point") and never above `max` (0 = no cap). */
export function pointsForSale(p: { amountMinor: bigint; unitsPerPoint: number; min: number; max: number }): number {
  const units = Number(p.amountMinor) / 100;
  const raw = p.unitsPerPoint > 0 ? Math.floor(units / p.unitsPerPoint) : 0;
  let pts = Math.max(Math.max(0, Math.floor(p.min)), raw);
  if (p.max > 0) pts = Math.min(pts, Math.floor(p.max));
  return pts;
}

/** A shop's own rate wins; 0 (or unset) means the global default. */
export const effectiveUnitsPerPoint = (siteUnits: number | null | undefined, defaultUnits: number): number =>
  siteUnits && siteUnits > 0 ? siteUnits : defaultUnits;

export interface PointBalance {
  /** Spendable now. */
  available: number;
  /** Earned but still on hold. */
  pending: number;
  lifetimeEarned: number;
  lifetimeSpent: number;
}

/** Moves earned points whose hold has ended from pending to available. Cheap and idempotent; safe to call often. */
export async function releaseDuePoints(db: any = prisma, sessionId?: string, now = new Date()): Promise<number> {
  const r = await db.pointEntry.updateMany({
    where: { status: 'pending', availableAt: { lte: now }, ...(sessionId ? { sessionId } : {}) },
    data: { status: 'available' },
  });
  return r.count;
}

export async function getBalance(db: any, sessionId: string): Promise<PointBalance> {
  const rows: Array<{ kind: string; status: string; _sum: { points: number | null } }> = await db.pointEntry.groupBy({
    by: ['kind', 'status'],
    where: { sessionId },
    _sum: { points: true },
  });
  const b: PointBalance = { available: 0, pending: 0, lifetimeEarned: 0, lifetimeSpent: 0 };
  for (const r of rows) {
    const n = r._sum?.points ?? 0;
    if (r.status === 'available' || r.status === 'posted') b.available += n;
    else if (r.status === 'pending') b.pending += n;
    if (r.kind === 'earn' && r.status !== 'void') b.lifetimeEarned += n;
    if (r.kind === 'reversal') b.lifetimeEarned += n; // n is negative
    if (r.kind === 'spend') b.lifetimeSpent -= n; // n is negative
    if (r.kind === 'refund') b.lifetimeSpent -= n;
  }
  return b;
}

/** Serialises concurrent spends by one person: whoever holds this row lock checks the balance and writes, the rest wait. */
export async function lockCreator(tx: any, sessionId: string): Promise<void> {
  if (typeof tx.$queryRaw === 'function') await tx.$queryRaw`SELECT 1 FROM "SessionProfile" WHERE "sessionId" = ${sessionId} FOR UPDATE`;
}

/** The rule for using points: balance must reach the admin's threshold AND the price. */
export function checkRedeemable(available: number, cost: number, threshold: number): { ok: true } | { ok: false; code: 'BELOW_THRESHOLD' | 'NOT_ENOUGH_POINTS'; message: string } {
  if (available < threshold) {
    return { ok: false, code: 'BELOW_THRESHOLD', message: `Points can be used once you have ${threshold.toLocaleString()} points. You have ${Math.max(0, available).toLocaleString()}.` };
  }
  if (available < cost) {
    return { ok: false, code: 'NOT_ENOUGH_POINTS', message: `This needs ${cost.toLocaleString()} points. You have ${Math.max(0, available).toLocaleString()}.` };
  }
  return { ok: true };
}

/** Must run inside a transaction. Throws 409 if the balance doesn't allow it. */
export async function spendPoints(tx: any, p: { sessionId: string; points: number; threshold: number; applicationId: string; note: string }) {
  if (!Number.isInteger(p.points) || p.points <= 0) throw new HttpError(400, 'Points to spend must be a positive whole number');
  await lockCreator(tx, p.sessionId);
  await releaseDuePoints(tx, p.sessionId);
  const bal = await getBalance(tx, p.sessionId);
  const check = checkRedeemable(bal.available, p.points, p.threshold);
  if (!check.ok) throw new HttpError(409, check.message, { code: check.code });
  return tx.pointEntry.create({
    data: { sessionId: p.sessionId, kind: 'spend', points: -p.points, status: 'posted', applicationId: p.applicationId, note: p.note.slice(0, 200) },
  });
}

/** Gives back a spend (e.g. an admin cancels a promotion that was paid with points). One refund per spend; a second is a no-op. */
export async function refundSpend(tx: any, spendEntry: { id: string; sessionId: string; points: number; applicationId: string | null }, note: string) {
  try {
    return await tx.pointEntry.create({
      data: { sessionId: spendEntry.sessionId, kind: 'refund', points: -spendEntry.points, status: 'posted', refEntryId: spendEntry.id, applicationId: spendEntry.applicationId, note: note.slice(0, 200) },
    });
  } catch (err: any) {
    if (err?.code === 'P2002') return null;
    throw err;
  }
}

/** One earn line per sale. `conversionId` is unique, so a replayed postback can never credit twice. */
export async function creditEarn(tx: any, p: { sessionId: string; points: number; conversionId: string; holdDays: number; note: string; now?: Date }) {
  const hold = p.holdDays > 0;
  const now = p.now ?? new Date();
  return tx.pointEntry.create({
    data: {
      sessionId: p.sessionId,
      kind: 'earn',
      points: p.points,
      status: hold ? 'pending' : 'available',
      availableAt: hold ? new Date(now.getTime() + p.holdDays * DAY_MS) : null,
      conversionId: p.conversionId,
      note: p.note.slice(0, 200),
    },
  });
}

/**
 * Takes back the points of a sale that was refunded. While they are still on hold they are simply voided; once they are
 * spendable a compensating `reversal` line is added (the balance may go below zero if they were already spent).
 */
export async function reverseEarnEntry(tx: any, entryId: string, note: string, adminEmail?: string): Promise<{ voided: number; clawedBack: number }> {
  const e = await tx.pointEntry.findUnique({ where: { id: entryId } });
  if (!e || e.kind !== 'earn') throw new HttpError(404, 'Earned points entry not found');
  if (e.status === 'void') return { voided: 0, clawedBack: 0 };
  if (e.status === 'pending') {
    const r = await tx.pointEntry.updateMany({ where: { id: e.id, status: 'pending' }, data: { status: 'void' } });
    if (r.count === 1) return { voided: e.points, clawedBack: 0 };
    // released a moment ago — fall through to a clawback
  }
  try {
    await tx.pointEntry.create({
      data: { sessionId: e.sessionId, kind: 'reversal', points: -e.points, status: 'posted', refEntryId: e.id, note: note.slice(0, 200), adminEmail: adminEmail ?? null },
    });
    return { voided: 0, clawedBack: e.points };
  } catch (err: any) {
    if (err?.code === 'P2002') return { voided: 0, clawedBack: 0 }; // already reversed
    throw err;
  }
}

export async function reverseEarnForConversion(tx: any, conversionId: string, note: string) {
  const e = await tx.pointEntry.findUnique({ where: { conversionId } });
  if (!e) return { voided: 0, clawedBack: 0 };
  return reverseEarnEntry(tx, e.id, note);
}

/** Admin correction. Can add points, or remove them as long as the spendable balance stays at or above zero. */
export async function adjustPoints(tx: any, p: { sessionId: string; points: number; note: string; adminEmail: string }) {
  if (!Number.isInteger(p.points) || p.points === 0 || Math.abs(p.points) > 1_000_000) throw new HttpError(400, 'Enter a whole number of points other than 0');
  const note = p.note.trim();
  if (note.length < 3) throw new HttpError(400, 'A reason is required for every adjustment');
  await lockCreator(tx, p.sessionId);
  await releaseDuePoints(tx, p.sessionId);
  const bal = await getBalance(tx, p.sessionId);
  if (bal.available + p.points < 0) throw new HttpError(409, `That would take the balance below zero (available: ${bal.available}).`);
  return tx.pointEntry.create({ data: { sessionId: p.sessionId, kind: 'adjust', points: p.points, status: 'posted', note: note.slice(0, 200), adminEmail: p.adminEmail } });
}

/** Admin: end the hold on one earn line early. */
export async function releaseEntryNow(db: any, entryId: string): Promise<boolean> {
  const r = await db.pointEntry.updateMany({ where: { id: entryId, kind: 'earn', status: 'pending' }, data: { status: 'available', availableAt: new Date() } });
  return r.count === 1;
}

export const serializeEntry = (e: any) => ({
  id: e.id,
  kind: e.kind as PointKind,
  points: e.points as number,
  status: e.status as string,
  availableAt: e.availableAt ?? null,
  note: e.note ?? '',
  applicationId: e.applicationId ?? null,
  createdAt: e.createdAt,
});

/** Handle lookup for admin lists. */
export async function handlesFor(sessionIds: string[]): Promise<Map<string, string | null>> {
  const ids = [...new Set(sessionIds)];
  if (!ids.length) return new Map();
  const rows: Array<{ sessionId: string; handle: string | null }> = await prisma.sessionProfile.findMany({ where: { sessionId: { in: ids } }, select: { sessionId: true, handle: true } });
  return new Map(rows.map((r) => [r.sessionId, r.handle]));
}
