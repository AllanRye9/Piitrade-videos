import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './ui';
import type { IconName } from './ui';
import { colors, space } from '../theme';

interface Props {
  unreadCount: number;
  onDiscover: () => void;
  onUpload: () => void;
  onInbox: () => void;
  onProfile: () => void;
}

function Tab({ icon, label, active, badge, onPress, accessibilityLabel }: { icon: IconName; label: string; active?: boolean; badge?: number; onPress?: () => void; accessibilityLabel?: string }) {
  const color = active ? colors.text : colors.textFaint;
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: !!active }} accessibilityLabel={accessibilityLabel ?? label} style={styles.tab} hitSlop={4}>
      <View>
        <Icon name={icon} size={24} color={color} />
        {!!badge && badge > 0 && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
          </View>
        )}
      </View>
      <Text style={[styles.label, { color }]}>{label}</Text>
    </Pressable>
  );
}

/**
 * Bottom navigation for the home feed. It sits BELOW the video in normal layout (never over it), so the
 * picture keeps its full area and aspect ratio. The centre button is the upload action.
 */
export default function TabBar({ unreadCount, onDiscover, onUpload, onInbox, onProfile }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space.sm) }]} accessibilityRole="tablist">
      <Tab icon="home" label="Home" active accessibilityLabel="Home" />
      <Tab icon="compass-outline" label="Discover" onPress={onDiscover} />
      <Pressable onPress={onUpload} accessibilityRole="button" accessibilityLabel="Upload a video" style={styles.tab} hitSlop={4}>
        <View style={styles.plus}>
          <Icon name="add" size={26} color="#fff" />
        </View>
      </Pressable>
      <Tab icon="notifications-outline" label="Inbox" badge={unreadCount} onPress={onInbox} accessibilityLabel={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'} />
      <Tab icon="person-outline" label="Me" onPress={onProfile} accessibilityLabel="Profile" />
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.bg, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: space.sm },
  tab: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 44 },
  label: { fontSize: 10, fontWeight: '700' },
  plus: { width: 48, height: 34, borderRadius: 12, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.brandSoft },
  badge: { position: 'absolute', top: -4, right: -9, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 3, backgroundColor: colors.danger, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.bg },
  badgeText: { color: '#fff', fontSize: 9, fontWeight: '800' },
});
