'use client';

import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw, Compass } from 'lucide-react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  fallback?: ReactNode | ((props: { error: Error; reset: () => void }) => ReactNode);
  resetKey?: string | number | null;
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
  onReset?: () => void;
  title?: string;
  description?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    this.props.onError?.(error, errorInfo);
    if (process.env.NODE_ENV !== 'test') {
      console.error('[ErrorBoundary] Uncaught render error:', error, errorInfo);
    }
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleReset = (): void => {
    this.props.onReset?.();
    this.setState({ hasError: false, error: null });
  };

  render(): ReactNode {
    const { hasError, error } = this.state;
    if (!hasError) {
      return this.props.children;
    }

    if (typeof this.props.fallback === 'function' && error) {
      return this.props.fallback({ error, reset: this.handleReset });
    }

    if (this.props.fallback && typeof this.props.fallback !== 'function') {
      return this.props.fallback;
    }

    return (
      <section
        role="alert"
        aria-live="assertive"
        className="content-container atlas-workspace flex min-h-[55vh] items-center justify-center py-12"
      >
        <div className="w-full max-w-lg rounded-2xl border border-border-hairline bg-core p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="font-display text-xl font-extrabold tracking-tight text-text-primary">
            {this.props.title || 'Something went wrong in this view'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-text-secondary">
            {this.props.description ||
              'An unexpected client error interrupted this section. Your session is still safe—try reloading this view or returning to Discover.'}
          </p>
          {error?.message && (
            <p className="mt-3 rounded-lg border border-border-hairline bg-white/[0.03] px-3 py-2 font-mono text-xs text-text-muted break-words">
              {error.message}
            </p>
          )}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={this.handleReset}
              className="btn-island inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span>Try again</span>
            </button>
            <Link
              href="/"
              className="btn-secondary inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold"
            >
              <Compass className="h-4 w-4" aria-hidden="true" />
              <span>Back to Discover</span>
            </Link>
          </div>
        </div>
      </section>
    );
  }
}
