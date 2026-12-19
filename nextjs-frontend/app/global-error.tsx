'use client';

import React, { useEffect } from 'react';

export interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'test') {
      console.error('[GlobalError] Application root error:', error);
    }
  }, [error]);

  return (
    <html lang="en" data-theme="higgsfield">
      <body
        style={{
          margin: 0,
          minHeight: '100vh',
          backgroundColor: '#090b18',
          color: '#f5f7ff',
          fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
        }}
      >
        <main
          role="alert"
          aria-live="assertive"
          style={{
            width: '100%',
            maxWidth: '480px',
            borderRadius: '16px',
            border: '1px solid rgba(255, 255, 255, 0.12)',
            backgroundColor: '#11152a',
            padding: '32px',
            textAlign: 'center',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.45)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800 }}>
            Application recovery required
          </h1>
          <p style={{ marginTop: '12px', fontSize: '0.925rem', lineHeight: 1.6, color: '#a9b1d6' }}>
            A critical rendering error interrupted the workspace. Try recovering the view or returning to Discover.
          </p>
          {error?.message && (
            <p
              style={{
                marginTop: '14px',
                padding: '10px 12px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                fontFamily: 'monospace',
                fontSize: '0.78rem',
                color: '#cbd5f5',
                wordBreak: 'break-word',
              }}
            >
              {error.message}
            </p>
          )}
          <div
            style={{
              marginTop: '24px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'center',
              gap: '12px',
            }}
          >
            <button
              type="button"
              onClick={() => reset()}
              style={{
                padding: '10px 20px',
                borderRadius: '999px',
                border: 'none',
                backgroundColor: '#7c5cff',
                color: '#ffffff',
                fontWeight: 700,
                fontSize: '0.875rem',
                cursor: 'pointer',
              }}
            >
              Try again
            </button>
            <a
              href="/"
              style={{
                padding: '10px 20px',
                borderRadius: '999px',
                border: '1px solid rgba(255, 255, 255, 0.18)',
                color: '#f5f7ff',
                textDecoration: 'none',
                fontWeight: 600,
                fontSize: '0.875rem',
              }}
            >
              Back to Discover
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
