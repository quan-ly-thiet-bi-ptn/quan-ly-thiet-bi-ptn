const test = require('node:test');
const assert = require('node:assert');
const P = require('../src/period-report');
const T = require('../src/labels');

test('G8: kỳ tháng / quý / năm', () => {
  assert.deepEqual([P.periodRange('month', 2028, 2).from, P.periodRange('month', 2028, 2).to], ['2028-02-01', '2028-02-29']);
  const q = P.periodRange('quarter', 2026, 4); assert.deepEqual([q.from, q.to, q.label], ['2026-10-01', '2026-12-31', 'QUÝ IV NĂM 2026']);
  assert.equal(P.periodRange('month', 2026, 99).n, 12);
  assert.equal(P.periodRange('year', 2026).to, '2026-12-31');
});

test('G8: thời gian dừng máy – cắt theo kỳ, gộp phiếu chồng nhau, phiếu mở tính đến hôm nay', () => {
  const done = { status: 'done', reported_date: '2026-06-12', performed_date: '2026-07-09' };
  assert.equal(P.downDays([done], '2026-01-01', '2026-12-31', '2026-12-23'), 27);
  assert.equal(P.downDays([done], '2026-06-01', '2026-06-30', '2026-12-23'), 19);
  assert.equal(P.downDays([done], '2026-07-01', '2026-07-31', '2026-12-23'), 8);
  assert.equal(P.downDays([done, { ...done, reported_date: '2026-06-20' }], '2026-01-01', '2026-12-31', '2026-12-23'), 27);
  assert.equal(P.downDays([{ status: 'open', reported_date: '2026-12-21' }], '2026-12-01', '2026-12-31', '2026-12-23'), 3);
  assert.equal(P.downDays([{ status: 'done', reported_date: '2026-12-21', performed_date: '2026-12-21' }], '2026-12-01', '2026-12-31', '2026-12-23'), 1);
  assert.equal(P.downDays([{ ...done, released_date: '2026-07-15' }], '2026-01-01', '2026-12-31', '2026-12-23'), 33);
});

test('G8: đến hạn, chi phí theo kỳ, không tính thiết bị ngưng sử dụng', () => {
  const equipment = [
    { id: 1, code: 'A', name: 'a', status: 'in_use', requires_calibration: true, next_calibration_date: '2026-12-01', requires_maintenance: true, next_maintenance_date: '2027-01-10' },
    { id: 2, code: 'B', name: 'b', status: 'retired', requires_calibration: true, next_calibration_date: '2020-01-01' },
    { id: 3, code: 'C', name: 'c', status: 'in_use', requires_intermediate_check: true, next_intermediate_check_date: null }];
  const maintenance = [{ id: 1, equipment_id: 1, kind: 'repair', status: 'done', reported_date: '2026-06-12', performed_date: '2026-07-09', cost: '2700000' }];
  const mk = (t, n) => P.buildReport({ period: P.periodRange(t, 2026, n), today: '2026-12-23', equipment, calibrations: [{ performed_date: '2026-07-01', result: 'fail', code: 'A', name: 'a' }], checks: [], maintenance });
  const y = mk('year');
  assert.deepEqual([y.total, y.due.overdue.map((x) => [x.code, x.days]), y.due.soon.length, y.due.noDate.length], [2, [['A', -22]], 1, 1]);
  assert.deepEqual([y.repairCost, y.downTotal, y.notPass.length], [2700000, 27, 1]);
  assert.deepEqual([mk('quarter', 2).repairCost, mk('quarter', 2).trouble.length, mk('quarter', 3).repairCost, mk('quarter', 4).trouble.length], [0, 1, 2700000, 0]);
  assert.equal(P.money(2700000), '2.700.000');
  assert.equal(P.reportSheets(y).length, 4);
});

