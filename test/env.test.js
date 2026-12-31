'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../src/env');
const M = require('../src/env-month');
const { renderEnv } = require('../src/env-svg');

const L = { temp_min: 25, temp_max: 29, rh_min: 55, rh_max: 75 };
const DEV = { id: 1, from_date: '2026-12-01', to_date: null, temp_correction: 0, temp_u: 1, rh_correction: 0, rh_u: 2 };
const CAL = { workdays: [1, 2, 3, 4, 5], holidays: [{ from: '2026-12-24', to: '2026-12-24' }] };
const AREA = { ...L, rh_controlled: true, min_readings_per_day: 2 };
const R = (date, time, temp, rh, x = {}) => ({ date, time, temp_read: temp, rh_read: rh, area_device_id: 1, limits: L, by: 'A', ...E.evaluate({ temp, rh }, L, DEV), ...x });

test('Biên dưới: 24 là Cần chú ý, 23,9 là Không đạt; 25,9 là Cần chú ý', () => {
  const g = (t) => E.judge(t, 25, 29, 1);
  assert.deepEqual([24, 23.9, 25.9, 26].map(g), ['warn', 'fail', 'warn', 'pass']);
});

test('Số hiệu chính lẻ không làm lệch ở biên (27,9 + 0,1 = 28)', () => {
  assert.equal(E.evaluate({ temp: 27.9, rh: 65 }, L, { ...DEV, temp_correction: 0.1 }).temp_grade, 'pass');
});

test('U lớn hơn nửa khoảng: không bao giờ Đạt, báo rõ không có giới hạn chấp nhận', () => {
  assert.equal(E.judge(27, 25, 29, 3), 'warn');
  assert.match(E.acceptText(E.bounds(L, { ...DEV, temp_u: 3 }).temp, '°C'), /không có/);
});

test('Nhập số: nhận phẩy và chấm; chặn chữ, để trống, ngoài khoảng', () => {
  assert.equal(E.parseReading(' 27,5 ', 'temp').value, 27.5);
  for (const bad of ['', 'abc', '27,5,1', '27 28', '65', '-1', '1e1']) assert.ok(E.parseReading(bad, 'temp').error, bad);
  assert.match(E.parseReading('65', 'temp').error, /nhập sai/);
  assert.equal(E.parseReading('60', 'temp').value, 60);
});

test('Bước chia thang đo chỉ để nhắc', () => {
  assert.deepEqual([E.offStep(65, 2), E.offStep(66, '2'), E.offStep(0.3, 0.1), E.offStep(5, null)], [true, false, false, false]);
});

test('Dải đỏ giữ tới khi có lần Đạt sau đó; Cần chú ý không gỡ được', () => {
  const f = { id: 1, grade: 'fail', at: '2026-12-01T08:00' };
  assert.equal(E.openFail([f]), f);
  assert.equal(E.openFail([f, { id: 2, grade: 'warn', at: '2026-12-01T09:00' }]), f);
  assert.equal(E.openFail([f, { id: 3, grade: 'pass', at: '2026-12-01T10:00' }]), null);
  assert.equal(E.openFail([{ id: 4, grade: 'pass', at: '2026-12-01T07:00' }, f]), f);
});

test('Thiết bị theo ngày: trùng ngày đổi thì lấy dòng mới', () => {
  const rows = [{ id: 1, from_date: '2026-12-01', to_date: '2026-12-15' }, { id: 2, from_date: '2026-12-15', to_date: null }];
  assert.deepEqual(['2026-12-14', '2026-12-15', '2026-11-30'].map((d) => (E.deviceAt(rows, d) || {}).id), [1, 2, undefined]);
});

