import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';

if (
  process.env.NODE_ENV !== 'test' ||
  !process.env.SQLITE_PATH ||
  process.env.TURSO_DATABASE_URL?.trim() ||
  !process.env.DOTENV_CONFIG_PATH ||
  path.dirname(process.env.SQLITE_PATH) !== process.env.DATA_DIR
) {
  throw new Error('Use scripts/run-tests.js for isolated storage.');
}

const { closeDatabase } = await import('../backend/db/database.js');
const { WikiScraperService } = await import('../backend/services/wiki.service.js');

after(() => {
  closeDatabase();
});

test('Slice 1: WikiScraperService supports .wiki.gg & .miraheze.org and enforces SSRF/redirect/byte-cap in fetchSafeText', async () => {
  const svc = new WikiScraperService();

  // MediaWiki API endpoint resolution
  const gg = svc.buildMediaWikiApiUrl(new URL('https://terraria.wiki.gg/wiki/Guide'));
  assert.ok(gg?.apiUrl.startsWith('https://terraria.wiki.gg/api.php?'));
  assert.equal(gg?.pageTitle, 'Guide');

  const mir = svc.buildMediaWikiApiUrl(new URL('https://example.miraheze.org/wiki/Main_Hero'));
  assert.ok(mir?.apiUrl.startsWith('https://example.miraheze.org/w/api.php?'));
  assert.equal(mir?.pageTitle, 'Main Hero');

  const wp = svc.buildMediaWikiApiUrl(new URL('https://en.wikipedia.org/wiki/Oshi_no_Ko'));
  assert.ok(wp?.apiUrl.startsWith('https://en.wikipedia.org/w/api.php?'));

  const fan = svc.buildMediaWikiApiUrl(new URL('https://oshinoko.fandom.com/wiki/Kana_Arima'));
  assert.ok(fan?.apiUrl.startsWith('https://oshinoko.fandom.com/api.php?'));

  assert.equal(svc.buildMediaWikiApiUrl(new URL('https://oshinoko.fandom.com/')), null);
  assert.deepEqual(svc.getMediaWikiApiBases(new URL('https://terraria.wiki.gg/')), [
    'https://terraria.wiki.gg/api.php',
    'https://terraria.wiki.gg/w/api.php'
  ]);
  assert.deepEqual(svc.getMediaWikiApiBases(new URL('https://example.miraheze.org/')), [
    'https://example.miraheze.org/w/api.php',
    'https://example.miraheze.org/api.php'
  ]);

  // SSRF URL validation
  for (const badUrl of [
    'http://127.0.0.1/admin',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]:3000/secret',
    'https://evil.translate.goog/wiki/Test',
    'file:///etc/passwd'
  ]) {
    await assert.rejects(() => svc.fetchSafeText(badUrl));
  }

  // Mock globalThis.fetch for redirect SSRF & byte cap tests
  const originalFetch = globalThis.fetch;
  try {
    // 302 redirect to loopback
    globalThis.fetch = async () => new Response(null, {
      status: 302,
      headers: { location: 'http://127.0.0.1/internal' }
    });
    await assert.rejects(() => svc.fetchSafeText('https://oshinoko.fandom.com/wiki/Kana_Arima'), /private or local/i);

    // 302 redirect off allowlist
    globalThis.fetch = async () => new Response(null, {
      status: 302,
      headers: { location: 'https://evil.example.com/steal' }
    });
    await assert.rejects(() => svc.fetchSafeText('https://oshinoko.fandom.com/wiki/Kana_Arima'), /Domain not allowed/i);

    // Too many redirects
    globalThis.fetch = async () => new Response(null, {
      status: 302,
      headers: { location: 'https://oshinoko.fandom.com/wiki/Loop' }
    });
    await assert.rejects(() => svc.fetchSafeText('https://oshinoko.fandom.com/wiki/Loop', {}, null, 2), /Too many redirects/i);

    // Byte cap truncation
    globalThis.fetch = async () => new Response('A'.repeat(256), { status: 200 });
    const truncated = await svc.fetchSafeText('https://oshinoko.fandom.com/wiki/Kana_Arima', {}, null, 3, 64);
    assert.ok(truncated.length <= 64);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Slice 2: WikiUniverseService.discoverUniverse handles Tier 1 category crawl, Tier 2 hub links, and Tier 3 Wikipedia single-page fallback', async () => {
  const { WikiUniverseService } = await import('../backend/services/wiki-universe.service.js');
  const realScraper = new WikiScraperService();

  // Tier 1 stub across Fandom, wiki.gg, Miraheze
  for (const url of [
    'https://oshinoko.fandom.com/wiki/Oshi_no_Ko_Wiki',
    'https://terraria.wiki.gg/wiki/Terraria_Wiki',
    'https://example.miraheze.org/wiki/Main_Page'
  ]) {
    const stubScraper = {
      validateUrl: (u) => realScraper.validateUrl(u),
      getMediaWikiApiBases: (u) => realScraper.getMediaWikiApiBases(u),
      extractAvatar: ($, b) => realScraper.extractAvatar($, b),
      async fetchSafeText(reqUrl) {
        if (reqUrl.includes('list=categorymembers')) {
          if (reqUrl.includes('Category%3ACharacters')) {
            return JSON.stringify({
              query: {
                categorymembers: [
                  { title: 'Kana Arima' },
                  { title: 'Ai Hoshino' },
                  { title: 'Category:Subcategory' }
                ]
              }
            });
          }
          if (reqUrl.includes('Category%3AStory_Arcs')) {
            return JSON.stringify({ query: { categorymembers: [{ title: 'First Concert Arc' }] } });
          }
          if (reqUrl.includes('Category%3ALocations')) {
            return JSON.stringify({ query: { categorymembers: [{ title: 'Strawberry Productions' }] } });
          }
          return JSON.stringify({ query: { categorymembers: [] } });
        }
        if (reqUrl.includes('prop=pageimages%7Cextracts') || reqUrl.includes('prop=pageimages|extracts')) {
          return JSON.stringify({
            query: {
              pages: {
                '1': { title: 'Kana Arima', thumbnail: { source: 'https://cdn.example.com/kana.jpg' }, extract: 'Former child prodigy actress.' },
                '2': { title: 'Ai Hoshino', thumbnail: { source: 'https://cdn.example.com/ai.jpg' }, extract: 'Legendary idol of B-Komachi.' },
                '3': { title: 'First Concert Arc', extract: 'The debut concert storyline.' },
                '4': { title: 'Strawberry Productions', extract: 'Idol talent agency.' }
              }
            }
          });
        }
        return '<html><head><title>Test Wiki</title></head><body><h1>Test Wiki</h1></body></html>';
      },
      async fetchWikiHtml() {
        return {
          html: '<html><head><meta property="og:image" content="https://cdn.example.com/cover.jpg"></head><body><h1>Series Title</h1><p>Premise summary sentence.</p></body></html>',
          title: 'Series Title',
          isApi: false
        };
      }
    };

    const universeSvc = new WikiUniverseService({ wikiService: stubScraper });
    const manifest = await universeSvc.discoverUniverse(url);
    assert.equal(manifest.fallbackSinglePage, false);
    assert.ok(manifest.castCandidates.length >= 2);
    assert.equal(manifest.castCandidates.some(c => c.title === 'Category:Subcategory'), false);
    assert.equal(manifest.castCandidates[0].avatar, 'https://cdn.example.com/kana.jpg');
    assert.ok(manifest.arcCandidates.length >= 1);
    assert.ok(manifest.loreCandidates.length >= 1);
  }

  // Tier 2: empty categories -> hub links fallback
  const tier2Scraper = {
    validateUrl: (u) => realScraper.validateUrl(u),
    getMediaWikiApiBases: (u) => realScraper.getMediaWikiApiBases(u),
    extractAvatar: ($, b) => realScraper.extractAvatar($, b),
    async fetchSafeText(reqUrl) {
      if (reqUrl.includes('list=categorymembers')) {
        return JSON.stringify({ query: { categorymembers: [] } });
      }
      if (reqUrl.includes('action=parse')) {
        return JSON.stringify({
          parse: {
            displaytitle: 'Custom Hub',
            links: [
              { ns: 0, '*': 'Hero Character' },
              { ns: 0, '*': 'Rival Character' },
              { ns: 0, '*': 'Opening Arc' },
              { ns: 0, '*': 'Academy District' }
            ],
            sections: [{ line: 'Characters' }, { line: 'Story Arcs' }, { line: 'Locations' }],
            text: { '*': '<div><h2>Characters</h2><a href="/wiki/Hero_Character">Hero Character</a><a href="/wiki/Rival_Character">Rival Character</a><h2>Story Arcs</h2><a href="/wiki/Opening_Arc">Opening Arc</a><h2>Locations</h2><a href="/wiki/Academy_District">Academy District</a></div>' }
          }
        });
      }
      if (reqUrl.includes('prop=pageimages')) {
        return JSON.stringify({ query: { pages: {} } });
      }
      return '';
    },
    async fetchWikiHtml() {
      return { html: '<html><body><h1>Custom Hub</h1><p>Hub summary.</p></body></html>', title: 'Custom Hub', isApi: false };
    }
  };
  const tier2Svc = new WikiUniverseService({ wikiService: tier2Scraper });
  const tier2Manifest = await tier2Svc.discoverUniverse('https://custom.fandom.com/wiki/Characters');
  assert.equal(tier2Manifest.fallbackSinglePage, false);
  assert.ok(tier2Manifest.castCandidates.length >= 2);

  // Tier 3: Wikipedia single-page fallback
  const tier3Scraper = {
    validateUrl: (u) => realScraper.validateUrl(u),
    getMediaWikiApiBases: (u) => realScraper.getMediaWikiApiBases(u),
    extractAvatar: ($, b) => realScraper.extractAvatar($, b),
    async fetchSafeText() {
      return JSON.stringify({ query: { categorymembers: [] } });
    },
    async fetchWikiHtml() {
      return {
        html: '<html><head><meta property="og:image" content="https://upload.wikimedia.org/oshi.jpg"></head><body><h1 id="firstHeading">Oshi no Ko</h1><div id="mw-content-text"><p>Oshi no Ko is a Japanese manga series following twin siblings in the entertainment industry.</p></div></body></html>',
        title: 'Oshi no Ko',
        isApi: true
      };
    }
  };
  const tier3Svc = new WikiUniverseService({ wikiService: tier3Scraper });
  const tier3Manifest = await tier3Svc.discoverUniverse('https://en.wikipedia.org/wiki/Oshi_no_Ko');
  assert.equal(tier3Manifest.fallbackSinglePage, true);
  assert.equal(tier3Manifest.title, 'Oshi no Ko');
  assert.ok(tier3Manifest.tagline.includes('Japanese manga'));
});

