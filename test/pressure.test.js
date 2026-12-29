'use strict';
// Đợt 4b bổ sung – áp suất khí đóng khuôn. Bảng ở mục 6 của yêu cầu nằm trong ca 12 (src/validation-cases.js), chạy ở xchart.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/pressure');
const { buildMonth } = require('../src/month-1610');
const { renderPressure } = require('../src/pressure-svg');

const D = '2026-12-30';
const lim = (unit = 'bar', from = '2026-12-29', id = 0) => Object.entries(P.DEFAULTS[unit]).map(([position, v], i) => ({ id: id + i + 1, position, unit, active_from: from, ...v }));
const read = (form, have = new Map(), limits = lim(), date = D) => P.readForm({ limits, date, have, field: (k) => form[k] });
const rec = (date, position, value, after = false, l = lim().find((x) => x.position === position)) => ({ check_date: date, position, value, is_after_adjust: after, unit: l.unit, nominal: l.nominal, lower_limit: l.lower_limit, upper_limit: l.upper_limit, result: P.evaluate(value, l), by: 'Người Thử' });

test('Áp suất: số nhập – dấu phẩy, dấu chấm, số âm, chữ, giá trị vô lý', () => {
  assert.equal(P.parseValue(' 3,5 ', 'bar').value, 3.5); assert.equal(P.parseValue('3.5', 'bar').value, 3.5);
  assert.ok(P.parseValue('', 'bar').empty);
  for (const [v, u] of [['0', 'bar'], ['-3,5', 'bar'], ['abc', 'bar'], ['3,5,1', 'bar'], ['1e1', 'bar'], ['35', 'bar'], ['10,1', 'bar'], ['151', 'psi']]) assert.ok(P.parseValue(v, u).error, `${v} ${u}`);
  assert.equal(P.parseValue('10', 'bar').value, 10); assert.equal(P.parseValue('75', 'psi').value, 75);
});

test('Áp suất: đúng biên là Đạt, câu cảnh báo đúng mẫu', () => {
  const [lo, up] = lim();
  assert.deepEqual([3.3, 3.4, 3.5, 3.6, 3.7].map((v) => P.evaluate(v, lo)), ['warn', 'pass', 'pass', 'pass', 'warn']);
  assert.deepEqual([4.9, 5, 5.4, 5.5].map((v) => P.evaluate(v, up)), ['warn', 'pass', 'pass', 'warn']);
  assert.equal(P.warnText('lower', 3.3, lo), 'Áp suất mâm dưới = 3,3 bar, ngoài giới hạn 3,4 – 3,6. Chỉnh van điều áp về 3,5 bar rồi nhập giá trị sau khi chỉnh.');
  assert.equal(P.range(up), '5,0 – 5,4');
});

test('Áp suất: không ghi đè lần đọc đầu, nhập sau khi chỉnh ở lần lưu sau', () => {
  const have = P.group([rec(D, 'lower', 3.3)]);
  assert.equal(have.get(`${D}|lower`).state, 'adjust');
  assert.equal(read({ pf_lower: '3,5' }, have).errors.length, 1);
  const r = read({ pa_lower: '3,5' }, have);
  assert.deepEqual(r.rows.map((x) => [x.value, x.result, x.is_after_adjust]), [[3.5, 'pass', true]]);
  assert.equal(read({ pa_lower: '3,5' }).errors.length, 1, 'chưa có lần đọc đầu');
  assert.equal(read({ pf_lower: '3,5', pa_lower: '3,5' }).errors.length, 1, 'lần đầu Đạt thì không nhập sau khi chỉnh');
  const done = P.group([rec(D, 'lower', 3.3), rec(D, 'lower', 3.5, true)]);
  assert.equal(read({ pa_lower: '3,4' }, done).errors.length, 1, 'đã có giá trị sau khi chỉnh');
});

test('Áp suất: đổi giới hạn giữ lịch sử, trước ngày bắt đầu thì không có ô nhập', () => {
  const all = [...lim('bar', '2026-12-29'), ...lim('psi', '2027-01-05', 10)];
  assert.equal(P.limitAt(all, 'lower', '2026-12-28'), null);
  assert.equal(P.limitAt(all, 'lower', '2027-01-04').unit, 'bar'); assert.equal(P.limitAt(all, 'lower', '2027-01-05').unit, 'psi');
  assert.equal(P.limitAt([...all, ...lim('bar', '2027-01-05', 20)], 'lower', '2027-01-05').unit, 'bar', 'cùng ngày: dòng lưu sau');
  assert.deepEqual(read({ pf_lower: '3,5' }, new Map(), all, '2026-12-28').rows, []);
});

