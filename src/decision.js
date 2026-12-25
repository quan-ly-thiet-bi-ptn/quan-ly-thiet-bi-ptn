'use strict';
// D4 / D6.3 – Quy tắc quyết định Đạt / Không đạt có tính độ không đảm bảo đo.
// Module THUẦN: không truy cập CSDL, không đọc đồng hồ hệ thống. Mọi số liệu cùng một đơn vị do nơi gọi quy đổi.
// Căn cứ: HD 16-02 lần 03 mục 7, 8; ILAC-G8:09/2019; JCGM 106:2012.
//
// Kết luận chỉ có 3 trạng thái: 'pass' (Đạt) / 'fail' (Không đạt) / 'inconclusive' (Không kết luận được).
// Không bao giờ tự trả 'pass' trong vùng nghi ngờ, khi ngoài phạm vi hiệu chuẩn của chuẩn, hoặc khi TUR < 2 chưa được duyệt.

const VERDICT_LABEL = { pass: 'Đạt', fail: 'Không đạt', inconclusive: 'Không kết luận được' };
const RULE_LABEL = {
  simple: 'Quy tắc đơn giản (w = 0)',
  guarded: 'Dải bảo vệ w = U',
  control_limits: 'Giới hạn kiểm soát (mẫu QC)',
  en: 'Chỉ số En (mẫu chuẩn)',
  monitor: 'Theo dõi (không có chuẩn ngoài, không tính U)',
  reading_simple: 'Chấp nhận đơn giản theo giá trị đọc (HD 16-02 mục 8.3)',
  xchart: 'X-chart (HD 19-01)',
};
const SQRT12 = Math.sqrt(12);

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const num = (v, d = 0) => (isNum(v) ? v : d);
// Sai số làm tròn dấu phẩy động: so sánh có dung sai tương đối rất nhỏ (không ảnh hưởng kết luận thực tế).
const eps = (...xs) => 1e-9 * Math.max(1, ...xs.filter(isNum).map(Math.abs));
const le = (a, b) => a <= b + eps(a, b);

