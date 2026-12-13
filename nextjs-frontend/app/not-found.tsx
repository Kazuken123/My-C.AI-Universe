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
    <main
      className="content-container"
      style={{
        minHeight: 'calc(100dvh - 120px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '2.5rem 1.25rem',
      }}
    >
      <div
        className="double-bezel-shell"
        style={{
          width: '100%',
          maxWidth: '560px',
        }}
      >
        <div
          className="double-bezel-core"
          style={{
            padding: '2.5rem 2rem',
            textAlign: 'center',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: '1.25rem',
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '0.8rem',
              letterSpacing: '0.16em',
              textTransform: 'uppercase',
              color: 'var(--accent)',
              background: 'var(--accent-soft)',
              border: '1px solid var(--accent-border)',
              borderRadius: 'var(--radius-pill)',
              padding: '0.35rem 0.9rem',
            }}
          >
            404 · Signal Lost
          </span>

          <h1
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: 'clamp(1.75rem, 4vw, 2.35rem)',
              fontWeight: 700,
              lineHeight: 1.15,
              margin: 0,
              color: 'var(--text-primary)',
            }}
          >
            Page Not Found
          </h1>

          <p
            style={{
              margin: 0,
              maxWidth: '42ch',
              fontSize: '0.98rem',
              lineHeight: 1.6,
              color: 'var(--text-secondary)',
            }}
          >
            The character, story world, or route you requested doesn&apos;t exist or is no longer public in My C.AI Universe.
          </p>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: '0.85rem',
              marginTop: '0.5rem',
            }}
          >
            <Link href="/" className="btn-island">
              <span>Discover Characters</span>
              <span className="btn-island-icon" aria-hidden="true">
                →
              </span>
            </Link>

            <Link
              href="/stories"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                padding: '0.7rem 1.25rem',
                borderRadius: 'var(--radius-pill)',
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
                fontWeight: 600,
                fontSize: '0.88rem',
                textDecoration: 'none',
              }}
            >
              Explore Story Worlds
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
