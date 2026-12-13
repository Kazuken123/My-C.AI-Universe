import * as cheerio from 'cheerio';
import { config } from '../config/index.js';
import { aiGateway } from '../ai/index.js';
import { ValidationError, AIError } from '../core/errors.js';
import { wikiScraperService } from './wiki.service.js';
import {
  ALLOWED_LORE_CATEGORIES,
  ALLOWED_OVERRIDE_TYPES,
  ALLOWED_ROLE_TIERS
} from '../models/Story.js';
import { isSafeImageRef } from '../../shared/domain/image-ref.js';

const BROWSER_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const META_TITLE_PREFIXES = ['Category:', 'File:', 'Template:', 'User:', 'Talk:', 'Special:', 'MediaWiki:', 'Module:', 'Help:', 'List of '];

const CAST_CATEGORIES = ['Category:Characters', 'Category:Main_Characters', 'Category:Cast'];
const ARC_CATEGORIES = ['Category:Story_Arcs', 'Category:Arcs', 'Category:Plot'];
const LORE_CATEGORIES = ['Category:Locations', 'Category:Factions', 'Category:Organizations', 'Category:Groups'];

const COMPILE_UNIVERSE_SCHEMA = {
  type: 'object',
  required: ['title', 'tagline', 'genreTags', 'worldPremise', 'worldRules', 'toneStyle', 'arcs', 'eventDeck', 'startingHooks', 'cast', 'lorebooks'],
  properties: {
    title: { type: 'string' },
    tagline: { type: 'string' },
    genreTags: { type: 'array', items: { type: 'string' } },
    worldPremise: { type: 'string' },
    worldRules: { type: 'string' },
    toneStyle: { type: 'string' },
    arcs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'summary', 'startingScene', 'canonMilestones', 'activeCastNames'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          startingScene: { type: 'string' },
          canonMilestones: { type: 'array', items: { type: 'string' } },
          activeCastNames: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    eventDeck: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'description', 'triggerHint', 'weight'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          triggerHint: { type: 'string' },
          weight: { type: 'integer' }
        }
      }
    },
    startingHooks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'summary', 'openingScene', 'activeCastNames'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          openingScene: { type: 'string' },
          activeCastNames: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    cast: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'roleTier', 'appearance', 'personality', 'motivation', 'frictionTrigger', 'speechStyle', 'canonArcIntro', 'keywords', 'isPlayableCanon'],
        properties: {
          name: { type: 'string' },
          roleTier: { type: 'string', enum: ['lead', 'supporting', 'antagonist', 'minor'] },
          appearance: { type: 'string' },
          personality: { type: 'string' },
          motivation: { type: 'string' },
          frictionTrigger: { type: 'string' },
          speechStyle: { type: 'string' },
          canonArcIntro: { type: 'string' },
          keywords: { type: 'array', items: { type: 'string' } },
          isPlayableCanon: { type: 'boolean' }
        }
      }
    },
    lorebooks: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'category', 'keywords', 'content', 'priority', 'cooldownTurns', 'arcScope'],
        properties: {
          title: { type: 'string' },
          category: { type: 'string', enum: ['location', 'faction', 'rule', 'event', 'arc', 'item', 'lore'] },
          keywords: { type: 'array', items: { type: 'string' } },
          content: { type: 'string' },
          priority: { type: 'integer' },
          cooldownTurns: { type: 'integer' },
          arcScope: { type: 'string' }
        }
      }
    }
  }
};

const APPLY_OVERRIDES_SCHEMA = {
  type: 'object',
  required: ['worldPremise', 'worldRules', 'arcs', 'castUpdates', 'loreUpdates', 'eventDeck', 'summary'],
  properties: {
    worldPremise: { type: 'string' },
    worldRules: { type: 'string' },
    arcs: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'summary', 'startingScene', 'canonMilestones', 'activeCastNames'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          summary: { type: 'string' },
          startingScene: { type: 'string' },
          canonMilestones: { type: 'array', items: { type: 'string' } },
          activeCastNames: { type: 'array', items: { type: 'string' } }
        }
      }
    },
    castUpdates: {
      type: 'array',
      items: {
        type: 'object',
        required: ['name', 'motivation', 'frictionTrigger', 'canonArcIntro'],
        properties: {
          name: { type: 'string' },
          motivation: { type: 'string' },
          frictionTrigger: { type: 'string' },
          canonArcIntro: { type: 'string' }
        }
      }
    },
    loreUpdates: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' }
        }
      }
    },
    eventDeck: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'title', 'description', 'triggerHint', 'weight'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          triggerHint: { type: 'string' },
          weight: { type: 'integer' }
        }
      }
    },
    summary: { type: 'string' }
  }
};

