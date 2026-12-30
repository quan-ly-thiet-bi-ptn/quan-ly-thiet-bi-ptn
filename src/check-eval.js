// Đợt 2c – Đánh giá phiếu kiểm tra theo cấu hình chỉ tiêu (D4, D5, D6) bằng module thuần src/decision.js.
// Phần THUẦN (evaluateItem, overallVerdict, refPointsInUnit, parseReadings) không đụng CSDL → kiểm thử được.
// Phần CSDL (loadContext…) chỉ đọc dữ liệu: chỉ tiêu, GCN còn hiệu lực của chuẩn, chất chuẩn, lịch sử mẫu QC.
const D = require('./decision');
const { parseQuantity, convert, normUnit } = require('./quantity');

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const n = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));
const fmt = (v) => (isNum(v) ? String(Math.round(v * 1e6) / 1e6).replace('.', ',') : '—');

const FREQ_LABEL = { each_use: 'Mỗi lần sử dụng', daily: 'Hằng ngày', weekly: '1 tuần', monthly: '1 tháng', '3m': '3 tháng', '6m': '6 tháng', '12m': '12 tháng', procedure: 'Theo HD' };
const METHOD_LABEL = { indication: 'Sai số chỉ thị (E = x_chỉ thị − x_ref)', setpoint: 'Điểm cài đặt (E = x_ref − cài đặt)', monitor: 'Theo dõi (không tính U)', en: 'Mẫu chuẩn – En', control_limits: 'Mẫu QC – giới hạn kiểm soát Lmin–Lmax', xchart: 'Mẫu QC – X-chart (HD 19-01)',
  torque: 'Mooney – mômen bằng quả cân (QF 16-22)', torque_sw: 'Mooney – mômen bằng phần mềm hãng (QF 16-22)', speed: 'Mooney – tốc độ rôto (QF 16-22)', plate_temp: 'Mooney – nhiệt độ mâm (QF 16-23)',
  p0_periodic: 'Máy P0 – kiểm tra định kỳ (QF 16-25)' };
// Chỉ tiêu nhập ở trang riêng, không vào phiếu kiểm tra chung.
const MOONEY = { torque: 'reading_simple', torque_sw: 'simple', speed: 'simple', plate_temp: 'guarded' };
const P0 = { p0_periodic: 'guarded' };
const OWN_PAGE = ['xchart', ...Object.keys(MOONEY), ...Object.keys(P0)];
const RULE_LABEL = { simple: 'Đơn giản (w = 0)', guarded: 'Dải bảo vệ (w = U)', monitor: 'Theo dõi', en: 'En ≤ 1', control_limits: 'Giới hạn kiểm soát', xchart: 'X-chart (CL ± 2σ, ± 3σ)', reading_simple: 'Theo giá trị đọc (HD 16-02 mục 8.3)' };

// Số ngày / tháng tới lần kế tiếp của 1 chỉ tiêu giữa kỳ (hằng ngày / mỗi lần dùng / theo HD → không có hạn).
const FREQ_STEP = { weekly: { days: 7 }, monthly: { months: 1 }, '3m': { months: 3 }, '6m': { months: 6 }, '12m': { months: 12 } };

// "20,0003 g; 20,0002 g" → [20000.3, 20000.2] (mg) – nhập kèm đơn vị hoặc không (mặc định đơn vị chỉ tiêu).
function parseReadings(text, unit) {
  const raw = String(text ?? '').trim();
  if (!raw) return { values: [], errors: [] };
  const values = [], errors = [];
  for (const part of raw.split(/[;|]/).map((s) => s.trim()).filter(Boolean)) {
    const q = parseQuantity(part, { fallbackUnit: unit || '' });
    if (!q.ok) { errors.push(`"${part}" không phải số`); continue; }
    const v = unit && q.unit ? convert(q.value, q.unit, unit) : q.value;
    if (v === null) { errors.push(`"${part}": đơn vị ${q.unit} không đổi được sang ${unit}`); continue; }
    values.push(v);
  }
  return { values, errors };
}

