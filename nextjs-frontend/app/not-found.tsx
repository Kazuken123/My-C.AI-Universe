import React from 'react';
import Link from 'next/link';
import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Page Not Found · My C.AI Universe',
  description: 'The requested character, story world, or page could not be found in My C.AI Universe.',
  robots: { index: false, follow: false },
};

export default function NotFound() {
  return (
    <section
      aria-labelledby="not-found-title"
      className="content-container atlas-workspace flex min-h-[calc(100dvh-120px)] items-center justify-center px-5 py-10"
    >
      <div className="double-bezel-shell w-full max-w-[560px]">
        <div className="double-bezel-core flex flex-col items-center gap-5 px-8 py-10 text-center">
          <span className="rounded-pill border border-accent-border bg-accent-soft px-3.5 py-1.5 font-mono text-xs uppercase tracking-[0.16em] text-accent">
            404 · Signal Lost
          </span>

          <h1 id="not-found-title" className="m-0">
            Page Not Found
          </h1>

          <p className="m-0 max-w-[42ch] text-sm leading-relaxed text-text-secondary">
            The character, story world, or route you requested doesn&apos;t exist or is no longer public in My C.AI Universe.
          </p>

          <div className="mt-2 flex flex-wrap items-center justify-center gap-3.5">
            <Link href="/" className="btn-island">
              <span>Discover Characters</span>
              <span className="btn-island-icon" aria-hidden="true">
                →
              </span>
            </Link>

            <Link href="/stories" className="btn-secondary">
              Explore Story Worlds
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
