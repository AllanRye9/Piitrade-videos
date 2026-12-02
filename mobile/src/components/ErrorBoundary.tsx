import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { colors, radius, space } from '../theme';

interface Props {
  children: React.ReactNode;
  /** Changing this value clears a caught error and renders the children again (e.g. a new sheet or page). */
  resetKey?: unknown;
  /** Called once when something below throws while rendering. */
  onError?: (error: Error) => void;
  /** Called by the fallback's "Try again" button, after the error is cleared. */
  onReset?: () => void;
  /** Render nothing when something throws (the caller closes the broken sheet or page in `onError`). */
  silent?: boolean;
}

interface State {
  error: Error | null;
}

/**
 * Stops a crash in one part of the app (a sheet, a page, the feed) from taking down the whole app. Without
 * this, any error thrown while rendering — a null where a list was expected, say — closes the app.
 */
export default class ErrorBoundary extends React.Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
    try {
      this.props.onError?.(error instanceof Error ? error : new Error(String(error)));
    } catch (e) {
      console.error('[ErrorBoundary] onError failed', e);
    }
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && !Object.is(prev.resetKey, this.props.resetKey)) this.setState({ error: null });
  }

  private retry = () => {
    this.setState({ error: null });
    this.props.onReset?.();
  };

  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.silent) return null;
    return (
      <View style={styles.box}>
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.text}>This screen hit a problem. Your account and videos are not affected.</Text>
        <Pressable onPress={this.retry} style={styles.button} accessibilityRole="button">
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  box: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, backgroundColor: colors.bg },
  title: { color: colors.text, fontSize: 18, fontWeight: '800' },
  text: { color: colors.textMuted, fontSize: 14, textAlign: 'center' },
  button: { marginTop: space.sm, paddingHorizontal: space.xl, paddingVertical: space.md, borderRadius: radius.pill, backgroundColor: colors.surfaceRaised },
  buttonText: { color: colors.text, fontWeight: '700' },
});
