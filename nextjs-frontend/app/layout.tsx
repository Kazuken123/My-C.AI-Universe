import type { Metadata, Viewport } from 'next';
import './globals.css';
import './base.css';
import './dashboard.css';
import './studio.css';
import './personas.css';
import './chat.css';
import './auth.css';
import './orbit.css';
import './atlas.css';
import './atlas-scene.css';
import './atlas-chat.css';
import './story-studio.css';
import '../public/assets/vendor/phosphor/2.1.1/style.css';
import { AuthProvider } from '@/context/auth-context';
import { AmbientCanvas } from '@/components/layout/ambient-canvas';
import { ShellLayout } from '@/components/layout/shell-layout';
import { UniverseRuntime } from '@/components/layout/universe-runtime';
import { APP_TITLE_NAME, APP_TITLE_TEMPLATE } from '@/lib/page-title';

import { resolveSiteOrigin } from '../../shared/site-origin.js';

export const metadata: Metadata = {
  verification: { google: 'S1pYsR8abbu0k_LLGCiy3OBaROyg3qHZ2jylM-LTqJw' },
  metadataBase: new URL(resolveSiteOrigin(
    process.env.PUBLIC_BASE_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.RENDER_EXTERNAL_URL,
  )),
  title: {
    default: APP_TITLE_NAME,
    template: APP_TITLE_TEMPLATE,
  },
  description:
    'Interactive character roleplay directory backed by relational SQL persistence, semantic recall, and multi-variant scene branching.',
  icons: {
    icon: '/favicon.svg',
    apple: '/apple-touch-icon.png',
  },
  manifest: '/site.webmanifest',
};

export const viewport: Viewport = {
  themeColor: '#090b18',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-theme="higgsfield">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
      </head>
      <body>
        <UniverseRuntime />
        <AuthProvider>
          <AmbientCanvas />
          <div className="ambient-grain" aria-hidden="true" />
          <ShellLayout>{children}</ShellLayout>
        </AuthProvider>
      </body>
    </html>
  );
}

