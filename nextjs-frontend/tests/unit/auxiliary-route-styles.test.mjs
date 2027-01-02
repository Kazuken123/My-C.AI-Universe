import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import postcss from 'postcss';

const read = relative => fs.readFileSync(new URL(relative, import.meta.url), 'utf8');
const lab = read('../../styles/response-lab.css');
const admin = read('../../styles/admin.css');
const auth = read('../../styles/auth.css');
const atlas = read('../../styles/atlas.css');

test('Response Lab rules cannot affect another route even when Next retains the stylesheet', () => {
  const root = postcss.parse(lab);
  let scoped = 0;
  root.walkRules(rule => {
    for (const selector of rule.selectors) {
      assert.match(selector, /^(?:\.lab-page(?:[ .:#[]|$)|\[data-orbit-motion="paused"\] \.lab-page |:root:not\(\[data-orbit-motion="running"\]\) \.lab-page )/, selector);
      scoped++;
    }
  });
  assert.ok(scoped > 80);
  root.walkAtRules('import', () => assert.fail('Response Lab must not import global styles'));
  assert.doesNotMatch(lab, /--(?:accent|font-sans|bg-canvas)\s*:/);
  assert.match(lab, /--lab-bg:\s*var\(--bg-canvas\)/);
  assert.match(lab, /--lab-ink:\s*var\(--text-on-accent\)/);
});

test('Response Lab stylesheet belongs to the route, including its loading fallback', () => {
  const page = read('../../app/response-lab/page.tsx');
  const view = read('../../components/response-lab/response-lab-view.tsx');
  assert.match(page, /import '@\/app\/response-lab\.css'/);
  assert.match(page, /className="lab-page lab-loading"/);
  assert.match(view, /className="lab-page"/);
  assert.doesNotMatch(view, /import '@\/app\/response-lab\.css'/);
  assert.match(lab, /\.lab-page\.lab-loading/);
});

test('Response Lab preserves mobile navigation, selection controls and saved motion policy', () => {
  const root = postcss.parse(lab);
  root.walkRules(rule => {
    if (rule.selectors.some(s => /\.lab-header nav(?: a)?$|\.private-label$/.test(s))) {
      rule.walkDecls('display', decl => assert.notEqual(decl.value, 'none'));
    }
  });
  assert.match(lab, /\.lab-page \.accept-label input\s*\{[^}]*min-height:\s*0/s);
  assert.match(lab, /\.lab-page \.comparison-toggle input\s*\{[^}]*min-height:\s*0/s);
  assert.match(lab, /\[data-orbit-motion="paused"\] \.lab-page \*/);
  assert.match(lab, /:root:not\(\[data-orbit-motion="running"\]\) \.lab-page \*/);
});

test('auxiliary routes inherit shared semantic design roles without external duplicate fonts', () => {
  assert.doesNotMatch(admin, /@import\s+url/);
  const adminRoot = postcss.parse(admin);
  const authRoot = postcss.parse(auth);
  for (const [root, scope] of [[adminRoot, '.ops-console'], [authRoot, '.auth-stage']]) {
    const block = root.nodes.find(node => node.type === 'rule' && node.selector === scope);
    assert.ok(block);
    block.walkDecls(decl => {
      assert.doesNotMatch(decl.prop, /^--(?:accent|text-primary|text-secondary|text-muted|bg-canvas|bg-core|font-serif|font-sans|font-mono|border-subtle|focus-ring-outer)$/);
    });
  }
  assert.match(admin, /color:\s*var\(--text-on-accent\);\s*background:\s*var\(--accent\)/);
  assert.match(auth, /color:\s*var\(--text-primary\)/);
});

test('shared Atlas stylesheet cannot override Response Lab scoped token and type roles', () => {
  const root = postcss.parse(atlas);
  const labRules = [];
  root.walkRules(rule => {
    if (rule.selectors.some(selector => selector.includes('.lab-page'))) {
      labRules.push(rule.selector);
      rule.walkDecls(decl => {
        assert.equal(decl.prop, 'padding-top', `Duplicate Response Lab rule: ${rule.selector} / ${decl.prop}`);
      });
    }
  });
  assert.deepEqual(labRules, ['.lab-page .review-panel']);
  assert.match(lab, /\.lab-page \.intro h1\s*\{[^}]*var\(--font-serif\)/s);
  assert.match(lab, /\.lab-page \.primary:hover:not\(:disabled\)\s*\{[^}]*var\(--accent-hover\)/s);
});
