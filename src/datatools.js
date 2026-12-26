'use strict';
// Đợt 2b – công cụ sửa dữ liệu hàng loạt. Nguyên tắc: CHẠY THỬ (preview) in toàn bộ danh sách thay đổi →
// PTN xác nhận → ÁP DỤNG trong 1 giao dịch, kèm mã kiểm tra (fingerprint) để bảo đảm áp dụng đúng danh sách đã xem.
// Chạy lại an toàn: chỉ xử lý dòng chưa xử lý; mọi thay đổi ghi Nhật ký hệ thống (A8).
const crypto = require('crypto');
const db = require('./db');
const { parseQuantity } = require('./quantity');
const { seedRows, D6_CODES } = require('./d6-seed');
const nf = (v) => String(v).replace('.', ',');

const fingerprint = (obj) => crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 12);

// ---------- 1. Bảng số hiệu chính: chữ → số ----------
function convertPoint(p) {
  const U = parseQuantity(p.uncertainty);
  const point = parseQuantity(p.point);
  const corr = parseQuantity(p.correction, { fallbackUnit: U.ok ? U.unit : '' });
  const acc = parseQuantity(p.required_accuracy);
  const errors = [];
  if (!point.ok) errors.push(`Điểm HC: ${point.reason}`);
  if (!corr.ok) errors.push(`Số hiệu chính: ${corr.reason}`);
  if (!U.ok) errors.push(`Độ KĐBĐ: ${U.reason}`);
  if (corr.ok && U.ok && corr.unit !== U.unit) errors.push(`Đơn vị số hiệu chính (${corr.unit}) khác đơn vị độ KĐBĐ (${U.unit})`);
  const notes = [...(point.notes || []), ...(corr.notes || []), ...(U.notes || []), ...(acc.notes || [])];
  if (acc.ok && !acc.plusMinus) notes.push(`độ chính xác yêu cầu "${acc.original}" không có ± – hiểu là ± ${String(Math.abs(acc.value)).replace('.', ',')}`);
  if (acc.ok && acc.unit && U.ok && acc.unit !== U.unit) notes.push(`đơn vị độ chính xác yêu cầu (${acc.unit}) khác đơn vị độ KĐBĐ (${U.unit})`);
  if (!acc.ok && !acc.empty) notes.push(`không đọc được độ chính xác yêu cầu "${p.required_accuracy}" – để trống`);
  return {
    ok: errors.length === 0, errors, notes,
    values: errors.length ? null : {
      point_value: point.value, point_unit: point.unit || null,
      correction_value: corr.value, correction_unit: corr.unit || null,
      uncertainty_value: U.value, uncertainty_unit: U.unit || null,
      accuracy_value: acc.ok ? Math.abs(acc.value) : null, accuracy_unit: acc.ok ? (acc.unit || U.unit || null) : null,
    },
  };
}

async function previewCalPoints() {
  const rows = await db.many(`
    SELECT p.*, c.performed_date, c.certificate_no, e.code AS equipment_code, e.name AS equipment_name
    FROM calibration_points p JOIN calibrations c ON c.id = p.calibration_id JOIN equipment e ON e.id = c.equipment_id
    ORDER BY e.code, c.performed_date DESC NULLS LAST, p.seq, p.id`);
  const list = rows.map((p) => ({ p, done: !!p.numeric_at, conv: convertPoint(p) }));
  const todo = list.filter((x) => !x.done && x.conv.ok);
  const summary = {
    total: list.length, done: list.filter((x) => x.done).length, todo: todo.length,
    noted: todo.filter((x) => x.conv.notes.length).length, errors: list.filter((x) => !x.done && !x.conv.ok).length,
  };
  return { list, summary, fp: fingerprint(todo.map((x) => [x.p.id, x.conv.values])) };
}

