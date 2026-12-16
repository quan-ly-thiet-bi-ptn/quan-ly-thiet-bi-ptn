const express = require('express');
const QRCode = require('qrcode');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles } = require('../services');
const { sendCsv, sendXlsx } = require('../xlsx');

const router = express.Router();
const STATUSES = Object.keys(h.labels.status);

function baseUrl(req) {
  return (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

function readEquipment(body) {
  return {
    code: (h.str(body.code, 60) || '').replace(/\s+/g, ' ').trim() || null,
    name: h.str(body.name, 200),
    category: h.str(body.category, 100),
    model: h.str(body.model, 120),
    serial_no: h.str(body.serial_no, 120),
    manufacturer: h.str(body.manufacturer, 120),
    supplier: h.str(body.supplier, 160),
    location: h.str(body.location, 160),
    department: h.str(body.department, 120),
    purchase_date: h.flexDateOrNull(body.purchase_date),
    in_service_date: h.flexDateOrNull(body.in_service_date),
    status: h.oneOf(body.status, STATUSES, 'in_use'),
    responsible_user_id: h.intOrNull(body.responsible_user_id),
    calibration_interval_months: h.intOrNull(body.calibration_interval_months),
    maintenance_interval_months: h.intOrNull(body.maintenance_interval_months),
    next_calibration_date: h.dateOrNull(body.next_calibration_date),
    next_maintenance_date: h.dateOrNull(body.next_maintenance_date),
    requires_calibration: body.requires_calibration === '1',
    requires_maintenance: body.requires_maintenance === '1',
    requires_intermediate_check: body.requires_intermediate_check === '1',
    next_intermediate_check_date: h.dateOrNull(body.next_intermediate_check_date),
    measuring_range: h.str(body.measuring_range, 200),
    accuracy: h.str(body.accuracy, 200),
    specs: h.str(body.specs, 5000),
    notes: h.str(body.notes, 5000),
  };
}

const FLEX_DATE_COLS = ['purchase_date', 'in_service_date'];

function validate(e, body = {}) {
  const errors = {};
  for (const k of FLEX_DATE_COLS) {
    if (e[k] === null && h.str(body[k])) {
      errors[k] = 'Nhập năm (2019), tháng/năm (03/2019) hoặc ngày/tháng/năm (15/03/2019).';
      e[k] = h.str(body[k], 20); // giữ lại giá trị đã nhập để người dùng sửa
    }
  }
  if (!e.code) errors.code = 'Vui lòng nhập mã thiết bị.';
  else if (e.code.length > 40) errors.code = 'Mã thiết bị tối đa 40 ký tự.';
  else if (!/^[\p{L}\p{N}._\-/ ,()]+$/u.test(e.code)) errors.code = 'Mã chỉ gồm chữ, số, khoảng trắng và các ký tự . _ - / , ( )';
  if (!e.name) errors.name = 'Vui lòng nhập tên thiết bị.';
  for (const k of ['calibration_interval_months', 'maintenance_interval_months']) {
    if (e[k] !== null && (e[k] < 1 || e[k] > 120)) errors[k] = 'Chu kỳ từ 1 đến 120 tháng.';
  }
  return errors;
}

async function formOptions() {
  const [users, categories, locations] = await Promise.all([
    db.many("SELECT id, full_name FROM users WHERE active = TRUE ORDER BY full_name"),
    db.many('SELECT DISTINCT category FROM equipment WHERE category IS NOT NULL ORDER BY category'),
    db.many('SELECT DISTINCT location FROM equipment WHERE location IS NOT NULL ORDER BY location'),
  ]);
  return { users, categories: categories.map((r) => r.category), locations: locations.map((r) => r.location) };
}

const COLS = Object.keys(readEquipment({}));

// A3: mã thiết bị duy nhất, không phân biệt hoa thường.
async function codeTaken(code, exceptId = 0) {
  const r = await db.one('SELECT code FROM equipment WHERE lower(code) = lower($1) AND id <> $2', [code, exceptId]);
  return r ? r.code : null;
}

// A2: các cột cho phép sắp xếp trên danh sách.
const SORTS = {
  code: (d) => h.eqOrder('e', d),
  name: (d) => `lower(e.name) ${d}, ${h.eqOrder('e')}`,
  category: (d) => `lower(e.category) ${d} NULLS LAST, ${h.eqOrder('e')}`,
  location: (d) => `lower(e.location) ${d} NULLS LAST, ${h.eqOrder('e')}`,
  status: (d) => `e.status ${d}, ${h.eqOrder('e')}`,
  cal: (d) => `CASE WHEN e.requires_calibration THEN 0 ELSE 1 END, e.next_calibration_date ${d} NULLS LAST, ${h.eqOrder('e')}`,
  maint: (d) => `CASE WHEN e.requires_maintenance THEN 0 ELSE 1 END, e.next_maintenance_date ${d} NULLS LAST, ${h.eqOrder('e')}`,
};
function orderBy(q) {
  const f = SORTS[q.sort] || SORTS.code;
  return f(q.dir === 'desc' ? 'DESC' : 'ASC');
}

function readListQuery(query) {
  return {
    q: h.str(query.q, 100) || '',
    status: query.status === 'all' ? 'all' : (h.str(query.status, 20) || ''),
    category: h.str(query.category, 100) || '',
    location: h.str(query.location, 160) || '',
    due: h.str(query.due, 20) || '',
    sort: SORTS[query.sort] ? query.sort : '',
    dir: query.dir === 'desc' ? 'desc' : '',
  };
}

// ---------- Danh sách ----------
function buildFilter(q) {
  const where = [];
  const params = [];
  const today = h.todayVN();
  const soon = h.addDays(today, h.ALERT_DAYS);
  if (q.q) {
    params.push(`%${q.q}%`);
    where.push(`(e.code ILIKE $${params.length} OR e.name ILIKE $${params.length} OR e.serial_no ILIKE $${params.length} OR e.model ILIKE $${params.length} OR e.manufacturer ILIKE $${params.length})`);
  }
  if (q.status && STATUSES.includes(q.status)) { params.push(q.status); where.push(`e.status = $${params.length}`); }
  else if (!q.status) where.push("e.status <> 'retired'");
  if (q.category) { params.push(q.category); where.push(`e.category = $${params.length}`); }
  if (q.location) { params.push(q.location); where.push(`e.location = $${params.length}`); }
  if (q.due === 'cal_overdue') { params.push(today); where.push(`e.requires_calibration AND e.next_calibration_date < $${params.length}`); }
  if (q.due === 'cal_soon') { params.push(today, soon); where.push(`e.requires_calibration AND e.next_calibration_date BETWEEN $${params.length - 1} AND $${params.length}`); }
  if (q.due === 'maint_due') { params.push(soon); where.push(`e.requires_maintenance AND e.next_maintenance_date <= $${params.length}`); }
  if (q.due === 'ic_due') { params.push(soon); where.push(`e.requires_intermediate_check AND e.next_intermediate_check_date <= $${params.length}`); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

router.get('/equipment', async (req, res) => {
  const q = readListQuery(req.query);
  const f = buildFilter(q);
  const items = await db.many(
    `SELECT e.*, u.full_name AS responsible_name,
       (SELECT COUNT(*) FROM usage_logs ul WHERE ul.equipment_id = e.id AND ul.end_at IS NULL) AS in_use_now
     FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id
     ${f.sql} ORDER BY ${orderBy(q)} LIMIT 2000`,
    f.params,
  );
  const opts = await formOptions();
  res.render('equipment/list', { title: 'Thiết bị', items, q, ...opts });
});

// A7: xuất đầy đủ mọi trường của hồ sơ thiết bị (CSV hoặc Excel).
const yn = (b) => (b ? 'Có' : 'Không');
const EXPORT_FIELDS = [
  ['Mã thiết bị', (e) => e.code, 16],
  ['Tên thiết bị', (e) => e.name, 34],
  ['Nhóm thiết bị', (e) => e.category, 18],
  ['Model', (e) => e.model, 18],
  ['Số serial', (e) => e.serial_no, 16],
  ['Hãng sản xuất / Xuất xứ', (e) => e.manufacturer, 20],
  ['Nhà cung cấp', (e) => e.supplier, 20],
  ['Vị trí', (e) => e.location, 20],
  ['Bộ phận', (e) => e.department, 16],
  ['Người phụ trách', (e) => e.responsible_name, 20],
  ['Ngày trang bị', (e) => h.fmtFlexDate(e.purchase_date), 13],
  ['Ngày đưa vào sử dụng', (e) => h.fmtFlexDate(e.in_service_date), 13],
  ['Trạng thái', (e) => h.labels.status[e.status], 16],
  ['Yêu cầu hiệu chuẩn', (e) => yn(e.requires_calibration), 11],
  ['Chu kỳ HC (tháng)', (e) => e.calibration_interval_months, 10],
  ['Hạn hiệu chuẩn', (e) => h.fmtDate(e.next_calibration_date), 13],
  ['Yêu cầu bảo trì', (e) => yn(e.requires_maintenance), 11],
  ['Chu kỳ BT (tháng)', (e) => e.maintenance_interval_months, 10],
  ['Hạn bảo trì', (e) => h.fmtDate(e.next_maintenance_date), 13],
  ['Yêu cầu kiểm tra giữa kỳ', (e) => yn(e.requires_intermediate_check), 11],
  ['Hạn kiểm tra giữa kỳ', (e) => h.fmtDate(e.next_intermediate_check_date), 13],
  ['Phạm vi đo', (e) => e.measuring_range, 20],
  ['Độ chính xác', (e) => e.accuracy, 16],
  ['Thông số khác', (e) => e.specs, 40],
  ['Ghi chú', (e) => e.notes, 40],
  ['Link tra cứu QR', (e) => e.qr_url, 36],
  ['Ngày tạo hồ sơ', (e) => h.fmtDateTime(e.created_at), 16],
  ['Cập nhật lần cuối', (e) => h.fmtDateTime(e.updated_at), 16],
];

async function exportRows(req) {
  const q = readListQuery(req.query);
  const f = buildFilter(q);
  const rows = await db.many(`SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id ${f.sql} ORDER BY ${orderBy(q)}`, f.params);
  const base = baseUrl(req);
  rows.forEach((e) => { e.qr_url = `${base}/q/${e.public_token}`; });
  return rows;
}
const exportColumns = () => EXPORT_FIELDS.map(([header, , width]) => ({ header, width }));
const exportCells = (rows) => rows.map((e) => EXPORT_FIELDS.map(([, get]) => get(e)));

router.get('/equipment/export.csv', async (req, res) => {
  const rows = await exportRows(req);
  sendCsv(res, `danh-sach-thiet-bi-${h.todayVN()}.csv`, exportColumns(), exportCells(rows));
});

router.get('/equipment/export.xlsx', async (req, res) => {
  const rows = await exportRows(req);
  sendXlsx(res, `danh-sach-thiet-bi-${h.todayVN()}.xlsx`, [{ name: 'Thiết bị', columns: exportColumns(), rows: exportCells(rows) }]);
});

// ---------- Tạo mới ----------
router.get('/equipment/new', requirePerm('equipment.write'), async (req, res) => {
  res.render('equipment/form', { title: 'Thêm thiết bị', e: { status: 'in_use', requires_calibration: true, requires_maintenance: true }, errors: {}, ...(await formOptions()) });
});

router.post('/equipment', requirePerm('equipment.write'), async (req, res) => {
  const e = readEquipment(req.body);
  const errors = validate(e, req.body);
  if (!errors.code) {
    const dup = await codeTaken(e.code);
    if (dup) errors.code = `Mã thiết bị đã tồn tại (${dup}).`;
  }
  if (!Object.keys(errors).length) {
    try {
      const vals = COLS.map((c) => e[c]);
      const r = await db.one(
        `INSERT INTO equipment (${COLS.join(', ')}) VALUES (${COLS.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`,
        vals,
      );
      await audit(req, 'create', 'equipment', r.id, `${e.code} – ${e.name}`);
      flash(req, 'success', `Đã thêm thiết bị ${e.code}.`);
      return res.redirect(`/equipment/${r.id}`);
    } catch (err) {
      if (err.code === '23505') errors.code = 'Mã thiết bị đã tồn tại.';
      else throw err;
    }
  }
  res.status(400).render('equipment/form', { title: 'Thêm thiết bị', e, errors, ...(await formOptions()) });
});

// ---------- Chi tiết ----------
async function loadEquipment(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one(
    `SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id WHERE e.id = $1`,
    [id],
  );
}

router.get('/equipment/:id', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const tab = ['info', 'calibration', 'maintenance', 'usage', 'files'].includes(req.query.tab) ? req.query.tab : 'info';
  const [calibrations, maintenance, usage, files, activeUsage] = await Promise.all([
    db.many(`SELECT c.*, u.full_name AS created_by_name,
               (SELECT COUNT(*) FROM attachments a WHERE a.calibration_id = c.id) AS file_count
             FROM calibrations c LEFT JOIN users u ON u.id = c.created_by
             WHERE c.equipment_id = $1 ORDER BY c.performed_date DESC, c.id DESC`, [e.id]),
    db.many(`SELECT m.*, u.full_name AS created_by_name FROM maintenance m LEFT JOIN users u ON u.id = m.created_by
             WHERE m.equipment_id = $1 ORDER BY m.reported_date DESC, m.id DESC`, [e.id]),
    db.many(`SELECT l.*, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
             WHERE l.equipment_id = $1 ORDER BY l.start_at DESC LIMIT 100`, [e.id]),
    db.many(`SELECT a.id, a.filename, a.mime, a.size, a.created_at, a.calibration_id, a.maintenance_id, u.full_name AS uploaded_by_name
             FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.equipment_id = $1 ORDER BY a.created_at DESC`, [e.id]),
    db.many(`SELECT l.*, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
             WHERE l.equipment_id = $1 AND l.end_at IS NULL ORDER BY l.start_at`, [e.id]),
  ]);
  res.render('equipment/show', { title: `${e.code} – ${e.name}`, e, tab, calibrations, maintenance, usage, files, activeUsage, qrUrl: `${baseUrl(req)}/equipment/${e.id}` });
});

// ---------- Sửa ----------
router.get('/equipment/:id/edit', requirePerm('equipment.write'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  res.render('equipment/form', { title: `Sửa ${e.code}`, e, errors: {}, ...(await formOptions()) });
});

router.post('/equipment/:id', requirePerm('equipment.write'), async (req, res, next) => {
  const current = await loadEquipment(req.params.id);
  if (!current) return next();
  const e = readEquipment(req.body);
  const errors = validate(e, req.body);
  if (!errors.code) {
    const dup = await codeTaken(e.code, current.id);
    if (dup) errors.code = `Mã thiết bị đã tồn tại (${dup}).`;
  }
  if (!Object.keys(errors).length) {
    try {
      const sets = COLS.map((c, i) => `${c} = $${i + 2}`).join(', ');
      await db.query(`UPDATE equipment SET ${sets}, updated_at = now() WHERE id = $1`, [current.id, ...COLS.map((c) => e[c])]);
      const changed = COLS.filter((c) => String(current[c] ?? '') !== String(e[c] ?? '')).join(', ');
      await audit(req, 'update', 'equipment', current.id, `${e.code}${changed ? ': ' + changed : ''}`);
      flash(req, 'success', 'Đã lưu thay đổi.');
      return res.redirect(`/equipment/${current.id}`);
    } catch (err) {
      if (err.code === '23505') errors.code = 'Mã thiết bị đã tồn tại.';
      else throw err;
    }
  }
  e.id = current.id;
  res.status(400).render('equipment/form', { title: `Sửa ${current.code}`, e, errors, ...(await formOptions()) });
});

router.post('/equipment/:id/delete', requirePerm('equipment.delete'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  await db.query('DELETE FROM equipment WHERE id = $1', [e.id]);
  await audit(req, 'delete', 'equipment', e.id, `${e.code} – ${e.name}`);
  flash(req, 'success', `Đã xoá thiết bị ${e.code} và toàn bộ hồ sơ liên quan.`);
  res.redirect('/equipment');
});

// ---------- QR & tem ----------
router.get('/equipment/:id/qr.svg', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  // A4: QR trỏ tới mã định danh cố định (không đổi khi sửa mã thiết bị hoặc tạo lại CSDL).
  const svg = await QRCode.toString(`${baseUrl(req)}/q/${e.public_token}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.type('image/svg+xml').set('Cache-Control', 'private, max-age=86400').send(svg);
});

router.get('/equipment/:id/label', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  res.render('equipment/label', { e });
});

// ---------- Tệp đính kèm ----------
router.post('/equipment/:id/attachments', requirePerm('attachment.write'), upload.array('files', 5), csrfAfterUpload, async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  if (!req.files || !req.files.length) {
    flash(req, 'error', 'Chưa chọn tệp nào.');
  } else {
    await saveFiles(req.files, { equipmentId: e.id, userId: req.user.id });
    await audit(req, 'upload', 'attachment', e.id, req.files.map((f) => f.originalname).join(', '));
    flash(req, 'success', `Đã tải lên ${req.files.length} tệp.`);
  }
  res.redirect(`/equipment/${e.id}?tab=files`);
});

router.get('/attachments/:id', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const a = await db.one('SELECT filename, mime, data FROM attachments WHERE id = $1', [req.params.id]);
  if (!a) return next();
  const inline = req.query.view === '1' && (a.mime === 'application/pdf' || a.mime.startsWith('image/'));
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(Buffer.from(a.data));
});

router.post('/attachments/:id/delete', requirePerm('attachment.write'), async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const a = await db.one('SELECT id, equipment_id, filename FROM attachments WHERE id = $1', [req.params.id]);
  if (!a) return next();
  await db.query('DELETE FROM attachments WHERE id = $1', [a.id]);
  await audit(req, 'delete', 'attachment', a.equipment_id, a.filename);
  flash(req, 'success', `Đã xoá tệp ${a.filename}.`);
  res.redirect(`/equipment/${a.equipment_id}?tab=files`);
});

module.exports = router;
module.exports.loadEquipment = loadEquipment;
