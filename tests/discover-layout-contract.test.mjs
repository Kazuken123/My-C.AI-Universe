import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const read = rel => fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
const character = read('nextjs-frontend/components/characters/character-catalog.tsx');
const story = read('nextjs-frontend/components/story/story-catalog.tsx');
const layout = read('nextjs-frontend/styles/atlas-discovery-layout.css');
const atlas = read('nextjs-frontend/styles/atlas.css');
const orbit = read('nextjs-frontend/styles/orbit.css');
const root = read('nextjs-frontend/app/layout.tsx');

test('Character and Story share one full-width shell, command structure and directory gutter contract', () => {
  for (const catalog of [character, story]) {
    assert.match(catalog, /className="content-container atlas-discovery-shell/);
    assert.match(catalog, /<DiscoverModeNav active="(?:characters|stories)" \/>\s*<header className="discover-topbar universe-searchbar">/);
    assert.match(catalog, /className="search-controls">[\s\S]*?<\/div>\s*<\/div>\s*<div className="discover-topbar-actions/);
    assert.match(catalog, /className="section-block [^"]*atlas-discovery-directory"/);
  }
  assert.match(root, /import '\.\.\/styles\/atlas-discovery-layout\.css';/);
  assert.match(layout, /\.content-container:is\(\.atlas-discovery-shell, \.story-lobby-page\)\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*none;[^}]*margin:\s*0;/s);
  assert.doesNotMatch(atlas, /\.content-container\.atlas-workspace\[data-discover-mode="stories"\]\s*\{[^}]*max-width:/s);
  assert.match(layout, /\.app-shell:has\(> \.main-workspace \.atlas-discovery-shell\)\s*>\s*\.main-workspace\s*\{[^}]*margin-left:/s);
  assert.match(layout, /\.app-shell:has\(> \.sidebar\.collapsed\):has\(> \.main-workspace \.atlas-discovery-shell\)/);
  assert.match(layout, /\.atlas-discovery-shell > \.atlas-discovery-directory\s*\{[^}]*margin-inline:\s*calc\(var\(--discover-gutter\) \* -1\);/s);
  assert.match(layout, /\.atlas-discovery-shell > header\.discover-topbar\.universe-searchbar\s*\{[^}]*grid-template-columns:[^}]*var\(--discover-action-slot\)/s);
});

test('Story featured art and independent actions remain distinct; no Character galaxy or carousel is copied', () => {
  assert.match(story, /className="content-container atlas-discovery-shell atlas-workspace"/);
  assert.match(story, /storyLobbyHref\(featured\.id\)/);
  assert.match(story, /className="story-feature-cover" src=\{resolveStoryArtworkUrl\(featured\.coverImage, featured\.title, 'story'\)\}/);
  assert.match(story, /href="\/stories\/create\?mode=wiki"/);
  assert.match(story, /href="\/stories\/create\?mode=original"/);
  assert.match(story, /user && \(/);
  assert.match(story, /My Worlds &amp; Drafts/);
  assert.doesNotMatch(story, /<OrbitHero|className="[^"]*character-track/);
  assert.match(character, /<OrbitHero\s*\/>/);
  assert.match(character, /className="bento-character-grid character-track"/);
  assert.match(layout, /data-discover-mode="stories"\] > \.story-feature\s*\{[^}]*margin-inline:/s);
  assert.match(layout, /data-discover-mode="stories"\] \.bento-character-grid\s*\{[^}]*auto-fill/s);
  assert.match(orbit, /\.orbit-art\.universe-art\s*\{[^}]*inset:\s*-200px/s);
});

test('Mobile, desktop and density breakpoints are shared; auth-only filter does not wrap the directory', () => {
  for (const point of [380, 768, 1024, 1920, 3440]) assert.match(layout, new RegExp(point + 'px'));
  assert.match(layout, /:root\[data-ui-density="compact"\] \.content-container:is\(\.atlas-discovery-shell, \.story-lobby-page\)/);
  assert.match(layout, /:root\[data-ui-density="spacious"\] \.content-container:is\(\.atlas-discovery-shell, \.story-lobby-page\)/);
  assert.match(layout, /\.atlas-discovery-shell > \.atlas-discovery-directory \.category-pills\s*\{[^}]*flex-wrap:\s*nowrap;[^}]*overflow-x:\s*auto;/s);
  assert.match(layout, /\.atlas-discovery-shell \.stories-topbar-actions > a\s*\{[^}]*flex:\s*1 1 0;/s);
  assert.match(layout, /\.atlas-discovery-shell > nav\.atlas-discover-mode-toggle \.discover-mode-btn\s*\{[^}]*font-weight:\s*700;/s);
});


