const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../src/helpers');

test('H3: fmtNum dùng dấu phẩy thập phân, bỏ số 0 thừa', () => {
  assert.equal(h.fmtNum(0.059), '0,059');
  assert.equal(h.fmtNum('20.000059'), '20,000059');
  assert.equal(h.fmtNum(-3), '-3');
  assert.equal(h.fmtNum(14000), '14000');
  assert.equal(h.fmtNum(1.10), '1,1');
  assert.equal(h.fmtNum(null), '');
  assert.equal(h.fmtNum(''), '');
  assert.equal(h.fmtNum('abc'), 'abc');
});

test('H3: fmtSize MB dùng dấu phẩy', () => {
  assert.equal(h.fmtSize(1.5 * 1024 * 1024), '1,5 MB');
});

test('A2: natural sort SQL theo phần số đầu mã', () => {
  assert.match(h.eqOrder('e'), /substring\(e\.code from '\^\[0-9\]\+'\)\)::bigint ASC/);
});

test('H3: ô nhập chấp nhận cả dấu phẩy và dấu chấm', () => {
  assert.equal(h.num('0,001'), 0.001);
  assert.equal(h.num('-0,5'), -0.5);
  assert.equal(h.num('20.0003'), 20.0003);
});
