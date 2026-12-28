// D1–D3: Kiểm tra giữa kỳ / hằng ngày theo mẫu phiếu (HD 16-02, QF 16-05, QF 16-09 → 16-20); quản lý mẫu phiếu.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');
const { attachCheckValues } = require('../services');
const { sendXlsx } = require('../xlsx');
const itemsForm = require('./checks-items');

const { canUse } = require('../scope');

const router = express.Router();

const eqCols = `e.id, e.code, e.name, e.status, e.location, e.intermediate_check_interval, e.intermediate_check_samples, e.intermediate_check_form,
  e.intermediate_check_tolerance, e.next_intermediate_check_date, e.check_template_id, e.requires_intermediate_check, e.next_calibration_date, e.requires_calibration`;

function icLabel(e) {
  if (e.intermediate_check_interval === 'samples' && e.intermediate_check_samples) return `${e.intermediate_check_samples} mẫu/lần`;
  return h.labels.icInterval[e.intermediate_check_interval] || '';
}

// ---------- Danh sách: đến hạn / lịch sử ----------
router.get('/checks', async (req, res) => {
  const today = h.todayVN();
  const view = ['due', 'history'].includes(req.query.view) ? req.query.view : 'due';
  const q = h.str(req.query.q, 100) || '';
  const like = `%${q}%`;
  let due = [];
  let checks = [];
  const f = { from: h.dateOrNull(req.query.from) || '', to: h.dateOrNull(req.query.to) || '', result: h.oneOf(req.query.result, ['pass', 'fail', 'inconclusive'], '') };
  if (view === 'due') {
    due = await db.many(
      `SELECT ${eqCols}, t.form_code AS tpl_code, t.title AS tpl_title,
         (SELECT MAX(k.performed_at) FROM checks k WHERE k.equipment_id = e.id AND k.cancelled_at IS NULL) AS last_at
       FROM equipment e LEFT JOIN check_templates t ON t.id = e.check_template_id
       WHERE e.status <> 'retired' AND e.requires_intermediate_check AND ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2)
       ORDER BY e.next_intermediate_check_date ASC NULLS LAST, ${h.eqOrder('e')}`, [q, like]);
  } else {
    checks = await db.many(
      `SELECT k.*, e.code, e.name, u.full_name AS performed_by_name, t.form_code AS tpl_code, t.title AS tpl_title
       FROM checks k JOIN equipment e ON e.id = k.equipment_id LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN check_templates t ON t.id = k.template_id
       WHERE ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2)
         AND ($3 = '' OR (k.performed_at AT TIME ZONE '${h.TZ}')::date >= $3::date)
         AND ($4 = '' OR (k.performed_at AT TIME ZONE '${h.TZ}')::date <= $4::date)
         AND ($5 = '' OR k.result = $5)
       ORDER BY k.performed_at DESC LIMIT 500`, [q, like, f.from, f.to, f.result]);
    await attachCheckValues(checks);
  }
  res.render('checks/list', { title: 'Kiểm tra thiết bị', view, q, f, due, checks, today, icLabel });
});

// ---------- Ghi kết quả ----------
function evalItem(it) {
  const m = it.measured;
  if (m === null || m === undefined) return null;
  if (it.min_value !== null || it.max_value !== null) {
    return (it.min_value === null || m >= it.min_value) && (it.max_value === null || m <= it.max_value);
  }
  if (it.target !== null && it.tolerance !== null) return Math.abs(m - it.target) <= Math.abs(it.tolerance) + 1e-12;
  return null;
}

// Thiết bị truyền chuẩn để chọn làm "Thiết bị kiểm tra", kèm lần hiệu chuẩn / kiểm định gần nhất (ngày HC, tem HC).
async function referenceStandards(exceptId) {
  return db.many(
    `SELECT e.id, e.code, e.name, e.status, e.next_calibration_date, c.performed_date AS cal_date, c.label_no, c.certificate_no
     FROM equipment e
     LEFT JOIN LATERAL (SELECT performed_date, label_no, certificate_no FROM calibrations
                        WHERE equipment_id = e.id AND type <> 'intermediate_check' ORDER BY performed_date DESC, id DESC LIMIT 1) c ON TRUE
     WHERE e.reference_standard AND e.status <> 'retired' AND e.id <> $1
     ORDER BY ${h.eqOrder('e')}`, [exceptId || 0]);
}

