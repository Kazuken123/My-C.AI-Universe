import express from 'express';
import { resolveSiteOrigin } from '../../shared/site-origin.js';

const router = express.Router();

const DISCOVERY_CACHE_CONTROL = 'public, max-age=3600';
const DISCOVERY_PATHS = ['/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt'];

const ALLOWED_PUBLIC_API_ROBOTS_PATHS = [
  '/api/characters',
  '/api/stories'
];

const DISALLOWED_ROBOTS_PATHS = [
  '/api/',
  '/admin',
  '/response-lab',
  '/create',
  '/characters/create',
  '/stories/create',
  '/chat$',
  '/chat/',
  '/chat?',
  '/chat.html'
];

const PUBLIC_INDEXABLE_ROUTES = [
  {
    path: '/',
    title: 'Discover',
    description: 'Home directory for exploring featured AI characters, interactive stories, and community creations.'
  },
  {
    path: '/stories',
    title: 'Stories Directory',
    description: 'Explore multi-character interactive story worlds, story arcs, and curated narrative lobbies.'
  }
];

function getDiscoveryOrigin() {
  return resolveSiteOrigin(
    process.env.PUBLIC_BASE_URL,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.RENDER_EXTERNAL_URL
  );
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildRouteUrl(origin, routePath) {
  return routePath === '/' ? `${origin}/` : `${origin}${routePath}`;
}

export function buildRobotsTxt(origin) {
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...ALLOWED_PUBLIC_API_ROBOTS_PATHS.map((routePath) => `Allow: ${routePath}`),
    ...DISALLOWED_ROBOTS_PATHS.map((routePath) => `Disallow: ${routePath}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    ''
  ];
  return lines.join('\n');
}

export function buildSitemapXml(origin) {
  const urlEntries = PUBLIC_INDEXABLE_ROUTES.map(({ path: routePath }) => {
    const loc = escapeXml(buildRouteUrl(origin, routePath));
    return `  <url>\n    <loc>${loc}</loc>\n  </url>`;
  }).join('\n');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    urlEntries,
    '</urlset>',
    ''
  ].join('\n');
}

export function buildLlmsTxt(origin) {
  const publicLinks = PUBLIC_INDEXABLE_ROUTES.map(({ path: routePath, title, description }) => (
    `- [${title}](${buildRouteUrl(origin, routePath)}): ${description}`
  )).join('\n');

  return [
    '# My C.AI Universe — Relational Character Studio',
    '',
    '> Interactive character roleplay directory backed by relational SQL persistence, semantic recall, and multi-variant scene branching.',
    '',
    '## Public Pages',
    publicLinks,
    '',
    '## Discovery',
    `- [Full LLM Reference](${origin}/llms-full.txt): Detailed overview of public routes, capabilities, and crawler guidance.`,
    `- [Sitemap](${origin}/sitemap.xml): XML sitemap of public indexable pages.`,
    ''
  ].join('\n');
}

export function buildLlmsFullTxt(origin) {
  const publicSections = PUBLIC_INDEXABLE_ROUTES.map(({ path: routePath, title, description }) => (
    `### ${title} (\`${routePath}\`)\n- URL: ${buildRouteUrl(origin, routePath)}\n- Summary: ${description}`
  )).join('\n\n');

  return [
    '# My C.AI Universe — Relational Character Studio',
    '',
    '> Interactive character roleplay directory backed by relational SQL persistence, semantic recall, and multi-variant scene branching.',
    '',
    '## Overview',
    'My C.AI Universe is a relational character roleplay studio and interactive story platform. It lets visitors discover community characters and multi-character story worlds, while authenticated users can manage personas, chat with swipeable multi-variant replies, and retain long-term semantic memory across sessions.',
    '',
    '## Core Capabilities',
    '- Relational SQL persistence for characters, story worlds, personas, chat sessions, and message variants.',
    '- Hybrid semantic recall and long-term character memory for consistent roleplay continuity.',
    '- Multi-variant scene branching with swipeable response regeneration.',
    '- Interactive Story Mode with multi-character casts, arcs, and universe lore.',
    '',
    '## Public Routes',
    publicSections,
    '',
    '## Access & Crawler Guidance',
    `- Canonical Origin: ${origin}`,
    `- Sitemap: ${origin}/sitemap.xml`,
    `- Robots Policy: ${origin}/robots.txt`,
    '- The sitemap lists public catalog URLs. Account and saved-chat pages send noindex. See robots.txt for crawl exclusions.',
    ''
  ].join('\n');
}

function sendDiscoveryResponse(res, contentType, body) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', DISCOVERY_CACHE_CONTROL);
  return res.status(200).send(body);
}

router.get('/robots.txt', (_req, res) => {
  const origin = getDiscoveryOrigin();
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildRobotsTxt(origin));
});

router.get('/sitemap.xml', (_req, res) => {
  const origin = getDiscoveryOrigin();
  return sendDiscoveryResponse(res, 'application/xml; charset=utf-8', buildSitemapXml(origin));
});

router.get('/llms.txt', (_req, res) => {
  const origin = getDiscoveryOrigin();
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildLlmsTxt(origin));
});

router.get('/llms-full.txt', (_req, res) => {
  const origin = getDiscoveryOrigin();
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildLlmsFullTxt(origin));
});

router.all(DISCOVERY_PATHS, (_req, res) => {
  res.setHeader('Allow', 'GET, HEAD');
  return res.status(405).json({
    error: { message: 'Method not allowed', code: 405 }
  });
});

export default router;
