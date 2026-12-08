import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('DELTA-02: nextjs auth.css imports consolidated styles/auth.css without duplicates', () => {
  const nextAuthCss = fs.readFileSync('nextjs-frontend/app/auth.css', 'utf8');
  assert.equal(
    nextAuthCss.trim(),
    "@import '../styles/auth.css';",
    'nextjs-frontend/app/auth.css phải import trực tiếp từ nguồn chuẩn styles/auth.css'
  );
  assert.equal(
    fs.existsSync('nextjs-frontend/styles/auth.css'),
    true,
    'nextjs-frontend/styles/auth.css phải tồn tại'
  );
});
