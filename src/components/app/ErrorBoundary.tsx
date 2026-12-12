import React from 'react';

type Props = { children: React.ReactNode; area?: string };
type State = { failed: boolean };

/**
 * Keeps one rendering error from blanking the whole app. During an exam the
 * answers are already saved on the server by autosave, so reloading resumes the attempt.
 */
export class ErrorBoundary extends React.Component<Props, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error(`[${this.props.area ?? 'app'}] rendering error`, error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main role="alert" className="min-h-screen flex items-center justify-center bg-paper-deep p-6">
        <div className="max-w-md w-full rounded-xl border border-ink-200 bg-white p-8 text-center shadow-sm space-y-4">
          <h1 className="font-heading text-2xl font-semibold text-ink-950">Something went wrong on this page</h1>
          <p className="text-ink-600">
            {this.props.area === 'assessment'
              ? 'Your saved answers are safe. Reload to continue your test where you left off.'
              : 'Reload the page to try again.'}
          </p>
          <div className="flex flex-wrap gap-3 justify-center pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary"
            >
              Reload
            </button>
            <a href="/" className="btn-ghost">
              Go home
            </a>
          </div>
        </div>
      </main>
    );
  }
}
