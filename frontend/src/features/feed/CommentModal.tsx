import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Comment } from '../../lib/types';
import { api } from '../../lib/api';
import { markVideoCommented } from '../account/profileActivity';
import Avatar from '../../components/Avatar';
import { ensureProfileLoaded, getProfileState, subscribeProfile } from '../account/profileStore';
import { Send, CornerDownRight, ChevronDown, ChevronUp, Loader2, Heart, MessageCircle } from 'lucide-react';
import { Sheet, EmptyState } from '../../components/ui';

interface Props {
  videoId: string;
  onClose: () => void;
  onCommentPosted: (newCount: number) => void;
}

function CommentRow({
  c,
  isReply,
  onReply,
}: {
  c: Comment;
  isReply: boolean;
  onReply: (c: Comment) => void;
}) {
  const [liked, setLiked] = useState(c.liked);
  const [likes, setLikes] = useState(c.likes);

  async function toggleLike() {
    // Optimistic — matches the like/save pattern used throughout
    // VideoCard, reverted only if the request actually fails.
    const wasLiked = liked;
    setLiked(!wasLiked);
    setLikes((n) => n + (wasLiked ? -1 : 1));
    try {
      const res = await api.likeComment(c.videoId, c.id);
      setLiked(res.liked);
      setLikes(res.likes);
    } catch {
      setLiked(wasLiked);
      setLikes((n) => n + (wasLiked ? 1 : -1));
    }
  }

  return (
    <div className="flex items-start gap-3 py-2.5">
      <span
        aria-hidden="true"
        className={`shrink-0 flex items-center justify-center rounded-full bg-hover text-fg-muted font-extrabold uppercase ${isReply ? 'h-7 w-7 text-[11px]' : 'h-9 w-9 text-sm'}`}
      >
        {(c.author || '?').replace(/^@/, '').charAt(0)}
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-fg-muted text-xs font-bold">{c.author}</p>
        <p className="text-fg text-sm leading-snug break-words">{c.text}</p>
        {!isReply && (
          <button type="button" onClick={() => onReply(c)} className="mt-1 text-fg-faint hover:text-fg-muted text-xs font-bold">
            Reply
          </button>
        )}
      </div>
      <button
        type="button"
        onClick={toggleLike}
        aria-label={liked ? 'Unlike comment' : 'Like comment'}
        aria-pressed={liked}
        className="tap-target shrink-0 flex flex-col items-center justify-center text-fg-faint hover:text-fg-muted -mt-1"
      >
        <Heart size={15} className={liked ? 'text-like' : ''} fill={liked ? 'currentColor' : 'none'} />
        {likes > 0 && <span className="text-[10px] font-semibold mt-0.5">{likes}</span>}
      </button>
    </div>
  );
}

function ThreadedComment({ c, onReply }: { c: Comment; onReply: (c: Comment) => void }) {
  const [expanded, setExpanded] = useState(false);
  const [replies, setReplies] = useState<Comment[] | null>(null);
  const [loadingReplies, setLoadingReplies] = useState(false);

  function toggleReplies() {
    if (expanded) {
      setExpanded(false);
      return;
    }
    setExpanded(true);
    if (replies === null) {
      setLoadingReplies(true);
      api
        .getReplies(c.videoId, c.id)
        .then((res) => setReplies(res.replies))
        .catch(() => setReplies([]))
        .finally(() => setLoadingReplies(false));
    }
  }

  return (
    <div>
      <CommentRow c={c} isReply={false} onReply={onReply} />
      {!!c.replyCount && (
        <button type="button" onClick={toggleReplies} className="ml-12 mb-2 flex items-center gap-1 text-fg-faint hover:text-fg-muted text-xs font-bold">
          {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          {expanded ? 'Hide' : `View ${c.replyCount}`} {c.replyCount === 1 ? 'reply' : 'replies'}
        </button>
      )}
      {expanded && (
        <div className="ml-12 pl-3 border-l border-line">
          {loadingReplies && <p className="text-fg-faint text-xs py-1">Loading…</p>}
          {!loadingReplies && replies?.map((r) => <CommentRow key={r.id} c={r} isReply onReply={onReply} />)}
        </div>
      )}
    </div>
  );
}

export default function CommentModal({ videoId, onClose, onCommentPosted }: Props) {
  const [comments, setComments] = useState<Comment[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [posting, setPosting] = useState(false);
  const [replyingTo, setReplyingTo] = useState<Comment | null>(null);
  const profile = useSyncExternalStore(subscribeProfile, getProfileState);

  useEffect(() => {
    ensureProfileLoaded();
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .getComments(videoId)
      .then((res) => {
        if (!cancelled) setComments(res.comments);
      })
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  async function submit() {
    const trimmed = text.trim();
    if (!trimmed || posting) return;
    setPosting(true);
    try {
      const res = await api.postComment(videoId, trimmed, undefined, replyingTo?.id);
      if (replyingTo) {
        // A reply doesn't belong in the top-level list — it's picked
        // up next time that thread's replies are (re)loaded. Bumping
        // the video's total comment count is still correct either way.
        onCommentPosted(res.comments);
      } else {
        setComments((prev) => [res.comment, ...prev]);
        onCommentPosted(res.comments);
      }
      markVideoCommented(videoId);
      setText('');
      setReplyingTo(null);
    } catch (err) {
      console.error(err);
    } finally {
      setPosting(false);
    }
  }

  return (
    <Sheet
      title="Comments"
      closeLabel="Close comments"
      onClose={onClose}
      bodyClass="px-4 py-1 min-h-[220px]"
      footer={
        <>
          {replyingTo && (
            <div className="flex items-center justify-between px-4 py-2 bg-white/5 border-t border-line">
              <span className="text-fg-muted text-xs font-semibold flex items-center gap-1.5">
                <CornerDownRight size={13} /> Replying to {replyingTo.author}
              </span>
              <button type="button" onClick={() => setReplyingTo(null)} className="text-fg-muted text-xs font-bold">
                Cancel
              </button>
            </div>
          )}
          <div className="flex items-center gap-2.5 p-3 border-t border-line">
            <Avatar src={profile.avatar} size={32} alt="You" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submit()}
              placeholder={replyingTo ? `Reply to ${replyingTo.author}…` : 'Add a comment…'}
              aria-label="Write a comment"
              className="flex-1 min-w-0 bg-raised ring-1 ring-line focus:ring-brand-orange/70 text-fg text-sm rounded-full px-4 py-2.5 outline-none placeholder:text-fg-faint"
              maxLength={500}
            />
            <button
              type="button"
              onClick={submit}
              disabled={!text.trim() || posting}
              aria-label="Post comment"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-orange text-white disabled:bg-white/10 disabled:text-fg-faint"
            >
              {posting ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
            </button>
          </div>
        </>
      }
    >
      {loading && (
        <div className="space-y-4 py-4" aria-hidden="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex gap-3">
              <div className="skeleton h-9 w-9 rounded-full" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-3 w-24 rounded" />
                <div className="skeleton h-3 w-4/5 rounded" />
              </div>
            </div>
          ))}
        </div>
      )}
      {!loading && comments.length === 0 && <EmptyState icon={<MessageCircle size={24} />} title="No comments yet" hint="Start the conversation." />}
      {comments.map((c) => (
        <ThreadedComment key={c.id} c={c} onReply={setReplyingTo} />
      ))}
    </Sheet>
  );
}