// Bảng số hiệu chính của GCN (đã chuyển số – C1) quy về đơn vị của chỉ tiêu.
function refPointsInUnit(points, unit) {
  const out = [], warnings = [];
  for (const p of points || []) {
    const at = n(p.point_value), c = n(p.correction_value), U = n(p.uncertainty_value);
    if (!isNum(at) || !isNum(c)) continue;
    const cv = (v, u) => (!isNum(v) ? null : !unit || !u ? v : convert(v, u, unit));
    const row = { at: cv(at, p.point_unit), correction: cv(c, p.correction_unit || p.uncertainty_unit), U: cv(U, p.uncertainty_unit || p.correction_unit), k: n(p.coverage_k) || 2 };
    if (row.at === null || row.correction === null || (isNum(U) && row.U === null)) {
      warnings.push(`Điểm HC "${p.point}" (${p.correction_unit || p.point_unit || '?'}) không quy đổi được sang ${unit}`);
      continue;
    }
    out.push(row);
  }
  return { points: out, warnings };
}

const mean = (xs) => (xs.length ? D.mean(xs) : null);
// Máy P0 báo cáo trung vị của các mẫu thử (HD 16-12 mục 8); các máy khác lấy trung bình.
const center = (item, xs) => (xs.length && item.is_p0 ? require('./p0').median(xs) : mean(xs));

