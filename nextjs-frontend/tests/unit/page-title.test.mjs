import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import React from 'react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = path.resolve(__dirname, '../..');

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('@/')) {
      const rel = specifier.slice(2);
      const candidates = [
        path.join(FRONTEND_DIR, `${rel}.ts`),
        path.join(FRONTEND_DIR, `${rel}.tsx`),
        path.join(FRONTEND_DIR, rel, 'index.ts'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          return { url: pathToFileURL(candidate).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  APP_TITLE_NAME,
  APP_TITLE_TEMPLATE,
  formatPageTitle,
} = await import('../../lib/page-title.ts');

const { useDocumentTitle } = await import('../../hooks/use-document-title.ts');

test('formatPageTitle formats base titles, fallbacks, and deduplicates studio suffix', () => {
  assert.equal(APP_TITLE_NAME, 'My C.AI Universe');
  assert.equal(APP_TITLE_TEMPLATE, '%s · My C.AI Universe');

  assert.equal(formatPageTitle('Son Goku'), 'Son Goku · My C.AI Universe');
  assert.equal(formatPageTitle('  Sherlock Holmes  '), 'Sherlock Holmes · My C.AI Universe');
  assert.equal(
    formatPageTitle('Oshi no Ko · Story Lobby'),
    'Oshi no Ko · Story Lobby · My C.AI Universe',
  );

  // Fallback when title is missing or blank
  assert.equal(formatPageTitle(null, 'Roleplay Scene'), 'Roleplay Scene · My C.AI Universe');
  assert.equal(formatPageTitle(undefined, 'Story Lobby'), 'Story Lobby · My C.AI Universe');
  assert.equal(formatPageTitle('   ', 'Ensemble Story Scene'), 'Ensemble Story Scene · My C.AI Universe');

  // Root fallback when both title and fallback are empty
  assert.equal(formatPageTitle(null), 'My C.AI Universe');
  assert.equal(formatPageTitle('', ''), 'My C.AI Universe');
  assert.equal(formatPageTitle('My C.AI Universe'), 'My C.AI Universe');

  // Deduplicates already-suffixed strings
  assert.equal(
    formatPageTitle('Son Goku · My C.AI Universe'),
    'Son Goku · My C.AI Universe',
  );
  assert.equal(
    formatPageTitle(null, 'Roleplay Scene · My C.AI Universe'),
    'Roleplay Scene · My C.AI Universe',
  );
});

test('useDocumentTitle updates document.title via useEffect and handles SSR safely', () => {
  const internals = React.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED;
  const prevDispatcher = internals.ReactCurrentDispatcher.current;
  const prevDocument = globalThis.document;

  const recordedEffects = [];
  internals.ReactCurrentDispatcher.current = {
    useEffect(effect, deps) {
      recordedEffects.push({ effect, deps });
    },
  };

  try {
    // 1. With global document present
    const fakeDocument = { title: 'Initial Title' };
    globalThis.document = fakeDocument;

    useDocumentTitle(null, 'Roleplay Scene');
    assert.equal(recordedEffects.length, 1);
    assert.deepEqual(recordedEffects[0].deps, ['Roleplay Scene · My C.AI Universe']);
    recordedEffects[0].effect();
    assert.equal(fakeDocument.title, 'Roleplay Scene · My C.AI Universe');

    // 2. Updates when entity name resolves
    useDocumentTitle('Son Goku', 'Roleplay Scene');
    assert.equal(recordedEffects.length, 2);
    assert.deepEqual(recordedEffects[1].deps, ['Son Goku · My C.AI Universe']);
    recordedEffects[1].effect();
    assert.equal(fakeDocument.title, 'Son Goku · My C.AI Universe');

    // 3. Safe when document is undefined (SSR)
    delete globalThis.document;
    useDocumentTitle('Oshi no Ko', 'Ensemble Story Scene');
    assert.equal(recordedEffects.length, 3);
    assert.doesNotThrow(() => recordedEffects[2].effect());
  } finally {
    internals.ReactCurrentDispatcher.current = prevDispatcher;
    if (prevDocument === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDocument;
    }
  }
});

test('all 19 Next.js routes are Server Components exporting explicit base metadata.title', () => {
  const appDir = path.join(FRONTEND_DIR, 'app');
  const pageFiles = [];

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
      } else if (entry.name === 'page.tsx') {
        pageFiles.push(fullPath);
      }
    }
  }

  walk(appDir);
  assert.equal(pageFiles.length, 19, `Expected 19 page.tsx routes, found ${pageFiles.length}`);

  for (const pageFile of pageFiles) {
    const relPath = path.relative(FRONTEND_DIR, pageFile);
    const content = fs.readFileSync(pageFile, 'utf8');

    assert.equal(
      /^\s*['"]use client['"]/.test(content),
      false,
      `${relPath} must be a Server Component (no top-level 'use client') so it can export metadata`,
    );

    const hasMetadataExport =
      /export\s+const\s+metadata\b/.test(content) ||
      /export\s+(?:async\s+)?function\s+generateMetadata\b/.test(content) ||
      /export\s+\{[^}]*\bmetadata\b[^}]*\}\s+from\b/.test(content);

    assert.equal(
      hasMetadataExport,
      true,
      `${relPath} must export explicit route metadata`,
    );

    assert.equal(
      content.includes('· My C.AI Universe'),
      false,
      `${relPath} must not duplicate the studio suffix (root layout title.template appends it)`,
    );
  }
});