async function applyCalPoints(userId, fp) {
  const pre = await previewCalPoints();
  if (pre.fp !== fp) throw Object.assign(new Error('Dữ liệu đã thay đổi so với lúc chạy thử – hãy xem lại danh sách rồi áp dụng.'), { status: 409 });
  let n = 0;
  await db.tx(async (t) => {
    for (const x of pre.list) {
      if (x.done || !x.conv.ok) continue;
      const v = x.conv.values;
      const r = await t.query(
        `UPDATE calibration_points SET point_value = $2, point_unit = $3, correction_value = $4, correction_unit = $5,
           uncertainty_value = $6, uncertainty_unit = $7, accuracy_value = $8, accuracy_unit = $9, numeric_note = $10, numeric_at = now()
         WHERE id = $1 AND numeric_at IS NULL`,
        [x.p.id, v.point_value, v.point_unit, v.correction_value, v.correction_unit, v.uncertainty_value, v.uncertainty_unit,
          v.accuracy_value, v.accuracy_unit, x.conv.notes.join('; ').slice(0, 300) || null]);
      if (!r.rowCount) continue;
      n += 1;
      await t.query("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, 'update', 'calibration_point', $2, $3)", [
        userId, x.p.id,
        `Chuyển số (C1) – ${x.p.equipment_code}, GCN ${x.p.certificate_no || '—'}: điểm "${x.p.point}" → ${nf(v.point_value)} ${v.point_unit || ''}; `
        + `SHC "${x.p.correction}" → ${nf(v.correction_value)} ${v.correction_unit || ''}; U "${x.p.uncertainty}" → ${nf(v.uncertainty_value)} ${v.uncertainty_unit || ''}`
        + (x.conv.notes.length ? `; ghi chú: ${x.conv.notes.join('; ')}` : ''),
      ]);
    }
    await t.query(`INSERT INTO settings (key, value, updated_at) VALUES ('datatool.cal_points', $1, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), by: userId, rows: n })]);
  });
  return n;
}

// ---------- 2. Cấu hình kiểm tra theo D6.2 + bật/tắt "yêu cầu kiểm tra giữa kỳ" (D6.4) ----------
async function previewD6() {
  const eq = await db.many('SELECT id, code, name, status, requires_intermediate_check FROM equipment ORDER BY code');
  const byCode = new Map(eq.map((e) => [e.code.trim().toLowerCase(), e]));
  const find = (c) => (c ? byCode.get(c.trim().toLowerCase()) || null : null);
  const existing = new Set((await db.many("SELECT DISTINCT equipment_id FROM equipment_check_items WHERE source = 'D6.2'")).map((r) => r.equipment_id));
  const items = seedRows().map((r) => {
    const e = find(r.equipment_code);
    const ref = find(r.ref_code);
    const problems = [];
    if (!e) problems.push(`Không có thiết bị mã ${r.equipment_code}`);
    if (r.ref_code && !ref) problems.push(`Không có thiết bị chuẩn mã ${r.ref_code}`);
    const status = !e ? 'missing' : existing.has(e.id) ? 'exists' : 'new';
    return { ...r, equipment: e, ref, problems, status };
  });
  const d6 = new Set(D6_CODES().map((c) => c.toLowerCase()));
  const flags = [];
  for (const e of eq) {
    const want = d6.has(e.code.trim().toLowerCase());
    if (want !== e.requires_intermediate_check) flags.push({ e, from: e.requires_intermediate_check, to: want });
  }
  const todo = items.filter((x) => x.status === 'new');
  const summary = {
    items: items.length, new: todo.length, exists: items.filter((x) => x.status === 'exists').length,
    missing: items.filter((x) => x.status === 'missing').length, flagsOff: flags.filter((f) => !f.to).length, flagsOn: flags.filter((f) => f.to).length,
  };
  return { items, flags, summary, fp: fingerprint([todo.map((x) => [x.equipment.id, x.name, x.ref && x.ref.id]), flags.map((f) => [f.e.id, f.to])]) };
}

const ITEM_COLS = ['seq', 'group_code', 'name', 'category', 'frequency', 'form_code', 'method', 'decision_rule', 'unit', 'nominal', 'nominal_text',
  'lower_limit', 'upper_limit', 'limit_mode', 'limit_text', 'reference_equipment_id', 'reference_mode', 'resolution', 'ref_resolution', 'plan_months', 'notes'];

async function applyD6(userId, fp) {
  const pre = await previewD6();
  if (pre.fp !== fp) throw Object.assign(new Error('Dữ liệu đã thay đổi so với lúc chạy thử – hãy xem lại danh sách rồi áp dụng.'), { status: 409 });
  let nItems = 0, nFlags = 0;
  await db.tx(async (t) => {
    const seq = new Map();
    for (const x of pre.items) {
      if (x.status !== 'new') continue;
      if (!seq.has(x.equipment.id)) {
        const m = await t.query('SELECT COALESCE(MAX(seq), 0)::int AS m FROM equipment_check_items WHERE equipment_id = $1', [x.equipment.id]);
        seq.set(x.equipment.id, m.rows[0].m);
      }
      const s = seq.get(x.equipment.id) + 1;
      seq.set(x.equipment.id, s);
      const rec = { ...x, seq: s, reference_equipment_id: x.ref ? x.ref.id : null, reference_mode: x.reference_mode || 'interpolate', limit_mode: x.limit_mode || 'relative' };
      const vals = ITEM_COLS.map((c) => (rec[c] === undefined ? null : rec[c]));
      const r = await t.query(
        `INSERT INTO equipment_check_items (equipment_id, source, ${ITEM_COLS.join(', ')})
         VALUES ($1, 'D6.2', ${ITEM_COLS.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`, [x.equipment.id, ...vals]);
      nItems += 1;
      await t.query("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, 'create', 'equipment_check_item', $2, $3)", [
        userId, r.rows[0].id, `Nạp cấu hình D6.2 dòng ${x.group_code} – ${x.equipment.code}: ${x.name}`,
      ]);
    }
    for (const f of pre.flags) {
      await t.query('UPDATE equipment SET requires_intermediate_check = $2, updated_at = now() WHERE id = $1', [f.e.id, f.to]);
      nFlags += 1;
      await t.query("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, 'update', 'equipment', $2, $3)", [
        userId, f.e.id, `D6.4 – ${f.e.code}: ${f.to ? 'BẬT' : 'TẮT'} yêu cầu kiểm tra giữa kỳ (${f.to ? 'có' : 'không có'} trong bảng D6.2 / HD 16-02 lần 03)`,
      ]);
    }
    await t.query(`INSERT INTO settings (key, value, updated_at) VALUES ('datatool.d6', $1, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), by: userId, items: nItems, flags: nFlags })]);
  });
  return { nItems, nFlags };
}

