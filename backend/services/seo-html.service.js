import fs from 'node:fs';
import path from 'node:path';
import * as cheerio from 'cheerio';
import { config } from '../config/index.js';
import { characterRepository, storyRepository } from '../repositories/index.js';

const SITE_NAME = 'My C.AI Universe';
const DEFAULT_CACHE_TTL_MS = 60_000;
const DEFAULT_MAX_CACHE_ENTRIES = 500;

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function serializeJsonLd(data) {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function truncateText(value, maxLength = 160) {
  const clean = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

export function stripTrailingSlashes(value) {
  const str = String(value ?? '');
  let end = str.length;
  while (end > 0 && str.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return end === str.length ? str : str.slice(0, end);
}

function resolveOrigin(req) {
  const envPublicUrl = String(process.env.PUBLIC_BASE_URL || '').trim();
  if (envPublicUrl) {
    return stripTrailingSlashes(envPublicUrl);
  }
  const host = req && typeof req.get === 'function' ? req.get('host') : '';
  if (host) {
    const protocol = req.protocol || 'http';
    return stripTrailingSlashes(`${protocol}://${host}`);
  }
  return stripTrailingSlashes(config.PUBLIC_BASE_URL || 'http://localhost:3000');
}

function resolveSafePublicImageUrl(rawUrl, origin) {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (/^https?:\/\//i.test(val)) return val;
  if (/^\/(?!\/)/.test(val)) return `${origin}${val}`;
  return '';
}

function normalizeStringList(items, fallback = []) {
  if (Array.isArray(items)) {
    const cleaned = items.map(item => String(item || '').trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
  }
  if (typeof items === 'string' && items.trim()) {
    const cleaned = items.split(',').map(s => s.trim()).filter(Boolean);
    return cleaned.length > 0 ? cleaned : fallback;
  }
  return fallback;
}

function splitParagraphs(text) {
  return String(text || '')
    .split(/\n{2,}/)
    .map(p => p.trim())
    .filter(Boolean);
}

function upsertMeta($, head, attrName, attrValue, content) {
  if (!content) return;
  const selector = `meta[${attrName}="${attrValue}"]`;
  const existing = head.find(selector);
  if (existing.length > 0) {
    existing.first().attr('content', content);
    existing.slice(1).remove();
  } else {
    const meta = $('<meta>');
    meta.attr(attrName, attrValue);
    meta.attr('content', content);
    head.append(meta);
  }
}

function injectHeadMetadata($, { title, description, canonicalUrl, ogType = 'website', imageUrl = '', jsonLd = null }) {
  let head = $('head');
  if (head.length === 0) {
    if ($('html').length === 0) {
      $.root().wrap('<html></html>');
    }
    $('html').prepend('<head></head>');
    head = $('head');
  }

  if (title) {
    const existingTitle = head.find('title');
    if (existingTitle.length > 0) {
      existingTitle.first().text(title);
      existingTitle.slice(1).remove();
    } else {
      head.append($('<title></title>').text(title));
    }
  }

  if (description) {
    upsertMeta($, head, 'name', 'description', description);
  }

  if (canonicalUrl) {
    head.find('link[rel="canonical"]').remove();
    const canonical = $('<link>');
    canonical.attr('rel', 'canonical');
    canonical.attr('href', canonicalUrl);
    head.append(canonical);
  }

  upsertMeta($, head, 'property', 'og:site_name', SITE_NAME);
  upsertMeta($, head, 'property', 'og:type', ogType);
  if (title) upsertMeta($, head, 'property', 'og:title', title);
  if (description) upsertMeta($, head, 'property', 'og:description', description);
  if (canonicalUrl) upsertMeta($, head, 'property', 'og:url', canonicalUrl);
  if (imageUrl) upsertMeta($, head, 'property', 'og:image', imageUrl);

  upsertMeta($, head, 'name', 'twitter:card', imageUrl ? 'summary_large_image' : 'summary');
  if (title) upsertMeta($, head, 'name', 'twitter:title', title);
  if (description) upsertMeta($, head, 'name', 'twitter:description', description);
  if (imageUrl) upsertMeta($, head, 'name', 'twitter:image', imageUrl);

  head.find('script[data-seo-jsonld="true"]').remove();
  if (jsonLd) {
    head.append(`<script type="application/ld+json" data-seo-jsonld="true">${serializeJsonLd(jsonLd)}</script>`);
  }
}

function ensureBody($) {
  let body = $('body');
  if (body.length === 0) {
    if ($('html').length === 0) {
      $.root().wrap('<html></html>');
    }
    $('html').append('<body></body>');
    body = $('body');
  }
  return body;
}

function buildCharacterPreviewHtml(character, origin) {
  const encodedId = encodeURIComponent(character.id);
  const name = escapeHtml(character.name);
  const creator = escapeHtml(character.creator && character.creator !== '@you' ? character.creator : '@community');
  const tagline = escapeHtml(character.tagline || '');
  const greeting = escapeHtml(character.greeting || '');
  const categories = normalizeStringList(character.categories, ['Roleplay']);
  const imageUrl = resolveSafePublicImageUrl(character.avatar, origin);
  const personalityParagraphs = splitParagraphs(character.personality);
  const backgroundParagraphs = splitParagraphs(character.background);
  const chats = Number(character.interactions) || 0;
  const likes = Number(character.likes) || 0;

  const parts = [
    '<section data-ssr-seo-preview="character" aria-label="Character profile overview">',
    '<nav aria-label="Breadcrumb"><a href="/characters">Back to Character Catalog</a></nav>',
    '<article>',
    imageUrl ? `<img src="${escapeHtml(imageUrl)}" alt="${name} portrait" />` : '',
    `<h1>${name}</h1>`,
    `<p>Authored by ${creator}</p>`,
    tagline ? `<p>${tagline}</p>` : '',
    `<ul>${categories.map(cat => `<li>${escapeHtml(cat)}</li>`).join('')}</ul>`,
    `<p>${chats} chats · ${likes} likes</p>`,
    `<p><a href="/chat/${encodedId}">Open chat</a></p>`,
    greeting ? `<section><h2>Opening greeting</h2><blockquote>${greeting}</blockquote></section>` : '',
    (personalityParagraphs.length > 0 || backgroundParagraphs.length > 0)
      ? `<section><h2>Personality and background</h2>${[...personalityParagraphs, ...backgroundParagraphs]
          .map(p => `<p>${escapeHtml(p)}</p>`)
          .join('')}</section>`
      : '',
    '</article>',
    '</section>'
  ];

  return parts.filter(Boolean).join('');
}

function buildStoryPreviewHtml(story, origin) {
  const title = escapeHtml(story.title);
  const creator = escapeHtml(story.creator && story.creator !== '@you' ? story.creator : '@community');
  const tagline = escapeHtml(story.tagline || '');
  const premiseParagraphs = splitParagraphs(story.worldPremise);
  const genreTags = normalizeStringList(story.genreTags, ['Roleplay']);
  const coverUrl = resolveSafePublicImageUrl(story.coverImage, origin);
  const cast = Array.isArray(story.cast) ? story.cast : [];

  const parts = [
    '<section data-ssr-seo-preview="story" aria-label="Story world overview">',
    '<nav aria-label="Breadcrumb"><a href="/stories">Back to Story Worlds</a></nav>',
    '<article>',
    coverUrl ? `<img src="${escapeHtml(coverUrl)}" alt="${title} cover" />` : '',
    `<h1>${title}</h1>`,
    `<p>Authored by ${creator}</p>`,
    tagline ? `<p>${tagline}</p>` : '',
    `<ul>${genreTags.map(tag => `<li>${escapeHtml(tag)}</li>`).join('')}</ul>`,
    premiseParagraphs.length > 0
      ? `<section><h2>World premise</h2>${premiseParagraphs.map(p => `<p>${escapeHtml(p)}</p>`).join('')}</section>`
      : '',
    cast.length > 0
      ? `<section><h2>Cast</h2><ul>${cast
          .map(member => `<li>${escapeHtml(member.name)}${member.roleTier ? ` (${escapeHtml(member.roleTier)})` : ''}</li>`)
          .join('')}</ul></section>`
      : '',
    '</article>',
    '</section>'
  ];

  return parts.filter(Boolean).join('');
}

function buildDirectoryPreviewHtml(kind, items) {
  const isCharacter = kind === 'characters';
  const heading = isCharacter ? 'Character Directory' : 'Story Worlds Directory';
  const listItems = items
    .map((item) => {
      const id = encodeURIComponent(item.id);
      const label = escapeHtml(isCharacter ? item.name : item.title);
      const summary = escapeHtml(truncateText(item.tagline || '', 120));
      const href = isCharacter ? `/characters/${id}` : `/stories/${id}`;
      return `<li><a href="${href}">${label}</a>${summary ? ` — <span>${summary}</span>` : ''}</li>`;
    })
    .join('');

  return `<nav data-ssr-seo-preview="directory" aria-label="${heading}"><h2>${heading}</h2><ul>${listItems}</ul></nav>`;
}

export class SeoHtmlService {
  constructor({
    charRepo = characterRepository,
    storyRepo = storyRepository,
    ttlMs = DEFAULT_CACHE_TTL_MS,
    maxEntries = DEFAULT_MAX_CACHE_ENTRIES
  } = {}) {
    this.charRepo = charRepo;
    this.storyRepo = storyRepo;
    this.ttlMs = Math.max(0, Number(ttlMs) || 0);
    this.maxEntries = Math.max(10, Number(maxEntries) || DEFAULT_MAX_CACHE_ENTRIES);
    this.cache = new Map();
  }

  #getCached(key) {
    if (this.ttlMs <= 0) return null;
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }
    return entry.html;
  }

  #setCached(key, html) {
    if (this.ttlMs <= 0) return;
    if (this.cache.size >= this.maxEntries && !this.cache.has(key)) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }
    this.cache.set(key, {
      html,
      expiresAt: Date.now() + this.ttlMs
    });
  }

  invalidateCharacter(id = null) {
    for (const key of this.cache.keys()) {
      if (key.startsWith('characters-dir:')) {
        this.cache.delete(key);
      } else if (id && key.startsWith(`character:${id}:`)) {
        this.cache.delete(key);
      } else if (!id && key.startsWith('character:')) {
        this.cache.delete(key);
      }
    }
  }

  invalidateStory(id = null) {
    for (const key of this.cache.keys()) {
      if (key.startsWith('stories-dir:')) {
        this.cache.delete(key);
      } else if (id && key.startsWith(`story:${id}:`)) {
        this.cache.delete(key);
      } else if (!id && key.startsWith('story:')) {
        this.cache.delete(key);
      }
    }
  }

  clearCache() {
    this.cache.clear();
  }

  #readFirstExistingTemplate(staticWebDir, candidates) {
    if (!staticWebDir) return null;
    for (const rel of candidates) {
      const fullPath = path.join(staticWebDir, rel);
      if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
        return {
          path: fullPath,
          html: fs.readFileSync(fullPath, 'utf8')
        };
      }
    }
    return null;
  }

  async renderCharacterProfile(staticWebDir, characterId, req) {
    const cleanId = String(characterId || '').trim();
    if (!cleanId) return { status: 404, html: null };

    const origin = resolveOrigin(req);
    const cacheKey = `character:${cleanId}:${staticWebDir}:${origin}`;
    const cached = this.#getCached(cacheKey);
    if (cached) {
      return { status: 200, html: cached, cached: true };
    }

    const character = await this.charRepo.findById(cleanId);
    if (!character) {
      return { status: 404, html: null };
    }

    const template = this.#readFirstExistingTemplate(staticWebDir, [
      path.join('characters', '_shell.html'),
      path.join('characters', '_shell', 'index.html'),
      'characters.html',
      path.join('characters', 'index.html'),
      'index.html'
    ]);
    if (!template) {
      return { status: 404, html: null };
    }

    const $ = cheerio.load(template.html);
    const canonicalUrl = `${origin}/characters/${encodeURIComponent(character.id)}`;
    const title = `${character.name} — ${SITE_NAME}`;
    const description = truncateText(
      [character.tagline, character.personality, character.greeting].filter(Boolean).join(' — '),
      160
    ) || `Chat with ${character.name} on ${SITE_NAME}.`;
    const imageUrl = resolveSafePublicImageUrl(character.avatar, origin);
    const creatorLabel = character.creator && character.creator !== '@you' ? character.creator : '@community';

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Person',
      name: character.name,
      description,
      url: canonicalUrl,
      ...(imageUrl ? { image: imageUrl } : {}),
      creator: {
        '@type': 'Person',
        name: creatorLabel
      },
      interactionStatistic: [
        {
          '@type': 'InteractionCounter',
          interactionType: 'https://schema.org/CommentAction',
          userInteractionCount: Number(character.interactions) || 0
        },
        {
          '@type': 'InteractionCounter',
          interactionType: 'https://schema.org/LikeAction',
          userInteractionCount: Number(character.likes) || 0
        }
      ]
    };

    injectHeadMetadata($, {
      title,
      description,
      canonicalUrl,
      ogType: 'profile',
      imageUrl,
      jsonLd
    });

    const body = ensureBody($);
    body.find('[data-ssr-seo-preview]').remove();
    body.append(buildCharacterPreviewHtml(character, origin));

    const html = $.html();
    this.#setCached(cacheKey, html);
    return { status: 200, html, cached: false };
  }

  async renderStoryPage(staticWebDir, storyId, req) {
    const cleanId = String(storyId || '').trim();
    if (!cleanId) return { status: 404, html: null };

    const origin = resolveOrigin(req);
    const cacheKey = `story:${cleanId}:${staticWebDir}:${origin}`;
    const cached = this.#getCached(cacheKey);
    if (cached) {
      return { status: 200, html: cached, cached: true };
    }

    const story = await this.storyRepo.findById(cleanId);
    if (!story) {
      return { status: 404, html: null };
    }

    // Enforce public visibility: draft/private stories must return 404 to unauthenticated visitors and crawlers.
    if (story.visibility !== 'public') {
      if (req?.user && typeof story.canModify === 'function' && story.canModify(req.user)) {
        const template = this.#readFirstExistingTemplate(staticWebDir, [
          path.join('stories', '_shell.html'),
          path.join('stories', '_shell', 'index.html'),
          'stories.html',
          path.join('stories', 'index.html')
        ]);
        if (!template) return { status: 404, html: null };
        return { status: 200, html: template.html, cached: false, privateDraft: true };
      }
      return { status: 404, html: null };
    }

    const template = this.#readFirstExistingTemplate(staticWebDir, [
      path.join('stories', '_shell.html'),
      path.join('stories', '_shell', 'index.html'),
      'stories.html',
      path.join('stories', 'index.html'),
      'index.html'
    ]);
    if (!template) {
      return { status: 404, html: null };
    }

    const $ = cheerio.load(template.html);
    const canonicalUrl = `${origin}/stories/${encodeURIComponent(story.id)}`;
    const title = `${story.title} — Story World · ${SITE_NAME}`;
    const description = truncateText(
      [story.tagline, story.worldPremise].filter(Boolean).join(' — '),
      160
    ) || `Explore the ${story.title} interactive story world on ${SITE_NAME}.`;
    const imageUrl = resolveSafePublicImageUrl(story.coverImage, origin);
    const creatorLabel = story.creator && story.creator !== '@you' ? story.creator : '@community';
    const genres = normalizeStringList(story.genreTags, ['Roleplay']);
    const castNames = Array.isArray(story.cast) ? story.cast.map(c => c.name).filter(Boolean) : [];

    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'CreativeWork',
      name: story.title,
      description,
      url: canonicalUrl,
      genre: genres,
      ...(imageUrl ? { image: imageUrl } : {}),
      author: {
        '@type': 'Person',
        name: creatorLabel
      },
      ...(castNames.length > 0
        ? {
            character: castNames.map(name => ({
              '@type': 'Person',
              name
            }))
          }
        : {})
    };

    injectHeadMetadata($, {
      title,
      description,
      canonicalUrl,
      ogType: 'article',
      imageUrl,
      jsonLd
    });

    const body = ensureBody($);
    body.find('[data-ssr-seo-preview]').remove();
    body.append(buildStoryPreviewHtml(story, origin));

    const html = $.html();
    this.#setCached(cacheKey, html);
    return { status: 200, html, cached: false };
  }

  async renderCharactersDirectory(staticWebDir, req) {
    const origin = resolveOrigin(req);
    const cacheKey = `characters-dir:${staticWebDir}:${origin}`;
    const cached = this.#getCached(cacheKey);
    if (cached) {
      return { status: 200, html: cached, cached: true };
    }

    const template = this.#readFirstExistingTemplate(staticWebDir, [
      'characters.html',
      path.join('characters', 'index.html')
    ]);
    if (!template) {
      return { status: 404, html: null };
    }

    const characters = await this.charRepo.findAllFiltered({ limit: 200 });
    const $ = cheerio.load(template.html);
    const canonicalUrl = `${origin}/characters`;

    injectHeadMetadata($, {
      title: `Character Catalog · ${SITE_NAME}`,
      description: 'Explore autonomous canon characters and personas in My C.AI Universe.',
      canonicalUrl,
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `Character Catalog · ${SITE_NAME}`,
        url: canonicalUrl,
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: characters.map((char, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: char.name,
            url: `${origin}/characters/${encodeURIComponent(char.id)}`
          }))
        }
      }
    });

    const body = ensureBody($);
    body.find('[data-ssr-seo-preview]').remove();
    body.append(buildDirectoryPreviewHtml('characters', characters));

    const html = $.html();
    this.#setCached(cacheKey, html);
    return { status: 200, html, cached: false };
  }

  async renderStoriesDirectory(staticWebDir, req) {
    const origin = resolveOrigin(req);
    const cacheKey = `stories-dir:${staticWebDir}:${origin}`;
    const cached = this.#getCached(cacheKey);
    if (cached) {
      return { status: 200, html: cached, cached: true };
    }

    const template = this.#readFirstExistingTemplate(staticWebDir, [
      'stories.html',
      path.join('stories', 'index.html')
    ]);
    if (!template) {
      return { status: 404, html: null };
    }

    const stories = await this.storyRepo.findAllFiltered({
      mine: false,
      viewerUserId: null,
      isAdmin: false
    });
    const $ = cheerio.load(template.html);
    const canonicalUrl = `${origin}/stories`;

    injectHeadMetadata($, {
      title: `Story Worlds · ${SITE_NAME}`,
      description:
        'Explore Wiki Universes with custom canon overrides and Original Story worlds powered by an autonomous ensemble Story Director.',
      canonicalUrl,
      ogType: 'website',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `Story Worlds · ${SITE_NAME}`,
        url: canonicalUrl,
        mainEntity: {
          '@type': 'ItemList',
          itemListElement: stories.map((story, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: story.title,
            url: `${origin}/stories/${encodeURIComponent(story.id)}`
          }))
        }
      }
    });

    const body = ensureBody($);
    body.find('[data-ssr-seo-preview]').remove();
    body.append(buildDirectoryPreviewHtml('stories', stories));

    const html = $.html();
    this.#setCached(cacheKey, html);
    return { status: 200, html, cached: false };
  }
}

export const seoHtmlService = new SeoHtmlService();
