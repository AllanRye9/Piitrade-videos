import { Request } from 'express';
import { prisma } from '../../db';
import { resolveAvatarUrl } from '../profile';

// The 60-second cap (MAX_VIDEO_SECONDS, see lib/video/videoLimits.ts) is
// enforced server-side in addition to the instant client-side check,
// since the client can't be trusted — never rely on it alone.

export type VideoRecord = {
  id: string;
  title: string;
  description: string;
  filename: string;
  posterFilename: string | null;
  mimeType: string;
  size: number;
  duration: number | null;
  /** Stored frame size (after the upload transcode); null for videos uploaded before it was recorded. */
  width?: number | null;
  height?: number | null;
  likes: number;
  views: number;
  comments: number;
  shares: number;
  createdAt: Date;
  uploaderSessionId?: string | null;
  hashtags?: string[];
};

export type StateRecord = { videoId: string; liked: boolean; favorited: boolean; saved: boolean };

export type UploaderRecord = {
  sessionId: string;
  handle: string | null;
  displayName: string | null;
  avatar: string | null;
  /** The requesting session is this uploader (so the app hides "Follow"). */
  isOwn?: boolean;
  /** The requesting session already follows this uploader. */
  isFollowing?: boolean;
};

export function getSessionId(req: Request): string {
  const id = req.header('x-session-id');
  return id && id.trim() ? id.trim() : 'anonymous';
}

// A stored filename is either a local disk filename (served from
// /uploads/...) or, when Cloudflare R2 is configured, the full public
// R2 URL returned at upload time (older rows may still hold a legacy
// ImageKit URL until `npm run storage:migrate` has been run). Both are valid values of the same
// `filename`/`posterFilename` DB columns — this just decides how to
// turn whichever one is stored into a URL the frontend can use as-is.
export function resolveAssetUrl(value: string, localDir: 'videos' | 'posters'): string {
  if (/^https?:\/\//i.test(value)) return value;
  return `/uploads/${localDir}/${value}`;
}

export function serialize(video: VideoRecord, state?: StateRecord, uploader?: UploaderRecord | null) {
  return {
    id: video.id,
    title: video.title,
    description: video.description,
    url: resolveAssetUrl(video.filename, 'videos'),
    poster: video.posterFilename ? resolveAssetUrl(video.posterFilename, 'posters') : null,
    duration: video.duration,
    width: video.width ?? null,
    height: video.height ?? null,
    likes: video.likes,
    views: video.views,
    comments: video.comments,
    shares: video.shares,
    hashtags: video.hashtags || [],
    createdAt: video.createdAt,
    liked: state?.liked ?? false,
    favorited: state?.favorited ?? false,
    saved: state?.saved ?? false,
    // Only ever the uploader's *public* handle/displayName/avatar —
    // never uploaderSessionId itself, which stays server-side so a
    // viewer can't be tracked across videos by session id.
    uploader: uploader?.handle
      ? { handle: uploader.handle, displayName: uploader.displayName, avatar: uploader.avatar, isOwn: !!uploader.isOwn, isFollowing: !!uploader.isFollowing }
      : null,
  };
}

/**
 * Batch-fetches public uploader info (handle/displayName/avatar) for a
 * list of videos in a single query, same N+1-avoidance rationale as
 * fetchStatesFor() below. Videos uploaded before uploaderSessionId
 * existed, or whose uploader never claimed a public handle, simply
 * have no entry in the returned map.
 */
export async function fetchUploadersFor(videos: VideoRecord[], viewerSessionId?: string): Promise<Map<string, UploaderRecord>> {
  const sessionIds = [...new Set(videos.map((v) => v.uploaderSessionId).filter((id): id is string => !!id))];
  if (sessionIds.length === 0) return new Map();
  const [profiles, followRows] = await Promise.all([
    prisma.sessionProfile.findMany({ where: { sessionId: { in: sessionIds }, handle: { not: null } } }),
    viewerSessionId && viewerSessionId !== 'anonymous'
      ? prisma.follow.findMany({ where: { followerSessionId: viewerSessionId, followingSessionId: { in: sessionIds } }, select: { followingSessionId: true } })
      : Promise.resolve([] as { followingSessionId: string }[]),
  ]);
  const following = new Set<string>(followRows.map((f: { followingSessionId: string }) => f.followingSessionId));
  return new Map(
    profiles.map((p: { sessionId: string; handle: string | null; displayName: string | null; avatar: string | null }) => [
      p.sessionId,
      {
        sessionId: p.sessionId,
        handle: p.handle,
        displayName: p.displayName,
        avatar: p.avatar ? resolveAvatarUrl(p.avatar) : null,
        isOwn: !!viewerSessionId && p.sessionId === viewerSessionId,
        isFollowing: following.has(p.sessionId),
      },
    ])
  );
}

/**
 * Batch-fetches per-session interaction state for a list of videos in a
 * single query and returns a videoId -> state map. Doing this instead of
 * one findUnique() per video (as an earlier version of this route did)
 * avoids an N+1 query pattern that would otherwise issue one extra
 * round-trip to Postgres per video in the feed.
 */
export async function fetchStatesFor(videoIds: string[], sessionId: string): Promise<Map<string, StateRecord>> {
  if (videoIds.length === 0) return new Map();
  const states = await prisma.userVideoState.findMany({
    where: { sessionId, videoId: { in: videoIds } },
  });
  return new Map(states.map((s: StateRecord) => [s.videoId, s]));
}
