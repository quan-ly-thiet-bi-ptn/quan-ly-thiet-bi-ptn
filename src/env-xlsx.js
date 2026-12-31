'use strict';
// QF 14-01 dạng Excel, A4 dọc, cùng nội dung với bản in (views/env/print-1401.ejs).
const h = require('./helpers');
const E = require('./env');
const M = require('./env-month');

const FILL = { fail: 'FDE2E1', warn: 'FFF2CC' };
const deviceLine = (d) => `Thiết bị sử dụng: ${d.code}    Ngày HC: ${d.cert_date ? h.fmtDate(d.cert_date) : '—'}    Tem HC: ${d.cert_no || '—'}${d.period ? `    (${d.period})` : ''}`;
// Chữ ký: đã xem xét và không có số liệu đổi sau đó thì ghi tên, ngày.
const reviewed = (d) => (d.reviews.length && !d.changed ? { name: d.reviews[0].by || '', date: `Đã xem xét ${h.fmtDate(h.tsToLocalInput(d.reviews[0].reviewed_at).slice(0, 10))}` } : null);

function sheet1401(d, pr) {
  const { a, m } = d, T = `Nhiệt độ (${h.fmtNum(m.L.temp_min)} ÷ ${h.fmtNum(m.L.temp_max)}) °C`, R = m.rh ? `Độ ẩm (${h.fmtNum(m.L.rh_min)} ÷ ${h.fmtNum(m.L.rh_max)}) %` : null, G = 'Đánh giá';
  const cols = [['Ngày', 6], ['Thời gian', 8], ['Đọc', 7.5, T], ['Thực', 7.5, T], ...(R ? [['Đọc', 7.5, R], ['Thực', 7.5, R]] : []), ['Đạt', 6.5, G], ['Cần\nchú ý', 7.5, G], ['Không\nđạt', 7.5, G], ['Người kiểm tra', 18], ['Ghi chú', 26]];
  const rows = [], rowFills = [], merges = [];
  m.days.forEach((x) => {
    const at = rows.length;
    x.rows.forEach(({ r, note }, i) => {
      const tick = (g) => (r && r.grade === g ? '✓' : '');
      rows.push([i ? '' : x.day, r ? r.time : '', r ? r.temp_read : '', r ? r.temp_true : '', ...(R ? [r ? r.rh_read : '', r ? r.rh_true : ''] : []), tick('pass'), tick('warn'), tick('fail'), r ? r.by || '' : '', note]);
      rowFills.push(r && FILL[r.grade] ? [null, ...Array(cols.length - 1).fill(FILL[r.grade])] : null);
    });
    merges.push([0, at, rows.length - 1]);
  });
  const ok = reviewed(d);
  return {
    name: `QF 14-01 ${m.month}`, rows, rowFills, merges,
    columns: cols.map(([header, width], i) => ({ header, width, left: i === cols.length - 1 })),
    form: {
      look: 'log', portrait: true, left: [pr.org_line1, pr.org_line2], right: ['', ''], title: 'BẢNG THEO DÕI ĐIỀU KIỆN MÔI TRƯỜNG', titleSize: 16, code: 'QF 14-01',
      subtitle: [`Tháng ${m.month.slice(5)} năm ${m.month.slice(0, 4)}`], groups: cols.map((c) => c[2] || null),
      lines: [`Khu vực: ${a.name}`, ...m.heads.flatMap((x) => [deviceLine(x), ...x.lines.flatMap((l) => [l.coef, l.limits])])],
      after: [`Thống kê tháng. ${M.statText(m.stats).join('. ')}.`, ...(d.reviews.length && d.reviews[0].comment ? [`Nhận xét của PT.KT: ${d.reviews[0].comment}`] : [])],
      footnote: E.RULE_TEXT,
      signs: [{ title: 'Người theo dõi', name: m.watchers.join(', ') }, { title: 'Phụ trách Kỹ thuật – xem xét', name: ok ? `${ok.name} (${ok.date})` : '' }],
    },
  };
}

module.exports = { sheet1401, deviceLine, reviewed };