// Dòng ghi vào phiếu: "Tên (mã) – HC dd/mm/yyyy, tem XXX".
function refText(r) {
  const cal = [r.cal_date ? `HC ${h.fmtDate(r.cal_date)}` : 'chưa có HC', r.label_no ? `tem ${r.label_no}` : (r.certificate_no ? `GCN ${r.certificate_no}` : '')].filter(Boolean).join(', ');
  return `${r.name} (${r.code}) – ${cal}`;
}

async function formItems(eqId, templateId) {
  if (!templateId) {
    const last = await db.one('SELECT reference_ids, reference_note FROM checks WHERE equipment_id = $1 AND reference_ids IS NOT NULL ORDER BY performed_at DESC LIMIT 1', [eqId]);
    return { items: [], reference_ids: last ? last.reference_ids : [], reference_note: last ? last.reference_note || '' : '' };
  }
  // Lấy giá trị chuẩn / sai số của lần kiểm tra trước (cùng thiết bị, cùng mẫu phiếu) để nhập nhanh.
  const last = await db.one('SELECT id, reference_equipment, reference_ids, reference_note FROM checks WHERE equipment_id = $1 AND template_id = $2 ORDER BY performed_at DESC LIMIT 1', [eqId, templateId]);
  // Phiếu cũ (trước khi có danh sách chọn) chỉ có chữ → đưa vào ô "Khác".
  const ref = last ? { reference_ids: last.reference_ids || [], reference_note: last.reference_ids ? (last.reference_note || '') : (last.reference_equipment || '') } : { reference_ids: [], reference_note: '' };
  if (last) {
    const items = await db.many('SELECT name, unit, target, tolerance, min_value, max_value FROM check_values WHERE check_id = $1 ORDER BY seq, id', [last.id]);
    if (items.length) return { items, ...ref };
  }
  const items = await db.many('SELECT name, unit, target, tolerance, min_value, max_value FROM check_template_items WHERE template_id = $1 ORDER BY seq, id', [templateId]);
  return { items, ...ref };
}

async function renderNew(req, res, status, k, errors) {
  const [equipment, templates] = await Promise.all([
    db.many(`SELECT ${eqCols} FROM equipment e WHERE e.status <> 'retired' ORDER BY ${h.eqOrder('e')}`),
    db.many('SELECT id, form_code, title, description FROM check_templates WHERE active ORDER BY form_code, title'),
  ]);
  const eq = equipment.find((x) => x.id === k.equipment_id) || null;
  const mine = equipment.filter((x) => canUse(req.user, x.id));
  const refs = eq ? await referenceStandards(eq.id) : [];
  res.status(status).render('checks/form', { title: 'Ghi kết quả kiểm tra', k, errors, equipment: mine, templates, eq, icLabel, refs, today: h.todayVN() });
}

router.get('/checks/new', requirePerm('check.create'), async (req, res) => {
  const equipmentId = h.intOrNull(req.query.equipment_id);
  const eq = equipmentId ? await db.one('SELECT id, check_template_id FROM equipment WHERE id = $1', [equipmentId]) : null;
  // Đợt 2c: thiết bị đã có cấu hình chỉ tiêu (D6.2) → phiếu tự tính theo D4 (giữ phiếu cũ khi chọn legacy=1).
  if (eq && req.query.legacy !== '1' && await itemsForm.hasItems(eq.id)) {
    return itemsForm.newForm(req, res, await db.one(`SELECT ${eqCols} FROM equipment e WHERE e.id = $1`, [eq.id]));
  }
  const templateId = h.intOrNull(req.query.template_id) || (eq && eq.check_template_id) || null;
  const f = eq ? await formItems(eq.id, templateId) : { items: [], reference_ids: [], reference_note: '' };
  const k = { equipment_id: eq ? eq.id : null, template_id: templateId, performed_local: h.nowLocalInput(), reference_ids: f.reference_ids, reference_note: f.reference_note, items: f.items, result: '' };
  await renderNew(req, res, 200, k, {});
});

