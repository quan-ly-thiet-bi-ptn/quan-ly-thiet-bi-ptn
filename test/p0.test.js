const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/p0');
const { buildMonth1624 } = require('../src/month-1624');

// Các ca tính của đề bài (ca 13–16 trang Xác nhận tính toán) chạy trong xchart.test.js.
const gauge = P.snapGauge({ id: 1, code: 'CAN-1MM-01', purpose: 'gap_cal', nominal_mm: 1, actual_mm: 1, u_mm: null, is_provisional: true });
const ev = (R, zero = 0) => P.evaluateGauge({ ref: 1, zero, R });
const month = '2026-12';

test('Chỉ nhóm P0/PRI được nhận là máy P0', () => {
  assert.equal(P.isP0Category(P.CATEGORY), true);
  assert.equal(P.isP0Category('Máy đo độ nhớt Mooney'), false);
  assert.equal(P.isP0Category(null), false);
});

test('Căn: trước Không đạt mà chưa có phần sau thì chưa có kết luận', () => {
  const w = P.evaluateWeekly({ gauge, before: { zero: 0, R: [101.2, 101.3, 101.2] }, after: null });
  assert.equal(w.needAfter, true);
  assert.equal(w.verdict, null);
  assert.ok(w.errors.length);
});

test('Căn: điểm 0 khác 0,0 thì Không đạt dù E và ΔR đạt', () => {
  assert.equal(ev([100, 100, 100], 0.1).verdict, 'fail');
  assert.equal(ev([100, 100, 100], 0).verdict, 'pass');
});

test('Biên bản: có phần Không đạt thì Không đạt, kể cả khi phần khác không kết luận được', () => {
  const t = (v) => ({ verdict: v });
  assert.equal(P.overall({ temp: t('inconclusive'), time: t('fail'), thickness: t('pass') }), 'fail');
  assert.equal(P.overall({ temp: t('inconclusive'), time: t('pass'), thickness: t('pass') }), 'inconclusive');
  assert.equal(P.overall({ temp: t('pass'), time: t('pass'), thickness: t('pass') }), 'pass');
});

test('QF 16-24: điểm 0 ghi số, khe hở ghi mã lỗi, bỏ qua lần đã huỷ', () => {
  const day = { check_date: '2026-12-05', by: 'Nguyễn Văn An' };
  const m = buildMonth1624({ month,
    tasks: [{ id: 1, name: 'Điểm 0', frequency: 'ngay', special: 'p0_zero', active: true }, { id: 2, name: 'Khe hở', frequency: 'ngay', special: 'p0_gap', active: true }],
    daily: [{ ...day, kind: 'zero', value: 0.3 }, { ...day, kind: 'zero', value: 9, cancelled_at: 'x' }, { ...day, kind: 'gap', result: 'H:P1' }, { ...day, kind: 'gap', result: 'H:P2' }] });
  const [z, g] = m.daily;
  assert.deepEqual(z.cells[4], { text: '0,3', bad: true });
  assert.equal(g.cells[4].text, 'H:P1 H:P2');
  assert.equal(g.cells[4].bad, true);
  assert.equal(m.dailyWho[4], 'VA');
  assert.equal(m.abnormal.length, 2);
});

test('QF 16-24: căn xếp đúng tuần, có nhãn Tạm và đánh giá của PT.TB', () => {
  const c = { date: '2026-12-09', gauge, before: ev([101.2, 101.3, 101.2]), after: ev([100, 100.1, 100]), result: 'pass', by: 'Nguyễn Văn An' };
  const m = buildMonth1624({ month, gauges: [c] });
  assert.equal(m.gauge.length, 5);
  assert.equal(m.gauge[1].before.mark, 'K');
  assert.equal(m.gauge[1].after.mark, 'Đ');
  assert.equal(m.gauge[1].impact, 'PT.TB CHƯA ĐÁNH GIÁ');
  assert.equal(m.provisional, true);
  assert.deepEqual(buildMonth1624({ month, gauges: [{ ...c, impact_comment: 'Không ảnh hưởng', impact_at: '2026-12-09T03:00:00Z' }] }).impacts, ['Căn ngày 09/12: Không ảnh hưởng (—, 09/12/2026)']);
});
