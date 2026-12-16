const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles, recomputeNextCalibration } = require('../services');

const router = express.Router();
const TYPES = Object.keys(h.labels.calType);
const RESULTS = Object.keys(h.labels.calResult);

const equipmentOptions = () => db.many(`SELECT id, code, name, calibration_interval_months FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`);

router.get('/calibrations', async (req, res) => {
  const today = h.todayVN();
  const view = ['schedule', 'history'].includes(req.query.view) ? req.query.view : 'schedule';
  const q = h.str(req.query.q, 100) || '';
  const like = `%${q}%`;
  const schedule = view === 'schedule'
    ? await db.many(
      `SELECT id, code, name, location, status, next_calibration_date, calibration_interval_months
       FROM equipment WHERE status <> 'retired' AND requires_calibration AND ($1 = '' OR code ILIKE $2 OR name ILIKE $2)
       ORDER BY next_calibration_date ASC NULLS LAST, ${h.eqOrder('')}`, [q, like])
    : [];
  const history = view === 'history'
    ? await db.many(
      `SELECT c.*, e.code, e.name, (SELECT COUNT(*) FROM attachments a WHERE a.calibration_id = c.id) AS file_count
       FROM calibrations c JOIN equipment e ON e.id = c.equipment_id
       WHERE ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR c.certificate_no ILIKE $2 OR c.provider ILIKE $2)
       ORDER BY c.performed_date DESC, ${h.eqOrder('e')}, c.id DESC LIMIT 1000`, [q, like])
    : [];
  res.render('calibrations/list', { title: 'Hiệu chuẩn / kiểm định', view, q, schedule, history, today });
});

function readCal(body) {
  return {
    equipment_id: h.intOrNull(body.equipment_id),
    type: h.oneOf(body.type, TYPES, 'calibration'),
    performed_date: h.dateOrNull(body.performed_date),
    due_date: h.dateOrNull(body.due_date),
    provider: h.str(body.provider, 200),
    certificate_no: h.str(body.certificate_no, 120),
    result: h.oneOf(body.result, RESULTS, 'pass'),
    notes: h.str(body.notes, 3000),
  };
}

function validate(c, equipment) {
  const errors = {};
  if (!equipment) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  if (!c.performed_date) errors.performed_date = 'Vui lòng nhập ngày thực hiện.';
  if (c.performed_date && c.due_date && c.due_date <= c.performed_date) errors.due_date = 'Hạn kế tiếp phải sau ngày thực hiện.';
  return errors;
}

// Sau khi hiệu chuẩn: tự điều chỉnh trạng thái thiết bị nếu đang ở "Đang hiệu chuẩn".
async function syncEquipmentStatus(equipment, c) {
  if (equipment.status !== 'calibrating' || c.type === 'intermediate_check') return;
  const status = c.result === 'fail' ? 'broken' : 'in_use';
  await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [equipment.id, status]);
}

router.get('/calibrations/new', requirePerm('calibration.write'), async (req, res) => {
  const c = { equipment_id: h.intOrNull(req.query.equipment_id), type: 'calibration', result: 'pass', performed_date: h.todayVN() };
  res.render('calibrations/form', { title: 'Ghi nhận hiệu chuẩn', c, errors: {}, equipment: await equipmentOptions() });
});

