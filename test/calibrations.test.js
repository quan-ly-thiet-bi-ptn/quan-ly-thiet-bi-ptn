const test = require('node:test');
const assert = require('node:assert/strict');
const { labelOrCertificate } = require('../src/routes/calibrations');

test('C3: số tem để trống → lấy số giấy chứng nhận', () => {
  assert.equal(labelOrCertificate(null, 'NHDL26002027.18'), 'NHDL26002027.18');
  assert.equal(labelOrCertificate('', 'V09.1234/24'), 'V09.1234/24');
});

test('C3: có số tem riêng → giữ nguyên', () => {
  assert.equal(labelOrCertificate('KL0456', 'KL-123/26'), 'KL0456');
});

test('C3: cả hai trống → null', () => {
  assert.equal(labelOrCertificate(null, null), null);
});
