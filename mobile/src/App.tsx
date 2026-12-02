import React from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import ErrorBoundary from './components/ErrorBoundary';
import GuestNudge from './components/GuestNudge';
import SiteNotice from './components/SiteNotice';
import UploadStatus from './components/UploadStatus';
import FeedScreen from './screens/FeedScreen';
import PageHost from './screens/Pages';
import AuthSheet from './sheets/AuthSheet';
import CommentsSheet from './sheets/CommentsSheet';
import FindSheet from './sheets/FindSheet';
import MoreSheet from './sheets/MoreSheet';
import NotificationsSheet from './sheets/NotificationsSheet';
import ProfileSheet from './sheets/ProfileSheet';
import SettingsSheet from './sheets/SettingsSheet';
import UploadSheet from './sheets/UploadSheet';
import PointsSheet from './sheets/PointsSheet';
import PromotionsSheet from './sheets/PromotionsSheet';
import SavedItemsSheet from './sheets/SavedItemsSheet';
import ProductsSheet from './sheets/ProductsSheet';
import * as ExpoLinking from 'expo-linking';
import { parseVideoLink } from './lib/products';
import { startAnalytics } from './lib/analytics';
import { installCrashGuard } from './lib/crashGuard';
import { AppProvider, useApp } from './state/AppContext';
import type { SheetDescriptor } from './state/AppContext';
import { colors } from './theme';

function renderSheet(sheet: SheetDescriptor): React.ReactElement | null {
  switch (sheet.type) {
    case 'auth': return <AuthSheet reason={sheet.reason} />;
    case 'upload': return <UploadSheet draft={sheet.draft} />;
    case 'profile': return <ProfileSheet />;
    case 'settings': return <SettingsSheet />;
    case 'notifications': return <NotificationsSheet />;
    case 'comments': return <CommentsSheet video={sheet.video} onCountChange={sheet.onCountChange} />;
    case 'more': return <MoreSheet video={sheet.video} onDeleted={sheet.onDeleted} />;
    case 'find': return <FindSheet initialQuery={sheet.initialQuery} videoId={sheet.videoId} positionMs={sheet.positionMs} />;
    case 'products': return <ProductsSheet video={sheet.video} />;
    case 'points': return <PointsSheet />;
    case 'promotions': return <PromotionsSheet />;
    case 'saved': return <SavedItemsSheet />;
    default: return null;
  }
}

const notifyProblem = (what: string) =>
  Alert.alert('Something went wrong', `That ${what} hit a problem and was closed. Please try again.`);

/** A sheet that fails to render is closed (with a message) instead of taking the app down with it. */
function SheetHost() {
  const { sheet, closeSheet } = useApp();
  if (!sheet) return null;
  return (
    <ErrorBoundary
      silent
      resetKey={sheet}
      onError={() => {
        closeSheet();
        notifyProblem('sheet');
      }}
    >
      {renderSheet(sheet)}
    </ErrorBoundary>
  );
}

/** Same for pages (Discover, hashtag, account, video, viewer): the broken page is popped, the app stays up. */
function GuardedPages() {
  const { pages, popPage } = useApp();
  return (
    <ErrorBoundary
      silent
      resetKey={pages.length}
      onError={() => {
        popPage();
        notifyProblem('page');
      }}
    >
      <PageHost />
    </ErrorBoundary>
  );
}

/** The feed gets a "Try again" screen: remounting it reloads its data. */
function GuardedFeed() {
  const [attempt, setAttempt] = React.useState(0);
  return (
    <ErrorBoundary resetKey={attempt} onReset={() => setAttempt((n) => n + 1)}>
      <FeedScreen key={attempt} />
    </ErrorBoundary>
  );
}

/** Opens a video when the app is launched or resumed from piitrade://v/<id> or a link to this site's /v/<id>. */
function useVideoDeepLinks() {
  const { ready, pushPage } = useApp();
  React.useEffect(() => {
    if (!ready) return;
    const open = (url: string | null) => {
      const id = parseVideoLink(url);
      if (id) pushPage({ name: 'video', id });
    };
    ExpoLinking.getInitialURL().then(open).catch(() => {});
    const sub = ExpoLinking.addEventListener('url', (e) => open(e.url));
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);
}

function Shell() {
  const { ready } = useApp();
  useVideoDeepLinks();
  React.useEffect(() => startAnalytics(), []);
  if (!ready) {
    return (
      <View style={styles.boot}>
        <ActivityIndicator color={colors.text} />
      </View>
    );
  }
  return (
    <View style={styles.root}>
      {/* Signed-out viewers land straight on the feed — no login wall. */}
      <GuardedFeed />
      <GuardedPages />
      <GuestNudge />
      <UploadStatus />
      <SheetHost />
      <SiteNotice />
    </View>
  );
}

export default function App() {
  // Errors thrown inside a tap handler or timer are not caught by error boundaries; keep them from closing the app.
  React.useEffect(() => installCrashGuard((message) => Alert.alert('Something went wrong', message)), []);
  return (
    <SafeAreaProvider>
      <AppProvider>
        <StatusBar style="light" />
        <Shell />
      </AppProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  boot: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
});
