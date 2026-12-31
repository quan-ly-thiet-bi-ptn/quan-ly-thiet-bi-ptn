'use strict';
// F2 – nội dung email nhắc việc. Hàm thuần: nhận dữ liệu, trả { subject, html, text }.
const h = require('./helpers');
const { dueLists } = require('./period-report');

const RE_MAIL = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}$/;
const MAX_RECIPIENTS = 30;

// Mỗi dòng (hoặc cách nhau dấu phẩy / chấm phẩy) 1 địa chỉ. Trả { list, bad }.
function parseRecipients(raw) {
  const all = String(raw || '').split(/[\s,;]+/).filter(Boolean);
  const seen = new Set();
  const list = [];
  const bad = [];
  for (const a of all) {
    if (!RE_MAIL.test(a)) { bad.push(a.slice(0, 80)); continue; }
    if (!seen.has(a.toLowerCase())) { seen.add(a.toLowerCase()); list.push(a); }
  }
  return { list, bad };
}

// Thứ Hai của tuần chứa ngày d (YYYY-MM-DD).
function mondayOf(d) {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
}

const TD = 'style="border:1px solid #ccc;padding:5px 8px;text-align:left;vertical-align:top"';
const TH = 'style="border:1px solid #ccc;padding:5px 8px;text-align:left;background:#f0f1f6"';
const MAX_ROWS = 60;

// sections: [{ title, columns, rows: [[...]], empty? }] → html + text
function render({ heading, intro, sections, url, org }) {
  const e = h.esc;
  let html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1c1c2b;max-width:760px"><h2 style="margin:0 0 6px;font-size:18px">${e(heading)}</h2><p style="margin:0 0 12px">${e(intro)}</p>`;
  let text = `${heading}\n${intro}\n`;
  for (const s of sections) {
    html += `<h3 style="font-size:15px;margin:18px 0 6px;color:${s.alert && s.rows.length ? '#b42318' : '#1c1c2b'}">${e(s.title)}: ${s.rows.length}</h3>`;
    text += `\n${s.title.toUpperCase()}: ${s.rows.length}\n`;
    if (!s.rows.length) { html += '<p style="margin:0">Không có.</p>'; text += '  Không có.\n'; continue; }
    const shown = s.rows.slice(0, MAX_ROWS);
    html += `<table style="border-collapse:collapse;font-size:13px"><tr>${s.columns.map((c) => `<th ${TH}>${e(c)}</th>`).join('')}</tr>${shown.map((r) => `<tr>${r.map((c) => `<td ${TD}>${e(c)}</td>`).join('')}</tr>`).join('')}</table>`;
    text += shown.map((r) => `  - ${r.filter((c) => c !== '' && c !== null && c !== undefined).join(' | ')}\n`).join('');
    if (s.rows.length > MAX_ROWS) { const more = `… và ${s.rows.length - MAX_ROWS} mục nữa, xem trên phần mềm.`; html += `<p>${more}</p>`; text += `  ${more}\n`; }
  }
  if (url) { html += `<p style="margin:18px 0 0"><a href="${e(url)}">Mở phần mềm quản lý thiết bị</a></p>`; text += `\nMở phần mềm: ${url}\n`; }
  const foot = `Email tự động từ phần mềm quản lý thiết bị${org ? ' – ' + org : ''}. Người nhận do quản trị viên đặt ở trang Cấu hình.`;
  html += `<p style="margin:14px 0 0;color:#666;font-size:12px">${e(foot)}</p></div>`;
  return { html, text: `${text}\n${foot}\n` };
}

