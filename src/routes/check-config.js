// Đợt 2c – Cấu hình chỉ tiêu kiểm tra từng thiết bị (D4.1 / D5 #3, #8 / D6.2) và danh mục chất chuẩn (D5 #10).
// Mọi giá trị đều sửa được trên giao diện; mỗi thao tác ghi Nhật ký hệ thống (A8).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles } = require('../services');
const { storageGuard } = require('../storage');
const { getSetting } = require('../settings');
const CE = require('../check-eval');

const router = express.Router();

const FREQS = Object.keys(CE.FREQ_LABEL);
const METHODS = Object.keys(CE.METHOD_LABEL);
const RULES = Object.keys(CE.RULE_LABEL);
const MAT_KINDS = { crm: 'Mẫu chuẩn / chất chuẩn được chứng nhận', qc_lot: 'Lô mẫu QC', solution: 'Dung dịch chuẩn', other: 'Khác' };

// Số chặt chẽ: trống → null; "1,5" → 1.5; chữ → NaN (báo lỗi).
function strictNum(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (!s) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : NaN;
}

async function refStandards() {
  return db.many(`SELECT id, code, name FROM equipment WHERE reference_standard AND status <> 'retired' ORDER BY ${h.eqOrder('')}`);
}
async function materials(includeId) {
  return db.many('SELECT id, code, name, kind, lot_no, expiry_date, active FROM reference_materials WHERE active OR id = $1 ORDER BY code', [includeId || 0]);
}

// ================= Chỉ tiêu kiểm tra của thiết bị =================
const ITEM_FIELDS = ['seq', 'group_code', 'name', 'category', 'frequency', 'form_code', 'method', 'decision_rule', 'unit', 'nominal', 'nominal_text',
  'lower_limit', 'upper_limit', 'limit_mode', 'limit_text', 'reference_equipment_id', 'reference_material_id', 'reference_mode',
  'resolution', 'ref_resolution', 'u_other', 'u_lab', 'n_readings', 'plan_months', 'active', 'notes'];
const NUM_FIELDS = ['nominal', 'lower_limit', 'upper_limit', 'resolution', 'ref_resolution', 'u_other', 'u_lab'];

function readItem(b) {
  const x = {
    seq: h.intOrNull(b.seq) || 0,
    group_code: h.str(b.group_code, 20),
    name: h.str(b.name, 200),
    category: h.oneOf(b.category, ['periodic', 'routine'], 'periodic'),
    frequency: h.oneOf(b.frequency, FREQS, '3m'),
    form_code: h.str(b.form_code, 40),
    method: h.oneOf(b.method, METHODS, 'indication'),
    decision_rule: h.oneOf(b.decision_rule, RULES, 'simple'),
    unit: h.str(b.unit, 30),
    nominal_text: h.str(b.nominal_text, 120),
    limit_mode: h.oneOf(b.limit_mode, ['relative', 'absolute'], 'relative'),
    limit_text: h.str(b.limit_text, 200),
    reference_equipment_id: h.intOrNull(b.reference_equipment_id),
    reference_material_id: h.intOrNull(b.reference_material_id),
    reference_mode: h.oneOf(b.reference_mode, ['interpolate', 'exact'], 'interpolate'),
    n_readings: h.intOrNull(b.n_readings),
    plan_months: h.str(b.plan_months, 40),
    active: b.active === 'on' || b.active === '1' || b.active === true,
    notes: h.str(b.notes, 2000),
    raw: {},
  };
  for (const f of NUM_FIELDS) { x.raw[f] = h.str(b[f], 40) || ''; x[f] = strictNum(b[f]); }
  if (x.unit) x.unit = CE.normUnit(x.unit) || x.unit;
  return x;
}

