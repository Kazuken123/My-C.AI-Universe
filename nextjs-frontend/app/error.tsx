'use client';

import React, { useEffect } from 'react';
import Link from 'next/link';
import { AlertTriangle, RotateCcw, Compass } from 'lucide-react';

export interface RouteErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function RouteError({ error, reset }: RouteErrorProps) {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[RouteError] Segment render error:', error);
    }
  }, [error]);

  return (
    <section
      role="alert"
      aria-live="assertive"
      className="content-container atlas-workspace flex min-h-[60vh] items-center justify-center py-12"
    >
      <div className="w-full max-w-lg rounded-2xl border border-border-hairline bg-core p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-red-500/30 bg-red-500/10 text-red-400">
          <AlertTriangle className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="font-display text-2xl font-extrabold tracking-tight text-text-primary">
          We hit an unexpected snag
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-text-secondary">
          This page encountered a rendering error. You can retry loading the view or head back to Discover without losing your session.
        </p>
        {error?.message && (
          <p className="mt-3 rounded-lg border border-border-hairline bg-white/[0.03] px-3 py-2 font-mono text-xs text-text-muted break-words">
            {error.message}
          </p>
        )}
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => reset()}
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
