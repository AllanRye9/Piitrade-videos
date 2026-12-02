import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Heart, X } from 'lucide-react';
import { api, isSignedIn, requestSignIn } from '../../../lib/api';
import { normalizeComments } from '../../../lib/safeData';
import type { Comment } from '../../../lib/types';
import { ago, compact } from './format';
import { useScopedLoad } from './hooks/useScopedLoad';
import RetryMessage from './RetryMessage';
import { errMsg, isSignInRequired } from './utils';

function CommentRow({ c, onLike, onReply, children }: { c: Comment; onLike: () => void; onReply?: () => void; children?: ReactNode }) {
  const initial = (c.author.trim()[0] ?? '?').toUpperCase();
  return (
    <li className="py-3">
      <div className="flex gap-3">
        <div className="w-9 h-9 shrink-0 rounded-full bg-neutral-700 flex items-center justify-center text-sm font-bold" aria-hidden="true">
          {initial}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-white/80 truncate">{c.author}</p>
          <p className="text-[15px] text-white break-words whitespace-pre-wrap">{c.text}</p>
          <div className="mt-1 flex items-center gap-4 text-xs text-white/50">
            <span>{ago(c.createdAt)}</span>
            {onReply && (
              <button type="button" onClick={onReply} className="font-semibold hover:text-white">
                Reply
              </button>
            )}
          </div>
        </div>
        <button type="button" onClick={onLike} aria-label={c.liked ? 'Unlike comment' : 'Like comment'} aria-pressed={c.liked} className="shrink-0 flex flex-col items-center gap-0.5 text-xs text-white/50 hover:text-white">
          <Heart size={16} className={c.liked ? 'text-[#fe2c55]' : undefined} fill={c.liked ? 'currentColor' : 'none'} />
          {c.likes > 0 && <span>{compact(c.likes)}</span>}
        </button>
      </div>
      {children}
    </li>
  );
}

interface Props {
  videoId: string;
  /** The video's current comment count, used when the server does not return a new one after posting. */
  commentCount: number;
  active: boolean;
  onCountChange: (videoId: string, count: number) => void;
}

function CommentsPanel({ videoId, commentCount, active, onCountChange }: Props) {
  const [text, setText] = useState('');
  const [posting, setPosting] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [replies, setReplies] = useState<Record<string, Comment[]>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const countRef = useRef(commentCount);
  countRef.current = commentCount;

  useEffect(() => {
    setReplyTo(null);
    setPostError(null);
    setText('');
  }, [videoId]);

  const load = useCallback(() => api.getComments(videoId).then((r) => r.comments), [videoId]);
  const { value: items, error: loadError, retry, update } = useScopedLoad(videoId, active, load, 'Could not load comments.');

  /** Applies `fn` to comment `id` wherever it is shown (top level or inside replies). */
  const patchComment = (id: string, fn: (c: Comment) => Comment) => {
    update((list) => list.map((c) => (c.id === id ? fn(c) : c)));
    setReplies((m) => {
      const next: Record<string, Comment[]> = {};
      for (const [k, list] of Object.entries(m)) next[k] = list.map((c) => (c.id === id ? fn(c) : c));
      return next;
    });
  };

  const like = async (c: Comment) => {
    if (!isSignedIn()) return requestSignIn();
    try {
      const r = await api.likeComment(videoId, c.id);
      if (r && typeof r.liked === 'boolean') patchComment(c.id, (x) => ({ ...x, liked: r.liked, likes: Number.isFinite(r.likes) ? r.likes : x.likes }));
    } catch (e) {
      if (!isSignInRequired(e)) setPostError(errMsg(e, 'Could not update that like.'));
    }
  };

  const toggleReplies = async (c: Comment) => {
    const isOpen = !!open[c.id];
    setOpen((o) => ({ ...o, [c.id]: !isOpen }));
    if (isOpen || replies[c.id]) return;
    try {
      const r = await api.getReplies(videoId, c.id);
      setReplies((m) => ({ ...m, [c.id]: r.replies }));
    } catch (e) {
      setOpen((o) => ({ ...o, [c.id]: false }));
      setPostError(errMsg(e, 'Could not load replies.'));
    }
  };

  const post = async () => {
    const body = text.trim();
    if (!body || posting) return;
    if (!isSignedIn()) return requestSignIn();
    const parent = replyTo;
    setPosting(true);
    setPostError(null);
    try {
      const r = await api.postComment(videoId, body, undefined, parent?.id);
      const created = normalizeComments([r?.comment])[0];
      if (parent) {
        if (created) {
          setReplies((m) => ({ ...m, [parent.id]: [...(m[parent.id] ?? []), created] }));
          setOpen((o) => ({ ...o, [parent.id]: true }));
          patchComment(parent.id, (x) => ({ ...x, replyCount: (x.replyCount ?? 0) + 1 }));
        }
      } else if (created) {
        update((list) => [created, ...list.filter((c) => c.id !== created.id)]);
      }
      onCountChange(videoId, r && typeof r.comments === 'number' && Number.isFinite(r.comments) ? r.comments : countRef.current + 1);
      setText('');
      setReplyTo(null);
    } catch (e) {
      if (!isSignInRequired(e)) setPostError(errMsg(e, 'Could not post your comment.'));
    } finally {
      setPosting(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex-1 overflow-y-auto px-6">
        {loadError && !items ? (
          <RetryMessage message={loadError} onRetry={retry} />
        ) : !items ? (
          <p className="py-16 text-center text-sm text-white/50" aria-busy="true">
            Loading comments…
          </p>
        ) : items.length === 0 ? (
          <p className="py-16 text-center text-sm text-white/50">No comments yet. Be the first to comment.</p>
        ) : (
          <ul>
            {items.map((c) => (
              <CommentRow key={c.id} c={c} onLike={() => like(c)} onReply={() => setReplyTo(c)}>
                {(c.replyCount ?? 0) > 0 && (
                  <div className="ml-12 mt-1">
                    <button type="button" onClick={() => toggleReplies(c)} className="text-xs font-semibold text-white/50 hover:text-white">
                      {open[c.id] ? 'Hide replies' : `View ${c.replyCount} ${c.replyCount === 1 ? 'reply' : 'replies'}`}
                    </button>
                    {open[c.id] && (
                      <ul>
                        {(replies[c.id] ?? []).map((r) => (
                          <CommentRow key={r.id} c={r} onLike={() => like(r)} />
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </CommentRow>
            ))}
          </ul>
        )}
      </div>

      <div className="border-t border-white/10 px-6 py-3">
        {replyTo && (
          <p className="mb-2 flex items-center justify-between text-xs text-white/60">
            <span className="truncate">Replying to {replyTo.author}</span>
            <button type="button" onClick={() => setReplyTo(null)} aria-label="Cancel reply" className="p-1 hover:text-white">
              <X size={14} />
            </button>
          </p>
        )}
        {postError && <p role="alert" className="mb-2 text-xs text-red-400">{postError}</p>}
        <div className="flex items-center gap-2">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void post();
              }
            }}
            maxLength={500}
            placeholder={isSignedIn() ? 'Add a comment…' : 'Log in to comment'}
            aria-label="Add a comment"
            className="flex-1 min-w-0 rounded-lg bg-white/10 px-4 py-2.5 text-sm text-white placeholder:text-white/40 outline-none focus:bg-white/15"
          />
          <button type="button" onClick={() => void post()} disabled={!text.trim() || posting} className="px-3 py-2 text-sm font-bold text-[#fe2c55] disabled:text-white/30">
            {posting ? 'Posting…' : 'Post'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default memo(CommentsPanel);
