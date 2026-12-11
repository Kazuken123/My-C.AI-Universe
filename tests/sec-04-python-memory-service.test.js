import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const pyPath = path.resolve(process.cwd(), 'memory-service/memory_service.py');
const pySource = fs.readFileSync(pyPath, 'utf8');

// 1. Đảm bảo không còn trả trực tiếp str(e) ra JSON response
assert.equal(
  pySource.includes("jsonify({'error': str(e)})"),
  false,
  'memory_service.py không được phép trả trực tiếp str(e) ra HTTP 500 response'
);

// 2. Đảm bảo GET /memories đã bị loại bỏ và POST /memories, POST /memories/retrieve bắt buộc phải có character_id
assert.equal(
  pySource.includes("@app.route('/memories', methods=['GET'])"),
  false,
  'Endpoint GET /memories không dùng trong production phải được loại bỏ'
);
const charIdCheck = "if not character_id or not isinstance(character_id, str):\n            return jsonify({'error': 'character_id is required'}), 400";
assert.equal(
  pySource.split(charIdCheck).length - 1 >= 2,
  true,
  'POST /memories và POST /memories/retrieve phải bắt buộc tham số character_id hợp lệ'
);

console.log('✅ [PASS] TASK-04: Dịch vụ Python Memory Service đã chặn rò rỉ dữ liệu liên phiên và ẩn lỗi nội bộ.');
