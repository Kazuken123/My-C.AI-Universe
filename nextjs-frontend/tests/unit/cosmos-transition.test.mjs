import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  clearCosmosSnapshot, consumeCosmosSnapshot, cosmosDestination, recordCosmosSnapshot,
} from '../../lib/cosmos-transition.ts';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const pose = { elapsed: 5, pointer: [0.03, -0.02], center: [0.71, 0.54], radiusScale: 1.08 };

test('cosmos handoff samples the last visible frame once, including a dashboard query or fragment', () => {
  let live = pose;
  recordCosmosSnapshot('/?mode=characters#top', () => live, 100);
  live = { ...pose, elapsed: 5.6 };
  assert.deepEqual(consumeCosmosSnapshot('/', 700), live);
  assert.equal(consumeCosmosSnapshot('/', 701), null);
});

test('freshness and route matching reject stale, future, mismatched and canceled frames', () => {
  for (const now of [99, 1501]) {
    recordCosmosSnapshot('/', () => pose, 100);
    assert.equal(consumeCosmosSnapshot('/', now), null);
  }
  recordCosmosSnapshot('/auth', () => pose, 100);
  assert.equal(consumeCosmosSnapshot('/', 110), null);
  assert.equal(consumeCosmosSnapshot('/auth', 120), null);
  recordCosmosSnapshot('/auth', () => pose, 100);
  assert.deepEqual(consumeCosmosSnapshot('/auth?mode=signup', 1500), pose);
  recordCosmosSnapshot('/', () => pose);
  clearCosmosSnapshot();
  assert.equal(consumeCosmosSnapshot('/'), null);
  for (const target of ['/stories', '/chat/123', '/author', '//external.test/', 'https://external.test/']) {
    assert.equal(cosmosDestination(target), null);
    recordCosmosSnapshot(target, () => pose);
    assert.equal(consumeCosmosSnapshot('/'), null);
  }
});