// Đánh giá 1 chỉ tiêu.
//   item: dòng equipment_check_items (NUMERIC có thể là chuỗi)
//   entry: { readings, refReadings, setpoint, nominal, LL, UL, qualitative } – chuỗi người dùng nhập
//   ctx: { ref: { equipment, calibration, points, usable }, material, materialUsable, history: [số], approvedLowTur }
// Trả về { filled, verdict, label, result, errors, warnings, row (cột check_values), params (ảnh chụp) }.
function evaluateItem(item, entry = {}, ctx = {}) {
  const unit = item.unit || '';
  const method = item.method;
  const absolute = item.limit_mode === 'absolute';
  const errors = [], warnings = [];
  const rd = parseReadings(entry.readings, unit);
  const rr = parseReadings(entry.refReadings, unit);
  const sp = parseReadings(entry.setpoint, unit);
  const nomIn = parseReadings(entry.nominal, unit);
  const llIn = parseReadings(entry.LL, unit), ulIn = parseReadings(entry.UL, unit);
  errors.push(...rd.errors, ...rr.errors, ...sp.errors, ...nomIn.errors, ...llIn.errors, ...ulIn.errors);
  const qualitative = ['pass', 'fail'].includes(entry.qualitative) ? entry.qualitative : '';
  const filled = rd.values.length > 0 || rr.values.length > 0 || !!qualitative;
  const nominal = nomIn.values[0] ?? n(item.nominal);
  const LL = llIn.values[0] ?? n(item.lower_limit);
  const UL = ulIn.values[0] ?? n(item.upper_limit);
  const overridden = { nominal: nomIn.values.length > 0, limits: llIn.values.length > 0 || ulIn.values.length > 0 };
  const meta = {
    item_id: item.id, name: item.name, unit, method, rule_configured: item.decision_rule, limit_mode: item.limit_mode,
    nominal, LL, UL, overridden,
    ref: ctx.ref && ctx.ref.equipment ? { id: ctx.ref.equipment.id, code: ctx.ref.equipment.code, certificate_no: ctx.ref.calibration ? ctx.ref.calibration.certificate_no : null, cal_date: ctx.ref.calibration ? ctx.ref.calibration.performed_date : null, due: ctx.ref.equipment.next_calibration_date || null } : null,
    material: ctx.material ? { id: ctx.material.id, code: ctx.material.code, lot_no: ctx.material.lot_no, expiry_date: ctx.material.expiry_date, assigned_value: n(ctx.material.assigned_value), uncertainty: n(ctx.material.uncertainty), qc_min: n(ctx.material.qc_min), qc_max: n(ctx.material.qc_max), qc_mean: n(ctx.material.qc_mean), qc_sd: n(ctx.material.qc_sd) } : null,
    raw: { readings: entry.readings || '', refReadings: entry.refReadings || '', setpoint: entry.setpoint || '', qualitative },
    ...(item.is_p0 && ['en', 'control_limits'].includes(method) ? { stat: 'median' } : {}),
  };
  // D7.2: số lần đo bắt buộc (VD mẫu chuẩn đo 2 lần).
  const need = Number(item.n_readings) || 0;
  if (need > 1 && rd.values.length && rd.values.length < need) errors.push(`cần đủ ${need} lần đo (đang có ${rd.values.length})`);
  // Mẫu chuẩn do người đo chọn: chưa chọn, hoặc chọn mẫu của loại máy khác thì không lưu.
  if (method === 'en' && rd.values.length) {
    if (!ctx.material) errors.push('chưa chọn mẫu chuẩn');
    else if (!ctx.material.unit && unit && !item.reference_material_id) errors.push(`${ctx.material.code} chưa khai đơn vị trong danh mục chất chuẩn, không dùng được cho chỉ tiêu này (${unit})`);
    else if (ctx.material.unit && unit && ctx.material.unit !== unit) errors.push(`${ctx.material.code} có đơn vị ${ctx.material.unit}, không dùng cho chỉ tiêu này (${unit})`);
  }
  const inputErrors = errors.slice();
  const blank = { filled, verdict: null, label: '', result: null, errors, warnings, inputErrors, row: null, params: { meta } };
  if (!filled) return blank;
  if (ctx.ref && ctx.ref.usable && !ctx.ref.usable.ok) errors.push(`Chuẩn ${ctx.ref.equipment ? ctx.ref.equipment.code : ''}: ${ctx.ref.usable.reason}`);
  if (ctx.material && ctx.materialUsable && !ctx.materialUsable.ok) errors.push(`${ctx.material.code}: ${ctx.materialUsable.reason}`);

  let r, input = null;
  if (method === 'en') {
    const m = ctx.material;
    if (!isNum(n(item.u_lab))) errors.push('Chỉ tiêu chưa có U_PTN');
    input = { measured: center(item, rd.values), assigned: m ? n(m.assigned_value) : null, U_lab: n(item.u_lab), U_ref: m ? n(m.uncertainty) : null };
    r = D.evaluateEn(input);
  } else if (method === 'control_limits') {
    const m = ctx.material;
    if (!m) errors.push('Chưa chọn lô mẫu QC (danh mục chất chuẩn)');
    input = { value: center(item, rd.values), Lmin: m ? n(m.qc_min) : null, Lmax: m ? n(m.qc_max) : null, mean: m ? n(m.qc_mean) : null, s: m ? n(m.qc_sd) : null, history: ctx.history || [] };
    r = D.evaluateControl(input);
  } else if (qualitative && !isNum(LL) && !isNum(UL)) {
    // Chỉ tiêu định tính (VD độ kín): người kiểm tra chọn Đạt / Không đạt.
    r = { verdict: qualitative, verdictLabel: D.VERDICT_LABEL[qualitative], rule: 'monitor', ruleText: 'Đánh giá định tính theo nội dung chỉ tiêu', warnings: [], errors: [] };
    input = { qualitative };
  } else {
    const noRef = !item.reference_equipment_id && !item.reference_material_id && !(ctx.ref && ctx.ref.equipment) && !ctx.material;
    if (method === 'monitor' || (noRef && absolute)) {
      if (method !== 'monitor') warnings.push('Chỉ tiêu chưa gắn chuẩn – so trực tiếp với giới hạn, không tính độ KĐBĐ');
      input = { kind: 'indication', rule: 'monitor', indication: rd.values.length ? rd.values : rr.values, setpoint: absolute ? 0 : nominal, LL, UL };
      r = D.evaluate(input);
    } else {
      // Giá trị quy chiếu: số đọc trên chuẩn (hoặc danh định quả cân / chất chuẩn) + số hiệu chính của chuẩn.
      let ref, refReading = rr.values;
      if (ctx.material) {
        const m = ctx.material;
        const assigned = n(m.assigned_value);
        const mUnit = m.unit && unit ? convert(1, m.unit, unit) : 1;
        if (!refReading.length) refReading = [isNum(assigned) ? assigned * (mUnit || 1) : nominal].filter(isNum);
        ref = { ok: true, correction: 0, U: isNum(n(m.uncertainty)) ? n(m.uncertainty) * (mUnit || 1) : 0, k: n(m.coverage_k) || 2, source: 'material' };
        if (!isNum(n(m.uncertainty))) warnings.push(`${m.code}: chưa có độ KĐBĐ của chất chuẩn`);
      } else if (ctx.ref && ctx.ref.equipment) {
        const conv = refPointsInUnit(ctx.ref.points, unit);
        warnings.push(...conv.warnings);
        if (item.reference_mode === 'exact' && !refReading.length && isNum(nominal)) refReading = [nominal];
        // Số hiệu chính lấy tại điểm danh định / cài đặt (đúng điểm HC khi trùng); không có danh định → tại số đọc trên chuẩn.
        const at = isNum(nominal) ? nominal : (refReading.length ? D.mean(refReading) : null);
        ref = D.refCorrectionAt(conv.points, at, { mode: item.reference_mode || 'interpolate' });
        if (!ref.ok && conv.points.length) {
          const pts = conv.points.map((p) => fmt(p.at)).join('; ');
          ref.reason = `${ref.reason} (${ctx.ref.equipment.code} có điểm HC: ${pts} ${unit})`;
        }
      } else {
        ref = { ok: false, reason: 'Chưa chọn chuẩn' };
      }
      if (method === 'indication' && absolute) errors.push('Giới hạn tuyệt đối chỉ dùng cho chỉ tiêu "điểm cài đặt" hoặc "theo dõi"');
      const setpoint = sp.values[0] ?? (absolute ? 0 : nominal);
      input = {
        kind: method === 'setpoint' ? 'setpoint' : 'indication',
        indication: rd.values, setpoint, refReading, ref,
        resolution: n(item.resolution), refResolution: n(item.ref_resolution), uOther: n(item.u_other),
        LL, UL, rule: ['guarded', 'reading_simple'].includes(item.decision_rule) ? item.decision_rule : 'simple',
        approvedLowTur: !!ctx.approvedLowTur, approved83: !!item.sec83_approved_at,
      };
      if (method === 'setpoint' && !rr.values.length) errors.push('Thiếu số đọc trên chuẩn');
      r = D.evaluate(input);
    }
  }
  return { ...finishItem(item, r, input, errors, warnings, meta, rd.values), inputErrors };
}

