'use strict';
// D7.5, D7.6 – Hiệu chuẩn mômen, tốc độ rôto (QF 16-22) và nhiệt độ mâm (QF 16-23) máy Mooney. Module THUẦN: không CSDL, không đồng hồ.
// Căn cứ: HD 16-08 mục 9, 10, 11 và Phụ lục 1; HD 16-02 mục 8.2, 8.3.
const D = require('./decision');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const r2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const vn = (v, d = 2) => (isNum(v) ? String(Math.round(v * 10 ** d) / 10 ** d).replace('.', ',') : '—');
const le = (a, b) => a <= b + 1e-9;
const worst = (vs) => (vs.includes('fail') ? 'fail' : vs.includes('inconclusive') ? 'inconclusive' : 'pass');

// Giá trị mặc định – sửa ở trang Cấu hình (settings.mooney_rules).
const RULES = { g: 9.7821, u_g: 0.0005, mu_factor: 0.083, zero_max: 0.5, revs: 10, ind_max: 0.25, fluct_max: 0.5, temp_minutes: 10, temp_step: 2, cal_corr_max: 0.25, cal_u_max: 0.5 };
const FIELDS = [['g', 'Gia tốc trọng trường g tại PTN (m/s²)', 9.7, 9.9], ['u_g', 'Độ KĐBĐ chuẩn của g (m/s²)', 0, 0.01], ['mu_factor', 'Hệ số N·m cho 1 MU', 0.05, 0.1], ['zero_max', 'Điểm 0: giới hạn ± (MU)', 0.1, 5],
  ['revs', 'Số vòng khi đo tốc độ rôto', 1, 100, true], ['ind_max', 'Nhiệt độ mâm: sai số chỉ thị trung bình tối đa (°C)', 0.05, 5], ['fluct_max', 'Nhiệt độ mâm: dao động tối đa (°C)', 0.05, 5],
  ['temp_minutes', 'Nhiệt độ mâm: thời gian theo dõi (phút)', 2, 60, true], ['temp_step', 'Nhiệt độ mâm: khoảng cách giữa 2 lần đọc (phút)', 1, 30, true],
  ['cal_corr_max', 'GCN nhiệt độ mâm: |số hiệu chính| tối đa khi không phải áp dụng (°C)', 0.05, 5], ['cal_u_max', 'GCN nhiệt độ mâm: U tối đa khi áp dụng số hiệu chính (°C)', 0.05, 5]];
const minutesOf = (R) => { const o = []; for (let t = 0; t <= R.temp_minutes; t += R.temp_step) o.push(t); return o; };

const METHODS = { torque: 'Bộ quả cân (HD 16-08 mục 9.4)', torque_sw: 'Chức năng Calibrate của phần mềm máy (HD 16-08 mục 9.5)' };
const REASONS = { periodic: 'Định kỳ', opened: 'Sau tháo khuôn / thay bi dầm U', repair: 'Sau sửa chữa', reference: 'Mẫu chuẩn / mẫu QC không đạt' };
const SOURCE_REASON = { task: 'opened', repair: 'repair', en: 'reference', qc: 'reference' };

// MU_ref làm tròn 2 chữ số TRƯỚC khi trừ, đúng số in trên biên bản (D7.5 mục 4).
const torqueNm = (grams, r_mm, R = RULES) => (grams / 1000) * R.g * (r_mm / 1000);
const muRef = (grams, r_mm, R = RULES) => r2(torqueNm(grams, r_mm, R) / R.mu_factor);

// U₀ (k = 2, không kể độ phân giải) theo HD 16-08 Phụ lục 1: khối lượng, g, bán kính, ma sát puly (± %, phân bố chữ nhật).
function momentU0({ m1, m2, U1 = 0, U2 = 0, k = 2, r, Ur = 0, friction = 0, R = RULES }) {
  const rel = [((U1 + U2) / k) / (m1 + m2), R.u_g / R.g, (Ur / 2) / r, friction / 100 / Math.sqrt(3)];
  return 2 * muRef(m1 + m2, r, R) * Math.sqrt(rel.reduce((s, x) => s + x * x, 0));
}

