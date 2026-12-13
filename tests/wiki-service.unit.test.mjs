import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { WikiScraperService, wikiScraperService, parseWiki } from '../backend/services/wiki.service.js';
import { AIError, ValidationError } from '../backend/core/errors.js';

const origFetch = globalThis.fetch;
const origGeminiKey = process.env.GEMINI_API_KEY;
const origGeminiBaseUrl = process.env.GEMINI_BASE_URL;

afterEach(() => {
  globalThis.fetch = origFetch;
  if (origGeminiKey === undefined) delete process.env.GEMINI_API_KEY;
  else process.env.GEMINI_API_KEY = origGeminiKey;
  if (origGeminiBaseUrl === undefined) delete process.env.GEMINI_BASE_URL;
  else process.env.GEMINI_BASE_URL = origGeminiBaseUrl;
});

function makeStreamResponse(bodyText, { status = 200, headers = {} } = {}) {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(bodyText);
  let sent = false;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (k) => headers[k.toLowerCase()] ?? null
    },
    body: {
      getReader() {
        return {
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: bytes };
          },
          async cancel() {}
        };
      },
      async cancel() {}
    }
  };
}

const SAMPLE_WIKI_HTML = `
<html>
  <head><title>Kana Arima | Oshi no Ko Wiki</title></head>
  <body>
    <figure class="pi-item pi-image">
      <img class="pi-image-thumbnail" data-src="//static.wikia.nocookie.net/kana/revision/latest/scale-to-width-down/350" />
    </figure>
    <div id="mw-content-text" class="mw-parser-output">
      <p>Kana Arima is a former child prodigy actress who joins B-Komachi as its center.[1]</p>
      <blockquote>"I am going to be your star!"</blockquote>
      <h2>Appearance</h2>
      <p>Short red bob hair with bright reddish-pink eyes and expressive posture.[2]</p>
      <h2>Personality</h2>
      <p>Sharp-tongued, fiercely hardworking, and secretly desperate for recognition.</p>
      <h2>Abilities</h2>
      <p>Adaptive acting technique that harmonizes with every co-star on stage.</p>
      <h2>Background</h2>
      <p>Rose to fame as a child actor before struggling through teenage auditions.</p>
      <h2>Quotes</h2>
      <p>"Don't underestimate a veteran actress!"</p>
    </div>
  </body>
</html>
`;