test('Mobile visible search/action order agrees with keyboard order and touch target size', () => {
  assert.match(layout, /\.atlas-discovery-shell \.universe-searchbar \.search-controls\s*\{\s*grid-row: 1; order: 0;/);
  assert.match(layout, /\.atlas-discovery-shell \.discover-topbar-actions\s*\{\s*grid-row: 2; order: 0;/);
  assert.match(layout, /\.atlas-discovery-shell \.universe-searchbar \.search-box\s*\{\s*min-height: 44px;/);
  assert.match(layout, /\.atlas-discovery-shell \.discover-topbar-actions > a\s*\{\s*min-height: 44px;/);
  // Character previously had a more-specific 36px minimum; check its exact override and stylesheet order.
  assert.match(orbit, /\.orbit-discover \.universe-searchbar \[data-discover-scene-spark\]\s*\{\s*min-height: 36px;/);
  assert.match(layout, /\.atlas-discovery-shell \.universe-searchbar \[data-discover-scene-spark\]\s*\{\s*min-height: 44px;/);
  assert.ok(root.indexOf("import './orbit.css';") < root.indexOf("import '../styles/atlas-discovery-layout.css';"));
});

test('Story lobby inherits full-width browse rail and solves intrinsic overflow without hiding page content', () => {
  const lobby = read('nextjs-frontend/components/story/story-lobby.tsx');
  assert.equal([...lobby.matchAll(/className="content-container story-lobby-page atlas-workspace"/g)].length, 3);
  assert.match(layout, /\.story-lobby-page \.story-lobby-grid\s*\{\s*grid-template-columns: minmax\(0, 1.3fr\) minmax\(0, \.7fr\);/);
  assert.match(layout, /\.story-lobby-page \.story-lobby-grid\s*\{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(layout, /\.story-lobby-page :is\(\.select-wrap, \.select-control, \.form-input, \.form-textarea\)\s*\{[^}]*min-width: 0;[^}]*width: 100%;[^}]*max-width: 100%;/s);
  assert.match(layout, /minmax\(min\(240px, 100%\), 1fr\)/);
  assert.match(layout, /minmax\(min\(220px, 100%\), 1fr\)/);
  assert.match(layout, /\.story-lobby-page \.form-row-2col\s*\{ grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(layout, /\.story-lobby-page \.story-lobby-hero\.is-wiki \.story-lobby-cover\s*\{[^}]*aspect-ratio: 16 \/ 9;/s);
  assert.doesNotMatch(layout, /\.story-lobby-page[^{}]*\{[^}]*overflow(?:-x)?: hidden;/s);
});


test('Tablet command rail stacks before desktop sidebar breakpoint; Story CTAs cannot intrude into Search', () => {
  assert.match(layout, /--discover-action-slot: 272px;/);
  assert.match(layout, /@media \(max-width: 1024px\) \{\s*\.atlas-discovery-shell > header\.discover-topbar\.universe-searchbar \{\s*grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(layout, /@media \(min-width: 1025px\) and \(max-width: 1200px\) \{\s*\.atlas-discovery-shell > header\.discover-topbar\.universe-searchbar \{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(0, min\(340px, 36%\)\) var\(--discover-action-slot\);/);
  assert.match(layout, /\.atlas-discovery-shell \.discover-topbar-actions > a \{[^}]*max-width: 100%;[^}]*white-space: normal;[^}]*flex-shrink: 1;/);
});

test('Story launch uses a compact semantic primary action, not a pill or duplicate play control', () => {
  const lobby = read('nextjs-frontend/components/story/story-lobby.tsx');
  const css = read('nextjs-frontend/styles/story-studio.css');
  const action = lobby.match(/<AccentButton\s+type="button"\s+className="story-lobby-enter"[\s\S]*?<\/AccentButton>/)?.[0];
  assert.ok(action);
  assert.match(action, /id="btnLaunchStory"\s+disabled=\{isLaunching\}\s+onClick=\{handleLaunchStory\}/);
  assert.match(action, /Starting Story\.\.\.[^}]*Enter Story/);
  assert.match(action, /className="ph-light ph-arrow-right" aria-hidden="true"/);
  assert.doesNotMatch(action, /btn-island|ph-play|style=/);
  assert.match(css, /\.story-lobby-page \.story-lobby-enter\s*\{[^}]*inline-size: min\(100%, 16rem\);[^}]*min-block-size: 44px;[^}]*border-radius: var\(--radius-md\);[^}]*background: var\(--accent\);[^}]*color: var\(--text-on-accent\);/s);
  assert.match(css, /\.story-lobby-page \.story-lobby-enter:focus-visible\s*\{[^}]*outline: 2px solid var\(--focus-ring-outer\);/);
  assert.match(css, /\[data-orbit-motion="paused"\] \.story-lobby-page \.story-lobby-enter\s*\{\s*transition: none;/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.story-lobby-page \.story-lobby-enter\s*\{\s*transition: none;/);
  // The global floating Play/Pause is a distinct motion preference, not a scene launch.
  const toggle = read('nextjs-frontend/components/layout/motion-toggle-button.tsx');
  assert.match(toggle, /Play background animation/);
  assert.match(toggle, /onClick=\{toggleMotion\}/);
});

test('Default chrome uses flat semantic elevation, preserves focus and leaves reader prose alone', () => {
  const chrome = read('nextjs-frontend/styles/atlas-chrome.css');
  assert.ok(root.indexOf("import '../styles/atlas-chrome.css';") > root.indexOf("import './orbit.css';"));
  assert.ok(root.indexOf("import '../styles/atlas-chrome.css';") < root.indexOf("import './atlas-motion.css';"));
  assert.match(chrome, /\.double-bezel-shell:not\(\.card-shell\)::after\s*\{\s*content: none;/);
  assert.match(chrome, /font-family: var\(--font-display\);/);
  assert.doesNotMatch(chrome, /\.atlas-chat-(?:reader|transcript)|\.orbit-title|#[\da-fA-F]{3,8}\b|linear-gradient|radial-gradient/);
  assert.match(chrome, /\.sidebar \.nav-item\.nav-item-admin\.active\s*\{[^}]*background: var\(--bg-core-elevated\) !important;[^}]*box-shadow: none !important;/s);
  assert.match(chrome, /\.sidebar \.auth-launch-btn\s*\{[^}]*border-color: var\(--border-control\) !important;/s);
  assert.match(chrome, /\.btn-island \.btn-island-icon[\s\S]*?\{\s*background: transparent !important;/);
  assert.match(chrome, /:focus-visible\s*\{\s*outline: 2px solid var\(--focus-ring-outer\);/);
});


test('Discover removes redundant marketing while contextual actions retain primary emphasis', () => {
  const hero=read('nextjs-frontend/components/characters/orbit-hero.tsx');
  const sidebar=read('nextjs-frontend/components/layout/sidebar.tsx');
  const chrome=read('nextjs-frontend/styles/atlas-chrome.css');
  assert.doesNotMatch(hero, /Your imagination has no edge|Memories that stay|Stories that unfold|A universe to make your own|className="orbit-strip universe-strip"/);
  assert.match(hero,/aria-labelledby="orbit-title"/);
  assert.match(hero,/className="btn-island" href="#character-roster"/);
  assert.match(hero,/href="\/create" id="hero-create-btn"/);
  assert.match(hero,/className="universe-scene"/);
  assert.match(character,/className="topbar-heading">Discover/);
  assert.match(story,/className="topbar-heading">Stories/);
  assert.doesNotMatch(character,/YOUR UNIVERSE/);
  assert.doesNotMatch(story,/STORY WORLDS|Interactive Ensemble Story Worlds|architect an original ensemble/);
  assert.match(story,/id="stories-heading"[^>]*>\s*Discover stories/);
  assert.match(sidebar,/href="\/create" onClick=\{onMobileClose\} className="btn-island btn-island-full" aria-label="New Character"/);
  assert.match(chrome,/\.sidebar:not\(\.collapsed\) \.sidebar-cta-wrap \.btn-island,\s*\[data-theme="higgsfield"\] \.sidebar\.collapsed \.sidebar-cta-wrap \.btn-island \{[^}]*background: var\(--bg-core\) !important;[^}]*color: var\(--text-primary\) !important;[^}]*border-color: var\(--border-control\) !important;/s);
  assert.match(chrome,/\.sidebar\.collapsed \.sidebar-cta-wrap \.btn-island i \{\s*color: inherit !important;/);
  assert.doesNotMatch(read('nextjs-frontend/components/characters/studio/expression-pack-panel.tsx'), /Persisted in DB/);
});

test('Shared action hierarchy and lettering preserve contextual send, neutral continue, focus and disabled labels', () => {
  const actions = read('nextjs-frontend/styles/atlas-actions.css');
  assert.ok(root.indexOf("import '../styles/atlas-actions.css';") > root.indexOf("import '../styles/atlas-chrome.css';"));
  assert.ok(root.indexOf("import '../styles/atlas-actions.css';") < root.indexOf("import './atlas-motion.css';"));
  assert.match(actions, /--atlas-action-font: var\(--atlas-type-label\)/);
  assert.match(actions, /--atlas-action-compact-font: var\(--atlas-type-meta\)/);
  assert.match(actions, /font-family: var\(--font-sans\);[^}]*font-weight: 600;[^}]*text-transform: none;/s);
  assert.match(actions, /\.atlas-composer-submit\[data-mode="send"\]\s*\{[^}]*background: var\(--accent\) !important;[^}]*color: var\(--text-on-accent\)/s);
  assert.match(actions, /\.atlas-composer-submit\[data-mode="continue"\]\s*\{[^}]*background: var\(--bg-core-elevated\) !important;[^}]*border-color: var\(--border-control\)/s);
  assert.match(actions, /\.atlas-composer-submit:not\(\[hidden\]\)\s*\{[^}]*min-inline-size: min\(6\.5rem, 100%\)/);
  assert.match(actions, /:disabled\s*\{[^}]*opacity: 1 !important;[^}]*color: var\(--text-muted\)/s);
  assert.match(actions, /:focus-visible\s*\{\s*outline: 2px solid var\(--focus-ring-outer\)/);
  assert.match(actions, /@media \(max-width: 768px\), \(pointer: coarse\)\s*\{[\s\S]*?min-block-size: 44px;[\s\S]*?min-inline-size: 44px;/);
  assert.match(actions, /\.atlas-action--danger-confirm\s*\{[^}]*background: var\(--danger\);[^}]*color: var\(--bg-canvas\)/s);
  assert.doesNotMatch(actions, /(?:^|\n)button\s*\{|\.settings-switch|\.auth-avatar|linear-gradient|radial-gradient|#[\da-fA-F]{3,8}\b/);
  assert.match(read('nextjs-frontend/components/ui/accent-button.tsx'), /atlas-action atlas-action--primary/);
  assert.match(read('nextjs-frontend/components/chat/chat-header.tsx'), /aria-pressed=\{autoTTS\}/);
  assert.match(read('nextjs-frontend/components/characters/studio/expression-pack-panel.tsx'), /atlas-action--secondary atlas-action--compact/);
  assert.match(read('nextjs-frontend/components/personas/persona-card.tsx'), /atlas-action--danger-confirm atlas-action--compact/);
});

test('Danger action roles outrank generic icon and hover roles while native disabled styling remains authoritative', () => {
  const actions = read('nextjs-frontend/styles/atlas-actions.css');
  const genericIcon = ':root[data-theme="higgsfield"] :is(.atlas-action--icon, .icon-btn, .settings-modal-close):not([hidden])';
  const danger = ':root[data-theme="higgsfield"] :is(button, a):is(.story-delete-btn, .auth-signout-btn, .atlas-action--danger, .text-danger):not([hidden])';
  // Danger 0,4,1 beats the generic icon 0,4,0. Adding the hover and
  // non-disabled pseudo-classes gives 0,6,1, above the 0,5,1 generic hover.
  assert.ok(actions.indexOf(danger) > actions.indexOf(genericIcon));
  assert.ok(actions.indexOf(danger + ':hover:not(:disabled)') > actions.indexOf('.atlas-turn-actions button, .lab-page button.quiet):hover:not(:disabled)'));
  assert.match(actions, /\.text-danger\):not\(\[hidden\]\),\s*:root\[data-theme="higgsfield"\] :is\(\.ops-console button\.ops-danger, \.lab-page button\.danger\):not\(\[hidden\]\)\s*\{\s*color: var\(--danger\)/);
  assert.match(actions, /\.text-danger\):not\(\[hidden\]\):hover:not\(:disabled\),[\s\S]*?\{\s*background: color-mix\(in srgb, var\(--danger\) 10%, transparent\);\s*color: var\(--danger\)/);
  assert.match(actions, /:disabled\s*\{[^}]*color: var\(--text-muted\) !important;/s);
  assert.match(read('nextjs-frontend/components/personas/persona-card.tsx'), /icon-btn atlas-action--danger/);
});

test('Noncompact shared primary controls meet 44px while explicit compact actions retain their own rule', () => {
  const actions = read('nextjs-frontend/styles/atlas-actions.css');
  assert.match(actions, /\.atlas-action--primary:not\(\.atlas-action--compact\)\s*\{\s*min-block-size: 44px;/);
  assert.match(actions, /\.atlas-action--compact,[^}]*\):not\(\[hidden\]\)\s*\{[^}]*min-block-size: 32px;/s);
  assert.match(actions, /@media \(max-width: 768px\), \(pointer: coarse\)\s*\{[\s\S]*?min-block-size: 44px;/);
});

test('Tablet Discover action rows preserve paired 44px heights despite compact desktop roles', () => {
  const actions = read('nextjs-frontend/styles/atlas-actions.css');
  assert.match(actions, /@media \(max-width: 1024px\)\s*\{\s*:root\[data-theme="higgsfield"\] \.atlas-discovery-shell \.discover-topbar-actions > :is\(a,button\):not\(\[hidden\]\)\s*\{\s*min-block-size: 44px;/);
});