function finishItem(item, r, input, errors, warnings, meta, readings) {
  const allErrors = [...errors, ...(r.errors || [])];
  const allWarnings = [...warnings, ...(r.warnings || [])];
  // Không bao giờ tự ghi Đạt khi còn lỗi dữ liệu (chuẩn quá hạn, ngoài phạm vi HC, thiếu số…).
  let verdict = r.verdict;
  if (allErrors.length && verdict === 'pass') verdict = 'inconclusive';
  const row = {
    check_item_id: item.id,
    measured: readings.length ? (meta && meta.stat === 'median' ? center({ is_p0: true }, readings) : D.mean(readings)) : (isNum(r.E) && input && input.kind === 'setpoint' ? r.x_ref : null),
    ref_reading: input && Array.isArray(input.refReading) && input.refReading.length ? D.mean(input.refReading) : null,
    x_ref: isNum(r.x_ref) ? r.x_ref : null,
    error_value: isNum(r.E) ? r.E : (isNum(r.En) ? r.En : null),
    u_c: isNum(r.u_c) ? r.u_c : null,
    expanded_u: isNum(r.U) ? r.U : null,
    tur: isNum(r.TUR) ? r.TUR : null,
    guard_w: isNum(r.w) ? r.w : null,
    accept_low: isNum(r.AL) ? r.AL : null,
    accept_high: isNum(r.AU) ? r.AU : null,
    decision_rule: r.rule || item.decision_rule,
    verdict,
    ok: verdict === 'pass' ? true : verdict === 'fail' ? false : null,
  };
  return {
    filled: true, verdict, label: D.VERDICT_LABEL[verdict], result: r, errors: allErrors, warnings: allWarnings, row,
    params: { meta, input, preErrors: errors, preWarnings: warnings, ruleText: r.ruleText || '', En: isNum(r.En) ? r.En : null, errors: allErrors, warnings: allWarnings, snapshot: r.snapshot || null, evaluated_at: new Date().toISOString() },
  };
}

