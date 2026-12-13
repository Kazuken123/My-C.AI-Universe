import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('Discover mode toggle sits above topbar and universe hero hides cleanly when hidden', () => {
  const charCatalog = read('nextjs-frontend/components/characters/character-catalog.tsx');
  const storyCatalog = read('nextjs-frontend/components/story/story-catalog.tsx');
  const discoverNav = read('nextjs-frontend/components/layout/discover-mode-nav.tsx');
  const orbitCss = read('nextjs-frontend/styles/orbit.css');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');

  assert.match(discoverNav, /className="atlas-discover-mode-toggle"/);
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

test('Stories catalog keeps Oshi no Ko in the stories grid and wires discover mode in Next.js', () => {
  const storyCatalog = read('nextjs-frontend/components/story/story-catalog.tsx');
  const discoverNav = read('nextjs-frontend/components/layout/discover-mode-nav.tsx');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');

  assert.doesNotMatch(storyCatalog, /stories\.filter\(story\s*=>\s*story\.id\s*!==\s*featured\.id\)/);
  assert.match(storyCatalog, /<DiscoverModeNav active="stories" \/>/);
  assert.match(discoverNav, /href="\/stories"/);
  assert.match(atlasCss, /\.orbit-discover\[data-discover-mode="stories"\]\s+\.bento-character-grid\.character-track\s*\{/);
});

test('Character rail uses hover-only pure black edge gradients without white blur haze or bounce keyframes', () => {
  const orbitCss = read('nextjs-frontend/styles/orbit.css');
  const orbitMotionJs = read('nextjs-frontend/lib/scene/orbit-motion.js');

  assert.match(orbitCss, /\.rail-arrow\s*\{[^}]*border-radius:\s*0;[^}]*opacity:\s*0;/s);
  assert.doesNotMatch(orbitCss, /\.rail-arrow\s*\{[^}]*border-radius:\s*999px/s);
  assert.match(orbitCss, /\.character-rail:hover\s+\.rail-arrow[\s\S]*?opacity:\s*1;/);
  assert.match(orbitCss, /\.rail-prev::before\s*\{[^}]*background:\s*linear-gradient\(90deg,\s*rgba\(4,\s*5,\s*10,/s);
  assert.match(orbitCss, /\.rail-next::before\s*\{[^}]*background:\s*linear-gradient\(270deg,\s*rgba\(4,\s*5,\s*10,/s);
  assert.doesNotMatch(orbitCss, /\.rail-arrow::(?:before|after)\s*\{[^}]*backdrop-filter:/s);
  assert.doesNotMatch(orbitCss, /orbitRailSwipeNext|orbitRailSwipePrev/);
  assert.match(orbitMotionJs, /function animateScrollTo/);
});

test('Taskbar, switch, search, and Scene spark are glassy black with right-fading taskbar glass gradient and zero purple', () => {
  const shellTsx = read('nextjs-frontend/components/layout/shell-layout.tsx');
  const sidebarTsx = read('nextjs-frontend/components/layout/sidebar.tsx');
  const orbitCss = read('nextjs-frontend/styles/orbit.css');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');

  const purpleTokens = /#c084fc|#c4b5fd|168,\s*85,\s*247|196,\s*181,\s*253|139,\s*92,\s*246/i;
  assert.doesNotMatch(shellTsx, purpleTokens);
  assert.doesNotMatch(sidebarTsx, purpleTokens);
  assert.doesNotMatch(atlasCss, purpleTokens);

  const topSidebarStart = orbitCss.indexOf('[data-theme="higgsfield"] .sidebar { background:');
  const topSidebarEnd = orbitCss.indexOf(':is(button, a, input', topSidebarStart);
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

test('Sidebar account area uses compact unified card with bounded 34px avatar and no duplicate persona pill', () => {
  const sidebarTsx = read('nextjs-frontend/components/layout/sidebar.tsx');
  const baseCss = read('nextjs-frontend/styles/base.css');

  assert.ok(sidebarTsx.includes('className="sidebar-unified-card"'));
  assert.ok(sidebarTsx.includes('className="unified-avatar-anchor"'));
  assert.ok(sidebarTsx.includes('className="unified-user-meta"'));
  assert.ok(!sidebarTsx.includes('className="auth-user-meta-wrap"'), 'Must not regress to unstyled auth-user-meta-wrap');
  assert.ok(!sidebarTsx.includes('className="sidebar-footer-row"'), 'Must not stack duplicate persona-pill row below account card');

  assert.match(baseCss, /\.auth-user-avatar-tag,\s*\.unified-avatar-anchor\s+\.auth-user-avatar-tag\s*\{[^}]*width:\s*34px;[^}]*height:\s*34px;/s);
  assert.match(baseCss, /\.sidebar\.collapsed\s+\.unified-user-meta/);
  assert.match(baseCss, /\.persona-badge-sub\s+img\s*\{[^}]*object-fit:\s*cover;/s);
});

test('Characters <-> Stories switch renders sliding glass thumb, exit/enter choreography, and stays active regardless of OS reduced-motion', () => {
  const discoverNav = read('nextjs-frontend/components/layout/discover-mode-nav.tsx');
  const charCatalog = read('nextjs-frontend/components/characters/character-catalog.tsx');
  const storyCatalog = read('nextjs-frontend/components/story/story-catalog.tsx');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');

  assert.ok(discoverNav.includes('className="discover-mode-thumb"'));
  assert.ok(discoverNav.includes('recordDiscoverTransition'));
  assert.ok(discoverNav.includes('peekDiscoverTransition'));
  assert.ok(discoverNav.includes('data-leave-dir'));
  assert.ok(charCatalog.includes('consumeDiscoverTransition'));
  assert.ok(charCatalog.includes('data-enter-dir={enterDir}'));
  assert.ok(storyCatalog.includes('consumeDiscoverTransition'));
  assert.ok(storyCatalog.includes('data-enter-dir={enterDir}'));

  assert.match(atlasCss, /\.discover-mode-thumb\s*\{[^}]*transition:[^}]*transform 340ms/s);
  assert.match(atlasCss, /\.discover-mode-btn:hover\s*\{[^}]*background:\s*transparent;/s);
  assert.match(atlasCss, /\.discover-mode-btn:active\s*\{[^}]*transform:\s*scale\(0\.96\)/s);
  assert.match(atlasCss, /@keyframes discoverEnterFromRight/);
  assert.match(atlasCss, /@keyframes discoverEnterFromLeft/);
  assert.match(atlasCss, /@keyframes discoverLeaveToLeft/);
  assert.match(atlasCss, /@keyframes discoverLeaveToRight/);
  assert.match(atlasCss, /animation-timeline:\s*auto\s*!important;/);
  assert.doesNotMatch(atlasCss, /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[^}]*discover-mode-thumb/s);
});

test('Ambient motion toggle sits in the display as an icon-only glass orb, never in the sidebar or mobile taskbar', () => {
  const sidebarTsx = read('nextjs-frontend/components/layout/sidebar.tsx');
  const shellTsx = read('nextjs-frontend/components/layout/shell-layout.tsx');
  const toggleTsx = read('nextjs-frontend/components/layout/motion-toggle-button.tsx');
  const atlasCss = read('nextjs-frontend/styles/atlas.css');

  assert.doesNotMatch(sidebarTsx, /MotionToggleButton/);
  assert.doesNotMatch(shellTsx, /variant="mobile"|variant="sidebar"/);
  assert.match(shellTsx, /<MotionToggleButton variant="display" \/>/);
  assert.match(shellTsx, /<MotionToggleButton variant="auth" \/>/);

  // Icon-only: zero visible word spans, accessible via aria-label / aria-pressed / title
  assert.doesNotMatch(toggleTsx, /<span>\s*\{label\}\s*<\/span>/);
  assert.match(toggleTsx, /aria-pressed=\{isPaused\}/);
  assert.match(toggleTsx, /aria-label=\{label\}/);
  assert.match(toggleTsx, /className="display-motion-glyph"/);

  // Subtle glassy obsidian display orb, zero purple
  assert.match(atlasCss, /\.display-motion-toggle\s*\{[^}]*border-radius:\s*9999px;[^}]*backdrop-filter:\s*blur\(/s);
  assert.match(atlasCss, /\.display-motion-toggle\[aria-pressed="true"\]\s*\{/);
  assert.doesNotMatch(atlasCss, /rgba\(129,\s*140,\s*248|rgba\(99,\s*102,\s*241|#c7d2fe/i);
});
