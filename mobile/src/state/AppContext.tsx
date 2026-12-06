import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { BackHandler } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { api, setSignInRequiredHandler } from '../api';
import type { Video } from '../types';
import { getSiteConfig } from './siteConfig';
import { initialPromptState, tickPrompt, PromptState } from '../lib/guestPrompt';
import { usePollWhileForeground } from '../lib/usePollWhileForeground';
import { bootstrapSession, getAccountEmail, setAccountEmail, setSessionId, resetSessionId } from '../lib/session';
import type { UploadDraft } from './uploads';
import { clearProfile, ensureProfileLoaded, hydrateMuted, profileStore } from './stores';

// ----------------------------------------------------------------- sheets
export type SheetDescriptor =
  | { type: 'auth'; reason?: string }
  | { type: 'upload'; draft?: UploadDraft }
  | { type: 'profile' }
  | { type: 'settings' }
  | { type: 'notifications' }
  | { type: 'comments'; video: Video; onCountChange?: (n: number) => void }
  | { type: 'more'; video: Video; onDeleted?: () => void }
  | { type: 'find'; initialQuery?: string; videoId?: string; /** Where the viewer was in the video, ms — the screenshot is taken there. */ positionMs?: number }
  | { type: 'products'; video: Video }
  | { type: 'points' }
  | { type: 'promotions' }
  | { type: 'saved' };

// ------------------------------------------------------------------ pages
export type PageDescriptor =
  | { name: 'discover' }
  | { name: 'account'; handle: string }
  | { name: 'tag'; tag: string }
  | { name: 'video'; id: string }
  | { name: 'viewer'; videos: Video[]; index: number; title?: string };

interface AuthResult {
  sessionId: string;
  email: string;
  handle: string | null;
  displayName: string | null;
  avatar: string | null;
  bio: string | null;
}

interface AppContextValue {
  ready: boolean;
  signedIn: boolean;
  email: string | null;
  completeAuth(res: AuthResult): void;
  signOut(): void;

  sheet: SheetDescriptor | null;
  openSheet(s: SheetDescriptor): void;
  closeSheet(): void;
  /** Runs `action` if signed in, otherwise opens the (cancellable) sign-in popup explaining why. */
  requireAuth(reason: string, action?: () => void): boolean;

  pages: PageDescriptor[];
  pushPage(p: PageDescriptor): void;
  popPage(): void;

  unreadCount: number;
  setUnreadCount(n: number): void;

  /** The feed reports whether a video is actually playing — this drives the guest nudge timer. */
  setWatching(watcher: symbol, watching: boolean): void;
  nudgeVisible: boolean;
  dismissNudge(): void;
  acceptNudge(): void;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp must be used inside <AppProvider>');
  return v;
}

