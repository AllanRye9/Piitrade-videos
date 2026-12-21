import { prisma } from '../../db';
import { HttpError } from '../core/httpError';
import { lockCreator } from './points';

/**
 * Daily check-in: the one way to earn points that does not depend on a shop sale. A signed-in person taps "Check in"
 * once a day; each day earns `dailyPoints`, and every `streakDays`-th consecutive day adds `streakBonus`. Missing a day
 * restarts the streak at 1. The day is the Kampala calendar day (UTC+3, no daylight saving).
 *
 * One entry per person per day is enforced by the database (`@@unique([sessionId, dayKey])`), so a double tap or two
 * devices cannot credit twice. Check-in points cannot be refunded by a shop, so they are usable immediately (no hold).
 */

export interface CheckInRules { enabled: boolean; dailyPoints: number; streakDays: number; streakBonus: number }

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const KAMPALA_OFFSET_MS = 3 * HOUR_MS;

/** "YYYY-MM-DD" in Kampala time. */
export const dayKeyFor = (d: Date): string => new Date(d.getTime() + KAMPALA_OFFSET_MS).toISOString().slice(0, 10);
export const previousDayKey = (key: string): string => new Date(Date.parse(`${key}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

/** Points for the n-th consecutive day: the daily amount, plus the bonus on every `streakDays`-th day (0 = no bonus). */
export function pointsForStreakDay(streak: number, rules: Pick<CheckInRules, 'dailyPoints' | 'streakDays' | 'streakBonus'>): number {
  const bonus = rules.streakDays > 0 && streak > 0 && streak % rules.streakDays === 0 ? rules.streakBonus : 0;
  return rules.dailyPoints + bonus;
}

export interface CheckInState {
  enabled: boolean;
  checkedInToday: boolean;
  /** Consecutive days up to and including today if checked in, otherwise up to yesterday (0 once a day was missed). */
  streak: number;
  /** What checking in right now would earn (0 once done today). */
  nextPoints: number;
  /** Days until the next bonus (0 when there is none). */
  daysToBonus: number;
  rules: { dailyPoints: number; streakDays: number; streakBonus: number };
}

async function lastCheckIn(db: any, sessionId: string): Promise<{ dayKey: string; streak: number } | null> {
  const row = await db.pointEntry.findFirst({ where: { sessionId, dayKey: { not: null } }, orderBy: { dayKey: 'desc' } });
  return row ? { dayKey: row.dayKey, streak: row.streak } : null;
}

export function computeState(last: { dayKey: string; streak: number } | null, rules: CheckInRules, now: Date): CheckInState {
  const today = dayKeyFor(now);
  const done = last?.dayKey === today;
  const alive = !!last && (last.dayKey === today || last.dayKey === previousDayKey(today));
  const streak = alive ? last!.streak : 0;
  const next = done ? 0 : pointsForStreakDay(streak + 1, rules);
  const hasBonus = rules.enabled && rules.streakDays > 0 && rules.streakBonus > 0;
  // The day number the next unclaimed day will have (tomorrow's if today is done).
  const nextDay = streak + 1;
  const daysToBonus = hasBonus ? rules.streakDays - ((nextDay - 1) % rules.streakDays) : 0;
  return {
    enabled: rules.enabled,
    checkedInToday: done,
    streak,
    nextPoints: rules.enabled ? next : 0,
    daysToBonus,
    rules: { dailyPoints: rules.dailyPoints, streakDays: rules.streakDays, streakBonus: rules.streakBonus },
  };
}

export async function checkInState(sessionId: string, rules: CheckInRules, now = new Date(), db: any = prisma): Promise<CheckInState> {
  return computeState(await lastCheckIn(db, sessionId), rules, now);
}

/** Credits today's check-in. 409 if already done today; 403 if switched off. */
export async function checkIn(sessionId: string, rules: CheckInRules, now = new Date()) {
  if (!rules.enabled) throw new HttpError(403, 'Daily check-in is not available right now.', { code: 'CHECKIN_OFF' });
  if (rules.dailyPoints + rules.streakBonus <= 0) throw new HttpError(403, 'Daily check-in is not available right now.', { code: 'CHECKIN_OFF' });
  const today = dayKeyFor(now);
  const entry = await prisma.$transaction(async (tx: any) => {
    await lockCreator(tx, sessionId);
    const last = await lastCheckIn(tx, sessionId);
    if (last?.dayKey === today) throw new HttpError(409, 'You already checked in today. Come back tomorrow.', { code: 'ALREADY_CHECKED_IN' });
    const streak = last && last.dayKey === previousDayKey(today) ? last.streak + 1 : 1;
    const points = pointsForStreakDay(streak, rules);
    try {
      return await tx.pointEntry.create({
        data: {
          sessionId, kind: 'earn', points, status: 'available', dayKey: today, streak,
          note: `Daily check-in, day ${streak}${points > rules.dailyPoints ? ' (streak bonus)' : ''}`,
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') throw new HttpError(409, 'You already checked in today. Come back tomorrow.', { code: 'ALREADY_CHECKED_IN' });
      throw err;
    }
  });
  return { entry, state: await checkInState(sessionId, rules, now) };
}
