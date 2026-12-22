'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { releaseRule } = require('../src/release-rule');

test('E2: Hỏng → Đang sử dụng khi chưa có kết quả Đạt sau sửa chữa → bị chặn', () => {
  assert.strictEqual(releaseRule({ current: 'broken', next: 'in_use', canApprove: true, evidenceOk: false }), 'evidence');
  assert.strictEqual(releaseRule({ current: 'maintenance', next: 'standby', canApprove: true, evidenceOk: false }), 'evidence');
});

test('E2: người không có quyền phê duyệt không được đưa trở lại sử dụng, kể cả khi đã có kết quả Đạt', () => {
  assert.strictEqual(releaseRule({ current: 'broken', next: 'in_use', canApprove: false, evidenceOk: true }), 'perm');
});

test('E2: Trưởng phòng + có kết quả Đạt sau sửa chữa → cho phép', () => {
  assert.strictEqual(releaseRule({ current: 'broken', next: 'in_use', canApprove: true, evidenceOk: true }), null);
});

test('E2: các chuyển trạng thái khác không bị chặn', () => {
  assert.strictEqual(releaseRule({ current: 'in_use', next: 'broken', canApprove: false, evidenceOk: false }), null);
  assert.strictEqual(releaseRule({ current: 'broken', next: 'retired', canApprove: false, evidenceOk: false }), null);
  assert.strictEqual(releaseRule({ current: 'calibrating', next: 'in_use', canApprove: false, evidenceOk: false }), null);
});