// Kết luận chung của phiếu: Không đạt > Không kết luận được > Đạt.
function overallVerdict(results) {
  const vs = results.filter((x) => x.filled).map((x) => x.verdict);
  if (!vs.length) return null;
  if (vs.includes('fail')) return 'fail';
  if (vs.includes('inconclusive')) return 'inconclusive';
  return 'pass';
}

// Tái đánh giá từ ảnh chụp khi Trưởng phòng duyệt TUR < 2 (không đọc lại GCN mới – D4.4).
function reevaluateApproved(params) {
  if (!params || !params.input || !params.input.kind || !params.input.ref) return null;
  const r = D.evaluate({ ...params.input, approvedLowTur: true });
  const item = { id: params.meta ? params.meta.item_id : null, decision_rule: params.input.rule };
  const readings = Array.isArray(params.input.indication) ? params.input.indication : [];
  return finishItem(item, r, { ...params.input, approvedLowTur: true }, params.preErrors || [], params.preWarnings || [], params.meta, readings);
}

// Hạn kế tiếp của 1 chỉ tiêu giữa kỳ.
function nextDueOf(frequency, lastDate, h) {
  const st = FREQ_STEP[frequency];
  if (!st || !lastDate) return null;
  return st.days ? h.addDays(lastDate, st.days) : h.addMonths(lastDate, st.months);
}

// Đợt 5b: mẫu chuẩn (En) đo 1 lần/tháng, vào tuần đầu của tháng → hạn là ngày 7 của tháng sau tháng đo (PTN chốt 30/12/2026).
const EN_DAY = 7;
const enDue = (last, h) => `${h.addMonths(`${last.slice(0, 7)}-01`, 1).slice(0, 7)}-0${EN_DAY}`;
// Tháng hiện tại đã đo mẫu chuẩn chưa → { done, late, due }. last: ngày đo gần nhất (bất kể kết quả) | null.
function enMonth(last, today) {
  const done = !!last && last.slice(0, 7) >= today.slice(0, 7);
  return { done, late: !done && Number(today.slice(8, 10)) > EN_DAY, due: `${today.slice(0, 7)}-0${EN_DAY}` };
}
const enText = (m, h) => `Tháng này chưa đo mẫu chuẩn (En)${m.late ? ` – quá hạn ${h.fmtDate(m.due)}` : ''}`;

