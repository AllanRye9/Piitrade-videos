import { Component, Fragment } from 'react';
import type { ErrorInfo, ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Shown instead of the default message when something below throws while rendering. */
  fallback?: ReactNode;
  onError?: (error: Error) => void;
}

interface State {
  error: Error | null;
  /** Bumped by "Try again" so the children mount fresh (and reload their data). */
  attempt: number;
}

/**
 * Keeps one broken screen from blanking the whole page. Without a boundary, any error thrown while rendering
 * (a null where a list was expected, say) unmounts the entire React tree and leaves a white screen.
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    console.error('[ErrorBoundary]', error, info.componentStack);
    try {
      this.props.onError?.(error instanceof Error ? error : new Error(String(error)));
    } catch (e) {
      console.error('[ErrorBoundary] onError failed', e);
    }
  }

  private retry = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));

  render() {
    if (this.state.error) {
      if (this.props.fallback !== undefined) return this.props.fallback;
      return (
        <div role="alert" className="min-h-[50vh] flex flex-col items-center justify-center gap-3 p-8 text-center bg-black text-white">
          <p className="text-lg font-semibold">Something went wrong</p>
          <p className="text-sm text-white/60 max-w-xs">This page hit a problem. Your account and videos are not affected.</p>
          <button type="button" onClick={this.retry} className="mt-2 px-5 py-2.5 rounded-full bg-white/10 hover:bg-white/20 text-sm font-semibold">
            Try again
          </button>
        </div>
      );
    }
    return <Fragment key={this.state.attempt}>{this.props.children}</Fragment>;
  }
}
