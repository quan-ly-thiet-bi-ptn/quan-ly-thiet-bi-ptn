const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { asset } = require('../src/assets');

test('0.2 #1: URL tệp tĩnh có ?v=<hash nội dung>', () => {
  const u = asset('js/app.js');
  assert.match(u, /^\/static\/js\/app\.js\?v=[0-9a-f]{10}$/);
  assert.equal(asset('/static/js/app.js'), u, 'chấp nhận cả đường dẫn có /static/');
  assert.notEqual(asset('css/app.css').split('?v=')[1], u.split('?v=')[1], 'mỗi tệp có hash riêng');
});

test('0.2 #1: mọi view dùng asset() – không còn URL /static/ cố định', () => {
  const bad = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((d) => {
    const p = path.join(dir, d.name);
    if (d.isDirectory()) walk(p);
    else if (p.endsWith('.ejs') && /["']\/static\//.test(fs.readFileSync(p, 'utf8'))) bad.push(p);
  });
  walk(path.join(__dirname, '..', 'views'));
  assert.deepEqual(bad, []);
});
