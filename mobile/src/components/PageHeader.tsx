import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from './ui';
import { colors, radius, space } from '../theme';

interface Props {
  title?: string;
  onBack: () => void;
  right?: ReactNode;
  /** Draw over the content (a video page) instead of above it. */
  overlay?: boolean;
  children?: ReactNode;
}

/** The back button and title at the top of a page; `children` sit below them (a search box, tabs). */
export default function PageHeader({ title, onBack, right, overlay = false, children }: Props) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.wrap, overlay ? styles.overlay : styles.solid, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
      <View style={styles.row}>
        <Pressable onPress={onBack} accessibilityRole="button" accessibilityLabel="Back" hitSlop={10} style={[styles.back, overlay && styles.backOverlay]}>
          <Icon name="chevron-back" size={22} color={colors.text} />
        </Pressable>
        <Text style={styles.title} numberOfLines={1}>
          {title ?? ''}
        </Text>
        <View style={styles.right}>{right}</View>
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: space.md, paddingBottom: space.sm },
  solid: { backgroundColor: colors.bg },
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 5 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 40 },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  backOverlay: { borderRadius: radius.pill, backgroundColor: 'rgba(0,0,0,0.4)' },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '800' },
  right: { minWidth: 40, alignItems: 'flex-end' },
});
