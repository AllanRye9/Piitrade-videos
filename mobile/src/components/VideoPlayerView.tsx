import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';

export interface PlayerHandle {
  /** Where the video is now, in milliseconds (0 if it cannot be read). */
  getCurrentMs(): number;
}

interface Props {
  uri: string;
  /** Hold the video on its current frame. A paused video still loads, so it starts at once when released. */
  paused: boolean;
  muted: boolean;
  style?: StyleProp<ViewStyle>;
  onPlayingChange?: (playing: boolean) => void;
  /** About twice a second while playing. */
  onProgressMs?: (ms: number) => void;
  /** The video could not be loaded or played. */
  onFailed?: () => void;
}

/** Runs a call on the native player; one that was released a moment ago (a fast swipe) throws, and that is not an error. */
function safely<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/**
 * One video, playing on expo-video. The player is created when this mounts and released when it unmounts, so the feed
 * mounts it only for the video on screen and the one coming next. Every native call is guarded.
 */
const VideoPlayerView = forwardRef<PlayerHandle, Props>(function VideoPlayerView({ uri, paused, muted, style, onPlayingChange, onProgressMs, onFailed }, ref) {
  const player = useVideoPlayer(uri || null, (p) => {
    p.loop = true;
    p.muted = muted;
    p.timeUpdateEventInterval = 0.5;
  });

  const callbacks = useRef({ onPlayingChange, onProgressMs, onFailed });
  callbacks.current = { onPlayingChange, onProgressMs, onFailed };

  useImperativeHandle(ref, () => ({ getCurrentMs: () => safely(() => Math.max(0, Math.floor(player.currentTime * 1000))) ?? 0 }), [player]);

  useEffect(() => {
    safely(() => {
      player.muted = muted;
    });
  }, [player, muted]);

  useEffect(() => {
    safely(() => (paused ? player.pause() : player.play()));
  }, [player, paused]);

  useEffect(() => {
    const subscriptions = [
      player.addListener('playingChange', ({ isPlaying }) => callbacks.current.onPlayingChange?.(isPlaying)),
      player.addListener('statusChange', ({ status }) => {
        if (status === 'error') callbacks.current.onFailed?.();
      }),
      player.addListener('timeUpdate', ({ currentTime }) => callbacks.current.onProgressMs?.(Math.floor(currentTime * 1000))),
    ];
    return () => {
      for (const s of subscriptions) safely(() => s.remove());
    };
  }, [player]);

  return <VideoView player={player} style={style} contentFit="contain" nativeControls={false} allowsPictureInPicture={false} />;
});

export default VideoPlayerView;