function buildDigest({ today, equipment, issues, pending, care = [], url, org }) {
  const due = dueLists(equipment, today);
  const row = (x) => [x.label, x.code, x.name, x.location || '', h.fmtDate(x.due), x.days < 0 ? `quá ${-x.days} ngày` : x.days === 0 ? 'hôm nay' : `còn ${x.days} ngày`];
  const cols = ['Nội dung', 'Mã hiệu', 'Tên thiết bị', 'Vị trí', 'Hạn', ''];
  const sections = [
    { title: 'Quá hạn', alert: true, columns: cols, rows: due.overdue.map(row) },
    { title: `Đến hạn trong ${h.ALERT_DAYS} ngày tới`, columns: cols, rows: due.soon.map(row) },
    { title: 'Sự cố, sửa chữa đang mở', alert: true, columns: ['Mã hiệu', 'Tên thiết bị', 'Nội dung', 'Ngày báo', 'Trạng thái'], rows: issues.map((m) => [m.code, m.name, m.title, h.fmtDate(m.reported_date), h.labels.maintStatus[m.status]]) },
    { title: 'Chờ phê duyệt', columns: ['Loại', 'Mã hiệu', 'Tên thiết bị', 'Ngày'], rows: pending.map((p) => [p.what, p.code, p.name, h.fmtDate(p.date)]) },
    ...(care.length ? [{ title: 'Việc bảo trì chưa làm', alert: true, columns: ['Mã hiệu', 'Tên thiết bị', 'Việc', 'Tần suất', 'Thiếu'], rows: care.map((x) => [x.code, x.name, x.task, x.freq, x.detail]) }] : []),
  ];
  const n = { overdue: due.overdue.length, soon: due.soon.length, open: issues.length, pending: pending.length };
  const parts = [n.overdue && `${n.overdue} quá hạn`, n.soon && `${n.soon} sắp đến hạn`, n.open && `${n.open} sự cố mở`, n.pending && `${n.pending} chờ duyệt`, care.length && `${care.length} việc bảo trì chưa làm`].filter(Boolean);
  const extra = due.noDate.length ? ` Có ${due.noDate.length} mục chưa có hạn trong hồ sơ (xem Báo cáo định kỳ).` : '';
  return {
    counts: n,
    subject: `[QLTB] Nhắc việc thiết bị tuần ${h.fmtDate(mondayOf(today))}: ${parts.join(', ') || 'không có việc đến hạn'}`,
    ...render({ heading: 'Nhắc việc thiết bị hằng tuần', intro: `Số liệu tính đến ngày ${h.fmtDate(today)}.${extra}`, sections, url, org }),
  };
}

// kind: 'incident' | 'check_fail'
// d.heading, d.labels, d.note: thay lời mặc định (cảnh báo môi trường)
function buildAlert(d) {
  const { kind, code, name, location, date, by, detail, url, org } = d, lb = d.labels || {};
  const inc = kind === 'incident';
  const heading = d.heading || (inc ? `Phiếu báo hư mới: ${code} – ${name}` : `Kết quả kiểm tra KHÔNG ĐẠT: ${code} – ${name}`);
  const e = h.esc;
  const rows = [[lb.item || 'Thiết bị', `${code} – ${name}`], ['Vị trí', location || '—'], [lb.date || (inc ? 'Ngày báo' : 'Thời gian kiểm tra'), date], [lb.by || (inc ? 'Người báo' : 'Người kiểm tra'), by || '—'], [lb.detail || (inc ? 'Nội dung' : 'Chỉ tiêu không đạt'), detail || '—']];
  const note = d.note || (inc ? 'Vui lòng xem phiếu và xử lý.' : kind === 'gauge_before' ? 'Phụ trách thiết bị đánh giá ảnh hưởng đến kết quả thử từ lần kiểm tra căn Đạt gần nhất.' : 'Ngừng sử dụng thiết bị, lập phiếu báo hư và đánh giá ảnh hưởng đến kết quả thử.');
  const foot = `Email tự động từ phần mềm quản lý thiết bị${org ? ' – ' + org : ''}.`;
  return {
    subject: `[QLTB] ${heading}`.replace(/\s+/g, ' ').slice(0, 200),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1c1c2b"><h2 style="font-size:18px;color:#b42318">${e(heading)}</h2><table style="border-collapse:collapse">${rows.map(([a, b]) => `<tr><th ${TH}>${e(a)}</th><td ${TD}>${e(b)}</td></tr>`).join('')}</table><p>${note}</p>${url ? `<p><a href="${e(url)}">Mở trên phần mềm</a></p>` : ''}<p style="color:#666;font-size:12px">${e(foot)}</p></div>`,
    text: `${heading}\n\n${rows.map(([a, b]) => `${a}: ${b}`).join('\n')}\n\n${note}\n${url ? url + '\n' : ''}\n${foot}\n`,
  };
}

// Thư MIME (UTF-8, base64). Tiêu đề mã hoá RFC 2047 nên không chèn được dòng tiêu đề lạ.
function buildMime({ from, to, subject, html, text }) {
  const wrap = (s) => Buffer.from(s, 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n');
  const words = [];
  let cur = '';
  for (const ch of String(subject).replace(/[\r\n]+/g, ' ')) { if (Buffer.byteLength(cur + ch) > 42) { words.push(cur); cur = ''; } cur += ch; }
  if (cur) words.push(cur);
  const b = `qltb_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
  const part = (type, s) => `--${b}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrap(s)}\r\n`;
  return [
    ...(from && RE_MAIL.test(from) ? [`From: QLTB PTN <${from}>`] : []), `To: ${to.filter((a) => RE_MAIL.test(a)).join(',\r\n ')}`,
    `Subject: ${words.map((w) => `=?UTF-8?B?${Buffer.from(w, 'utf8').toString('base64')}?=`).join('\r\n ')}`,
    'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${b}"`, '', '',
  ].join('\r\n') + part('text/plain', text) + part('text/html', html) + `--${b}--\r\n`;
}

module.exports = { parseRecipients, mondayOf, buildDigest, buildAlert, buildMime, MAX_RECIPIENTS };
