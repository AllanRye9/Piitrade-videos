import { memo, useEffect, useRef, useState } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api';
import { Icon } from './ui';
import type { IconName } from './ui';
import { mediaUrl } from '../config';
import { errorMessage } from '../lib/errors';
import { formatNumber } from '../lib/format';
import { openWebLink } from '../lib/links';
import { activeProductKey, productsForKey } from '../lib/videoProducts';
import { isWebUrl, videoShareUrl } from '../lib/videoLinks';
import { useApp } from '../state/AppContext';
import { colors, radius, space } from '../theme';
import type { Video } from '../types';
import VideoPlayerView from './VideoPlayerView';
import type { PlayerHandle } from './VideoPlayerView';

interface Props {
  video: Video;
  height: number;
  /** The video on screen. */
  active: boolean;
  /** The video that comes next: its player is prepared (paused) so the swipe starts instantly. */
  preload: boolean;
  /** Something covers the feed (a page, the app in the background): hold every video. */
  paused: boolean;
  muted: boolean;
  onPatch: (id: string, changes: Partial<Video>) => void;
  onRemove?: (id: string) => void;
  onPlayingChange: (id: string, playing: boolean) => void;
  onOpenAccount: (handle: string) => void;
  onOpenTag: (tag: string) => void;
  onToggleMute: () => void;
}

/** A view counts after the video has really played for this long, once per video per app session. */
const VIEW_AFTER_MS = 1500;
const countedViews = new Set<string>();

