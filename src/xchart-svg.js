'use strict';
// Vẽ X-chart (D7.1 mục 9) thành SVG tĩnh – dùng cho màn hình và bản in. Màu ở public/css/app.css (CSP không cho style nội tuyến).
// C / K luôn kèm hình dạng và chữ riêng, không chỉ dựa vào màu.
const h = require('./helpers');
const X = require('./xchart');

const W = 960, H = 340, L = 56, R = 96, T = 40, B = 46;
const f = (v) => h.fmtNum(Math.round(v * 100) / 100);
const p1 = (v) => Math.round(v * 10) / 10;

// points: [{ value, grade, date, session, lot, CL, sigma, tam, url, note }] cũ → mới
function renderChart(points, rules = X.RULES, { unit = '', title = 'X-chart' } = {}) {
  if (!points.length) return '';
  const segs = [];
  points.forEach((p, i) => {
    const s = segs[segs.length - 1];
    if (s && s.lot === p.lot && s.CL === p.CL && s.sigma === p.sigma && s.tam === p.tam) s.to = i;
    else segs.push({ lot: p.lot, CL: p.CL, sigma: p.sigma, tam: p.tam, from: i, to: i, newLot: !s || s.lot !== p.lot });
  });
  const ys = [...points.map((p) => p.value), ...segs.flatMap((s) => { const b = X.bands(s, rules); return [b.actLow, b.actHigh]; })];
  let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = (hi - lo || 1) * 0.08; lo -= pad; hi += pad;
  const step = (W - L - R) / points.length;
  const x = (i) => L + step * (i + 0.5);
  const y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  const o = [`<svg class="xchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${h.esc(title)}" xmlns="http://www.w3.org/2000/svg">`];
  segs.forEach((s, si) => {
    const x1 = L + step * s.from, x2 = L + step * (s.to + 1), b = X.bands(s, rules);
    const line = (v, cls) => o.push(`<line class="${cls}" x1="${p1(x1)}" x2="${p1(x2)}" y1="${p1(y(v))}" y2="${p1(y(v))}"/>`);
    line(b.actHigh, 'xc-act'); line(b.actLow, 'xc-act'); line(b.warnHigh, 'xc-warn'); line(b.warnLow, 'xc-warn'); line(s.CL, 'xc-cl');
    if (s.newLot && si > 0) o.push(`<line class="xc-lot" x1="${p1(x1)}" x2="${p1(x1)}" y1="${T - 8}" y2="${H - B}"/>`);
    // Nhãn lô: nằm dòng trên; đoạn hẹp quá thì chỉ hiện khi rê chuột.
    const label = `${s.newLot ? `Lô ${s.lot}` : ''}${s.tam ? `${s.newLot ? ' – ' : ''}GIỚI HẠN TẠM` : ''}`;
    if (label) o.push(x2 - x1 >= label.length * 6.4 || segs.length === 1 ? `<text class="${s.tam ? 'xc-tam' : 'xc-txt'}" x="${p1(x1 + 4)}" y="${T - 16}">${h.esc(label)}</text>` : `<rect class="xc-hit" x="${p1(x1)}" y="0" width="${p1(x2 - x1)}" height="${T}"><title>${h.esc(label)}</title></rect>`);
    if (si === segs.length - 1) [[b.actHigh, `+${rules.action_k}σ`], [b.warnHigh, `+${rules.warn_k}σ`], [s.CL, 'CL'], [b.warnLow, `−${rules.warn_k}σ`], [b.actLow, `−${rules.action_k}σ`]]
      .forEach(([v, t]) => o.push(`<text class="xc-txt" x="${W - R + 6}" y="${p1(y(v) + 4)}">${t} ${f(v)}</text>`));
  });
  let path = '';
  points.forEach((p, i) => { path += `${i && points[i - 1].lot === p.lot ? 'L' : 'M'}${p1(x(i))} ${p1(y(p.value))}`; });
  o.push(`<path class="xc-line" d="${path}"/>`);
  const every = Math.max(1, Math.ceil(points.length / 16));
  points.forEach((p, i) => {
    const cx = p1(x(i)), cy = p1(y(p.value));
    const mark = p.grade === 'K' ? `<rect class="xc-k" x="${p1(cx - 6)}" y="${p1(cy - 6)}" width="12" height="12"/>`
      : p.grade === 'C' ? `<path class="xc-c" d="M${cx} ${p1(cy - 8)}L${p1(cx + 8)} ${cy}L${cx} ${p1(cy + 8)}L${p1(cx - 8)} ${cy}Z"/>` : `<circle class="xc-d" cx="${cx}" cy="${cy}" r="4.5"/>`;
    const tip = `${h.fmtDate(p.date)}${p.session ? ' ' + p.session : ''}: ${f(p.value)}${unit ? ' ' + unit : ''} – ${X.GRADE[p.grade]}${p.note ? ' – ' + p.note : ''} (lô ${p.lot})`;
    const letter = p.grade === 'D' ? '' : `<text class="xc-g" x="${cx}" y="${p1(p.value >= p.CL ? cy - 12 : cy + 21)}">${p.grade}</text>`;
    const g = `<g><title>${h.esc(tip)}</title><circle class="xc-hit" cx="${cx}" cy="${cy}" r="12"/>${mark}${letter}</g>`;
    o.push(p.url ? `<a href="${h.esc(p.url)}" aria-label="${h.esc(tip)}">${g}</a>` : g);
    if (i % every === 0) o.push(`<text class="xc-txt xc-mid" x="${cx}" y="${H - B + 18}">${h.fmtDate(p.date).slice(0, 5)}</text>`);
  });
  o.push(`<text class="xc-txt" x="${L - 48}" y="${T - 16}">${h.esc(unit)}</text>`);
  for (let i = 0; i <= 4; i += 1) { const v = lo + ((hi - lo) * i) / 4; o.push(`<text class="xc-txt xc-end" x="${L - 8}" y="${p1(y(v) + 4)}">${f(v)}</text>`); }
  o.push('</svg>');
  return o.join('');
}

module.exports = { renderChart };
