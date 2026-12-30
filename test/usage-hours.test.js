const test = require('node:test');
const assert = require('node:assert');
const U = require('../src/usage-hours');
const T = (s) => new Date(`${s}:00+07:00`);
const L = (a, b, id = 1) => ({ equipment_id: id, start_at: T(a), end_at: b ? T(b) : null });
const NOW = T('2027-03-10T10:00');

test('Cộng giờ, đếm lượt và ngày dùng theo tháng', () => {
  const [g] = U.yearHours([L('2027-03-01T08:00', '2027-03-01T10:30'), L('2027-03-01T13:00', '2027-03-01T14:00'), L('2027-03-02T08:00', '2027-03-02T09:00')], 2027, NOW);
  assert.deepEqual(g.months[2], { minutes: 270, days: 2, sessions: 3 });
  assert.equal(U.fmtHours(270), '4,5'); assert.equal(U.pick(g, 0).minutes, 270); assert.equal(U.pick(g, 1).minutes, 0);
});

test('Hai lượt chồng giờ trên một máy chỉ tính một lần; máy khác tính riêng', () => {
  const r = U.yearHours([L('2027-03-01T08:00', '2027-03-01T10:00'), L('2027-03-01T09:00', '2027-03-01T11:00'), L('2027-03-01T09:00', '2027-03-01T11:00', 2)], 2027, NOW);
  assert.deepEqual(r.map((g) => g.months[2].minutes), [180, 120]);
});

test('Lượt qua nửa đêm, qua tháng, qua năm được chia đúng giờ Việt Nam', () => {
  const rows = [L('2027-01-31T22:00', '2027-02-01T03:00'), L('2026-12-31T23:00', '2027-01-01T02:00')];
  const [g] = U.yearHours(rows, 2027, NOW);
  assert.deepEqual(g.months[0], { minutes: 240, days: 2, sessions: 1 }); assert.deepEqual(g.months[1], { minutes: 180, days: 1, sessions: 0 });
  const [p] = U.yearHours(rows, 2026, NOW);
  assert.deepEqual(p.months[11], { minutes: 60, days: 1, sessions: 1 });
});

test('Lượt đang chạy tính đến lúc xem; quá 12 giờ thì đánh dấu', () => {
  const [g] = U.yearHours([L('2027-03-10T08:00', null)], 2027, NOW);
  assert.equal(g.months[2].minutes, 120); assert.equal(g.open, 1); assert.equal(g.long, 0);
  assert.equal(U.yearHours([L('2027-03-09T08:00', null)], 2027, NOW)[0].long, 1);
  assert.deepEqual(U.yearHours([L('2027-03-10T08:00', null)], 2026, NOW), []);
});

test('Bấm nhầm (0 phút) vẫn đếm lượt, không cộng giờ', () => {
  const [g] = U.yearHours([L('2027-03-01T08:00', '2027-03-01T08:00')], 2027, NOW);
  assert.deepEqual(g.months[2], { minutes: 0, days: 0, sessions: 1 });
  assert.equal(U.fmtSpan(T('2027-03-01T08:00'), T('2027-03-01T10:05')), '2 giờ 5 phút'); assert.equal(U.fmtSpan(T('2027-03-01T08:00'), T('2027-03-01T08:00')), '0 phút');
});
