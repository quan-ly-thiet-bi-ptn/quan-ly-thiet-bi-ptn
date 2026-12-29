'use strict';
// Đợt 5 – Máy đo độ dẻo nhanh P0/PRI (HD 16-12, QF 16-24, QF 16-25). Module THUẦN: không CSDL, không đồng hồ.
// Số đọc của máy theo đơn vị P0 = 0,01 mm. X-chart, En, dải bảo vệ dùng lại xchart.js, decision.js, mooney.js.
const D = require('./decision');
const M = require('./mooney');
const { addMonths, fmtDate } = require('./helpers');

const CATEGORY = 'Máy đo độ dẻo nhanh (P0/PRI)';
const isP0Category = (c) => /p0\/pri/i.test(String(c || '')); // nhận theo "P0/PRI" trong tên loại thiết bị
const SQL_P0 = (a) => `${a}.category ILIKE '%p0/pri%'`;
const CODES = ['90/TB', '92/TB', '155/TB', '160/TB', '162/TB', '172/TB'];
const UNIT = 'P0', N_SPEC = 3, U_LAB = 1.4255;
const PROVISIONAL = 'Tạm – căn chưa hiệu chuẩn';
const MATERIAL = { code: 'B&D/6-26', name: 'Mẫu chuẩn độ dẻo P0 B&D/6-26', kind: 'crm', unit: UNIT, assigned_value: 33.8, uncertainty: 1.3, coverage_k: 2, lot_no: 'B&D/6-26', certificate_no: 'Viện Nghiên cứu Cao su Việt Nam', expiry_date: '2027-02-08' };

// Giá trị mặc định – sửa ở trang Cấu hình (settings.p0_rules).
const RULES = { gauge_e: 0.01, gauge_r: 0.01, gauge_u_max: 0.003, cert_days: 30, trend_n: 2, trend_months: 3, gap_fail_n: 2, time_nom: 15, time_tol: 0.5, force_nom: 100, force_tol: 1, dia_nom: 10, dia_tol: 0.02 };
const FIELDS = [['gauge_e', 'Căn chuẩn: |E| tối đa (mm)', 0.001, 0.1], ['gauge_r', 'Căn chuẩn: ΔR tối đa (mm)', 0.001, 0.1], ['gauge_u_max', 'Căn chuẩn: U tối đa, lớn hơn thì cảnh báo (mm)', 0.0001, 0.05],
  ['cert_days', 'Nhắc trước khi GCN căn hết hạn (ngày)', 1, 180, true], ['trend_n', 'Cảnh báo xu hướng: số lần "Trước" Không đạt', 2, 20, true], ['trend_months', 'Cảnh báo xu hướng: trong số tháng', 1, 24, true],
  ['gap_fail_n', 'Hiệu chuẩn khe hở: số lần lỗi thì không đo mẫu', 1, 10, true], ['time_nom', 'Thời gian gia nhiệt, nén (s)', 1, 120], ['time_tol', 'Thời gian: giới hạn ± (s)', 0.05, 10],
  ['force_nom', 'Lực nén (N)', 1, 1000], ['force_tol', 'Lực nén: giới hạn ± (N)', 0.05, 50], ['dia_nom', 'Đường kính mâm trên (mm)', 1, 50], ['dia_tol', 'Đường kính mâm trên: giới hạn ± (mm)', 0.001, 1]];

