const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../src/xchart');
const D = require('../src/decision');
const { CASES, INITIAL } = require('../src/validation-cases');

for (const c of CASES) {
  test(`D7.11 ca ${c.id}: ${c.name}`, () => {
    for (const r of c.run()) assert.ok(r.ok, `${r.what}: mong đợi ${r.expect}, thực tế ${r.actual}`);
  });
}

test('Lập giới hạn: thiếu kết quả hoặc σ = 0 → không gửi duyệt được', () => {
  assert.equal(X.initialLimits(INITIAL.slice(0, 9)).ok, false);
  const z = X.initialLimits(Array(10).fill(78.5));
  assert.equal(z.ok, false);
  assert.match(z.errors[0], /σ = 0/);
});

test('σ nhỏ hơn d/√12 → cảnh báo (máy đọc bậc 0,5 MU: 0,144)', () => {
  assert.equal(X.sigmaBelowResolution(0.14, 0.5), true);
  assert.equal(X.sigmaBelowResolution(0.258, 0.5), false);
  assert.equal(X.sigmaBelowResolution(0.1, null), false);
});

test('Biên: đúng 2σ vẫn Đạt, đúng 3σ vẫn là C', () => {
  const l = { CL: 78.5, sigma: 0.25 };
  assert.equal(X.evaluateX({ value: 79, ...l }).grade, 'D');
  assert.equal(X.evaluateX({ value: 79.25, ...l }).grade, 'C');
  assert.equal(X.evaluateX({ value: 77.75, ...l }).grade, 'C');
  assert.equal(X.evaluateX({ value: 79.5, ...l }).grade, 'K');
});

test('Điểm nằm đúng CL cắt chuỗi 7 điểm; 2/3 điểm phải cùng phía', () => {
  const up = { side: 1, zone: 'in' }, on = { side: 0, zone: 'in' };
  assert.equal(X.trends([up, up, up, on, up, up, up]).length, 0);
  assert.equal(X.trends(Array(7).fill({ side: -1, zone: 'in' }))[0].code, 'run');
  assert.equal(X.trends([{ side: -1, zone: 'warn' }, up, { side: 1, zone: 'warn' }]).length, 0);
});

test('C chỉ do xu hướng: phải ghi xử lý, không phải đo thêm', () => {
  const r = X.evaluateX({ value: 78.6, CL: 78.5, sigma: 0.258, history: Array(6).fill({ side: 1, zone: 'in' }) });
  assert.deepEqual([r.grade, r.needExtra, r.needHandling], ['C', false, true]);
});

test('Đo thêm: đủ 2 giá trị mới kết luận', () => {
  assert.equal(X.resolveExtra({ extra: [78.6], CL: 78.5, sigma: 0.258 }).ok, false);
});

test('σ chính thức: kết quả đầu tiên mỗi ngày, bỏ cặp qua chuyển lô, bỏ điểm K', () => {
  const row = (value, lot_id, date, ts, grade = 'D') => ({ value, lot_id, date, ts: `${date}T${ts}`, grade });
  const s = X.officialSigma([
    row(78.0, 1, '2026-01-01', '08'), row(90.0, 1, '2026-01-01', '14'), row(78.4, 1, '2026-01-02', '08'),
    row(60.0, 2, '2026-01-03', '08'), row(60.2, 2, '2026-01-04', '08'),
    row(70.0, 2, '2026-01-05', '08', 'K'), row(60.4, 2, '2026-01-06', '08'),
  ]);
  assert.equal(s.pairs, 2);
  assert.ok(Math.abs(s.mrBar - 0.3) < 1e-9);
  assert.equal(s.n, 5);
  assert.equal(s.excludedK, 1);
  assert.equal(s.ready, false);
});

test('σ chính thức: hai lô chạy song song không ghép cặp chéo', () => {
  const rows = [];
  for (let i = 1; i <= 3; i += 1) { const date = `2026-01-0${i}`; rows.push({ value: 78 + i * 0.1, lot_id: 1, date, ts: `${date}T08` }, { value: 60 + i * 0.1, lot_id: 2, date, ts: `${date}T09` }); }
  const s = X.officialSigma(rows);
  assert.equal(s.pairs, 4);
  assert.ok(Math.abs(s.mrBar - 0.1) < 1e-9);
  assert.equal(s.n, 3);
});

const mooney = (readings, over = {}) => D.evaluate({ kind: 'indication', indication: readings, refReading: [99.74], ref: { ok: true, correction: 0, U: 0.17, k: 2 }, resolution: 0.5, LL: -0.5, UL: 0.5, rule: 'reading_simple', approved83: true, ...over });

test('D7.8 reading_simple: Đạt khi |E| ≤ T, bỏ chặn TUR < 2, không có vùng nghi ngờ', () => {
  const a = mooney([99.5, 100, 100]);
  assert.equal(a.verdict, 'pass');
  assert.ok(a.TUR < 2);
  assert.ok(Math.abs(a.E - 0.0933) < 1e-3);
  assert.equal(a.ruleText, 'Quy tắc: chấp nhận đơn giản theo giá trị đọc – HD 16-02 mục 8.3 (d = 0,5; U₀ = 0,17)');
  const b = mooney([100.5, 100.5, 100]);
  assert.equal(b.verdict, 'fail');
  assert.ok(Math.abs(b.E - 0.5933) < 1e-3);
});

test('D7.8: chưa duyệt hoặc U₀ > T/2 → không kết luận Đạt', () => {
  const a = mooney([99.5, 100, 100], { approved83: false });
  assert.equal(a.verdict, 'inconclusive');
  assert.match(a.errors.join(), /chưa được Trưởng phòng/);
  const b = mooney([99.5, 100, 100], { ref: { ok: true, correction: 0, U: 0.3, k: 2 } });
  assert.equal(b.verdict, 'inconclusive');
  assert.match(b.errors.join(), /U₀ = 0,3 > T\/2 = 0,25/);
});