const ASSIST_SCHEMAS = {
  premise: {
    type: 'object',
    required: ['premise'],
    properties: {
      premise: {
        type: 'object',
        required: ['title', 'tagline', 'worldPremise', 'worldRules', 'toneStyle', 'genreTags'],
        properties: {
          title: { type: 'string' },
          tagline: { type: 'string' },
          worldPremise: { type: 'string' },
          worldRules: { type: 'string' },
          toneStyle: { type: 'string' },
          genreTags: { type: 'array', items: { type: 'string' } }
        }
      }
    }
  },
  cast: {
    type: 'object',
    required: ['cast'],
    properties: {
      cast: {
        type: 'array',
        items: {
          type: 'object',
          required: ['name', 'roleTier', 'appearance', 'personality', 'motivation', 'frictionTrigger', 'speechStyle', 'keywords', 'isPlayableCanon'],
          properties: {
            name: { type: 'string' },
            roleTier: { type: 'string', enum: ['lead', 'supporting', 'antagonist', 'minor'] },
            appearance: { type: 'string' },
            personality: { type: 'string' },
            motivation: { type: 'string' },
            frictionTrigger: { type: 'string' },
            speechStyle: { type: 'string' },
            keywords: { type: 'array', items: { type: 'string' } },
            isPlayableCanon: { type: 'boolean' }
          }
        }
      }
    }
  },
  lore: {
    type: 'object',
    required: ['lorebooks'],
    properties: {
      lorebooks: {
        type: 'array',
        items: {
          type: 'object',
          required: ['title', 'category', 'keywords', 'content', 'priority', 'cooldownTurns', 'arcScope'],
          properties: {
            title: { type: 'string' },
            category: { type: 'string', enum: ['location', 'faction', 'rule', 'event', 'arc', 'item', 'lore'] },
            keywords: { type: 'array', items: { type: 'string' } },
            content: { type: 'string' },
            priority: { type: 'integer' },
            cooldownTurns: { type: 'integer' },
            arcScope: { type: 'string' }
          }
        }
      },
      eventDeck: {
        type: 'array',
        items: {
          type: 'object',
          required: ['title', 'description'],
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            triggerHint: { type: 'string' },
            weight: { type: 'integer' }
          }
        }
      }
    }
  },
  opening: {
    type: 'object',
    required: ['startingHooks'],
    properties: {
      startingHooks: {
        type: 'array',
        items: {
          type: 'object',
          required: ['title', 'summary', 'openingScene', 'activeCastNames'],
          properties: {
            title: { type: 'string' },
            summary: { type: 'string' },
            openingScene: { type: 'string' },
            activeCastNames: { type: 'array', items: { type: 'string' } }
          }
        }
      }
    }
  }
};

function normalizeTitleKey(title) {
  return String(title || '').trim().replace(/_/g, ' ').toLowerCase();
}

function isValidCandidateTitle(title) {
  const clean = String(title || '').trim();
  if (!clean || clean.length > 140) return false;
  return !META_TITLE_PREFIXES.some(prefix => clean.toLowerCase().startsWith(prefix.toLowerCase()));
}