const KINDS = { periodic: 'Định kỳ 6 tháng', initial: 'Ban đầu', repair: 'Sau sửa chữa', adhoc: 'Đột xuất' };
const PURPOSE = { gap_cal: 'Hiệu chuẩn khe hở', range_check: 'Kiểm tra trong dải đo' };
const GAP = { done: 'Hoàn tất', 'H:P1': 'Lỗi H:P1', 'H:P2': 'Lỗi H:P2', 'H:P3': 'Lỗi H:P3' };
const GAP_STATE = { none: 'Chưa làm', ok: 'Hoàn tất', retry: 'Lỗi, làm lại', fail: 'Không đạt – không đo mẫu' };
const ZERO_STATE = { none: 'Chưa nhập', ok: 'Đạt', bad: 'Không đo, báo Phụ trách thiết bị' };
const TONE = { none: 'neutral', ok: 'success', retry: 'warning', fail: 'danger', bad: 'danger' };
const EN_GUIDE = 'Vệ sinh mâm, kiểm tra căn, đo lại. Vẫn En > 1: kiểm tra nhiệt độ, thời gian (QF 16-25). Không khắc phục được: ngừng sử dụng, lập QF 16-07.';
const NO_FORCE = 'Chưa có chuẩn lực – kiểm soát gián tiếp bằng mẫu QC, mẫu chuẩn';
// Việc hằng ngày (HD 16-12 mục 13). special: nhập ở khối riêng, có đánh giá.
const TASKS = [{ name: 'Đèn "temp" xanh, mâm ổn định 100 °C' }, { name: 'Điểm 0 với giấy vấn thuốc', input_kind: 'so', unit: UNIT, special: 'p0_zero' }, { name: 'Hiệu chuẩn khe hở bằng căn 1 mm', special: 'p0_gap' },
  { name: 'Vệ sinh mâm, thay giấy lót mỗi mẫu' }, { name: 'Máy cân bằng, màn hình đọc rõ' }];

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const le = (a, b) => a <= b + 1e-9;
const isZero = (v) => Math.abs(v) < 1e-9;
const fx = (v, d = 1) => (isNum(v) ? (Math.abs(v) < 0.5 / 10 ** d ? 0 : v).toFixed(d).replace('.', ',').replace('-', '−') : '—');
const sg = (v, d = 4) => (isNum(v) && v > 0 && fx(v, d) !== fx(0, d) ? '+' : '') + fx(v, d);
const median = (xs) => { const s = xs.slice().sort((a, b) => a - b), m = s.length >> 1; return !s.length ? null : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- Căn chuẩn độ dày (mục 9.5) ----------
// Căn chưa có giấy chứng nhận: dùng giá trị danh định, kết quả ghi "Tạm".
const gaugeRef = (g) => (g.is_provisional ? g.nominal_mm : g.actual_mm);
const snapGauge = (g) => ({ id: g.id, code: g.code, purpose: g.purpose, nominal: g.nominal_mm, ref: gaugeRef(g), u: g.is_provisional ? null : g.u_mm, cert_no: g.is_provisional ? null : g.cert_no, cert_expiry: g.is_provisional ? null : g.cert_expiry, provisional: !!g.is_provisional });
const gaugeExpired = (g, date) => !g.is_provisional && !!g.cert_expiry && g.cert_expiry < date;

// ref: giá trị thực của căn (mm); R: 3 số đọc P0; zero2: điểm 0 sau (chỉ QF 16-25 phần D).
function evaluateGauge({ ref, zero, R, zero2 }, rules = RULES) {
  const mm = R.map((x) => x / 100), mean = D.mean(mm), E = mean - ref, dR = Math.max(...mm) - Math.min(...mm);
  const v = { E: le(Math.abs(E), rules.gauge_e), R: le(dR, rules.gauge_r), zero: isZero(zero), ...(zero2 === undefined ? {} : { zero2: isZero(zero2) }) };
  const why = [!v.E && `|E| = ${fx(Math.abs(E), 4)} mm > ${fx(rules.gauge_e, 3)} mm`, !v.R && `ΔR = ${fx(dR, 3)} mm > ${fx(rules.gauge_r, 3)} mm`, !v.zero && `điểm 0 = ${fx(zero)}`, v.zero2 === false && `điểm 0 sau = ${fx(zero2)} (máy trôi điểm 0)`].filter(Boolean);
  return { ref, zero, ...(zero2 === undefined ? {} : { zero2 }), R, mean, E, dR, v, why, verdict: why.length ? 'fail' : 'pass' };
}
// Kiểm tra hằng tuần. before, after: { zero, R } – after = null khi chưa nhập.
function evaluateWeekly({ gauge, before, after }, rules = RULES) {
  const ref = gauge.ref, b = evaluateGauge({ ref, ...before }, rules), errors = [];
  const needAfter = b.verdict === 'fail';
  if (!needAfter && after) errors.push('Phần "Trước" đã Đạt, không nhập phần "Sau hiệu chuẩn"');
  if (needAfter && !after) errors.push(`Phần "Trước hiệu chuẩn khe hở" Không đạt (${b.why.join('; ')}). Hiệu chuẩn khe hở, đo lại căn 3 lần rồi nhập phần "Sau hiệu chuẩn"`);
  const a = needAfter && after ? evaluateGauge({ ref, ...after }, rules) : null;
  return { before: b, after: a, needAfter, errors, verdict: errors.length ? null : (a || b).verdict, notify: needAfter, stop: !!a && a.verdict === 'fail' };
}
const inTrend = (list, today, rules = RULES) => list.filter((c) => !c.cancelled_at && c.before.verdict === 'fail' && c.date >= addMonths(today, -rules.trend_months) && c.date <= today).length;
const trendText = (code) => `Máy ${code} không ổn định – PT.TB kiểm tra đầy đủ theo HD 16-12 mục 9.4`;

// ---------- Hằng ngày: điểm 0, hiệu chuẩn khe hở ----------
// entries: các lần ghi trong ngày theo thứ tự, không kể đã huỷ.
function gapState(entries, rules = RULES) {
  const r = entries.map((e) => e.result), i = r.lastIndexOf('done'), bad = r.length - 1 - i;
  if (!r.length) return 'none';
  return bad === 0 ? 'ok' : bad >= rules.gap_fail_n ? 'fail' : 'retry';
}
const zeroState = (entries) => (!entries.length ? 'none' : isZero(entries[entries.length - 1].value) ? 'ok' : 'bad');
// Trước khi lưu mẫu QC, mẫu chuẩn → null nếu được đo, ngược lại là câu cảnh báo.
function gateText({ gap, zero, zeroValue }) {
  const bad = [];
  if (zero !== undefined && zero !== 'ok') bad.push(zero === 'none' ? 'điểm 0 chưa nhập' : `điểm 0 = ${fx(zeroValue)}, khác 0,0`);
  if (gap !== undefined && gap !== 'ok') bad.push({ none: 'chưa hiệu chuẩn khe hở', retry: 'hiệu chuẩn khe hở bị lỗi, chưa Hoàn tất', fail: 'hiệu chuẩn khe hở Không đạt – không đo mẫu' }[gap]);
  return bad.length ? `Kiểm tra máy P0 trong ngày: ${bad.join('; ')}` : null;
}

// ---------- QF 16-25 ----------
const guarded = (dev, T, U) => (T - U >= 0 && le(dev, T - U) ? 'pass' : dev > T + U + 1e-9 ? 'fail' : 'inconclusive');
// A. rows: [{ t, read, shown|null }]. Sai số chỉ thị chỉ để tham khảo.
function evaluateTemp({ set = 100, T = 1, U, corr, top, bottom }) {
  const plate = (rows, c) => {
    const p = M.evaluatePlate({ rows: rows.map((r) => ({ ...r, shown: isNum(r.shown) ? r.shown : r.read + c })), set, corr: c, U, T });
    const has = rows.some((r) => isNum(r.shown)), errs = p.rows.filter((r, i) => isNum(rows[i].shown)).map((r) => r.err);
    return { rows: p.rows.map((r, i) => (isNum(rows[i].shown) ? r : { ...r, shown: null, err: null })), max: p.st.actual.max, min: p.st.actual.min, dev: p.dev, corr: c, err: has ? D.mean(errs) : null, verdict: p.v.band };
  };
  const plates = { top: plate(top, corr[0]), bottom: plate(bottom, corr[1]) };
  return { set, T, U, corr, plates, lo: set - (T - U), hi: set + (T - U), verdict: M.worst([plates.top.verdict, plates.bottom.verdict]) };
}
// B
function evaluateTime({ heat, press }, rules = RULES) {
  const one = (xs) => { const mean = D.mean(xs); return { xs, mean, verdict: le(Math.abs(mean - rules.time_nom), rules.time_tol) ? 'pass' : 'fail' }; };
  const a = one(heat), b = one(press);
  return { heat: a, press: b, verdict: M.worst([a.verdict, b.verdict]) };
}
// C
const evaluateForce = ({ xs, U }, rules = RULES) => { const mean = D.mean(xs); return { xs, U, mean, verdict: guarded(Math.abs(mean - rules.force_nom), rules.force_tol, U) }; };
// D. lines: [{ gauge: ảnh chụp căn, before: { zero, R, zero2 }, after|null }]
function evaluateThickness(lines, rules = RULES) {
  const rows = lines.map((l) => {
    const b = evaluateGauge({ ref: l.gauge.ref, ...l.before }, rules), a = l.after ? evaluateGauge({ ref: l.gauge.ref, ...l.after }, rules) : null;
    return { gauge: l.gauge, before: b, after: a, verdict: (a || b).verdict };
  });
  return { rows, provisional: rows.some((r) => r.gauge.provisional), adjusted: rows.some((r) => r.before.verdict === 'fail' && r.verdict === 'pass'), verdict: M.worst(rows.map((r) => r.verdict)) };
}
// E
function evaluateInitial({ dia, surface, cutter }, rules = RULES) {
  const d = le(Math.abs(dia - rules.dia_nom), rules.dia_tol) ? 'pass' : 'fail';
  return { dia, diaVerdict: d, surface, cutter, verdict: M.worst([d, surface, cutter]) };
}
const overall = (parts) => M.worst(Object.values(parts).filter(Boolean).map((p) => p.verdict));

// Giấy chứng nhận của căn: hạn 1 năm nếu không ghi.
const certExpiry = (date) => addMonths(date, 12);
const certWarn = (g, today, rules = RULES) => {
  if (g.is_provisional || !g.cert_expiry) return null;
  const left = Math.round((Date.parse(g.cert_expiry) - Date.parse(today)) / 864e5);
  return left < 0 ? { late: true, text: `Giấy chứng nhận căn ${g.code} đã hết hạn ${fmtDate(g.cert_expiry)}` } : left <= rules.cert_days ? { late: false, text: `Giấy chứng nhận căn ${g.code} hết hạn ${fmtDate(g.cert_expiry)}` } : null;
};

module.exports = { CATEGORY, SQL_P0, isP0Category, CODES, UNIT, N_SPEC, U_LAB, PROVISIONAL, MATERIAL, RULES, FIELDS, KINDS, PURPOSE, GAP, GAP_STATE, ZERO_STATE, TONE, EN_GUIDE, NO_FORCE, TASKS,
  isZero, fx, sg, median, gaugeRef, snapGauge, gaugeExpired, evaluateGauge, evaluateWeekly, inTrend, trendText, gapState, zeroState, gateText, evaluateTemp, evaluateTime, evaluateForce, evaluateThickness, evaluateInitial, overall, certExpiry, certWarn };
