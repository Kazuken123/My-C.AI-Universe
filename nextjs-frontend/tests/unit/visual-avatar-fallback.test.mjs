import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { localAvatarFallback, resolveAvatarUrl, resolveStoryArtworkUrl, applyAvatarFallback } from '../../lib/character-utils.ts';

const decoded = (url) => decodeURIComponent(url.slice('data:image/svg+xml,'.length));

test('default artwork is local, deterministic, kind-aware and does not embed names', () => {
  const name = 'Private Story <svg onload="oops"> & 金';
  const all = ['character', 'story', 'persona'].map(kind => localAvatarFallback(name, kind));
  assert.equal(new Set(all).size, 3);
  for (const url of all) {
    assert.match(url, /^data:image\/svg\+xml,/);
    const svg = decoded(url);
    assert.match(svg, /width="96" height="96" viewBox="0 0 96 96"/);
    assert.doesNotMatch(svg, /Private Story|onload|oops|金|https:\/\//);
  }
  assert.equal(localAvatarFallback(name, 'story'), all[1]);
  assert.equal(resolveAvatarUrl(null, name, 'story'), all[1]);
  assert.equal(resolveAvatarUrl('javascript:alert(1)', name, 'story'), all[1]);
  assert.equal(resolveAvatarUrl('//untrusted.example/image', name, 'story'), all[1]);
  assert.equal(resolveAvatarUrl('/\\untrusted.example/image', name, 'story'), all[1]);
});

test('valid user image URLs and explicit preset images are preserved', () => {
  assert.equal(resolveAvatarUrl('https://example.test/portrait.png?x=1'), 'https://example.test/portrait.png?x=1');
  assert.equal(resolveAvatarUrl('https://api.dicebear.com/9.x/adventurer/svg?seed=AriaStar'), 'https://api.dicebear.com/9.x/adventurer/svg?seed=AriaStar');
  assert.equal(resolveAvatarUrl('/assets/avatars/art.png'), '/assets/avatars/art.png?v=5');
  assert.equal(resolveAvatarUrl('data:image/png;base64,abcd'), 'data:image/png;base64,abcd');
});

test('a load failure changes src once and never retries a failed local fallback', () => {
  let writes = 0;
  let src = 'https://example.test/broken.png';
  const image = { getAttribute: () => src, set src(value) { src = value; writes++; } };
  applyAvatarFallback(image, 'Archive', 'story');
  assert.equal(src, localAvatarFallback('Archive', 'story'));
  applyAvatarFallback(image, 'Archive', 'story');
  assert.equal(writes, 1);
});


test('Story artwork preserves exact safe authored query and fragment, rejects invalid URLs', () => {
  const authored = '/assets/story/illustration.svg?crop=%2f&mode=cover#scene-2';
  assert.equal(resolveStoryArtworkUrl(authored, 'Private Story'), authored);
  assert.equal(resolveStoryArtworkUrl('/assets/avatars/portrait.png?a=1#part', 'Private Cast', 'character'), '/assets/avatars/portrait.png?a=1#part');
  assert.equal(resolveStoryArtworkUrl('https://example.test/my-cover.png?sig=123#part', 'Private Story'), 'https://example.test/my-cover.png?sig=123#part');
  for (const url of ['', '//evil.test/cover', '/\\evil.test/cover', 'javascript:alert(1)', 'data:image/svg+xml,<svg onload=alert(1)>', 'https://']) {
    assert.equal(resolveStoryArtworkUrl(url, 'Private Story'), localAvatarFallback('Private Story', 'story'));
  }
  assert.equal(resolveStoryArtworkUrl('data:image/png;base64,abcd'), 'data:image/png;base64,abcd');
  assert.equal(resolveStoryArtworkUrl('https://api.dicebear.com/9.x/adventurer/svg?seed=AriaStar', 'Private Cast', 'character'), 'https://api.dicebear.com/9.x/adventurer/svg?seed=AriaStar');
});

test('Story lobby, roster and import picker do not construct implicit remote name seeds', () => {
  const lobby = readFileSync(new URL('../../components/story/story-lobby.tsx', import.meta.url), 'utf8');
  const editors = readFileSync(new URL('../../components/story/story-studio-editors.tsx', import.meta.url), 'utf8');
  for (const source of [lobby, editors]) {
    assert.doesNotMatch(source, /api\.dicebear\.com|adventurer\/svg\?seed=/);
    assert.match(source, /applyAvatarFallback\(e\.currentTarget,/);
  }
  assert.match(lobby, /resolveStoryArtworkUrl\(c\.avatar, c\.name, 'character'\)/);
  assert.match(editors, /resolveStoryArtworkUrl\(m\.avatar, avatarName, 'character'\)/);
  assert.match(editors, /resolveStoryArtworkUrl\(c\.avatar, avatarName, 'character'\)/);
});

test('Spark functional input boundary contrasts with elevated and core panels', () => {
  const css = readFileSync(new URL('../../styles/orbit.css', import.meta.url), 'utf8');
  const match = css.match(/\[data-theme="higgsfield"\] :is\(\.spark-prompt, \.spark-character\) \{\s*border-color: (#\w{6});/);
  assert.ok(match);
  const l = hex => hex.slice(1).match(/../g).map(x => Number.parseInt(x, 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a,b) => (Math.max(l(a), l(b)) + 0.05) / (Math.min(l(a), l(b)) + 0.05);
  assert.ok(contrast(match[1], '#172334') >= 3);
  assert.ok(contrast(match[1], '#111b29') >= 3);
});

test('Story HUD pill and detail popover preserve safe artwork and recover failed images locally', () => {
  const hud = readFileSync(new URL('../../components/story/story-hud.tsx', import.meta.url), 'utf8');
  assert.match(hud, /resolveStoryArtworkUrl\(resolvedExprAvatar, member\.name, 'character'\)/);
  assert.match(hud, /className="story-cast-pill-avatar"[\s\S]*?alt=""[\s\S]*?onError=\{\(e\) => applyAvatarFallback\(e\.currentTarget, member\.name\)\}/);
  assert.match(hud, /className="story-npc-popover-avatar"[\s\S]*?resolveStoryArtworkUrl\([\s\S]*?selectedCast\.member\.name,\s*'character'[\s\S]*?alt=""[\s\S]*?applyAvatarFallback\(e\.currentTarget, selectedCast\.member\.name\)/);
  assert.doesNotMatch(hud, /safeStoryImgSrc|api\.dicebear\.com/);
});

test('Persona avatar control may shrink below its input intrinsic width in narrow form rail', () => {
  const form = readFileSync(new URL('../../components/personas/persona-form.tsx', import.meta.url), 'utf8');
  assert.match(form, /id="persona-avatar"[\s\S]*?className="min-w-0 flex-1 rounded-lg/);
});
