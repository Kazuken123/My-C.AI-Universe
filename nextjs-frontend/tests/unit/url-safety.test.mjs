import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeReturnUrl, isSafeImageUrl } from '../../lib/url-safety.ts';

test('sanitizeReturnUrl allows safe relative in-app paths', () => {
  assert.equal(sanitizeReturnUrl('/'), '/');
  assert.equal(sanitizeReturnUrl('/profile'), '/profile');
  assert.equal(sanitizeReturnUrl('  /chat?character=gojo&mode=story  '), '/chat?character=gojo&mode=story');
  assert.equal(sanitizeReturnUrl('/personas#active'), '/personas#active');
});

test('sanitizeReturnUrl blocks open redirects and malformed return targets', () => {
  assert.equal(sanitizeReturnUrl(null), '/');
  assert.equal(sanitizeReturnUrl(undefined), '/');
  assert.equal(sanitizeReturnUrl(''), '/');
  assert.equal(sanitizeReturnUrl('   '), '/');
  assert.equal(sanitizeReturnUrl('//evil.example/phish'), '/');
  assert.equal(sanitizeReturnUrl('/\\evil.example/phish'), '/');
  assert.equal(sanitizeReturnUrl('https://evil.example/login'), '/');
  assert.equal(sanitizeReturnUrl('http://evil.example'), '/');
  assert.equal(sanitizeReturnUrl('javascript:alert(1)'), '/');
  assert.equal(sanitizeReturnUrl('profile'), '/');
});

test('isSafeImageUrl allows http(s), single-slash local paths, and raster base64 data URIs', () => {
  assert.equal(isSafeImageUrl('https://cdn.example.com/avatar.png'), true);
  assert.equal(isSafeImageUrl('http://localhost:3000/assets/avatars/a.jpg'), true);
  assert.equal(isSafeImageUrl('/assets/avatars/frieren.png'), true);
  assert.equal(isSafeImageUrl('  /api/media/avatar-1.webp  '), true);
  assert.equal(isSafeImageUrl('data:image/png;base64,iVBORw0KGgo='), true);
  assert.equal(isSafeImageUrl('data:image/jpeg;base64,/9j/4AAQ='), true);
  assert.equal(isSafeImageUrl('data:image/jpg;base64,/9j/4AAQ='), true);
  assert.equal(isSafeImageUrl('data:image/webp;base64,UklGRh4='), true);
  assert.equal(isSafeImageUrl('data:image/gif;base64,R0lGODlh'), true);
});

test('isSafeImageUrl rejects SVG data URIs, protocol-relative URLs, script schemes, and non-URLs', () => {
  assert.equal(isSafeImageUrl(null), false);
  assert.equal(isSafeImageUrl(undefined), false);
  assert.equal(isSafeImageUrl(''), false);
  assert.equal(isSafeImageUrl('👤'), false);
  assert.equal(isSafeImageUrl('//evil.example/avatar.png'), false);
  assert.equal(isSafeImageUrl('data:image/svg+xml;base64,PHN2Zz48c2NyaXB0Lz48L3N2Zz4='), false);
  assert.equal(isSafeImageUrl('data:image/svg+xml,<svg onload=alert(1)>'), false);
  assert.equal(isSafeImageUrl('data:text/html;base64,PHNjcmlwdD4='), false);
  assert.equal(isSafeImageUrl('javascript:alert(1)'), false);
  assert.equal(isSafeImageUrl('vbscript:msgbox(1)'), false);
  assert.equal(isSafeImageUrl('file:///etc/passwd'), false);
});
