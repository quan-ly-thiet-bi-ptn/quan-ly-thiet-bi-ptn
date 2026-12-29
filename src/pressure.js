'use strict';
// Đợt 4b bổ sung – áp suất khí đóng khuôn máy Mooney Wallace (TCVN 6090-1: lực đóng khuôn 11,5 ± 0,5 kN, kiểm soát gián tiếp bằng áp suất).
// Hàm THUẦN: không đọc CSDL, không đọc đồng hồ. Ngày là chuỗi YYYY-MM-DD.
const { addDays, fmtNum, fmtDate } = require('./helpers');

const WALLACE = ['57/TB', '133/TB', '159/TB', '171/TB'];
const POS = { lower: 'mâm dưới', upper: 'mâm trên' };
const UNITS = { bar: 10, psi: 150 }; // đơn vị → giá trị lớn nhất hợp lý
// psi lấy đúng bảng của PTN (không quy đổi từ bar) – PTN chốt 29/12/2026.
const DEFAULTS = {
  bar: { lower: { nominal: 3.5, lower_limit: 3.4, upper_limit: 3.6 }, upper: { nominal: 5.2, lower_limit: 5.0, upper_limit: 5.4 } },
  psi: { lower: { nominal: 51.5, lower_limit: 49.5, upper_limit: 53.5 }, upper: { nominal: 75, lower_limit: 72, upper_limit: 78 } },
};
const TREND = { days: 7, count: 3 };
const STATE = { none: 'Chưa nhập', pass: 'Đạt', adjust: 'Cảnh báo', adjusted: 'Đạt sau khi chỉnh', fail: 'Không đạt – không đo mẫu' };
const TONE = { none: 'neutral', pass: 'success', adjust: 'warning', adjusted: 'success', fail: 'danger' };
const FAIL_HINT = 'Báo Phụ trách thiết bị, lập phiếu báo hư QF 16-07.';

const num = (v) => (v === null || v === undefined ? null : Number(v));
const fv = (v, unit) => { const s = fmtNum(num(v)); return unit === 'bar' && !s.includes(',') ? `${s},0` : s; };
const range = (l) => `${fv(l.lower_limit, l.unit)} – ${fv(l.upper_limit, l.unit)}`;