function extractEntryPageTitle(urlObj) {
  let raw = '';
  if (urlObj.pathname.startsWith('/wiki/')) {
    raw = decodeURIComponent(urlObj.pathname.slice(6));
  } else if (urlObj.searchParams.get('title')) {
    raw = urlObj.searchParams.get('title');
  } else if (urlObj.pathname && urlObj.pathname !== '/') {
    raw = decodeURIComponent(urlObj.pathname.replace(/^\//, ''));
  }
  const clean = raw.split('#')[0].replace(/_/g, ' ').trim();
  if (!clean || /^main page$/i.test(clean)) return '';
  return clean;
}

function stripWikiHtml(html, maxChars = 4000) {
  if (!html) return '';
  const $ = cheerio.load(html);
  $('script, style, nav, footer, .navbox, .catlinks, .wds-global-navigation, .wds-community-header, .reference').remove();
  return $.text().replace(/\[\d+\]/g, '').replace(/\s+/g, ' ').trim().slice(0, maxChars);
}

async function runWithConcurrency(items, limit, worker) {
  const safeLimit = Math.max(1, Number(limit) || 1);
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runNext() {
    while (nextIndex < items.length) {
      const idx = nextIndex++;
      results[idx] = await worker(items[idx], idx);
    }
  }

  const workers = Array.from({ length: Math.min(safeLimit, items.length) }, () => runNext());
  await Promise.all(workers);
  return results;
}

/**
 * WikiUniverseService
 * Deep module encapsulating 3-tier MediaWiki universe discovery, bounded SSE compilation,
 * AI ripple-effect canon override propagation, and Original Story step assistance.
 */
export class WikiUniverseService {
  constructor({
    wikiService = wikiScraperService,
    aiGateway: gateway = aiGateway
  } = {}) {
    this.wikiService = wikiService;
    this.aiGateway = gateway;
  }

  #getApiBases(urlObj) {
    if (typeof this.wikiService.getMediaWikiApiBases === 'function') {
      return this.wikiService.getMediaWikiApiBases(urlObj);
    }
    const hostname = urlObj.hostname.toLowerCase();
    if (hostname.endsWith('.wikipedia.org') || hostname.endsWith('.miraheze.org')) {
      return [`${urlObj.origin}/w/api.php`, `${urlObj.origin}/api.php`];
    }
    return [`${urlObj.origin}/api.php`, `${urlObj.origin}/w/api.php`];
  }

  async #fetchMediaWikiJson(urlObj, params, signal) {
    const bases = this.#getApiBases(urlObj);
    const qs = new URLSearchParams({ format: 'json', ...params }).toString();

    for (const base of bases) {
      try {
        const text = await this.wikiService.fetchSafeText(
          `${base}?${qs}`,
          { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
          signal
        );
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object') {
          return parsed;
        }
      } catch (err) {
        if (err instanceof ValidationError || err?.name === 'AbortError' || signal?.aborted) throw err;
      }
    }
    return null;
  }

  async #enrichCandidateTitles(urlObj, titles, signal) {
    const map = new Map();
    const cleanTitles = [...new Set(titles.map(t => String(t || '').trim()).filter(Boolean))];
    for (let i = 0; i < cleanTitles.length; i += 20) {
      if (signal?.aborted) break;
      const chunk = cleanTitles.slice(i, i + 20);
      const data = await this.#fetchMediaWikiJson(
        urlObj,
        {
          action: 'query',
          prop: 'pageimages|extracts',
          exintro: '1',
          explaintext: '1',
          exsentences: '2',
          piprop: 'thumbnail',
          pithumbsize: '320',
          redirects: '1',
          titles: chunk.join('|')
        },
        signal
      );
      const pages = Object.values(data?.query?.pages || {});
      for (const page of pages) {
        if (!page?.title) continue;
        map.set(normalizeTitleKey(page.title), {
          avatar: page.thumbnail?.source || '',
          summary: String(page.extract || '').replace(/\s+/g, ' ').trim().slice(0, 240)
        });
      }
    }
    return map;
  }

  async #fetchCategoryTitles(urlObj, categories, maxItems, signal) {
    const seen = new Set();
    const titles = [];
    for (const cmtitle of categories) {
      if (signal?.aborted || titles.length >= maxItems) break;
      const data = await this.#fetchMediaWikiJson(
        urlObj,
        {
          action: 'query',
          list: 'categorymembers',
          cmtitle,
          cmtype: 'page',
          cmlimit: '30'
        },
        signal
      );
      const members = data?.query?.categorymembers || [];
      for (const m of members) {
        const title = String(m?.title || '').trim();
        if (!isValidCandidateTitle(title)) continue;
        const key = normalizeTitleKey(title);
        if (seen.has(key)) continue;
        seen.add(key);
        titles.push(title);
        if (titles.length >= maxItems) break;
      }
    }
    return titles;
  }

  async #discoverFromHubPages(urlObj, entryPageTitle, signal) {
    const candidateHubs = [...new Set([entryPageTitle, 'Characters', 'List_of_Characters', 'Main_Page'].filter(Boolean))];
    const castTitles = [];
    const arcTitles = [];
    const loreTitles = [];
    const seen = new Set();

    const pushUnique = (targetArr, maxLen, title) => {
      if (targetArr.length >= maxLen) return;
      if (!isValidCandidateTitle(title)) return;
      const key = normalizeTitleKey(title);
      if (seen.has(key)) return;
      seen.add(key);
      targetArr.push(title.trim());
    };

    for (const hub of candidateHubs) {
      if (signal?.aborted) break;
      const parsed = await this.#fetchMediaWikiJson(
        urlObj,
        {
          action: 'parse',
          page: hub.replace(/\s+/g, '_'),
          prop: 'links|sections|text|displaytitle|images'
        },
        signal
      );
      const parseObj = parsed?.parse;
      if (!parseObj) continue;

      const html = parseObj.text?.['*'] || '';
      if (html) {
        const $ = cheerio.load(html);
        let currentBucket = 'cast';
        $('h2, h3, a').each((_, el) => {
          const tag = el.tagName?.toLowerCase();
          if (tag === 'h2' || tag === 'h3') {
            const heading = $(el).text().toLowerCase();
            if (/arc|story|plot|episode|chapter/.test(heading)) currentBucket = 'arc';
            else if (/location|place|world|faction|org|group|lore|item/.test(heading)) currentBucket = 'lore';
            else if (/char|cast|protagonist|antagonist|hero|idol/.test(heading)) currentBucket = 'cast';
            return;
          }
          const href = $(el).attr('href') || '';
          const linkTitle = $(el).attr('title') || $(el).text().trim();
          if (!href.includes('/wiki/') && !$(el).attr('title')) return;
          if (currentBucket === 'arc') pushUnique(arcTitles, config.WIKI_MAX_ARCS || 10, linkTitle);
          else if (currentBucket === 'lore') pushUnique(loreTitles, config.WIKI_MAX_LORE_DISCOVER || 12, linkTitle);
          else pushUnique(castTitles, config.WIKI_MAX_CAST_DISCOVER || 24, linkTitle);
        });
      }

      if (castTitles.length + arcTitles.length + loreTitles.length < 3 && Array.isArray(parseObj.links)) {
        for (const link of parseObj.links) {
          if (link?.ns !== 0 || !link?.['*']) continue;
          const title = String(link['*']).trim();
          if (/arc|saga|chapter/i.test(title)) {
            pushUnique(arcTitles, config.WIKI_MAX_ARCS || 10, title);
          } else if (/academy|district|school|guild|agency|production|kingdom|world/i.test(title)) {
            pushUnique(loreTitles, config.WIKI_MAX_LORE_DISCOVER || 12, title);
          } else {
            pushUnique(castTitles, config.WIKI_MAX_CAST_DISCOVER || 24, title);
          }
        }
      }

      if (castTitles.length + arcTitles.length + loreTitles.length >= 3) break;
    }

    return { castTitles, arcTitles, loreTitles };
  }

  async discoverUniverse(url, { signal } = {}) {
    const urlObj = this.wikiService.validateUrl(url);
    const siteOrigin = urlObj.origin;
    const sourceUrl = urlObj.toString();
    const isWikipedia = urlObj.hostname.toLowerCase().endsWith('.wikipedia.org');
    const entryPageTitle = extractEntryPageTitle(urlObj);

    let castTitles = [];
    let arcTitles = [];
    let loreTitles = [];

    // Tier 1: Category Crawl (non-Wikipedia MediaWiki wikis)
    if (!isWikipedia) {
      [castTitles, arcTitles, loreTitles] = await Promise.all([
        this.#fetchCategoryTitles(urlObj, CAST_CATEGORIES, config.WIKI_MAX_CAST_DISCOVER || 24, signal),
        this.#fetchCategoryTitles(urlObj, ARC_CATEGORIES, config.WIKI_MAX_ARCS || 10, signal),
        this.#fetchCategoryTitles(urlObj, LORE_CATEGORIES, config.WIKI_MAX_LORE_DISCOVER || 12, signal)
      ]);
    }

    // Tier 2: Hub-Page Link Extraction fallback
    if (!isWikipedia && castTitles.length + arcTitles.length + loreTitles.length < 3) {
      const hubResult = await this.#discoverFromHubPages(urlObj, entryPageTitle, signal);
      if (castTitles.length === 0) castTitles = hubResult.castTitles;
      if (arcTitles.length === 0) arcTitles = hubResult.arcTitles;
      if (loreTitles.length === 0) loreTitles = hubResult.loreTitles;
    }

    const totalCandidates = castTitles.length + arcTitles.length + loreTitles.length;
    const fallbackSinglePage = isWikipedia || totalCandidates < 3;

    // Enrich discovered candidates with avatars & 1-line summaries
    const enrichmentMap = totalCandidates > 0
      ? await this.#enrichCandidateTitles(urlObj, [...castTitles, ...arcTitles, ...loreTitles], signal)
      : new Map();

    const toCandidateList = (titles, kind) => titles.map(title => {
      const meta = enrichmentMap.get(normalizeTitleKey(title)) || {};
      return {
        title,
        kind,
        avatar: meta.avatar || '',
        summary: meta.summary || '',
        wikiUrl: `${siteOrigin}/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`
      };
    });

    // Resolve series title, coverImage, and tagline
    let title = entryPageTitle || urlObj.hostname.replace(/^www\./, '').split('.')[0] || 'Wiki Universe';
    let tagline = '';
    let coverImage = '';

    try {
      const pageRes = await this.wikiService.fetchWikiHtml(sourceUrl, urlObj, signal);
      if (pageRes?.html) {
        const $ = cheerio.load(pageRes.html);
        coverImage = this.wikiService.extractAvatar($, sourceUrl) || '';
        const extractedTitle = (
          pageRes.title ||
          $('h1#firstHeading').text() ||
          $('h1.page-header__title').text() ||
          $('h1').first().text() ||
          ''
        ).trim();
        if (extractedTitle) title = extractedTitle;

        const firstPara = $('#mw-content-text p, .mw-parser-output p, p')
          .map((_, el) => $(el).text().replace(/\[\d+\]/g, '').trim())
          .get()
          .find(p => p.length > 25);
        if (firstPara) {
          const firstSentence = firstPara.split(/(?<=[.!?])\s+/)[0] || firstPara;
          tagline = firstSentence.slice(0, 200);
        }
      }
    } catch (err) {
      if (err instanceof ValidationError || err?.name === 'AbortError' || signal?.aborted) throw err;
      if (err instanceof AIError && (entryPageTitle || totalCandidates === 0)) throw err;
    }

    return {
      siteOrigin,
      sourceUrl,
      title,
      tagline,
      coverImage,
      fallbackSinglePage,
      castCandidates: toCandidateList(castTitles, 'cast'),
      arcCandidates: toCandidateList(arcTitles, 'arc'),
      loreCandidates: toCandidateList(loreTitles, 'lore')
    };
  }

  async compileUniverse(payload = {}, { onProgress, signal } = {}) {
    const {
      sourceUrl,
      siteOrigin,
      selectedCastTitles = [],
      selectedArcTitles = [],
      selectedLoreTitles = [],
      fallbackSinglePage = false,
      title: requestedTitle = ''
    } = payload || {};

    const sourceUrlObj = this.wikiService.validateUrl(sourceUrl);
    if (siteOrigin) {
      this.wikiService.validateUrl(siteOrigin);
    }

    const effectiveOrigin = siteOrigin ? new URL(siteOrigin).origin : sourceUrlObj.origin;
    const cleanCast = Array.isArray(selectedCastTitles)
      ? selectedCastTitles.map(t => String(t || '').trim()).filter(Boolean).slice(0, config.WIKI_MAX_CAST_COMPILE || 15)
      : [];
    const cleanArcs = Array.isArray(selectedArcTitles)
      ? selectedArcTitles.map(t => String(t || '').trim()).filter(Boolean).slice(0, config.WIKI_MAX_ARCS || 10)
      : [];
    const cleanLore = Array.isArray(selectedLoreTitles)
      ? selectedLoreTitles.map(t => String(t || '').trim()).filter(Boolean).slice(0, config.WIKI_MAX_LORE_DISCOVER || 12)
      : [];

    const tasks = [
      ...cleanCast.map(title => ({ kind: 'cast', title })),
      ...cleanArcs.map(title => ({ kind: 'arc', title })),
      ...cleanLore.map(title => ({ kind: 'lore', title }))
    ];

    if (fallbackSinglePage || tasks.length === 0) {
      tasks.length = 0;
      tasks.push({ kind: 'single', title: requestedTitle || extractEntryPageTitle(sourceUrlObj) || 'Universe Overview', url: sourceUrlObj.toString() });
    }

    const total = tasks.length + 1;
    let completed = 0;
    onProgress?.({ step: 'crawling', completed, total, message: 'Fetching selected wiki pages...' });

    const avatarByName = new Map();
    const corpusEntries = await runWithConcurrency(
      tasks,
      config.WIKI_CRAWL_CONCURRENCY || 3,
      async (task) => {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        let pageText = '';
        let pageAvatar = '';

        try {
          if (task.kind === 'single') {
            const fetched = await this.wikiService.fetchWikiHtml(task.url, sourceUrlObj, signal);
            if (fetched?.html) {
              const $ = cheerio.load(fetched.html);
              pageAvatar = this.wikiService.extractAvatar($, task.url) || '';
              pageText = stripWikiHtml(fetched.html, 8000);
            }
          } else {
            const parsed = await this.#fetchMediaWikiJson(
              sourceUrlObj,
              { action: 'parse', page: task.title.replace(/\s+/g, '_'), prop: 'text|images|displaytitle' },
              signal
            );
            const html = parsed?.parse?.text?.['*'] || '';
            if (html) {
              const $ = cheerio.load(html);
              const pageUrl = `${effectiveOrigin}/wiki/${encodeURIComponent(task.title.replace(/\s+/g, '_'))}`;
              pageAvatar = this.wikiService.extractAvatar($, pageUrl) || '';
              pageText = stripWikiHtml(html, 4000);
            } else {
              const pageUrl = `${effectiveOrigin}/wiki/${encodeURIComponent(task.title.replace(/\s+/g, '_'))}`;
              const fetched = await this.wikiService.fetchWikiHtml(pageUrl, new URL(pageUrl), signal);
              if (fetched?.html) {
                const $ = cheerio.load(fetched.html);
                pageAvatar = this.wikiService.extractAvatar($, pageUrl) || '';
                pageText = stripWikiHtml(fetched.html, 4000);
              }
            }
          }
        } catch (err) {
          if (err instanceof ValidationError || err?.name === 'AbortError' || signal?.aborted) throw err;
        }

        if (pageAvatar && isSafeImageRef(pageAvatar)) {
          avatarByName.set(normalizeTitleKey(task.title), pageAvatar);
        }

        completed += 1;
        onProgress?.({ step: 'crawling', completed, total, message: `Fetched ${task.title}` });

        return {
          kind: task.kind,
          title: task.title,
          avatar: pageAvatar,
          text: pageText
        };
      }
    );

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    onProgress?.({ step: 'synthesizing', completed, total, message: 'Synthesizing story world, cast, arcs & lorebooks...' });

    const corpusText = corpusEntries
      .map(e => `[${e.kind.toUpperCase()}: ${e.title}]\n${e.text || '(No detailed text found; infer concisely from title and context.)'}`)
      .join('\n\n')
      .slice(0, 42000);

    const systemInstruction = 'You are an expert narrative systems architect converting MediaWiki lore into a structured interactive Story Mode universe JSON.';
    const prompt = `Compile the following crawled wiki materials into a cohesive playable Story universe.
Source URL: ${sourceUrlObj.toString()}
Requested Title: ${requestedTitle || '(Infer canonical series title)'}
Selected Cast: ${cleanCast.join(', ') || 'Infer key characters'}
Selected Arcs: ${cleanArcs.join(', ') || 'Infer key story arcs'}
Selected Lore: ${cleanLore.join(', ') || 'Infer key factions/locations/rules'}

WIKI CORPUS:
${corpusText}

Rules:
- Keep every lorebook content strictly <= 800 characters.
- Give every cast member distinct speechStyle, motivation, frictionTrigger, and lowercase trigger keywords.
- Provide at least 1 arc with canonMilestones and activeCastNames, plus at least 1 startingHook with an atmospheric openingScene.`;

    const aiDraft = await this.aiGateway.generateStructured({
      task: 'chat',
      systemInstruction,
      prompt,
      schema: COMPILE_UNIVERSE_SCHEMA,
      temperature: 0.2,
      timeout: Math.max(config.AI_TIMEOUT || 30000, 45000),
      signal
    });

    const normalizedCast = (Array.isArray(aiDraft?.cast) ? aiDraft.cast : []).map((member, idx) => {
      const name = String(member?.name || cleanCast[idx] || `Character ${idx + 1}`).trim().slice(0, 100);
      const matchedAvatar = avatarByName.get(normalizeTitleKey(name)) || '';
      const rawAvatar = String(member?.avatar || matchedAvatar || '').trim();
      const safeAvatar = rawAvatar && isSafeImageRef(rawAvatar) ? rawAvatar : '';
      const roleTier = ALLOWED_ROLE_TIERS.has(member?.roleTier) ? member.roleTier : 'supporting';
      return {
        name,
        roleTier,
        avatar: safeAvatar,
        appearance: String(member?.appearance || '').trim(),
        personality: String(member?.personality || '').trim(),
        motivation: String(member?.motivation || '').trim(),
        frictionTrigger: String(member?.frictionTrigger || '').trim(),
        speechStyle: String(member?.speechStyle || '').trim(),
        canonArcIntro: String(member?.canonArcIntro || '').trim(),
        keywords: Array.isArray(member?.keywords) ? member.keywords.map(k => String(k || '').trim()).filter(Boolean) : [name.toLowerCase()],
        isPlayableCanon: Boolean(member?.isPlayableCanon),
        wikiUrl: `${effectiveOrigin}/wiki/${encodeURIComponent(name.replace(/\s+/g, '_'))}`,
        sortOrder: idx
      };
    });

    const normalizedLorebooks = (Array.isArray(aiDraft?.lorebooks) ? aiDraft.lorebooks : []).map(entry => ({
      title: String(entry?.title || 'World Lore').trim().slice(0, 120),
      category: ALLOWED_LORE_CATEGORIES.has(entry?.category) ? entry.category : 'lore',
      keywords: Array.isArray(entry?.keywords) ? entry.keywords.map(k => String(k || '').trim()).filter(Boolean) : [],
      content: String(entry?.content || '').trim().slice(0, 800),
      priority: Math.max(1, Math.min(10, Math.round(Number(entry?.priority ?? 5) || 5))),
      cooldownTurns: Math.max(0, Math.round(Number(entry?.cooldownTurns ?? 2) || 0)),
      arcScope: String(entry?.arcScope || '').trim()
    }));

    const arcs = Array.isArray(aiDraft?.arcs) && aiDraft.arcs.length > 0
      ? aiDraft.arcs
      : [{
          id: 'arc_1',
          title: cleanArcs[0] || 'Opening Arc',
          summary: String(aiDraft?.worldPremise || 'Opening chapter of the universe.').slice(0, 300),
          startingScene: 'The scene opens at the heart of the story.',
          canonMilestones: [],
          activeCastNames: normalizedCast.slice(0, 3).map(c => c.name)
        }];

    const startingHooks = Array.isArray(aiDraft?.startingHooks) && aiDraft.startingHooks.length > 0
      ? aiDraft.startingHooks
      : [{
          id: 'hook_1',
          title: arcs[0].title || 'Opening Scene',
          summary: arcs[0].summary || 'Begin the story.',
          openingScene: arcs[0].startingScene || 'The curtain rises on the story.',
          activeCastNames: arcs[0].activeCastNames || normalizedCast.slice(0, 3).map(c => c.name)
        }];

    const draft = {
      originType: 'wiki',
      title: String(requestedTitle || aiDraft?.title || 'Compiled Wiki Universe').trim().slice(0, 120),
      tagline: String(aiDraft?.tagline || '').trim().slice(0, 300),
      coverImage: normalizedCast.find(c => c.avatar)?.avatar || '',
      wikiSourceUrl: sourceUrlObj.toString(),
      genreTags: Array.isArray(aiDraft?.genreTags) && aiDraft.genreTags.length > 0 ? aiDraft.genreTags.map(String) : ['Roleplay'],
      worldPremise: String(aiDraft?.worldPremise || '').trim(),
      worldRules: String(aiDraft?.worldRules || '').trim(),
      toneStyle: String(aiDraft?.toneStyle || '').trim(),
      arcs,
      eventDeck: Array.isArray(aiDraft?.eventDeck) ? aiDraft.eventDeck : [],
      canonOverrides: [],
      startingHooks,
      visibility: 'draft',
      cast: normalizedCast,
      lorebooks: normalizedLorebooks
    };

    onProgress?.({ step: 'complete', completed: total, total, message: 'Universe compiled.' });
    return draft;
  }

  async applyCanonOverrides({ draft, canonOverrides, signal } = {}) {
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) {
      throw new ValidationError('draft must be an object', 'draft');
    }
    if (!Array.isArray(canonOverrides)) {
      throw new ValidationError('canonOverrides must be an array', 'canonOverrides');
    }

    const sanitizedOverrides = canonOverrides.map((ov, idx) => {
      if (!ov || typeof ov !== 'object' || !ALLOWED_OVERRIDE_TYPES.has(ov.type)) {
        throw new ValidationError(`Invalid canonOverride at index ${idx}`, 'canonOverrides');
      }
      const target = String(ov.target || '').trim();
      const replacement = String(ov.replacement || '').trim();
      if (!target && !replacement) {
        throw new ValidationError('Each canonOverride requires a target or replacement', 'canonOverrides');
      }
      return {
        id: String(ov.id || `ov_${idx + 1}`),
        type: ov.type,
        target,
        replacement,
        note: String(ov.note || '').trim()
      };
    });

    if (sanitizedOverrides.length === 0) {
      return {
        draft: { ...structuredClone(draft), canonOverrides: [] },
        summary: 'No canon overrides applied.'
      };
    }

    const prompt = `You are rewriting a Story Mode universe draft to eliminate all canon contradictions caused by the user's CANON OVERRIDES.

CANON OVERRIDES (HIGHEST AUTHORITY):
${JSON.stringify(sanitizedOverrides, null, 2)}

CURRENT DRAFT:
${JSON.stringify({
  title: draft.title,
  worldPremise: draft.worldPremise,
  worldRules: draft.worldRules,
  arcs: draft.arcs,
  cast: (draft.cast || []).map(c => ({
    name: c.name,
    motivation: c.motivation,
    frictionTrigger: c.frictionTrigger,
    canonArcIntro: c.canonArcIntro
  })),
  lorebooks: (draft.lorebooks || []).map(l => ({ title: l.title, content: l.content })),
  eventDeck: draft.eventDeck
}).slice(0, 14000)}

Scrub deleted or altered canon events out of worldPremise, worldRules, arcs, cast motivations/intros, lorebooks, and eventDeck so there are zero contradictions.`;

    const aiRes = await this.aiGateway.generateStructured({
      task: 'chat',
      systemInstruction: 'You are a meticulous continuity editor applying ripple-effect AU canon overrides.',
      prompt,
      schema: APPLY_OVERRIDES_SCHEMA,
      temperature: 0.15,
      timeout: config.AI_TIMEOUT || 30000,
      signal
    });

    const updated = structuredClone(draft);
    updated.canonOverrides = sanitizedOverrides;
    if (typeof aiRes?.worldPremise === 'string' && aiRes.worldPremise.trim()) {
      updated.worldPremise = aiRes.worldPremise.trim();
    }
    if (typeof aiRes?.worldRules === 'string' && aiRes.worldRules.trim()) {
      updated.worldRules = aiRes.worldRules.trim();
    }
    if (Array.isArray(aiRes?.arcs) && aiRes.arcs.length > 0) {
      updated.arcs = aiRes.arcs;
    }
    if (Array.isArray(aiRes?.eventDeck)) {
      updated.eventDeck = aiRes.eventDeck;
    }

    const castUpdateMap = new Map(
      (Array.isArray(aiRes?.castUpdates) ? aiRes.castUpdates : [])
        .filter(u => u?.name)
        .map(u => [normalizeTitleKey(u.name), u])
    );
    if (Array.isArray(updated.cast)) {
      updated.cast = updated.cast.map(member => {
        const patch = castUpdateMap.get(normalizeTitleKey(member.name));
        if (!patch) return member;
        return {
          ...member,
          motivation: patch.motivation ?? member.motivation,
          frictionTrigger: patch.frictionTrigger ?? member.frictionTrigger,
          canonArcIntro: patch.canonArcIntro ?? member.canonArcIntro
        };
      });
    }

    const loreUpdateMap = new Map(
      (Array.isArray(aiRes?.loreUpdates) ? aiRes.loreUpdates : [])
        .filter(u => u?.title)
        .map(u => [normalizeTitleKey(u.title), u])
    );
    if (Array.isArray(updated.lorebooks)) {
      updated.lorebooks = updated.lorebooks.map(entry => {
        const patch = loreUpdateMap.get(normalizeTitleKey(entry.title));
        if (!patch) return entry;
        return {
          ...entry,
          content: String(patch.content ?? entry.content ?? '').slice(0, 800)
        };
      });
    }

    return {
      draft: updated,
      summary: String(aiRes?.summary || 'Applied canon overrides across story draft.').trim()
    };
  }

  async assistOriginalStory({ step, context = {}, signal } = {}) {
    if (!ASSIST_SCHEMAS[step]) {
      throw new ValidationError(`Invalid assist step: ${step}. Must be premise, cast, lore, or opening.`, 'step');
    }
    if (!context || typeof context !== 'object' || Array.isArray(context)) {
      throw new ValidationError('context must be an object', 'context');
    }

    const serializedContext = JSON.stringify(context).slice(0, 12000);
    const stepGuidance = {
      premise: 'Design a cohesive story title, tagline, genreTags, worldPremise, worldRules, and toneStyle.',
      cast: 'Design compelling NPCs with distinct voices, motivations, and frictionTriggers.',
      lore: 'Design grounded location/faction/rule entries (<= 800 chars each) and dynamic eventDeck seeds.',
      opening: 'Design 1 to 3 atmospheric startingHooks with openingScene and activeCastNames.'
    };
    const loreConstraint = step === 'lore' ? ' Keep any lorebook content <= 800 characters.' : '';
    const prompt = `Assist the author with step "${step}" of their Original Story builder.
AUTHOR CONTEXT:
${serializedContext}

${stepGuidance[step] || ''} Generate high-craft, cohesive suggestions matching the requested JSON schema.${loreConstraint}`;

    const rawSuggestion = await this.aiGateway.generateStructured({
      task: 'chat',
      systemInstruction: `You are an expert interactive-fiction co-author assisting specifically with "${step}" design.`,
      prompt,
      schema: ASSIST_SCHEMAS[step],
      temperature: 0.4,
      timeout: config.AI_TIMEOUT || 30000,
      signal
    });

    const suggestion = structuredClone(rawSuggestion || {});
    if (step === 'premise' && suggestion.premise && typeof suggestion.premise === 'object') {
      Object.assign(suggestion, suggestion.premise);
    }
    if (Array.isArray(suggestion.lorebooks)) {
      suggestion.lorebooks = suggestion.lorebooks.map(l => ({
        ...l,
        category: ALLOWED_LORE_CATEGORIES.has(l?.category) ? l.category : 'lore',
        content: String(l?.content || '').slice(0, 800)
      }));
    }

    return { suggestion };
  }
}

export const wikiUniverseService = new WikiUniverseService();