function readItems(body) {
  const cols = {};
  for (const c of ['name', 'unit', 'target', 'tolerance', 'min', 'max', 'measured']) cols[c] = h.arr(body[`it_${c}`]);
  const out = [];
  for (let i = 0; i < cols.name.length && out.length < 50; i += 1) {
    const it = {
      name: h.str(cols.name[i], 160),
      unit: h.str(cols.unit[i], 30),
      target: h.num(cols.target[i]),
      tolerance: h.num(cols.tolerance[i]),
      min_value: h.num(cols.min[i]),
      max_value: h.num(cols.max[i]),
      measured: h.num(cols.measured[i]),
      raw: h.str(cols.measured[i], 40),
    };
    if (!it.name) continue;
    it.ok = evalItem(it);
    out.push(it);
  }
  return out;
}

router.post('/checks', requirePerm('check.create'), async (req, res) => {
  if (req.body.mode === 'items') return itemsForm.save(req, res);
  const k = {
    equipment_id: h.intOrNull(req.body.equipment_id),
    template_id: h.intOrNull(req.body.template_id),
    performed_local: h.str(req.body.performed_local, 20),
    reference_ids: [...new Set(h.arr(req.body.reference_ids).map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 10),
    reference_note: h.str(req.body.reference_note, 200),
    result: h.oneOf(req.body.result, ['pass', 'fail'], ''),
    notes: h.str(req.body.notes, 3000),
    items: readItems(req.body),
  };
  const eq = k.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [k.equipment_id]) : null;
  const tpl = k.template_id ? await db.one('SELECT id, form_code FROM check_templates WHERE id = $1', [k.template_id]) : null;
  const errors = {};
  if (!eq) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  const ts = h.localInputToTs(k.performed_local);
  if (!ts) errors.performed_local = 'Thời gian không hợp lệ.';
  if (k.items.some((it) => it.raw && it.measured === null)) errors.items = 'Giá trị đo phải là số (dùng dấu phẩy hoặc chấm thập phân).';
  if (!k.items.some((it) => it.measured !== null) && !k.result) errors.result = 'Nhập ít nhất một giá trị đo hoặc chọn kết quả.';
  if (Object.keys(errors).length) return renderNew(req, res, 400, k, errors);

  // Ngày HC / tem HC lấy từ dữ liệu hiệu chuẩn tại thời điểm lưu (không đánh máy) → ghi lại thành chữ trên phiếu.
  const refRows = k.reference_ids.length ? (await referenceStandards(eq.id)).filter((r) => k.reference_ids.includes(r.id)) : [];
  k.reference_ids = refRows.map((r) => r.id);
  const refLine = [...refRows.map(refText), k.reference_note].filter(Boolean).join('; ') || null;
  const checkDate = ts ? k.performed_local.slice(0, 10) : null;
  const expired = refRows.filter((r) => r.next_calibration_date && checkDate && String(r.next_calibration_date).slice(0, 10) < checkDate);

  const auto = k.items.some((it) => it.ok === false) ? 'fail' : 'pass';
  const result = k.result || auto;
  const date = k.performed_local.slice(0, 10);
  const id = await db.tx(async (t) => {
    const r = await t.query(
      `INSERT INTO checks (equipment_id, template_id, form_code, performed_at, performed_by, reference_equipment, reference_ids, reference_note, result, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [eq.id, tpl ? tpl.id : null, tpl ? tpl.form_code : eq.intermediate_check_form, ts, req.user.id, refLine, k.reference_ids, k.reference_note, result, k.notes],
    );
    let seq = 0;
    for (const it of k.items) {
      seq += 1;
      await t.query(
        `INSERT INTO check_values (check_id, seq, name, unit, target, tolerance, min_value, max_value, measured, ok)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [r.rows[0].id, seq, it.name, it.unit, it.target, it.tolerance, it.min_value, it.max_value, it.measured, it.ok],
      );
    }
    // D3: cập nhật hạn kiểm tra kế tiếp khi kết quả Đạt.
    const next = result === 'pass' ? h.nextByInterval(date, eq.intermediate_check_interval) : null;
    if (next && (!eq.next_intermediate_check_date || next > eq.next_intermediate_check_date)) {
      await t.query('UPDATE equipment SET next_intermediate_check_date = $2, updated_at = now() WHERE id = $1', [eq.id, next]);
    }
    return r.rows[0].id;
  });
  const summary = k.items.filter((it) => it.measured !== null).map((it) => `${it.name}=${h.fmtNum(it.measured)}`).join('; ');
  await audit(req, 'create', 'check', id, `${eq.code}: ${tpl ? tpl.form_code + ' ' : ''}${h.labels.checkResult[result]}${summary ? ' – ' + summary : ''}`.slice(0, 1000));
  const refWarn = expired.length ? ` Lưu ý: thiết bị chuẩn ${expired.map((r) => r.code).join(', ')} đã quá hạn hiệu chuẩn tại ngày kiểm tra.` : '';
  if (result === 'fail') {
    require('../notify').checkFail(req, id);
    flash(req, 'error', `${eq.code}: kết quả kiểm tra KHÔNG ĐẠT. Ngừng sử dụng thiết bị và lập phiếu báo hư.${refWarn}`);
    const bad = k.items.filter((it) => it.ok === false).map((it) => it.name).join(', ');
    return res.redirect(`/maintenance/new?equipment_id=${eq.id}&kind=incident&from_check=${id}${bad ? '&hint=' + encodeURIComponent(bad) : ''}`);
  }
  flash(req, refWarn ? 'warning' : 'success', `Đã ghi kết quả kiểm tra ${eq.code}: Đạt.${refWarn}`);
  res.redirect(req.body.back === 'checks' ? '/checks' : `/equipment/${eq.id}?tab=checks`);
});