// En > 1 còn mở. rows (mới → cũ): { item, mat, verdict, … }; mat chỉ có khi người đo tự chọn mẫu và mẫu đó còn dùng được.
// Mẫu nào Không đạt thì phải đo lại Đạt bằng chính mẫu đó; mẫu đã ngừng hoặc hết hạn thì Đạt bằng mẫu khác. → dòng còn mở mới nhất | null
const enKey = (item, mat) => (mat ? `${item}:${mat}` : String(item));
function openEn(rows) {
  const cleared = new Set();
  for (const r of rows) {
    if (r.verdict === 'pass') { cleared.add(String(r.item)); if (r.mat) cleared.add(enKey(r.item, r.mat)); } else if (r.verdict === 'fail' && !cleared.has(enKey(r.item, r.mat))) return r;
  }
  return null;
}
// SQL: mẫu chuẩn để xét riêng (cần bảng v = check_values, i = equipment_check_items).
const SQL_EN_MAT = "CASE WHEN i.method = 'en' AND i.reference_material_id IS NULL THEN (SELECT m.id FROM reference_materials m WHERE m.id = (v.params -> 'meta' -> 'material' ->> 'id')::int AND m.active AND (m.expiry_date IS NULL OR m.expiry_date >= (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)) END";
// Tên ghi vào kết quả: có mã mẫu chuẩn khi người đo tự chọn mẫu.
const enName = (item, material) => (item.method === 'en' && !item.reference_material_id && material ? `Mẫu chuẩn ${material.code} (En ≤ 1)` : item.name);

// Hạn của 1 chỉ tiêu. Chỉ tiêu Mooney theo tháng kế hoạch QF 16-05; chưa làm lần nào thì hạn là tháng kế hoạch gần nhất tính từ hôm nay.
function itemDue(item, last, h) {
  if (item.method === 'en' && item.frequency === 'monthly') return last ? enDue(last, h) : null;
  if (!MOONEY[item.method]) return nextDueOf(item.frequency, last, h);
  const M = require('./mooney');
  if (last) return M.nextByPlan(item.plan_months, last) || nextDueOf(item.frequency, last, h);
  return M.nextByPlan(item.plan_months, h.addDays(`${h.todayVN().slice(0, 7)}-01`, -1));
}

// Mô tả giới hạn: "± 0,5 °C", "−0,5 / +1 mg", "1,52 – 1,86 mm".
function limitText(item) {
  const LL = n(item.lower_limit), UL = n(item.upper_limit), u = item.unit ? ` ${item.unit}` : '';
  if (!isNum(LL) && !isNum(UL)) return item.limit_text || '';
  if (item.limit_mode === 'absolute') return `${fmt(LL)} – ${fmt(UL)}${u}`;
  if (isNum(LL) && isNum(UL) && Math.abs(LL + UL) < 1e-12) return `± ${fmt(UL)}${u}`;
  return `${isNum(LL) ? fmt(LL) : '…'} / +${isNum(UL) ? fmt(UL) : '…'}${u}`;
}
function nominalText(item) {
  if (item.nominal_text) return item.nominal_text;
  return isNum(n(item.nominal)) ? `${fmt(n(item.nominal))}${item.unit ? ' ' + item.unit : ''}` : '';
}

// ---------- CSDL (chỉ đọc) ----------
const ITEM_SQL = `SELECT i.*, r.code AS ref_code, r.name AS ref_name, m.code AS material_code, m.name AS material_name, COALESCE(${require('./p0').SQL_P0('e')}, FALSE) AS is_p0
  FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id
  LEFT JOIN equipment r ON r.id = i.reference_equipment_id
  LEFT JOIN reference_materials m ON m.id = i.reference_material_id`;

async function loadItems(db, equipmentId, { activeOnly = true } = {}) {
  return db.many(`${ITEM_SQL} WHERE i.equipment_id = $1 ${activeOnly ? 'AND i.active' : ''} ORDER BY i.seq, i.id`, [equipmentId]);
}

