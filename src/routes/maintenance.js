const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit, can } = require('../middleware');
const { upload, saveFiles, recomputeNextMaintenance } = require('../services');

const router = express.Router();
const KINDS = Object.keys(h.labels.maintKind);
const STATUSES = Object.keys(h.labels.maintStatus);
const EQ_STATUSES = Object.keys(h.labels.status);

const equipmentOptions = () => db.many(`SELECT id, code, name, status, maintenance_interval_months FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`);

router.get('/maintenance', async (req, res) => {
  const today = h.todayVN();
  const view = ['open', 'schedule', 'history'].includes(req.query.view) ? req.query.view : 'open';
  const q = h.str(req.query.q, 100) || '';
  const like = `%${q}%`;
  let rows = [];
  if (view === 'schedule') {
    rows = await db.many(
      `SELECT id, code, name, location, status, next_maintenance_date, maintenance_interval_months FROM equipment
       WHERE status <> 'retired' AND requires_maintenance AND ($1 = '' OR code ILIKE $2 OR name ILIKE $2)
       ORDER BY next_maintenance_date ASC NULLS LAST, ${h.eqOrder('')}`, [q, like]);
  } else {
    rows = await db.many(
      `SELECT m.*, e.code, e.name, u.full_name AS created_by_name FROM maintenance m
       JOIN equipment e ON e.id = m.equipment_id LEFT JOIN users u ON u.id = m.created_by
       WHERE ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR m.title ILIKE $2)
       ${view === 'open' ? "AND m.status <> 'done'" : ''}
       ORDER BY ${view === 'open' ? "CASE m.status WHEN 'open' THEN 0 ELSE 1 END, m.reported_date" : 'm.reported_date DESC, m.id DESC'} LIMIT 500`, [q, like]);
  }
  res.render('maintenance/list', { title: 'Bảo trì & sự cố', view, q, rows, today });
});

function readMaint(body, user) {
  const full = can(user, 'maintenance.write');
  const m = {
    equipment_id: h.intOrNull(body.equipment_id),
    kind: full ? h.oneOf(body.kind, KINDS, 'preventive') : 'incident',
    title: h.str(body.title, 200),
    description: h.str(body.description, 5000),
    reported_date: h.dateOrNull(body.reported_date) || h.todayVN(),
    performed_date: full ? h.dateOrNull(body.performed_date) : null,
    status: full ? h.oneOf(body.status, STATUSES, 'open') : 'open',
    performed_by: full ? h.str(body.performed_by, 160) : null,
    cost: full ? h.intOrNull(body.cost) : null,
    next_due_date: full ? h.dateOrNull(body.next_due_date) : null,
  };
  const eqStatus = full ? body.equipment_status : (body.mark_broken ? 'broken' : '');
  return { m, eqStatus: EQ_STATUSES.includes(eqStatus) ? eqStatus : null };
}

function validate(m, eq) {
  const errors = {};
  if (!eq) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  if (!m.title) errors.title = 'Vui lòng nhập nội dung.';
  if (m.status === 'done' && !m.performed_date) errors.performed_date = 'Vui lòng nhập ngày hoàn thành.';
  if (m.cost !== null && m.cost < 0) errors.cost = 'Chi phí không hợp lệ.';
  return errors;
}

router.get('/maintenance/new', requirePerm('incident.create'), async (req, res) => {
  const kind = can(req.user, 'maintenance.write') ? h.oneOf(req.query.kind, KINDS, 'preventive') : 'incident';
  const m = { equipment_id: h.intOrNull(req.query.equipment_id), kind, status: 'open', reported_date: h.todayVN() };
  res.render('maintenance/form', { title: kind === 'incident' ? 'Báo cáo sự cố' : 'Thêm bản ghi bảo trì', m, errors: {}, eqStatus: '', equipment: await equipmentOptions() });
});

