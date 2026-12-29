'use strict';
// Biểu đồ đường áp suất theo ngày (lần đọc đầu) của 1 vị trí, có đường danh định và giới hạn. SVG tĩnh, màu ở app.css (.xchart).
const h = require('./helpers');
const P = require('./pressure');

const W = 960, H = 260, L = 56, R = 150, T = 28, B = 34;
const p1 = (v) => Math.round(v * 10) / 10;

// points: [{ date, value, state, after, lower_limit, upper_limit, nominal }] cũ → mới, cùng đơn vị
function renderPressure(points, { unit, title }) {
  if (!points.length) return '';
  const ys = points.flatMap((p) => [p.value, p.lower_limit, p.upper_limit]);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo || 1) * 0.15; lo -= pad; hi += pad;
  const t0 = Date.parse(points[0].date), span = Math.max(1, (Date.parse(points[points.length - 1].date) - t0) / 864e5);
  const x = (d) => L + 14 + ((Date.parse(d) - t0) / 864e5 / span) * (W - L - R - 28);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const o = [`<svg class="xchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h.esc(title)}" xmlns="http://www.w3.org/2000/svg">`];
  // Giới hạn đổi giữa chừng → vẽ từng đoạn.
  const segs = [];
  points.forEach((p) => {
    const k = [p.lower_limit, p.nominal, p.upper_limit].join('|'), s = segs[segs.length - 1];
    if (s && s.k === k) s.to = p.date; else { if (s) s.next = p.date; segs.push({ k, p, from: p.date, to: p.date }); }
  });
  segs.forEach((s, i) => {
    const x1 = i ? x(s.from) : L, x2 = s.next ? x(s.next) : W - R;
    [[s.p.upper_limit, 'xc-act'], [s.p.nominal, 'xc-cl'], [s.p.lower_limit, 'xc-act']].forEach(([v, c]) => o.push(`<line class="${c}" x1="${p1(x1)}" x2="${p1(x2)}" y1="${p1(y(v))}" y2="${p1(y(v))}"/>`));
  });
  const z = segs[segs.length - 1].p;
  [[z.upper_limit, 'Giới hạn trên'], [z.nominal, 'Danh định'], [z.lower_limit, 'Giới hạn dưới']].forEach(([v, t]) => o.push(`<text class="xc-txt" x="${W - R + 6}" y="${p1(y(v) + 4)}">${t} ${P.fv(v, unit)}</text>`));
  o.push(`<path class="xc-line" d="${points.map((p, i) => `${i ? 'L' : 'M'}${p1(x(p.date))} ${p1(y(p.value))}`).join('')}"/>`);
  let lastX = -99;
  points.forEach((p) => {
    const cx = p1(x(p.date)), cy = p1(y(p.value));
    const mark = p.state === 'fail' ? `<rect class="xc-k" x="${p1(cx - 6)}" y="${p1(cy - 6)}" width="12" height="12"/>`
      : p.state !== 'pass' ? `<path class="xc-c" d="M${cx} ${p1(cy - 8)}L${p1(cx + 8)} ${cy}L${cx} ${p1(cy + 8)}L${p1(cx - 8)} ${cy}Z"/>` : `<circle class="xc-d" cx="${cx}" cy="${cy}" r="4.5"/>`;
    o.push(`<g><title>${h.esc(`${h.fmtDate(p.date)}: ${P.fv(p.value, unit)} ${unit}${p.after !== null && p.after !== undefined ? ` → ${P.fv(p.after, unit)} sau khi chỉnh` : ''} – ${P.STATE[p.state]}`)}</title><circle class="xc-hit" cx="${cx}" cy="${cy}" r="12"/>${mark}</g>`);
    if (cx - lastX >= 46) { o.push(`<text class="xc-txt xc-mid" x="${cx}" y="${H - B + 20}">${h.fmtDate(p.date).slice(0, 5)}</text>`); lastX = cx; }
  });
  o.push(`<text class="xc-txt" x="${L - 48}" y="${T - 12}">${h.esc(unit)}</text>`);
  for (let i = 0; i <= 4; i += 1) { const v = lo + ((hi - lo) * i) / 4; o.push(`<text class="xc-txt xc-end" x="${L - 8}" y="${p1(y(v) + 4)}">${h.fmtNum(Math.round(v * 100) / 100)}</text>`); }
  o.push('</svg>');
  return o.join('');
}

module.exports = { renderPressure };
