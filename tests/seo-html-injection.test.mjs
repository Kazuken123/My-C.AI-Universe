import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';

function writeFile(root, rel, body) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, body);
}

function makeStaticExportDir() {
  const dir = fs.mkdtempSync(path.join(process.env.DATA_DIR || os.tmpdir(), 'cai-seo-out-'));
  writeFile(dir, 'index.html', '<!doctype html><html><head><title>Home</title></head><body><main>Home</main></body></html>');
  writeFile(dir, '404.html', '<!doctype html><html><head><title>404</title></head><body><h1>Not Found</h1></body></html>');
  writeFile(dir, 'characters.html', '<!doctype html><html><head><title>Characters</title><meta name="description" content="Default"></head><body><main>Catalog</main></body></html>');
  writeFile(dir, 'characters/_shell.html', '<!doctype html><html><head><title>Character Shell</title><meta name="description" content="Default"></head><body><main>Profile Shell</main></body></html>');
  writeFile(dir, 'stories.html', '<!doctype html><html><head><title>Stories</title><meta name="description" content="Default"></head><body><main>Stories</main></body></html>');
  writeFile(dir, 'stories/_shell.html', '<!doctype html><html><head><title>Story Shell</title><meta name="description" content="Default"></head><body><main>Story Shell</main></body></html>');
  return dir;
}

