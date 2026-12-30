// Đợt 2c – Phiếu kiểm tra theo chỉ tiêu (D3, D4, D5, D6): tự lấy số hiệu chính của chuẩn, tính E, U, TUR, w,
// kết luận 3 trạng thái, lưu ảnh chụp tham số; xử lý "Không kết luận được" (D4.3) và TUR < 2 (D6.3).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');

const vnDate = (ts) => new Intl.DateTimeFormat('en-CA', { timeZone: h.TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
const CE = require('../check-eval');
const { EN_ACTION } = require('../use-status');

const P0 = require('../p0');
const P0S = require('../p0-store');

const router = express.Router();
// Biên bản có trang riêng (QF 16-22, 16-23, 16-25) → đường dẫn, hoặc null.
async function recordUrl(checkId) {
  const r = await db.one("SELECT 'mooney' AS k FROM mooney_records WHERE check_id = $1 UNION ALL SELECT 'p0' FROM p0_records WHERE check_id = $1", [checkId]);
  return r ? `/${r.k}/records/${checkId}` : null;
}
// Máy P0 không có hiệu chuẩn mômen.
const enActions = (p0) => (p0 ? { remeasure: EN_ACTION.remeasure, stop: EN_ACTION.stop } : EN_ACTION);
const FOLLOWUP = { repeat: 'Đo lặp lại (≥ 3 lần, lấy trung bình)', better_ref: 'Kiểm tra lại bằng chuẩn có U nhỏ hơn', manager_decision: 'PT.TB + Trưởng phòng quyết định' };
const DECISION = { allow: 'Cho phép sử dụng', recheck: 'Kiểm tra lại', stop: 'Ngừng sử dụng – lập phiếu báo hư' };

async function referenceStandards() {
  return db.many(
    `SELECT e.id, e.code, e.name, e.next_calibration_date FROM equipment e
     WHERE e.reference_standard AND e.status <> 'retired' ORDER BY ${h.eqOrder('e')}`);
}
async function activeMaterials() {
  return db.many('SELECT id, code, name, kind, lot_no, expiry_date, unit, assigned_value, uncertainty FROM reference_materials WHERE active ORDER BY code');
}

async function hasItems(equipmentId) {
  const r = await db.one('SELECT COUNT(*)::int AS n FROM equipment_check_items WHERE equipment_id = $1 AND active', [equipmentId]);
  return r.n > 0;
}

function scopeOf(q, items) {
  const has = (c) => items.some((x) => x.category === c);
  if (q === 'periodic' && has('periodic')) return 'periodic';
  if (q === 'routine' && has('routine')) return 'routine';
  return has('routine') ? 'routine' : 'periodic';
}

// Đọc ô nhập theo từng chỉ tiêu: x_<id>_readings, x_<id>_ref …
function readEntries(body, items) {
  const out = {};
  for (const it of items) {
    const g = (k) => h.str(body[`x_${it.id}_${k}`], 200) || '';
    out[it.id] = {
      // Chỉ tiêu có số lần đo quy định: mỗi lần 1 ô (bàn phím số trên điện thoại không có dấu ;).
      readings: h.str(h.arr(body[`x_${it.id}_readings`]).map((v) => String(v).trim()).filter(Boolean).join('; '), 200) || '', refReadings: g('ref_readings'), setpoint: g('setpoint'), nominal: g('nominal'), LL: g('ll'), UL: g('ul'),
      qualitative: h.oneOf(body[`x_${it.id}_qual`], ['pass', 'fail'], ''), ref_id: h.intOrNull(body[`x_${it.id}_ref`]), material_id: h.intOrNull(body[`x_${it.id}_mat`]),
    };
  }
  return out;
}

async function formItems(eqId, scope) {
  const every = await CE.loadItems(db, eqId);
  const all = every.filter((x) => !CE.OWN_PAGE.includes(x.method)); // mẫu QC X-chart nhập ở /qc, QF 16-22 / 16-23 ở /mooney
  const sc = scopeOf(scope, all);
  return { all, scope: sc, items: all.filter((x) => x.category === sc), qc: every.filter((x) => x.method === 'xchart'), mooney: every.some((x) => CE.MOONEY[x.method]), p0: every.some((x) => x.is_p0) };
}

async function renderItemsForm(req, res, status, eq, k, extra = {}) {
  const [refs, mats, f] = await Promise.all([referenceStandards(), activeMaterials(), formItems(eq.id, k.scope)]);
  const day = /^\d{4}-\d{2}-\d{2}/.test(k.performed_local || '') ? k.performed_local.slice(0, 10) : h.todayVN();
  const gate = f.p0 && f.items.some((x) => x.method === 'en') ? await P0S.gate(eq.id, day) : null;
  res.status(status).render('checks/form-items', { p0: f.p0, gate, gateDay: day, EN_GUIDE: P0.EN_GUIDE,
    title: 'Ghi kết quả kiểm tra', eq, k, refs, mats, items: f.items, all: f.all, scope: f.scope, qc: f.qc, mooney: f.mooney, CE, FOLLOWUP, EN_ACTION: enActions(f.p0),
    errors: extra.errors || {}, today: h.todayVN(),
    evald: extra.evald ? { overall: extra.evald.overall, blockers: extra.evald.blockers, byId: Object.fromEntries(extra.evald.results.map((r) => [r.item.id, publicResult(r)])) } : null,
  });
}

// GET /checks/new khi thiết bị có cấu hình chỉ tiêu (gọi từ routes/checks.js).
async function newForm(req, res, eq) {
  // D7.1 mục 6: máy có mẫu QC X-chart → mở thẳng trang nhập mẫu QC (còn chỉ tiêu khác thì vào theo tab).
  const f = await formItems(eq.id, req.query.scope);
  if (f.qc.length && (!f.all.length || !['periodic', 'routine'].includes(req.query.scope))) return res.redirect(`/qc/${f.qc[0].id}`);
  const k = { scope: req.query.scope, performed_local: h.nowLocalInput(), entries: {}, notes: '', followup: '', followup_note: '' };
  await renderItemsForm(req, res, 200, eq, k);
}

function publicResult(r) {
  const x = r.result || {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    id: r.item.id, filled: r.filled, verdict: r.verdict, label: r.label || '',
    x_ref: num(x.x_ref), E: num(x.E), En: num(x.En), U: num(x.U), TUR: num(x.TUR), w: num(x.w), AL: num(x.AL), AU: num(x.AU),
    rule: x.rule || null, ruleLabel: CE.RULE_LABEL[x.rule] || '', ruleText: x.ruleText || '', unit: r.item.unit || '',
    errors: r.errors, warnings: r.warnings, blockers: r.blockers || [],
  };
}

async function evaluateRequest(body, eq) {
  const ids = h.arr(body.item_ids).map(Number).filter((x) => Number.isInteger(x) && x > 0);
  const items = (await CE.loadItems(db, eq.id)).filter((x) => ids.includes(x.id) && !CE.OWN_PAGE.includes(x.method));
  const performed = h.str(body.performed_local, 20) || '';
  const checkDate = /^\d{4}-\d{2}-\d{2}/.test(performed) ? performed.slice(0, 10) : h.todayVN();
  const entries = readEntries(body, items);
  const ev = await CE.evaluateEntries(db, items, entries, { checkDate });
  return { items, entries, checkDate, ev };
}

// Xem trước kết quả khi đang nhập (JSON) – cùng module tính với lúc lưu.
router.post('/checks/evaluate', requirePerm('check.create'), async (req, res) => {
  const eq = await db.one('SELECT id FROM equipment WHERE id = $1', [h.intOrNull(req.body.equipment_id) || 0]);
  if (!eq) return res.status(400).json({ error: 'Thiết bị không tồn tại' });
  const { ev } = await evaluateRequest(req.body, eq);
  res.json({ overall: ev.overall, overallLabel: ev.overall ? h.labels.checkResult[ev.overall] : '', blockers: ev.blockers, items: ev.results.map(publicResult) });
});

// Hạn kiểm tra giữa kỳ của thiết bị = hạn sớm nhất trong các chỉ tiêu giữa kỳ đã thực hiện (D5 #8).
async function recomputeNextDue(t, eq, checkDate) {
  const rows = (await t.query(
    `SELECT i.id, i.frequency, i.method, i.plan_months, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date)::text AS last
     FROM equipment_check_items i
     JOIN check_values v ON v.check_item_id = i.id
     JOIN checks k ON k.id = v.check_id
     WHERE i.equipment_id = $1 AND i.active AND k.cancelled_at IS NULL AND i.category = 'periodic' AND (v.verdict = 'pass' OR k.decision = 'allow')
     GROUP BY i.id`, [eq.id])).rows;
  // Chỉ tiêu Mooney chưa làm lần nào vẫn tính hạn, để mẫu chuẩn hằng tháng không che mất hiệu chuẩn mômen.
  const never = rows.length ? (await t.query("SELECT id, frequency, method, plan_months FROM equipment_check_items WHERE equipment_id = $1 AND active AND method = ANY($2)", [eq.id, Object.keys(CE.MOONEY)])).rows.filter((x) => !rows.some((r) => r.id === x.id)) : [];
  const dues = [...rows, ...never].map((r) => CE.itemDue(r, r.last || null, h)).filter(Boolean).sort();
  let next = dues[0] || null;
  if (!next) {
    // Thiết bị có chỉ tiêu giữa kỳ nhưng chưa làm lần nào theo chỉ tiêu → không đổi hạn (kiểm tra hằng ngày không thay cho giữa kỳ).
    const per = (await t.query("SELECT COUNT(*)::int AS n FROM equipment_check_items WHERE equipment_id = $1 AND active AND category = 'periodic'", [eq.id])).rows[0].n;
    if (per) return null;
    next = h.nextByInterval(checkDate, eq.intermediate_check_interval);
  }
  if (next && next !== (eq.next_intermediate_check_date ? String(eq.next_intermediate_check_date).slice(0, 10) : null)) {
    await t.query('UPDATE equipment SET next_intermediate_check_date = $2, updated_at = now() WHERE id = $1', [eq.id, next]);
    return next;
  }
  return null;
}

const refLine = (refs) => refs.map((r) => `${r.equipment.name} (${r.equipment.code}) – ${r.calibration ? `HC ${h.fmtDate(r.calibration.performed_date)}, ${r.calibration.label_no ? 'tem ' + r.calibration.label_no : 'GCN ' + (r.calibration.certificate_no || '—')}` : 'chưa có GCN đã duyệt'}`).join('; ');

// POST /checks (mode = items) – gọi từ routes/checks.js.
async function save(req, res) {
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [h.intOrNull(req.body.equipment_id) || 0]);
  if (!eq) { flash(req, 'error', 'Thiết bị không tồn tại.'); return res.redirect('/checks'); }
  const k = {
    scope: h.oneOf(req.body.scope, ['periodic', 'routine'], ''), performed_local: h.str(req.body.performed_local, 20),
    notes: h.str(req.body.notes, 3000), followup: h.oneOf(req.body.followup, Object.keys(FOLLOWUP), ''), followup_note: h.str(req.body.followup_note, 500),
    en_action: h.oneOf(req.body.en_action, Object.keys(EN_ACTION), ''),
  };
  k.gate_reason = h.str(req.body.gate_reason, 500);
  const ts = h.localInputToTs(k.performed_local);
  const { items, entries, checkDate, ev } = await evaluateRequest(req.body, eq);
  k.entries = entries;
  const errors = {};
  if (!ts) errors.performed_local = 'Thời gian không hợp lệ.';
  const filled = ev.results.filter((r) => r.filled);
  if (!filled.length) errors.items = 'Nhập số đo cho ít nhất một chỉ tiêu.';
  const bad = ev.results.filter((r) => r.inputErrors && r.inputErrors.length);
  if (bad.length) errors.items = `Số đo không hợp lệ: ${bad.map((r) => `${r.item.name} – ${r.inputErrors.join(', ')}`).join('; ')}`;
  if (ev.blockers.length) errors.items = `Không ghi được kết quả (D4.4): ${[...new Set(ev.blockers)].join('; ')}.`;
  if (!errors.items && ev.overall === 'inconclusive' && !k.followup) errors.followup = 'Kết quả "Không kết luận được" – chọn hướng xử lý (HD 16-02 mục 9).';
  if (k.followup === 'manager_decision' && !k.followup_note && ev.overall === 'inconclusive') errors.followup_note = 'Ghi lý do / nội dung cần Trưởng phòng quyết định.';
  const enFail = filled.some((r) => r.item.method === 'en' && r.verdict === 'fail');
  if (enFail && !k.en_action) errors.en_action = 'En > 1 – chọn hướng xử lý (D7.2).';
  const enP0 = filled.filter((r) => r.item.method === 'en' && r.item.is_p0);
  if (enP0.length && k.en_action === 'torque_cal') errors.en_action = 'Máy P0: chọn Đo lại hoặc Ngừng sử dụng.';
  const gate = enP0.length ? await P0S.gate(eq.id, checkDate) : null; // điểm 0, khe hở chưa Đạt → phải ghi lý do
  if (gate && !k.gate_reason) errors.gate_reason = `${gate.text}. Làm và ghi kiểm tra hằng ngày trước, hoặc ghi lý do vẫn đo mẫu chuẩn.`;
  if (gate) enP0.forEach((r) => { r.params.gate = { text: gate.text, reason: k.gate_reason }; });
  if (Object.keys(errors).length) return renderItemsForm(req, res, 400, eq, k, { errors, evald: ev });

  const result = ev.overall;
  const usedRefs = new Map();
  for (const r of filled) if (r.refId && r.params.meta.ref) usedRefs.set(r.refId, r);
  const refCtx = [];
  for (const id of usedRefs.keys()) refCtx.push(await CE.refContext(db, id, checkDate));
  const formCodes = [...new Set(filled.map((r) => r.item.form_code).filter(Boolean))].join(', ') || null;
  let nextDue = null;
  const id = await db.tx(async (t) => {
    const ins = await t.query(
      `INSERT INTO checks (equipment_id, template_id, form_code, performed_at, performed_by, reference_equipment, reference_ids, reference_note, result, notes, followup, followup_note, en_action)
       VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [eq.id, formCodes, ts, req.user.id, refLine(refCtx) || null, [...usedRefs.keys()],
        [...new Set(filled.map((r) => r.params.meta.material && `${r.params.meta.material.code}${r.params.meta.material.lot_no ? ' lô ' + r.params.meta.material.lot_no : ''}`).filter(Boolean))].join('; ') || null,
        result, k.notes, result === 'inconclusive' ? k.followup : null, result === 'inconclusive' ? k.followup_note : null, enFail ? k.en_action : null]);
    const checkId = ins.rows[0].id;
    let seq = 0;
    for (const r of filled) {
      seq += 1;
      const it = r.item, row = r.row, meta = r.params.meta;
      await t.query(
        `INSERT INTO check_values (check_id, seq, name, unit, target, tolerance, min_value, max_value, measured, ok,
           check_item_id, ref_reading, x_ref, error_value, u_c, expanded_u, tur, guard_w, accept_low, accept_high, decision_rule, verdict, params)
         VALUES ($1, $2, $3, $4, $5, NULL, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)`,
        [checkId, seq, CE.enName(it, meta.material).slice(0, 160), it.unit, meta.nominal, meta.LL, meta.UL, row.measured, row.ok,
          it.id, row.ref_reading, row.x_ref, row.error_value, row.u_c, row.expanded_u, row.tur, row.guard_w, row.accept_low, row.accept_high, row.decision_rule, row.verdict,
          JSON.stringify(r.params)]);
    }
    if (result === 'pass') nextDue = await recomputeNextDue(t, eq, checkDate);
    return checkId;
  });
  const summary = filled.map((r) => `${CE.enName(r.item, r.params.meta.material)}: ${r.label}${r.row.error_value !== null ? ` (${r.item.method === 'en' ? 'En' : 'E'} = ${h.fmtNum(r.row.error_value)}${r.row.expanded_u !== null ? `, U = ${h.fmtNum(r.row.expanded_u)}` : ''})` : ''}`).join('; ');
  await audit(req, 'create', 'check', id, `${eq.code}: ${h.labels.checkResult[result]} – ${summary}${enFail ? ` · En > 1: ${EN_ACTION[k.en_action]}` : ''}${gate ? ` · ${gate.text} – vẫn đo vì: ${k.gate_reason}` : ''}${nextDue ? ` · hạn kế tiếp ${h.fmtDate(nextDue)}` : ''}`.slice(0, 2000));
  if (result === 'fail') {
    if (enFail && k.en_action === 'torque_cal') await require('../care').requestTorque(req, { equipmentId: eq.id, source: 'en', sourceId: id, eventDate: checkDate, reason: 'Mẫu chuẩn En > 1' });
    require('../notify').checkFail(req, id);
    if (enFail && k.en_action !== 'stop' && !filled.some((r) => r.item.method !== 'en' && r.verdict === 'fail')) {
      flash(req, 'error', `${eq.code}: En > 1 – KHÔNG ĐẠT. Hướng xử lý: ${EN_ACTION[k.en_action]}. Máy bị khoá tới khi mẫu chuẩn này có kết quả En ≤ 1.${enP0.length ? ` ${P0.EN_GUIDE}` : ''}`);
      return res.redirect(`/checks/${id}`);
    }
    flash(req, 'error', `${eq.code}: kết quả kiểm tra KHÔNG ĐẠT. Ngừng sử dụng thiết bị, lập phiếu báo hư và đánh giá ảnh hưởng đến kết quả thử từ lần kiểm tra Đạt gần nhất (ISO 17025 mục 7.10).`);
    const failed = filled.filter((r) => r.verdict === 'fail').map((r) => r.item.name).join(', ');
    return res.redirect(`/maintenance/new?equipment_id=${eq.id}&kind=incident&from_check=${id}${failed ? '&hint=' + encodeURIComponent(failed) : ''}`);
  }
  if (result === 'inconclusive') flash(req, 'warning', `${eq.code}: KHÔNG KẾT LUẬN ĐƯỢC – thiết bị hiện "Sử dụng có điều kiện" cho tới khi ${k.followup === 'manager_decision' ? 'Trưởng phòng quyết định' : 'kiểm tra lại'}. Hạn kiểm tra không được cập nhật.`);
  else flash(req, 'success', `Đã ghi kết quả kiểm tra ${eq.code}: Đạt.${nextDue ? ` Hạn kiểm tra kế tiếp: ${h.fmtDate(nextDue)}.` : ''}`);
  res.redirect(`/checks/${id}`);
}

// ---------- Chi tiết một lần kiểm tra + xử lý của Trưởng phòng ----------
async function loadCheck(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const k = await db.one(
    `SELECT k.*, e.code, e.name AS eq_name, e.status AS eq_status, u.full_name AS performed_by_name, d.full_name AS decided_by_name, a.full_name AS low_tur_by_name
     FROM checks k JOIN equipment e ON e.id = k.equipment_id
     LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN users d ON d.id = k.decided_by LEFT JOIN users a ON a.id = k.low_tur_approved_by
     WHERE k.id = $1`, [id]);
  if (!k) return null;
  k.values = await db.many('SELECT * FROM check_values WHERE check_id = $1 ORDER BY seq, id', [k.id]);
  k.values.forEach((v) => { for (const c of ['measured', 'ref_reading', 'x_ref', 'error_value', 'u_c', 'expanded_u', 'tur', 'guard_w', 'accept_low', 'accept_high', 'min_value', 'max_value', 'target']) v[c] = v[c] === null ? null : Number(v[c]); });
  k.lowTur = k.values.some((v) => v.params && (v.params.errors || []).some((e) => /TUR < 2 – chặn/.test(e)));
  return k;
}

router.get('/checks/:id', async (req, res, next) => {
  const k = await loadCheck(req.params.id);
  if (!k) return next();
  if (k.qc_grade) return res.redirect(`/qc/results/${k.id}`);
  const own = await recordUrl(k.id);
  if (own) return res.redirect(own);
  const p0en = k.values.some((v) => v.decision_rule === 'en') && await P0S.isP0(k.equipment_id);
  res.render('checks/show', { enGuide: p0en ? P0.EN_GUIDE : null, gate: (k.values.find((v) => v.params && v.params.gate) || { params: {} }).params.gate || null, title: `Kiểm tra ${k.code} – ${h.fmtDateTime(k.performed_at)}`, k, CE, FOLLOWUP, DECISION, EN_ACTION });
});

// D6.3: TUR < 2 → Trưởng phòng phê duyệt (người duyệt, ngày, lý do) → tính lại từ ảnh chụp với w = U.
router.post('/checks/:id/approve-low-tur', requirePerm('plan.approve'), async (req, res, next) => {
  const k = await loadCheck(req.params.id);
  if (!k) return next();
  const reason = h.str(req.body.reason, 300);
  if (!reason) { flash(req, 'error', 'Ghi lý do phê duyệt.'); return res.redirect(`/checks/${k.id}`); }
  if (!k.lowTur || k.low_tur_approved_at) { flash(req, 'info', 'Lần kiểm tra này không cần / đã được phê duyệt TUR.'); return res.redirect(`/checks/${k.id}`); }
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [k.equipment_id]);
  const changes = [];
  let nextDue = null;
  const verdicts = [];
  await db.tx(async (t) => {
    for (const v of k.values) {
      const again = v.params && v.params.input && v.params.input.kind ? CE.reevaluateApproved(v.params) : null;
      if (!again) { verdicts.push(v.verdict); continue; }
      const row = again.row;
      verdicts.push(row.verdict);
      if (row.verdict !== v.verdict) changes.push(`${v.name}: ${h.labels.checkResult[v.verdict] || '—'} → ${h.labels.checkResult[row.verdict]}`);
      await t.query(
        `UPDATE check_values SET x_ref = $2, error_value = $3, u_c = $4, expanded_u = $5, tur = $6, guard_w = $7, accept_low = $8, accept_high = $9,
           decision_rule = $10, verdict = $11, ok = $12, params = $13 WHERE id = $1`,
        [v.id, row.x_ref, row.error_value, row.u_c, row.expanded_u, row.tur, row.guard_w, row.accept_low, row.accept_high, row.decision_rule, row.verdict, row.ok,
          JSON.stringify({ ...again.params, previous: { verdict: v.verdict, errors: v.params.errors } })]);
    }
    const result = verdicts.includes('fail') ? 'fail' : verdicts.includes('inconclusive') ? 'inconclusive' : 'pass';
    await t.query('UPDATE checks SET low_tur_approved_by = $2, low_tur_approved_at = now(), low_tur_reason = $3, result = $4 WHERE id = $1', [k.id, req.user.id, reason, result]);
    if (result === 'pass') nextDue = await recomputeNextDue(t, eq, vnDate(k.performed_at));
    k.newResult = result;
  });
  await audit(req, 'approve', 'check', k.id, `${k.code}: phê duyệt TUR < 2 (w = U) – ${reason}. Kết quả: ${h.labels.checkResult[k.newResult]}${changes.length ? ' (' + changes.join('; ') + ')' : ''}`.slice(0, 2000));
  flash(req, k.newResult === 'pass' ? 'success' : 'warning', `Đã phê duyệt TUR < 2. Kết quả sau khi áp w = U: ${h.labels.checkResult[k.newResult]}.${nextDue ? ` Hạn kiểm tra kế tiếp: ${h.fmtDate(nextDue)}.` : ''}`);
  if (k.newResult === 'fail') require('../notify').checkFail(req, k.id);
  if (k.newResult === 'fail') return res.redirect(`/maintenance/new?equipment_id=${k.equipment_id}&kind=incident&from_check=${k.id}`);
  res.redirect(`/checks/${k.id}`);
});

// D4.3: Trưởng phòng quyết định cho kết quả Không kết luận được.
router.post('/checks/:id/decide', requirePerm('plan.approve'), async (req, res, next) => {
  const k = await loadCheck(req.params.id);
  if (!k) return next();
  const decision = h.oneOf(req.body.decision, Object.keys(DECISION), '');
  const note = h.str(req.body.note, 500);
  if (k.qc_grade) return res.redirect(`/qc/results/${k.id}`); // mẫu QC xử lý theo D7.1
  if (k.result !== 'inconclusive') { flash(req, 'info', 'Chỉ quyết định cho kết quả "Không kết luận được".'); return res.redirect(`/checks/${k.id}`); }
  if (!decision || !note) { flash(req, 'error', 'Chọn quyết định và ghi lý do.'); return res.redirect(`/checks/${k.id}`); }
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [k.equipment_id]);
  let nextDue = null;
  await db.tx(async (t) => {
    await t.query(`UPDATE checks SET decision = $2, decided_by = $3, decided_at = now(),
                   followup_note = CONCAT_WS(' | ', NULLIF(followup_note, ''), $4::text) WHERE id = $1`, [k.id, decision, req.user.id, `Trưởng phòng: ${note}`]);
    if (decision === 'allow') nextDue = await recomputeNextDue(t, eq, vnDate(k.performed_at));
  });
  await audit(req, 'approve', 'check', k.id, `${k.code}: quyết định "${DECISION[decision]}" cho kết quả Không kết luận được – ${note}${nextDue ? ` · hạn kế tiếp ${h.fmtDate(nextDue)}` : ''}`);
  if (decision === 'stop') {
    flash(req, 'error', `${k.code}: ngừng sử dụng – lập phiếu báo hư.`);
    return res.redirect(`/maintenance/new?equipment_id=${k.equipment_id}&kind=incident&from_check=${k.id}`);
  }
  flash(req, 'success', `Đã ghi quyết định: ${DECISION[decision]}.`);
  res.redirect(await recordUrl(k.id) || `/checks/${k.id}`);
});

// Trạng thái sử dụng theo kết quả kiểm tra (D4.3): kết quả Không đạt / Không kết luận được còn mở
// = chưa có quyết định "cho phép" và chưa có lần kiểm tra Đạt sau đó cho cùng chỉ tiêu.
async function openCheckIssues(equipmentId) {
  return (await openCheckIssuesMany([equipmentId])).get(equipmentId) || [];
}

// Nhiều thiết bị trong 1 truy vấn (in tem hàng loạt): Map(equipment_id → [phiếu còn mở]).
async function openCheckIssuesMany(ids) {
  const all = await db.many(
    `SELECT k.equipment_id, k.id, k.result, k.decision, k.followup, k.performed_at, k.qc_grade, k.en_action, k.handling, k.ca_submitted_at, k.ca_approved_at,
            to_char(k.performed_at AT TIME ZONE '${h.TZ}', 'YYYY-MM-DD') AS date,
            COALESCE(array_agg(v.check_item_id || COALESCE(':' || (${CE.SQL_EN_MAT}), '')) FILTER (WHERE v.verdict IN ('fail', 'inconclusive') AND v.check_item_id IS NOT NULL), '{}') AS bad_items,
            COALESCE(array_agg(v.check_item_id::text) FILTER (WHERE v.verdict = 'pass' AND v.check_item_id IS NOT NULL), '{}')
              || COALESCE(array_agg(v.check_item_id || ':' || (${CE.SQL_EN_MAT})) FILTER (WHERE v.verdict = 'pass' AND (${CE.SQL_EN_MAT}) IS NOT NULL), '{}') AS ok_items
     FROM checks k LEFT JOIN check_values v ON v.check_id = k.id LEFT JOIN equipment_check_items i ON i.id = v.check_item_id
     WHERE k.equipment_id = ANY($1::int[]) AND k.cancelled_at IS NULL GROUP BY k.id ORDER BY k.performed_at DESC, k.id DESC`, [ids]);
  const by = new Map();
  all.forEach((r) => { if (!by.has(r.equipment_id)) by.set(r.equipment_id, []); by.get(r.equipment_id).push(r); });
  const out = new Map([...by].map(([id, rows]) => [id, openFromRows(rows)]));
  // D7.3: yêu cầu hiệu chuẩn mômen còn mở → cùng đi vào băng trạng thái.
  (await require('../care').torqueIssues(ids)).forEach((t, id) => out.set(id, [...(out.get(id) || []), t]));
  return out;
}

// rows: các lần kiểm tra của 1 thiết bị, mới → cũ.
function openFromRows(rows) {
  const cleared = new Set();
  const open = [];
  rows.forEach((r, i) => { // mới → cũ
    const bad = r.bad_items || [];
    if (r.result !== 'pass' && r.decision !== 'allow') {
      // Phiếu theo chỉ tiêu: còn mở nếu có chỉ tiêu chưa được kiểm tra Đạt lại. Phiếu cũ: chỉ xét lần mới nhất.
      // Mẫu QC = K: có QC đạt sau đó vẫn chưa đủ, phải có phiếu hành động khắc phục đã duyệt (D7.1 – số 4).
      if ((r.qc_grade === 'K' && !r.ca_approved_at) || (bad.length ? bad.some((x) => !cleared.has(x)) : i === 0)) open.push(r);
    }
    (r.ok_items || []).forEach((x) => cleared.add(x));
    if (r.decision === 'allow') bad.forEach((x) => cleared.add(x));
  });
  return open.map((r) => ({ id: r.id, result: r.result, decision: r.decision, followup: r.followup, performed_at: r.performed_at,
    ...(r.qc_grade ? { qc_grade: r.qc_grade, date: r.date, handling: !!r.handling, ca_submitted_at: r.ca_submitted_at, ca_approved_at: r.ca_approved_at } : {}), ...(r.en_action ? { en_action: r.en_action } : {}) }));
}

module.exports = router;
Object.assign(module.exports, { recordUrl, recomputeNextDue, newForm, save, hasItems, openCheckIssues, openCheckIssuesMany, openFromRows, loadCheck, FOLLOWUP, DECISION });
