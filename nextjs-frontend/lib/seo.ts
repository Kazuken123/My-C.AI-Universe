import type { Metadata } from 'next';

export const DEFAULT_SITE_URL = 'https://my-c-ai-universe.onrender.com';
export const SITE_NAME = 'My C.AI Universe';
export const DEFAULT_TITLE = 'My C.AI Universe — AI Character Roleplay & Interactive Story Worlds';
export const DEFAULT_DESCRIPTION =
  'Chat with AI characters, explore interactive story worlds, create custom personas, and shape branching roleplay adventures in My C.AI Universe.';
export const DEFAULT_OG_IMAGE_PATH = '/images/og-cover.png';
export const DEFAULT_OG_IMAGE_WIDTH = 1200;
export const DEFAULT_OG_IMAGE_HEIGHT = 630;
export const DEFAULT_OG_IMAGE_ALT =
  'My C.AI Universe — AI Character Roleplay and Interactive Story Worlds';

export const PROHIBITED_JARGON_TERMS = [
  'relational sql persistence',
  'relational character studio',
  'semantic vector recall',
  'semantic recall',
  'hybrid two-tier story director',
  'multi-variant scene branching',
] as const;

export interface PageMetadataOptions {
  title: string;
  description: string;
  path: string;
  noIndex?: boolean;
  ogImage?: string;
  ogImageAlt?: string;
  ogType?: 'website' | 'article';
  useExactTitle?: boolean;
}

export interface CollectionPageJsonLdOptions {
  name: string;
  description: string;
  path: string;
  siteUrl?: string;
}

export function getSiteUrl(envUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL): URL {
  const candidate = (envUrl ?? '').trim();
  if (!candidate) {
    return new URL(DEFAULT_SITE_URL);
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return new URL(DEFAULT_SITE_URL);
    }
    return new URL(parsed.origin);
  } catch {
    return new URL(DEFAULT_SITE_URL);
  }
}

export function normalizePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed || trimmed === '/') {
    return '/';
  }
  const withLeadingSlash = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return withLeadingSlash.replace(/\/+$/, '') || '/';
}

export function resolveCanonicalUrl(
  path: string,
  envUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): string {
  const origin = getSiteUrl(envUrl).origin;
  const normalized = normalizePath(path);
  return normalized === '/' ? `${origin}/` : `${origin}${normalized}`;
}

export function buildRootMetadata(
  envUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): Metadata {
  const metadataBase = getSiteUrl(envUrl);

  return {
    metadataBase,
    title: DEFAULT_TITLE,
    description: DEFAULT_DESCRIPTION,
    applicationName: SITE_NAME,
    alternates: {
      canonical: '/',
    },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      locale: 'en_US',
      title: DEFAULT_TITLE,
      description: DEFAULT_DESCRIPTION,
      url: '/',
      images: [
        {
          url: DEFAULT_OG_IMAGE_PATH,
          width: DEFAULT_OG_IMAGE_WIDTH,
          height: DEFAULT_OG_IMAGE_HEIGHT,
          alt: DEFAULT_OG_IMAGE_ALT,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: DEFAULT_TITLE,
      description: DEFAULT_DESCRIPTION,
      images: [DEFAULT_OG_IMAGE_PATH],
    },
    robots: {
      index: true,
      follow: true,
    },
    icons: {
      icon: '/favicon.svg',
      apple: '/apple-touch-icon.png',
    },
    manifest: '/site.webmanifest',
  };
}

export function buildPageMetadata(options: PageMetadataOptions): Metadata {
  const fullTitle = options.useExactTitle ? options.title : `${options.title} · ${SITE_NAME}`;
  const canonicalPath = normalizePath(options.path);
  const imageUrl = options.ogImage ?? DEFAULT_OG_IMAGE_PATH;
  const imageAlt = options.ogImageAlt ?? DEFAULT_OG_IMAGE_ALT;

  return {
    title: fullTitle,
    description: options.description,
    alternates: {
      canonical: canonicalPath,
    },
    openGraph: {
      type: options.ogType ?? 'website',
      siteName: SITE_NAME,
      locale: 'en_US',
      title: fullTitle,
      description: options.description,
      url: canonicalPath,
      images: [
        {
          url: imageUrl,
          width: DEFAULT_OG_IMAGE_WIDTH,
          height: DEFAULT_OG_IMAGE_HEIGHT,
          alt: imageAlt,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description: options.description,
      images: [imageUrl],
    },
    robots: options.noIndex
      ? { index: false, follow: false }
      : { index: true, follow: true },
  };
}

export function serializeJsonLd(data: Record<string, unknown> | Record<string, unknown>[]): string {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function buildWebSiteJsonLd(
  envUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): Record<string, unknown> {
  const origin = getSiteUrl(envUrl).origin;

  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${origin}/`,
    description: DEFAULT_DESCRIPTION,
  };
}

export function buildWebApplicationJsonLd(
  envUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): Record<string, unknown> {
  const origin = getSiteUrl(envUrl).origin;

  return {
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: SITE_NAME,
    url: `${origin}/`,
    description: DEFAULT_DESCRIPTION,
    applicationCategory: 'EntertainmentApplication',
    operatingSystem: 'Web',
    image: `${origin}${DEFAULT_OG_IMAGE_PATH}`,
  };
}

export function buildCollectionPageJsonLd(
  options: CollectionPageJsonLdOptions,
): Record<string, unknown> {
  const origin = getSiteUrl(options.siteUrl).origin;

  return {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: options.name,
    description: options.description,
    url: resolveCanonicalUrl(options.path, options.siteUrl),
    isPartOf: {
      '@type': 'WebSite',
      name: SITE_NAME,
      url: `${origin}/`,
    },
  };
}