function zeroOf(xs, R) {
  return { readings: xs, mean: D.mean(xs), ref: 0, E: D.mean(xs), verdict: xs.every((x) => le(Math.abs(x), R.zero_max)) ? 'pass' : 'fail' };
}
function pointOf(xs, ref, T) {
  const m = D.mean(xs), E = m - ref;
  return { readings: xs, mean: m, ref, E, verdict: le(Math.abs(E), T) ? 'pass' : 'fail', odd: xs.filter((x) => !le(Math.abs(x - ref), T)) };
}

// input: { zero, zero2, two, one, after: [số], adjust: chữ }  kit: { m1, m2, U1, U2, k, r, Ur, friction }
function evaluateTorque({ input, kit, T, d, approved83, R = RULES, n = 3 }) {
  const errors = [], warnings = [];
  const need = (key, label, must) => { const xs = input[key] || []; if (!xs.length ? must : xs.length !== n) errors.push(`${label}: cần đủ ${n} lần đọc`); };
  need('zero', 'Điểm 0 (khuôn kín rỗng)', true); need('zero2', 'Điểm 0 (lắp tang)', false); need('two', '2 quả cân', true); need('one', '1 quả cân', false); need('after', '2 quả cân sau hiệu chỉnh', false);
  if ((input.after || []).length && !input.adjust) errors.push('Có số đọc sau hiệu chỉnh: ghi nội dung hiệu chỉnh span');
  if (![kit.m1, kit.m2, kit.r].every((x) => isNum(x) && x > 0)) errors.push('Thiếu khối lượng quả cân hoặc bán kính tang');
  if (!isNum(T) || !(T > 0)) errors.push('Chỉ tiêu mômen chưa có giới hạn cho phép');
  if (errors.length) return { verdict: null, errors, warnings, rows: {} };
  const ref2 = muRef(kit.m1 + kit.m2, kit.r, R), ref1 = muRef(kit.m1, kit.r, R);
  const U0 = momentU0({ ...kit, R });
  errors.push(...D.readingSimpleAllowed({ U0, T, approved: approved83 }).errors);
  const rows = { zero: zeroOf(input.zero, R), two: pointOf(input.two, ref2, T) };
  if (input.zero2 && input.zero2.length) { rows.zero2 = zeroOf(input.zero2, R); if (rows.zero2.verdict === 'fail') warnings.push(`Điểm 0 sau lắp tang vượt ± ${vn(R.zero_max)} MU: chỉnh 0 rồi đo lại`); }
  if (input.one && input.one.length) rows.one = pointOf(input.one, ref1, T); else warnings.push('Chưa kiểm tra tuyến tính (1 quả cân)');
  if (input.after && input.after.length) rows.after = pointOf(input.after, ref2, T);
  const final = rows.after || rows.two;
  if (rows.after && rows.two.verdict === 'fail' && rows.after.verdict === 'pass') warnings.push('Trước hiệu chỉnh span KHÔNG ĐẠT: đánh giá ảnh hưởng đến kết quả đã thử từ lần đạt gần nhất (ISO/IEC 17025 mục 7.10)');
  for (const [k, label] of [['two', '2 quả cân'], ['one', '1 quả cân'], ['after', '2 quả cân sau hiệu chỉnh']]) if (rows[k] && rows[k].odd.length && rows[k].verdict === 'pass') warnings.push(`${label}: có lần đọc ${rows[k].odd.map((x) => vn(x)).join('; ')} lệch quá ± ${vn(T)} MU, xem lại cách lắp bộ gá`);
  if (d > 0 && Object.values(input).some((xs) => Array.isArray(xs) && xs.some((x) => Math.abs(x / d - Math.round(x / d)) > 1e-6))) warnings.push(`Có số đọc không theo bậc ${vn(d)} MU`);
  return { verdict: worst([rows.zero.verdict, final.verdict, ...(rows.one ? [rows.one.verdict] : [])]), errors, warnings, rows, final, ref1, ref2, T1: torqueNm(kit.m1, kit.r, R), T2: torqueNm(kit.m1 + kit.m2, kit.r, R), U0, T };
}