// ---------- 3. D7.9 phần 4a: mẫu QC X-chart + mẫu chuẩn En cho 5 máy Mooney ----------
async function previewD7(q = db) {
  const all = async (sql) => (q === db ? db.many(sql) : (await q.query(sql)).rows);
  const equipment = await all('SELECT id, code, name, status FROM equipment');
  const items = (await all("SELECT * FROM equipment_check_items WHERE active AND group_code IN ('6a', '6b', '6c') ORDER BY id"))
    .map((i) => ({ ...i, resolution: i.resolution === null ? null : Number(i.resolution), u_lab: i.u_lab === null ? null : Number(i.u_lab) }));
  const plan = require('./d7-seed').planD7({ equipment, items, materials: await all('SELECT id, code FROM reference_materials') });
  const count = (s) => plan.rows.filter((r) => r.status === s).length;
  return { ...plan, summary: { mats: plan.materials.filter((m) => m.status === 'new').length, new: count('new'), update: count('update'), exists: count('exists'), missing: count('missing') },
    fp: fingerprint([plan.materials.map((m) => [m.code, m.status]), plan.rows.map((r) => [r.code, r.group, r.status, r.changes])]) };
}

async function applyD7(userId, fp) {
  return db.tx(async (t) => {
    const pre = await previewD7(t);
    if (pre.fp !== fp) throw Object.assign(new Error('Dữ liệu đã thay đổi so với lúc chạy thử – hãy xem lại danh sách rồi áp dụng.'), { status: 409 });
    const log = (action, entity, id, details) => t.query('INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, $2, $3, $4, $5)', [userId, action, entity, id, details]);
    const M = ['code', 'name', 'kind', 'unit', 'assigned_value', 'uncertainty', 'coverage_k', 'lot_no', 'certificate_no', 'expiry_date'];
    let mats = 0, items = 0;
    for (const m of pre.materials) {
      if (m.status !== 'new') continue;
      const r = await t.query(`INSERT INTO reference_materials (${M.join(', ')}) VALUES (${M.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, M.map((c) => m[c]));
      await log('create', 'reference_material', r.rows[0].id, `Nạp D7.9 – ${m.code}: ${nf(m.assigned_value)} ± ${nf(m.uncertainty)} ${m.unit} (k = ${m.coverage_k}), HSD ${m.expiry_date.split('-').reverse().join('/')}`);
      mats += 1;
    }
    const matId = new Map((await t.query('SELECT id, lower(code) AS code FROM reference_materials')).rows.map((m) => [m.code, m.id]));
    for (const r of pre.rows) {
      if (!['new', 'update'].includes(r.status)) continue;
      const { material, ...v } = r.values;
      if (material) v.reference_material_id = matId.get(material.toLowerCase());
      let id;
      if (r.status === 'update') {
        const cols = Object.keys(v);
        await t.query(`UPDATE equipment_check_items SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [r.item.id, ...cols.map((c) => v[c])]);
        id = r.item.id;
      } else {
        v.seq = (await t.query('SELECT COALESCE(MAX(seq), 0)::int + 1 AS s FROM equipment_check_items WHERE equipment_id = $1', [r.equipment.id])).rows[0].s;
        const cols = Object.keys(v);
        id = (await t.query(`INSERT INTO equipment_check_items (equipment_id, source, ${cols.join(', ')}) VALUES ($1, 'D7.9', ${cols.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING id`, [r.equipment.id, ...cols.map((c) => v[c])])).rows[0].id;
      }
      items += 1;
      await log(r.status === 'update' ? 'update' : 'create', 'equipment_check_item', id, `Nạp D7.9 dòng ${r.group} – ${r.code}: ${r.name}; ${r.changes.map((c) => `${c.label}: ${c.from ?? '—'} → ${c.to ?? '—'}`).join('; ')}`.slice(0, 1000));
    }
    await t.query(`INSERT INTO settings (key, value, updated_at) VALUES ('datatool.d7a', $1, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), by: userId, mats, items })]);
    return { mats, items };
  });
}

// ---------- 4. D7.3 (phần 4b): danh sách việc bảo trì của 5 máy Mooney ----------
async function previewTasks(q = db) {
  const all = async (sql) => (q === db ? db.many(sql) : (await q.query(sql)).rows);
  const rows = require('./d7-seed').planTasks({ equipment: await all('SELECT id, code, status FROM equipment'), tasks: await all('SELECT equipment_id, name FROM maintenance_tasks') });
  return { rows, fp: fingerprint(rows.map((r) => [r.code, r.name, r.frequency, r.input_kind, r.unit, r.needs_torque_cal, r.status])) };
}
async function applyTasks(userId, fp, today) {
  return db.tx(async (t) => {
    const pre = await previewTasks(t);
    if (pre.fp !== fp) throw Object.assign(new Error('Dữ liệu đã thay đổi so với lúc chạy thử – hãy xem lại danh sách rồi áp dụng.'), { status: 409 });
    let n = 0;
    for (const r of pre.rows.filter((x) => x.status === 'new')) {
      const x = await t.query('INSERT INTO maintenance_tasks (equipment_id, name, frequency, input_kind, unit, seq, needs_torque_cal, start_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
        [r.equipment.id, r.name, r.frequency, r.input_kind, r.unit, r.seq, r.needs_torque_cal, today, userId]);
      await t.query("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, 'create', 'maintenance_task', $2, $3)", [userId, x.rows[0].id, `Nạp D7.3 – ${r.code}: ${r.name}`]);
      n += 1;
    }
    await t.query(`INSERT INTO settings (key, value, updated_at) VALUES ('datatool.d7b', $1, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), by: userId, tasks: n })]);
    return n;
  });
}

