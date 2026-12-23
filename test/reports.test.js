const test = require('node:test');
const assert = require('node:assert');
const { unzipSync, strFromU8 } = require('fflate');
const R = require('../src/reports');
const { buildXlsx } = require('../src/xlsx');

const eq = (o) => ({ id: 1, code: '08/TB', name: 'Tủ sấy', status: 'in_use', requires_calibration: true, calibration_interval_months: 12, next_calibration_date: '2027-04-18', ...o });

test('G1: chu kỳ, cột đúng thứ tự QF 16-01, bỏ thiết bị nhận sau năm lập', () => {
  assert.equal(R.cycleText(12), '1 năm'); assert.equal(R.cycleText(60), '5 năm'); assert.equal(R.cycleText(6), '6 tháng'); assert.equal(R.cycleText(null), '');
  const t = R.equipmentListTable([eq({ purchase_date: '1998', in_service_date: '1998-05', country_of_origin: 'Đức', requires_maintenance: true, maintenance_interval_months: 6 }), eq({ id: 2, code: 'X', purchase_date: '2027' })], { year: 2026, freqs: new Map([[1, ['3m', 'daily', '3m']]]) });
  assert.equal(t.rows.length, 1);
  assert.deepEqual(t.rows[0].slice(3), ['08/TB', 'Đức', '1998', '05/1998', 'Hằng ngày; 3 tháng', '6 tháng', '1 năm', '']);
  assert.equal(t.columns.length, 11);
});

test('G1: không yêu cầu → "-"; trạng thái ghi ở Ghi chú', () => {
  const r = R.equipmentListTable([eq({ requires_calibration: false, status: 'standby' })], { year: 2026 }).rows[0];
  assert.deepEqual(r.slice(7, 10), ['-', '-', '-']); assert.ok(r[10]);
});

test('G4: tháng thực hiện theo hạn + chu kỳ', () => {
  assert.deepEqual(R.calMonths('2027-04-18', 12, 2026), [4]);
  assert.deepEqual(R.calMonths('2027-04-18', 6, 2026), [4, 10]);
  assert.deepEqual(R.calMonths('2031-04-18', 60, 2026), [4]);
  assert.deepEqual(R.calMonths('2031-04-18', 60, 2027), []);
  assert.deepEqual(R.calMonths(null, 12, 2026), []);
});

test('G4: đã HC, quá hạn, chưa có hạn, chưa đến kỳ', () => {
  const list = [eq({}), eq({ id: 2, code: 'QH', next_calibration_date: '2025-06-01' }), eq({ id: 3, code: 'KH', next_calibration_date: null }), eq({ id: 4, code: '5N', next_calibration_date: '2029-01-10', calibration_interval_months: 60 })];
  const t = R.calibrationPlanTable(list, { year: 2026, today: '2026-12-23', done: new Map([[1, ['2026-04-18']]]) });
  assert.deepEqual(t.rows.map((r) => r[2]), ['08/TB', 'QH', 'KH']);
  assert.equal(t.rows[0][8], 'Tháng 4/2026\nĐã HC 18/04/2026');
  assert.match(t.rows[1][8], /Quá hạn từ 01\/06\/2025/);
  assert.equal(t.rows[2][8], 'Chưa có hạn HC');
  assert.deepEqual(t.notDue, [{ code: '5N', next: '2029-01-10' }]);
  assert.equal(t.rows[0][7], 1);
});

test('G4: độ chính xác yêu cầu – hồ sơ trước, rồi bảng số hiệu chính', () => {
  assert.equal(R.requiredAccuracy({ acceptance_criteria: '± 3 °C' }, [{ accuracy_value: '5', accuracy_unit: '°C' }]), '± 3 °C');
  assert.equal(R.requiredAccuracy({}, [{ accuracy_value: '0.5', accuracy_unit: '°C' }, { accuracy_value: 0.5, accuracy_unit: '°C' }]), '± 0,5 °C');
  assert.equal(R.requiredAccuracy({}, [1, 2, 3, 4].map((v) => ({ accuracy_value: v, accuracy_unit: 'mg' }))), '± 1 … ± 4 mg');
  assert.equal(R.requiredAccuracy({}, []), '');
});

test('Excel biểu mẫu: tiêu đề, gộp ô, in ngang, hàng tiêu đề lặp đúng', () => {
  const t = R.calibrationPlanTable([eq({})], { year: 2026, today: '2026-12-23' });
  const z = unzipSync(new Uint8Array(buildXlsx([{ name: t.formCode, columns: t.columns, rows: t.rows, form: { left: ['CTY', 'P. QLCL'], right: ['CHXH', 'ĐL', 'ĐN'], title: t.title, code: t.formCode, signs: [{ title: 'NGƯỜI LẬP', name: 'A' }, { title: 'PHÊ DUYỆT', name: '' }] } }])));
  const s = strFromU8(z['xl/worksheets/sheet1.xml']); const wb = strFromU8(z['xl/workbook.xml']);
  assert.match(s, /orientation="landscape"/); assert.match(s, /mergeCell ref="A1:[DE]1"/);
  const head = /Print_Titles[^>]*>'QF 16-04'!\$(\d+):/.exec(wb)[1];
  assert.match(s, new RegExp(`<row r="${head}">.*?STT`));
});
