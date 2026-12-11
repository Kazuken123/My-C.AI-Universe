import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('DELTA-02: nextjs layout imports consolidated styles/auth.css directly without app/auth.css shim', () => {
  const layoutSrc = fs.readFileSync('nextjs-frontend/app/layout.tsx', 'utf8');
  assert.equal(
    fs.existsSync('nextjs-frontend/app/auth.css'),
    false,
    'nextjs-frontend/app/auth.css shim should be removed'
  );
  assert.ok(
    layoutSrc.includes('../styles/auth.css'),
    'nextjs-frontend/app/layout.tsx phải import trực tiếp từ nguồn chuẩn styles/auth.css'
  );
  assert.equal(
    fs.existsSync('nextjs-frontend/styles/auth.css'),
    true,
    'nextjs-frontend/styles/auth.css phải tồn tại'
  );
});