function validateItem(x) {
  const e = {};
  if (!x.name) e.name = 'Nhập tên chỉ tiêu.';
  for (const f of NUM_FIELDS) if (Number.isNaN(x[f])) e[f] = 'Phải là số (dấu phẩy hoặc chấm thập phân).';
  if (!e.lower_limit && !e.upper_limit && x.lower_limit !== null && x.upper_limit !== null && x.lower_limit > x.upper_limit) e.upper_limit = 'Giới hạn trên phải ≥ giới hạn dưới.';
  if ((x.lower_limit === null) !== (x.upper_limit === null)) e.upper_limit = 'Nhập cả giới hạn dưới và trên (hoặc để trống cả hai).';
  if (x.plan_months && !/^\s*(1[0-2]|[1-9])(\s*,\s*(1[0-2]|[1-9]))*\s*$/.test(x.plan_months)) e.plan_months = 'Dạng "2, 5, 8, 11" (tháng 1–12).';
  if (x.method === 'en' && x.decision_rule !== 'en') e.decision_rule = 'Mẫu chuẩn – En dùng quy tắc En ≤ 1.';
  if (x.method === 'control_limits' && x.decision_rule !== 'control_limits') e.decision_rule = 'Mẫu QC dùng quy tắc giới hạn kiểm soát.';
  if ((x.method === 'xchart') !== (x.decision_rule === 'xchart')) e.decision_rule = 'Cách tính X-chart và quy tắc X-chart phải chọn cùng nhau.';
  if (x.method === 'xchart' && x.category !== 'routine') e.category = 'Mẫu QC X-chart là kiểm tra hằng ngày / mỗi lần sử dụng.';
  if (CE.MOONEY[x.method]) {
    if (x.decision_rule !== CE.MOONEY[x.method]) e.decision_rule = `Cách tính này dùng quy tắc "${CE.RULE_LABEL[CE.MOONEY[x.method]]}".`;
    if (x.category !== 'periodic') e.category = 'Hiệu chuẩn mômen, tốc độ rôto, nhiệt độ mâm là kiểm tra giữa hai kỳ hiệu chuẩn.';
    if (x.limit_mode !== (x.method === 'speed' ? 'absolute' : 'relative')) e.limit_mode = x.method === 'speed' ? 'Tốc độ rôto: nhập khoảng thời gian cho phép (giới hạn tuyệt đối).' : 'Dùng sai số cho phép (so với danh định).';
    if (x.upper_limit === null) e.upper_limit = 'Nhập giới hạn.';
    if (['torque_sw', 'plate_temp'].includes(x.method) && x.nominal === null) e.nominal = 'Nhập điểm danh định.';
  }
  if (CE.P0[x.method]) {
    if (x.decision_rule !== CE.P0[x.method]) e.decision_rule = `Cách tính này dùng quy tắc "${CE.RULE_LABEL[CE.P0[x.method]]}".`;
    if (x.category !== 'periodic') e.category = 'QF 16-25 là kiểm tra giữa hai kỳ hiệu chuẩn.';
    if (x.limit_mode !== 'relative') e.limit_mode = 'Dùng sai số cho phép (so với danh định).';
    if (x.nominal === null) e.nominal = 'Nhập nhiệt độ mâm danh định.';
    if (!(x.upper_limit > 0) || x.lower_limit !== -x.upper_limit) e.upper_limit = 'Nhập giới hạn nhiệt độ mâm đối xứng, ví dụ −1 và 1.';
  }
  if (x.n_readings !== null && (x.n_readings < 1 || x.n_readings > 20)) e.n_readings = 'Từ 1 đến 20.';
  if (x.method === 'monitor' && x.decision_rule !== 'monitor') e.decision_rule = 'Chỉ tiêu theo dõi dùng quy tắc "Theo dõi".';
  if (['indication', 'setpoint'].includes(x.method) && !['simple', 'guarded', 'reading_simple'].includes(x.decision_rule)) e.decision_rule = 'Chọn quy tắc Đơn giản, Dải bảo vệ hoặc Theo giá trị đọc (phần mềm vẫn áp quy tắc chặt hơn theo TUR – D6.3).';
  if (x.limit_mode === 'absolute' && x.method === 'indication') e.limit_mode = 'Giới hạn tuyệt đối chỉ dùng cho "Điểm cài đặt" hoặc "Theo dõi".';
  return e;
}

function describeItem(x) {
  return [`${x.name}`, x.nominal !== null ? `điểm ${h.fmtNum(x.nominal)}` : x.nominal_text, CE.limitText(x) || 'chưa có giới hạn',
    CE.RULE_LABEL[x.decision_rule], CE.FREQ_LABEL[x.frequency], x.form_code, x.active ? '' : 'NGỪNG'].filter(Boolean).join(' · ');
}

async function loadEq(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT id, code, name, category, status, requires_intermediate_check, next_intermediate_check_date FROM equipment WHERE id = $1', [id]);
}

// Lần thực hiện gần nhất (Đạt hoặc Trưởng phòng cho phép sử dụng) của từng chỉ tiêu → hạn kế tiếp.
async function itemLastDone(equipmentId) {
  const rows = await db.many(
    `SELECT v.check_item_id AS id, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date)::text AS last
     FROM check_values v JOIN checks k ON k.id = v.check_id
     WHERE k.equipment_id = $1 AND k.cancelled_at IS NULL AND v.check_item_id IS NOT NULL AND (v.verdict = 'pass' OR k.decision = 'allow')
     GROUP BY v.check_item_id`, [equipmentId]);
  return new Map(rows.map((r) => [r.id, r.last]));
}

