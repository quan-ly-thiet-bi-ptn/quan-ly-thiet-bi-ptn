const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { manifest } = require('../src/pwa');
const PUB = path.join(__dirname, '..', 'public');

test('Cài lên điện thoại: đủ biểu tượng, mở vào màn hình thao tác, bản thử có tên riêng', () => {
  const m = manifest('Quản lý thiết bị PTN');
  assert.equal(m.start_url, '/thao-tac'); assert.equal(m.display, 'standalone'); assert.equal(m.short_name, 'Thiết bị PTN');
  assert.equal(manifest('QLTB PTN – BẢN THỬ (staging)').short_name, 'PTN bản thử');
  for (const i of m.icons) {
    const b = fs.readFileSync(path.join(PUB, i.src.replace('/static/', '').split('?')[0]));
    assert.equal(b.toString('latin1', 1, 4), 'PNG'); assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, i.sizes);
  }
});

test('Khi mất mạng chỉ hiện trang báo mất mạng, không lưu trang có dữ liệu thiết bị', () => {
  const sw = fs.readFileSync(path.join(PUB, 'sw.js'), 'utf8');
  assert.deepEqual([...sw.matchAll(/'(\/[^']*)'/g)].map((x) => x[1]), ['/static/offline.html', '/static/css/offline.css']);
  assert.ok(!/\.put\(/.test(sw));
});

test('Đọc được mã QR giống tem thiết bị', () => {
  const code = require('qrcode').create('https://quan-ly-thiet-bi-ptn.onrender.com/q/0123456789abcdef', { errorCorrectionLevel: 'M' });
  const n = code.modules.size, k = 6, q = 4, w = (n + 2 * q) * k, px = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < n * k; y += 1) for (let x = 0; x < n * k; x += 1) if (code.modules.data[Math.floor(y / k) * n + Math.floor(x / k)]) px.fill(0, ((y + q * k) * w + x + q * k) * 4, ((y + q * k) * w + x + q * k) * 4 + 3);
  assert.match(require('../public/js/vendor/jsQR.js')(px, w, w).data, /\/q\/0123456789abcdef$/);
});
