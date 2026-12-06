import type { AccountSummary, AppNotification, Comment } from '../../types';
import { bool, collect, isObj, normalizeCursor, num, oneOf, shape, str, strOrNull, timestamp } from './primitives';

const NOTIFICATION_TYPES = ['follow', 'comment', 'promotion', 'points'] as const;

/** `actor` is always an object (system messages from Piitrade have no person); unknown types are dropped. */
function normalizeNotification(item: unknown): AppNotification | null {
  if (!isObj(item)) return null;
  const id = str(item.id).trim();
  const type = oneOf(NOTIFICATION_TYPES, item.type);
  if (!id || !type) return null;
  const actor = isObj(item.actor) ? item.actor : {};
  const video = isObj(item.video) && str(item.video.id).trim() ? item.video : null;
  return {
    id,
    type,
    read: bool(item.read),
    createdAt: timestamp(item.createdAt),
    commentText: strOrNull(item.commentText),
    actor: { handle: strOrNull(actor.handle), displayName: strOrNull(actor.displayName), avatar: strOrNull(actor.avatar) },
    video: video ? { id: str(video.id), title: str(video.title), poster: strOrNull(video.poster) } : null,
  };
}

export const normalizeNotifications = shape({
  notifications: (raw) => collect(raw, normalizeNotification, (n) => n.id),
  nextCursor: normalizeCursor,
  unreadCount: (raw) => Math.max(0, Math.round(num(raw))),
});

function normalizeComment(c: unknown): Comment | null {
  if (!isObj(c)) return null;
  const id = str(c.id).trim();
  if (!id) return null;
  return {
    ...(c as object),
    id,
    videoId: str(c.videoId),
    author: str(c.author, 'Guest'),
    text: str(c.text),
    createdAt: timestamp(c.createdAt),
    likes: num(c.likes),
    liked: bool(c.liked),
  } as Comment;
}

export const normalizeComments = (raw: unknown): Comment[] => collect(raw, normalizeComment, (c) => c.id);

function normalizeAccount(a: unknown): AccountSummary | null {
  if (!isObj(a)) return null;
  const handle = str(a.handle).trim();
  if (!handle) return null;
  return {
    ...(a as object),
    handle,
    displayName: strOrNull(a.displayName),
    avatar: strOrNull(a.avatar),
    bio: strOrNull(a.bio),
    videoCount: num(a.videoCount),
    totalLikes: num(a.totalLikes),
    followersCount: num(a.followersCount),
  } as AccountSummary;
}

export const normalizeAccounts = (raw: unknown): AccountSummary[] => collect(raw, normalizeAccount, (a) => a.handle);
