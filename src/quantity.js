'use strict';
// Đọc "số + đơn vị" từ chữ ghi trên GCN / biểu mẫu (C1, D4.1). Module thuần, có test.
// Quy ước Việt Nam: dấu phẩy là phần thập phân; dấu chấm trong "2.000", "14.000" là phân cách hàng nghìn.
// Mọi cách hiểu "không hiển nhiên" được ghi vào notes để PTN xác nhận ở bước chạy thử.

const UNIT_ALIASES = [
  [/^(0|o|º|°|độ)\s*c$/i, '°C'],
  [/^v(òng)?\s*\/\s*ph(út)?$/i, 'v/ph'],
  [/^rpm$/i, 'v/ph'],
  [/^(µ|u|μ)m$/i, 'µm'],
  [/^%\s*rh$/i, '%RH'],
  [/^ph$/i, 'pH'],
  [/^(phút|ph|min)$/i, 'phút'],
  [/^(giây|sec|s)$/i, 's'],
];

function normUnit(u) {
  let s = String(u || '').trim().replace(/^\((.*)\)$/, '$1').trim();
  if (!s) return '';
  for (const [re, to] of UNIT_ALIASES) if (re.test(s)) return to;
  return s;
}

// Chuỗi số kiểu VN → Number. Trả { value, note }.
function parseNumber(raw) {
  let s = raw.replace(/\s+/g, '');
  let note = null;
  if (s.includes(',') && s.includes('.')) { s = s.replace(/\./g, '').replace(',', '.'); note = 'dấu chấm hiểu là phân cách hàng nghìn'; }
  else if (s.includes(',')) s = s.replace(',', '.');
  else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) { note = `"${raw.trim()}" hiểu là ${s.replace(/\./g, '')} (dấu chấm phân cách hàng nghìn)`; s = s.replace(/\./g, ''); }
  const value = Number(s);
  return Number.isFinite(value) ? { value, note } : null;
}

function parseQuantity(text, { fallbackUnit = '' } = {}) {
  if (text === null || text === undefined) return { ok: false, empty: true, reason: 'Trống' };
  const original = String(text).trim();
  if (!original) return { ok: false, empty: true, reason: 'Trống' };
  const notes = [];
  let s = original.replace(/−|–/g, '-');
  let plusMinus = false;
  if (/^±/.test(s)) { plusMinus = true; s = s.replace(/^±\s*/, ''); }
  // Dấu đứng tách khỏi số: "+ 0,2" / "- 3,0"
  s = s.replace(/^([+-])\s+/, '$1');
  const m = s.match(/^([+-]?\d[\d.,]*(?:\s\d{3})*)\s*(.*)$/);
  if (!m) return { ok: false, reason: `Không đọc được số trong "${original}"` };
  let numStr = m[1];
  let unitStr = m[2];
  // Đơn vị độ C dính liền vào số: "1000C" → 100 °C (chữ "0C" là cách gõ °C).
  if (/^c$/i.test(unitStr) && /0$/.test(numStr) && !/\s/.test(original.replace(/^[±+\-]\s*/, ''))) {
    numStr = numStr.slice(0, -1);
    unitStr = '°C';
    notes.push(`"${original}" ghi dính đơn vị – hiểu là ${numStr} °C`);
  }
  const n = parseNumber(numStr);
  if (!n) return { ok: false, reason: `Không đọc được số trong "${original}"` };
  if (n.note) notes.push(n.note);
  let unit = normUnit(unitStr);
  if (!unit && fallbackUnit) { unit = normUnit(fallbackUnit); notes.push(`không ghi đơn vị – lấy "${unit}" theo cột độ KĐBĐ`); }
  return { ok: true, value: n.value, unit, plusMinus, notes, original };
}

// Quy đổi đơn vị cùng loại (khối lượng, chiều dài, thời gian). Khác loại → null.
const FACTORS = {
  mass: { kg: 1e6, g: 1e3, mg: 1, 'µg': 1e-3 },
  length: { m: 1e6, mm: 1e3, 'µm': 1, nm: 1e-3 },
  time: { 'giờ': 3600, h: 3600, 'phút': 60, s: 1 },
};
function convert(value, from, to) {
  const f = normUnit(from), t = normUnit(to);
  if (f === t) return value;
  for (const g of Object.values(FACTORS)) if (f in g && t in g) return (value * g[f]) / g[t];
  return null;
}

module.exports = { parseQuantity, parseNumber, normUnit, convert };