test('Slice 3: WikiUniverseService.compileUniverse enforces concurrency<=3, emits ordered SSE progress, and normalizes Story draft', async () => {
  const { WikiUniverseService } = await import('../backend/services/wiki-universe.service.js');
  const realScraper = new WikiScraperService();

  let inFlight = 0;
  let maxInFlight = 0;
  const stubScraper = {
    validateUrl: (u) => realScraper.validateUrl(u),
    getMediaWikiApiBases: (u) => realScraper.getMediaWikiApiBases(u),
    extractAvatar: ($, b) => realScraper.extractAvatar($, b),
    async fetchSafeText(reqUrl) {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise(r => setTimeout(r, 15));
      inFlight -= 1;
      const urlObj = new URL(reqUrl);
      const page = urlObj.searchParams.get('page') || 'Page';
      return JSON.stringify({
        parse: {
          title: page,
          text: {
            '*': `<div><figure class="pi-item pi-image"><img class="pi-image-thumbnail" src="https://cdn.example.com/${encodeURIComponent(page)}.jpg"/></figure><p>${page} canonical lore summary.</p></div>`
          }
        }
      });
    },
    async fetchWikiHtml() {
      return { html: '<html><body><p>Fallback</p></body></html>', title: 'Fallback', isApi: false };
    }
  };

  const mockGateway = {
    async generateStructured() {
      return {
        title: 'Oshi no Ko Universe',
        tagline: 'Stage lights and hidden truths',
        genreTags: ['Drama', 'Idol'],
        worldPremise: 'A story of idols and reincarnation.',
        worldRules: 'Respect entertainment industry stakes.',
        toneStyle: 'Sharp dramatic light-novel prose.',
        arcs: [{ id: 'arc_1', title: 'First Concert', summary: 'Debut arc', startingScene: 'Backstage hallway.', canonMilestones: ['Ai concert'], activeCastNames: ['Kana Arima'] }],
        eventDeck: [{ id: 'ev_1', title: 'Media Leak', description: 'Tabloid rumor spreads.', triggerHint: 'tension >= 40', weight: 1 }],
        startingHooks: [{ id: 'hk_1', title: 'Audition Day', summary: 'Meet the cast', openingScene: 'The audition room doors open.', activeCastNames: ['Kana Arima'] }],
        cast: [
          {
            name: 'Kana Arima',
            roleTier: 'lead',
            appearance: 'Short red bob.',
            personality: 'Sharp-tongued yet anxious perfectionist.',
            motivation: 'Prove her acting and idol worth.',
            frictionTrigger: 'Being dismissed as washed-up.',
            speechStyle: 'Fast defensive retorts.',
            canonArcIntro: 'Former child genius.',
            keywords: ['kana', 'baking soda'],
            isPlayableCanon: true
          }
        ],
        lorebooks: [
          {
            title: 'Strawberry Productions',
            category: 'faction',
            keywords: ['strawberry', 'agency'],
            content: 'L'.repeat(950),
            priority: 9,
            cooldownTurns: 2,
            arcScope: ''
          }
        ]
      };
    }
  };

  const svc = new WikiUniverseService({ wikiService: stubScraper, aiGateway: mockGateway });
  const events = [];
  const draft = await svc.compileUniverse(
    {
      sourceUrl: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko_Wiki',
      siteOrigin: 'https://oshinoko.fandom.com',
      selectedCastTitles: ['Kana Arima', 'Ai Hoshino', 'Aqua Hoshino', 'Ruby Hoshino'],
      selectedArcTitles: ['First Concert', 'Tokyo Blade'],
      selectedLoreTitles: ['Strawberry Productions']
    },
    { onProgress: (ev) => events.push(ev) }
  );

  assert.ok(maxInFlight <= 3, `Expected max concurrency <= 3, got ${maxInFlight}`);
  assert.ok(events.length >= 3);
  assert.equal(events[0].step, 'crawling');
  assert.equal(events.at(-1).step, 'complete');
  for (let i = 1; i < events.length; i++) {
    assert.ok(events[i].completed >= events[i - 1].completed);
  }
  assert.equal(draft.originType, 'wiki');
  assert.equal(draft.visibility, 'draft');
  assert.deepEqual(draft.canonOverrides, []);
  assert.equal(draft.cast[0].avatar, 'https://cdn.example.com/Kana_Arima.jpg');
  assert.ok(draft.lorebooks[0].content.length <= 800);

  // Redirect SSRF during compileUniverse page crawl must re-throw ValidationError instead of swallowing it
  const { ValidationError } = await import('../backend/ai/errors.js');
  const ssrfCompileScraper = {
    validateUrl: (u) => realScraper.validateUrl(u),
    getMediaWikiApiBases: (u) => realScraper.getMediaWikiApiBases(u),
    extractAvatar: ($, b) => realScraper.extractAvatar($, b),
    async fetchSafeText() {
      throw new ValidationError('Access to private or local network address is forbidden: 127.0.0.1', 'wiki');
    },
    async fetchWikiHtml() {
      throw new ValidationError('Access to private or local network address is forbidden: 127.0.0.1', 'wiki');
    }
  };
  const ssrfCompileSvc = new WikiUniverseService({ wikiService: ssrfCompileScraper, aiGateway: mockGateway });
  await assert.rejects(
    () => ssrfCompileSvc.compileUniverse({
      sourceUrl: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko_Wiki',
      selectedCastTitles: ['Kana Arima']
    }),
    /private or local/i
  );
});

