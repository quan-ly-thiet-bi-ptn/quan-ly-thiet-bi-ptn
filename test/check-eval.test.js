const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/check-eval');

const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} ≈ ${b}`);
const ok = { ok: true };
// Bảng số hiệu chính dạng số như sau khi chạy công cụ C1.
const pts06 = [70, 105, 140, 150, 550].map((t, i) => ({ point: `${t} 0C`, point_value: t, point_unit: '°C', correction_value: [0.6, 0.5, 0.2, 0.2, 1.5][i], correction_unit: '°C', uncertainty_value: 0.2, uncertainty_unit: '°C' }));
const ref06 = { equipment: { id: 6, code: '06/TB' }, calibration: { certificate_no: 'NHDL26001887' }, points: pts06, usable: ok, notes: [] };
const pts127 = [{ point: '20 g', point_value: 20, point_unit: 'g', correction_value: 0.059, correction_unit: 'mg', uncertainty_value: 0.08, uncertainty_unit: 'mg' }];
const ref127 = { equipment: { id: 127, code: '127/TB-A' }, calibration: {}, points: pts127, usable: ok, notes: [] };
const pts74 = [6000, 12000, 24000].map((v) => ({ point: `${v} v/ph`, point_value: v, point_unit: 'v/ph', correction_value: 1, correction_unit: 'v/ph', uncertainty_value: 5, uncertainty_unit: 'v/ph' }));
const ref74 = { equipment: { id: 74, code: '74/TB' }, calibration: {}, points: pts74, usable: ok, notes: [] };

const cab = (extra) => ({ id: 1, name: 'Ngăn 1', method: 'setpoint', decision_rule: 'guarded', unit: '°C', nominal: '140', lower_limit: '-0.5', upper_limit: '0.5', limit_mode: 'relative', reference_equipment_id: 6, reference_mode: 'interpolate', resolution: '0.1', ref_resolution: '0.1', ...extra });

test('nhập số kèm đơn vị: "20,0003 g" và "20.0003 g" → mg; nhiều lần đo cách nhau bằng ;', () => {
  assert.deepEqual(E.parseReadings('20,0003 g', 'mg').values.map((v) => Math.round(v * 1000) / 1000), [20000.3]);
  assert.deepEqual(E.parseReadings('20.0003 g', 'mg').values.map((v) => Math.round(v * 1000) / 1000), [20000.3]);
  assert.deepEqual(E.parseReadings('139,9; 140,1', '°C').values, [139.9, 140.1]);
  assert.equal(E.parseReadings('abc', '°C').errors.length, 1);
});

test('D4.6 cân 85/TB – quả cân 20 g của 127/TB-A (đúng danh định, đổi g → mg) → Đạt, TUR ≈ 10', () => {
  const item = { id: 2, method: 'indication', decision_rule: 'simple', unit: 'mg', nominal: '20000', lower_limit: '-1', upper_limit: '1', limit_mode: 'relative', reference_equipment_id: 127, reference_mode: 'exact', resolution: '0.1', ref_resolution: '0' };
  const r = E.evaluateItem(item, { readings: '20,0003 g' }, { ref: ref127 });
  near(r.row.x_ref, 20000.059); near(r.row.error_value, 0.241); near(r.row.expanded_u, 0.0986, 1e-3);
  assert.ok(r.row.tur > 9.9 && r.row.tur < 10.3);
  assert.equal(r.verdict, 'pass'); assert.equal(r.row.decision_rule, 'simple');
});

test('D4.6 tủ 89/TB tại 140 °C bằng 06/TB: 139,9 Đạt · 140,2 Không kết luận · 140,7 Không đạt', () => {
  const v = (x) => E.evaluateItem(cab(), { refReadings: x }, { ref: ref06 });
  const a = v('139,9');
  near(a.row.error_value, 0.1); near(a.row.expanded_u, 0.2163, 1e-3); assert.equal(a.row.decision_rule, 'guarded');
  assert.equal(a.verdict, 'pass');
  assert.equal(v('140,2').verdict, 'inconclusive');
  assert.equal(v('140,7').verdict, 'fail');
});

test('D6.5 tủ 165/TB ± 2 °C: E = +1,5 Đạt; E = +2,5 Không đạt', () => {
  const item = cab({ nominal: '105', lower_limit: '-2', upper_limit: '2', decision_rule: 'simple' });
  assert.equal(E.evaluateItem(item, { refReadings: '106' }, { ref: ref06 }).verdict, 'pass');
  assert.equal(E.evaluateItem(item, { refReadings: '107' }, { ref: ref06 }).verdict, 'fail');
});

test('D6.5 máy cán 24 v/ph bằng 74/TB → ngoài phạm vi HC của chuẩn, không được Đạt', () => {
  const item = { id: 3, method: 'indication', decision_rule: 'simple', unit: 'v/ph', nominal: '24', lower_limit: '-1', upper_limit: '1', limit_mode: 'relative', reference_equipment_id: 74, reference_mode: 'interpolate' };
  const r = E.evaluateItem(item, { readings: '24,1', refReadings: '24' }, { ref: ref74 });
  assert.equal(r.verdict, 'inconclusive');
  assert.ok(r.errors.some((e) => /ngoài phạm vi hiệu chuẩn của chuẩn/i.test(e)), r.errors.join(' | '));
});

test('chuẩn quá hạn → lỗi, không Đạt', () => {
  const r = E.evaluateItem(cab(), { refReadings: '139,9' }, { ref: { ...ref06, usable: { ok: false, reason: 'Chuẩn đã quá hạn hiệu chuẩn (2026-01-01)' } } });
  assert.notEqual(r.verdict, 'pass');
});

test('không nhập gì → chỉ tiêu bỏ qua; kết luận chung: Không đạt > Không kết luận > Đạt', () => {
  assert.equal(E.evaluateItem(cab(), {}, { ref: ref06 }).filled, false);
  const f = (v) => ({ filled: true, verdict: v });
  assert.equal(E.overallVerdict([f('pass'), f('inconclusive')]), 'inconclusive');
  assert.equal(E.overallVerdict([f('pass'), f('fail'), f('inconclusive')]), 'fail');
  assert.equal(E.overallVerdict([f('pass'), { filled: false }]), 'pass');
  assert.equal(E.overallVerdict([{ filled: false }]), null);
});

test('khe hở tuyệt đối 1,52 – 1,86 mm (điểm cài đặt = 0 → E = x_ref)', () => {
  const pts = [{ point: '1 mm', point_value: 1, point_unit: 'mm', correction_value: 0, correction_unit: 'mm', uncertainty_value: 0.005, uncertainty_unit: 'mm' }, { point: '2 mm', point_value: 2, point_unit: 'mm', correction_value: 0.01, correction_unit: 'mm', uncertainty_value: 0.005, uncertainty_unit: 'mm' }];
  const item = { id: 4, method: 'setpoint', decision_rule: 'simple', unit: 'mm', lower_limit: '1.52', upper_limit: '1.86', limit_mode: 'absolute', reference_equipment_id: 138, reference_mode: 'interpolate', resolution: null, ref_resolution: '0.01' };
  const r = E.evaluateItem(item, { refReadings: '1,70' }, { ref: { equipment: { id: 138, code: '138/TB' }, calibration: {}, points: pts, usable: ok, notes: [] } });
  near(r.row.error_value, 1.707); assert.equal(r.verdict, 'pass');
});

test('theo dõi (8a) và định tính (độ kín)', () => {
  const mon = { id: 5, method: 'monitor', decision_rule: 'monitor', unit: '°C', nominal: '30', lower_limit: '-5', upper_limit: '5', limit_mode: 'relative' };
  assert.equal(E.evaluateItem(mon, { readings: '33' }).verdict, 'pass');
  assert.equal(E.evaluateItem(mon, { readings: '36' }).verdict, 'fail');
  const kin = { id: 6, method: 'monitor', decision_rule: 'monitor', limit_mode: 'relative', limit_text: 'Kín' };
  assert.equal(E.evaluateItem(kin, { qualitative: 'fail' }).verdict, 'fail');
  assert.equal(E.evaluateItem(kin, { qualitative: 'pass' }).verdict, 'pass');
});

test('mẫu chuẩn En và mẫu QC dùng danh mục chất chuẩn; hết hạn → không Đạt', () => {
  const en = { id: 7, method: 'en', decision_rule: 'en', u_lab: '0.8', limit_mode: 'relative' };
  const crm = { id: 1, code: 'MC-01', assigned_value: '60', uncertainty: '0.6' };
  const r = E.evaluateItem(en, { readings: '60,9' }, { material: crm, materialUsable: ok });
  near(r.row.error_value, 0.9); assert.equal(r.verdict, 'pass');
  assert.equal(E.evaluateItem(en, { readings: '61,1' }, { material: crm, materialUsable: ok }).verdict, 'fail');
  assert.notEqual(E.evaluateItem(en, { readings: '60,1' }, { material: crm, materialUsable: { ok: false, reason: 'đã hết hạn dùng' } }).verdict, 'pass');
  const qc = { id: 8, method: 'control_limits', decision_rule: 'control_limits', limit_mode: 'relative' };
  const lot = { id: 2, code: 'QC-01', qc_min: '50', qc_max: '56', qc_mean: '53', qc_sd: '1' };
  assert.equal(E.evaluateItem(qc, { readings: '55,5' }, { material: lot, materialUsable: ok, history: [55.2] }).verdict, 'pass');
  assert.ok(E.evaluateItem(qc, { readings: '55,5' }, { material: lot, materialUsable: ok, history: [52, 55.2] }).warnings.length > 0, 'cảnh báo 2/3 điểm > 2s');
  assert.equal(E.evaluateItem(qc, { readings: '57' }, { material: lot, materialUsable: ok }).verdict, 'fail');
});

test('TUR < 2: chặn kết luận; Trưởng phòng duyệt → tính lại từ ảnh chụp với w = U', () => {
  const item = cab({ lower_limit: '-0.2', upper_limit: '0.2', decision_rule: 'guarded' }); // T = 0,2; U ≈ 0,22 → TUR < 1
  const r = E.evaluateItem(item, { refReadings: '139,8' }, { ref: ref06 }); // E = 0
  assert.equal(r.verdict, 'inconclusive');
  assert.ok(r.errors.some((e) => /TUR < 2/.test(e)));
  const again = E.reevaluateApproved(JSON.parse(JSON.stringify(r.params)));
  assert.ok(again); assert.equal(again.row.guard_w, again.row.expanded_u);
  assert.notEqual(again.verdict, 'pass', 'w = U > T → vẫn không thể Đạt');
  const fail = E.evaluateItem(item, { refReadings: '141' }, { ref: ref06 });
  assert.equal(E.reevaluateApproved(JSON.parse(JSON.stringify(fail.params))).verdict, 'fail');
});

test('ảnh chụp tham số lưu chuẩn, GCN, số hiệu chính, giới hạn, quy tắc', () => {
  const r = E.evaluateItem(cab(), { refReadings: '139,9' }, { ref: ref06 });
  assert.equal(r.params.meta.ref.code, '06/TB'); assert.equal(r.params.meta.ref.certificate_no, 'NHDL26001887');
  assert.equal(r.params.snapshot.ref.correction, 0.2); assert.equal(r.params.snapshot.LL, -0.5); assert.equal(r.params.snapshot.rule_used, 'guarded');
  assert.match(r.params.ruleText, /dải bảo vệ/);
});

test('mô tả giới hạn', () => {
  assert.equal(E.limitText({ lower_limit: '-0.5', upper_limit: '0.5', unit: '°C', limit_mode: 'relative' }), '± 0,5 °C');
  assert.equal(E.limitText({ lower_limit: '1.52', upper_limit: '1.86', unit: 'mm', limit_mode: 'absolute' }), '1,52 – 1,86 mm');
  assert.equal(E.limitText({ lower_limit: null, upper_limit: null, limit_text: 'En ≤ 1' }), 'En ≤ 1');
});

test('D6.5: QF 16-05 lập từ chỉ tiêu – chỉ dòng giữa kỳ (1b, 2, 3, 4, 5, 6b, 7, 8b, 10), không có dòng hằng ngày', () => {
  const { planRowsFromItems } = require('../src/routes/plans');
  const seed = require('../src/d6-seed').seedRows();
  const codes = [...new Set(seed.map((r) => r.equipment_code))];
  const items = seed.map((r, i) => ({ ...r, id: i + 1, active: true, equipment_id: codes.indexOf(r.equipment_code) + 1, code: r.equipment_code, name_eq: 'TB', seq: i }));
  const rows = planRowsFromItems(items, 2027);
  const groups = new Set(rows.flatMap((r) => r.lines.map((l) => l.group)));
  assert.deepEqual([...groups].sort(), ['10', '1b', '2', '3', '4', '5', '6b', '7', '8b'].sort());
  assert.equal(rows.some((r) => r.code === '170/TB'), false, 'pH (mỗi lần sử dụng) không vào QF 16-05');
  const r89 = rows.find((r) => r.code === '89/TB');
  assert.equal(r89.lines.length, 4); assert.equal(r89.lines[0].limit, '± 0,5 °C'); assert.equal(r89.lines[0].when, 'T2, T5, T8, T11');
  assert.ok(rows.every((r) => r.lines.every((l) => l.limit)), 'mọi dòng có giới hạn (số hoặc chữ)');
});

test('D6.5 MST 150/TB ± 200 v/ph, d_TB = 100 v/ph (U ≈ 58 → chấp nhận ± 142): E = +150 → Không kết luận được', () => {
  const pts = [{ point: '12000', point_value: 12000, point_unit: 'v/ph', correction_value: 0, correction_unit: 'v/ph', uncertainty_value: 2, uncertainty_unit: 'v/ph' }, { point: '24000', point_value: 24000, point_unit: 'v/ph', correction_value: 0, correction_unit: 'v/ph', uncertainty_value: 2, uncertainty_unit: 'v/ph' }];
  const item = { id: 9, method: 'indication', decision_rule: 'guarded', unit: 'v/ph', nominal: '14000', lower_limit: '-200', upper_limit: '200', limit_mode: 'relative', reference_equipment_id: 74, reference_mode: 'interpolate', resolution: '100', ref_resolution: '1' };
  const r = E.evaluateItem(item, { readings: '14150', refReadings: '14000' }, { ref: { equipment: { id: 74, code: '74/TB' }, calibration: {}, points: pts, usable: ok, notes: [] } });
  assert.ok(Math.abs(r.row.expanded_u - 58) < 1, `U = ${r.row.expanded_u}`);
  near(r.row.accept_high, 200 - r.row.expanded_u);
  assert.equal(r.verdict, 'inconclusive');
});

test('D7.1: K còn mở tới khi phiếu khắc phục được duyệt VÀ có QC đạt sau đó; không giới hạn 30 lần', () => {
  const { openFromRows } = require('../src/routes/checks-items');
  const pass = { id: 9, result: 'pass', qc_grade: 'D', bad_items: [], ok_items: [1] };
  const K = (x) => ({ id: 1, result: 'fail', qc_grade: 'K', bad_items: [1], ok_items: [], ...x });
  assert.equal(openFromRows([K({ ca_approved_at: 'x' })]).length, 1);
  assert.equal(openFromRows([pass, K({})]).length, 1);
  assert.equal(openFromRows([...Array(200).fill(pass), K({})]).length, 1);
  assert.equal(openFromRows([pass, K({ ca_approved_at: 'x' })]).length, 0);
});

test('D7.2: mẫu chuẩn phải đủ số lần đo', () => {
  const CE = require('../src/check-eval');
  const item = { id: 1, name: 'E&G', unit: 'MU', method: 'en', decision_rule: 'en', u_lab: 0.9129, n_readings: 2 };
  const ctx = { material: { id: 1, code: 'E&G/6-26', unit: 'MU', assigned_value: 42.5, uncertainty: 1.4 }, materialUsable: { ok: true } };
  assert.equal(CE.evaluateItem(item, { readings: '43,2' }, ctx).inputErrors.length, 1);
  const ok = CE.evaluateItem(item, { readings: '43,2; 43,6' }, ctx);
  assert.deepEqual([ok.verdict, ok.inputErrors.length], ['pass', 0]);
  assert.ok(Math.abs(ok.result.En - 0.538) < 1e-3);
});
