const test = require('node:test');
const assert = require('node:assert/strict');
const { parseQuantity: P, convert } = require('../src/quantity');

const v = (s, o) => { const r = P(s, o); return r.ok ? [r.value, r.unit] : null; };

test('Số có dấu và đơn vị "0C" (cách gõ °C) – dạng phổ biến trong GCN', () => {
  assert.deepEqual(v('+ 0,6 0C'), [0.6, '°C']);
  assert.deepEqual(v('- 3,0 0C'), [-3, '°C']);
  assert.deepEqual(v('0,0 0C'), [0, '°C']);
  assert.deepEqual(v('100 0C'), [100, '°C']);
  assert.deepEqual(v('70,0 0C'), [70, '°C']);
  assert.deepEqual(v('3,2 0C'), [3.2, '°C']);
});
test('Dấu ± → plusMinus', () => {
  const r = P('± 0,5 0C'); assert.equal(r.value, 0.5); assert.equal(r.plusMinus, true); assert.equal(r.unit, '°C');
  assert.deepEqual(v('±1 mg'), [1, 'mg']);
  assert.deepEqual(v('± 5%RH'), [5, '%RH']);
});
test('Đơn vị dính liền "1000C" → 100 °C, "5500C" → 550 °C, có ghi chú để PTN xác nhận', () => {
  const r = P('1000C'); assert.equal(r.value, 100); assert.equal(r.unit, '°C'); assert.match(r.notes[0], /dính đơn vị/);
  assert.deepEqual(v('5500C'), [550, '°C']);
  assert.deepEqual(v('1050C'), [105, '°C']);
  assert.deepEqual(v('3800C'), [380, '°C']);
});
test('Dấu chấm phân cách hàng nghìn: "2.000 g", "14.000 vòng/phút"', () => {
  const r = P('2.000 g'); assert.equal(r.value, 2000); assert.equal(r.unit, 'g'); assert.match(r.notes[0], /hàng nghìn/);
  assert.deepEqual(v('14.000 vòng/phút'), [14000, 'v/ph']);
  assert.deepEqual(v('20.000 g'), [20000, 'g']);
});
test('Đơn vị trong ngoặc và các đơn vị khác', () => {
  assert.deepEqual(v('20 (g)'), [20, 'g']);
  assert.deepEqual(v('0,035 mg'), [0.035, 'mg']);
  assert.deepEqual(v('6 µm'), [6, 'µm']);
  assert.deepEqual(v('65 %RH'), [65, '%RH']);
  assert.deepEqual(v('8 mm'), [8, 'mm']);
  assert.deepEqual(v('1,53 0C'), [1.53, '°C']);
});
test('Không ghi đơn vị → lấy đơn vị dự phòng (cột độ KĐBĐ) + ghi chú', () => {
  const r = P('0', { fallbackUnit: 'mg' }); assert.equal(r.value, 0); assert.equal(r.unit, 'mg'); assert.ok(r.notes.length);
});
test('Trống / không có số', () => {
  assert.equal(P(null).empty, true);
  assert.equal(P('  ').empty, true);
  assert.equal(P('Đạt').ok, false);
});
test('Quy đổi đơn vị', () => {
  assert.equal(convert(20, 'g', 'mg'), 20000);
  assert.equal(convert(6, 'µm', 'mm'), 0.006);
  assert.equal(convert(5, 'phút', 's'), 300);
  assert.equal(convert(1, '°C', '°C'), 1);
  assert.equal(convert(1, 'g', '°C'), null);
});