test('Bảng tháng: đủ ngày, thêm dòng khi đo quá số tối thiểu, ngày nghỉ, chưa tới ngày', () => {
  const m = M.buildMonth({ month: '2026-12', area: AREA, devices: [DEV], cal: CAL, today: '2026-12-29', hour: 9, off: new Map([['2026-12-28', 'Kiểm kê']]),
    readings: [R('2026-12-01', '08:00', 27, 65), R('2026-12-01', '10:00', 31, 65, { action_taken: 'Mở điều hoà', note: 'nóng' }), R('2026-12-01', '14:00', 27, 65)] });
  assert.equal(m.days.length, 31);
  assert.equal(m.days[0].rows.length, 3);
  assert.equal(m.days[0].rows[1].note, 'nóng; Xử lý: Mở điều hoà');
  assert.deepEqual(m.days[1].rows.map((x) => x.note), ['Thiếu số liệu', 'Thiếu số liệu']);
  assert.equal(m.days[23].rows[0].note, 'Không làm việc');
  assert.equal(m.days[27].rows[0].note, 'Không làm việc (Kiểm kê)');
  assert.equal(m.days[28].rows[0].note, '', 'hôm nay chưa tới 16:00');
  assert.equal(m.days[30].rows[0].note, '');
  assert.equal(m.stats.fail, 1);
  assert.equal(m.heads[0].period, '');
});

test('Trước ngày bắt đầu theo dõi trên phần mềm: để trống, không tính thiếu', () => {
  const m = M.buildMonth({ month: '2026-12', area: AREA, devices: [{ ...DEV, from_date: '2026-12-31' }], cal: CAL, today: '2027-01-04', hour: 9, readings: [] });
  assert.equal(m.days[1].rows[0].note, '');
  assert.equal(m.stats.missingDays, 1);
});

test('Đổi giới hạn giữa tháng: bản in ghi cả hai bộ giới hạn', () => {
  const m = M.buildMonth({ month: '2026-12', area: AREA, devices: [DEV], cal: CAL, today: '2026-12-29', hour: 9, readings: [R('2026-12-01', '08:00', 27, 65), R('2026-12-02', '08:00', 27, 65, { limits: { ...L, temp_max: 30 } })] });
  assert.equal(m.heads[0].lines.length, 2);
  assert.match(m.heads[0].lines[1].limits, /25 ÷ 30 °C/);
});

test('Xem xét tháng: chỉ khi không còn ngày làm việc', () => {
  assert.equal(M.monthClosed('2026-12', '2026-12-30', CAL), false);
  assert.equal(M.monthClosed('2026-12', '2026-12-31', CAL), true);
  assert.equal(M.monthClosed('2026-11', '2026-12-10', CAL), true);
  assert.equal(M.monthClosed('2026-12', '2026-12-30', CAL, new Map([['2026-12-31', '']])), true);
});

test('Chữ trên biểu mẫu và thống kê', () => {
  const t = E.lines(E.bounds(L, { ...DEV, rh_correction: -2 }));
  assert.equal(t.coef, 'Số hiệu chính: nhiệt độ 0 °C; độ ẩm −2 %RH. Độ không đảm bảo đo (k = 2): nhiệt độ U = 1 °C; độ ẩm U = 2 %RH.');
  assert.equal(t.limits, 'Giới hạn kiểm soát: 25 ÷ 29 °C; 55 ÷ 75 %RH. Giới hạn chấp nhận (đã trừ U): 26 ÷ 28 °C; 57 ÷ 73 %RH.');
  assert.match(M.statText({ ...E.stats([R('2026-12-01', '08:00', 26, 65), R('2026-12-01', '09:00', 27, 65), R('2026-12-01', '10:00', 28, 65)]), missingDays: 0 })[1], /nhỏ nhất 26,0; lớn nhất 28,0; trung bình 27,0 °C/);
});

test('Biểu đồ: có đường giới hạn và dấu theo đánh giá, không có số NaN', () => {
  const b = E.bounds(L, DEV);
  const svg = renderEnv([{ at: '2026-12-01T08:00', value: 27, grade: 'pass' }, { at: '2026-12-31T23:59', value: 31, grade: 'fail' }], b.temp, { kind: 'temp', month: '2026-12' });
  assert.ok(!/NaN|style=/.test(svg));
  assert.equal((svg.match(/class="xc-warn"/g) || []).length, 2);
  assert.equal(renderEnv([], b.temp, { kind: 'temp', month: '2026-12' }), '');
});
