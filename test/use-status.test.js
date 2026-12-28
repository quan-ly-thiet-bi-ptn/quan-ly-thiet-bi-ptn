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
  assert.deepEqual(s.warn[0].items, ['Hiệu chuẩn còn hạn đến 18/04/2027', 'Cần ghi lần kiểm tra giữa kỳ gần nhất hoặc nhập hạn kiểm tra']);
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

test('D4.3: kết quả kiểm tra Không kết luận được → vàng; Không đạt / Trưởng phòng cho ngừng → đỏ', () => {
  const b = { status: 'in_use', requires_calibration: false, requires_intermediate_check: false };
  const y = useStatus(b, '2026-12-22', { checkIssues: [{ result: 'inconclusive', decision: null, followup: 'manager_decision' }] });
  assert.equal(y.level, 'warn');
  assert.match(y.warn[0].title, /Sử dụng có điều kiện/);
  assert.deepEqual(y.warn[0].items, ['Chờ Trưởng phòng quyết định']);
  assert.equal(useStatus(b, '2026-12-22', { checkIssues: [{ result: 'inconclusive', decision: 'recheck' }] }).warn[0].items[0], 'Chờ kiểm tra lại');
  assert.equal(useStatus(b, '2026-12-22', { checkIssues: [{ result: 'fail' }] }).level, 'stop');
  assert.equal(useStatus(b, '2026-12-22', { checkIssues: [{ result: 'inconclusive', decision: 'stop' }] }).level, 'stop');
  assert.equal(useStatus(b, '2026-12-22', { checkIssues: [] }).level, 'ok');
});

test('Đã hiệu chuẩn, chỉ thiếu hạn kiểm tra giữa kỳ → tiêu đề không nhắc "chưa có hiệu chuẩn"', () => {
  const s = useStatus({ ...base, requires_intermediate_check: true, next_intermediate_check_date: null }, today);
  assert.equal(s.level, 'warn');
  assert.equal(s.warn[0].title, 'Chưa có hạn kiểm tra giữa kỳ');
  assert.equal(s.warn[0].items[0], 'Hiệu chuẩn còn hạn đến 18/04/2027');
  const both = useStatus({ ...base, next_calibration_date: null, requires_intermediate_check: true, next_intermediate_check_date: null }, today);
  assert.equal(both.warn[0].title, 'Chưa có thông tin hiệu chuẩn / kiểm tra');
  assert.equal(both.warn[0].items.length, 2);
});

test('D7.1: mẫu QC = K → đỏ, ghi rõ bước còn thiếu; C chưa xử lý → vàng', () => {
  const e = { status: 'in_use' };
  const k = (x) => useStatus(e, '2026-12-25', { checkIssues: [{ result: 'fail', qc_grade: 'K', date: '2026-12-24', ...x }] });
  assert.equal(k({}).level, 'stop');
  assert.match(k({}).stop[0], /24\/12\/2026 – chờ ghi hướng xử lý/);
  assert.match(k({ handling: true }).stop[0], /chờ gửi phiếu/);
  assert.match(k({ handling: true, ca_submitted_at: 'x' }).stop[0], /chờ Trưởng phòng duyệt/);
  assert.match(k({ handling: true, ca_submitted_at: 'x', ca_approved_at: 'y' }).stop[0], /chờ kết quả QC đạt/);
  const c = useStatus(e, '2026-12-25', { checkIssues: [{ result: 'inconclusive', qc_grade: 'C' }] });
  assert.equal(c.level, 'warn');
  assert.match(c.warn[0].title, /Mẫu QC cảnh báo/);
  assert.match(useStatus(e, '2026-12-25', { checkIssues: [{ result: 'fail', en_action: 'torque_cal' }] }).stop[0], /En > 1 – hiệu chuẩn mômen/);
});

test('D7.7: nhiệt độ mâm – 2 tiêu chí, cảnh báo vàng, không đổi kết luận đã lưu', () => {
  const M = require('../src/mooney'), { useStatus } = require('../src/use-status');
  const g = (correction, U, R) => M.evaluatePlateCal({ correction, U, T: 0.5, at: 100, R: { ...M.RULES, ...R } });
  assert.deepEqual([g(0.2, 0.3).verdict, g(0.2, 0.3).need], ['pass', false]);
  assert.deepEqual([g(0.4, 0.3).verdict, g(0.4, 0.3).setpoint], ['inconclusive', 99.6]);
  assert.equal(g(-0.9, 0.3).verdict, 'fail'); assert.equal(g(0.3, 0.1).verdict, 'pass'); assert.equal(g(0.3, 0.1).need, true);
  assert.match(g(0.4, 0.6).text2, /chưa đủ/); assert.equal(g(null, 0.3), null);
  const e = { status: 'in_use' }, u = (p) => useStatus(e, '2026-12-28', { calPoints: [p] });
  const a = u({ quantity: 'Upper', evaluation: 'fail', plate: g(0.4, 0.3) });
  assert.equal(a.level, 'warn'); assert.match(a.warn[0].items[0], /^Điểm không đạt: Upper\. .*99,6 °C/);
  const b = u({ quantity: 'Upper', evaluation: 'fail', plate: { ...g(0.4, 0.3), applied: true } });
  assert.deepEqual([b.level, b.warn.length], ['ok', 0]); assert.match(b.notes[0].items[0], /^Upper: số hiệu chính \+0,4 °C, máy hiển thị 99,6 °C/);
  assert.equal(u({ quantity: 'Upper', evaluation: 'pass', plate: g(0.3, 0.1) }).level, 'warn'); assert.equal(u({ quantity: 'Upper', evaluation: 'pass', plate: g(0, 0.3) }).level, 'ok');
});
