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

test('Lưu GCN: bảng số hiệu chính tự chuyển sang dạng số', () => {
  const { numericColumns } = require('../src/routes/calibrations');
  const p = { point: '10 000 g', correction: '+204,6 g', uncertainty: '0,5 g', required_accuracy: '' };
  const n = numericColumns(p);
  assert.deepEqual([n.point_value, n.correction_value, n.uncertainty_value, n.failed], [10000, 204.6, 0.5, undefined]);
  assert.ok(n.numeric_at);
  assert.equal(numericColumns({ point: '100 °C', correction: 'xem GCN', uncertainty: '0,3 °C' }).numeric_at, null);
});

test('Lưu lại GCN: dòng không đổi giữ giá trị số đã xác nhận, dòng đã sửa thì chuyển lại', () => {
  const { numericColumns } = require('../src/routes/calibrations');
  const old = { point: '100 °C', correction: '0,2 °C', uncertainty: '0,3 °C', required_accuracy: null, point_value: 100, correction_value: 0.2, uncertainty_value: 0.3, coverage_k: 2.05, numeric_at: '2026-12-22' };
  const same = numericColumns({ point: '100 °C', correction: '0,2 °C', uncertainty: '0,3 °C', required_accuracy: '' }, [old]);
  assert.deepEqual([same.coverage_k, same.numeric_at], [2.05, '2026-12-22']);
  const edited = numericColumns({ point: '100 °C', correction: '0,4 °C', uncertainty: '0,3 °C' }, [old]);
  assert.equal(edited.correction_value, 0.4);
  assert.equal(edited.coverage_k, null);
});
