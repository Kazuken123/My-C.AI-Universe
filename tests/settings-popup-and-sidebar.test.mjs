import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('atlas.css pins sidebar header/footer, dedicates scrollable Active Storylines, and defines Settings modal styles', () => {
  const css = read('nextjs-frontend/styles/atlas.css');
  assert.match(css, /\.sidebar\s*\{[^}]*overflow:\s*hidden\s*!important;/s);
  assert.match(css, /\.sidebar\s+\.recent-chats-list\s*\{[^}]*flex:\s*1\s+1\s+0\s*!important;[^}]*overflow-y:\s*auto\s*!important;/s);
  assert.ok(css.includes('.sidebar-storylines-search'));
  assert.ok(css.includes('.sidebar-storylines-filter-input'));
  assert.ok(css.includes('.sidebar .recent-chat-item.active'));
  assert.ok(css.includes('.sidebar.collapsed .sidebar-settings-link'));
  assert.ok(css.includes('.settings-modal-backdrop'));
  assert.ok(css.includes('.settings-modal-dialog'));
});

test('Next.js Admin and Response Lab pages use local stylesheets and shared Response Lab controller', () => {
  const adminTsx = read('nextjs-frontend/app/admin/page.tsx');
  const labTsx = read('nextjs-frontend/components/response-lab/response-lab-view.tsx');

  assert.ok(adminTsx.includes("@/styles/admin.css"));
  assert.ok(fs.existsSync(path.join(ROOT, 'nextjs-frontend/styles/admin.css')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'nextjs-frontend/app/admin.css')));
  assert.ok(labTsx.includes('createResponseLabController'));
  assert.ok(labTsx.includes("@/styles/response-lab.css"));
  assert.ok(fs.existsSync(path.join(ROOT, 'nextjs-frontend/styles/response-lab.css')));
  assert.ok(!fs.existsSync(path.join(ROOT, 'nextjs-frontend/app/response-lab.css')));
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