const compact = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}K` : formatNumber(n));

function RailButton({ icon, label, caption, color, onPress }: { icon: IconName; label: string; caption?: string; color?: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={styles.railItem}>
      <View style={styles.railCircle}>
        <Icon name={icon} size={26} color={color ?? colors.text} />
      </View>
      {caption !== undefined && <Text style={styles.railCaption}>{caption}</Text>}
    </Pressable>
  );
}

/**
 * One full-screen video: poster, player (only while on screen or next), creator, caption, hashtags, product tags and
 * the action rail. Everything that can fail (like, share, product link) ends in a short message, never in an exception.
 */
function FeedItem({ video, height, active, preload, paused, muted, onPatch, onRemove, onPlayingChange, onOpenAccount, onOpenTag, onToggleMute }: Props) {
  const app = useApp();
  const insets = useSafeAreaInsets();
  const player = useRef<PlayerHandle>(null);
  const busy = useRef(new Set<string>());
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const [userPaused, setUserPaused] = useState(false);
  const [productKey, setProductKey] = useState(() => activeProductKey(video.products ?? [], 0));
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const mountPlayer = (active || preload) && !failed && !!video.url;
  const holdVideo = !active || paused || userPaused;

  const flash = (message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 2400);
  };
  useEffect(
    () => () => {
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    },
    []
  );

  // Leaving the screen resets the little bit of state that belongs to "watching it".
  useEffect(() => {
    if (!active) {
      setPlaying(false);
      setUserPaused(false);
    }
  }, [active]);

  // Tell the feed whether this video is really playing (the guest prompt only counts watching time).
  useEffect(() => {
    onPlayingChange(video.id, active && playing && !holdVideo);
  }, [active, playing, holdVideo, video.id, onPlayingChange]);

  // Count one view after it has played for a moment.
  useEffect(() => {
    if (!active || !playing || holdVideo || countedViews.has(video.id)) return;
    const timer = setTimeout(() => {
      countedViews.add(video.id);
      api.recordView(video.id).catch(() => countedViews.delete(video.id));
    }, VIEW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [active, playing, holdVideo, video.id]);

  /** Runs `fn` unless the same action is still running (a double tap must not toggle twice). */
  const once = (key: string, fn: () => Promise<void>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    fn().finally(() => busy.current.delete(key));
  };

  const like = () =>
    app.requireAuth('Sign in to like videos', () =>
      once('like', async () => {
        const v = video;
        onPatch(v.id, { liked: !v.liked, likes: Math.max(0, v.likes + (v.liked ? -1 : 1)) });
        try {
          const r = await api.like(v.id);
          if (r && typeof r.liked === 'boolean') onPatch(v.id, { liked: r.liked, ...(Number.isFinite(r.likes) ? { likes: r.likes } : {}) });
        } catch (e) {
          onPatch(v.id, { liked: v.liked, likes: v.likes });
          flash(errorMessage(e, 'Could not update your like.'));
        }
      })
    );

  const favorite = () =>
    app.requireAuth('Sign in to save videos', () =>
      once('favorite', async () => {
        const v = video;
        onPatch(v.id, { favorited: !v.favorited });
        try {
          const r = await api.favorite(v.id);
          if (r && typeof r.favorited === 'boolean') onPatch(v.id, { favorited: r.favorited });
        } catch (e) {
          onPatch(v.id, { favorited: v.favorited });
          flash(errorMessage(e, 'Could not save this video.'));
        }
      })
    );

  const share = () =>
    once('share', async () => {
      try {
        const result = await Share.share({ message: `${video.title || 'Watch this video'} ${videoShareUrl(video)}`.trim() });
        if (result.action === Share.sharedAction) {
          const r = await api.shareVideo(video.id).catch(() => null);
          if (r && Number.isFinite(r.shares)) onPatch(video.id, { shares: r.shares });
        }
      } catch (e) {
        flash(errorMessage(e, 'Could not share this video.'));
      }
    });

  const openProduct = (productId: string) =>
    once(`product:${productId}`, async () => {
      try {
        const r = await api.clickThrough(video.id, { productId });
        if (!isWebUrl(r?.url)) throw new Error('This product link is not available.');
        await openWebLink(r.url);
      } catch (e) {
        flash(errorMessage(e, 'Could not open this product.'));
      }
    });

  const creator = video.uploader;
  const creatorName = creator ? creator.displayName || `@${creator.handle}` : 'Piitrade';
  const products = productsForKey(video.products ?? [], productKey);

  return (
    <View style={[styles.item, { height }]}>
      {video.poster ? (
        <Image source={{ uri: mediaUrl(video.poster) }} style={StyleSheet.absoluteFill} contentFit="contain" cachePolicy="memory-disk" transition={0} recyclingKey={video.id} />
      ) : null}

      {mountPlayer && (
        <View style={[StyleSheet.absoluteFill, playing ? null : styles.hidden]} pointerEvents="none">
          <VideoPlayerView
            ref={player}
            uri={mediaUrl(video.url) || video.url}
            paused={holdVideo}
            muted={muted || !active}
            style={StyleSheet.absoluteFill}
            onPlayingChange={setPlaying}
            onProgressMs={(ms) => setProductKey(activeProductKey(video.products ?? [], ms))}
            onFailed={() => setFailed(true)}
          />
        </View>
      )}

      <Pressable style={StyleSheet.absoluteFill} onPress={() => active && setUserPaused((p) => !p)} accessibilityLabel={userPaused ? 'Play video' : 'Pause video'}>
        {active && userPaused && !failed && (
          <View style={styles.center} pointerEvents="none">
            <View style={styles.bigPlay}>
              <Icon name="play" size={34} color={colors.text} />
            </View>
          </View>
        )}
        {failed && (
          <View style={styles.center}>
            <Text style={styles.failText}>This video can’t be played right now.</Text>
            <Pressable onPress={() => setFailed(false)} style={styles.retry} accessibilityRole="button">
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </View>
        )}
      </Pressable>

      <Pressable onPress={onToggleMute} accessibilityRole="button" accessibilityLabel={muted ? 'Unmute' : 'Mute'} hitSlop={8} style={[styles.mute, { top: insets.top + 64 }]}>
        <Icon name={muted ? 'volume-mute' : 'volume-high'} size={20} color={colors.text} />
      </Pressable>

      <View style={[styles.rail, { bottom: insets.bottom + space.xl }]} pointerEvents="box-none">
        {creator && (
          <Pressable onPress={() => onOpenAccount(creator.handle)} accessibilityRole="button" accessibilityLabel={`Open ${creatorName}`} style={styles.railItem}>
            {creator.avatar ? (
              <Image source={{ uri: mediaUrl(creator.avatar) }} style={styles.avatar} contentFit="cover" cachePolicy="memory-disk" />
            ) : (
              <View style={[styles.avatar, styles.avatarFallback]}>
                <Text style={styles.avatarInitial}>{creatorName.replace(/^@/, '').charAt(0).toUpperCase() || '?'}</Text>
              </View>
            )}
          </Pressable>
        )}
        <RailButton icon={video.liked ? 'heart' : 'heart-outline'} label={video.liked ? 'Unlike' : 'Like'} caption={compact(video.likes)} color={video.liked ? colors.danger : undefined} onPress={like} />
        <RailButton
          icon="chatbubble-ellipses"
          label="Comments"
          caption={compact(video.comments)}
          onPress={() => app.openSheet({ type: 'comments', video, onCountChange: (n: number) => onPatch(video.id, { comments: n }) })}
        />
        <RailButton icon={video.favorited ? 'bookmark' : 'bookmark-outline'} label={video.favorited ? 'Remove from favorites' : 'Add to favorites'} caption={video.favorited ? 'Saved' : 'Save'} onPress={favorite} />
        <RailButton icon="arrow-redo" label="Share" caption={video.shares > 0 ? compact(video.shares) : 'Share'} onPress={share} />
        <RailButton icon="search" label="Find products in this video" onPress={() => app.openSheet({ type: 'find', videoId: video.id, positionMs: player.current?.getCurrentMs() ?? 0 })} />
        <RailButton icon="ellipsis-horizontal" label="More" onPress={() => app.openSheet({ type: 'more', video, onDeleted: () => onRemove?.(video.id) })} />
      </View>

      <View style={[styles.caption, { bottom: insets.bottom + space.xl }]} pointerEvents="box-none">
        {products.length > 0 && (
          <View style={styles.chips}>
            {products.map((p) => (
              <Pressable key={p.id} onPress={() => openProduct(p.id)} accessibilityRole="button" accessibilityLabel={p.title || `Shop on ${p.site}`} style={styles.chip}>
                <Icon name="bag-handle-outline" size={14} color={colors.bg} />
                <Text style={styles.chipText} numberOfLines={1}>
                  {p.title || `Shop on ${p.site}`}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        <Pressable onPress={() => creator && onOpenAccount(creator.handle)} disabled={!creator} accessibilityRole="button">
          <Text style={styles.creator} numberOfLines={1}>
            {creatorName}
          </Text>
        </Pressable>
        {!!(video.title || video.description) && (
          <Text style={styles.text} numberOfLines={3}>
            {video.title || video.description}
          </Text>
        )}
        {video.hashtags.length > 0 && (
          <Text style={styles.tags} numberOfLines={2}>
            {video.hashtags.map((t) => (
              <Text key={t} onPress={() => onOpenTag(t)} suppressHighlighting>
                #{t}{' '}
              </Text>
            ))}
          </Text>
        )}
      </View>

      {notice && (
        <View style={styles.notice} pointerEvents="none" accessibilityRole="alert">
          <Text style={styles.noticeText}>{notice}</Text>
        </View>
      )}
    </View>
  );
}

export default memo(FeedItem);

const styles = StyleSheet.create({
  item: { width: '100%', backgroundColor: colors.bg, overflow: 'hidden' },
  hidden: { opacity: 0 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: space.md },
  bigPlay: { width: 72, height: 72, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center' },
  failText: { color: colors.text, fontSize: 14 },
  retry: { paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  retryText: { color: colors.text, fontWeight: '700' },
  mute: { position: 'absolute', right: space.md, width: 36, height: 36, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.4)', alignItems: 'center', justifyContent: 'center' },
  rail: { position: 'absolute', right: space.md, alignItems: 'center', gap: space.md },
  railItem: { alignItems: 'center', gap: 2 },
  railCircle: { width: 46, height: 46, borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  railCaption: { color: colors.text, fontSize: 12, fontWeight: '700' },
  avatar: { width: 48, height: 48, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.6)' },
  avatarFallback: { backgroundColor: colors.surfaceHigh, alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { color: colors.text, fontWeight: '800', fontSize: 18 },
  caption: { position: 'absolute', left: space.lg, right: 84, gap: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.sm },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: '100%', paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: 'rgba(255,255,255,0.92)' },
  chipText: { color: colors.bg, fontWeight: '700', fontSize: 12, flexShrink: 1 },
  creator: { color: colors.text, fontWeight: '800', fontSize: 15 },
  text: { color: colors.text, fontSize: 14 },
  tags: { color: colors.text, fontWeight: '700', fontSize: 14 },
  notice: { position: 'absolute', alignSelf: 'center', bottom: 120, paddingHorizontal: space.lg, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceHigh },
  noticeText: { color: colors.text, fontSize: 13 },
});
