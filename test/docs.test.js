'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { docTypeOf, safeUrl } = require('../src/docs');

test('B2: loại tài liệu – đã chọn thì giữ, tệp cũ suy ra từ nơi gắn', () => {
  assert.strictEqual(docTypeOf({ doc_type: 'manual', calibration_id: 3 }), 'manual');
  assert.strictEqual(docTypeOf({ calibration_id: 3 }), 'certificate');
  assert.strictEqual(docTypeOf({ maintenance_id: 9 }), 'maint_form');
  assert.strictEqual(docTypeOf({ category: 'photo' }), 'photo');
  assert.strictEqual(docTypeOf({}), 'other');
});

test('B2: đường link chỉ nhận http(s)', () => {
  assert.strictEqual(safeUrl(' https://drive.google.com/file/d/abc/view '), 'https://drive.google.com/file/d/abc/view');
  assert.strictEqual(safeUrl('http://example.com'), 'http://example.com/');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'ftp://x.y', 'drive.google.com/abc', 'https://a b.com', '', null]) {
    assert.strictEqual(safeUrl(bad), null, String(bad));
  }
});