function mean(xs) { return xs.reduce((s, x) => s + x, 0) / xs.length; }
function stdev(xs) {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

// ---------- Số hiệu chính của chuẩn (D4.1, câu hỏi 8) ----------
// points: [{ at, correction, U, k }] – bảng số hiệu chính của GCN còn hiệu lực của chuẩn (đã quy về số).
// mode 'interpolate' (nhiệt kế, máy đo tốc độ…): đúng điểm → lấy điểm đó; giữa 2 điểm → nội suy tuyến tính
//   số hiệu chính, U lấy giá trị LỚN hơn của 2 điểm; ngoài khoảng → outOfRange (KHÔNG ngoại suy – D4.2 bước 9).
// mode 'exact' (quả cân, chất chuẩn): chỉ lấy đúng danh định, không nội suy.
function refCorrectionAt(points, x, { mode = 'interpolate' } = {}) {
  const pts = (points || []).filter((p) => isNum(p.at) && isNum(p.correction)).sort((a, b) => a.at - b.at);
  const kOf = (p) => (isNum(p.k) && p.k > 0 ? p.k : 2);
  if (!pts.length || !isNum(x)) return { ok: false, outOfRange: true, reason: 'Chuẩn chưa có bảng số hiệu chính' };
  const hit = pts.find((p) => Math.abs(p.at - x) <= eps(p.at, x));
  if (hit) return { ok: true, correction: hit.correction, U: num(hit.U), k: kOf(hit), source: 'point', at: [hit.at] };
  if (mode === 'exact') return { ok: false, outOfRange: true, reason: `Chuẩn không có điểm danh định ${x}` };
  if (x < pts[0].at || x > pts[pts.length - 1].at) {
    return { ok: false, outOfRange: true, reason: 'Ngoài phạm vi hiệu chuẩn của chuẩn', range: [pts[0].at, pts[pts.length - 1].at] };
  }
  const i = pts.findIndex((p) => p.at > x);
  const a = pts[i - 1], b = pts[i];
  const t = (x - a.at) / (b.at - a.at);
  const ua = num(a.U) / kOf(a), ub = num(b.U) / kOf(b);
  const big = ua >= ub ? a : b;
  return { ok: true, correction: a.correction + t * (b.correction - a.correction), U: num(big.U), k: kOf(big), source: 'interpolated', at: [a.at, b.at] };
}

// Quả cân ghép (VD 110 g = 100 g + 10 g): cộng số hiệu chính, cộng tuyến tính độ KĐBĐ (câu hỏi 8).
function weightCombination(points, nominals) {
  const parts = [];
  for (const n of nominals) {
    const r = refCorrectionAt(points, n, { mode: 'exact' });
    if (!r.ok) return { ok: false, outOfRange: true, reason: r.reason };
    parts.push(r);
  }
  const uStd = parts.reduce((s, p) => s + p.U / p.k, 0); // cộng tuyến tính (tương quan hoàn toàn – an toàn)
  return { ok: true, correction: parts.reduce((s, p) => s + p.correction, 0), U: 2 * uStd, k: 2, source: 'combined', at: nominals.slice() };
}

// ---------- Kết luận theo giới hạn và dải bảo vệ (D4.2 bước 6–8) ----------
function decide({ E, LL, UL, w = 0 }) {
  const AL = LL + w, AU = UL - w;
  let verdict;
  if (AL <= AU && le(AL, E) && le(E, AU)) verdict = 'pass';
  else if (E < LL - w - eps(E, LL, w) || E > UL + w + eps(E, UL, w)) verdict = 'fail';
  else verdict = 'inconclusive';
  return { verdict, AL, AU };
}

// ---------- Chọn quy tắc theo TUR (D6.3; câu hỏi 7: áp quy tắc chặt hơn) ----------
function chooseRule(configured, TUR, { approved = false } = {}) {
  const warnings = [];
  if (!isNum(TUR)) return { rule: configured, warnings, blocked: false };
  if (TUR >= 4) return { rule: configured === 'guarded' ? 'guarded' : 'simple', warnings, blocked: false };
  if (TUR >= 2) {
    if (configured !== 'guarded') warnings.push(`TUR = ${vn(round(TUR, 2))} (2 ≤ TUR < 4): bắt buộc dải bảo vệ w = U thay cho quy tắc đã cấu hình – đề nghị PT.TB sửa cấu hình`);
    return { rule: 'guarded', warnings, blocked: false };
  }
  warnings.push(`TUR = ${vn(round(TUR, 2))} < 2: chuẩn không đủ tốt để kết luận – cần Trưởng phòng phê duyệt`);
  return { rule: 'guarded', warnings, blocked: !approved };
}

function round(v, n) { const f = 10 ** n; return Math.round(v * f) / f; }
const vn = (v) => String(v).replace('.', ',');

function ruleText(rule) {
  if (rule === 'guarded') return 'Quy tắc quyết định: dải bảo vệ w = U (HD 16-02 mục 8) – Đạt khi E nằm trong [LL + U; UL − U], Không đạt khi E vượt [LL − U; UL + U]';
  if (rule === 'simple') return 'Quy tắc quyết định: chấp nhận đơn giản w = 0 (HD 16-02 mục 8.2, TUR ≥ 4) – Đạt khi E nằm trong [LL; UL]';
  if (rule === 'monitor') return 'Theo dõi bằng cảm biến trên máy – không có chuẩn ngoài, không tính độ KĐBĐ';
  return RULE_LABEL[rule] || rule;
}

// ---------- D7.8: chấp nhận đơn giản theo giá trị đọc (HD 16-02 mục 8.3) ----------
// U₀ = độ KĐBĐ mở rộng KHÔNG kể độ phân giải của thiết bị. Độ lặp lại cũng không tính vào U₀: khi máy đọc theo bậc d,
// chênh lệch giữa các lần đọc chính là do độ phân giải. Điều kiện áp dụng: U₀ ≤ T/2 và Trưởng phòng đã duyệt.
function u0({ U = 0, k = 2, refResolution = 0, uOther = 0 }) {
  return 2 * Math.sqrt((num(U) / (k > 0 ? k : 2)) ** 2 + (num(refResolution) / SQRT12) ** 2 + num(uOther) ** 2);
}
function readingSimpleAllowed({ U0, T, approved }) {
  const errors = [];
  if (!isNum(U0) || !isNum(T) || !(T > 0)) errors.push('Mục 8.3: chưa tính được U₀ hoặc chưa có giới hạn cho phép');
  else if (!le(U0, T / 2)) errors.push(`Mục 8.3: U₀ = ${vn(round(U0, 3))} > T/2 = ${vn(round(T / 2, 3))} – không được áp dụng quy tắc theo giá trị đọc`);
  if (!approved) errors.push('Mục 8.3 chưa được Trưởng phòng phê duyệt cho chỉ tiêu này');
  return { ok: errors.length === 0, errors };
}
const readingSimpleText = (d, U0) => `Quy tắc: chấp nhận đơn giản theo giá trị đọc – HD 16-02 mục 8.3 (d = ${isNum(d) ? vn(round(d, 4)) : '—'}; U₀ = ${isNum(U0) ? vn(round(U0, 2)) : '—'})`;

// ---------- Đánh giá một chỉ tiêu (D4.2) ----------
// input:
//   kind: 'indication' (E = x_chỉ thị − x_ref) | 'setpoint' (tủ/lò/mâm nhiệt: E = x_ref − điểm cài đặt)
//   indication: số chỉ của thiết bị (số hoặc mảng các lần đo lặp) – kind 'indication'
//   setpoint: nhiệt độ cài đặt – kind 'setpoint'
//   refReading: số đọc trên chuẩn (số hoặc mảng) hoặc giá trị danh định của quả cân / chất chuẩn
//   ref: kết quả refCorrectionAt/weightCombination ({ ok, correction, U, k, outOfRange, reason })
//        hoặc { ok: true, correction, U, k } do người dùng sửa tay
//   resolution (d_TB), refResolution (d_chuẩn), uOther (độ KĐBĐ chuẩn), LL, UL
//   rule: 'simple' | 'guarded' | 'monitor';  approvedLowTur: Trưởng phòng đã duyệt khi TUR < 2
function evaluate(input) {
  const kind = input.kind === 'setpoint' ? 'setpoint' : 'indication';
  const configured = input.rule || 'simple';
  const warnings = [];
  const errors = [];
  const LL = input.LL, UL = input.UL;
  if (!isNum(LL) || !isNum(UL) || LL > UL) errors.push('Chưa có giới hạn cho phép hợp lệ');

  const arr = (v) => (Array.isArray(v) ? v.filter(isNum) : isNum(v) ? [v] : []);
  const ind = arr(input.indication), refR = arr(input.refReading);
  const repeated = kind === 'indication' ? ind : refR;

  // Theo dõi (dòng 8a): không chuẩn ngoài → E = giá trị đọc − điểm danh định, không U.
  if (configured === 'monitor') {
    const x = mean(ind.length ? ind : refR);
    const E = isNum(x) && isNum(input.setpoint) ? x - input.setpoint : NaN;
    if (!isNum(E)) errors.push('Thiếu số đọc');
    const d = errors.length ? { verdict: 'inconclusive', AL: LL, AU: UL } : decide({ E, LL, UL, w: 0 });
    return finish({ input, kind, configured, rule: 'monitor', E, x_ref: null, u_c: null, U: null, TUR: null, w: 0, ...d, warnings, errors });
  }

  const ref = input.ref || { ok: false, reason: 'Chưa chọn chuẩn' };
  if (!ref.ok) errors.push(ref.outOfRange ? `${ref.reason || 'Ngoài phạm vi hiệu chuẩn của chuẩn'} – không tính số hiệu chính, không được kết luận Đạt` : ref.reason || 'Thiếu số hiệu chính của chuẩn');
  if (!refR.length) errors.push('Thiếu số đọc trên chuẩn / giá trị danh định');
  if (kind === 'indication' && !ind.length) errors.push('Thiếu số chỉ của thiết bị');
  if (kind === 'setpoint' && !isNum(input.setpoint)) errors.push('Thiếu nhiệt độ cài đặt');

  const corr = ref.ok ? num(ref.correction) : 0;
  const x_ref = refR.length ? mean(refR) + corr : NaN;
  const E = kind === 'indication' ? mean(ind) - x_ref : x_ref - input.setpoint;

  const kRef = isNum(ref.k) && ref.k > 0 ? ref.k : 2;
  const comps = {
    ref: ref.ok ? num(ref.U) / kRef : 0,
    resolution: num(input.resolution) / SQRT12,
    refResolution: num(input.refResolution) / SQRT12,
    other: num(input.uOther),
    repeat: repeated.length > 1 ? stdev(repeated) / Math.sqrt(repeated.length) : 0,
  };
  const u_c = Math.sqrt(Object.values(comps).reduce((s, c) => s + c * c, 0));
  const U = 2 * u_c;
  const T = isNum(LL) && isNum(UL) ? (UL - LL) / 2 : NaN;
  const TUR = U > 0 && isNum(T) ? T / U : null;
  if (U === 0) warnings.push('Độ KĐBĐ U = 0 – kiểm tra lại dữ liệu chuẩn và độ phân giải');
  if (!isNum(input.resolution)) warnings.push('Chưa có độ phân giải của thiết bị (d_TB) – U có thể bị đánh giá thấp; PT.TB nhập trong cấu hình chỉ tiêu');

  // D7.8: E so trực tiếp với T, không dải bảo vệ, không chặn TUR < 2 – chỉ khi đủ điều kiện mục 8.3.
  if (configured === 'reading_simple') {
    const U0 = u0({ U: ref.ok ? num(ref.U) : 0, k: kRef, refResolution: input.refResolution, uOther: input.uOther });
    errors.push(...readingSimpleAllowed({ U0, T, approved: !!input.approved83 }).errors);
    const d = errors.length || !isNum(E) ? { verdict: 'inconclusive', AL: isNum(LL) ? LL : null, AU: isNum(UL) ? UL : null } : { verdict: le(LL, E) && le(E, UL) ? 'pass' : 'fail', AL: LL, AU: UL };
    const r = finish({ input, kind, configured, rule: 'reading_simple', E, x_ref, u_c, U, T, TUR, w: 0, comps, ...d, warnings, errors });
    r.U0 = U0;
    r.ruleText = readingSimpleText(input.resolution, U0);
    r.snapshot.U0 = U0; r.snapshot.approved83 = !!input.approved83;
    return r;
  }

  const choice = chooseRule(configured, TUR, { approved: !!input.approvedLowTur });
  warnings.push(...choice.warnings);
  const w = choice.rule === 'guarded' ? U : 0;

  let d;
  if (errors.length || !isNum(E)) d = { verdict: 'inconclusive', AL: isNum(LL) ? LL + w : null, AU: isNum(UL) ? UL - w : null };
  else d = decide({ E, LL, UL, w });
  if (choice.blocked && d.verdict !== 'fail') {
    errors.push('TUR < 2 – chặn kết luận cho tới khi Trưởng phòng phê duyệt');
    d.verdict = 'inconclusive';
  }
  if (choice.blocked && d.verdict === 'fail') errors.push('TUR < 2 – kết luận Không đạt vẫn giữ (sai số vượt cả giới hạn mở rộng)');
  return finish({ input, kind, configured, rule: choice.rule, E, x_ref, u_c, U, T, TUR, w, comps, ...d, warnings, errors });
}

function finish(r) {
  const { input } = r;
  return {
    verdict: r.verdict,
    verdictLabel: VERDICT_LABEL[r.verdict],
    kind: r.kind,
    ruleConfigured: r.configured,
    rule: r.rule,
    ruleText: ruleText(r.rule),
    x_ref: r.x_ref, E: r.E, u_c: r.u_c, U: r.U, k: 2, TUR: r.TUR, w: r.w, AL: r.AL, AU: r.AU,
    components: r.comps || null,
    warnings: r.warnings,
    errors: r.errors,
    // Ảnh chụp tham số (D4.4): lưu cùng kết quả – chuẩn hiệu chuẩn lại sau đó không làm thay đổi kết quả cũ.
    snapshot: {
      kind: r.kind, rule_configured: r.configured, rule_used: r.rule,
      LL: input.LL, UL: input.UL, setpoint: input.setpoint ?? null,
      indication: input.indication ?? null, refReading: input.refReading ?? null,
      ref: input.ref ? { correction: input.ref.correction ?? null, U: input.ref.U ?? null, k: input.ref.k ?? null, source: input.ref.source ?? null, at: input.ref.at ?? null, outOfRange: !!input.ref.outOfRange } : null,
      resolution: input.resolution ?? null, refResolution: input.refResolution ?? null, uOther: input.uOther ?? null,
      approvedLowTur: !!input.approvedLowTur,
    },
  };
}

// ---------- Mẫu chuẩn: chỉ số En (D6.3) ----------
function evaluateEn({ measured, assigned, U_lab, U_ref }) {
  const den = Math.sqrt(num(U_lab) ** 2 + num(U_ref) ** 2);
  if (!isNum(measured) || !isNum(assigned) || !(den > 0)) {
    return { verdict: 'inconclusive', verdictLabel: VERDICT_LABEL.inconclusive, En: null, errors: ['Thiếu giá trị đo, giá trị ấn định hoặc độ KĐBĐ'], rule: 'en' };
  }
  const En = Math.abs(measured - assigned) / den;
  const verdict = le(En, 1) ? 'pass' : 'fail';
  return { verdict, verdictLabel: VERDICT_LABEL[verdict], En, rule: 'en', ruleText: 'En = |x_đo − x_chuẩn| / √(U_PTN² + U_chuẩn²); Đạt khi En ≤ 1', errors: [], snapshot: { measured, assigned, U_lab, U_ref } };
}

// ---------- Mẫu QC: giới hạn kiểm soát (D6.3; câu hỏi 11: TB và s do PTN nhập) ----------
// history: các kết quả trước đó theo thời gian (cũ → mới), KHÔNG gồm giá trị hiện tại.
function evaluateControl({ value, Lmin, Lmax, mean: m, s, history = [] }) {
  if (!isNum(value) || !isNum(Lmin) || !isNum(Lmax)) {
    return { verdict: 'inconclusive', verdictLabel: VERDICT_LABEL.inconclusive, warnings: [], errors: ['Thiếu giá trị đo hoặc giới hạn Lmin – Lmax của lô'], rule: 'control_limits' };
  }
  const verdict = le(Lmin, value) && le(value, Lmax) ? 'pass' : 'fail';
  const warnings = [];
  const seq = history.filter(isNum).concat([value]);
  if (isNum(m) && isNum(s) && s > 0) {
    const last3 = seq.slice(-3);
    const side = (x, k) => (x > m + k * s ? 1 : x < m - k * s ? -1 : 0);
    for (const sgn of [1, -1]) {
      if (last3.length >= 3 && last3.filter((x) => side(x, 2) === sgn).length >= 2) {
        warnings.push(`2/3 điểm liên tiếp vượt ${sgn > 0 ? '+' : '−'}2s cùng phía`);
      }
    }
    const last7 = seq.slice(-7);
    if (last7.length === 7 && (last7.every((x) => x > m) || last7.every((x) => x < m))) warnings.push('7 điểm liên tiếp cùng một phía đường trung bình');
  }
  return { verdict, verdictLabel: VERDICT_LABEL[verdict], warnings, errors: [], rule: 'control_limits', ruleText: 'Đạt khi kết quả nằm trong Lmin – Lmax của lô mẫu QC', snapshot: { value, Lmin, Lmax, mean: m ?? null, s: s ?? null } };
}

// ---------- Đánh giá điểm hiệu chuẩn sau khi nhận GCN (D4.5 / C2) ----------
// E = số hiệu chính (đổi dấu nếu GCN ghi sai số), U = độ KĐBĐ trên GCN; mặc định guarded.
function evaluateCalibrationPoint({ correction, U, LL, UL, accuracy, rule = 'guarded', correctionIsError = false }) {
  const lo = isNum(LL) ? LL : isNum(accuracy) ? -Math.abs(accuracy) : NaN;
  const hi = isNum(UL) ? UL : isNum(accuracy) ? Math.abs(accuracy) : NaN;
  const errors = [];
  if (!isNum(correction)) errors.push('Thiếu số hiệu chính');
  if (!isNum(lo) || !isNum(hi)) errors.push('Chưa có độ chính xác yêu cầu');
  const Uv = num(U);
  const E = isNum(correction) ? (correctionIsError ? correction : -correction) : NaN;
  const w = rule === 'guarded' ? Uv : 0;
  const d = errors.length ? { verdict: 'inconclusive', AL: null, AU: null } : decide({ E, LL: lo, UL: hi, w });
  const TUR = Uv > 0 && isNum(lo) ? (hi - lo) / 2 / Uv : null;
  const warnings = [];
  if (isNum(TUR) && TUR < 2) warnings.push(`TUR = ${vn(round(TUR, 2))} < 2 – độ KĐBĐ hiệu chuẩn lớn so với độ chính xác yêu cầu`);
  return { verdict: d.verdict, verdictLabel: VERDICT_LABEL[d.verdict], E, U: Uv, w, AL: d.AL, AU: d.AU, TUR, rule, ruleText: ruleText(rule), warnings, errors };
}

// ---------- Chuẩn còn hạn hiệu chuẩn tại ngày kiểm tra (D4.4; câu hỏi 12: chặn) ----------
// dates dạng 'YYYY-MM-DD'.
function referenceUsable({ next_calibration_date: due }, checkDate) {
  if (!due) return { ok: false, reason: 'Chuẩn chưa có hạn hiệu chuẩn' };
  if (String(due).slice(0, 10) < String(checkDate).slice(0, 10)) return { ok: false, reason: `Chuẩn đã quá hạn hiệu chuẩn (${String(due).slice(0, 10)})` };
  return { ok: true };
}

module.exports = {
  VERDICT_LABEL, RULE_LABEL,
  refCorrectionAt, weightCombination, decide, chooseRule, evaluate, evaluateEn, evaluateControl,
  evaluateCalibrationPoint, referenceUsable, u0, readingSimpleAllowed, readingSimpleText, mean, stdev,
};