const eq = { status: 'in_use', requires_calibration: true, next_calibration_date: '2027-04-18' };
const cert = { result: 'pass', approved_at: '2026-05-01' };
test('G9: trạng thái trên tem', () => {
  const s = (e, certs = [cert], o = {}) => T.labelStatus({ ...eq, ...e }, '2026-12-23', { current: { certs }, ...o });
  assert.deepEqual(s({}), { level: 'ok', title: 'ĐẠT', note: 'Hạn HC: 18/04/2027' });
  assert.equal(s({ next_calibration_date: '2026-12-01' }).title, 'KHÔNG SỬ DỤNG');
  assert.equal(s({ status: 'maintenance' }).level, 'stop');
  assert.equal(s({ status: 'broken' }).level, 'stop');
  assert.equal(s({}, [{ ...cert, result: 'fail' }]).level, 'stop');
  assert.equal(s({}, [{ ...cert, result: 'conditional' }]).level, 'warn');
  assert.match(s({}, [{ ...cert, approved_at: null }]).note, /chưa phê duyệt/);
  assert.equal(s({}, []).level, 'warn');
  assert.match(s({}, [cert], { points: [{ evaluation: 'fail' }] }).note, /số hiệu chính/);
  const cc = { ...cert, id: 7, result: 'conditional' }, pl = (applied) => ({ calibration_id: 7, evaluation: 'fail', plate: { need: true, applied } });
  assert.deepEqual(s({}, [cc], { points: [pl(true)] }), { level: 'ok', title: 'ĐẠT', note: 'Đã sử dụng số hiệu chính nhiệt độ mâm', shc: true });
  assert.equal(s({}, [cc], { points: [pl(false)] }).level, 'warn'); assert.equal(s({}, [cc, { ...cc, id: 8 }], { points: [pl(true)] }).level, 'warn');
  assert.equal(s({ status: 'broken' }, [cc], { points: [pl(true)] }).level, 'stop');
  assert.equal(s({}, [cert], { checkIssues: [{ result: 'fail' }] }).level, 'stop');
  assert.equal(s({}, [cert], { checkIssues: [{ result: 'inconclusive' }] }).level, 'warn');
  assert.equal(s({ requires_intermediate_check: true, next_intermediate_check_date: null }).level, 'ok');
  assert.equal(s({ requires_intermediate_check: true, next_intermediate_check_date: '2026-12-01' }).level, 'stop');
  assert.equal(s({ requires_calibration: false }, []).title, 'ĐƯỢC SỬ DỤNG');
});

test('Tem dùng lâu dài: chỉ thông tin ít thay đổi, thiếu ghi "-"', () => {
  const e = { name_en: 'Dry oven', in_service_date: '2022-07', purpose: 'Sấy mẫu', requires_calibration: true, calibration_interval_months: 12, requires_maintenance: false, maintenance_interval_months: 12, controller_title: 'Phụ trách thiết bị (PT.TB)', next_calibration_date: '2027-04-18' };
  const a = T.fixedInfo(e);
  assert.deepEqual(a.lines.map((x) => x[1]), ['07/2022', 'Sấy mẫu', '1 năm', '-', 'PT.TB']);
  assert.deepEqual(a.missing, []);
  assert.ok(!/2027/.test(JSON.stringify(a)));
  assert.deepEqual(T.fixedInfo({ requires_calibration: false }).lines.map((x) => x[1]), ['-', '-', '-', '-', '-']);
  assert.deepEqual([T.readKind(), T.readKind('status'), T.readKind('x')], ['fixed', 'status', 'fixed']);
  assert.deepEqual([T.readLayout({}).size, T.readLayout({}).perPage], ['93x54', 10]);
});

test('G9: bố trí tem vừa tờ A4, giá trị sai không làm hỏng CSS', () => {
  for (const size of ['93x54', '90x45', '63x38', '48x25']) {
    const l = T.readLayout({ size });
    assert.ok(l.mx * 2 + l.cols * l.w + (l.cols - 1) * l.gap <= 210.2 && l.my * 2 + l.rows * l.h + (l.rows - 1) * l.gap <= 297.2, size);
  }
  assert.deepEqual([T.readLayout({ size: '90x45' }).cols, T.readLayout({ size: '63x38' }).cols, T.readLayout({ size: '48x25' }).cols], [2, 3, 4]);
  const x = T.readLayout({ size: 'custom', w: '1}body{', h: '9999', skip: '-4', mx: '7,5' });
  assert.deepEqual([x.w, x.h, x.skip, x.mx], [93, 130, 0, 7.5]);
  assert.ok(!/body/.test(T.layoutCss(x)));
  assert.equal(T.readLayout({ size: '90x45', skip: 500 }).skip, T.readLayout({ size: '90x45' }).perPage - 1);
});