router.post('/maintenance', requirePerm('incident.create'), upload.array('files', 5), csrfAfterUpload, async (req, res) => {
  const { m, eqStatus } = readMaint(req.body, req.user);
  const eq = m.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]) : null;
  const errors = validate(m, eq);
  if (Object.keys(errors).length) {
    return res.status(400).render('maintenance/form', { title: 'Thêm bản ghi', m, errors, eqStatus: req.body.equipment_status || '', equipment: await equipmentOptions() });
  }
  if (m.kind === 'preventive' && m.status === 'done' && !m.next_due_date && eq.maintenance_interval_months) {
    m.next_due_date = h.addMonths(m.performed_date, eq.maintenance_interval_months);
  }
  const r = await db.one(
    `INSERT INTO maintenance (equipment_id, kind, title, description, reported_date, performed_date, status, performed_by, cost, next_due_date, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
    [eq.id, m.kind, m.title, m.description, m.reported_date, m.performed_date, m.status, m.performed_by, m.cost, m.next_due_date, req.user.id],
  );
  await saveFiles(req.files, { equipmentId: eq.id, maintenanceId: r.id, userId: req.user.id });
  if (eqStatus && eqStatus !== eq.status) await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [eq.id, eqStatus]);
  await recomputeNextMaintenance(eq.id);
  await audit(req, 'create', 'maintenance', r.id, `${eq.code}: [${h.labels.maintKind[m.kind]}] ${m.title}`);
  flash(req, 'success', m.kind === 'incident' ? `Đã gửi báo cáo sự cố cho ${eq.code}. Người quản lý thiết bị sẽ xử lý.` : `Đã lưu bản ghi cho ${eq.code}.`);
  res.redirect(`/equipment/${eq.id}?tab=maintenance`);
});

async function loadMaint(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM maintenance WHERE id = $1', [id]);
}

router.get('/maintenance/:id/edit', requirePerm('maintenance.write'), async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  const files = await db.many('SELECT id, filename, size FROM attachments WHERE maintenance_id = $1 ORDER BY id', [m.id]);
  res.render('maintenance/form', { title: 'Sửa bản ghi bảo trì', m, files, errors: {}, eqStatus: '', equipment: await equipmentOptions() });
});

router.post('/maintenance/:id', requirePerm('maintenance.write'), upload.array('files', 5), csrfAfterUpload, async (req, res, next) => {
  const current = await loadMaint(req.params.id);
  if (!current) return next();
  const { m, eqStatus } = readMaint(req.body, req.user);
  m.equipment_id = current.equipment_id;
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]);
  const errors = validate(m, eq);
  if (Object.keys(errors).length) {
    m.id = current.id;
    const files = await db.many('SELECT id, filename, size FROM attachments WHERE maintenance_id = $1 ORDER BY id', [current.id]);
    return res.status(400).render('maintenance/form', { title: 'Sửa bản ghi bảo trì', m, files, errors, eqStatus: req.body.equipment_status || '', equipment: await equipmentOptions() });
  }
  if (m.kind === 'preventive' && m.status === 'done' && !m.next_due_date && eq.maintenance_interval_months) {
    m.next_due_date = h.addMonths(m.performed_date, eq.maintenance_interval_months);
  }
  await db.query(
    `UPDATE maintenance SET kind = $2, title = $3, description = $4, reported_date = $5, performed_date = $6, status = $7,
       performed_by = $8, cost = $9, next_due_date = $10 WHERE id = $1`,
    [current.id, m.kind, m.title, m.description, m.reported_date, m.performed_date, m.status, m.performed_by, m.cost, m.next_due_date],
  );
  await saveFiles(req.files, { equipmentId: eq.id, maintenanceId: current.id, userId: req.user.id });
  if (eqStatus && eqStatus !== eq.status) await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [eq.id, eqStatus]);
  await recomputeNextMaintenance(eq.id);
  await audit(req, 'update', 'maintenance', current.id, `${eq.code}: ${m.title} → ${h.labels.maintStatus[m.status]}`);
  flash(req, 'success', 'Đã cập nhật bản ghi.');
  res.redirect(`/equipment/${eq.id}?tab=maintenance`);
});

router.post('/maintenance/:id/delete', requirePerm('maintenance.write'), async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  await db.query('DELETE FROM maintenance WHERE id = $1', [m.id]);
  await recomputeNextMaintenance(m.equipment_id);
  await audit(req, 'delete', 'maintenance', m.id, m.title);
  flash(req, 'success', 'Đã xoá bản ghi.');
  res.redirect(`/equipment/${m.equipment_id}?tab=maintenance`);
});

module.exports = router;