router.get('/equipment/:id/check-items', async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const [items, last] = await Promise.all([CE.loadItems(db, e.id, { activeOnly: false }), itemLastDone(e.id)]);
  items.forEach((it) => { it.last = last.get(it.id) || null; it.next = CE.itemDue(it, it.last, h); });
  for (const it of items) {
    if (it.decision_rule !== 'reading_simple') continue;
    it.s83 = await CE.section83(db, it, h.todayVN());
    if (it.sec83_approved_by) it.sec83_by = (await db.one('SELECT full_name FROM users WHERE id = $1', [it.sec83_approved_by])).full_name;
  }
  res.render('checks/items', { title: `Chỉ tiêu kiểm tra – ${e.code}`, e, items, CE, today: h.todayVN() });
});

async function renderItemForm(req, res, status, e, x, errors) {
  const [refs, mats] = await Promise.all([refStandards(), materials(x.reference_material_id)]);
  res.status(status).render('checks/item-form', { title: x.id ? 'Sửa chỉ tiêu kiểm tra' : 'Thêm chỉ tiêu kiểm tra', e, x, errors, refs, mats, CE, isP0: require('../p0').isP0Category(e.category) });
}

router.get('/equipment/:id/check-items/new', requirePerm('equipment.write'), async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const m = await db.one('SELECT COALESCE(MAX(seq), 0)::int AS m FROM equipment_check_items WHERE equipment_id = $1', [e.id]);
  const x = readItem({ seq: m.m + 1, active: 'on' });
  await renderItemForm(req, res, 200, e, x, {});
});

router.post('/equipment/:id/check-items', requirePerm('equipment.write'), async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const x = readItem(req.body);
  const errors = validateItem(x);
  if (Object.keys(errors).length) return renderItemForm(req, res, 400, e, x, errors);
  const cols = ITEM_FIELDS;
  const r = await db.one(
    `INSERT INTO equipment_check_items (equipment_id, source, ${cols.join(', ')}) VALUES ($1, 'manual', ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`,
    [e.id, ...cols.map((c) => x[c])]);
  await audit(req, 'create', 'equipment_check_item', r.id, `${e.code}: ${describeItem(x)}`);
  flash(req, 'success', 'Đã thêm chỉ tiêu kiểm tra.');
  res.redirect(`/equipment/${e.id}/check-items`);
});

async function loadItem(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM equipment_check_items WHERE id = $1', [id]);
}
const toForm = (row) => {
  const x = { ...row, raw: {} };
  for (const f of NUM_FIELDS) { x[f] = row[f] === null ? null : Number(row[f]); x.raw[f] = x[f] === null ? '' : h.fmtNum(x[f]); }
  return x;
};

router.get('/check-items/:id/edit', requirePerm('equipment.write'), async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it) return next();
  await renderItemForm(req, res, 200, await loadEq(it.equipment_id), toForm(it), {});
});

