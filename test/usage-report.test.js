const test = require('node:test');
const assert = require('node:assert');
const { unzipSync, strFromU8 } = require('fflate');
const R = require('../src/usage-report');
const UH = require('../src/usage-hours');
const { buildXlsx } = require('../src/xlsx');

const T = (s) => new Date(`${s}:00+07:00`);
const pr = { org_line1: 'TỔNG CÔNG TY', org_line2: 'PHÒNG THỬ NGHIỆM', place: 'Đồng Nai' };
let id = 0;
const L = (eq, a, b, o = {}) => ({ id: (id += 1), equipment_id: eq, code: `${eq}/TB`, name: `Máy ${eq}`, location: 'Phòng cao su', user_id: 1, user_name: 'Lê A', start_at: T(a), end_at: b ? T(b) : null, condition_before: 'ok', condition_after: b ? 'ok' : null, ended_by: b ? 1 : null, ended_name: b ? 'Lê A' : null, ...o });
const make = (logs, o = {}) => R.usageSheets({ logs, from: '2027-01-01', to: '2027-01-31', pr, today: '2027-01-31', ...o });
const val = (sheet, row, header) => sheet.rows[row][sheet.columns.findIndex((c) => `${c.header} ${c.sub || ''}`.trim() === header)];
const xml = (sheets, n = 1) => strFromU8(unzipSync(new Uint8Array(buildXlsx(sheets)))[`xl/worksheets/sheet${n}.xml`]);

test('1, 2: STT, cột Mã TB / Tên, sắp theo giờ bắt đầu, 07:35 – 10:50 = 3,3 giờ là ô số', () => {
  const s = make([L(57, '2027-01-02T07:35', '2027-01-02T10:50'), L(57, '2027-01-09T08:00', '2027-01-09T09:00'), L(172, '2027-01-03T08:00', '2027-01-03T10:00')]);
  assert.deepEqual(s[0].rows.map((r) => r[0]), [1, 2, 3]); assert.deepEqual(s[0].rows.map((r) => r[2]), ['57/TB', '172/TB', '57/TB']);
  assert.equal(val(s[0], 0, 'Thời gian (giờ)'), 3.3); assert.equal(val(s[0], 0, 'Ngày'), '02/01/2027'); assert.equal(val(s[0], 0, 'Kết thúc'), '10:50');
  const x = xml(s); assert.match(x, /<c r="G9" s="10"><v>3\.3<\/v><\/c>/); assert.match(x, /<f>SUM\(G9:G11\)<\/f><v>6\.3<\/v>/);
  assert.match(x, /<autoFilter ref="A8:N11"\/>/); assert.match(s[0].totalRow.text, /^3 lượt sử dụng · 2 thiết bị · 0 lượt tình trạng sau Bất thường · 0 lượt đang/);
});

test('3: lượt qua đêm ghi ngày kết thúc, 4,0 giờ, 2 ngày sử dụng', () => {
  const s = make([L(57, '2027-01-05T22:00', '2027-01-06T02:00')]);
  assert.equal(val(s[0], 0, 'Kết thúc'), '06/01 02:00'); assert.equal(val(s[0], 0, 'Thời gian (giờ)'), 4); assert.equal(s[1].rows[0][6], 2);
});

test('4: lượt chưa kết thúc – nền vàng, giờ trống, không cộng', () => {
  const s = make([L(57, '2027-01-05T08:00', null), L(172, '2027-01-05T08:00', '2027-01-05T09:00')]);
  assert.equal(val(s[0], 0, 'Thời gian (giờ)'), null); assert.equal(val(s[0], 0, 'Ghi chú'), 'ĐANG SỬ DỤNG – chưa kết thúc'); assert.equal(s[0].rowFills[0], 'FFF2CC');
  const x = xml(s); assert.match(x, /<c r="G9" s="16"\/>/); assert.match(x, /SUM\(G9:G10\)<\/f><v>1<\/v>/);
  assert.equal(s[1].rows[0][5], null); assert.equal(s[1].rows[0][6], 1); assert.equal(s[1].rows[0][8], '05/01/2027 (đang dùng)'); assert.match(s[0].totalRow.text, /1 lượt đang sử dụng \(chưa tính giờ\)/);
});

test('5: tình trạng sau Bất thường – nền đỏ nhạt, đếm ở dòng tổng và trang tổng hợp', () => {
  const s = make([L(57, '2027-01-05T08:00', '2027-01-05T09:00', { condition_after: 'issue' })]);
  assert.equal(s[0].rowFills[0], 'FDE2E1'); assert.match(s[0].totalRow.text, /1 lượt tình trạng sau Bất thường/); assert.equal(s[1].rows[0][7], 1);
  assert.match(xml(s), /<c r="A9" s="11">/); assert.match(xml(s, 2), /<c r="H5" s="11"><v>1<\/v>/); assert.match(xml(s, 2), /<c r="A5" s="8">/);
});