test('Express injects canonical metadata, JSON-LD, directory links, enforces draft 404s, escapes XSS, and invalidates cache', async () => {
  const { createApp } = await import('../backend/app.js');
  const { characterRepository, storyRepository } = await import('../backend/repositories/index.js');
  const { seoHtmlService } = await import('../backend/services/seo-html.service.js');

  const staticDir = makeStaticExportDir();
  const appServer = createApp({ staticWebDir: staticDir });
  const srv = appServer.start(0);

  const publicCharId = `seo-char-${Date.now()}`;
  const xssCharId = `seo-xss-${Date.now()}`;
  const publicStoryId = `seo-story-pub-${Date.now()}`;
  const draftStoryId = `seo-story-draft-${Date.now()}`;

  try {
    if (!srv.listening) await once(srv, 'listening');
    const base = `http://127.0.0.1:${srv.address().port}`;
    seoHtmlService.clearCache();

    await characterRepository.save({
      id: publicCharId,
      name: 'Frieren',
      tagline: 'An elven mage wandering the northern lands.',
      greeting: 'The sun is setting already.',
      personality: 'Calm, observant, and fond of collecting obscure folk spells.',
      background: 'Traveled with the Hero party for ten years.',
      categories: ['Anime', 'Fantasy'],
      avatar: '/assets/avatars/frieren.png',
      creator: '@community',
      interactions: 42,
      likes: 12
    });

    await characterRepository.save({
      id: xssCharId,
      name: 'Malicious <script>alert(1)</script>',
      tagline: '"><img src=x onerror=alert(2)>',
      greeting: '</script><script>alert(3)</script>',
      personality: 'Tests escaping & quotes "single" \'double\'.',
      categories: ['<b>Test</b>'],
      creator: '@tester'
    });

    await storyRepository.saveStoryWithAssets(
      {
        id: publicStoryId,
        originType: 'original',
        title: 'Starlight Conservatory',
        tagline: 'An academy floating above a silent nebula.',
        worldPremise: 'Young mages chart forgotten constellations while factions vie for ancient astrolabes.',
        genreTags: ['Fantasy', 'Mystery'],
        visibility: 'public',
        creator: '@community'
      },
      [
        { name: 'Lyra Vance', roleTier: 'lead' },
        { name: 'Orin Kade', roleTier: 'supporting' }
      ],
      []
    );

    await storyRepository.saveStoryWithAssets(
      {
        id: draftStoryId,
        originType: 'original',
        title: 'TOP SECRET DRAFT WORLD',
        tagline: 'SECRET_DRAFT_LEAK_SENTINEL',
        worldPremise: 'PRIVATE_PREMISE_SENTINEL',
        genreTags: ['Secret'],
        visibility: 'draft',
        ownerUserId: null,
        creator: '@owner'
      },
      [{ name: 'Secret NPC', roleTier: 'lead' }],
      []
    );

    const fetchHtml = async (urlPath) => {
      const res = await fetch(`${base}${urlPath}`, {
        redirect: 'manual',
        headers: { Accept: 'text/html' }
      });
      return { status: res.status, html: await res.text(), location: res.headers.get('location') };
    };

    // 1. Canonical character profile returns HTTP 200 with metadata, OG, JSON-LD, and visible preview
    const charRes = await fetchHtml(`/characters/${publicCharId}`);
    assert.equal(charRes.status, 200);
    assert.equal(charRes.location, null);
    assert.match(charRes.html, /<title>Frieren — My C\.AI Universe<\/title>/);
    assert.match(charRes.html, /<meta name="description" content="An elven mage wandering the northern lands/);
    assert.match(charRes.html, new RegExp(`<link rel="canonical" href="[^"]*/characters/${publicCharId}">`));
    assert.match(charRes.html, /property="og:title" content="Frieren — My C\.AI Universe"/);
    assert.match(charRes.html, /type="application\/ld\+json"/);
    assert.match(charRes.html, /The sun is setting already\./);
    assert.match(charRes.html, new RegExp(`href="/chat/${publicCharId}"`));

    // 2. Canonical public story returns HTTP 200 (no 302) with title, premise, cast, canonical link
    const storyRes = await fetchHtml(`/stories/${publicStoryId}`);
    assert.equal(storyRes.status, 200);
    assert.equal(storyRes.location, null);
    assert.match(storyRes.html, /<title>Starlight Conservatory — Story World · My C\.AI Universe<\/title>/);
    assert.match(storyRes.html, new RegExp(`<link rel="canonical" href="[^"]*/stories/${publicStoryId}">`));
    assert.match(storyRes.html, /Young mages chart forgotten constellations/);
    assert.match(storyRes.html, /Lyra Vance/);
    assert.match(storyRes.html, /Orin Kade/);

    // 3. Directory pages expose crawlable links to all public entities and exclude draft stories
    const charsDir = await fetchHtml('/characters');
    assert.equal(charsDir.status, 200);
    assert.match(charsDir.html, new RegExp(`<a href="/characters/${publicCharId}">Frieren</a>`));

    const storiesDir = await fetchHtml('/stories');
    assert.equal(storiesDir.status, 200);
    assert.match(storiesDir.html, new RegExp(`<a href="/stories/${publicStoryId}">Starlight Conservatory</a>`));
    assert.doesNotMatch(storiesDir.html, /SECRET_DRAFT_LEAK_SENTINEL/);
    assert.doesNotMatch(storiesDir.html, new RegExp(draftStoryId));

    // 4. Nonexistent entity and unauthenticated draft story return HTTP 404 with zero leakage
    const missingChar = await fetchHtml('/characters/does-not-exist');
    assert.equal(missingChar.status, 404);

    const draftRes = await fetchHtml(`/stories/${draftStoryId}`);
    assert.equal(draftRes.status, 404);
    assert.doesNotMatch(draftRes.html, /TOP SECRET DRAFT WORLD/);
    assert.doesNotMatch(draftRes.html, /SECRET_DRAFT_LEAK_SENTINEL/);
    assert.doesNotMatch(draftRes.html, /PRIVATE_PREMISE_SENTINEL/);

    // 5. XSS payloads are escaped in HTML text, attributes, and JSON-LD
    const xssRes = await fetchHtml(`/characters/${xssCharId}`);
    assert.equal(xssRes.status, 200);
    const cheerio = await import('cheerio');
    const $xss = cheerio.load(xssRes.html);
    assert.equal($xss('script:not([type="application/ld+json"])').length, 0);
    assert.equal($xss('img[onerror]').length, 0);
    assert.equal($xss('h1 script').length, 0);
    assert.equal($xss('blockquote script').length, 0);
    assert.equal($xss('li b').length, 0);
    assert.equal($xss('h1').text(), 'Malicious <script>alert(1)</script>');
    const jsonLdRaw = $xss('script[type="application/ld+json"]').html() || '';
    assert.doesNotMatch(jsonLdRaw, /<\/script>/i);
    assert.match(jsonLdRaw, /\\u003cscript\\u003ealert\(1\)\\u003c\/script\\u003e/);
    assert.match(xssRes.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);

    // 6. Cache invalidation updates served HTML immediately after mutation
    const updatedChar = await characterRepository.findById(publicCharId);
    updatedChar.tagline = 'Updated tagline after cache invalidation.';
    await characterRepository.save(updatedChar);

    // Before invalidation, cached HTML still has old tagline
    const cachedRes = await fetchHtml(`/characters/${publicCharId}`);
    assert.match(cachedRes.html, /An elven mage wandering the northern lands\./);

    // After invalidation, fresh HTML reflects the updated tagline
    seoHtmlService.invalidateCharacter(publicCharId);
    const refreshedRes = await fetchHtml(`/characters/${publicCharId}`);
    assert.match(refreshedRes.html, /Updated tagline after cache invalidation\./);
  } finally {
    await characterRepository.deleteById(publicCharId).catch(() => {});
    await characterRepository.deleteById(xssCharId).catch(() => {});
    await storyRepository.deleteById(publicStoryId).catch(() => {});
    await storyRepository.deleteById(draftStoryId).catch(() => {});
    seoHtmlService.clearCache();
    srv.closeAllConnections?.();
    await appServer.stop();
    fs.rmSync(staticDir, { recursive: true, force: true });
  }
});

test('stripTrailingSlashes removes trailing slashes in linear time without regex backtracking', async () => {
  const { stripTrailingSlashes } = await import('../backend/services/seo-html.service.js');

  assert.equal(stripTrailingSlashes('https://example.com///'), 'https://example.com');
  assert.equal(stripTrailingSlashes('https://example.com/'), 'https://example.com');
  assert.equal(stripTrailingSlashes('https://example.com'), 'https://example.com');
  assert.equal(stripTrailingSlashes('////'), '');
  assert.equal(stripTrailingSlashes(''), '');

  const pathological = `http://${'/'.repeat(60000)}a`;
  const start = performance.now();
  const result = stripTrailingSlashes(pathological);
  const elapsedMs = performance.now() - start;

  assert.equal(result, pathological);
  assert.ok(elapsedMs < 50, `Expected linear-time execution (<50ms), took ${elapsedMs.toFixed(2)}ms`);
});