test('Slice 4: WikiUniverseService.applyCanonOverrides & assistOriginalStory validate inputs and return structured results', async () => {
  const { WikiUniverseService } = await import('../backend/services/wiki-universe.service.js');

  const mockGateway = {
    async generateStructured({ prompt }) {
      if (prompt.includes('CANON OVERRIDES')) {
        return {
          worldPremise: 'Ai survives and Kana refuses the idol contract.',
          worldRules: 'Ai remains active as a mentor.',
          arcs: [{ id: 'arc_1', title: 'Aftermath', summary: 'New trajectory', startingScene: 'Living room.', canonMilestones: ['Kana declines B-Komachi'], activeCastNames: ['Kana Arima', 'Ai Hoshino'] }],
          castUpdates: [{ name: 'Kana Arima', motivation: 'Focus strictly on stage acting.', frictionTrigger: 'Pressure to sing.', canonArcIntro: 'Turned down the idol offer.' }],
          loreUpdates: [{ title: 'B-Komachi', content: 'Reformed without Kana Arima.' }],
          eventDeck: [{ id: 'ev_1', title: 'Film Casting', description: 'Director approaches Kana.', triggerHint: '', weight: 1 }],
          summary: 'Removed Ai death and updated Kana motivation.'
        };
      }
      return {
        premise: { title: 'Starlight Ruin', tagline: 'A fractured world', worldPremise: 'Magic costs memories.', worldRules: 'No free resurrection.', toneStyle: 'Dark fantasy', genreTags: ['Fantasy'] },
        cast: [{ name: 'Lyra', roleTier: 'lead', appearance: 'Silver cloak', personality: 'Guarded', motivation: 'Recover lost brother', frictionTrigger: 'Betrayal', speechStyle: 'Quiet and clipped', keywords: ['lyra'], isPlayableCanon: false }],
        lorebooks: [{ title: 'Memory Tax', category: 'rule', keywords: ['tax', 'memory'], content: 'Every spell erases a childhood day.', priority: 9, cooldownTurns: 2, arcScope: '' }],
        startingHooks: [{ title: 'The Archive Gate', summary: 'Arrival at midnight', openingScene: 'Snow collects on the iron arch.', activeCastNames: ['Lyra'] }]
      };
    }
  };

  const svc = new WikiUniverseService({ aiGateway: mockGateway });
  const baseDraft = {
    title: 'Oshi no Ko',
    worldPremise: 'Original premise',
    worldRules: 'Original rules',
    arcs: [{ id: 'arc_1', title: 'Arc 1', summary: 'S', startingScene: 'X', canonMilestones: ['Ai dies'], activeCastNames: ['Kana Arima'] }],
    cast: [{ id: 'c1', name: 'Kana Arima', avatar: 'https://cdn.example.com/kana.jpg', motivation: 'Idol', frictionTrigger: 'Old', canonArcIntro: 'Old' }],
    lorebooks: [{ id: 'l1', title: 'B-Komachi', category: 'faction', keywords: ['idol'], content: 'Old', priority: 8, cooldownTurns: 2 }],
    eventDeck: []
  };

  const overrides = [
    { id: 'ov_1', type: 'delete_event', target: 'Ai Hoshino death', replacement: 'Ai survives', note: '' },
    { id: 'ov_2', type: 'alter_event', target: 'Kana joins B-Komachi', replacement: 'Kana refuses idol offer', note: '' }
  ];

  const { draft: updated, summary } = await svc.applyCanonOverrides({ draft: baseDraft, canonOverrides: overrides });
  assert.ok(summary.includes('Removed Ai death'));
  assert.equal(updated.canonOverrides.length, 2);
  assert.equal(updated.cast[0].avatar, 'https://cdn.example.com/kana.jpg');
  assert.equal(updated.cast[0].motivation, 'Focus strictly on stage acting.');
  assert.equal(updated.lorebooks[0].content, 'Reformed without Kana Arima.');

  await assert.rejects(() => svc.assistOriginalStory({ step: 'invalid_step', context: {} }), /step/i);
  for (const step of ['premise', 'cast', 'lore', 'opening']) {
    const res = await svc.assistOriginalStory({ step, context: { title: 'Starlight Ruin' } });
    assert.ok(res.suggestion && typeof res.suggestion === 'object');
  }
});

