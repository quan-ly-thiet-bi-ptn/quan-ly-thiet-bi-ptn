const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/notify-content');

test('F2: danh sách người nhận – tách, bỏ trùng, bắt địa chỉ sai', () => {
  const r = C.parseRecipients('a@x.vn, A@X.vn\n b.c@y.com;sai@ , z\r\nBcc:q@x.vn');
  assert.deepEqual(r.list, ['a@x.vn', 'b.c@y.com']);
  assert.deepEqual(r.bad, ['sai@', 'z', 'Bcc:q@x.vn']);
});

test('F2: thứ Hai của tuần, kể cả Chủ nhật và giao năm', () => {
  assert.equal(C.mondayOf('2026-12-28'), '2026-12-28');
  assert.equal(C.mondayOf('2026-12-27'), '2026-12-21');
  assert.equal(C.mondayOf('2027-01-01'), '2026-12-28');
});

const eq = (o) => ({ status: 'in_use', name: 'Tủ <b>sấy</b>', location: 'P. Latex', ...o });
test('F2: email tuần gồm quá hạn, sắp hạn, sự cố, chờ duyệt; nội dung được escape', () => {
  const d = C.buildDigest({
    today: '2026-12-28', url: 'https://x', org: 'PTN',
    equipment: [eq({ id: 1, code: 'A', requires_calibration: true, next_calibration_date: '2026-12-20' }), eq({ id: 2, code: 'B', requires_maintenance: true, next_maintenance_date: '2027-01-05' }), eq({ id: 3, code: 'C', requires_intermediate_check: true }), eq({ id: 4, code: 'D', requires_calibration: true, next_calibration_date: '2027-06-01' })],
    issues: [{ code: 'A', name: 'x', title: 'Hỏng', reported_date: '2026-12-22', status: 'open' }], pending: [{ what: 'Đánh giá hiệu chuẩn', code: 'B', name: 'y', date: '2026-12-01' }],
  });
  assert.deepEqual(d.counts, { overdue: 1, soon: 1, open: 1, pending: 1 });
  assert.match(d.subject, /28\/12\/2026: 1 quá hạn, 1 sắp đến hạn, 1 sự cố mở, 1 chờ duyệt/);
  assert.match(d.text, /quá 8 ngày/); assert.match(d.text, /còn 8 ngày/); assert.match(d.text, /1 mục chưa có hạn/);
  assert.ok(!d.html.includes('<b>sấy'));
  assert.match(C.buildDigest({ today: '2026-12-28', equipment: [], issues: [], pending: [] }).subject, /không có việc đến hạn/);
});

test('F2: thư MIME – tiếng Việt đúng, không chèn được tiêu đề lạ', () => {
  const subject = 'Phiếu báo hư mới: 89/TB – Tủ sấy Mini rất dài để phải tách nhiều đoạn\r\nBcc: evil@x.vn';
  const m = C.buildMime({ from: 'a@x.vn', to: ['b@x.vn', 'x\r\nBcc: c@x.vn'], subject, html: '<p>ấy</p>', text: 'ấy' });
  const head = m.split('\r\n\r\n')[0];
  assert.ok(!/^Bcc/m.test(head));
  const dec = [...head.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((x) => { assert.ok(x[0].length <= 75); return Buffer.from(x[1], 'base64').toString('utf8'); }).join('');
  assert.equal(dec, subject.replace('\r\n', ' '));
  assert.ok(m.includes(Buffer.from('<p>ấy</p>').toString('base64')));
});

test('F2: email báo ngay', () => {
  const a = C.buildAlert({ kind: 'check_fail', code: '89/TB', name: 'Tủ sấy', date: '25/12/2026', by: 'An', detail: 'T<1', url: 'https://x/checks/1' });
  assert.match(a.subject, /KHÔNG ĐẠT: 89\/TB/); assert.ok(a.html.includes('T&lt;1')); assert.ok(a.text.includes('https://x/checks/1'));
});