router.post('/checks/:id/delete', requirePerm('check.manage'), async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const k = await db.one('SELECT k.*, e.code FROM checks k JOIN equipment e ON e.id = k.equipment_id WHERE k.id = $1', [req.params.id]);
  if (!k) return next();
  if (k.qc_grade) { flash(req, 'error', 'Kết quả mẫu QC không xoá được. Nhập nhầm thì Trưởng phòng huỷ kết quả, có ghi lý do.'); return res.redirect(`/qc/results/${k.id}`); }
  if (await db.one('SELECT 1 AS x FROM mooney_records WHERE check_id = $1', [k.id])) { flash(req, 'error', 'Biên bản QF 16-22, QF 16-23 không xoá được. Nhập nhầm thì Trưởng phòng huỷ, có ghi lý do.'); return res.redirect(`/mooney/records/${k.id}`); }
  await db.query('DELETE FROM checks WHERE id = $1', [k.id]);
  await require('../care').withdrawTorque(req, 'en', k.id, 'Phiếu kiểm tra bị xoá');
  await audit(req, 'delete', 'check', k.id, `${k.code}: ${h.fmtDateTime(k.performed_at)} – ${h.labels.checkResult[k.result]}`);
  flash(req, 'success', 'Đã xoá kết quả kiểm tra.');
  res.redirect(`/equipment/${k.equipment_id}?tab=checks`);
});

// ---------- D3: bảng tháng theo bố cục biểu mẫu giấy ----------
// Kỳ in sổ theo dõi: tháng (kiểm tra hằng ngày / tuần) hoặc cả năm (kiểm tra 1–12 tháng/lần).
const DAILY = ['daily', 'weekly', '2w'];
function readPeriod(q, eq) {
  const today = h.todayVN();
  let period = ['month', 'year'].includes(q.period) ? q.period : null;
  if (!period) period = /^\d{4}-\d{2}$/.test(q.month || '') || DAILY.includes(eq.intermediate_check_interval) ? 'month' : 'year';
  if (period === 'month') {
    const month = /^\d{4}-\d{2}$/.test(q.month || '') ? q.month : today.slice(0, 7);
    const [y, m] = month.split('-').map(Number);
    const prev = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
    const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    return { period, key: month, fmt: 'YYYY-MM', label: `Tháng ${String(m).padStart(2, '0')}/${y}`, prev: `month=${prev}`, next: `month=${next}`, other: `period=year&year=${y}`, otherLabel: `Cả năm ${y}` };
  }
  const y = /^\d{4}$/.test(q.year || '') ? Number(q.year) : Number((q.month || today).slice(0, 4));
  return { period, key: String(y), fmt: 'YYYY', label: `Năm ${y}`, prev: `period=year&year=${y - 1}`, next: `period=year&year=${y + 1}`, other: `period=month&month=${y === Number(today.slice(0, 4)) ? today.slice(0, 7) : y + '-01'}`, otherLabel: 'Theo tháng' };
}

