import { Router, Request, Response } from 'express';
import { prisma } from '../../db';
import { HttpError } from '../../lib/core/httpError';
import { writeLimiter } from '../../middleware/rateLimit';
import { requireAccount } from '../../middleware/requireAccount';
import { getSessionId } from './shared';

const router = Router();

// GET /api/videos/:id/comments — top-level comments only (replies are
// fetched on demand via GET /:id/comments/:commentId/replies, the same
// "collapsed by default" behavior TikTok/Instagram use), each with a
// replyCount so the frontend knows whether to show a "View N replies"
// affordance at all.
// Batch-fetches which of `commentIds` this session has liked, in one
// query — same N+1-avoidance rationale as fetchStatesFor/fetchUploadersFor
// elsewhere in this file.
/**
 * Public shape of a comment. NEVER spread the database row: it carries the
 * commenter's sessionId, which on this backend is the login credential
 * (X-Session-Id), so exposing it would let anyone act as that user.
 */
function serializeComment(c: any, viewerSessionId: string, extra: { replyCount?: number; liked?: boolean } = {}) {
  return {
    id: c.id,
    videoId: c.videoId,
    author: c.author,
    text: c.text,
    parentId: c.parentId ?? null,
    likes: c.likes,
    createdAt: c.createdAt,
    mine: !!c.sessionId && c.sessionId === viewerSessionId,
    ...extra,
  };
}

async function fetchCommentLikesFor(commentIds: string[], sessionId: string): Promise<Set<string>> {
  if (commentIds.length === 0) return new Set();
  const likes = await prisma.commentLike.findMany({ where: { commentId: { in: commentIds }, sessionId } });
  return new Set(likes.map((l: { commentId: string }) => l.commentId));
}

// GET /api/videos/:id/comments — top-level comments only (replies are
// fetched on demand via GET /:id/comments/:commentId/replies, the same
// "collapsed by default" behavior TikTok/Instagram use), each with a
// replyCount so the frontend knows whether to show a "View N replies"
// affordance at all.
router.get('/:id/comments', async (req: Request, res: Response) => {
  const videoId = req.params.id;
  const sessionId = getSessionId(req);
  const [comments, replyCounts] = await Promise.all([
    prisma.comment.findMany({ where: { videoId, parentId: null }, orderBy: { createdAt: 'desc' } }),
    prisma.comment.groupBy({ by: ['parentId'], where: { videoId, parentId: { not: null } }, _count: { _all: true } }),
  ]);
  const countByParent = new Map<string, number>(
    replyCounts.map((r: { parentId: string | null; _count: { _all: number } }) => [r.parentId as string, r._count._all])
  );
  const likedSet = await fetchCommentLikesFor(comments.map((c: { id: string }) => c.id), sessionId);
  res.json({
    comments: comments.map((c: any) => serializeComment(c, sessionId, { replyCount: countByParent.get(c.id) || 0, liked: likedSet.has(c.id) })),
  });
});

// GET /api/videos/:id/comments/:commentId/replies — replies for one
// top-level comment. No pagination: a single comment thread realistically
// never gets large enough to need it, capped at 100 as a safety valve.
router.get('/:id/comments/:commentId/replies', async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const replies = await prisma.comment.findMany({
    where: { videoId: req.params.id, parentId: req.params.commentId },
    orderBy: { createdAt: 'asc' }, // replies read naturally oldest-first, unlike top-level comments
    take: 100,
  });
  const likedSet = await fetchCommentLikesFor(replies.map((r: { id: string }) => r.id), sessionId);
  res.json({ replies: replies.map((r: any) => serializeComment(r, sessionId, { liked: likedSet.has(r.id) })) });
});

// POST /api/videos/:id/comments/:commentId/like — toggle, same
// on-repeat-call-undoes-it shape as /videos/:id/like etc.
router.post('/:id/comments/:commentId/like', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const commentId = req.params.commentId;
  const key = { commentId_sessionId: { commentId, sessionId } };
  const existing = await prisma.commentLike.findUnique({ where: key });

  if (existing) {
    await prisma.$transaction([
      prisma.commentLike.delete({ where: key }),
      prisma.comment.update({ where: { id: commentId }, data: { likes: { decrement: 1 } } }),
    ]);
  } else {
    await prisma.$transaction([
      prisma.commentLike.create({ data: { commentId, sessionId } }),
      prisma.comment.update({ where: { id: commentId }, data: { likes: { increment: 1 } } }),
    ]);
  }

  const comment = await prisma.comment.findUnique({ where: { id: commentId } });
  if (!comment) throw new HttpError(404, 'Comment not found');
  res.json({ liked: !existing, likes: comment.likes });
});

