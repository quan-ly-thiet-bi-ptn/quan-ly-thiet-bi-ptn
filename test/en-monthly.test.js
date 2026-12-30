'use strict';
// Đợt 5b – mẫu chuẩn (En) đo hằng tháng.
const test = require('node:test');
const assert = require('node:assert');
const h = require('../src/helpers');
const CE = require('../src/check-eval');
const X = require('../src/xchart');
const { buildMonth } = require('../src/month-1610');
const { buildMonth1624 } = require('../src/month-1624');

const en = (day, material, En, x = {}) => ({ date: `2027-01-${day}`, material, certificate: 'CN 27', expiry: '2027-02-04', assigned: 42.5, U_ref: 1.4, U_lab: 0.9129, readings: [43.2, 43.6], measured: 43.4, En, verdict: En <= 1 ? 'pass' : 'fail', by: 'Trần Vũ Anh', ...x });
const pair = (day, a) => [en(day, 'E&G/6-26', a), en(day, 'F&H/6-26', 0.49)];

test('Hạn đo kế tiếp là ngày 7 tháng sau, kể cả qua năm', () => {
  const due = (last) => CE.itemDue({ method: 'en', frequency: 'monthly' }, last, h);
  assert.equal(due('2027-01-02'), '2027-02-07');
  assert.equal(due('2027-01-31'), '2027-02-07');
  assert.equal(due('2026-12-30'), '2027-01-07');
  assert.equal(due(null), null);
  assert.equal(CE.itemDue({ method: 'indication', frequency: 'monthly' }, '2027-01-02', h), '2027-02-02');
});

test('Ca 2–4: nhắc theo tháng, quá hạn sau ngày 7', () => {
  assert.equal(CE.enMonth('2027-01-05', '2027-01-20').done, true);
  assert.deepEqual(CE.enMonth('2027-01-05', '2027-02-03'), { done: false, late: false, due: '2027-02-07' });
  assert.equal(CE.enMonth('2027-01-05', '2027-02-07').late, false);
  assert.equal(CE.enMonth('2027-01-05', '2027-02-08').late, true);
  assert.equal(CE.enMonth(null, '2027-02-10').late, true);
});

test('Câu nhắc: ngày quá hạn', () => {
  const t = (day) => CE.enText(CE.enMonth(null, day), h);
  assert.equal(t('2027-02-03'), 'Tháng này chưa đo mẫu chuẩn (En)');
  assert.equal(t('2027-02-08'), 'Tháng này chưa đo mẫu chuẩn (En) – quá hạn 07/02/2027');
});

test('Mẫu chuẩn tự chọn: bắt buộc chọn, đúng đơn vị, đủ 2 lần đo', () => {
  const item = { id: 1, name: 'Mẫu chuẩn (En ≤ 1)', unit: 'MU', method: 'en', decision_rule: 'en', u_lab: 0.9129, n_readings: 2 }, m = { id: 2, code: 'F&H/6-26', unit: 'MU', assigned_value: 59.6, uncertainty: 1.6 };
  const ev = (readings, material) => CE.evaluateItem(item, { readings }, { material });
  assert.match(ev('59,8; 59,4').inputErrors.join(), /chưa chọn mẫu chuẩn/);
  assert.match(ev('59,8; 59,4', { ...m, unit: 'P0' }).inputErrors.join(), /không dùng cho chỉ tiêu này/);
  assert.match(ev('59,8; 59,4', { ...m, unit: null }).inputErrors.join(), /chưa khai đơn vị/);
  assert.deepEqual(CE.evaluateItem({ ...item, reference_material_id: 2 }, { readings: '59,8; 59,4' }, { material: { ...m, unit: null } }).inputErrors, []);
  assert.match(ev('59,8', m).inputErrors.join(), /cần đủ 2 lần đo/);
  assert.deepEqual([ev('59,8; 59,4', m).inputErrors.length, ev('59,8; 59,4', m).verdict], [0, 'pass']);
  assert.equal(CE.enName(item, m), 'Mẫu chuẩn F&H/6-26 (En ≤ 1)');
  assert.equal(CE.enName({ ...item, reference_material_id: 2 }, m), 'Mẫu chuẩn (En ≤ 1)');
});

