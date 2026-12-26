const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../src/mooney');
const { refCorrectionAt } = require('../src/decision');
const kit = { m1: 10204.6, m2: 10204.5, U1: 0.5, U2: 0.5, k: 2, r: 41.465, Ur: 0.05, friction: 0.1 };
const tq = (two, x = {}) => M.evaluateTorque({ input: { zero: [0, 0.5, 0], two, ...x }, kit, T: 0.5, d: 0.5, approved83: true });
const f2 = (v) => Math.round(v * 100) / 100;

test('Ca 6: MU_ref 99,74 và 49,87; E +0,09 Đạt; +0,59 Không đạt; U₀ ≈ 0,17', () => {
  const a = tq([99.5, 100, 100], { one: [50, 50, 50] }), b = tq([100.5, 100.5, 100]);
  assert.deepEqual([a.ref2, a.ref1, f2(a.two?.mean ?? a.rows.two.mean), f2(a.rows.two.E), a.verdict], [99.74, 49.87, 99.83, 0.09, 'pass']);
  assert.deepEqual([f2(b.rows.two.mean), f2(b.rows.two.E), b.verdict], [100.33, 0.59, 'fail']);
  assert.equal(f2(a.U0), 0.17); assert.deepEqual(a.errors, []);
});
test('Mômen: thiếu lần đọc, điểm 0, 1 quả, hiệu chỉnh span, mục 8.3', () => {
  assert.equal(tq([99.5, 100]).verdict, null);
  assert.equal(tq([99.5, 100, 100], { zero: [0, 1, 0] }).verdict, 'fail');
  assert.equal(tq([99.5, 100, 100], { one: [51, 51, 51] }).verdict, 'fail');
  assert.match(tq([101, 101, 101], { after: [99.5, 100, 100] }).errors[0], /nội dung hiệu chỉnh/);
  const s = tq([101, 101, 101], { after: [99.5, 100, 100], adjust: 'Chỉnh span' });
  assert.equal(s.verdict, 'pass'); assert.ok(s.warnings.some((w) => /Trước hiệu chỉnh span KHÔNG ĐẠT/.test(w)));
  assert.match(M.evaluateTorque({ input: { zero: [0, 0, 0], two: [100, 100, 100] }, kit, T: 0.5, approved83: false }).errors[0], /chưa được Trưởng phòng/);
  assert.match(M.evaluateTorque({ input: { zero: [0, 0, 0], two: [100, 100, 100] }, kit: { ...kit, Ur: 0.2 }, T: 0.5, approved83: true }).errors[0], /U₀/);
  assert.ok(tq([99.7, 100, 100]).warnings.some((w) => /không theo bậc/.test(w)));
});
test('148/TB: phần mềm hãng tại 100 MU', () => {
  assert.equal(M.evaluateSoftware({ value: 100.5, nominal: 100, T: 0.5 }).verdict, 'pass');
  assert.equal(M.evaluateSoftware({ value: 99.4, nominal: 100, T: 0.5 }).verdict, 'fail');
  assert.equal(M.evaluateSoftware({ value: null, nominal: 100, T: 0.5 }).verdict, null);
});
test('Ca 7: 299,8 và 300,6 s → 300,2 s; 1,999 v/ph; Đạt. 296,5 và 296,9 s → Không đạt', () => {
  const a = M.evaluateSpeed({ times: [299.8, 300.6], LL: 297, UL: 303 });
  assert.deepEqual([f2(a.t), Math.round(a.n * 1000) / 1000, a.verdict], [300.2, 1.999, 'pass']);
  assert.equal(M.evaluateSpeed({ times: [296.5, 296.9], LL: 297, UL: 303 }).verdict, 'fail');
  assert.equal(M.evaluateSpeed({ times: [297, 297], LL: 297, UL: 303 }).verdict, 'pass');
  assert.equal(M.evaluateSpeed({ times: [297], LL: 297, UL: 303 }).verdict, null);
});
const rows = (xs, off = 0) => xs.map((x, i) => ({ t: i * 2, read: x, shown: x + off }));
const temp = (top, off = 0, x = {}) => M.evaluateTemp({ set: 100, T: 0.5, U: 0.15, corrTop: 0, corrBottom: 0, top: rows(top, off), bottom: rows([100, 100, 100, 100, 100, 100]), ...x });
test('Ca 8: 99,8 – 100,3 Đạt; một lần 100,4 Không kết luận được; chỉ thị +0,3 → cảnh báo vàng', () => {
  assert.equal(temp([99.8, 100, 100.1, 100.2, 100.3, 100]).verdict, 'pass');
  assert.equal(temp([99.8, 100, 100.1, 100.4, 100.3, 100]).verdict, 'inconclusive');
  assert.equal(temp([99.8, 100, 100.1, 100.66, 100.3, 100]).verdict, 'fail');
  assert.equal(temp([99.65, 100, 100, 100, 100.35, 100]).verdict, 'pass'); // đúng mép dải bảo vệ
  const w = temp([100, 100, 100, 100, 100, 100], 0.3);
  assert.equal(w.verdict, 'pass'); assert.match(w.warnings[0], /Mâm trên: sai số chỉ thị trung bình \+0,3 °C/);
  assert.equal(temp([100, 100, 100, 100, 100, 100], 0.25).warnings.length, 0);
});
test('06/TB tại 100 °C: SHC +0,51; U phép kiểm tra 0,22; không ngoại suy', () => {
  const pts = [{ at: 70, correction: 0.6, U: 0.2, k: 2 }, { at: 105, correction: 0.5, U: 0.2, k: 2 }];
  const c = refCorrectionAt(pts, 100);
  assert.equal(M.r2(c.correction), 0.51); assert.equal(M.r2(M.tempU({ U: c.U, k: 2, d: 0.1, dref: 0.1 })), 0.22);
  assert.equal(refCorrectionAt(pts, 110).ok, false);
});
test('Hạn kế tiếp theo tháng kế hoạch', () => {
  assert.equal(M.nextByPlan('2, 5, 8, 11', '2026-12-26'), '2027-02-28'); assert.equal(M.nextByPlan('2,5,8,11', '2027-02-10'), '2027-05-31');
  assert.equal(M.nextByPlan('10', '2027-10-05'), '2028-10-31'); assert.equal(M.nextByPlan('', '2027-10-05'), null);
  assert.deepEqual(M.minutesOf(M.RULES), [0, 2, 4, 6, 8, 10]);
});
