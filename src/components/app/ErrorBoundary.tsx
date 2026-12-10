import React from 'react';

type Props = { children: React.ReactNode; area?: string };
type State = { failed: boolean };

/**
 * Keeps one rendering error from blanking the whole app (LV2-051). During an exam the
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
      <main role="alert" className="min-h-screen flex items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md text-center space-y-4">
          <h1 className="text-xl font-semibold text-slate-900">Something went wrong on this page</h1>
          <p className="text-slate-700">
            {this.props.area === 'assessment'
              ? 'Your saved answers are safe. Reload to continue your test where you left off.'
              : 'Reload the page to try again.'}
          </p>
          <div className="flex gap-3 justify-center">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-md bg-blue-700 px-4 py-2 text-white font-medium hover:bg-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2"
            >
              Reload
            </button>
            <a href="/" className="rounded-md border border-slate-300 px-4 py-2 text-slate-800 font-medium hover:bg-slate-100">
              Go home
            </a>
          </div>
        </div>
      </main>
    );
  }
}