test('the shell retains the sky through navigation and waits for a warm, measured hero', () => {
  const shell = read('components/layout/shell-layout.tsx');
  const sky = read('components/layout/cosmos-backdrop.tsx');
  const hero = read('components/characters/orbit-hero.tsx');
  assert.match(shell, /<CosmosBackdrop active=\{isStandaloneAuth\}>/);
  for (const variant of ['auth', 'display']) assert.ok(shell.includes('<MotionToggleButton variant="' + variant + '" />'));
  assert.match(sky, /active \|\| !!exit/);
  assert.match(sky, /router\.push\(exit\.url\)/);
  assert.match(sky, /HERO_READY_LIMIT_MS = 1100/);
  assert.match(sky, /ROUTE_FAILURE_LIMIT_MS = 5000/);
  assert.match(sky, /navigating\.current === 'waiting'[\s\S]*?router\.push\(exit\.url\)/);
  assert.doesNotMatch(sky, /EXIT_MS|data-overlay|data-dissolve/);
  assert.match(sky, /data-retaining={!active}/);
  assert.match(sky, /data-handoff={dashboard && !reduce}/);
  assert.match(sky, /const reduce = isPaused;/);
  assert.doesNotMatch(sky, /isPaused \|\| osReducedMotion/);
  assert.match(read('styles/atlas-scene.css'), /:root:not\(\[data-orbit-motion="running"\]\) :is\(\.auth-workspace \.auth-stage/);
  assert.match(read('styles/auth.css'), /:root:not\(\[data-orbit-motion="running"\]\) \.auth-stage \*/);
  assert.match(hero, /seedUniverseScene\(host,[\s\S]*mountUniverseScene\(host\)[\s\S]*notifyDashboardCosmosReady\(art\.getBoundingClientRect\(\)\)/);
  assert.match(hero, /followSnapshot: readLiveScene/);
  assert.match(hero, /dataset\.universeWarm = 'true'/);
  assert.doesNotMatch(hero, /data-universe-scene/);
  assert.match(read('styles/atlas-scene.css'), /data-universe-warm="true"[^{]+\.universe-canvas\s*\{\s*opacity: 1/);
});

test('all account screens share monochrome glass, form accessibility and the same exit controller', () => {
  const page = read('app/auth/page.tsx');
  const stage = read('components/auth/auth-stage.tsx');
  const password = read('components/auth/password-input.tsx');
  for (const file of ['styles/atlas.css', 'styles/auth.css', 'components/layout/shell-layout.tsx',
    'components/auth/auth-stage.tsx', 'app/auth/page.tsx', 'components/auth/login-form.tsx',
    'components/auth/register-form.tsx']) {
    assert.doesNotMatch(read(file), /#(?:c084fc|c4b5fd|8b5cf6)|(?:168,\s*85,\s*247|196,\s*181,\s*253|139,\s*92,\s*246)/i);
  }
  assert.match(stage, /src="\/favicon.svg"[^>]+className="brand-mark-img"/);
  assert.match(stage, /beginAuthExitTransition\(href\)/);
  for (const screen of [page, read('app/reset-password/page.tsx'), read('components/profile/profile-setup-view.tsx')]) {
    assert.match(screen, /<AuthStage/);
  }
  assert.match(page, /<TabList[\s\S]*<Tab value="signin"[\s\S]*<Tab value="signup"[\s\S]*<TabPanel/);
  assert.match(page, /await socialAuth\([\s\S]*onAuthSuccess\(returnUrl/);
  assert.match(password, /aria-label=\{visible \? 'Hide password' : 'Show password'\}/);
  assert.match(password, /aria-pressed=\{visible\}/);
  for (const component of ['login-form', 'register-form', 'reset-password-flow']) {
    const form = read('components/auth/' + component + '.tsx');
    assert.match(form, /<PasswordInput/);
    assert.doesNotMatch(form, /transition-all/);
    if (component !== 'reset-password-flow') {
      assert.match(form, /onSubmittingChange\?\.\(true\)/);
      assert.match(form, /onAuthSuccess\(returnUrl/);
      assert.match(form, /router\.push\(returnUrl/);
    }
  }
});


test('auth handoff keeps the outgoing form and incoming workspace visible, with one guarded navigation', () => {
  const css = read('styles/atlas-scene.css');
  const sky = read('components/layout/cosmos-backdrop.tsx');
  const login = read('components/auth/login-form.tsx');
  const hero = read('components/characters/orbit-hero.tsx');
  assert.match(css, /\.cosmos-backdrop\[data-retaining="true"\] \{ opacity: 0; \}/);
  assert.doesNotMatch(css, /data-overlay|data-dissolve|data-exiting="true"\] ~ \.auth-workspace/);
  assert.match(css, /\[data-orbit-motion="running"\] \.cosmos-backdrop\[data-handoff="true"\] ~ \.app-shell/);
  assert.match(hero, /const warmEntry = useRef\(dashboardHandoff\)/);
  assert.match(hero, /data-auth-handoff=\{warmEntry\.current \|\| undefined\}/);
  assert.match(css, /\.universe-hero\[data-auth-handoff="true"\] :is\([^)]*\.orbit-title[^)]*\.hero-actions[^)]*\) \{\s*animation: none;\s*opacity: 1/);
  assert.doesNotMatch(css, /data-handoff="true"[^\n]*\.discover-topbar/);
  assert.match(css, /from \{ opacity: \.92; translate: 0 4px; \}/);
  assert.match(sky, /if \(navigating\.current \|\| !active\) return;/);
  assert.match(sky, /if \(navigating\.current === 'arrived' \|\| pathname !== exit\.from\)/);
  assert.match(sky, /if \(reduce \|\| !dashboard\) \{\s*releaseSky\(\)/);
  assert.match(sky, /focus\(\{ preventScroll: true \}\)/);
  assert.match(login, /if \(submittingRef\.current\) return;/);
  assert.match(login, /if \(!succeeded\) \{\s*submittingRef\.current = false;/);
});

test('catalog hydration and filter changes cannot freeze the entire destination', () => {
  const catalog = read('components/characters/character-catalog.tsx');
  assert.doesNotMatch(catalog, /transitionCatalog|orbitViewTransition|startViewTransition|flushSync/);
  assert.match(catalog, /const data = await api\.getCharacters\([^\n]+\);[\s\S]*?if \(currentRequest === requestId\.current\) \{\s*setCharacters\(Array\.isArray\(data\) \? data : \[\]\);\s*setLoading\(false\);/);
  assert.match(catalog, /setSort\(value\);/);
  assert.match(catalog, /onClick=\{\(\) => setActiveCategory\(tab\.label\)\}/);
});