test('Slice 5: HTTP /api/stories* CRUD, draft privacy/RBAC, likes, session creation, SSE wiki compile & Express page routes', async () => {
  const { aiOrchestrator } = await import('../backend/ai/index.js');
  const mockProvider = {
    providerName: 'ci-test',
    async generateReply() {
      return 'Deterministic mock reply.';
    },
    async *generateReplyStream() {
      yield 'Deterministic ';
      yield 'stream.';
    },
    async generateRaw({ prompt = '' } = {}) {
      if (prompt.includes('CANON OVERRIDES')) {
        return JSON.stringify({
          worldPremise: 'Ai survives and Kana rejects the idol contract.',
          worldRules: 'Ai mentors B-Komachi.',
          arcs: [{ id: 'arc_1', title: 'Aftermath', summary: 'Altered canon', startingScene: 'Agency hallway.', canonMilestones: ['Kana declines offer'], activeCastNames: ['Kana Arima'] }],
          castUpdates: [{ name: 'Kana Arima', motivation: 'Acting career', frictionTrigger: 'Idol pressure', canonArcIntro: 'Refused idol offer' }],
          loreUpdates: [{ title: 'Strawberry Productions', content: 'Updated agency lore.' }],
          eventDeck: [{ id: 'ev_1', title: 'Audition', description: 'Film audition', triggerHint: '', weight: 1 }],
          summary: 'Applied canon overrides cleanly.'
        });
      }
      if (prompt.includes('Assist the author with step "premise"')) {
        return JSON.stringify({
          premise: { title: 'Ash & Iron', tagline: 'Steel meets sorcery', worldPremise: 'An empire runs on ash.', worldRules: 'No resurrection.', toneStyle: 'Gritty', genreTags: ['Fantasy'] }
        });
      }
      if (prompt.includes('Assist the author with step "cast"')) {
        return JSON.stringify({
          cast: [{ name: 'Vex', roleTier: 'lead', appearance: 'Ashen coat', personality: 'Blunt', motivation: 'Survive', frictionTrigger: 'Betrayal', speechStyle: 'Curt', keywords: ['vex'], isPlayableCanon: false }]
        });
      }
      if (prompt.includes('Assist the author with step "lore"')) {
        return JSON.stringify({
          lorebooks: [{ title: 'Ash Foundry', category: 'location', keywords: ['foundry'], content: 'Industrial heart of the capital.', priority: 7, cooldownTurns: 2, arcScope: '' }]
        });
      }
      if (prompt.includes('Assist the author with step "opening"')) {
        return JSON.stringify({
          startingHooks: [{ title: 'Gate Watch', summary: 'Night patrol', openingScene: 'Sparks drift over the iron bridge.', activeCastNames: ['Vex'] }]
        });
      }
      return JSON.stringify({
        title: 'Terraria Universe',
        tagline: 'Blocks, bosses, and corruption',
        genreTags: ['Sandbox', 'Adventure'],
        worldPremise: 'A living world of biomes and ancient bosses.',
        worldRules: 'Day/night boss cycles apply.',
        toneStyle: 'Adventurous ensemble.',
        arcs: [{ id: 'arc_pre_hardmode', title: 'Pre-Hardmode', summary: 'First nights', startingScene: 'Forest clearing at dawn.', canonMilestones: ['Eye of Cthulhu'], activeCastNames: ['Guide'] }],
        eventDeck: [{ id: 'ev_blood_moon', title: 'Blood Moon', description: 'Monsters swarm.', triggerHint: 'night', weight: 2 }],
        startingHooks: [{ id: 'hook_forest', title: 'Spawn Point', summary: 'Wake in the forest', openingScene: 'The Guide waves beside a wooden workbench.', activeCastNames: ['Guide'] }],
        cast: [{ name: 'Guide', roleTier: 'lead', appearance: 'Brown tunic', personality: 'Helpful', motivation: 'Protect survivors', frictionTrigger: 'Voodoo doll', speechStyle: 'Informative', canonArcIntro: 'Knows crafting recipes.', keywords: ['guide'], isPlayableCanon: true }],
        lorebooks: [{ title: 'Corruption', category: 'location', keywords: ['corruption'], content: 'Purple biome spreading across the world.', priority: 8, cooldownTurns: 2, arcScope: '' }]
      });
    }
  };
  aiOrchestrator.registerProvider('gemini', mockProvider);
  aiOrchestrator.registerProvider('ollama', mockProvider);

  const originalFetch = globalThis.fetch;
  let serverInstance = null;

  try {
    const serverMod = await import('../server.js');
    serverInstance = serverMod.serverInstance;
    const httpServer = serverMod.httpServer;
    if (!httpServer.listening) {
      const { once } = await import('node:events');
      await once(httpServer, 'listening');
    }
    const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

    // Stub external wiki fetches while passing through loopback HTTP calls to our test server
    globalThis.fetch = async (input, init) => {
      const reqUrl = typeof input === 'string' ? input : input.url;
      if (reqUrl.startsWith(baseUrl)) {
        return originalFetch(input, init);
      }
      if (reqUrl.includes('list=categorymembers')) {
        if (reqUrl.includes('Category%3ACharacters')) {
          return new Response(JSON.stringify({ query: { categorymembers: [{ title: 'Guide' }, { title: 'Merchant' }] } }), { status: 200 });
        }
        if (reqUrl.includes('Category%3AStory_Arcs')) {
          return new Response(JSON.stringify({ query: { categorymembers: [{ title: 'Pre-Hardmode' }] } }), { status: 200 });
        }
        return new Response(JSON.stringify({ query: { categorymembers: [] } }), { status: 200 });
      }
      if (reqUrl.includes('prop=pageimages')) {
        return new Response(JSON.stringify({
          query: {
            pages: {
              '1': { title: 'Guide', thumbnail: { source: 'https://cdn.example.com/guide.png' }, extract: 'First NPC.' }
            }
          }
        }), { status: 200 });
      }
      if (reqUrl.includes('action=parse')) {
        return new Response(JSON.stringify({
          parse: {
            title: 'Guide',
            text: { '*': '<div><figure class="pi-item pi-image"><img class="pi-image-thumbnail" src="https://cdn.example.com/guide.png"/></figure><p>Guide helps new players.</p></div>' }
          }
        }), { status: 200 });
      }
      return new Response('<html><head><meta property="og:image" content="https://cdn.example.com/terraria.png"></head><body><h1>Terraria Wiki</h1><p>Terraria is a sandbox adventure game.</p></body></html>', { status: 200 });
    };

    const registerUser = async (username) => {
      const res = await originalFetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: 'password123', displayName: username })
      });
      assert.equal(res.status, 201);
      return await res.json();
    };

    const author = await registerUser(`author_${Date.now()}`);
    const other = await registerUser(`other_${Date.now()}`);

    // Unauthenticated POST /api/stories -> 401
    const unauthCreate = await originalFetch(`${baseUrl}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'No Auth' })
    });
    assert.equal(unauthCreate.status, 401);

    // Unsafe coverImage / avatar -> 400
    const badCover = await originalFetch(`${baseUrl}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ title: 'Bad Cover', coverImage: 'data:image/svg+xml;base64,PHN2Zz4=' })
    });
    assert.equal(badCover.status, 400);

    const badCastAvatar = await originalFetch(`${baseUrl}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({
        title: 'Bad Cast',
        cast: [{ name: 'Eve', avatar: 'javascript:alert(1)' }]
      })
    });
    assert.equal(badCastAvatar.status, 400);

    // Create draft Wiki story (also verify mass assignment protection on id/likes/ownerUserId)
    const createDraftRes = await originalFetch(`${baseUrl}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({
        id: 'spoofed_id',
        likes: 999,
        ownerUserId: other.user.id,
        originType: 'wiki',
        title: 'Oshi no Ko Secret Draft',
        tagline: 'Private AU',
        coverImage: 'https://cdn.example.com/oshi.png',
        wikiSourceUrl: 'https://oshinoko.fandom.com/wiki/Oshi_no_Ko_Wiki',
        worldPremise: 'Ai survives.',
        arcs: [{ id: 'arc_1', title: 'Dome Arc', summary: 'S', startingScene: 'Backstage.', canonMilestones: [], activeCastNames: ['Kana Arima'] }],
        startingHooks: [{ id: 'hk_1', title: 'Opening', summary: 'S', openingScene: 'Curtains part.', activeCastNames: ['Kana Arima'] }],
        visibility: 'draft',
        cast: [{ name: 'Kana Arima', roleTier: 'lead', isPlayableCanon: true, keywords: ['kana'] }],
        lorebooks: [{ title: 'B-Komachi', category: 'faction', keywords: ['idol'], content: 'Idol unit.', priority: 8 }]
      })
    });
    assert.equal(createDraftRes.status, 201);
    const { story: draftStory } = await createDraftRes.json();
    assert.notEqual(draftStory.id, 'spoofed_id');
    assert.equal(draftStory.likes, 0);
    assert.equal(draftStory.ownerUserId, author.user.id);
    assert.equal(draftStory.visibility, 'draft');

    // Cross-story cast/lore ID isolation: another user passing author's cast/lore IDs must get fresh IDs and never overwrite author's rows
    const crossStoryRes = await originalFetch(`${baseUrl}/api/stories`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({
        title: 'Other Story',
        visibility: 'draft',
        cast: [{ id: draftStory.cast[0].id, name: 'Hijacked Cast' }],
        lorebooks: [{ id: draftStory.lorebooks[0].id, title: 'Hijacked Lore', content: 'Hijacked' }]
      })
    });
    assert.equal(crossStoryRes.status, 201);
    const { story: otherStory } = await crossStoryRes.json();
    assert.notEqual(otherStory.cast[0].id, draftStory.cast[0].id);
    assert.notEqual(otherStory.lorebooks[0].id, draftStory.lorebooks[0].id);
    const authorReloaded = await (await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`, {
      headers: { Authorization: `Bearer ${author.token}` }
    })).json();
    assert.equal(authorReloaded.story.cast[0].name, 'Kana Arima');
    assert.equal(authorReloaded.story.lorebooks[0].title, 'B-Komachi');
    await originalFetch(`${baseUrl}/api/stories/${otherStory.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${other.token}` }
    });

    // Draft privacy on GET /api/stories, ?mine=true, GET /api/stories/:id, PUT, DELETE, POST sessions
    const anonList = await (await originalFetch(`${baseUrl}/api/stories`)).json();
    assert.equal(anonList.stories.some(s => s.id === draftStory.id), false);

    const otherList = await (await originalFetch(`${baseUrl}/api/stories`, {
      headers: { Authorization: `Bearer ${other.token}` }
    })).json();
    assert.equal(otherList.stories.some(s => s.id === draftStory.id), false);

    const unauthMine = await originalFetch(`${baseUrl}/api/stories?mine=true`);
    assert.equal(unauthMine.status, 401);

    const authorMine = await (await originalFetch(`${baseUrl}/api/stories?mine=true`, {
      headers: { Authorization: `Bearer ${author.token}` }
    })).json();
    assert.equal(authorMine.stories.some(s => s.id === draftStory.id), true);

    assert.equal((await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`)).status, 401);
    assert.equal((await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`, {
      headers: { Authorization: `Bearer ${other.token}` }
    })).status, 403);
    assert.equal((await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`, {
      headers: { Authorization: `Bearer ${author.token}` }
    })).status, 200);

    assert.equal((await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({ title: 'Hijack' })
    })).status, 403);

    assert.equal((await originalFetch(`${baseUrl}/api/stories/${draftStory.id}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({})
    })).status, 403);

    // Publish draft via PUT
    const pubRes = await originalFetch(`${baseUrl}/api/stories/${draftStory.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ visibility: 'public', title: 'Oshi no Ko Public AU' })
    });
    assert.equal(pubRes.status, 200);
    const { story: pubStory } = await pubRes.json();
    assert.equal(pubStory.visibility, 'public');

    // Public list filters
    const wikiFiltered = await (await originalFetch(`${baseUrl}/api/stories?origin=wiki&q=Oshi`)).json();
    assert.equal(wikiFiltered.stories.some(s => s.id === pubStory.id), true);
    const origFiltered = await (await originalFetch(`${baseUrl}/api/stories?origin=original&q=Oshi`)).json();
    assert.equal(origFiltered.stories.some(s => s.id === pubStory.id), false);

    // Likes toggle
    const likeRes = await originalFetch(`${baseUrl}/api/stories/${pubStory.id}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({ liked: true })
    });
    assert.equal(likeRes.status, 200);
    assert.deepEqual(await likeRes.json(), { liked: true, isLiked: true, likes: 1 });

    // Create Story Session (canon validation + valid canon session)
    const badCanonSess = await originalFetch(`${baseUrl}/api/stories/${pubStory.id}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({ playerRoleType: 'canon', canonCastId: 'missing_cast' })
    });
    assert.equal(badCanonSess.status, 400);

    const sessRes = await originalFetch(`${baseUrl}/api/stories/${pubStory.id}/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${other.token}` },
      body: JSON.stringify({
        startingArcId: 'arc_1',
        playerRoleType: 'canon',
        canonCastId: pubStory.cast[0].id,
        canonStrictness: 'butterfly',
        sessionOverrides: [{ id: 'ov_p1', type: 'add_fact', target: 'Player', replacement: 'Kana trusts the producer.' }]
      })
    });
    assert.equal(sessRes.status, 201);
    const sessBody = await sessRes.json();
    assert.equal(sessBody.session.mode, 'story');
    assert.equal(sessBody.session.characterId, null);
    assert.equal(sessBody.session.storyId, pubStory.id);
    assert.equal(sessBody.session.storyConfig.canonStrictness, 'butterfly');
    assert.equal(sessBody.session.narrativeState.story.arcId, 'arc_1');
    assert.equal(sessBody.session.messages.length, 1);

    // Wiki Discover SSRF & Success
    const ssrfRes = await originalFetch(`${baseUrl}/api/stories/wiki/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ url: 'http://127.0.0.1/admin' })
    });
    assert.equal(ssrfRes.status, 400);

    const spoofHostRes = await originalFetch(`${baseUrl}/api/stories/wiki/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ url: 'https://fandom.com.evil.com/wiki/Test' })
    });
    assert.equal(spoofHostRes.status, 400);

    // 302 Redirect SSRF in discoverUniverse must return 400 instead of swallowing ValidationError
    globalThis.fetch = async (input, init) => {
      const reqUrl = typeof input === 'string' ? input : input.url;
      if (reqUrl.startsWith(baseUrl)) return originalFetch(input, init);
      if (reqUrl.includes('RedirectSSRF')) {
        return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
      }
      return new Response(JSON.stringify({ query: { categorymembers: [] } }), { status: 200 });
    };
    const redirectSsrfRes = await originalFetch(`${baseUrl}/api/stories/wiki/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ url: 'https://terraria.wiki.gg/wiki/RedirectSSRF' })
    });
    assert.equal(redirectSsrfRes.status, 400);

    // Restore wiki stub for normal discovery & compile
    globalThis.fetch = async (input, init) => {
      const reqUrl = typeof input === 'string' ? input : input.url;
      if (reqUrl.startsWith(baseUrl)) return originalFetch(input, init);
      if (reqUrl.includes('list=categorymembers')) {
        if (reqUrl.includes('Category%3ACharacters')) {
          return new Response(JSON.stringify({ query: { categorymembers: [{ title: 'Guide' }, { title: 'Merchant' }] } }), { status: 200 });
        }
        if (reqUrl.includes('Category%3AStory_Arcs')) {
          return new Response(JSON.stringify({ query: { categorymembers: [{ title: 'Pre-Hardmode' }] } }), { status: 200 });
        }
        return new Response(JSON.stringify({ query: { categorymembers: [] } }), { status: 200 });
      }
      if (reqUrl.includes('prop=pageimages')) {
        return new Response(JSON.stringify({
          query: {
            pages: {
              '1': { title: 'Guide', thumbnail: { source: 'https://cdn.example.com/guide.png' }, extract: 'First NPC.' }
            }
          }
        }), { status: 200 });
      }
      if (reqUrl.includes('action=parse')) {
        return new Response(JSON.stringify({
          parse: {
            title: 'Guide',
            text: { '*': '<div><figure class="pi-item pi-image"><img class="pi-image-thumbnail" src="https://cdn.example.com/guide.png"/></figure><p>Guide helps new players.</p></div>' }
          }
        }), { status: 200 });
      }
      return new Response('<html><head><meta property="og:image" content="https://cdn.example.com/terraria.png"></head><body><h1>Terraria Wiki</h1><p>Terraria is a sandbox adventure game.</p></body></html>', { status: 200 });
    };

    const discoverRes = await originalFetch(`${baseUrl}/api/stories/wiki/discover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ url: 'https://terraria.wiki.gg/wiki/Terraria_Wiki' })
    });
    assert.equal(discoverRes.status, 200);
    const manifest = await discoverRes.json();
    assert.ok(manifest.castCandidates.length >= 2);

    // Wiki Compile SSE (400 before headers on invalid URL, SSE stream on valid URL)
    const badCompileRes = await originalFetch(`${baseUrl}/api/stories/wiki/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ sourceUrl: 'http://127.0.0.1/bad' })
    });
    assert.equal(badCompileRes.status, 400);

    const compileRes = await originalFetch(`${baseUrl}/api/stories/wiki/compile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({
        sourceUrl: 'https://terraria.wiki.gg/wiki/Terraria_Wiki',
        siteOrigin: 'https://terraria.wiki.gg',
        selectedCastTitles: ['Guide'],
        selectedArcTitles: ['Pre-Hardmode'],
        selectedLoreTitles: []
      })
    });
    assert.equal(compileRes.status, 200);
    assert.match(compileRes.headers.get('content-type') || '', /text\/event-stream/i);
    const sseText = await compileRes.text();
    const frames = sseText
      .split('\n\n')
      .map(block => block.trim())
      .filter(block => block.startsWith('data: '))
      .map(block => JSON.parse(block.slice(6)));
    assert.ok(frames.some(f => f.step === 'crawling'));
    const doneFrame = frames.find(f => f.done === true);
    assert.ok(doneFrame?.draft?.title, 'Missing done frame; received: ' + JSON.stringify(frames));

    // Apply Overrides & Assist
    const applyRes = await originalFetch(`${baseUrl}/api/stories/wiki/apply-overrides`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({
        draft: pubStory,
        canonOverrides: [{ id: 'ov_1', type: 'delete_event', target: 'Ai dies', replacement: 'Ai lives' }]
      })
    });
    assert.equal(applyRes.status, 200);
    const applied = await applyRes.json();
    assert.equal(applied.draft.canonOverrides.length, 1);

    const assistRes = await originalFetch(`${baseUrl}/api/stories/assist`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${author.token}` },
      body: JSON.stringify({ step: 'premise', context: { idea: 'Ash empire' } })
    });
    assert.equal(assistRes.status, 200);
    const assisted = await assistRes.json();
    assert.equal(assisted.suggestion.premise.title, 'Ash & Iron');

    // Delete Story RBAC & cleanup
    assert.equal((await originalFetch(`${baseUrl}/api/stories/${pubStory.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${other.token}` }
    })).status, 403);
    const delRes = await originalFetch(`${baseUrl}/api/stories/${pubStory.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${author.token}` }
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { deleted: true, id: pubStory.id });

    // Express HTML routes & canonical 301 redirects
    const storiesHtml = await originalFetch(`${baseUrl}/stories`);
    assert.equal(storiesHtml.status, 200);
    assert.match(storiesHtml.headers.get('content-type') || '', /text\/html/i);

    const redirStories = await originalFetch(`${baseUrl}/stories.html?origin=wiki`, { redirect: 'manual' });
    assert.equal(redirStories.status, 301);
    assert.equal(redirStories.headers.get('location'), '/stories?origin=wiki');

    const redirCreate = await originalFetch(`${baseUrl}/create-story.html`, { redirect: 'manual' });
    assert.equal(redirCreate.status, 301);
    assert.equal(redirCreate.headers.get('location'), '/create-story');

    const redirStory = await originalFetch(`${baseUrl}/story.html?id=abc`, { redirect: 'manual' });
    assert.equal(redirStory.status, 301);
    assert.equal(redirStory.headers.get('location'), '/story?id=abc');

    // Guarded Express routes: 200 HTML when M3 HTML pages exist, 404 JSON (never 500 ENOENT) when absent
    const createStoryRes = await originalFetch(`${baseUrl}/create-story`);
    if (existsSync(path.resolve('frontend/create-story.html'))) {
      assert.equal(createStoryRes.status, 200);
      assert.match(createStoryRes.headers.get('content-type') || '', /text\/html/i);
    } else {
      assert.equal(createStoryRes.status, 404);
    }

    const storyPageRes = await originalFetch(`${baseUrl}/story`);
    if (existsSync(path.resolve('frontend/story.html'))) {
      assert.equal(storyPageRes.status, 200);
      assert.match(storyPageRes.headers.get('content-type') || '', /text\/html/i);
    } else {
      assert.equal(storyPageRes.status, 404);
    }
  } finally {
    globalThis.fetch = originalFetch;
    await serverInstance?.stop();
  }
});
