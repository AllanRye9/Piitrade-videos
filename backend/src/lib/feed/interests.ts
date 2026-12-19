import type { PrismaClient } from '@prisma/client';
import { applySignal, decayedWeight, EMPTY_PROFILE, watchSignal } from './personalization';
import type { Profile, Signal } from './personalization';

/**
 * The database side of "For You": reading a session's taste profile and teaching it from what the viewer does.
 * Everything here is best-effort. A failure to learn must never fail the like, save or watch it came from, so the
 * writers swallow their errors, and a failure to read just means the feed falls back to the shared trending order.
 */

type Db = Pick<PrismaClient, 'sessionInterest' | 'follow' | 'userVideoState'>;
type WatchDb = Db;

/** How many interest rows a session may keep; the weakest are dropped beyond it. */
export const MAX_INTERESTS_PER_SESSION = 80;
/** The most hashtags one video teaches from. */
export const MAX_TAGS_LEARNED = 8;
/** How many recently watched videos count as "seen". */
export const MAX_SEEN = 1000;

interface InterestRow {
  kind: string;
  key: string;
  weight: number;
  updatedAt: Date;
}

export interface LearnableVideo {
  hashtags?: readonly string[] | null;
  uploaderSessionId?: string | null;
}

const isViewer = (sessionId: string): boolean => !!sessionId && sessionId !== 'anonymous';

/** Applies `signal` to every tag of the video and to its uploader. Never throws. */
export async function learn(db: Db, sessionId: string, video: LearnableVideo, signal: Signal, now: Date = new Date()): Promise<void> {
  if (!isViewer(sessionId)) return;
  try {
    const targets: { kind: 'tag' | 'creator'; key: string }[] = [];
    for (const tag of [...new Set(video.hashtags ?? [])].slice(0, MAX_TAGS_LEARNED)) if (tag) targets.push({ kind: 'tag', key: tag });
    // Your own uploads say nothing about what you want to watch.
    if (video.uploaderSessionId && video.uploaderSessionId !== sessionId) targets.push({ kind: 'creator', key: video.uploaderSessionId });
    if (targets.length === 0) return;

    const rows: InterestRow[] = await db.sessionInterest.findMany({ where: { sessionId, OR: targets.map((t) => ({ kind: t.kind, key: t.key })) } });
    const existing = new Map(rows.map((r) => [`${r.kind}:${r.key}`, r]));
    await Promise.all(
      targets.map((t) => {
        const row = existing.get(`${t.kind}:${t.key}`);
        const weight = applySignal(row ? decayedWeight(row.weight, row.updatedAt, now) : 0, signal);
        return db.sessionInterest.upsert({
          where: { sessionId_kind_key: { sessionId, kind: t.kind, key: t.key } },
          create: { sessionId, kind: t.kind, key: t.key, weight },
          update: { weight },
        });
      })
    );
    await prune(db, sessionId);
  } catch {
    /* learning is best-effort */
  }
}

/** Keeps the strongest MAX_INTERESTS_PER_SESSION rows (by distance from zero). */
async function prune(db: Db, sessionId: string): Promise<void> {
  const rows: { id: string; weight: number }[] = await db.sessionInterest.findMany({ where: { sessionId }, select: { id: true, weight: true } });
  if (rows.length <= MAX_INTERESTS_PER_SESSION) return;
  const weakest = rows
    .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight))
    .slice(MAX_INTERESTS_PER_SESSION)
    .map((r) => r.id);
  await db.sessionInterest.deleteMany({ where: { id: { in: weakest } } });
}

