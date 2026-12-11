import React from 'react';
import Link from 'next/link';
import { Compass, ArrowLeft } from 'lucide-react';

export default function NotFound() {
  return (
    <section
      aria-labelledby="not-found-heading"
      className="content-container atlas-workspace flex min-h-[65vh] items-center justify-center py-12"
    >
      <div className="w-full max-w-lg rounded-2xl border border-border-hairline bg-core p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-accent/30 bg-accent/10 text-accent">
          <Compass className="h-6 w-6" aria-hidden="true" />
        </div>
        <p className="font-mono text-xs font-bold uppercase tracking-widest text-accent">
          404 · Uncharted Coordinate
        </p>
        <h1
          id="not-found-heading"
          className="mt-2 font-display text-2xl md:text-3xl font-extrabold tracking-tight text-text-primary"
        >
          Page not found
        </h1>
        <p className="mt-3 text-sm leading-relaxed text-text-secondary">
          The page or character coordinate you requested does not exist in this universe. Return to Discover to browse characters and story worlds.
        </p>
        <div className="mt-6 flex items-center justify-center">
          <Link
            href="/"
            className="btn-island inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Discover</span>
          </Link>
        </div>
      </div>
    </section>
  );
}
