import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '../..');

function collectRouteFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectRouteFiles(fullPath));
    } else if (entry.name === 'page.tsx' || entry.name === 'layout.tsx') {
      results.push(fullPath);
    }
  }
  return results;
}

test('getSiteUrl resolves NEXT_PUBLIC_SITE_URL and falls back to default origin', async () => {
  const { DEFAULT_SITE_URL, getSiteUrl } = await import('../../lib/seo.ts');

  assert.equal(getSiteUrl(undefined).origin, DEFAULT_SITE_URL);
  assert.equal(getSiteUrl('').origin, DEFAULT_SITE_URL);
  assert.equal(getSiteUrl('   ').origin, DEFAULT_SITE_URL);
  assert.equal(getSiteUrl('not-a-valid-url').origin, DEFAULT_SITE_URL);
  assert.equal(getSiteUrl('javascript:alert(1)').origin, DEFAULT_SITE_URL);
  assert.equal(getSiteUrl('https://example.com/nested/path/').origin, 'https://example.com');
  assert.equal(getSiteUrl('http://localhost:3001/').origin, 'http://localhost:3001');
});

test('buildRootMetadata returns metadataBase, Open Graph, Twitter, manifest, and robots', async () => {
  const {
    DEFAULT_DESCRIPTION,
    DEFAULT_OG_IMAGE_HEIGHT,
    DEFAULT_OG_IMAGE_PATH,
    DEFAULT_OG_IMAGE_WIDTH,
    DEFAULT_SITE_URL,
    DEFAULT_TITLE,
    SITE_NAME,
    buildRootMetadata,
  } = await import('../../lib/seo.ts');

  const meta = buildRootMetadata(undefined);
  assert.equal(meta.metadataBase?.origin, DEFAULT_SITE_URL);
  assert.equal(meta.title, DEFAULT_TITLE);
  assert.equal(meta.description, DEFAULT_DESCRIPTION);
  assert.equal(meta.alternates?.canonical, '/');
  assert.equal(meta.manifest, '/site.webmanifest');
  assert.deepEqual(meta.robots, { index: true, follow: true });

  assert.equal(meta.openGraph?.type, 'website');
  assert.equal(meta.openGraph?.siteName, SITE_NAME);
  assert.equal(meta.openGraph?.title, DEFAULT_TITLE);
  assert.equal(meta.openGraph?.description, DEFAULT_DESCRIPTION);
  assert.equal(meta.openGraph?.url, '/');
  assert.ok(Array.isArray(meta.openGraph?.images));
  assert.equal(meta.openGraph.images[0].url, DEFAULT_OG_IMAGE_PATH);
  assert.equal(meta.openGraph.images[0].width, DEFAULT_OG_IMAGE_WIDTH);
  assert.equal(meta.openGraph.images[0].height, DEFAULT_OG_IMAGE_HEIGHT);

  assert.equal(meta.twitter?.card, 'summary_large_image');
  assert.equal(meta.twitter?.title, DEFAULT_TITLE);
  assert.equal(meta.twitter?.description, DEFAULT_DESCRIPTION);
  assert.deepEqual(meta.twitter?.images, [DEFAULT_OG_IMAGE_PATH]);
});

test('buildPageMetadata formats titles, canonicals, social tags, and noIndex robots', async () => {
  const { DEFAULT_OG_IMAGE_PATH, SITE_NAME, buildPageMetadata } = await import('../../lib/seo.ts');

  const publicMeta = buildPageMetadata({
    title: 'AI Character Catalog',
    description: 'Browse AI characters for interactive roleplay.',
    path: '/characters/',
  });

  assert.equal(publicMeta.title, `AI Character Catalog · ${SITE_NAME}`);
  assert.equal(publicMeta.description, 'Browse AI characters for interactive roleplay.');
  assert.equal(publicMeta.alternates?.canonical, '/characters');
  assert.equal(publicMeta.openGraph?.url, '/characters');
  assert.equal(publicMeta.openGraph?.title, `AI Character Catalog · ${SITE_NAME}`);
  assert.equal(publicMeta.twitter?.card, 'summary_large_image');
  assert.deepEqual(publicMeta.twitter?.images, [DEFAULT_OG_IMAGE_PATH]);
  assert.deepEqual(publicMeta.robots, { index: true, follow: true });

  const privateMeta = buildPageMetadata({
    title: 'Admin Console',
    description: 'Administrative workspace.',
    path: '/admin',
    noIndex: true,
  });

  assert.deepEqual(privateMeta.robots, { index: false, follow: false });
  assert.equal(privateMeta.alternates?.canonical, '/admin');
});

