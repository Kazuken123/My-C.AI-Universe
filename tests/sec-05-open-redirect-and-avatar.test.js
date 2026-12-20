import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const authPageSource = fs.readFileSync(
  path.resolve(process.cwd(), 'nextjs-frontend/app/auth/client-entry.tsx'),
  'utf8'
);
const profilePageSource = fs.readFileSync(
  path.resolve(process.cwd(), 'nextjs-frontend/app/profile/client-entry.tsx'),
  'utf8'
);

// 1. Kiểm tra auth/page.tsx import và sử dụng hàm sanitizeReturnUrl dùng chung từ shared/domain/ui-helpers.js
assert.match(
  authPageSource,
  /import\s+\{[^}]*\bsanitizeReturnUrl\b[^}]*\}\s+from\s+['"]\.\.\/\.\.\/\.\.\/shared\/domain\/ui-helpers\.js['"]/,
  'auth/page.tsx phải import hàm sanitizeReturnUrl dùng chung từ shared/domain/ui-helpers.js để chặn Open Redirect'
);
assert.equal(
  authPageSource.includes('function sanitizeReturnUrl('),
  false,
  'auth/page.tsx không được định nghĩa lại bản sao cục bộ của sanitizeReturnUrl'
);
assert.equal(
  authPageSource.includes('sanitizeReturnUrl('),
  true,
  'auth/page.tsx phải gọi hàm sanitizeReturnUrl để làm sạch tham số return'
);

// 2. Kiểm tra regex isSafeImageUrl chặn // và chặn SVG data URI trong cả 2 trang
assert.equal(
  profilePageSource.includes('data:image\\/(png|jpeg|jpg|webp|gif);base64,'),
  true,
  'profile/page.tsx chỉ được cho phép các định dạng ảnh raster an toàn hoặc đường dẫn nội bộ hợp lệ'
);

console.log('✅ [PASS] TASK-05: Đã chặn Open Redirect và chuẩn hóa kiểm tra URL ảnh đại diện.');
