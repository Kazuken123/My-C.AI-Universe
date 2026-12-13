import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';
import { Compass, ArrowLeft } from 'lucide-react';

export const metadata: Metadata = {
  title: 'Page Not Found · My C.AI Universe',
  description: 'The requested character, story world, or page could not be found in My C.AI Universe.',
  robots: { index: false, follow: false },
};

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
          The page, character, or story world coordinate you requested does not exist or is no longer public in this universe. Return to Discover to browse characters and story worlds.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/"
            className="btn-island inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to Discover</span>
          </Link>
          <Link
            href="/stories"
            className="inline-flex items-center justify-center gap-2 rounded-full border border-border-subtle bg-white/5 px-5 py-2.5 text-sm font-semibold text-text-primary transition hover:bg-white/10"
          >
            Explore Story Worlds
          </Link>
        </div>
      </div>
    </section>
  );
}