test('JSON-LD builders produce valid Schema.org payloads and escape < characters', async () => {
  const {
    DEFAULT_OG_IMAGE_PATH,
    SITE_NAME,
    buildCollectionPageJsonLd,
    buildWebApplicationJsonLd,
    buildWebSiteJsonLd,
    serializeJsonLd,
  } = await import('../../lib/seo.ts');

  const customSite = 'https://universe.example.com';

  const webSite = buildWebSiteJsonLd(customSite);
  assert.equal(webSite['@context'], 'https://schema.org');
  assert.equal(webSite['@type'], 'WebSite');
  assert.equal(webSite.name, SITE_NAME);
  assert.equal(webSite.url, `${customSite}/`);

  const webApp = buildWebApplicationJsonLd(customSite);
  assert.equal(webApp['@context'], 'https://schema.org');
  assert.equal(webApp['@type'], 'WebApplication');
  assert.equal(webApp.applicationCategory, 'EntertainmentApplication');
  assert.equal(webApp.operatingSystem, 'Web');
  assert.equal(webApp.image, `${customSite}${DEFAULT_OG_IMAGE_PATH}`);

  const collection = buildCollectionPageJsonLd({
    name: 'Interactive Story Worlds · My C.AI Universe',
    description: 'Explore interactive story worlds.',
    path: '/stories',
    siteUrl: customSite,
  });
  assert.equal(collection['@context'], 'https://schema.org');
  assert.equal(collection['@type'], 'CollectionPage');
  assert.equal(collection.url, `${customSite}/stories`);
  assert.deepEqual(collection.isPartOf, {
    '@type': 'WebSite',
    name: SITE_NAME,
    url: `${customSite}/`,
  });

  const unsafePayload = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: 'Test </script><script>alert(1)</script>',
  };
  const serialized = serializeJsonLd(unsafePayload);
  assert.equal(serialized.includes('<'), false);
  assert.equal(serialized.includes('\\u003c/script>'), true);
  assert.deepEqual(JSON.parse(serialized), unsafePayload);
});

test('og-cover.png exists with exact 1200x630 PNG dimensions', () => {
  const ogPath = path.join(FRONTEND_DIR, 'public/images/og-cover.png');
  assert.equal(fs.existsSync(ogPath), true, 'Expected public/images/og-cover.png to exist');

  const buf = fs.readFileSync(ogPath);
  assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'Expected valid PNG header');
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  assert.equal(width, 1200);
  assert.equal(height, 630);
});

test('exported metadata and site.webmanifest contain no prohibited backend jargon', async () => {
  const { PROHIBITED_JARGON_TERMS } = await import('../../lib/seo.ts');

  const manifestPath = path.join(FRONTEND_DIR, 'public/site.webmanifest');
  const manifestRaw = fs.readFileSync(manifestPath, 'utf8');
  const manifestJson = JSON.parse(manifestRaw);
  assert.equal(typeof manifestJson.name, 'string');
  assert.equal(typeof manifestJson.description, 'string');

  const filesToCheck = [
    manifestPath,
    ...collectRouteFiles(path.join(FRONTEND_DIR, 'app')),
  ];

  for (const filePath of filesToCheck) {
    const contentLower = fs.readFileSync(filePath, 'utf8').toLowerCase();
    for (const term of PROHIBITED_JARGON_TERMS) {
      assert.equal(
        contentLower.includes(term),
        false,
        `Found prohibited backend jargon "${term}" in ${path.relative(FRONTEND_DIR, filePath)}`,
      );
    }
  }
});

test('all non-homepage hidden, private, auth, and admin routes configure noIndex: true', () => {
  const privateRouteFiles = [
    'app/stories/page.tsx',
    'app/auth/layout.tsx',
    'app/reset-password/layout.tsx',
    'app/profile/layout.tsx',
    'app/profile-setup/page.tsx',
    'app/personas/layout.tsx',
    'app/chats/page.tsx',
    'app/admin/layout.tsx',
    'app/response-lab/page.tsx',
  ];

  for (const relPath of privateRouteFiles) {
    const fullPath = path.join(FRONTEND_DIR, relPath);
    assert.equal(fs.existsSync(fullPath), true, `Expected ${relPath} to exist`);
    const source = fs.readFileSync(fullPath, 'utf8');
    assert.match(source, /noIndex:\s*true/, `Expected ${relPath} to set noIndex: true`);
  }
});