// Nhận dấu phẩy hoặc dấu chấm. → { value } | { empty } | { error }
function parseValue(raw, unit) {
  const s = String(raw ?? '').trim();
  if (!s) return { empty: true };
  const x = /^[+-]?\d+(?:[.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : NaN;
  if (Number.isNaN(x)) return { error: `"${s.slice(0, 20)}" không phải số` };
  if (!(x > 0)) return { error: 'chỉ nhận số dương' };
  if (x > UNITS[unit]) return { error: `${fmtNum(x)} ${unit} là giá trị vô lý (lớn hơn ${UNITS[unit]} ${unit}), kiểm tra lại số đã nhập` };
  return { value: x };
}
// Đúng biên là Đạt.
const evaluate = (value, l) => (value >= num(l.lower_limit) && value <= num(l.upper_limit) ? 'pass' : 'warn');

// first, after: dòng đã ghi của 1 vị trí trong 1 ngày.
function stateOf(first, after) {
  if (!first) return 'none';
  if (first.result === 'pass') return 'pass';
  if (!after) return 'adjust';
  return after.result === 'pass' ? 'adjusted' : 'fail';
}
const isDone = (state) => state !== 'none' && state !== 'adjust';
const isOk = (state) => state === 'pass' || state === 'adjusted';
const cellText = (first, after, digits = 1) => { const g = (r) => { const s = String(Math.round(Number(r.value) * 1000) / 1000), d = s.includes('.') ? s.split('.')[1].length : 0; return Number(r.value).toFixed(Math.max(d, digits)).replace('.', ','); }; return !first ? '' : after ? `${g(first)} → ${g(after)}` : g(first); };

// checks (chưa huỷ) → Map('ngày|vị trí' → { date, position, first, after, state })
function group(checks) {
  const m = new Map();
  checks.filter((c) => !c.cancelled_at).forEach((c) => {
    const k = `${c.check_date}|${c.position}`;
    if (!m.has(k)) m.set(k, { date: c.check_date, position: c.position, first: null, after: null });
    m.get(k)[c.is_after_adjust ? 'after' : 'first'] = c;
  });
  m.forEach((g) => { g.state = stateOf(g.first, g.after); });
  return m;
}

const warnText = (position, value, l) => `Áp suất ${POS[position]} = ${fv(value, l.unit)} ${l.unit}, ngoài giới hạn ${range(l)}. Chỉnh van điều áp về ${fv(l.nominal, l.unit)} ${l.unit} rồi nhập giá trị sau khi chỉnh.`;

// Giới hạn áp dụng tại 1 ngày: dòng có ngày bắt đầu gần nhất; cùng ngày thì lấy dòng lưu sau.
const limitAt = (limits, position, date) => limits.filter((l) => l.position === position && l.active_from <= date).sort((a, b) => a.active_from.localeCompare(b.active_from) || a.id - b.id).pop() || null;

// Số lần đọc đầu ngoài giới hạn trong 7 ngày (tính cả hôm nay). Hai mâm cùng ngày = 2 lần (PTN chốt 29/12/2026).
const adjustCount = (checks, today) => checks.filter((c) => !c.cancelled_at && !c.is_after_adjust && c.result === 'warn' && c.check_date > addDays(today, -TREND.days) && c.check_date <= today).length;
const trendText = (code, n) => `Áp suất máy ${code} phải chỉnh ${n} lần trong ${TREND.days} ngày – PT.TB kiểm tra van điều áp, đường khí.`;

// Trước khi lưu mẫu QC. states: { lower, upper } → null nếu được đo, ngược lại là câu cảnh báo.
function gateText(states) {
  const bad = Object.entries(states).filter(([, s]) => !isOk(s));
  if (!bad.length) return null;
  const say = { none: 'chưa nhập', adjust: 'ngoài giới hạn, chưa nhập giá trị sau khi chỉnh', fail: 'Không đạt' };
  return `Áp suất khí trong ngày: ${bad.map(([p, s]) => `${POS[p]} ${say[s]}`).join('; ')}`;
}

// Đọc ô nhập của 1 ngày. have: Map từ group(); field(name) đọc biểu mẫu. → { rows, errors }
function readForm({ limits, date, have, field }) {
  const rows = [], errors = [];
  for (const position of Object.keys(POS)) {
    const l = limitAt(limits, position, date);
    const name = `Áp suất ${POS[position]}`, g = have.get(`${date}|${position}`) || {};
    if (!l && !g.first) continue;
    const base = g.first ? { unit: g.first.unit, nominal: g.first.nominal, lower_limit: g.first.lower_limit, upper_limit: g.first.upper_limit } : { unit: l.unit, nominal: l.nominal, lower_limit: l.lower_limit, upper_limit: l.upper_limit };
    const a = parseValue(field(`pf_${position}`), base.unit), b = parseValue(field(`pa_${position}`), base.unit), note = field(`pn_${position}`);
    if (a.error) { errors.push(`${name}: ${a.error}`); continue; }
    if (b.error) { errors.push(`${name} sau khi chỉnh: ${b.error}`); continue; }
    if (a.empty && b.empty) { if (note) errors.push(`${name}: có ghi chú nhưng chưa nhập giá trị`); continue; }
    if (!a.empty && g.first) { errors.push(`${name}: đã có người ghi lần đọc đầu`); continue; }
    if (a.empty && !g.first) { errors.push(`${name}: nhập lần đọc đầu trước`); continue; }
    const result = g.first ? g.first.result : evaluate(a.value, base);
    if (!b.empty && result === 'pass') { errors.push(`${name}: lần đọc đầu đã Đạt, không nhập giá trị sau khi chỉnh`); continue; }
    if (!b.empty && g.after) { errors.push(`${name}: đã có giá trị sau khi chỉnh`); continue; }
    if (!a.empty) rows.push({ position, ...base, value: a.value, result, is_after_adjust: false, note: b.empty ? note : null });
    if (!b.empty) rows.push({ position, ...base, value: b.value, result: evaluate(b.value, base), is_after_adjust: true, note });
  }
  return { rows, errors };
}

// Dòng áp suất trên QF 16-10 của 1 tháng. days: [ngày | null]. → { rows: [{ name, cells }], notes: [câu] }
function monthRows({ limits, checks, days, idle = new Set() }) {
  const ds = days.filter(Boolean), last = ds[ds.length - 1], g = group(checks), rows = [], notes = [];
  for (const position of Object.keys(POS)) {
    const used = [...new Set([...ds.map((d) => limitAt(limits, position, d)).filter(Boolean).map((l) => l.unit), ...[...g.values()].filter((x) => x.position === position && x.first && ds.includes(x.date)).map((x) => x.first.unit)])];
    used.forEach((unit) => rows.push({ name: `Áp suất ${POS[position]} (${unit})`, cells: days.map((d) => {
      const x = d && g.get(`${d}|${position}`);
      if (!x || !x.first) return { text: d && idle.has(d) ? '–' : '' };
      if (x.first.unit !== unit) return { text: '' };
      return { text: cellText(x.first, x.after, unit === 'bar' ? 1 : 0), bad: x.state === 'fail', warn: x.state === 'adjust' || x.state === 'adjusted' };
    }) }));
    const seen = [...new Set(ds.map((d) => limitAt(limits, position, d)).filter(Boolean))];
    if (seen.length) notes.push(`${POS[position]} ${seen.map((l) => `${range(l)} ${l.unit}, danh định ${fv(l.nominal, l.unit)}${seen.length > 1 ? ` (từ ${fmtDate(l.active_from)})` : ''}`).join('; ')}`);
  }
  const abnormal = [...g.values()].filter((x) => x.state === 'fail' || x.state === 'adjust').filter((x) => x.date <= last && x.date >= ds[0]).sort((a, b) => a.date.localeCompare(b.date))
    .map((x) => ({ date: x.date, text: `Áp suất ${POS[x.position]} ${cellText(x.first, x.after, x.first.unit === 'bar' ? 1 : 0)} ${x.first.unit}: ${x.state === 'fail' ? 'Không đạt' : 'ngoài giới hạn, chưa nhập giá trị sau khi chỉnh'}` }));
  return { rows, notes, abnormal };
}

module.exports = { WALLACE, POS, UNITS, DEFAULTS, TREND, STATE, TONE, FAIL_HINT, fv, range, parseValue, evaluate, stateOf, isDone, isOk, cellText, group, warnText, limitAt, adjustCount, trendText, gateText, readForm, monthRows };
