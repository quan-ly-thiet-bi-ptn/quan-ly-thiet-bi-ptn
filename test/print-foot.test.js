const test = require('node:test');
const assert = require('node:assert/strict');
const { footCss, footHref } = require('../src/print-foot');

test('Chân trang: trái mã biểu mẫu, phải Trang x/y, phía trên trống; giá trị lạ không chèn được CSS', () => {
  const c = footCss('QF 16-10');
  assert.match(c, /@bottom-left\{content:"QF 16-10"/); assert.match(c, /@bottom-right\{content:"Trang " counter\(page\) "\/" counter\(pages\)/); assert.match(c, /@top-right\{content:""\}/);
  for (const bad of ['x"}body{display:none}', 'a\\', '<b>', ['a"', 'b']]) assert.match(footCss(bad), /@bottom-left\{content:""/);
  assert.match(footCss(undefined), /content:""/); assert.equal(footHref('QF 16-02-1'), '/print-foot.css?f=QF%2016-02-1');
});
