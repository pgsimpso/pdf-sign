import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.error('Yellowtab renderer error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#fafaf9] flex items-center justify-center p-8">
          <div className="max-w-sm text-center space-y-4">
            <h1 className="text-xl font-semibold text-slate-950">Something went wrong</h1>
            <p className="text-xs text-slate-500">Reload to recover drafts.</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg bg-sign-navy hover:bg-slate-800 text-white text-xs font-semibold transition"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