async function columnsFor(rows, tpl) {
  // Cột = các chỉ tiêu (theo thứ tự xuất hiện), mỗi chỉ tiêu: giá trị cài đặt/chuẩn + giá trị đo được.
  const items = [];
  rows.forEach((k) => k.values.forEach((v) => { if (!items.find((x) => x.name === v.name)) items.push(v); }));
  if (!items.length && tpl) items.push(...await db.many('SELECT * FROM check_template_items WHERE template_id = $1 ORDER BY seq', [tpl.id]));
  return items;
}

async function printData(req) {
  const eqId = h.intOrNull(req.query.equipment_id);
  const eq = eqId ? await db.one('SELECT * FROM equipment WHERE id = $1', [eqId]) : null;
  if (!eq) return null;
  const per = readPeriod(req.query, eq);
  const checks = await db.many(
    `SELECT k.*, u.full_name AS performed_by_name, t.title AS tpl_title FROM checks k
     LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN check_templates t ON t.id = k.template_id
     WHERE k.equipment_id = $1 AND k.cancelled_at IS NULL AND to_char(k.performed_at AT TIME ZONE '${h.TZ}', '${per.fmt}') = $2
     ORDER BY k.performed_at, k.id`, [eq.id, per.key]);
  await attachCheckValues(checks);
  const tplId = h.intOrNull(req.query.template_id) || eq.check_template_id || (checks[0] && checks[0].template_id);
  const tpl = tplId ? await db.one('SELECT * FROM check_templates WHERE id = $1', [tplId]) : null;
  const rows = tpl ? checks.filter((k) => !k.template_id || k.template_id === tpl.id) : checks;
  return { eq, per, tpl, rows, items: await columnsFor(rows, tpl), single: false };
}

router.get('/checks/print', async (req, res, next) => {
  const d = await printData(req);
  if (!d) return next();
  res.render('checks/print', d);
});

// In phiếu cho một lần kiểm tra.
router.get('/checks/:id/print', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const k = await db.one(
    `SELECT k.*, u.full_name AS performed_by_name, t.title AS tpl_title FROM checks k
     LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN check_templates t ON t.id = k.template_id WHERE k.id = $1`, [req.params.id]);
  if (!k) return next();
  if (k.qc_grade) {
    const v = await db.one('SELECT check_item_id FROM check_values WHERE check_id = $1 LIMIT 1', [k.id]);
    return res.redirect(`/qc/${v.check_item_id}/print?month=${h.tsToLocalInput(k.performed_at).slice(0, 7)}`);
  }
  if (await db.one('SELECT 1 AS x FROM mooney_records WHERE check_id = $1', [k.id])) return res.redirect(`/mooney/records/${k.id}/print`);
  const byItems = await db.one('SELECT 1 AS x FROM check_values WHERE check_id = $1 AND check_item_id IS NOT NULL LIMIT 1', [k.id]);
  if (byItems) {
    const full = await itemsForm.loadCheck(k.id);
    return res.render('checks/print-items', { k: full, eq: await db.one('SELECT * FROM equipment WHERE id = $1', [k.equipment_id]), CE: require('../check-eval'), FOLLOWUP: itemsForm.FOLLOWUP, DECISION: itemsForm.DECISION });
  }
  await attachCheckValues([k]);
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [k.equipment_id]);
  const tpl = k.template_id ? await db.one('SELECT * FROM check_templates WHERE id = $1', [k.template_id]) : null;
  const per = { label: h.fmtDateTime(k.performed_at) };
  res.render('checks/print', { eq, per, tpl, rows: [k], items: await columnsFor([k], tpl), single: true });
});

