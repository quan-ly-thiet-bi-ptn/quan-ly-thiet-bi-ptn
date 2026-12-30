'use strict';
// Giờ hoạt động của thiết bị, tính từ nhật ký Bắt đầu / Kết thúc. Hàm thuần, không phụ thuộc web/CSDL.
// Các lượt chồng giờ trên cùng một máy chỉ tính một lần; lượt qua ngày, qua tháng được chia theo giờ Việt Nam.
const MIN = 60000, DAY = 86400000, VN = 7 * 3600000;
const LONG_HOURS = 12; // lượt dài hơn mức này: hỏi lại giờ kết thúc, phòng khi quên bấm

const ms = (t) => (t instanceof Date ? t : new Date(t)).getTime();
const vnDate = (t) => new Date(t + VN).toISOString().slice(0, 10);

function merge(list) {
  const out = [];
  [...list].filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]).forEach(([a, b]) => {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]);
  });
  return out;
}

const isLong = (l, now) => (l.end_at ? ms(l.end_at) : ms(now)) - ms(l.start_at) > LONG_HOURS * 60 * MIN;

// rows: usage_logs của các máy. → [{ equipment_id, months: [{ minutes, days, sessions }] × 12, open, long }]
// Lượt đang chạy tính đến `now`. Số lượt đếm ở tháng bắt đầu.
function yearHours(rows, year, now) {
  const from = Date.UTC(year, 0, 1) - VN, to = Date.UTC(year + 1, 0, 1) - VN, end = ms(now), by = new Map();
  for (const l of rows) {
    const a = ms(l.start_at), b = l.end_at ? ms(l.end_at) : end;
    if (a >= to || (b <= from && a < from)) continue;
    if (!by.has(l.equipment_id)) by.set(l.equipment_id, { equipment_id: l.equipment_id, spans: [], months: Array.from({ length: 12 }, () => ({ minutes: 0, days: 0, sessions: 0 })), open: 0, long: 0 });
    const g = by.get(l.equipment_id);
    g.spans.push([Math.max(a, from), Math.min(b, to)]);
    if (a >= from) g.months[Number(vnDate(a).slice(5, 7)) - 1].sessions += 1;
    if (!l.end_at) { g.open += 1; if (isLong(l, now)) g.long += 1; }
  }
  return [...by.values()].map(({ spans, ...g }) => {
    const days = new Set();
    merge(spans).forEach(([a, b]) => {
      for (let t = a; t < b;) {
        const d = vnDate(t), next = Math.min(b, Date.parse(`${d}T00:00:00Z`) - VN + DAY), m = g.months[Number(d.slice(5, 7)) - 1];
        m.minutes += (next - t) / MIN;
        if (!days.has(d)) { days.add(d); m.days += 1; }
        t = next;
      }
    });
    return g;
  });
}

// month = 0: cả năm.
const pick = (g, month) => (month ? [g.months[month - 1]] : g.months).reduce((s, m) => ({ minutes: s.minutes + m.minutes, days: s.days + m.days, sessions: s.sessions + m.sessions }), { minutes: 0, days: 0, sessions: 0 });
const hours = (minutes) => Math.round(minutes / 6) / 10;
const fmtHours = (minutes) => hours(minutes).toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
function fmtSpan(from, to) {
  const n = Math.max(0, Math.floor((ms(to) - ms(from)) / MIN)), hh = Math.floor(n / 60), mm = n % 60;
  return hh ? `${hh} giờ${mm ? ` ${mm} phút` : ''}` : `${mm} phút`;
}

module.exports = { yearHours, pick, hours, fmtHours, fmtSpan, isLong, LONG_HOURS };
