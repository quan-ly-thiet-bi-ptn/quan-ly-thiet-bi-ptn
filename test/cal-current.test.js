'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { pickCurrent } = require('../src/cal-current');

const A = '2026-04-20T01:00:00Z';
const r = (id, performed, due, approved = A) => ({ id, performed_date: performed, due_date: due, approved_at: approved, certificate_no: 'GCN' + id });

test('C1: nhiều GCN cùng đợt còn hiệu lực → hiện tất cả', () => {
  const { certs } = pickCurrent([r(1, '2026-04-15', '2027-04-15'), r(2, '2026-04-18', '2027-04-18'), r(3, '2025-04-10', '2026-04-10')], '2026-12-22');
  assert.deepStrictEqual(certs.map((c) => c.id), [2, 1]);
  assert.ok(certs.every((c) => c.note === null));
});

test('C1: GCN mới thay GCN cũ (khác đợt) – GCN cũ không hiện dù còn hạn', () => {
  const { certs } = pickCurrent([r(1, '2025-12-01', '2027-12-01'), r(2, '2026-09-01', '2027-09-01')], '2026-12-22');
  assert.deepStrictEqual(certs.map((c) => c.id), [2]);
});

test('C1: GCN hết hạn trong đợt bị loại; cả đợt hết hạn → vẫn hiện kèm ghi chú', () => {
  let { certs } = pickCurrent([r(1, '2026-04-15', '2026-10-15'), r(2, '2026-04-18', '2027-04-18')], '2026-12-22');
  assert.deepStrictEqual(certs.map((c) => c.id), [2]);
  ({ certs } = pickCurrent([r(1, '2025-04-15', '2026-04-15')], '2026-12-22'));
  assert.strictEqual(certs.length, 1);
  assert.match(certs[0].note, /hết hạn/);
});

test('C1: GCN mới chưa duyệt → hiện GCN đã duyệt, báo có GCN mới chờ duyệt', () => {
  const res = pickCurrent([r(1, '2026-04-15', '2027-04-15'), r(2, '2026-12-01', '2027-12-01', null)], '2026-12-22');
  assert.deepStrictEqual(res.certs.map((c) => c.id), [1]);
  assert.strictEqual(res.newerPending.id, 2);
});

test('C1: chưa có GCN nào được duyệt → hiện bản mới nhất, ghi "chưa phê duyệt"', () => {
  const res = pickCurrent([r(1, '2026-04-15', '2027-04-15', null)], '2026-12-22');
  assert.strictEqual(res.certs[0].note, 'chưa phê duyệt');
  assert.strictEqual(res.newerPending, null);
  assert.deepStrictEqual(pickCurrent([], '2026-12-22').certs, []);
});
