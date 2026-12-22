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

module.exports = { convertPoint, previewCalPoints, applyCalPoints, previewD6, applyD6 };