// POST /api/videos/:id/comments  { text, author?, parentId? }
router.post('/:id/comments', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const text = String(req.body.text || '').trim().slice(0, 500);
  if (!text) throw new HttpError(400, 'Comment text is required');

  const videoId = req.params.id;
  const commenterSessionId = getSessionId(req);
  // The display name comes from the commenter's own profile, never from the request
  // body — otherwise anyone could post as "@someone-else" or as the app itself.
  const commenterProfile = await prisma.sessionProfile.findUnique({ where: { sessionId: commenterSessionId }, select: { displayName: true, handle: true } });
  const author = (commenterProfile?.displayName || (commenterProfile?.handle ? `@${commenterProfile.handle}` : '') || 'User').slice(0, 60);
  const requestedParentId = typeof req.body.parentId === 'string' && req.body.parentId ? req.body.parentId : null;

  const video = await prisma.video.findUnique({ where: { id: videoId } });
  if (!video) throw new HttpError(404, 'Video not found');

  // Flatten replies-to-replies to one level: if the requested parent is
  // itself a reply, attach to ITS parent instead of nesting further —
  // matches the TikTok/Instagram convention rather than allowing
  // arbitrarily deep threads.
  let parentId: string | null = null;
  let notifyRecipientSessionId: string | null = null;
  if (requestedParentId) {
    const parent = await prisma.comment.findUnique({ where: { id: requestedParentId } });
    if (!parent || parent.videoId !== videoId) throw new HttpError(404, 'Comment not found');
    parentId = parent.parentId || parent.id;
    notifyRecipientSessionId = parent.sessionId;
  }

  const [comment, updatedVideo] = await prisma.$transaction([
    prisma.comment.create({ data: { videoId, author, text, sessionId: commenterSessionId, parentId } }),
    prisma.video.update({ where: { id: videoId }, data: { comments: { increment: 1 } } }),
  ]);

  // Replying notifies whoever you replied to; a top-level comment
  // notifies the video's uploader instead. Either way: never notify
  // yourself, and only when the recipient is actually known (older
  // comments/videos may predate sessionId/uploaderSessionId tracking).
  const recipient = requestedParentId ? notifyRecipientSessionId : video.uploaderSessionId;
  if (recipient && recipient !== commenterSessionId) {
    await prisma.notification.create({
      data: {
        recipientSessionId: recipient,
        type: 'comment',
        actorSessionId: commenterSessionId,
        videoId,
        commentText: text.slice(0, 140),
      },
    });
  }

  res.status(201).json({ comment: serializeComment(comment, commenterSessionId, { replyCount: 0, liked: false }), comments: updatedVideo.comments });
});

// DELETE /api/videos/:id/comments/:commentId — the comment's author, or the owner
// of the video, may remove it (replies go with it).
router.delete('/:id/comments/:commentId', requireAccount, writeLimiter, async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const comment = await prisma.comment.findUnique({ where: { id: req.params.commentId }, include: { video: { select: { uploaderSessionId: true } } } });
  if (!comment || comment.videoId !== req.params.id) throw new HttpError(404, 'Comment not found');
  const isAuthor = !!comment.sessionId && comment.sessionId === sessionId;
  const isVideoOwner = !!comment.video?.uploaderSessionId && comment.video.uploaderSessionId === sessionId;
  if (!isAuthor && !isVideoOwner) throw new HttpError(403, 'You can only delete your own comments');
  await prisma.comment.delete({ where: { id: comment.id } });
  const count = await prisma.comment.count({ where: { videoId: comment.videoId } });
  await prisma.video.update({ where: { id: comment.videoId }, data: { comments: count } });
  res.json({ comments: count });
});


export default router;
