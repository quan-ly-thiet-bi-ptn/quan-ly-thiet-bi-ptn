const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/decision');

const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b} (±${tol})`);

// ===== D4.6 – bảng bắt buộc: giới hạn ± 1,0 mg; U = 0,3 mg =====
const TABLE = [
  [+0.5, 'pass', 'pass'],
  [+0.8, 'pass', 'inconclusive'],
  [-0.9, 'pass', 'inconclusive'],
  [+1.2, 'fail', 'inconclusive'],
  [+1.4, 'fail', 'fail'],
];
for (const [E, simple, guarded] of TABLE) {
  test(`D4.6 bảng: E = ${E} mg → simple ${simple}, guarded ${guarded}`, () => {
    assert.equal(D.decide({ E, LL: -1, UL: 1, w: 0 }).verdict, simple);
    assert.equal(D.decide({ E, LL: -1, UL: 1, w: 0.3 }).verdict, guarded);
  });
}

test('D4.6: giới hạn không đối xứng −0,5 / +1,0; U = 0,2; E = −0,4 → guarded Không kết luận được', () => {
  const r = D.decide({ E: -0.4, LL: -0.5, UL: 1.0, w: 0.2 });
  assert.equal(r.verdict, 'inconclusive');
  close(r.AL, -0.3, 1e-12); close(r.AU, 0.8, 1e-12);
});

test('Biên: E đúng bằng AU → Đạt; đúng bằng UL + w → Không kết luận được (không tự Đạt)', () => {
  assert.equal(D.decide({ E: 0.7, LL: -1, UL: 1, w: 0.3 }).verdict, 'pass');
  assert.equal(D.decide({ E: 1.3, LL: -1, UL: 1, w: 0.3 }).verdict, 'inconclusive');
  assert.equal(D.decide({ E: 1.3000001, LL: -1, UL: 1, w: 0.3 }).verdict, 'fail');
});

test('w lớn hơn nửa khoảng giới hạn → không bao giờ Đạt', () => {
  assert.equal(D.decide({ E: 0, LL: -1, UL: 1, w: 1.5 }).verdict, 'inconclusive');
});

// ===== D4.6 – cân 85/TB, quả cân 20 g của 127/TB-A (đơn vị mg) =====
const W127A = [
  { at: 5000, correction: 0.035, U: 0.05, k: 2 },
  { at: 20000, correction: 0.059, U: 0.08, k: 2 },
  { at: 50000, correction: 0.03, U: 0.1, k: 2 },
  { at: 100000, correction: 0, U: 0.16, k: 2 },
  { at: 200000, correction: 0.1, U: 0.3, k: 2 },
];
test('D4.6: cân 85/TB – x_ref = 20,000059 g; E = +0,241 mg; u_c = 0,0493; U = 0,099; TUR = 10 → simple → Đạt', () => {
  const ref = D.refCorrectionAt(W127A, 20000, { mode: 'exact' });
  const r = D.evaluate({ kind: 'indication', indication: 20000.3, refReading: 20000, ref, resolution: 0.1, refResolution: 0, LL: -1, UL: 1, rule: 'simple' });
  close(r.x_ref, 20000.059, 1e-9, 'x_ref');
  close(r.E, 0.241, 1e-9, 'E');
  close(r.u_c, 0.0493, 5e-5, 'u_c');
  close(r.U, 0.099, 5e-4, 'U');
  close(r.TUR, 10, 0.2, 'TUR');
  assert.equal(r.rule, 'simple');
  assert.equal(r.w, 0);
  assert.equal(r.verdict, 'pass');
  assert.equal(r.verdictLabel, 'Đạt');
  assert.deepEqual(r.errors, []);
});

// ===== D4.6 / D6.5 – tủ 89/TB tại 140 °C, nhiệt kế 06/TB (số hiệu chính +0,2; U 0,2; d 0,1 cả hai) =====
const T06 = [
  { at: 70, correction: 0.6, U: 0.2, k: 2 },
  { at: 105, correction: 0.5, U: 0.2, k: 2 },
  { at: 140, correction: 0.2, U: 0.2, k: 2 },
  { at: 150, correction: 0.2, U: 0.2, k: 2 },
  { at: 550, correction: -3.0, U: 1.0, k: 2 },
];
const oven89 = (reading) => D.evaluate({
  kind: 'setpoint', setpoint: 140, refReading: reading, ref: D.refCorrectionAt(T06, 140),
  resolution: 0.1, refResolution: 0.1, LL: -0.5, UL: 0.5, rule: 'guarded',
});
test('D4.6: 89/TB – U = 0,22; TUR = 2,3 → guarded, chấp nhận ± 0,28 °C', () => {
  const r = oven89(139.9);
  close(r.U, 0.22, 0.005, 'U'); close(r.TUR, 2.3, 0.05, 'TUR');
  assert.equal(r.rule, 'guarded');
  close(r.AU, 0.28, 0.005, 'AU'); close(r.AL, -0.28, 0.005, 'AL');
});
test('D4.6: 89/TB số đọc 139,9 → E = +0,1 → Đạt', () => { const r = oven89(139.9); close(r.E, 0.1, 1e-9); assert.equal(r.verdict, 'pass'); });
test('D4.6: 89/TB số đọc 140,2 → E = +0,4 → Không kết luận được', () => { const r = oven89(140.2); close(r.E, 0.4, 1e-9); assert.equal(r.verdict, 'inconclusive'); });
test('D4.6: 89/TB số đọc 140,7 → E = +0,9 → Không đạt', () => { const r = oven89(140.7); close(r.E, 0.9, 1e-9); assert.equal(r.verdict, 'fail'); });

// ===== D6.5 – tủ 165/TB (± 2 °C, TUR 9,3) =====
const oven165 = (E) => D.evaluate({
  kind: 'setpoint', setpoint: 105, refReading: 105 + E - 0.5, ref: D.refCorrectionAt(T06, 105),
  resolution: 0.1, refResolution: 0.1, LL: -2, UL: 2, rule: 'simple',
});
test('D6.5: 165/TB – TUR ≈ 9,3; E = +1,5 °C → Đạt', () => {
  const r = oven165(1.5); close(r.TUR, 9.3, 0.1, 'TUR'); close(r.E, 1.5, 1e-9); assert.equal(r.rule, 'simple'); assert.equal(r.verdict, 'pass');
});
test('D6.5: 165/TB – E = +2,5 °C → Không đạt', () => { const r = oven165(2.5); assert.equal(r.verdict, 'fail'); });

// ===== D6.5 – MST 150/TB: ± 200 v/ph; U 58 → chấp nhận ± 142; E = +150 → Không kết luận được =====
test('D6.5: MST 150/TB E = +150 v/ph → Không kết luận được (± 200; U 58; chấp nhận ± 142)', () => {
  const ref = { ok: true, correction: 0, U: 58, k: 2 };
  const r = D.evaluate({ kind: 'indication', indication: 14150, refReading: 14000, ref, resolution: 0, refResolution: 0, LL: -200, UL: 200, rule: 'guarded' });
  close(r.U, 58, 1e-9); close(r.AU, 142, 1e-9); close(r.E, 150, 1e-9);
  assert.equal(r.verdict, 'inconclusive');
  assert.equal(r.verdictLabel, 'Không kết luận được');
});

// ===== D6.5 / D4.2 bước 9 – máy cán 24 v/ph bằng 74/TB → ngoài phạm vi hiệu chuẩn =====
const T74 = [6000, 12000, 14000, 24000].map((at) => ({ at, correction: 2, U: 2, k: 2 }));
test('D6.5: tốc độ máy cán 24 v/ph bằng 74/TB → cảnh báo "ngoài phạm vi hiệu chuẩn của chuẩn", không Đạt', () => {
  const ref = D.refCorrectionAt(T74, 24);
  assert.equal(ref.ok, false); assert.equal(ref.outOfRange, true);
  const r = D.evaluate({ kind: 'indication', indication: 24.0, refReading: 24.0, ref, resolution: 0.1, LL: -1, UL: 1, rule: 'simple' });
  assert.notEqual(r.verdict, 'pass');
  assert.equal(r.verdict, 'inconclusive');
  assert.ok(r.errors.some((e) => /ngoài phạm vi hiệu chuẩn của chuẩn/i.test(e)), r.errors.join('; '));
  assert.equal(r.snapshot.ref.outOfRange, true);
});

// ===== Số hiệu chính: nội suy, không ngoại suy, quả cân đúng quả / ghép =====
test('Nội suy tuyến tính giữa 2 điểm; U lấy giá trị lớn hơn', () => {
  const r = D.refCorrectionAt(T06, 122.5); // giữa 105 (+0,5) và 140 (+0,2)
  assert.equal(r.ok, true); assert.equal(r.source, 'interpolated');
  close(r.correction, 0.35, 1e-12); assert.equal(r.U, 0.2);
  const r2 = D.refCorrectionAt(T06, 350); // giữa 150 (U 0,2) và 550 (U 1,0)
  assert.equal(r2.U, 1.0);
});
test('Không ngoại suy: dưới điểm thấp nhất / trên điểm cao nhất → outOfRange', () => {
  assert.equal(D.refCorrectionAt(T06, 60).outOfRange, true);
  assert.equal(D.refCorrectionAt(T06, 600).outOfRange, true);
  assert.equal(D.refCorrectionAt([], 100).ok, false);
});
test('Quả cân: chỉ lấy đúng danh định, không nội suy', () => {
  assert.equal(D.refCorrectionAt(W127A, 30000, { mode: 'exact' }).ok, false);
  assert.equal(D.refCorrectionAt(W127A, 50000, { mode: 'exact' }).correction, 0.03);
});
test('Quả cân ghép 120 g = 100 g + 20 g: cộng số hiệu chính, cộng tuyến tính U', () => {
  const r = D.weightCombination(W127A, [100000, 20000]);
  assert.equal(r.ok, true); close(r.correction, 0.059, 1e-12); close(r.U, 0.24, 1e-12);
  assert.equal(D.weightCombination(W127A, [100000, 10000]).ok, false);
});

// ===== D6.3 – chọn quy tắc theo TUR (câu hỏi 7: áp quy tắc chặt hơn) =====
test('TUR ≥ 4: giữ quy tắc cấu hình (simple hoặc guarded)', () => {
  assert.equal(D.chooseRule('simple', 5).rule, 'simple');
  assert.equal(D.chooseRule('guarded', 5).rule, 'guarded');
  assert.deepEqual(D.chooseRule('simple', 5).warnings, []);
});
test('2 ≤ TUR < 4 mà cấu hình simple → tự dùng guarded + cảnh báo PT.TB', () => {
  const c = D.chooseRule('simple', 3);
  assert.equal(c.rule, 'guarded'); assert.equal(c.warnings.length, 1); assert.equal(c.blocked, false);
});
test('TUR < 2 chưa duyệt → chặn kết luận (Không kết luận được); đã duyệt → w = U', () => {
  const base = { kind: 'indication', indication: 100.0, refReading: 100, ref: { ok: true, correction: 0, U: 0.8, k: 2 }, LL: -1, UL: 1, rule: 'simple' };
  const r = D.evaluate(base);
  close(r.TUR, 1.25, 1e-9);
  assert.equal(r.verdict, 'inconclusive');
  assert.ok(r.errors.some((e) => /Trưởng phòng/.test(e)));
  const ok = D.evaluate({ ...base, approvedLowTur: true });
  assert.equal(ok.rule, 'guarded'); close(ok.w, 0.8, 1e-9); assert.equal(ok.verdict, 'pass');
  assert.equal(ok.snapshot.approvedLowTur, true);
});
test('TUR < 2 nhưng E vượt cả UL + w → vẫn Không đạt', () => {
  const r = D.evaluate({ kind: 'indication', indication: 102, refReading: 100, ref: { ok: true, correction: 0, U: 0.8, k: 2 }, LL: -1, UL: 1, rule: 'simple' });
  assert.equal(r.verdict, 'fail');
});

// ===== Đo lặp, ảnh chụp tham số, thiếu dữ liệu =====
test('Đo lặp n lần: dùng trung bình và thêm (s/√n)² vào u_c', () => {
  const ref = { ok: true, correction: 0, U: 0, k: 2 };
  const r = D.evaluate({ kind: 'indication', indication: [10.1, 10.3, 10.2], refReading: 10, ref, LL: -1, UL: 1, rule: 'simple' });
  close(r.E, 0.2, 1e-12);
  close(r.u_c, 0.1 / Math.sqrt(3), 1e-12);
});
test('Ảnh chụp tham số lưu đủ U_ref, số hiệu chính, giới hạn, quy tắc', () => {
  const r = oven89(139.9);
  assert.deepEqual(
    { c: r.snapshot.ref.correction, U: r.snapshot.ref.U, LL: r.snapshot.LL, UL: r.snapshot.UL, cfg: r.snapshot.rule_configured, used: r.snapshot.rule_used },
    { c: 0.2, U: 0.2, LL: -0.5, UL: 0.5, cfg: 'guarded', used: 'guarded' },
  );
  assert.match(r.ruleText, /w = U/);
});
test('Thiếu giới hạn / số đọc → Không kết luận được, có lỗi', () => {
  const r = D.evaluate({ kind: 'indication', indication: 1, refReading: 1, ref: { ok: true, correction: 0, U: 0.1 }, rule: 'simple' });
  assert.equal(r.verdict, 'inconclusive'); assert.ok(r.errors.length);
  const r2 = D.evaluate({ kind: 'setpoint', refReading: 100, ref: { ok: true, correction: 0, U: 0.1 }, LL: -1, UL: 1, rule: 'simple' });
  assert.equal(r2.verdict, 'inconclusive');
});
test('Theo dõi (8a máy cán, không chuẩn ngoài): không tính U, Đạt/Không đạt theo giới hạn', () => {
  const r = D.evaluate({ kind: 'setpoint', setpoint: 30, indication: 33, LL: -5, UL: 5, rule: 'monitor' });
  assert.equal(r.verdict, 'pass'); assert.equal(r.U, null); assert.equal(r.rule, 'monitor');
  assert.equal(D.evaluate({ kind: 'setpoint', setpoint: 30, indication: 36, LL: -5, UL: 5, rule: 'monitor' }).verdict, 'fail');
});

// ===== En (mẫu chuẩn) =====
test('En ≤ 1 → Đạt; En > 1 → Không đạt', () => {
  const a = D.evaluateEn({ measured: 60.5, assigned: 60.0, U_lab: 0.4, U_ref: 0.3 });
  close(a.En, 1.0, 1e-12); assert.equal(a.verdict, 'pass');
  assert.equal(D.evaluateEn({ measured: 60.6, assigned: 60.0, U_lab: 0.4, U_ref: 0.3 }).verdict, 'fail');
  assert.equal(D.evaluateEn({ measured: 60.6, assigned: 60.0 }).verdict, 'inconclusive');
});

// ===== Mẫu QC – giới hạn kiểm soát =====
test('QC: trong Lmin–Lmax → Đạt; ngoài → Không đạt', () => {
  assert.equal(D.evaluateControl({ value: 50, Lmin: 45, Lmax: 55 }).verdict, 'pass');
  assert.equal(D.evaluateControl({ value: 56, Lmin: 45, Lmax: 55 }).verdict, 'fail');
});
test('QC: 2/3 điểm liên tiếp ngoài +2s cùng phía → cảnh báo vàng (vẫn Đạt)', () => {
  const r = D.evaluateControl({ value: 53, Lmin: 44, Lmax: 56, mean: 50, s: 1, history: [49, 52.5] });
  assert.equal(r.verdict, 'pass'); assert.ok(r.warnings.some((w) => /2\/3/.test(w)));
});
test('QC: 7 điểm liên tiếp cùng phía đường trung bình → cảnh báo', () => {
  const r = D.evaluateControl({ value: 50.4, Lmin: 44, Lmax: 56, mean: 50, s: 1, history: [50.1, 50.2, 50.3, 50.1, 50.5, 50.2] });
  assert.ok(r.warnings.some((w) => /7 điểm/.test(w)));
  assert.deepEqual(D.evaluateControl({ value: 49.9, Lmin: 44, Lmax: 56, mean: 50, s: 1, history: [50.1, 50.2, 50.3, 50.1, 50.5, 50.2] }).warnings, []);
});

// ===== D4.5 – đánh giá sau hiệu chuẩn (dữ liệu thật trong bản sao lưu) =====
test('D4.5: 06/TB 70 °C – số hiệu chính +0,6; U 0,2; yêu cầu ± 1,51 → Đạt', () => {
  assert.equal(D.evaluateCalibrationPoint({ correction: 0.6, U: 0.2, accuracy: 1.51 }).verdict, 'pass');
});
test('D4.5: 130/TB 160 °C – +3,2; U 0,3; yêu cầu ± 0,3 → Không đạt', () => {
  assert.equal(D.evaluateCalibrationPoint({ correction: 3.2, U: 0.3, accuracy: 0.3 }).verdict, 'fail');
});
test('D4.5: 141/TB 150 °C – +4; U 2; yêu cầu ± 5 → Không kết luận được (|E| + U > 5 nhưng |E| < 5 + U)', () => {
  const r = D.evaluateCalibrationPoint({ correction: 4, U: 2, accuracy: 5 });
  assert.equal(r.verdict, 'inconclusive');
});

// ===== D4.4 / câu hỏi 12 – chuẩn quá hạn tại ngày kiểm tra → chặn =====
test('Chuẩn còn hạn / quá hạn / chưa có hạn', () => {
  assert.equal(D.referenceUsable({ next_calibration_date: '2027-03-10' }, '2026-12-21').ok, true);
  assert.equal(D.referenceUsable({ next_calibration_date: '2026-12-21' }, '2026-12-21').ok, true);
  assert.equal(D.referenceUsable({ next_calibration_date: '2026-12-20' }, '2026-12-21').ok, false);
  assert.equal(D.referenceUsable({ next_calibration_date: null }, '2026-12-21').ok, false);
});
