'use strict';
// Đợt 7 – Điều kiện môi trường (TT 14 mục 5.4). Hàm THUẦN: không đọc CSDL, không đọc đồng hồ.
// Giá trị thực = giá trị đọc + số hiệu chính. Quy tắc quyết định: dải bảo vệ w = U, dùng chung src/decision.js.
const { decide } = require('./decision');
const { fmtNum } = require('./helpers');

const GRADE = { pass: 'Đạt', warn: 'Cần chú ý', fail: 'Không đạt' };
const TONE = { pass: 'success', warn: 'warning', fail: 'danger' };
const FLAG = { overdue: 'Thiết bị quá hạn HC', broken: 'Thiết bị hỏng / ngừng sử dụng' };
const TARGET = { kt: 'PT.KT', cl: 'PT.CL' };
const REMIND = { first: 10, second: 16 }; // giờ nhắc
const KIND = {
  temp: { label: 'Nhiệt độ', unit: '°C', min: 0, max: 60 },
  rh: { label: 'Độ ẩm', unit: '%RH', min: 0, max: 100 },
};
const TOO_COARSE = 'Thiết bị không đủ chính xác cho khu vực này';
const WARN_TEXT = 'Điều kiện môi trường sát giới hạn. Kiểm tra điều hòa / hút ẩm, đo lại sau 30 – 60 phút.';
const FAIL_TEXT = 'Điều kiện môi trường KHÔNG ĐẠT. Báo ngay PT.KT hoặc PT.CL và ghi hành động đã làm.';
const RULE_TEXT = 'Đánh giá theo giá trị thực (= giá trị đọc + số hiệu chính), có tính độ không đảm bảo đo U (dải bảo vệ, HD 16-02 mục 8.2): Đạt khi trong giới hạn chấp nhận; Không đạt khi vượt giới hạn kiểm soát quá U; còn lại là Cần chú ý (không kết luận được).';

const FROM_DECISION = { pass: 'pass', inconclusive: 'warn', fail: 'fail' };
const RANK = { pass: 0, warn: 1, fail: 2 };
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const sg = (v) => (v > 0 ? `+${fmtNum(v)}` : v < 0 ? `−${fmtNum(-v)}` : '0');

const judge = (x, lo, hi, U) => FROM_DECISION[decide({ E: x, LL: lo, UL: hi, w: U }).verdict];
const worst = (...gs) => gs.filter(Boolean).reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'pass');
const tooCoarse = (lo, hi, U) => U >= (hi - lo) / 2 - 1e-9;

// Giới hạn kiểm soát, giới hạn chấp nhận (đã trừ U) và mức Không đạt. L: { temp_min, temp_max, rh_min, rh_max }, dev: dòng env_area_devices.
function bounds(L, dev) {
  const one = (lo, hi, c, U) => ({ lo, hi, c, U, al: r6(lo + U), au: r6(hi - U), fl: r6(lo - U), fu: r6(hi + U), coarse: tooCoarse(lo, hi, U) });
  return {
    temp: one(n(L.temp_min), n(L.temp_max), n(dev.temp_correction), n(dev.temp_u)),
    rh: L.rh_min === null || L.rh_min === undefined ? null : one(n(L.rh_min), n(L.rh_max), n(dev.rh_correction) || 0, n(dev.rh_u) || 0),
  };
}
const limitsOf = (area) => ({ temp_min: n(area.temp_min), temp_max: n(area.temp_max), rh_min: area.rh_controlled ? n(area.rh_min) : null, rh_max: area.rh_controlled ? n(area.rh_max) : null });

function evaluate({ temp, rh }, L, dev) {
  const b = bounds(L, dev), temp_true = r6(temp + b.temp.c), temp_grade = judge(temp_true, b.temp.lo, b.temp.hi, b.temp.U);
  const rh_true = b.rh ? r6(rh + b.rh.c) : null, rh_grade = b.rh ? judge(rh_true, b.rh.lo, b.rh.hi, b.rh.U) : null;
  return { temp_true, rh_true, temp_grade, rh_grade, grade: worst(temp_grade, rh_grade), needAction: worst(temp_grade, rh_grade) === 'fail' };
}

