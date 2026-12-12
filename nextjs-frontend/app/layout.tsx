import type { Metadata, Viewport } from 'next';
import {
  Manrope,
  Newsreader,
  Cormorant_Garamond,
  JetBrains_Mono,
} from 'next/font/google';
import './globals.css';
import './base.css';
import './orbit.css';
import './atlas.css';
import { AuthProvider } from '@/context/auth-context';
import { AmbientCanvas } from '@/components/layout/ambient-canvas';
import { ShellLayout } from '@/components/layout/shell-layout';
import { UniverseRuntime } from '@/components/layout/universe-runtime';
import { resolveSiteOrigin } from '../../shared/site-origin.js';

const manrope = Manrope({
  subsets: ['latin'],
  variable: '--font-manrope',
  display: 'swap',
});

const newsreader = Newsreader({
  subsets: ['latin'],
  style: ['normal', 'italic'],
  variable: '--font-newsreader',
  display: 'swap',
  adjustFontFallback: false,
});

const cormorantGaramond = Cormorant_Garamond({
  subsets: ['latin'],
  weight: '400',
  style: 'italic',
  variable: '--font-cormorant',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

const fontVariables = [
  manrope.variable,
  newsreader.variable,
  cormorantGaramond.variable,
  jetbrainsMono.variable,
].join(' ');

export const metadata: Metadata = {
  verification: { google: 'S1pYsR8abbu0k_LLGCiy3OBaROyg3qHZ2jylM-LTqJw' },
  metadataBase: new URL(resolveSiteOrigin(
    process.env.PUBLIC_BASE_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.RENDER_EXTERNAL_URL,
  )),
  title: 'My C.AI Universe — Relational Character Studio',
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
    <html lang="en" data-theme="higgsfield" className={fontVariables}>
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