const NUDGE_STATE_KEY = 'piitrade_nudge_seen_once';
const NOTIFICATION_POLL_MS = 30_000;

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [sheets, setSheets] = useState<SheetDescriptor[]>([]);
  const [pages, setPages] = useState<PageDescriptor[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [nudgeVisible, setNudgeVisible] = useState(false);

  const signedIn = !!email;

  // Boot: load session + persisted prefs before the first render of the feed.
  // A failure here (storage unreadable, session bootstrap error) must never leave the app stuck on the loading
  // screen: each step is isolated, and the app always becomes ready (as a guest if the session could not load).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      await Promise.allSettled([bootstrapSession(), hydrateMuted()]);
      try {
        if (!cancelled) setEmail(getAccountEmail());
      } catch (e) {
        console.warn('Could not read the saved account', e);
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the account profile once signed in.
  useEffect(() => {
    if (!ready || !signedIn) return;
    try {
      Promise.resolve(ensureProfileLoaded(true)).catch(() => {});
    } catch {
      /* the profile loads again next time it is needed */
    }
  }, [ready, signedIn]);

  // Unread badge poll — signed-in only (guests have no notifications), and only while the app is on screen.
  useEffect(() => {
    if (!ready || !signedIn) setUnreadCount(0);
  }, [ready, signedIn]);
  usePollWhileForeground(
    () =>
      api
        .getNotifications()
        .then((res) => setUnreadCount(res.unreadCount))
        .catch(() => {}),
    NOTIFICATION_POLL_MS,
    ready && signedIn
  );

  const completeAuth = useCallback((res: AuthResult) => {
    setSessionId(res.sessionId);
    setAccountEmail(res.email);
    profileStore.set({ displayName: res.displayName, handle: res.handle, avatar: res.avatar, bio: res.bio, loaded: true });
    setEmail(res.email);
    setNudgeVisible(false);
    setSheets([]); // close the auth popup (and anything under it)
  }, []);

  const signOut = useCallback(() => {
    setAccountEmail(null);
    resetSessionId();
    clearProfile();
    setEmail(null);
    setSheets([]);
    setPages([]);
    setUnreadCount(0);
  }, []);

  // The server is the source of truth: if it says this session isn't a signed-in account
  // (e.g. a stale login), drop the local "signed in" flag and ask the person to log in again.
  useEffect(() => {
    setSignInRequiredHandler(() => {
      setAccountEmail(null);
      setEmail(null);
      setSheets((cur) => (cur.some((s) => s.type === 'auth') ? cur : [...cur, { type: 'auth', reason: 'Please log in to continue.' }]));
    });
    return () => setSignInRequiredHandler(null);
  }, []);

  const openSheet = useCallback((s: SheetDescriptor) => setSheets((cur) => [...cur, s]), []);
  const closeSheet = useCallback(() => setSheets((cur) => cur.slice(0, -1)), []);

  const requireAuth = useCallback(
    (reason: string, action?: () => void) => {
      if (signedIn) {
        action?.();
        return true;
      }
      setNudgeVisible(false);
      setSheets((cur) => [...cur, { type: 'auth', reason }]);
      return false;
    },
    [signedIn]
  );

  const pushPage = useCallback((p: PageDescriptor) => setPages((cur) => [...cur, p]), []);
  const popPage = useCallback(() => setPages((cur) => cur.slice(0, -1)), []);

  // Android hardware back: sheets are handled by their own Modal; pages pop here.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (sheets.length > 0) return false; // the Modal's onRequestClose closes it
      if (pages.length > 0) {
        setPages((cur) => cur.slice(0, -1));
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [sheets.length, pages.length]);

  // ------------------------------------------------------- guest nudges
  const watchingRef = useRef(false);
  const watchingTokens = useRef(new Set<symbol>());
  const promptRef = useRef<PromptState>(initialPromptState());
  const blockedRef = useRef(false);
  blockedRef.current = sheets.length > 0 || nudgeVisible;

  const setWatching = useCallback((watcher: symbol, isWatching: boolean) => {
    if (isWatching) watchingTokens.current.add(watcher);
    else watchingTokens.current.delete(watcher);
    watchingRef.current = watchingTokens.current.size > 0;
  }, []);

  useEffect(() => {
    if (!ready || signedIn) {
      setNudgeVisible(false);
      return;
    }
    // Reset the schedule whenever the viewer becomes a guest (app start or sign-out).
    promptRef.current = initialPromptState();

    const tick = setInterval(() => {
      // Only real watch time counts, and never while another popup is up. The timing comes from the admin's
      // "Site & app settings" (read each tick, so a change applies without restarting the app).
      if (!watchingRef.current || blockedRef.current) return;
      try {
        const r = tickPrompt(promptRef.current, getSiteConfig().guestPrompt);
        promptRef.current = r.state;
        if (r.show) {
          setNudgeVisible(true);
          AsyncStorage.setItem(NUDGE_STATE_KEY, '1').catch(() => {});
        }
      } catch (e) {
        // A bad settings value must not throw out of a timer (that would close the app).
        console.warn('Guest prompt skipped', e);
      }
    }, 1000);
    return () => clearInterval(tick);
  }, [ready, signedIn]);

  const dismissNudge = useCallback(() => setNudgeVisible(false), []);
  const acceptNudge = useCallback(() => {
    setNudgeVisible(false);
    setSheets((cur) => [...cur, { type: 'auth', reason: 'Create a free account to like, comment, follow and upload.' }]);
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      ready,
      signedIn,
      email,
      completeAuth,
      signOut,
      sheet: sheets.length ? sheets[sheets.length - 1] : null,
      openSheet,
      closeSheet,
      requireAuth,
      pages,
      pushPage,
      popPage,
      unreadCount,
      setUnreadCount,
      setWatching,
      nudgeVisible,
      dismissNudge,
      acceptNudge,
    }),
    [ready, signedIn, email, completeAuth, signOut, sheets, openSheet, closeSheet, requireAuth, pages, pushPage, popPage, unreadCount, setWatching, nudgeVisible, dismissNudge, acceptNudge]
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Hook for the shared profile state. */
export function useProfile() {
  return useSyncExternalStore(profileStore.subscribe, profileStore.get);
}
