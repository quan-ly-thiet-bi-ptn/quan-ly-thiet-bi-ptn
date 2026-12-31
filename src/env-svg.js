'use strict';
// Biểu đồ nhiệt độ / độ ẩm của 1 tháng: giá trị thực, giới hạn kiểm soát (nét liền), giới hạn chấp nhận (nét đứt). Màu ở app.css (.xchart).
const h = require('./helpers');
const E = require('./env');

const W = 960, H = 260, L = 56, R = 170, T = 28, B = 34;
const p1 = (v) => Math.round(v * 10) / 10;

// points: [{ at: 'YYYY-MM-DDTHH:MM', value, grade }] cũ → mới; b: E.bounds(...).temp | .rh
function renderEnv(points, b, { kind, month }) {
  const { label, unit } = E.KIND[kind];
  if (!points.length) return '';
  const vals = [...points.map((p) => p.value), b.fl, b.fu];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || 1) * 0.08; lo -= pad; hi += pad;
  const days = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const x = (at) => L + ((Number(at.slice(8, 10)) - 1 + (Number(at.slice(11, 13)) + Number(at.slice(14, 16)) / 60) / 24) / days) * (W - L - R);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const o = [`<svg class="xchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h.esc(`${label} thực tháng ${month}, ${points.length} lần đo`)}" xmlns="http://www.w3.org/2000/svg">`];
  const lines = [[b.hi, 'xc-act', 'Kiểm soát'], [b.lo, 'xc-act', 'Kiểm soát'], ...(b.al <= b.au ? [[b.au, 'xc-warn', 'Chấp nhận'], [b.al, 'xc-warn', 'Chấp nhận']] : [])];
  lines.forEach(([v, c, t]) => { o.push(`<line class="${c}" x1="${L}" x2="${W - R}" y1="${p1(y(v))}" y2="${p1(y(v))}"/><text class="xc-txt" x="${W - R + 6}" y="${p1(y(v) + 4)}">${t} ${h.fmtNum(v)}</text>`); });
  o.push(`<path class="xc-line" d="${points.map((p, i) => `${i ? 'L' : 'M'}${p1(x(p.at))} ${p1(y(p.value))}`).join('')}"/>`);
  points.forEach((p) => {
    const cx = p1(x(p.at)), cy = p1(y(p.value));
    const mark = p.grade === 'fail' ? `<rect class="xc-k" x="${p1(cx - 6)}" y="${p1(cy - 6)}" width="12" height="12"/>`
      : p.grade === 'warn' ? `<path class="xc-c" d="M${cx} ${p1(cy - 8)}L${p1(cx + 8)} ${cy}L${cx} ${p1(cy + 8)}L${p1(cx - 8)} ${cy}Z"/>` : `<circle class="xc-d" cx="${cx}" cy="${cy}" r="4.5"/>`;
    o.push(`<g><title>${h.esc(`${h.fmtDate(p.at.slice(0, 10))} ${p.at.slice(11)}: ${h.fmtNum(p.value)} ${unit} – ${E.GRADE[p.grade]}`)}</title><circle class="xc-hit" cx="${cx}" cy="${cy}" r="12"/>${mark}</g>`);
  });
  for (let d = 1; d <= days; d += d === 1 ? 4 : 5) o.push(`<text class="xc-txt xc-mid" x="${p1(L + ((d - 0.5) / days) * (W - L - R))}" y="${H - B + 20}">${d}</text>`);
  o.push(`<text class="xc-txt" x="${L - 48}" y="${T - 12}">${unit}</text>`);
  for (let i = 0; i <= 4; i += 1) { const v = lo + ((hi - lo) * i) / 4; o.push(`<text class="xc-txt xc-end" x="${L - 8}" y="${p1(y(v) + 4)}">${h.fmtNum(Math.round(v * 10) / 10)}</text>`); }
  o.push('</svg>');
  return o.join('');
}

module.exports = { renderEnv };