router.get('/checks/export.xlsx', async (req, res, next) => {
  const d = await printData(req);
  if (!d) return next();
  d.names = d.items.map((x) => x.name);
  const columns = [{ header: 'Ngày', width: 16 }];
  d.names.forEach((n) => { columns.push({ header: `${n} – chuẩn/cài đặt`, width: 14 }, { header: `${n} – đo được`, width: 14 }, { header: `${n} – sai số`, width: 12 }); });
  columns.push({ header: 'Sai số / giới hạn cho phép', width: 22 }, { header: 'Đánh giá', width: 12 }, { header: 'Người kiểm tra', width: 22 }, { header: 'Ghi chú', width: 30 });
  const rows = d.rows.map((k) => {
    const r = [h.fmtDateTime(k.performed_at)];
    const lim = [];
    d.names.forEach((n) => {
      const v = k.values.find((x) => x.name === n) || {};
      const err = v.measured !== undefined && v.measured !== null && v.target !== null && v.target !== undefined ? v.measured - v.target : null;
      r.push(h.fmtNum(v.target), h.fmtNum(v.measured), err === null ? '' : h.fmtNum(err));
      if (v.min_value !== null && v.min_value !== undefined || v.max_value !== null && v.max_value !== undefined) lim.push(`${n}: ${h.fmtNum(v.min_value)}–${h.fmtNum(v.max_value)}`);
      else if (v.tolerance !== null && v.tolerance !== undefined) lim.push(`${n}: ±${h.fmtNum(v.tolerance)}`);
    });
    r.push(lim.join('; '), h.labels.checkResult[k.result], k.performed_by_name || '', k.notes || '');
    return r;
  });
  sendXlsx(res, `kiem-tra-${d.eq.code.replace(/[^\p{L}\p{N}-]+/gu, '_')}-${d.per.key}.xlsx`, [{ name: d.per.key, columns, rows }]);
});

// ---------- D2: quản lý mẫu phiếu ----------
const tplManage = requirePerm('template.manage');

router.get('/check-templates', tplManage, async (req, res) => {
  const templates = await db.many(
    `SELECT t.*, (SELECT COUNT(*) FROM check_template_items i WHERE i.template_id = t.id) AS item_count,
       (SELECT COUNT(*) FROM equipment e WHERE e.check_template_id = t.id) AS eq_count,
       (SELECT string_agg(e.code, ', ' ORDER BY e.code) FROM equipment e WHERE e.check_template_id = t.id) AS eq_codes
     FROM check_templates t ORDER BY t.active DESC, t.form_code, t.title`);
  res.render('templates/list', { title: 'Mẫu phiếu kiểm tra', templates });
});

function readTemplate(body) {
  const t = { form_code: h.str(body.form_code, 40), title: h.str(body.title, 200), description: h.str(body.description, 2000), active: body.active === '1' };
  const cols = {};
  for (const c of ['name', 'unit', 'target', 'tolerance', 'min', 'max']) cols[c] = h.arr(body[`ti_${c}`]);
  t.items = [];
  for (let i = 0; i < cols.name.length && t.items.length < 50; i += 1) {
    const name = h.str(cols.name[i], 160);
    if (!name) continue;
    t.items.push({ name, unit: h.str(cols.unit[i], 30), target: h.num(cols.target[i]), tolerance: h.num(cols.tolerance[i]), min_value: h.num(cols.min[i]), max_value: h.num(cols.max[i]) });
  }
  return t;
}

