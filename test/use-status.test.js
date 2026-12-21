const test = require('node:test');
const assert = require('node:assert/strict');
const { useStatus } = require('../src/use-status');

const today = '2026-12-21';
const base = { status: 'in_use', requires_calibration: true, next_calibration_date: '2027-04-18', requires_intermediate_check: false };

test('Thiết bị đủ điều kiện → xanh', () => {
  const s = useStatus(base, today);
  assert.equal(s.level, 'ok');
  assert.deepEqual(s.stop, []);
  assert.deepEqual(s.warn, []);
});

test('0.2 #2 (a): yêu cầu hiệu chuẩn nhưng chưa có hạn → vàng "Chưa có thông tin…"', () => {
  const s = useStatus({ ...base, next_calibration_date: null }, today);
  assert.equal(s.level, 'warn');
  assert.equal(s.warn[0].title, 'Chưa có thông tin hiệu chuẩn / kiểm tra');
  assert.deepEqual(s.warn[0].items, ['Chưa có hạn hiệu chuẩn']);
});

test('0.2 #2 (a): yêu cầu kiểm tra giữa kỳ nhưng chưa có hạn → vàng', () => {
  const s = useStatus({ ...base, requires_intermediate_check: true, next_intermediate_check_date: null }, today);
  assert.equal(s.level, 'warn');
  assert.deepEqual(s.warn[0].items, ['Chưa có hạn kiểm tra giữa kỳ']);
});

test('Không yêu cầu hiệu chuẩn, không có hạn → không cảnh báo', () => {
  assert.equal(useStatus({ ...base, requires_calibration: false, next_calibration_date: null }, today).level, 'ok');
});

test('0.2 #2 (b): lần HC mới nhất có điểm Không đạt (VD 141/TB tại 150 °C) → vàng "Sử dụng có điều kiện" + liệt kê điểm', () => {
  const pts = [
    { seq: 1, quantity: 'Nhiệt độ', point: '105 °C', evaluation: 'pass' },
    { seq: 2, quantity: 'Nhiệt độ', point: '150 °C', evaluation: 'fail' },
  ];
  const s = useStatus(base, today, { calPoints: pts });
  assert.equal(s.level, 'warn');
  assert.equal(s.warn[0].title, 'Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính');
  assert.deepEqual(s.warn[0].items, ['Điểm không đạt: Nhiệt độ – 150 °C']);
});

test('Hỏng / quá hạn → đỏ KHÔNG SỬ DỤNG (ưu tiên hơn vàng)', () => {
  const s = useStatus({ ...base, status: 'broken', next_calibration_date: '2026-01-01' }, today, { calPoints: [{ point: '150', evaluation: 'fail' }] });
  assert.equal(s.level, 'stop');
  assert.deepEqual(s.stop, ['Thiết bị hỏng / chờ sửa', 'Quá hạn hiệu chuẩn']);
  assert.equal(s.warn.length, 1, 'vẫn liệt kê cảnh báo vàng kèm theo');
});

test('Quá hạn kiểm tra giữa kỳ → đỏ', () => {
  const s = useStatus({ ...base, requires_intermediate_check: true, next_intermediate_check_date: '2026-12-20' }, today);
  assert.deepEqual(s.stop, ['Quá hạn kiểm tra giữa kỳ']);
});
