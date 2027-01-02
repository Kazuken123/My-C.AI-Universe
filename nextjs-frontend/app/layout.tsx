import type { Metadata, Viewport } from 'next';
import '../styles/atlas-palette.css';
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
import '../styles/atlas-typography.css';
import '../styles/atlas-discovery-layout.css';
import '../styles/atlas-chrome.css';
import '../styles/atlas-actions.css';
import './atlas-motion.css';
import '../public/assets/vendor/phosphor/2.1.1/style.css';
import { AuthProvider } from '@/context/auth-context';
import { UserPreferencesProvider } from '@/context/user-preferences-context';
import { LiveAnnouncerProvider } from '@/context/live-announcer-context';
import { MotionPreferenceProvider } from '@/context/motion-preference-context';
import { AmbientCanvas } from '@/components/layout/ambient-canvas';
import { ShellLayout } from '@/components/layout/shell-layout';
import { UniverseRuntime } from '@/components/layout/universe-runtime';
import { JsonLd } from '@/components/seo/json-ld';
import {
  buildRootMetadata,
  buildWebApplicationJsonLd,
  buildWebSiteJsonLd,
} from '@/lib/seo';
import { resolveSiteOrigin } from '../../shared/site-origin.js';

const siteOrigin = resolveSiteOrigin(
  process.env.PUBLIC_BASE_URL,
  process.env.NEXT_PUBLIC_SITE_URL,
  process.env.RENDER_EXTERNAL_URL,
);

export const metadata: Metadata = {
  ...buildRootMetadata(siteOrigin),
  verification: { google: 'S1pYsR8abbu0k_LLGCiy3OBaROyg3qHZ2jylM-LTqJw' },
  metadataBase: new URL(siteOrigin),
};

export const viewport: Viewport = {
  themeColor: '#121212',
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
};

const MOTION_BOOTSTRAP_SCRIPT = `(function(){try{var k='ambient_motion_disabled',r=localStorage.getItem(k),o=r==='true'||r==='1'?'paused':r==='false'||r==='0'?'running':null,m=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;document.documentElement.dataset.orbitMotion=o||(m?'paused':'running');}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" data-theme="higgsfield" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: MOTION_BOOTSTRAP_SCRIPT }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <JsonLd data={buildWebSiteJsonLd(siteOrigin)} />
        <JsonLd data={buildWebApplicationJsonLd(siteOrigin)} />
      </head>
      <body>
        <MotionPreferenceProvider>
          <LiveAnnouncerProvider>
            <AuthProvider>
              <UserPreferencesProvider>
                <AmbientCanvas />
                <div className="ambient-grain" aria-hidden="true" />
                <ShellLayout>{children}</ShellLayout>
                <UniverseRuntime />
              </UserPreferencesProvider>
            </AuthProvider>
          </LiveAnnouncerProvider>
        </MotionPreferenceProvider>
      </body>
    </html>
  );
}