async function saveTemplate(id, t) {
  return db.tx(async (q) => {
    let tid = id;
    if (tid) await q.query('UPDATE check_templates SET form_code = $2, title = $3, description = $4, active = $5 WHERE id = $1', [tid, t.form_code, t.title, t.description, t.active]);
    else tid = (await q.query('INSERT INTO check_templates (form_code, title, description, active) VALUES ($1, $2, $3, $4) RETURNING id', [t.form_code, t.title, t.description, t.active])).rows[0].id;
    await q.query('DELETE FROM check_template_items WHERE template_id = $1', [tid]);
    let seq = 0;
    for (const it of t.items) {
      seq += 1;
      await q.query('INSERT INTO check_template_items (template_id, seq, name, unit, target, tolerance, min_value, max_value) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [tid, seq, it.name, it.unit, it.target, it.tolerance, it.min_value, it.max_value]);
    }
    return tid;
  });
}

function validateTemplate(t) {
  const errors = {};
  if (!t.form_code) errors.form_code = 'Nhập mã biểu mẫu, VD: QF 16-09.';
  if (!t.title) errors.title = 'Nhập tên mẫu phiếu.';
  if (!t.items.length) errors.items = 'Cần ít nhất một chỉ tiêu kiểm tra.';
  return errors;
}

router.get('/check-templates/new', tplManage, (req, res) => {
  res.render('templates/form', { title: 'Thêm mẫu phiếu', t: { active: true, items: [] }, errors: {} });
});

router.post('/check-templates', tplManage, async (req, res) => {
  const t = readTemplate(req.body);
  const errors = validateTemplate(t);
  if (Object.keys(errors).length) return res.status(400).render('templates/form', { title: 'Thêm mẫu phiếu', t, errors });
  const id = await saveTemplate(null, t);
  await audit(req, 'create', 'check_template', id, `${t.form_code} – ${t.title} (${t.items.length} chỉ tiêu)`);
  flash(req, 'success', `Đã thêm mẫu phiếu ${t.form_code}.`);
  res.redirect('/check-templates');
});

router.get('/check-templates/:id/edit', tplManage, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const t = await db.one('SELECT * FROM check_templates WHERE id = $1', [req.params.id]);
  if (!t) return next();
  t.items = await db.many('SELECT * FROM check_template_items WHERE template_id = $1 ORDER BY seq, id', [t.id]);
  res.render('templates/form', { title: `Sửa mẫu phiếu ${t.form_code}`, t, errors: {} });
});

router.post('/check-templates/:id', tplManage, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const cur = await db.one('SELECT id FROM check_templates WHERE id = $1', [req.params.id]);
  if (!cur) return next();
  const t = readTemplate(req.body);
  const errors = validateTemplate(t);
  if (Object.keys(errors).length) { t.id = cur.id; return res.status(400).render('templates/form', { title: 'Sửa mẫu phiếu', t, errors }); }
  await saveTemplate(cur.id, t);
  await audit(req, 'update', 'check_template', cur.id, `${t.form_code} – ${t.title} (${t.items.length} chỉ tiêu${t.active ? '' : ', ngưng dùng'})`);
  flash(req, 'success', 'Đã lưu mẫu phiếu.');
  res.redirect('/check-templates');
});

router.post('/check-templates/:id/delete', tplManage, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const t = await db.one('SELECT * FROM check_templates WHERE id = $1', [req.params.id]);
  if (!t) return next();
  const used = await db.one('SELECT (SELECT COUNT(*) FROM checks WHERE template_id = $1) + (SELECT COUNT(*) FROM equipment WHERE check_template_id = $1) AS n', [t.id]);
  if (used.n > 0) {
    await db.query('UPDATE check_templates SET active = FALSE WHERE id = $1', [t.id]);
    await audit(req, 'update', 'check_template', t.id, `${t.form_code}: ngưng dùng (đã có dữ liệu)`);
    flash(req, 'info', `Mẫu ${t.form_code} đã có kết quả kiểm tra hoặc đang gắn với thiết bị → chuyển sang “Ngưng dùng” thay vì xoá.`);
  } else {
    await db.query('DELETE FROM check_templates WHERE id = $1', [t.id]);
    await audit(req, 'delete', 'check_template', t.id, `${t.form_code} – ${t.title}`);
    flash(req, 'success', `Đã xoá mẫu phiếu ${t.form_code}.`);
  }
  res.redirect('/check-templates');
});

module.exports = router;