test('6: cảnh báo và lý do; không đọc được nhật ký hệ thống thì chỉ ghi lý do', () => {
  const o = { override_reason: 'Sấy dụng cụ' };
  const full = L(57, '2027-01-05T08:00', '2027-01-05T09:00', { ...o, audit_text: '57/TB: bắt đầu sử dụng – vẫn sử dụng dù cảnh báo (Quá hạn hiệu chuẩn (01/01/2026)): Sấy dụng cụ' });
  assert.equal(R.warningText(full), 'Quá hạn hiệu chuẩn (01/01/2026) – Lý do: Sấy dụng cụ'); assert.equal(R.warningText(o), 'Sấy dụng cụ'); assert.equal(R.warningText({}), '');
  assert.equal(val(make([full])[0], 0, 'Cảnh báo khi bắt đầu – lý do vẫn sử dụng'), R.warningText(full));
});

test('7: người khác kết thúc thì ghi tên', () => {
  const s = make([L(57, '2027-01-05T08:00', '2027-01-05T09:00', { notes: 'Đo xong', ended_by: 2, ended_name: 'Trần B' }), L(57, '2027-01-06T08:00', '2027-01-06T09:00')]);
  assert.equal(val(s[0], 0, 'Ghi chú'), 'Đo xong\nKết thúc bởi: Trần B'); assert.equal(val(s[0], 1, 'Ghi chú'), '');
});

test('8: xuất 1 máy – có khối thông tin, bỏ cột Mã TB và Tên; hàng tiêu đề, vùng lặp khi in khớp nhau', () => {
  const s = make([L(57, '2027-01-05T08:00', '2027-01-05T09:00')], { eq: { code: '57/TB', name: 'Mooney', model: 'Mk III', manufacturer: 'Wallace', serial_no: 'S1', location: 'Phòng cao su', responsible_name: 'Lê A', next_calibration_date: '2027-06-01' } });
  assert.ok(!s[0].columns.some((c) => c.many)); assert.equal(s[0].columns.length, 12);
  const x = xml(s), wb = strFromU8(unzipSync(new Uint8Array(buildXlsx(s)))['xl/workbook.xml']), head = Number(/<c r="A(\d+)" t="inlineStr" s="17">/.exec(x)[1]);
  for (const t of ['57/TB', 'Mk III / Wallace', 'S1', '01/06/2027', 'Người phụ trách']) assert.ok(x.includes(t), t);
  assert.match(wb, new RegExp(`Print_Titles" localSheetId="0">[^<]*\\$${head}:\\$${head}<`)); assert.match(x, new RegExp(`ySplit="${head}"`)); assert.match(x, new RegExp(`autoFilter ref="A${head}:L${head + 1}"`)); assert.match(x, new RegExp(`SUM\\(E${head + 1}:E${head + 1}\\)`));
});

test('9: chồng giờ – trang 1 giữ 2,0 và 2,0; trang tổng hợp 3,0, bằng trang Giờ hoạt động', () => {
  const logs = [L(57, '2026-12-31T22:00', '2027-01-01T03:00'), L(57, '2027-01-05T08:00', '2027-01-05T10:00'), L(57, '2027-01-05T09:00', '2027-01-05T11:00'), L(57, '2027-01-31T22:00', '2027-02-01T05:00')];
  const two = make(logs.slice(1, 3)); assert.deepEqual(two[0].rows.map((r) => r[6]), [2, 2]); assert.equal(two[1].rows[0][5], 3);
  const s = make(logs), jan = UH.yearHours(logs, 2027, T('2027-03-01T00:00'))[0].months[0];
  assert.equal(s[1].rows[0][5], UH.hours(jan.minutes)); assert.equal(s[1].rows[0][6], jan.days); assert.equal(s[1].rows[0][4], jan.sessions); assert.equal(s[0].rows.length, 3);
});

test('10: không có dữ liệu – vẫn có biểu mẫu', () => {
  const s = make([]); for (const n of [1, 2]) assert.ok(xml(s, n).includes('Không có lượt sử dụng trong khoảng thời gian đã chọn'));
  assert.match(xml(s), /<f>SUM\(G9:G9\)<\/f><v>0<\/v>/); assert.ok(xml(s).includes('NGƯỜI LẬP (Phụ trách thiết bị)'));
});

test('Khoảng xuất mặc định và ngày nhập thiếu, nhập ngược', () => {
  const f = (a, b) => Object.values(R.exportRange(a, b, '2027-02-10'));
  assert.deepEqual(f(null, null), ['2027-02-01', '2027-02-28']); assert.deepEqual(f('2027-01-05', null), ['2027-01-05', '2027-02-10']);
  assert.deepEqual(f(null, '2027-01-20'), ['2027-01-01', '2027-01-20']); assert.deepEqual(f('2027-01-20', '2027-01-05'), ['2027-01-05', '2027-01-20']);
});

test('Tên có ký tự XML không làm hỏng tệp', () => {
  assert.ok(xml(make([L(57, '2027-01-05T08:00', '2027-01-05T09:00', { purpose: 'A < B & "C"' })])).includes('A &lt; B &amp; &quot;C&quot;'));
});

test('Dòng nhiều chữ có chiều cao đủ hàng, biểu mẫu cũ không ghi chiều cao', () => {
  const long = xml(make([L(57, '2027-01-05T08:00', '2027-01-05T09:00', { purpose: 'Độ nhớt Mooney ML(1+4) 100 °C mẫu khách hàng', sample_ref: 'A' }), L(57, '2027-01-06T08:00', '2027-01-06T09:00')]));
  assert.match(long, /<row r="9" ht="(47|33)"/); assert.match(long, /<row r="10" ht="20"/);
});