/** Reads the viewer's taste, follows and watch history. An unreadable database gives an empty profile. */
export async function loadProfile(db: Db, sessionId: string, now: Date = new Date()): Promise<Profile> {
  if (!isViewer(sessionId)) return EMPTY_PROFILE;
  try {
    const [interests, follows, watched, dismissed]: [InterestRow[], { followingSessionId: string }[], { videoId: string }[], { videoId: string }[]] = await Promise.all([
      db.sessionInterest.findMany({ where: { sessionId } }),
      db.follow.findMany({ where: { followerSessionId: sessionId }, select: { followingSessionId: true }, take: 2000 }),
      db.userVideoState.findMany({ where: { sessionId, viewedAt: { not: null } }, orderBy: { viewedAt: 'desc' }, select: { videoId: true }, take: MAX_SEEN }),
      db.userVideoState.findMany({ where: { sessionId, dismissed: true }, select: { videoId: true }, take: MAX_SEEN }),
    ]);
    const tags = new Map<string, number>();
    const creators = new Map<string, number>();
    for (const r of interests) (r.kind === 'tag' ? tags : creators).set(r.key, decayedWeight(r.weight, r.updatedAt, now));
    return {
      tags,
      creators,
      following: new Set(follows.map((f) => f.followingSessionId)),
      seen: new Set(watched.map((w) => w.videoId)),
      dismissed: new Set(dismissed.map((d) => d.videoId)),
    };
  } catch {
    return EMPTY_PROFILE;
  }
}

/** Forgets everything learned about the session ("Reset recommendations"). Watch history is not touched. */
export async function resetInterests(db: Db, sessionId: string): Promise<number> {
  if (!isViewer(sessionId)) return 0;
  const { count } = await db.sessionInterest.deleteMany({ where: { sessionId } });
  return count;
}

export interface WatchedVideo extends LearnableVideo {
  id: string;
  duration?: number | null;
}

/**
 * Stores how long a session watched a video (keeping its longest watch) and teaches the For You feed from it: a
 * finished video counts for more than a half-watched one, a quick swipe-away counts against. Fed by the same 'watch'
 * events the app already sends to POST /api/events, so there is no extra request. Never throws.
 */
export async function recordWatch(db: WatchDb, sessionId: string, video: WatchedVideo, reportedMs: number, now: Date = new Date()): Promise<void> {
  if (!isViewer(sessionId) || typeof reportedMs !== 'number' || !Number.isFinite(reportedMs) || reportedMs < 0) return;
  try {
    // A watch cannot be much longer than the video; cap it so a bad client cannot inflate its own signal.
    const cap = video.duration && video.duration > 0 ? Math.ceil(video.duration * 1000 * 1.05) : 10 * 60_000;
    const watchMs = Math.min(Math.floor(reportedMs), cap);
    const state: { id: string; watchMs: number; completed: boolean } | null = await db.userVideoState.findUnique({
      where: { sessionId_videoId: { sessionId, videoId: video.id } },
    });
    const previousMs = state?.watchMs ?? 0;
    const wasCompleted = !!state?.completed;
    const signal = watchSignal(watchMs, video.duration, previousMs, wasCompleted);
    const data = { watchMs: Math.max(previousMs, watchMs), completed: wasCompleted || signal === 'completed' };
    try {
      if (state) await db.userVideoState.update({ where: { id: state.id }, data });
      else await db.userVideoState.create({ data: { sessionId, videoId: video.id, ...data } });
    } catch (err: any) {
      if (err?.code === 'P2002') return; // a concurrent report created the row first; this one is dropped
      throw err;
    }
    if (signal) await learn(db, sessionId, video, signal, now);
  } catch {
    /* best-effort */
  }
}


/**
 * "Not interested": remembers the dismissal (so the video never comes back in Trending or For You) and teaches the
 * feed to show less like it. Returns false when there is nothing to record (anonymous session). Throws on a database
 * failure, because unlike learning this is an explicit request the viewer expects to have worked.
 */
export async function dismissVideo(db: Db, sessionId: string, video: LearnableVideo & { id: string }): Promise<boolean> {
  if (!isViewer(sessionId)) return false;
  await db.userVideoState.upsert({
    where: { sessionId_videoId: { sessionId, videoId: video.id } },
    create: { sessionId, videoId: video.id, dismissed: true },
    update: { dismissed: true },
  });
  await learn(db, sessionId, video, 'notInterested');
  return true;
}