// GCN còn hiệu lực của chuẩn tại ngày kiểm tra (câu hỏi 14: chưa hết hạn VÀ đã duyệt; GCN mới thay GCN cũ).
async function refContext(db, refEquipmentId, checkDate) {
  if (!refEquipmentId) return null;
  const eq = await db.one('SELECT id, code, name, status, next_calibration_date, requires_calibration FROM equipment WHERE id = $1', [refEquipmentId]);
  if (!eq) return null;
  const cal = await db.one(
    `SELECT id, performed_date, due_date, certificate_no, label_no, approved_at FROM calibrations
     WHERE equipment_id = $1 AND type <> 'intermediate_check' AND approved_at IS NOT NULL AND performed_date <= $2::date
     ORDER BY performed_date DESC, id DESC LIMIT 1`, [eq.id, checkDate]);
  const newer = await db.one(
    `SELECT certificate_no, performed_date FROM calibrations WHERE equipment_id = $1 AND type <> 'intermediate_check' AND approved_at IS NULL
       AND performed_date <= $2::date AND performed_date > COALESCE($3::date, '1900-01-01') ORDER BY performed_date DESC LIMIT 1`,
    [eq.id, checkDate, cal ? cal.performed_date : null]);
  const points = cal ? await db.many('SELECT * FROM calibration_points WHERE calibration_id = $1 ORDER BY seq, id', [cal.id]) : [];
  let usable = D.referenceUsable(eq, checkDate);
  if (usable.ok && ['broken', 'retired'].includes(eq.status)) usable = { ok: false, reason: 'Chuẩn đang hỏng / ngưng sử dụng' };
  if (usable.ok && !cal) usable = { ok: false, reason: 'Chuẩn chưa có giấy chứng nhận hiệu chuẩn đã được duyệt' };
  if (usable.ok && cal.due_date && String(cal.due_date).slice(0, 10) < String(checkDate).slice(0, 10)) usable = { ok: false, reason: `GCN ${cal.certificate_no || ''} đã hết hạn (${String(cal.due_date).slice(0, 10)})` };
  const notes = [];
  if (newer) notes.push(`Có GCN mới hơn (${newer.certificate_no || newer.performed_date}) chưa được duyệt – đang dùng GCN đã duyệt`);
  if (cal && points.length && !points.some((p) => p.numeric_at)) notes.push('Bảng số hiệu chính của GCN chưa chuyển sang dạng số (Công cụ dữ liệu)');
  return { equipment: eq, calibration: cal, points, usable, notes };
}

function materialUsable(m, checkDate) {
  if (!m.active) return { ok: false, reason: 'đã ngưng sử dụng' };
  if (m.expiry_date && String(m.expiry_date).slice(0, 10) < String(checkDate).slice(0, 10)) return { ok: false, reason: `đã hết hạn dùng (${String(m.expiry_date).slice(0, 10)})` };
  return { ok: true };
}
async function materialContext(db, id, checkDate) {
  const m = id ? await db.one('SELECT * FROM reference_materials WHERE id = $1', [id]) : null;
  return m ? { material: m, usable: materialUsable(m, checkDate) } : { material: null, usable: null };
}

async function controlHistory(db, itemId, materialId) {
  const rows = await db.many(
    `SELECT v.measured FROM check_values v JOIN checks k ON k.id = v.check_id
     WHERE v.check_item_id = $1 AND v.measured IS NOT NULL AND (v.params -> 'meta' -> 'material' ->> 'id')::int IS NOT DISTINCT FROM $2::int
     ORDER BY k.performed_at DESC LIMIT 10`, [itemId, materialId || null]);
  return rows.map((r) => Number(r.measured)).reverse();
}