// Số người dùng gõ (dấu phẩy hoặc chấm) → { value } | { error }
function parseReading(raw, kind) {
  const k = KIND[kind], s = String(raw ?? '').trim().replace(/−/g, '-');
  if (!s) return { error: `Nhập ${k.label.toLowerCase()} đọc trên thiết bị.` };
  if (!/^[+-]?\d{1,4}([.,]\d{1,3})?$/.test(s)) return { error: `${k.label}: chỉ nhập số, ví dụ 27 hoặc 27,5.` };
  const value = Number(s.replace(',', '.'));
  if (value < k.min || value > k.max) return { error: `${k.label} nhập sai: ${fmtNum(value)} ${k.unit} ngoài khoảng ${k.min} – ${k.max} ${k.unit}.` };
  return { value };
}
const offStep = (v, step) => { const s = n(step); return !!s && Math.abs(v / s - Math.round(v / s)) > 1e-6; };

// Thiết bị của khu vực vào ngày d. Trùng ngày đổi thiết bị → lấy dòng mới nhất.
const deviceAt = (rows, d) => rows.filter((x) => x.from_date <= d && (!x.to_date || d <= x.to_date)).sort((a, b) => b.id - a.id)[0] || null;
const deviceFlag = (dev, d) => (['broken', 'retired'].includes(dev.status) ? 'broken' : dev.requires_calibration !== false && dev.due_date && dev.due_date < d ? 'overdue' : null);

// Dải đỏ: lần Không đạt gần nhất chưa có lần Đạt nào sau đó. rows: [{ grade, at }] thứ tự bất kỳ.
function openFail(rows) {
  const last = rows.filter((r) => r.grade !== 'warn').sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : b.id - a.id))[0];
  return last && last.grade === 'fail' ? last : null;
}

// Nhắc đo trong ngày → null | { level: 1|2, text }
function reminder({ count, min, hour, workday }) {
  if (!workday || count >= min) return null;
  if (hour >= REMIND.second) return { level: 2, text: `Môi trường: mới đo ${count}/${min} lần hôm nay` };
  if (hour >= REMIND.first && count === 0) return { level: 1, text: 'Môi trường: hôm nay chưa đo lần nào' };
  return null;
}

function stats(rows) {
  const of = (k) => { const xs = rows.map((r) => r[k]).filter((x) => x !== null && x !== undefined); return xs.length ? { min: Math.min(...xs), max: Math.max(...xs), mean: xs.reduce((s, x) => s + x, 0) / xs.length } : null; };
  return { n: rows.length, temp: of('temp_true'), rh: of('rh_true'), warn: rows.filter((r) => r.grade === 'warn').length, fail: rows.filter((r) => r.grade === 'fail').length };
}
const mean1 = (x) => (Math.round((x + Number.EPSILON) * 10) / 10).toFixed(1).replace('.', ',');

const range = (lo, hi, unit) => `${fmtNum(lo)} ÷ ${fmtNum(hi)} ${unit}`;
// Giới hạn chấp nhận dạng chữ; U quá lớn thì không còn khoảng Đạt.
const acceptText = (b, unit) => (b.al > b.au ? `không có (U quá lớn)` : range(b.al, b.au, unit));
function lines(b) {
  const j = (f) => ['temp', 'rh'].filter((k) => b[k]).map((k) => f(b[k], k));
  return {
    coef: `Số hiệu chính: ${j((x, k) => `${k === 'temp' ? 'nhiệt độ' : 'độ ẩm'} ${sg(x.c)} ${KIND[k].unit}`).join('; ')}. Độ không đảm bảo đo (k = 2): ${j((x, k) => `${k === 'temp' ? 'nhiệt độ' : 'độ ẩm'} U = ${fmtNum(x.U)} ${KIND[k].unit}`).join('; ')}.`,
    limits: `Giới hạn kiểm soát: ${j((x, k) => range(x.lo, x.hi, KIND[k].unit)).join('; ')}. Giới hạn chấp nhận (đã trừ U): ${j((x, k) => acceptText(x, KIND[k].unit)).join('; ')}.`,
  };
}

// Ghi chú trên bản in = ghi chú + hành động đã làm; thiết bị quá hạn / hỏng thì ghi thêm lý do.
const noteOf = (r) => [r.note, r.action_taken && `Xử lý: ${r.action_taken}`, r.device_flag && `${FLAG[r.device_flag]}: ${r.flag_reason}`].filter(Boolean).join('; ');

module.exports = { GRADE, TONE, FLAG, TARGET, REMIND, KIND, TOO_COARSE, WARN_TEXT, FAIL_TEXT, RULE_TEXT, bounds, limitsOf, evaluate, judge, worst, tooCoarse, parseReading, offStep, deviceAt, deviceFlag, openFail, reminder, stats, mean1, range, acceptText, lines, noteOf, sg };
