import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const NEXT_DIR = path.join(ROOT_DIR, 'nextjs-frontend');
const HAS_NEXT_BUILD = fs.existsSync(path.join(NEXT_DIR, '.next', 'BUILD_ID'));

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#x27;': "'",
  '&#39;': "'"
};

function decodeHtmlEntities(str) {
  return String(str || '').replace(
    /&(?:amp|lt|gt|quot|#x27|#39);/g,
    (entity) => HTML_ENTITY_MAP[entity] || entity
  );
}

test('decodeHtmlEntities decodes entities in a single pass without double-unescaping', () => {
  assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
  assert.equal(decodeHtmlEntities('&lt;b&gt;&quot;A &amp; B&#39;s&#x27;&lt;/b&gt;'), `<b>"A & B's'</b>`);
});

test('build-app.mjs configures Next.js server build in web mode without NEXT_EXPORT_STATIC', () => {
  const buildScript = fs.readFileSync(path.join(NEXT_DIR, 'scripts', 'build-app.mjs'), 'utf8');
  assert.doesNotMatch(buildScript, /NEXT_EXPORT_STATIC\s*:\s*['"]1['"]/);
  assert.match(buildScript, /NEXT_PUBLIC_APP_ROUTER_MODE\s*=\s*['"]web['"]/);
});

test(
  'Express serves Next.js SSR for /, /characters, /stories, dynamic routes, and guards',
  { skip: !HAS_NEXT_BUILD ? 'Next.js .next build not present' : false },
  async () => {
    const { createApp } = await import('../backend/app.js');
    const { characterRepository, storyRepository } = await import('../backend/repositories/index.js');
    const { Character } = await import('../backend/models/Character.js');
    const { Story } = await import('../backend/models/Story.js');

    const appServer = createApp({ nextDir: NEXT_DIR });

    const char1 = new Character({
      id: 'ssr-char-kana',
      name: 'Kana Arima SSR',
      tagline: 'Former child prodigy actress ready for the spotlight.',
      categories: ['Anime', 'Roleplay'],
      creator: '@studio',
      interactions: 420,
      likes: 88
    });
    const char2 = new Character({
      id: 'ssr-char-gojo',
      name: 'Satoru Gojo SSR',
      tagline: 'The strongest sorcerer with limitless confidence.',
      categories: ['Action', 'Anime'],
      creator: '@jujutsu',
      interactions: 250,
      likes: 64
    });
    await characterRepository.save(char1);
    await characterRepository.save(char2);

    const publicStory = new Story({
      id: 'ssr-story-starlight',
      originType: 'original',
      title: 'Starlight Conservatory SSR',
      tagline: 'A midnight academy of rival prodigies.',
      worldPremise: 'An orbital academy for gifted performers.',
      visibility: 'public',
      creator: '@director',
      interactions: 310,
      likes: 45,
      genreTags: ['Drama', 'Mystery']
    });
    const draftStory = new Story({
      id: 'ssr-story-secret-draft',
      originType: 'original',
      title: 'Top Secret Private Draft',
      tagline: 'Must never appear in unauthenticated SSR HTML.',
      worldPremise: 'Private draft premise.',
      visibility: 'draft',
      creator: '@author',
      interactions: 0,
      likes: 0
    });
    await storyRepository.save(publicStory);
    await storyRepository.save(draftStory);

    const srv = appServer.start(0);
    try {
      if (!srv.listening) await once(srv, 'listening');
      const base = `http://127.0.0.1:${srv.address().port}`;

      // Fetch API ground truth
      const apiCharsRes = await fetch(`${base}/api/characters`);
      assert.equal(apiCharsRes.status, 200);
      const apiChars = await apiCharsRes.json();
      assert.ok(apiChars.length >= 2);

      const apiStoriesRes = await fetch(`${base}/api/stories`);
      assert.equal(apiStoriesRes.status, 200);
      const apiStoriesPayload = await apiStoriesRes.json();
      const apiStories = apiStoriesPayload.stories;
      assert.ok(apiStories.length >= 1);

      // Verify raw HTTP GET / and GET /characters
      for (const route of ['/', '/characters']) {
        const res = await fetch(`${base}${route}`, { headers: { Accept: 'text/html' } });
        assert.equal(res.status, 200, `${route} should return 200`);
        assert.match(res.headers.get('content-type') || '', /text\/html/);
        assert.ok(res.headers.get('content-security-policy'), `${route} should include CSP header`);
        assert.equal(res.headers.get('x-content-type-options'), 'nosniff');

        const html = await res.text();
        const decodedHtml = decodeHtmlEntities(html);
        assert.doesNotMatch(html, /class="[^"]*\borbit-skeleton\b/, `${route} must not render loading skeletons`);
        for (const character of apiChars) {
          assert.ok(decodedHtml.includes(character.name), `${route} HTML missing character name: ${character.name}`);
          if (character.tagline) {
            assert.ok(decodedHtml.includes(character.tagline), `${route} HTML missing character tagline: ${character.tagline}`);
          }
          assert.ok(
            html.includes(`/chat/${encodeURIComponent(character.id)}`),
            `${route} HTML missing clean link /chat/${character.id}`
          );
        }
      }

      // Verify raw HTTP GET /stories
      const storiesRes = await fetch(`${base}/stories`, { headers: { Accept: 'text/html' } });
      assert.equal(storiesRes.status, 200);
      const storiesHtml = await storiesRes.text();
      const decodedStoriesHtml = decodeHtmlEntities(storiesHtml);
      assert.doesNotMatch(storiesHtml, /class="[^"]*\bskeleton-shell\b/, '/stories must not render skeleton placeholders');
      for (const story of apiStories) {
        assert.ok(decodedStoriesHtml.includes(story.title), `/stories HTML missing story title: ${story.title}`);
        if (story.tagline) {
          assert.ok(decodedStoriesHtml.includes(story.tagline), `/stories HTML missing story tagline: ${story.tagline}`);
        }
        assert.ok(
          storiesHtml.includes(`/stories/${encodeURIComponent(story.id)}`),
          `/stories HTML missing clean link /stories/${story.id}`
        );
      }
      assert.equal(
        storiesHtml.includes('Top Secret Private Draft'),
        false,
        'Unauthenticated /stories SSR HTML must not expose draft stories'
      );

      // Newly published character appears immediately without rebuild
      const liveChar = new Character({
        id: 'ssr-char-dynamic-new',
        name: 'Freshly Published Hero',
        tagline: 'Published after server boot.',
        categories: ['Original'],
        creator: '@creator'
      });
      await characterRepository.save(liveChar);
      const refreshedHome = await (await fetch(`${base}/`, { headers: { Accept: 'text/html' } })).text();
      assert.ok(refreshedHome.includes('Freshly Published Hero'), 'Dynamic SSR should include newly published character');

      // Dynamic routes render directly with HTTP 200
      const chatRouteRes = await fetch(`${base}/chat/ssr-char-kana`, { headers: { Accept: 'text/html' } });
      assert.equal(chatRouteRes.status, 200);

      const storyRouteRes = await fetch(`${base}/stories/ssr-story-starlight`, { headers: { Accept: 'text/html' } });
      assert.equal(storyRouteRes.status, 200);

      // Query-based /stories?id=... redirects cleanly to canonical /stories/{id}
      const legacyStoryRes = await fetch(`${base}/stories?id=ssr-story-starlight`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' }
      });
      assert.ok(
        legacyStoryRes.status === 307 || legacyStoryRes.status === 308 || legacyStoryRes.status === 302,
        `Expected redirect for /stories?id=..., got ${legacyStoryRes.status}`
      );
      assert.match(legacyStoryRes.headers.get('location') || '', /\/stories\/ssr-story-starlight$/);

      // Express guards, rate limiting, and API 404 remain ahead of Next.js
      const adminRes = await fetch(`${base}/admin`, { redirect: 'manual', headers: { Accept: 'text/html' } });
      assert.equal(adminRes.status, 302);
      assert.equal(adminRes.headers.get('location'), '/');
      assert.ok(Number(adminRes.headers.get('x-ratelimit-limit')) > 0, '/admin should be rate-limited');

      const responseLabRes = await fetch(`${base}/response-lab`, { redirect: 'manual', headers: { Accept: 'text/html' } });
      assert.equal(responseLabRes.status, 302);
      assert.equal(responseLabRes.headers.get('location'), '/');
      assert.ok(Number(responseLabRes.headers.get('x-ratelimit-limit')) > 0, '/response-lab should be rate-limited');

      const missingApiRes = await fetch(`${base}/api/does-not-exist`);
      assert.equal(missingApiRes.status, 404);
      assert.match(missingApiRes.headers.get('content-type') || '', /application\/json/);

      // Graceful fallback when database/loader fails
      const originalLoader = globalThis.__CAI_SSR_CATALOG_LOADER__;
      globalThis.__CAI_SSR_CATALOG_LOADER__ = {
        getPublicCharacters: async () => {
          throw new Error('Simulated DB outage');
        },
        getPublicStories: async () => {
          throw new Error('Simulated DB outage');
        }
      };
      try {
        const degradedHome = await fetch(`${base}/`, { headers: { Accept: 'text/html' } });
        assert.equal(degradedHome.status, 200);
        const degradedHomeHtml = await degradedHome.text();
        assert.match(degradedHomeHtml, /Try again/i);

        const degradedStories = await fetch(`${base}/stories`, { headers: { Accept: 'text/html' } });
        assert.equal(degradedStories.status, 200);
        const degradedStoriesHtml = await degradedStories.text();
        assert.match(degradedStoriesHtml, /Try again/i);
      } finally {
        globalThis.__CAI_SSR_CATALOG_LOADER__ = originalLoader;
      }
    } finally {
      srv.closeAllConnections?.();
      await appServer.stop();
    }
  }
);