router.post('/calibrations', requirePerm('calibration.write'), upload.array('files', 5), csrfAfterUpload, async (req, res) => {
  const c = readCal(req.body);
  const eq = c.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [c.equipment_id]) : null;
  const errors = validate(c, eq);
  if (Object.keys(errors).length) {
    return res.status(400).render('calibrations/form', { title: 'Ghi nhận hiệu chuẩn', c, errors, equipment: await equipmentOptions() });
  }
  if (!c.due_date && c.type !== 'intermediate_check' && eq.calibration_interval_months) {
    c.due_date = h.addMonths(c.performed_date, eq.calibration_interval_months);
  }
  const r = await db.one(
    `INSERT INTO calibrations (equipment_id, type, performed_date, due_date, provider, certificate_no, result, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [eq.id, c.type, c.performed_date, c.due_date, c.provider, c.certificate_no, c.result, c.notes, req.user.id],
  );
  await saveFiles(req.files, { equipmentId: eq.id, calibrationId: r.id, userId: req.user.id });
  await recomputeNextCalibration(eq.id);
  await syncEquipmentStatus(eq, c);
  await audit(req, 'create', 'calibration', r.id, `${eq.code}: ${h.labels.calType[c.type]} ${c.performed_date} – ${h.labels.calResult[c.result]}`);
  flash(req, 'success', `Đã ghi nhận ${h.labels.calType[c.type].toLowerCase()} cho ${eq.code}${c.due_date ? '. Hạn kế tiếp: ' + h.fmtDate(c.due_date) : ''}.`);
  res.redirect(`/equipment/${eq.id}?tab=calibration`);
});

async function loadCal(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM calibrations WHERE id = $1', [id]);
}

router.get('/calibrations/:id/edit', requirePerm('calibration.write'), async (req, res, next) => {
  const c = await loadCal(req.params.id);
  if (!c) return next();
  const files = await db.many('SELECT id, filename, size FROM attachments WHERE calibration_id = $1 ORDER BY id', [c.id]);
  res.render('calibrations/form', { title: 'Sửa bản ghi hiệu chuẩn', c, files, errors: {}, equipment: await equipmentOptions() });
});

router.post('/calibrations/:id', requirePerm('calibration.write'), upload.array('files', 5), csrfAfterUpload, async (req, res, next) => {
  const current = await loadCal(req.params.id);
  if (!current) return next();
  const c = readCal(req.body);
  c.equipment_id = current.equipment_id; // không đổi thiết bị của bản ghi
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [c.equipment_id]);
  const errors = validate(c, eq);
  if (Object.keys(errors).length) {
    c.id = current.id;
    const files = await db.many('SELECT id, filename, size FROM attachments WHERE calibration_id = $1 ORDER BY id', [current.id]);
    return res.status(400).render('calibrations/form', { title: 'Sửa bản ghi hiệu chuẩn', c, files, errors, equipment: await equipmentOptions() });
  }
  if (!c.due_date && c.type !== 'intermediate_check' && eq.calibration_interval_months) {
    c.due_date = h.addMonths(c.performed_date, eq.calibration_interval_months);
  }
  await db.query(
    `UPDATE calibrations SET type = $2, performed_date = $3, due_date = $4, provider = $5, certificate_no = $6, result = $7, notes = $8 WHERE id = $1`,
    [current.id, c.type, c.performed_date, c.due_date, c.provider, c.certificate_no, c.result, c.notes],
  );
  await saveFiles(req.files, { equipmentId: eq.id, calibrationId: current.id, userId: req.user.id });
  await recomputeNextCalibration(eq.id);
  await audit(req, 'update', 'calibration', current.id, `${eq.code}: ${c.performed_date}`);
  flash(req, 'success', 'Đã cập nhật bản ghi hiệu chuẩn.');
  res.redirect(`/equipment/${eq.id}?tab=calibration`);
});

router.post('/calibrations/:id/delete', requirePerm('calibration.write'), async (req, res, next) => {
  const c = await loadCal(req.params.id);
  if (!c) return next();
  await db.query('DELETE FROM calibrations WHERE id = $1', [c.id]);
  await recomputeNextCalibration(c.equipment_id);
  await audit(req, 'delete', 'calibration', c.id, `Thiết bị #${c.equipment_id}, ngày ${c.performed_date}`);
  flash(req, 'success', 'Đã xoá bản ghi hiệu chuẩn.');
  res.redirect(`/equipment/${c.equipment_id}?tab=calibration`);
});

module.exports = router;