describe('WikiScraperService', () => {
  it('buildMediaWikiApiUrl handles valid paths and throws ValidationError on malformed percent-encoding', () => {
    const svc = new WikiScraperService(['fandom.com', 'wikipedia.org'], 5000);

    const wp = svc.buildMediaWikiApiUrl(new URL('https://en.wikipedia.org/wiki/Kana_Arima'));
    assert.equal(wp.pageTitle, 'Kana Arima');
    assert.match(wp.apiUrl, /\/w\/api\.php\?action=parse&page=Kana_Arima/);

    const queryTitle = svc.buildMediaWikiApiUrl(new URL('https://oshinoko.fandom.com/index.php?title=Aqua_Hoshino'));
    assert.equal(queryTitle.pageTitle, 'Aqua Hoshino');

    // Regression: malformed percent-encoding at /wiki/... and root /... must throw ValidationError, not URIError
    assert.throws(
      () => svc.buildMediaWikiApiUrl(new URL('https://en.wikipedia.org/wiki/Bad%E0%A4%A')),
      (err) => err instanceof ValidationError && err.field === 'wiki'
    );
    assert.throws(
      () => svc.buildMediaWikiApiUrl(new URL('https://oshinoko.fandom.com/Bad%ZZ')),
      (err) => err instanceof ValidationError && err.field === 'wiki'
    );
  });

  it('extractSectionsFromDOM extracts English/Vietnamese sections and falls back to lead paragraphs for background', () => {
    const svc = new WikiScraperService();
    const $ = cheerio.load(SAMPLE_WIKI_HTML);
    const sections = svc.extractSectionsFromDOM($);

    assert.match(sections.appearance, /Short red bob hair/);
    assert.equal(sections.appearance.includes('[2]'), false);
    assert.match(sections.personality, /Sharp-tongued/);
    assert.match(sections.abilities, /Adaptive acting/);
    assert.match(sections.background, /Rose to fame/);

    // Lead paragraph fallback when no Background heading exists + Vietnamese headings
    const $vi = cheerio.load(`
      <div id="mw-content-text">
        <p>Lead biography paragraph without heading.[3]</p>
        <h2>Ngoại hình</h2><p>Tall silhouette.</p>
        <h2>Tính cách</h2><p>Calm tactician.</p>
        <h2>Năng lực</h2><p>Sword mastery.</p>
      </div>
    `);
    const viSections = svc.extractSectionsFromDOM($vi);
    assert.equal(viSections.appearance, 'Tall silhouette.');
    assert.equal(viSections.personality, 'Calm tactician.');
    assert.equal(viSections.abilities, 'Sword mastery.');
    assert.equal(
      viSections.background,
      'Lead biography paragraph without heading. Tall silhouette. Calm tactician. Sword mastery.'
    );
  });

  it('parse uses MediaWiki API response and DOM fallback when GEMINI_API_KEY is unset', async () => {
    delete process.env.GEMINI_API_KEY;
    const svc = new WikiScraperService(['fandom.com'], 5000);
    const seenUrls = [];

    globalThis.fetch = async (url) => {
      seenUrls.push(String(url));
      return makeStreamResponse(JSON.stringify({
        parse: {
          title: 'Kana Arima',
          text: { '*': SAMPLE_WIKI_HTML }
        }
      }));
    };

    const result = await svc.parse('https://oshinoko.fandom.com/wiki/Kana_Arima');
    assert.equal(seenUrls.length, 1);
    assert.match(seenUrls[0], /\/api\.php\?action=parse/);
    assert.equal(result.name, 'Kana Arima');
    assert.equal(result.avatar, 'https://static.wikia.nocookie.net/kana/revision/latest');
    assert.match(result.appearance, /Short red bob hair/);
    assert.match(result.personality, /Sharp-tongued/);
    assert.equal(result.wikiUrl, 'https://oshinoko.fandom.com/wiki/Kana_Arima');
  });

  it('parse falls back to direct HTML fetch when MediaWiki API fails and guards L332 path decode', async () => {
    delete process.env.GEMINI_API_KEY;
    const svc = new WikiScraperService(['fandom.com'], 5000);
    let callCount = 0;

    globalThis.fetch = async () => {
      callCount++;
      if (callCount === 1) {
        return makeStreamResponse('Upstream error', { status: 500 });
      }
      return makeStreamResponse(SAMPLE_WIKI_HTML);
    };

    const result = await svc.parse('https://oshinoko.fandom.com/wiki/Kana_Arima');
    assert.equal(callCount, 2);
    assert.equal(result.name, 'Kana Arima');

    // Guard L332 when fetchWikiHtml returns heading-less HTML and URL has malformed percent-encoding
    const customSvc = new WikiScraperService(['fandom.com'], 5000);
    customSvc.fetchWikiHtml = async () => ({
      html: '<main><p>A detailed canonical biography with more than fifty characters of lore text for fallback testing.</p></main>',
      title: '',
      isApi: false
    });
    const safeTitleResult = await customSvc.parse('https://oshinoko.fandom.com/wiki/Bad%E0%A4%A_Name');
    assert.equal(safeTitleResult.name, 'Bad%E0%A4%A Name');
  });

  it('parse extracts structured JSON from Gemini when GEMINI_API_KEY is set, and falls back to DOM on Gemini error', async () => {
    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.GEMINI_BASE_URL = 'http://127.0.0.1:19999';
    const svc = new WikiScraperService(['fandom.com'], 5000);

    const geminiJson = {
      name: 'Kana Arima',
      tagline: 'Former Genius Child Actress',
      greeting: '*Adjusts her baking soda prop.* Kana: "Hey!"',
      appearance: 'Red bob hair',
      personality: 'Te-Fi tsundere',
      abilities: 'Method acting',
      background: 'Child star turned idol',
      speaking_style: 'Sharp and expressive',
      example_dialogues: '*Sighs*\nKana: "Honestly..."',
      initial_memory: ['Child prodigy actress', 'B-Komachi center'],
      categories: []
    };

    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith('http://127.0.0.1:19999')) {
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: '```json\n' + JSON.stringify(geminiJson) + '\n```' }] } }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return makeStreamResponse(JSON.stringify({
        parse: { title: 'Kana Arima', text: { '*': SAMPLE_WIKI_HTML } }
      }));
    };

    const parsed = await svc.parse('https://oshinoko.fandom.com/wiki/Kana_Arima');
    assert.equal(parsed.name, 'Kana Arima');
    assert.equal(parsed.tagline, 'Former Genius Child Actress');
    assert.equal(parsed.initial_memory, 'Child prodigy actress\nB-Komachi center');
    assert.deepEqual(parsed.categories, ['Anime', 'Roleplay']);
    assert.equal(parsed.avatar, 'https://static.wikia.nocookie.net/kana/revision/latest');

    // Gemini returns invalid JSON -> falls back cleanly to DOM parser
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith('http://127.0.0.1:19999')) {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'not-valid-json' }] } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return makeStreamResponse(JSON.stringify({
        parse: { title: 'Kana Arima', text: { '*': SAMPLE_WIKI_HTML } }
      }));
    };

    const fallbackParsed = await svc.parse('https://oshinoko.fandom.com/wiki/Kana_Arima');
    assert.equal(fallbackParsed.tagline, 'Imported from Canon Lore');
    assert.match(fallbackParsed.appearance, /Short red bob hair/);
  });

  it('parse maps AbortError to 504 AIError, rejects malformed URLs/short pages, and parseWiki delegates', async () => {
    delete process.env.GEMINI_API_KEY;
    const svc = new WikiScraperService(['fandom.com', 'wikipedia.org'], 5000);

    // Malformed percent-encoded URL throws ValidationError (not URIError)
    await assert.rejects(
      () => svc.parse('https://en.wikipedia.org/wiki/Invalid%E0%A4%A'),
      ValidationError
    );

    // Disallowed domain & private IP throw ValidationError
    await assert.rejects(() => svc.parse('https://evil.example.com/wiki/Test'), ValidationError);
    await assert.rejects(() => svc.parse('http://127.0.0.1/wiki/Test'), ValidationError);

    // Timeout -> AIError 504
    globalThis.fetch = async () => {
      const err = new Error('Timed out');
      err.name = 'AbortError';
      throw err;
    };
    await assert.rejects(
      () => svc.parse('https://oshinoko.fandom.com/wiki/Kana_Arima'),
      (err) => err instanceof AIError && err.statusCode === 504
    );

    // Insufficient content (<50 chars) -> ValidationError
    globalThis.fetch = async () => makeStreamResponse(JSON.stringify({
      parse: { title: 'Stub', text: { '*': '<div id="mw-content-text"><p>Too short.</p></div>' } }
    }));
    await assert.rejects(
      () => svc.parse('https://oshinoko.fandom.com/wiki/Stub'),
      ValidationError
    );

    // parseWiki delegates to wikiScraperService.parse
    const origParse = wikiScraperService.parse.bind(wikiScraperService);
    wikiScraperService.parse = async (u) => ({ delegated: true, url: u });
    try {
      const delegated = await parseWiki('https://en.wikipedia.org/wiki/Test');
      assert.deepEqual(delegated, { delegated: true, url: 'https://en.wikipedia.org/wiki/Test' });
    } finally {
      wikiScraperService.parse = origParse;
    }
  });
});
