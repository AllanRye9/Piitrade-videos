import { StyleSheet, View } from 'react-native';
import { useApp } from '../state/AppContext';
import type { PageDescriptor } from '../state/AppContext';
import { colors } from '../theme';
import AccountPage from './pages/AccountPage';
import DiscoverPage from './pages/DiscoverPage';
import TagPage from './pages/TagPage';
import VideoPage from './pages/VideoPage';
import ViewerPage from './pages/ViewerPage';

function renderPage(page: PageDescriptor, covered: boolean) {
  switch (page.name) {
    case 'discover':
      return <DiscoverPage />;
    case 'account':
      return <AccountPage handle={page.handle} />;
    case 'tag':
      return <TagPage tag={page.tag} />;
    case 'video':
      return <VideoPage videoId={page.id} covered={covered} />;
    case 'viewer':
      return <ViewerPage page={page} covered={covered} />;
    default:
      return null;
  }
}

/** Stable identity for a page, so React keeps each page's state (scroll position, loaded videos) while others open above it. */
const pageKey = (page: PageDescriptor, index: number): string => {
  switch (page.name) {
    case 'account':
      return `${index}:account:${page.handle}`;
    case 'tag':
      return `${index}:tag:${page.tag}`;
    case 'video':
      return `${index}:video:${page.id}`;
    default:
      return `${index}:${page.name}`;
  }
};

/**
 * Draws the stack of pages (Discover, profile, hashtag, a single video, the viewer) over the feed. Every page stays
 * mounted, so going back lands exactly where you were; only the top one is shown. A page that fails to draw is closed
 * by the boundary the app wraps around this host.
 */
export default function PageHost() {
  const { pages } = useApp();
  if (pages.length === 0) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {pages.map((page, index) => (
        <View key={pageKey(page, index)} style={[StyleSheet.absoluteFill, styles.page, index < pages.length - 1 && styles.covered]}>
          {renderPage(page, index < pages.length - 1)}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: colors.bg },
  covered: { display: 'none' },
});