// 148/TB: xác nhận bằng phần mềm hãng – chưa liên kết chuẩn.
function evaluateSoftware({ value, nominal, T }) {
  const errors = [];
  if (!isNum(value)) errors.push('Nhập giá trị đọc trên chứng chỉ phần mềm');
  if (!isNum(nominal) || !(T > 0)) errors.push('Chỉ tiêu mômen chưa có điểm danh định hoặc giới hạn cho phép');
  if (errors.length) return { verdict: null, errors, warnings: [], rows: {} };
  const p = pointOf([value], nominal, T);
  return { verdict: p.verdict, errors, warnings: ['Xác nhận bằng phần mềm hãng, chưa liên kết chuẩn'], rows: { sw: p }, final: p, T };
}

function evaluateSpeed({ times, LL, UL, R = RULES, n = 2 }) {
  if (times.length !== n || times.some((t) => !(t > 0))) return { verdict: null, errors: [`Tốc độ rôto: nhập đủ ${n} lần thời gian ${R.revs} vòng`] };
  if (!isNum(LL) || !isNum(UL)) return { verdict: null, errors: ['Chỉ tiêu tốc độ rôto chưa có giới hạn'] };
  const t = D.mean(times);
  return { times, t, n: (60 * R.revs) / t, LL, UL, verdict: le(LL, t) && le(t, UL) ? 'pass' : 'fail', errors: [] };
}

// Một mâm. rows: [{ t, shown, read }]; corr = số hiệu chính của chuẩn; U = độ KĐBĐ mở rộng của phép kiểm tra.
function evaluatePlate({ rows, set, corr, U, T, R = RULES }) {
  const out = rows.map((r) => { const actual = r.read + corr; return { ...r, actual, err: r.shown - actual }; });
  const stat = (k) => { const xs = out.map((r) => r[k]); return { max: Math.max(...xs), min: Math.min(...xs), mean: D.mean(xs) }; };
  const st = { shown: stat('shown'), read: stat('read'), actual: stat('actual'), err: stat('err') };
  const dev = Math.max(st.actual.max - set, set - st.actual.min); // độ lệch lớn nhất so với cài đặt
  const inBand = T - U >= 0 && le(dev, T - U) ? 'pass' : dev > T + U + 1e-9 ? 'fail' : 'inconclusive';
  const fluct = (st.actual.max - st.actual.min) / 2;
  const v = { band: inBand, fluct: le(fluct, R.fluct_max) ? 'pass' : 'fail', ind: le(Math.abs(st.err.mean), R.ind_max) ? 'pass' : 'warn' };
  return { rows: out, st, dev, fluct, corr, v, verdict: worst([v.band, v.fluct]) };
}
const tempU = ({ U = 0, k = 2, d = 0, dref = 0, uOther = 0 }) => 2 * Math.sqrt((U / k) ** 2 + d * d / 12 + dref * dref / 12 + uOther * uOther);
function evaluateTemp({ set, T, U, top, bottom, corrTop, corrBottom, R = RULES }) {
  const plates = { top: evaluatePlate({ rows: top, set, corr: corrTop, U, T, R }), bottom: evaluatePlate({ rows: bottom, set, corr: corrBottom, U, T, R }) };
  const warnings = [];
  for (const [k, label] of [['top', 'Mâm trên'], ['bottom', 'Mâm dưới']]) if (plates[k].v.ind === 'warn') warnings.push(`${label}: sai số chỉ thị trung bình ${plates[k].st.err.mean > 0 ? '+' : ''}${vn(plates[k].st.err.mean)} °C, vượt ± ${vn(R.ind_max)} °C. Hiệu chỉnh offset hoặc áp dụng số hiệu chính khi cài đặt`);
  return { verdict: worst([plates.top.verdict, plates.bottom.verdict]), plates, warnings, errors: [], set, T, U, accept: T - U, reject: T + U };
}

