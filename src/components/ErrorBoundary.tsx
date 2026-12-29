import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('App error boundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-dvh flex items-center justify-center bg-canvas p-6">
          <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-6">
            <h1 className="text-xl font-bold text-ink">Something went wrong</h1>
            <p className="mt-2 text-sm text-ink-muted leading-relaxed">
              The screen hit an unexpected problem. Reload the page to continue.
            </p>
            <p className="mt-3 rounded-xl bg-surface-muted p-3 text-xs font-mono text-ink-muted break-words">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 h-12 w-full rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors"
            >
              Reload app
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