test('En > 1: phải đo lại Đạt bằng chính mẫu đó, mẫu không còn dùng được thì mẫu khác', () => {
  const r = (mat, verdict) => ({ item: 1, mat, verdict });
  assert.equal(CE.openEn([r(3, 'pass'), r(2, 'fail')]).mat, 2);
  assert.equal(CE.openEn([r(2, 'pass'), r(2, 'fail')]), null);
  assert.equal(CE.openEn([r(3, 'pass'), r(null, 'fail')]), null);
  assert.equal(CE.openEn([r(2, 'fail'), r(2, 'pass')]).verdict, 'fail');
});

test('Ca 9–11: điều kiện mẫu chuẩn khi duyệt giới hạn lô QC', () => {
  const g = (o) => X.enGate({ today: '2027-02-10', open: false, reason: '', ...o });
  assert.equal(X.RULES.en_days, 35);
  assert.equal(g({ lastPass: h.addDays('2027-02-10', -30) }), null);
  assert.equal(g({ lastPass: h.addDays('2027-02-10', -35) }), null);
  assert.match(g({ lastPass: h.addDays('2027-02-10', -40) }).text, /trong 35 ngày.*ghi lý do/);
  assert.equal(g({ lastPass: h.addDays('2027-02-10', -40), reason: 'Có lý do' }), null);
  const bad = g({ lastPass: h.addDays('2027-02-10', -30), open: true, reason: 'Có lý do' });
  assert.equal(bad.block, true); assert.match(bad.text, /En > 1 chưa khắc phục/);
});

test('Ca 6, 7: QF 16-10 bỏ En khỏi bảng tuần, mục 5 đủ dòng', () => {
  const tasks = [{ id: 2, name: 'Vệ sinh khoang khuôn', frequency: 'tuan', active: true }];
  const one = buildMonth({ month: '2027-01', en: pair('04', 0.54), tasks });
  assert.equal('enMax' in one, false);
  assert.deepEqual([one.enRows.length, one.enBlank, one.weeklyWho[0]], [2, 0, '']);
  const two = buildMonth({ month: '2027-01', en: [...pair('04', 1.2), ...pair('05', 0.6)] });
  assert.deepEqual([two.enRows.length, two.enBlank], [4, 0]);
  assert.deepEqual([buildMonth({ month: '2027-01' }).enRows.length, buildMonth({ month: '2027-01' }).enBlank], [0, 2]);
});

test('Ca 8: QF 16-24 luôn có 3 cột mẫu thử và ít nhất 2 dòng', () => {
  const none = buildMonth1624({ month: '2027-01' });
  assert.deepEqual([none.nRead, none.enBlank], [3, 2]);
  assert.equal(buildMonth1624({ month: '2027-01', en: [en('04', 'B&D/6-26', 0.3, { readings: [34, 35, 34.5] })] }).enBlank, 1);
});

test('Tiêu đề mục 5 trên 2 bản in', () => {
  const read = (f) => require('fs').readFileSync(require('path').join(__dirname, '../views/qc', f), 'utf8');
  assert.match(read('print-1610.ejs'), /5\. Kiểm tra mẫu chuẩn – hằng tháng \(HD 16-08 mục 8\.2; HD 16-02 mục 8\.4\)/);
  assert.match(read('print-1624.ejs'), /5\. Kiểm tra mẫu chuẩn – hằng tháng \(HD 16-12 mục 8\.2; HD 16-02 mục 8\.4\)/);
  assert.doesNotMatch(read('print-1610.ejs'), /En lớn nhất/);
});