// Đánh giá cả phiếu. entries: { [itemId]: { readings, refReadings, setpoint, nominal, LL, UL, qualitative, ref_id, material_id } }
async function evaluateEntries(db, items, entries, { checkDate, approvedLowTur = false } = {}) {
  const refCache = new Map(), matCache = new Map();
  const results = [];
  for (const item of items) {
    const e = entries[item.id] || {};
    const refId = Number(e.ref_id) || item.reference_equipment_id || null;
    const matId = Number(e.material_id) || item.reference_material_id || null;
    if (refId && !refCache.has(refId)) refCache.set(refId, await refContext(db, refId, checkDate));
    if (matId && !matCache.has(matId)) matCache.set(matId, await materialContext(db, matId, checkDate));
    const ref = refId ? refCache.get(refId) : null;
    const mc = matId ? matCache.get(matId) : { material: null, usable: null };
    const history = item.method === 'control_limits' ? await controlHistory(db, item.id, mc.material ? mc.material.id : null) : [];
    const res = evaluateItem(item, e, { ref, material: mc.material, materialUsable: mc.usable, history, approvedLowTur });
    if (ref && ref.notes.length && res.filled) res.warnings.push(...ref.notes.map((x) => `${ref.equipment.code}: ${x}`));
    // D4.4 / câu hỏi 12: chuẩn / chất chuẩn quá hạn → CHẶN ghi kết quả.
    res.blockers = [];
    if (res.filled && ref && !ref.usable.ok) res.blockers.push(`Chuẩn ${ref.equipment.code}: ${ref.usable.reason}`);
    if (res.filled && mc.material && mc.usable && !mc.usable.ok) res.blockers.push(`${mc.material.code}: ${mc.usable.reason}`);
    // D7.8: chưa đủ điều kiện mục 8.3 → chặn ghi (quy tắc này không có "Không kết luận được").
    if (res.filled && item.decision_rule === 'reading_simple') res.blockers.push(...res.errors.filter((x) => x.startsWith('Mục 8.3')).map((x) => `${item.name}: ${x}`));
    res.item = item; res.refId = refId; res.matId = matId; res.entry = e;
    results.push(res);
  }
  return { results, overall: overallVerdict(results), blockers: results.flatMap((r) => r.blockers) };
}

// D7.8: điều kiện áp dụng mục 8.3 của 1 chỉ tiêu theo cấu hình hiện tại → { ok, U0, T, errors }.
async function section83(db, item, date) {
  const LL = n(item.lower_limit), UL = n(item.upper_limit);
  const T = isNum(LL) && isNum(UL) ? (UL - LL) / 2 : null;
  if (item.method === 'torque') {
    const u = await require('./mooney-store').kitU0(date);
    if (!u.ok) return { ok: false, U0: null, T, errors: [`Mục 8.3: chưa tính được U₀ (${u.reason})`] };
    return { U0: u.U0, T, ...D.readingSimpleAllowed({ U0: u.U0, T, approved: true }) };
  }
  let U = null, k = 2, reason = 'chưa gắn chuẩn và chưa nhập u_khác';
  if (item.reference_equipment_id) {
    const ctx = await refContext(db, item.reference_equipment_id, date);
    const at = n(item.nominal);
    const c = !ctx.usable.ok ? { ok: false, reason: ctx.usable.reason } : D.refCorrectionAt(refPointsInUnit(ctx.points, item.unit || '').points, at, { mode: item.reference_mode || 'interpolate' });
    if (c.ok) { U = c.U; k = c.k || 2; } else reason = c.reason;
  } else if (item.reference_material_id) {
    const m = await db.one('SELECT uncertainty, coverage_k FROM reference_materials WHERE id = $1', [item.reference_material_id]);
    if (m && isNum(n(m.uncertainty))) { U = n(m.uncertainty); k = n(m.coverage_k) || 2; } else reason = 'chất chuẩn chưa có độ KĐBĐ';
  } else if (n(item.u_other) > 0) U = 0;
  if (U === null) return { ok: false, U0: null, T, errors: [`Mục 8.3: chưa tính được U₀ (${reason})`] };
  const U0 = D.u0({ U, k, refResolution: n(item.ref_resolution), uOther: n(item.u_other) });
  return { U0, T, ...D.readingSimpleAllowed({ U0, T, approved: true }) };
}

module.exports = {
  MOONEY, P0, OWN_PAGE, itemDue, enMonth, enText, openEn, SQL_EN_MAT, enName, section83, FREQ_LABEL, METHOD_LABEL, RULE_LABEL, FREQ_STEP,
  parseReadings, refPointsInUnit, evaluateItem, overallVerdict, reevaluateApproved, nextDueOf, limitText, nominalText,
  loadItems, refContext, materialContext, materialUsable, controlHistory, evaluateEntries, normUnit,
};