router.post('/check-items/:id', requirePerm('equipment.write'), async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it) return next();
  const e = await loadEq(it.equipment_id);
  const x = readItem(req.body);
  x.id = it.id;
  const errors = validateItem(x);
  if (Object.keys(errors).length) return renderItemForm(req, res, 400, e, x, errors);
  const before = toForm(it);
  const changes = ITEM_FIELDS.filter((c) => String(before[c] ?? '') !== String(x[c] ?? '')).map((c) => `${c}: ${before[c] ?? '—'} → ${x[c] ?? '—'}`);
  await db.query(
    `UPDATE equipment_check_items SET ${ITEM_FIELDS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
    [it.id, ...ITEM_FIELDS.map((c) => x[c])]);
  // Đổi giới hạn / chuẩn / độ phân giải… → phê duyệt mục 8.3 không còn giá trị.
  const reset83 = it.sec83_approved_at && S83_FIELDS.some((c) => String(before[c] ?? '') !== String(x[c] ?? ''));
  if (reset83) { await db.query('UPDATE equipment_check_items SET sec83_approved_by = NULL, sec83_approved_at = NULL, sec83_note = NULL WHERE id = $1', [it.id]); changes.push('HUỶ phê duyệt mục 8.3 do đổi cấu hình'); }
  await audit(req, 'update', 'equipment_check_item', it.id, `${e.code}: ${x.name}${changes.length ? ' – ' + changes.join('; ') : ' (không đổi)'}`.slice(0, 2000));
  flash(req, reset83 ? 'warning' : 'success', `Đã lưu chỉ tiêu kiểm tra.${reset83 ? ' Phê duyệt mục 8.3 đã bị huỷ vì cấu hình thay đổi, cần Trưởng phòng duyệt lại.' : ''}`);
  res.redirect(`/equipment/${e.id}/check-items`);
});

// D7.8: Trưởng phòng phê duyệt / huỷ áp dụng HD 16-02 mục 8.3 cho 1 chỉ tiêu.
const S83_FIELDS = ['method', 'decision_rule', 'unit', 'nominal', 'lower_limit', 'upper_limit', 'limit_mode', 'reference_equipment_id', 'reference_material_id', 'reference_mode', 'resolution', 'ref_resolution', 'u_other'];
router.post('/check-items/:id/sec83', requirePerm('plan.approve'), async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it || it.decision_rule !== 'reading_simple') return next();
  const e = await loadEq(it.equipment_id);
  const back = `/equipment/${e.id}/check-items`;
  if (req.body.action === 'revoke') {
    await db.query('UPDATE equipment_check_items SET sec83_approved_by = NULL, sec83_approved_at = NULL, sec83_note = NULL WHERE id = $1', [it.id]);
    await audit(req, 'update', 'equipment_check_item', it.id, `${e.code}: ${it.name} – HUỶ phê duyệt áp dụng HD 16-02 mục 8.3`);
    flash(req, 'warning', 'Đã huỷ phê duyệt mục 8.3.');
    return res.redirect(back);
  }
  const c = await CE.section83(db, it, h.todayVN());
  if (!c.ok) { flash(req, 'error', c.errors.join('; ')); return res.redirect(back); }
  const note = h.str(req.body.note, 300);
  await db.query('UPDATE equipment_check_items SET sec83_approved_by = $2, sec83_approved_at = now(), sec83_note = $3 WHERE id = $1', [it.id, req.user.id, note]);
  await audit(req, 'approve', 'equipment_check_item', it.id, `${e.code}: ${it.name} – phê duyệt áp dụng HD 16-02 mục 8.3 (U₀ = ${h.fmtNum(Math.round(c.U0 * 1000) / 1000)} ≤ T/2 = ${h.fmtNum(c.T / 2)})${note ? ` – ${note}` : ''}`);
  flash(req, 'success', 'Đã phê duyệt áp dụng mục 8.3.');
  res.redirect(back);
});

router.post('/check-items/:id/delete', requirePerm('equipment.write'), async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it) return next();
  const e = await loadEq(it.equipment_id);
  const used = await db.one('SELECT ((SELECT COUNT(*) FROM check_values WHERE check_item_id = $1) + (SELECT COUNT(*) FROM qc_limits WHERE check_item_id = $1))::int AS n', [it.id]);
  if (used.n) {
    // Đã có kết quả → chỉ ngừng dùng để giữ liên kết hồ sơ (ảnh chụp tham số vẫn còn trong kết quả).
    await db.query('UPDATE equipment_check_items SET active = FALSE, updated_at = now() WHERE id = $1', [it.id]);
    await audit(req, 'update', 'equipment_check_item', it.id, `${e.code}: ${it.name} – ngừng dùng (đã có ${used.n} kết quả / giới hạn QC nên không xoá)`);
    flash(req, 'info', `Chỉ tiêu đã có ${used.n} kết quả / giới hạn QC nên được chuyển sang "ngừng dùng" thay vì xoá.`);
  } else {
    await db.query('DELETE FROM equipment_check_items WHERE id = $1', [it.id]);
    await audit(req, 'delete', 'equipment_check_item', it.id, `${e.code}: ${describeItem(toForm(it))}`);
    flash(req, 'success', 'Đã xoá chỉ tiêu kiểm tra.');
  }
  res.redirect(`/equipment/${e.id}/check-items`);
});

// ================= Danh mục chất chuẩn / mẫu kiểm soát =================
const MAT_NUM = ['assigned_value', 'uncertainty', 'coverage_k', 'qc_mean', 'qc_sd', 'qc_min', 'qc_max'];
const MAT_FIELDS = ['code', 'name', 'kind', 'unit', ...MAT_NUM, 'lot_no', 'certificate_no', 'expiry_date', 'active', 'notes',
  'prepared_date', 'prepared_by', 'source_material', 'quantity_text', 'start_date', 'test_condition'];

function readMat(b) {
  const x = {
    code: h.str(b.code, 60), name: h.str(b.name, 200), kind: h.oneOf(b.kind, Object.keys(MAT_KINDS), 'solution'),
    unit: h.str(b.unit, 30), lot_no: h.str(b.lot_no, 80), certificate_no: h.str(b.certificate_no, 120),
    expiry_date: h.dateOrNull(b.expiry_date), active: b.active === 'on' || b.active === '1' || b.active === true, notes: h.str(b.notes, 2000), raw: {},
    prepared_date: h.dateOrNull(b.prepared_date), prepared_by: h.str(b.prepared_by, 120), source_material: h.str(b.source_material, 200),
    quantity_text: h.str(b.quantity_text, 80), start_date: h.dateOrNull(b.start_date), test_condition: h.str(b.test_condition, 200),
  };
  for (const f of MAT_NUM) { x.raw[f] = h.str(b[f], 40) || ''; x[f] = strictNum(b[f]); }
  if (x.unit) x.unit = CE.normUnit(x.unit) || x.unit;
  return x;
}
async function validateMat(x, id = 0) {
  const e = {};
  if (!x.code) e.code = 'Nhập mã.';
  if (!x.name) e.name = 'Nhập tên.';
  for (const f of MAT_NUM) if (Number.isNaN(x[f])) e[f] = 'Phải là số.';
  // D7.1: lô dùng X-chart không cần Lmin–Lmax; máy còn dùng cách cũ (P0/PRI) thì vẫn nhập.
  if ((x.qc_min === null) !== (x.qc_max === null) && !e.qc_min && !e.qc_max) e.qc_min = 'Nhập cả Lmin và Lmax (hoặc để trống cả hai).';
  if (x.qc_min !== null && x.qc_max !== null && x.qc_min > x.qc_max) e.qc_max = 'Lmax phải ≥ Lmin.';
  if (x.code && !e.code) {
    const dup = await db.one('SELECT id FROM reference_materials WHERE lower(code) = lower($1) AND id <> $2', [x.code, id]);
    if (dup) e.code = 'Mã đã tồn tại.';
  }
  return e;
}
const matText = (x) => [x.code, x.name, MAT_KINDS[x.kind], x.lot_no ? `lô ${x.lot_no}` : '', x.expiry_date ? `HSD ${h.fmtDate(x.expiry_date)}` : '',
  x.assigned_value !== null && x.assigned_value !== undefined ? `giá trị ${h.fmtNum(x.assigned_value)} ± ${h.fmtNum(x.uncertainty)}` : '',
  x.qc_min !== null && x.qc_min !== undefined ? `Lmin–Lmax ${h.fmtNum(x.qc_min)}–${h.fmtNum(x.qc_max)}` : ''].filter(Boolean).join(' · ');

router.get('/reference-materials', async (req, res) => {
  const rows = await db.many(
    `SELECT m.*, (SELECT COUNT(*)::int FROM equipment_check_items i WHERE i.reference_material_id = m.id) AS n_items
     FROM reference_materials m ORDER BY m.active DESC, m.code`);
  res.render('checks/materials', { title: 'Chất chuẩn / mẫu kiểm soát', rows, MAT_KINDS, today: h.todayVN() });
});

async function renderMat(res, status, x, errors) {
  const files = x.id ? await db.many('SELECT id, filename FROM attachments WHERE reference_material_id = $1 ORDER BY id', [x.id]) : [];
  res.status(status).render('checks/material-form', { title: x.id ? 'Sửa chất chuẩn' : 'Thêm chất chuẩn', x, errors, MAT_KINDS, files, lotMonths: (await getSetting('qc_rules')).lot_months });
}
router.get('/reference-materials/new', requirePerm('catalog.manage'), (req, res) => renderMat(res, 200, readMat({ active: 'on', kind: req.query.kind }), {}));
router.post('/reference-materials', requirePerm('catalog.manage'), async (req, res) => {
  const x = readMat(req.body);
  // D7.1 mục 1: hạn dùng mặc định của lô QC = ngày chuẩn bị + 3 tháng (cấu hình được).
  if (x.kind === 'qc_lot' && x.prepared_date && !x.expiry_date) x.expiry_date = h.addMonths(x.prepared_date, (await getSetting('qc_rules')).lot_months);
  const errors = await validateMat(x);
  if (Object.keys(errors).length) return renderMat(res, 400, x, errors);
  const r = await db.one(
    `INSERT INTO reference_materials (${MAT_FIELDS.join(', ')}) VALUES (${MAT_FIELDS.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`,
    MAT_FIELDS.map((c) => x[c]));
  await audit(req, 'create', 'reference_material', r.id, matText(x));
  flash(req, 'success', `Đã thêm ${x.code}.`);
  res.redirect('/reference-materials');
});
async function loadMat(id) { return /^\d+$/.test(String(id)) ? db.one('SELECT * FROM reference_materials WHERE id = $1', [id]) : null; }
const matForm = (row) => { const x = { ...row, raw: {} }; for (const f of MAT_NUM) { x[f] = row[f] === null ? null : Number(row[f]); x.raw[f] = x[f] === null ? '' : h.fmtNum(x[f]); } for (const c of ['expiry_date', 'prepared_date', 'start_date']) x[c] = row[c] ? String(row[c]).slice(0, 10) : null; return x; };

router.get('/reference-materials/:id/edit', requirePerm('catalog.manage'), async (req, res, next) => {
  const m = await loadMat(req.params.id);
  if (!m) return next();
  renderMat(res, 200, matForm(m), {});
});
router.post('/reference-materials/:id', requirePerm('catalog.manage'), async (req, res, next) => {
  const m = await loadMat(req.params.id);
  if (!m) return next();
  const x = readMat(req.body);
  x.id = m.id;
  const errors = await validateMat(x, m.id);
  if (Object.keys(errors).length) return renderMat(res, 400, x, errors);
  const before = matForm(m);
  const changes = MAT_FIELDS.filter((c) => String(before[c] ?? '') !== String(x[c] ?? '')).map((c) => `${c}: ${before[c] ?? '—'} → ${x[c] ?? '—'}`);
  await db.query(`UPDATE reference_materials SET ${MAT_FIELDS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [m.id, ...MAT_FIELDS.map((c) => x[c])]);
  await audit(req, 'update', 'reference_material', m.id, `${x.code}${changes.length ? ': ' + changes.join('; ') : ' (không đổi)'}`.slice(0, 2000));
  flash(req, 'success', `Đã lưu ${x.code}.`);
  res.redirect('/reference-materials');
});
// GCN của mẫu chuẩn (PDF / ảnh).
router.post('/reference-materials/:id/files', requirePerm('catalog.manage'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const m = await loadMat(req.params.id);
  if (!m) return next();
  const files = (req.files || []).filter((f) => f && f.size);
  if (files.length) {
    await saveFiles(files, { materialId: m.id, userId: req.user.id, docType: 'certificate' });
    await audit(req, 'upload', 'reference_material', m.id, `${m.code}: ${files.length} tệp giấy chứng nhận`);
    flash(req, 'success', `Đã lưu ${files.length} tệp.`);
  } else flash(req, 'error', 'Chọn tệp cần tải lên.');
  res.redirect(`/reference-materials/${m.id}/edit`);
});
router.post('/reference-materials/:id/delete', requirePerm('catalog.manage'), async (req, res, next) => {
  const m = await loadMat(req.params.id);
  if (!m) return next();
  const used = await db.one(
    `SELECT (SELECT COUNT(*) FROM equipment_check_items WHERE reference_material_id = $1)::int
          + (SELECT COUNT(*) FROM qc_limits WHERE lot_id = $1)::int + (SELECT COUNT(*) FROM checks WHERE qc_lot_id = $1)::int
          + (SELECT COUNT(*) FROM check_values WHERE (params -> 'meta' -> 'material' ->> 'id')::int = $1)::int AS n`, [m.id]);
  if (used.n) {
    await db.query('UPDATE reference_materials SET active = FALSE, updated_at = now() WHERE id = $1', [m.id]);
    await audit(req, 'update', 'reference_material', m.id, `${m.code} – ngừng dùng (đang được tham chiếu nên không xoá)`);
    flash(req, 'info', `${m.code} đang được chỉ tiêu / kết quả kiểm tra tham chiếu nên được chuyển sang "ngừng dùng".`);
  } else {
    await db.query('DELETE FROM reference_materials WHERE id = $1', [m.id]);
    await audit(req, 'delete', 'reference_material', m.id, matText(matForm(m)));
    flash(req, 'success', `Đã xoá ${m.code}.`);
  }
  res.redirect('/reference-materials');
});

module.exports = router;
module.exports.itemLastDone = itemLastDone;
module.exports.MAT_KINDS = MAT_KINDS;
