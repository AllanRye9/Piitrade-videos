import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isSignedIn, requestSignIn } from '../../../../lib/api';
import type { Video, VideoProduct } from '../../../../lib/types';
import { shareUrl, videoTitle } from '../format';
import { copyLink, errMsg, isSignInRequired } from '../utils';

interface Options {
  video: Video | undefined;
  patch: (id: string, p: Partial<Video>) => void;
  notify: (message: string) => void;
  onOpenAccount?: (handle: string) => void;
}

/** Like, save, share, follow, open the creator, open a tagged product — for the video on screen. */
export function useVideoActions({ video, patch, notify, onOpenAccount }: Options) {
  const [following, setFollowing] = useState<Record<string, boolean>>({});
  const followingRef = useRef(following);
  followingRef.current = following;
  const busy = useRef(new Set<string>());

  const handle = video?.uploader?.handle;
  const isOwn = !!video?.uploader?.isOwn;

  // Whether the creator is already followed is looked up once per creator, so "+" never un-follows by accident.
  useEffect(() => {
    if (!handle || isOwn || handle in followingRef.current) return;
    let cancelled = false;
    api
      .getAccount(handle)
      .then((r) => {
        if (!cancelled) setFollowing((f) => ({ ...f, [handle]: !!r.account.isFollowing }));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [handle, isOwn]);

  /** Runs `fn` once at a time per key (a double tap must not toggle twice). */
  const once = useCallback(async (key: string, fn: () => Promise<void>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      await fn();
    } finally {
      busy.current.delete(key);
    }
  }, []);

  /** Guests are asked to sign in (one shared dialog); returns whether the action may go ahead. */
  const allowed = (): boolean => {
    if (isSignedIn()) return true;
    requestSignIn();
    return false;
  };

  const toggleLike = () => {
    if (!video || !allowed()) return;
    const v = video;
    void once(`like:${v.id}`, async () => {
      patch(v.id, { liked: !v.liked, likes: Math.max(0, v.likes + (v.liked ? -1 : 1)) });
      try {
        const r = await api.like(v.id);
        if (r && typeof r.liked === 'boolean') patch(v.id, { liked: r.liked, ...(Number.isFinite(r.likes) ? { likes: r.likes } : {}) });
      } catch (e) {
        patch(v.id, { liked: v.liked, likes: v.likes });
        if (!isSignInRequired(e)) notify(errMsg(e, 'Could not update your like.'));
      }
    });
  };

  const toggleFavorite = () => {
    if (!video || !allowed()) return;
    const v = video;
    void once(`fav:${v.id}`, async () => {
      patch(v.id, { favorited: !v.favorited });
      try {
        const r = await api.favorite(v.id);
        if (r && typeof r.favorited === 'boolean') patch(v.id, { favorited: r.favorited });
        notify(r && r.favorited === false ? 'Removed from favorites' : 'Saved to favorites');
      } catch (e) {
        patch(v.id, { favorited: v.favorited });
        if (!isSignInRequired(e)) notify(errMsg(e, 'Could not save this video.'));
      }
    });
  };

  const share = () => {
    if (!video) return;
    const v = video;
    void once(`share:${v.id}`, async () => {
      const url = shareUrl(v);
      let done = false;
      try {
        if (typeof navigator.share === 'function') {
          await navigator.share({ title: videoTitle(v), url });
          done = true;
        } else {
          done = await copyLink(url);
          notify(done ? 'Link copied' : 'Could not copy the link');
        }
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // the person closed the share sheet
        done = await copyLink(url);
        notify(done ? 'Link copied' : 'Could not share this video.');
      }
      if (done) {
        try {
          const r = await api.shareVideo(v.id);
          if (r && Number.isFinite(r.shares)) patch(v.id, { shares: r.shares });
        } catch {
          /* counting a share is best-effort */
        }
      }
    });
  };

  const follow = () => {
    if (!handle || !allowed()) return;
    void once(`follow:${handle}`, async () => {
      try {
        const r = await api.followAccount(handle);
        if (r && typeof r.following === 'boolean') setFollowing((f) => ({ ...f, [handle]: r.following }));
      } catch (e) {
        if (!isSignInRequired(e)) notify(errMsg(e, 'Could not follow this account.'));
      }
    });
  };

  const openAccount = () => {
    if (!handle) return;
    if (onOpenAccount) onOpenAccount(handle);
    else window.location.assign(`/u/${encodeURIComponent(handle)}`);
  };

  const openProduct = (p: VideoProduct) => {
    if (!video) return;
    void once(`product:${p.id}`, async () => {
      // Opened synchronously so the browser's popup blocker allows it; pointed at the tracked link afterwards.
      const win = window.open('about:blank', '_blank');
      try {
        const r = await api.clickThrough(video.id, { productId: p.id });
        const url = r && typeof r.url === 'string' ? r.url : '';
        if (!/^https?:\/\//i.test(url)) throw new Error('This product link is not available.');
        if (win) {
          win.opener = null;
          win.location.href = url;
        } else {
          window.location.assign(url);
        }
      } catch (e) {
        win?.close();
        notify(errMsg(e, 'Could not open this product.'));
      }
    });
  };

  const showFollow = !!video?.uploader && !isOwn && following[video.uploader.handle] === false;

  return { showFollow, toggleLike, toggleFavorite, share, follow, openAccount, openProduct };
}
