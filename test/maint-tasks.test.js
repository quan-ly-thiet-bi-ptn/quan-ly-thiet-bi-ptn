const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/maint-tasks');
const { useStatus } = require('../src/use-status');
const S = (task, o) => T.taskState(task, { hour: 9, ...o });
const daily = { frequency: 'ngay', start_date: '2026-12-01' };

test('Ca 10: việc hằng ngày chưa làm → đến 17:00 thành quá hạn; làm rồi thì hết', () => {
  const dates = new Set(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-21', '2026-12-22']); // 20/12 là Chủ nhật
  const o = { today: '2026-12-23', dates };
  assert.equal(S(daily, { ...o, hour: 16 }).state, 'todo');
  assert.deepEqual(S(daily, { ...o, hour: 17 }), { state: 'overdue', due: '2026-12-23', missing: ['2026-12-23'], last: '2026-12-22' });
  assert.equal(S(daily, { ...o, hour: 17, dates: new Set([...dates, '2026-12-23']) }).state, 'ok');
});
test('Ngày nghỉ, lễ, máy không chạy, trước ngày bắt đầu: không tính thiếu', () => {
  const cal = { ...T.CALENDAR, holidays: [{ from: '2027-02-05', to: '2027-02-10' }] };
  assert.equal(S(daily, { today: '2027-02-11', hour: 9, cal, dates: new Set(['2027-02-04']) }).state, 'todo');
  assert.deepEqual(S(daily, { today: '2026-12-23', dates: new Set(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']), idle: new Set(['2026-12-21']) }).missing, ['2026-12-22']);
  assert.equal(S({ ...daily, start_date: '2026-12-23' }, { today: '2026-12-23' }).state, 'todo');
  assert.equal(S(daily, { today: '2026-12-20', hour: 18, dates: new Set(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19']) }).state, 'ok');
});
test('Hằng tuần: 7 ngày từ lần gần nhất, rơi ngày nghỉ thì dời sang ngày làm việc', () => {
  const w = { frequency: 'tuan', start_date: '2026-12-01' };
  assert.equal(S(w, { today: '2026-12-20', dates: new Set(['2026-12-13']) }).due, '2026-12-21');
  assert.equal(S(w, { today: '2026-12-22', dates: new Set(['2026-12-13']) }).state, 'overdue');
  assert.equal(S(w, { today: '2026-12-22', dates: new Set(['2026-12-16']) }).state, 'ok');
});
test('6 tháng / năm: tính từ lần gần nhất; chưa biết lần gần nhất thì không báo quá hạn', () => {
  assert.equal(S({ frequency: '6_thang', start_date: '2026-12-01' }, { today: '2026-12-22' }).state, 'unknown');
  assert.equal(S({ frequency: '6_thang', last_done_date: '2026-06-22' }, { today: '2026-12-22' }).state, 'todo');
  assert.equal(S({ frequency: 'nam', last_done_date: '2025-12-01' }, { today: '2026-12-22' }).state, 'overdue');
  assert.equal(S({ frequency: 'nam', last_done_date: '2025-12-01' }, { today: '2026-12-22', dates: new Set(['2026-12-02']) }).state, 'ok');
  assert.equal(S({ frequency: 'su_kien' }, { today: '2026-12-22' }).state, 'none');
});
test('Ca 10: hiệu chuẩn mômen lại – trong ngày vàng, hôm sau đỏ', () => {
  const rq = [{ due_date: '2026-12-26', reason: 'Tháo khuôn vệ sinh' }];
  const e = { status: 'in_use' };
  const at = (today) => useStatus(e, today, { checkIssues: [{ kind: 'torque', ...T.torqueState(rq, today) }] });
  assert.equal(at('2026-12-26').level, 'warn'); assert.match(at('2026-12-26').warn[0].title, /trước khi đo mẫu khách/);
  assert.equal(at('2026-12-27').level, 'stop'); assert.match(at('2026-12-27').stop[0], /26\/12\/2026 – Tháo khuôn vệ sinh/);
  assert.equal(T.torqueState([], '2026-12-26'), null);
});
test('Ngày nghỉ lễ nhập dd/mm/yyyy, 1 ngày hoặc 1 khoảng', () => {
  const r = T.parseHolidays('05/02/2027 - 11/02/2027\n01/01/2027\n31/02/2027\n10/03/2027-01/03/2027');
  assert.deepEqual(r.list, [{ from: '2027-01-01', to: '2027-01-01' }, { from: '2027-02-05', to: '2027-02-11' }]);
  assert.equal(r.bad.length, 2);
});
test('Ca 11: nội dung QF 16-10 đủ thống kê, lưới, bảo trì, En, công việc, bất thường', () => {
  const { buildMonth, weekOf, initialsMap } = require('../src/month-1610');
  const R = (d, value, g, x = {}) => ({ id: d, date: `2027-01-${String(d).padStart(2, '0')}`, value, qc_grade: g, lot_code: 'L1', performed_by_name: 'Nguyễn Văn An', qc: { reasons: [] }, ...x });
  const en = (material, assigned, U_ref, a, b, En) => ({ date: '2027-01-04', material, certificate: 'CN 27', expiry: '2027-02-04', assigned, U_ref, U_lab: 0.9129, readings: [a, b], measured: (a + b) / 2, En, verdict: 'pass', by: 'Trần Vũ Anh' });
  const L = (id, task_id, d, frequency, o = {}) => ({ id, task_id, log_date: `2027-01-${d}`, frequency, status: 'ok', value: null, task_name: 'Việc', by: 'Nguyễn Văn An', ...o });
  const m = buildMonth({ month: '2027-01',
    results: [R(2, 78.5, 'D'), R(3, 79.1, 'C', { qc: { reasons: ['ngoài 2σ'] }, qc_extra: { values: [78.6, 78.8] } }), R(4, 79.4, 'K', { handling: 'Vệ sinh', ca_ref: 'KP1' })],
    en: [en('E&G/6-26', 42.5, 1.4, 43.2, 43.6, 0.538), en('F&H/6-26', 59.6, 1.6, 60.4, 60.6, 0.489)],
    tasks: [{ id: 1, name: 'Áp suất khí', unit: 'bar', frequency: 'ngay', input_kind: 'so', active: true }, { id: 2, name: 'Vệ sinh khoang khuôn', frequency: 'tuan', active: true }, { id: 3, name: 'Tháo khuôn', frequency: 'su_kien', active: true }],
    logs: [L(1, 1, '02', 'ngay', { value: 5 }), L(2, 1, '04', 'ngay', { value: 4.8, status: 'abnormal', note: 'tụt áp' }), L(3, 2, '11', 'tuan'), L(4, 3, '15', 'su_kien', { task_name: 'Tháo khuôn vệ sinh' })],
    idle: ['2027-01-05'], torque: [{ source: 'task', source_id: 4, closed_at: 'x', cal_date: '2027-01-15', close_ref: 'BB-01' }] });
  assert.deepEqual([m.stats[0].n, m.stats[0].mean, m.stats[0].s, m.stats[0].C, m.stats[0].K], [3, '79,00', '0,46', 1, 1]);
  assert.match(m.stats[0].handling[0], /Ngày 3: C .*đo thêm 78,6; 78,8 → tiếp tục/);
  assert.equal(m.grid[2].cells[0].extra, '78,6 78,8'); assert.equal(m.grid[1].who, 'VA');
  assert.equal(m.daily[0].cells[1].text, '5,0'); assert.equal(m.daily[0].cells[3].text, '4,8 ✗'); assert.equal(m.daily[0].cells[4].text, '–');
  assert.equal(m.weekly[0].cells[1].text, '✓ 11/01'); assert.equal(m.enMax[0].text, '0,54 – Đ');
  assert.deepEqual([m.enRows[0].mean, m.enRows[0].dev, m.enRows[0].En], ['43,4', '+0,9', '0,54']);
  assert.match(m.jobs[0].torque, /^Có – 15\/01\/2027, BB-01/);
  assert.equal(m.abnormal.length, 2); assert.equal(weekOf('2027-01-29'), 5);
  assert.deepEqual(m.legend, [['VA', 'Nguyễn Văn An'], ['VA2', 'Trần Vũ Anh']]);
  assert.equal(buildMonth({ month: '2027-02' }).days.filter(Boolean).length, 28);
  assert.equal(initialsMap().of(''), '');
});
test('Mặc định làm việc T2 – T6: thứ Bảy, Chủ nhật không báo thiếu; hạn tuần rơi thứ Bảy dời sang thứ Hai', () => {
  const dates = new Set(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  const t = { ...daily, start_date: '2026-12-21' };
  assert.equal(S(t, { today: '2026-12-26', hour: 18, dates }).state, 'ok');
  assert.deepEqual(S(t, { today: '2026-12-28', hour: 17, dates }).missing, ['2026-12-28']);
  assert.equal(S({ frequency: 'tuan', start_date: '2026-12-01' }, { today: '2026-12-26', dates: new Set(['2026-12-19']) }).due, '2026-12-28');
});
