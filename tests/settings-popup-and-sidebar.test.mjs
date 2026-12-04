import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('atlas.css pins sidebar header/footer, dedicates scrollable Active Storylines, and defines Settings modal styles', () => {
  const css = read('frontend/css/atlas.css');
  assert.match(css, /\.sidebar\s*\{[^}]*overflow:\s*hidden\s*!important;/s);
  assert.match(css, /\.sidebar\s+\.recent-chats-list\s*\{[^}]*flex:\s*1\s+1\s+0\s*!important;[^}]*overflow-y:\s*auto\s*!important;/s);
  assert.ok(css.includes('.sidebar-storylines-search'));
  assert.ok(css.includes('.sidebar-storylines-filter-input'));
  assert.ok(css.includes('.sidebar .recent-chat-item.active'));
  assert.ok(css.includes('.sidebar.collapsed .sidebar-settings-link'));
  assert.ok(css.includes('.settings-modal-backdrop'));
  assert.ok(css.includes('.settings-modal-dialog'));
});

test('Express settings-modal.js and common.js wire popup Settings and searchable Active Storylines on all pages', () => {
  const modalJs = read('frontend/js/settings-modal.js');
  const commonJs = read('frontend/js/common.js');
  const adminHtml = read('frontend/admin.html');
  const adminJs = read('frontend/js/admin-page.js');
  const labHtml = read('frontend/response-lab.html');
  const labJs = read('frontend/js/response-lab.js');

  assert.ok(modalJs.includes('export async function openSettingsModal'));
  assert.ok(modalJs.includes('export function closeSettingsModal'));
  assert.ok(modalJs.includes('export function initSettingsModal'));
  assert.ok(modalJs.includes('.sidebar-settings-link, [data-open-settings]'));
  assert.ok(modalJs.includes('role="dialog"'));

  assert.ok(commonJs.includes('initSettingsModal()'));
  assert.ok(commonJs.includes('sidebar-storylines-filter'));
  assert.ok(commonJs.includes('sidebar-section-all-link'));
  assert.ok(commonJs.includes('recent-chat-item${isActive ? \' active\' : \'\'}'));
  assert.ok(!commonJs.includes('sessions.slice(0, 8)'), 'Active Storylines must not truncate at 8 items');

  assert.ok(adminHtml.includes('data-open-settings'));
  assert.ok(adminJs.includes('initSettingsModal()'));
  assert.ok(labHtml.includes('data-open-settings'));
  assert.ok(labJs.includes('initSettingsModal'));
});

test('Next.js ShellLayout, Sidebar, and SettingsModal maintain full popup Settings and storyline filter parity', () => {
  const modalTsx = read('nextjs-frontend/components/layout/settings-modal.tsx');
  const sidebarTsx = read('nextjs-frontend/components/layout/sidebar.tsx');
  const shellTsx = read('nextjs-frontend/components/layout/shell-layout.tsx');

  assert.ok(modalTsx.includes('export function SettingsModal'));
  assert.ok(modalTsx.includes('role="dialog"'));
  assert.ok(modalTsx.includes('settings-modal-backdrop'));

  assert.ok(sidebarTsx.includes('sidebar-storylines-filter'));
  assert.ok(sidebarTsx.includes('sidebar-section-all-link'));
  assert.ok(sidebarTsx.includes('sidebar-settings-link'));
  assert.ok(sidebarTsx.includes('onOpenSettings'));
  assert.ok(!sidebarTsx.includes('sessions.slice(0, 8)'), 'Next.js sidebar must not truncate Active Storylines at 8 items');

  assert.ok(shellTsx.includes('<SettingsModal'));
  assert.ok(shellTsx.includes('setIsSettingsOpen(true)'));
});