test('Áp suất: điều kiện trước khi lưu mẫu QC', () => {
  assert.equal(P.gateText({ lower: 'pass', upper: 'adjusted' }), null);
  assert.match(P.gateText({ lower: 'none', upper: 'pass' }), /mâm dưới chưa nhập/); assert.match(P.gateText({ lower: 'pass', upper: 'fail' }), /mâm trên Không đạt/);
  assert.match(P.gateText({ lower: 'adjust', upper: 'pass' }), /chưa nhập giá trị sau khi chỉnh/);
});

test('Áp suất: xu hướng – hai mâm cùng ngày tính 2 lần, không đếm dòng huỷ và lần sau khi chỉnh', () => {
  const a = [rec('2026-12-29', 'lower', 3.3), rec('2026-12-29', 'lower', 3.2, true), rec('2026-12-29', 'upper', 5.7)];
  assert.equal(P.adjustCount(a, D), 2);
  assert.equal(P.adjustCount([...a, rec(D, 'lower', 3.3)], D), 3);
  assert.equal(P.adjustCount([...a, { ...rec(D, 'lower', 3.3), cancelled_at: 'x' }], D), 2);
  assert.equal(P.trendText('57/TB', 3), 'Áp suất máy 57/TB phải chỉnh 3 lần trong 7 ngày – PT.TB kiểm tra van điều áp, đường khí.');
});

test('Áp suất: bản in QF 16-10 – 2 dòng số, nền vàng khi có chỉnh, đỏ khi không đạt, ghi chú giới hạn', () => {
  const checks = [rec('2026-12-29', 'lower', 3.2), rec('2026-12-29', 'lower', 3.5, true), rec('2026-12-29', 'upper', 5.2), rec(D, 'lower', 3.5), rec(D, 'upper', 5.7), rec(D, 'upper', 5.6, true)];
  const task = { id: 1, name: 'Vệ sinh khuôn', frequency: 'ngay', active: true };
  const m = buildMonth({ month: '2026-12', tasks: [task], idle: ['2026-12-31'], pressure: { limits: lim(), checks } });
  assert.deepEqual(m.daily.map((r) => r.name), ['Áp suất mâm dưới (bar)', 'Áp suất mâm trên (bar)', 'Vệ sinh khuôn']);
  assert.deepEqual([m.daily[0].cells[28].text, m.daily[0].cells[28].warn, m.daily[0].cells[29].text, m.daily[0].cells[29].warn], ['3,2 → 3,5', true, '3,5', false]);
  assert.deepEqual([m.daily[1].cells[29].text, m.daily[1].cells[29].bad, m.daily[1].cells[30].text], ['5,7 → 5,6', true, '–']);
  assert.match(m.pressureNotes.join('; '), /mâm dưới 3,4 – 3,6 bar.*mâm trên 5,0 – 5,4 bar/);
  assert.equal(m.dailyWho[28], 'NT'); assert.ok(m.abnormal.some((x) => /mâm trên 5,7 → 5,6 bar: Không đạt/.test(x)));
  const none = buildMonth({ month: '2026-12', tasks: [task], pressure: { limits: [], checks: [] } });
  assert.deepEqual(none.daily.map((r) => r.name), ['Vệ sinh khuôn'], '148/TB không có 2 dòng áp suất'); assert.deepEqual(none.pressureNotes, []);
  assert.deepEqual(buildMonth({ month: '2026-11', tasks: [task], pressure: { limits: lim(), checks: [] } }).daily.length, 1, 'tháng trước ngày bắt đầu không có dòng áp suất');
});

test('Áp suất: biểu đồ có đường danh định, giới hạn, một điểm vẫn vẽ được', () => {
  const p = { date: D, value: 3.3, state: 'adjusted', after: 3.5, nominal: 3.5, lower_limit: 3.4, upper_limit: 3.6 };
  const s = renderPressure([p], { unit: 'bar', title: 'x' });
  assert.match(s, /Danh định 3,5/); assert.match(s, /Giới hạn trên 3,6/); assert.match(s, /3,3 bar → 3,5 sau khi chỉnh/); assert.ok(!/NaN|Infinity/.test(s));
  assert.equal(renderPressure([], { unit: 'bar', title: 'x' }), '');
});