// D7.7 – đánh giá điểm nhiệt độ mâm trên GCN theo 2 tiêu chí (TCVN 6090-1 mục 4.4, 4.5.3; HD 16-08 mục 6).
// (1) dải bảo vệ |SHC| + U ≤ T; (2) |SHC| ≤ cal_corr_max, nếu không thì phải áp dụng SHC và khi đó U ≤ cal_u_max. (2) không đổi kết luận (1).
function evaluatePlateCal({ correction, U, T, at = null, R = RULES }) {
  if (!isNum(correction) || !isNum(U) || !(T > 0)) return null;
  const c = Math.abs(correction), sg = `${correction > 0 ? '+' : ''}${vn(correction)}`;
  const v1 = D.evaluateCalibrationPoint({ correction, U, accuracy: T }).verdict, need = !le(c, R.cal_corr_max), uOk = le(U, R.cal_u_max);
  const out = { correction, U, T, sum: r2(c + U), verdict: v1, verdictLabel: D.VERDICT_LABEL[v1], corrMax: R.cal_corr_max, uMax: R.cal_u_max, need, uOk, setpoint: isNum(at) ? r2(at - correction) : null };
  out.text1 = `|${vn(correction)}| + ${vn(U)} = ${vn(out.sum)} ${le(c + U, T) ? '≤' : '>'} ${vn(T)} °C`;
  out.applyText = `số hiệu chính ${sg} °C${out.setpoint !== null ? `, máy hiển thị ${vn(out.setpoint)} °C thì khuôn đạt ${vn(at)} °C` : ''}`;
  out.text2 = need
    ? `|${vn(correction)}| > ${vn(R.cal_corr_max)} °C: áp dụng số hiệu chính ${sg} °C khi cài đặt${out.setpoint !== null ? ` (máy hiển thị ${vn(out.setpoint)} °C thì khuôn đạt ${vn(at)} °C)` : ''} hoặc hiệu chỉnh offset. U của GCN ${vn(U)} °C ${uOk ? '≤' : '>'} ${vn(R.cal_u_max)} °C: ${uOk ? 'dùng được khi đã áp dụng số hiệu chính' : 'chưa đủ để chỉ áp dụng số hiệu chính, phải hiệu chỉnh offset hoặc hiệu chuẩn lại'}`
    : `|${vn(correction)}| ≤ ${vn(R.cal_corr_max)} °C`;
  return out;
}

// Hạn kế tiếp theo tháng kế hoạch QF 16-05 ("2, 5, 8, 11"): ngày cuối của tháng kế hoạch gần nhất SAU tháng vừa làm.
function nextByPlan(planMonths, lastDate) {
  const ms = String(planMonths || '').split(',').map((x) => parseInt(x, 10)).filter((m) => m >= 1 && m <= 12).sort((a, b) => a - b);
  if (!ms.length || !lastDate) return null;
  const [y, m] = lastDate.split('-').map(Number);
  const nm = ms.find((x) => x > m), ny = nm ? y : y + 1, mm = nm || ms[0];
  return new Date(Date.UTC(ny, mm, 0)).toISOString().slice(0, 10);
}

module.exports = { RULES, FIELDS, METHODS, REASONS, SOURCE_REASON, minutesOf, torqueNm, muRef, momentU0, evaluateTorque, evaluateSoftware, evaluateSpeed, evaluatePlate, evaluateTemp, evaluatePlateCal, tempU, nextByPlan, worst, r2 };
