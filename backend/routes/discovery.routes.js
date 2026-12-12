import express from 'express';
import { config } from '../config/index.js';

const router = express.Router();

const DEFAULT_PUBLIC_BASE_URL = 'http://localhost:3000';
const DISCOVERY_CACHE_CONTROL = 'public, max-age=3600';
const DISCOVERY_PATHS = ['/robots.txt', '/sitemap.xml', '/llms.txt', '/llms-full.txt'];

const DISALLOWED_ROBOTS_PATHS = [
  '/api/',
  '/admin',
  '/response-lab',
  '/auth',
  '/reset-password',
  '/profile',
  '/profile-setup',
  '/personas',
  '/chats',
  '/create',
  '/characters/create',
  '/stories/create',
  '/chat'
];

const PUBLIC_INDEXABLE_ROUTES = [
  {
    path: '/',
    title: 'Discover',
    description: 'Home directory for exploring featured AI characters, interactive stories, and community creations.'
  },
  {
    path: '/characters',
    title: 'Characters Directory',
    description: 'Browse and filter relational AI characters available for roleplay and scene branching.'
  },
  {
    path: '/stories',
    title: 'Stories Directory',
    description: 'Explore multi-character interactive story worlds, story arcs, and curated narrative lobbies.'
  }
];

function parseValidOrigin(candidate) {
  const raw = String(candidate || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function resolveSiteOrigin(req, configuredBaseUrl = config.PUBLIC_BASE_URL) {
  const configuredOrigin = parseValidOrigin(configuredBaseUrl);
  if (configuredOrigin && configuredOrigin !== DEFAULT_PUBLIC_BASE_URL) {
    return configuredOrigin;
  }

  const forwardedProto = String(req?.get?.('x-forwarded-proto') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const protocol = (forwardedProto === 'http' || forwardedProto === 'https')
    ? forwardedProto
    : (req?.protocol === 'https' ? 'https' : 'http');
  const host = String(req?.get?.('host') || '').trim();

  if (host && !/[\r\n\s/@]/.test(host)) {
    const requestOrigin = parseValidOrigin(`${protocol}://${host}`);
    if (requestOrigin) return requestOrigin;
  }

  return configuredOrigin || DEFAULT_PUBLIC_BASE_URL;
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
    '- Private, authenticated, creation, and administrative routes (such as `/api/`, `/admin`, `/response-lab`, `/auth`, `/profile`, `/personas`, `/chats`, `/chat`, and creation studios) are disallowed for crawlers.',
    ''
  ].join('\n');
}

function sendDiscoveryResponse(res, contentType, body) {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', DISCOVERY_CACHE_CONTROL);
  return res.status(200).send(body);
}

router.get('/robots.txt', (req, res) => {
  const origin = resolveSiteOrigin(req);
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildRobotsTxt(origin));
});

router.get('/sitemap.xml', (req, res) => {
  const origin = resolveSiteOrigin(req);
  return sendDiscoveryResponse(res, 'application/xml; charset=utf-8', buildSitemapXml(origin));
});

router.get('/llms.txt', (req, res) => {
  const origin = resolveSiteOrigin(req);
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildLlmsTxt(origin));
});

router.get('/llms-full.txt', (req, res) => {
  const origin = resolveSiteOrigin(req);
  return sendDiscoveryResponse(res, 'text/plain; charset=utf-8', buildLlmsFullTxt(origin));
});

router.all(DISCOVERY_PATHS, (_req, res) => {
  res.setHeader('Allow', 'GET, HEAD');
  return res.status(405).json({
    error: { message: 'Method not allowed', code: 405 }
  });
});

export default router;
