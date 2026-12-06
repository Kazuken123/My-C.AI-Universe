import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Discover mode toggle sits above topbar and universe hero hides cleanly when hidden', () => {
  const indexHtml = read('frontend/index.html');
  const charCatalog = read('nextjs-frontend/components/characters/character-catalog.tsx');
  const storyCatalog = read('nextjs-frontend/components/story/story-catalog.tsx');
  const orbitCss = read('frontend/css/orbit.css');
  const atlasCss = read('frontend/css/atlas.css');

  assert.match(
    indexHtml,
    /<nav class="atlas-discover-mode-toggle" id="discover-mode-toggle"[\s\S]*?<\/nav>\s*(?:<!--[^>]*-->\s*)?<header class="discover-topbar universe-searchbar">/
  );
  assert.match(
    charCatalog,
    /<DiscoverModeNav active="characters" \/>\s*<header className="discover-topbar universe-searchbar">/
  );
  assert.match(
    storyCatalog,
    /<DiscoverModeNav active="stories" \/>\s*<header className="discover-topbar universe-searchbar">/
  );

  assert.match(orbitCss, /\.orbit-hero\.universe-hero\[hidden\][^{]*\{[^}]*display:\s*none\s*!important;/s);
  assert.match(orbitCss, /\.orbit-art\.universe-art\s*\{[^}]*inset:\s*-200px\b/s);
  assert.match(atlasCss, /nav\.atlas-discover-mode-toggle\s*\{[^}]*z-index:\s*5;/s);
});

test('Stories catalog keeps Oshi no Ko in the stories grid in both Express and Next.js', () => {
  const dashboardJs = read('frontend/js/dashboard.js');
  const storyCatalog = read('nextjs-frontend/components/story/story-catalog.tsx');
  const atlasCss = read('frontend/css/atlas.css');

  assert.doesNotMatch(dashboardJs, /stories\.filter\(story\s*=>\s*story\.id\s*!==\s*featured\.id\)/);
  assert.doesNotMatch(storyCatalog, /stories\.filter\(story\s*=>\s*story\.id\s*!==\s*featured\.id\)/);
  assert.match(dashboardJs, /data-discover-mode/);
  assert.match(dashboardJs, /\.island-dock'\)\?\.toggleAttribute\('hidden', nextMode === 'stories'\)/);
  assert.match(atlasCss, /\.orbit-discover\[data-discover-mode="stories"\]\s+\.bento-character-grid\.character-track\s*\{/);
});

test('Character rail uses hover-only progressive edge blur rectangles and pure horizontal scroll without bounce keyframes', () => {
  const orbitCss = read('frontend/css/orbit.css');

  assert.match(orbitCss, /\.rail-arrow\s*\{[^}]*border-radius:\s*0;[^}]*opacity:\s*0;/s);
  assert.doesNotMatch(orbitCss, /\.rail-arrow\s*\{[^}]*border-radius:\s*999px/s);
  assert.match(orbitCss, /\.character-rail:hover\s+\.rail-arrow[\s\S]*?opacity:\s*1;/);
  assert.match(orbitCss, /\.rail-arrow::before\s*\{[^}]*backdrop-filter:\s*blur\(/s);
  assert.match(orbitCss, /\.rail-arrow::after\s*\{[^}]*backdrop-filter:\s*blur\(/s);
  assert.match(orbitCss, /\.rail-prev::before\s*\{[^}]*mask-image:\s*linear-gradient\(/s);
  assert.match(orbitCss, /\.rail-prev::after\s*\{[^}]*mask-image:\s*linear-gradient\(/s);
  assert.match(orbitCss, /\.rail-next::before\s*\{[^}]*mask-image:\s*linear-gradient\(/s);
  assert.match(orbitCss, /\.rail-next::after\s*\{[^}]*mask-image:\s*linear-gradient\(/s);
  assert.doesNotMatch(orbitCss, /orbitRailSwipeNext|orbitRailSwipePrev/);
});

test('Taskbar, switch, search, and Scene spark are glassy black with right-fading taskbar glass gradient and zero purple', () => {
  const commonJs = read('frontend/js/common.js');
  const sidebarTsx = read('nextjs-frontend/components/layout/sidebar.tsx');
  const orbitCss = read('frontend/css/orbit.css');
  const atlasCss = read('frontend/css/atlas.css');

  const purpleTokens = /#c084fc|#c4b5fd|168,\s*85,\s*247|196,\s*181,\s*253|139,\s*92,\s*246/i;
  assert.doesNotMatch(commonJs, purpleTokens);
  assert.doesNotMatch(sidebarTsx, purpleTokens);
  assert.doesNotMatch(atlasCss, purpleTokens);

  const topSidebarStart = orbitCss.indexOf('[data-theme="higgsfield"] .sidebar { background:');
  const topSidebarEnd = orbitCss.indexOf(':where(button, a, input', topSidebarStart);
  assert.ok(topSidebarStart !== -1 && topSidebarEnd > topSidebarStart);
  assert.doesNotMatch(orbitCss.slice(topSidebarStart, topSidebarEnd), purpleTokens);

  const sidebarStart = orbitCss.lastIndexOf('[data-theme="higgsfield"] .sidebar {');
  const sidebarEnd = orbitCss.indexOf('.island-dock {', sidebarStart);
  assert.ok(sidebarStart !== -1 && sidebarEnd > sidebarStart);
  const sidebarSection = orbitCss.slice(sidebarStart, sidebarEnd);
  assert.doesNotMatch(sidebarSection, purpleTokens);
  assert.match(sidebarSection, /linear-gradient\(90deg,/);
  assert.match(sidebarSection, /backdrop-filter:\s*blur\(/);

  // Scene spark glassy black
  assert.match(orbitCss, /\.universe-island\s*\{[^}]*background:\s*linear-gradient\(180deg,[^}]*backdrop-filter:\s*blur\(/s);
  // Discover search glassy black
  assert.match(orbitCss, /\.orbit-discover\s+\.universe-searchbar\s+\.search-box\s*\{[^}]*background:\s*linear-gradient\(180deg,[^}]*backdrop-filter:\s*blur\(/s);
  // Character / Story switch glassy black
  assert.match(atlasCss, /nav\.atlas-discover-mode-toggle\s*\{[^}]*background:\s*linear-gradient\(180deg,[^}]*backdrop-filter:\s*blur\(/s);
  // Sidebar storyline search glassy black
  assert.match(atlasCss, /\.sidebar-storylines-filter-input\s*\{[^}]*background:\s*linear-gradient\(180deg,[^}]*backdrop-filter:\s*blur\(/s);
});