// D7.9 – phần 4c.
async function previewMooney(q = db) {
  const all = async (sql) => (q === db ? db.many(sql) : (await q.query(sql)).rows);
  const p = require('./d7-seed').planMooney({ equipment: await all('SELECT id, code, status FROM equipment'), items: await all('SELECT equipment_id, method FROM equipment_check_items'), kits: await all('SELECT id FROM mooney_kits') });
  return { ...p, fp: fingerprint([[p.kit.status, p.kit.r_mm, p.kit.equipment ? p.kit.equipment.id : null], ...p.rows.map((r) => [r.code, r.status, r.ref ? r.ref.id : null, JSON.stringify(r.values)])]) };
}
async function applyMooney(userId, fp) {
  return db.tx(async (t) => {
    const pre = await previewMooney(t);
    if (pre.fp !== fp) throw Object.assign(new Error('Dữ liệu đã thay đổi so với lúc chạy thử – hãy xem lại danh sách rồi áp dụng.'), { status: 409 });
    const log = (entity, id, text) => t.query("INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, 'create', $2, $3, $4)", [userId, entity, id, text]);
    let items = 0, kits = 0;
    if (pre.kit.status === 'new') {
      const k = pre.kit;
      const x = (await t.query('INSERT INTO mooney_kits (name, weights_equipment_id, m1_name, m1_match, m2_name, m2_match, friction, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id', [k.name, k.equipment.id, k.m1_name, k.m1_match, k.m2_name, k.m2_match, k.friction, userId])).rows[0];
      await t.query('INSERT INTO mooney_kit_radii (kit_id, r_mm, u_mm, measured, note, created_by) VALUES ($1, $2, $3, FALSE, $4, $5)', [x.id, k.r_mm, k.u_mm, k.note, userId]);
      await log('mooney_kit', x.id, `Nạp D7.9 – ${k.name}, r tạm ${String(k.r_mm).replace('.', ',')} mm (chưa đo)`);
      kits = 1;
    }
    for (const r of pre.rows.filter((x) => x.status === 'new')) {
      const v = { ...r.values, equipment_id: r.equipment.id, reference_equipment_id: r.ref ? r.ref.id : null, source: 'D7.9' }, cols = Object.keys(v);
      const seq = (await t.query('SELECT COALESCE(MAX(seq), 0) + 1 AS s FROM equipment_check_items WHERE equipment_id = $1', [r.equipment.id])).rows[0].s;
      const x = await t.query(`INSERT INTO equipment_check_items (seq, ${cols.join(', ')}) VALUES (${Number(seq)}, ${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, cols.map((c) => v[c]));
      await log('equipment_check_item', x.rows[0].id, `Nạp D7.9 – ${r.code}: ${v.name}`);
      items += 1;
    }
    await t.query(`INSERT INTO settings (key, value, updated_at) VALUES ('datatool.d7c', $1, now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify({ at: new Date().toISOString(), by: userId, items, kits })]);
    return { items, kits };
  });
}

module.exports = { previewMooney, applyMooney, previewTasks, applyTasks, previewD7, applyD7, convertPoint, previewCalPoints, applyCalPoints, previewD6, applyD6 };
