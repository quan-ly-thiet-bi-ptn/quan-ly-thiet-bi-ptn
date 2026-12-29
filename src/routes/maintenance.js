const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit, can } = require('../middleware');
const { upload, saveFiles, recomputeNextMaintenance, sendRecordFiles, removeFiles } = require('../services');
const { storageGuard } = require('../storage');
const { releaseEvidence } = require('./equipment');

const { canUse } = require('../scope');

const router = express.Router();
const care = require('../care');
// D7.5: đóng phiếu sửa chữa / sự cố → phải hiệu chuẩn mômen lại (máy có việc bảo trì gắn cờ này).
const torqueRepair = (req, m) => care.requestTorque(req, { equipmentId: m.equipment_id, source: 'repair', sourceId: m.id, eventDate: m.performed_date || h.todayVN(), dueDate: h.todayVN(), reason: `Sau ${h.labels.maintKind[m.kind].toLowerCase()}: ${m.title}`.slice(0, 300) });
const KINDS = Object.keys(h.labels.maintKind);
const STATUSES = Object.keys(h.labels.maintStatus);
const EQ_STATUSES = Object.keys(h.labels.status);

const equipmentOptions = () => db.many(`SELECT id, code, name, status, maintenance_interval_months FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`);
const userOptions = () => db.many('SELECT id, full_name FROM users WHERE active = TRUE ORDER BY full_name');

router.get('/maintenance', async (req, res) => {
  const today = h.todayVN();
  const view = ['open', 'schedule', 'history'].includes(req.query.view) ? req.query.view : 'open';
  const q = h.str(req.query.q, 100) || '';
  const like = `%${q}%`;
  let rows = [];
  if (view === 'schedule') {
    rows = await db.many(
      `SELECT id, code, name, location, status, next_maintenance_date, maintenance_interval_months, external_maintenance_plan FROM equipment
       WHERE status <> 'retired' AND requires_maintenance AND ($1 = '' OR code ILIKE $2 OR name ILIKE $2)
       ORDER BY next_maintenance_date ASC NULLS LAST, ${h.eqOrder('')}`, [q, like]);
  } else {
    rows = await db.many(
      `SELECT m.*, e.code, e.name, u.full_name AS created_by_name,
         (SELECT COUNT(*) FROM attachments a WHERE a.maintenance_id = m.id) AS file_count FROM maintenance m
       JOIN equipment e ON e.id = m.equipment_id LEFT JOIN users u ON u.id = m.created_by
       WHERE ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR m.title ILIKE $2)
       ${view === 'open' ? "AND m.status <> 'done'" : ''}
       ORDER BY ${view === 'open' ? "CASE m.status WHEN 'open' THEN 0 ELSE 1 END, m.reported_date" : 'm.reported_date DESC, m.id DESC'} LIMIT 500`, [q, like]);
  }
  res.render('maintenance/list', { title: 'Bảo trì & sự cố', view, q, rows, today });
});

function readMaint(body, user) {
  const full = can(user, 'maintenance.write');
  const kind = full ? h.oneOf(body.kind, KINDS, 'preventive') : 'incident';
  const m = {
    equipment_id: h.intOrNull(body.equipment_id),
    kind,
    title: h.str(body.title, 200),
    description: h.str(body.description, 5000),
    reported_date: h.dateOrNull(body.reported_date) || h.todayVN(),
    performed_date: full ? h.dateOrNull(body.performed_date) : null,
    status: full ? h.oneOf(body.status, STATUSES, 'open') : 'open',
    performed_by: full ? h.str(body.performed_by, 160) : null,
    cost: full ? h.intOrNull(body.cost) : null,
    next_due_date: full ? h.dateOrNull(body.next_due_date) : null,
    // E1: phiếu báo hư (QF 16-07)
    reported_by: full ? h.intOrNull(body.reported_by) : user.id,
    test_parameter: h.str(body.test_parameter, 200),
    cause: h.str(body.cause, 3000),
    out_of_service_label: body.out_of_service_label === '1',
    impact: full ? h.oneOf(body.impact, ['none', 'affected'], null) : null,
    impact_desc: full ? h.str(body.impact_desc, 3000) : null,
    impact_action: full ? h.str(body.impact_action, 3000) : null,
    nc_ref: full ? h.str(body.nc_ref, 80) : null,
    // E3: bảo trì nội bộ / bên ngoài
    provider_type: full && kind !== 'incident' ? h.oneOf(body.provider_type, ['internal', 'external'], null) : null,
    verification: full ? h.str(body.verification, 3000) : null,
  };
  const eqStatus = full ? body.equipment_status : (body.mark_broken ? 'broken' : '');
  return { m, eqStatus: EQ_STATUSES.includes(eqStatus) ? eqStatus : null };
}

const COLS = ['kind', 'title', 'description', 'reported_date', 'performed_date', 'status', 'performed_by', 'cost', 'next_due_date',
  'reported_by', 'test_parameter', 'cause', 'out_of_service_label', 'impact', 'impact_desc', 'impact_action', 'nc_ref', 'provider_type', 'verification'];

async function validate(m, eq, eqStatus, user) {
  const errors = {};
  if (!eq) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  if (!m.title) errors.title = 'Vui lòng nhập nội dung.';
  if (m.status === 'done' && !m.performed_date) errors.performed_date = 'Vui lòng nhập ngày hoàn thành.';
  if (m.cost !== null && m.cost < 0) errors.cost = 'Chi phí không hợp lệ.';
  if (m.impact === 'affected' && !m.impact_desc) errors.impact_desc = 'Mô tả phạm vi mẫu / thời gian bị ảnh hưởng.';
  if (m.kind === 'incident' && m.status === 'done' && !m.impact) errors.impact = 'Đánh giá ảnh hưởng đến kết quả thử nghiệm trước khi đóng sự cố (ISO/IEC 17025 mục 6.4.9).';
  // E2: đưa trở lại sử dụng phải qua phê duyệt và có kết quả Đạt.
  if (eq && eqStatus && ['broken', 'maintenance'].includes(eq.status) && ['in_use', 'standby'].includes(eqStatus)) {
    errors.equipment_status = can(user, 'release.approve')
      ? 'Dùng nút “Xác nhận đưa trở lại sử dụng” bên dưới (sau khi lưu) để đưa thiết bị trở lại sử dụng.'
      : 'Chỉ Trưởng phòng / Người phê duyệt mới được đưa thiết bị trở lại sử dụng.';
  }
  return errors;
}

async function renderForm(res, status, title, m, errors, extra = {}) {
  const [equipment, users] = await Promise.all([equipmentOptions(), userOptions()]);
  res.status(status).render('maintenance/form', { title, m, errors, eqStatus: '', files: [], equipment: equipment.filter((x) => canUse(res.locals.user, x.id)), users, release: null, ...extra });
}

router.get('/maintenance/new', requirePerm('incident.create'), async (req, res) => {
  const kind = can(req.user, 'maintenance.write') ? h.oneOf(req.query.kind, KINDS, 'preventive') : 'incident';
  const m = { equipment_id: h.intOrNull(req.query.equipment_id), kind, status: 'open', reported_date: h.todayVN(), reported_by: req.user.id, out_of_service_label: kind === 'incident' };
  if (req.query.from_check) {
    const hint = h.str(req.query.hint, 150);
    m.title = `Kết quả kiểm tra không đạt${hint ? ': ' + hint : ''}`;
    m.description = `Từ kết quả kiểm tra #${h.intOrNull(req.query.from_check)}.`;
  }
  if (req.query.from_care) {
    const l = await db.one('SELECT task_name, note, log_date FROM maintenance_task_logs WHERE id = $1', [h.intOrNull(req.query.from_care) || 0]);
    if (l) { m.title = `Bất thường khi bảo trì: ${l.task_name}`.slice(0, 200); m.description = `Ngày ${h.fmtDate(l.log_date)}: ${l.note || ''}`; }
  }
  if (req.query.from_pressure) {
    const P = require('../pressure'), l = await db.one('SELECT * FROM pressure_checks WHERE id = $1 AND equipment_id = $2', [h.intOrNull(req.query.from_pressure) || 0, m.equipment_id || 0]);
    if (l) { m.title = `Áp suất ${P.POS[l.position]} Không đạt sau khi chỉnh`; m.description = `Ngày ${h.fmtDate(l.check_date)}: áp suất ${P.POS[l.position]} sau khi chỉnh van điều áp = ${P.fv(l.value, l.unit)} ${l.unit}, ngoài giới hạn ${P.range(l)} ${l.unit}. Không đo mẫu.`; }
  }
  if (req.query.from_p0) {
    const P = require('../p0'), l = await db.one('SELECT * FROM p0_daily_checks WHERE id = $1 AND equipment_id = $2', [h.intOrNull(req.query.from_p0) || 0, m.equipment_id || 0]);
    if (l) { m.title = l.kind === 'zero' ? 'Điểm 0 khác 0,0' : 'Hiệu chuẩn khe hở Không đạt'; m.description = `Ngày ${h.fmtDate(l.check_date)}: ${l.kind === 'zero' ? `điểm 0 với giấy vấn thuốc = ${P.fx(Number(l.value))}` : `hiệu chuẩn khe hở bằng căn 1 mm báo ${P.GAP[l.result]}`}. Không đo mẫu.`; }
  }
  if (req.query.from_gauge) {
    const l = await db.one('SELECT * FROM p0_gauge_checks WHERE id = $1 AND equipment_id = $2', [h.intOrNull(req.query.from_gauge) || 0, m.equipment_id || 0]);
    if (l) { m.title = 'Độ dày đo bằng căn chuẩn Không đạt'; m.description = `Ngày ${h.fmtDate(l.check_date)}, căn ${l.gauge.code}: ${(l.after || l.before).why.join('; ')}${l.after ? ' (sau khi đã hiệu chuẩn khe hở)' : ''}. Ngừng sử dụng máy.`; }
  }
  await renderForm(res, 200, kind === 'incident' ? 'Phiếu báo hư thiết bị' : 'Thêm bản ghi bảo trì', m, {}, { eqStatus: kind === 'incident' ? 'broken' : '' });
});

router.post('/maintenance', requirePerm('incident.create'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res) => {
  const { m, eqStatus } = readMaint(req.body, req.user);
  const eq = m.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]) : null;
  const errors = await validate(m, eq, eqStatus, req.user);
  if (eq && !canUse(req.user, eq.id)) errors.equipment_id = `${eq.code} không thuộc chỉ tiêu bạn được cấp.`;
  if (Object.keys(errors).length) {
    return renderForm(res, 400, 'Thêm bản ghi', m, errors, { eqStatus: req.body.equipment_status || '' });
  }
  if (m.kind === 'preventive' && m.status === 'done' && !m.next_due_date && eq.maintenance_interval_months) {
    m.next_due_date = h.addMonths(m.performed_date, eq.maintenance_interval_months);
  }
  const r = await db.one(
    `INSERT INTO maintenance (equipment_id, ${COLS.join(', ')}, created_by)
     VALUES ($1, ${COLS.map((_, i) => '$' + (i + 2)).join(', ')}, $${COLS.length + 2}) RETURNING id`,
    [eq.id, ...COLS.map((c) => m[c]), req.user.id],
  );
  await saveFiles(req.files, { equipmentId: eq.id, maintenanceId: r.id, userId: req.user.id });
  if (eqStatus && eqStatus !== eq.status) await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [eq.id, eqStatus]);
  await recomputeNextMaintenance(eq.id);
  await audit(req, 'create', 'maintenance', r.id, `${eq.code}: [${h.labels.maintKind[m.kind]}] ${m.title}`);
  if (m.kind !== 'preventive' && m.status === 'done') await torqueRepair(req, { ...m, id: r.id });
  if (m.kind === 'incident') require('../notify').incident(req, r.id);
  flash(req, 'success', m.kind === 'incident' ? `Đã gửi phiếu báo hư ${eq.code}. Người quản lý thiết bị sẽ xử lý.` : `Đã lưu bản ghi cho ${eq.code}.`);
  res.redirect(`/equipment/${eq.id}?tab=maintenance`);
});

async function loadMaint(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM maintenance WHERE id = $1', [id]);
}
const loadFiles = (id) => db.many('SELECT id, filename, size FROM attachments WHERE maintenance_id = $1 ORDER BY id', [id]);

// Thông tin cho khối "Đưa trở lại sử dụng" (E2).
async function releaseInfo(m) {
  if (m.kind === 'preventive') return null;
  const eq = await db.one('SELECT id, status FROM equipment WHERE id = $1', [m.equipment_id]);
  const ev = await releaseEvidence(m.equipment_id);
  const releasedBy = m.released_by ? await db.one('SELECT full_name FROM users WHERE id = $1', [m.released_by]) : null;
  return { eqStatus: eq.status, needed: ['broken', 'maintenance'].includes(eq.status), ev, releasedBy: releasedBy && releasedBy.full_name };
}

router.get('/maintenance/:id/edit', requirePerm('maintenance.write'), async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  await renderForm(res, 200, 'Sửa bản ghi bảo trì', m, {}, { files: await loadFiles(m.id), release: await releaseInfo(m) });
});

router.post('/maintenance/:id', requirePerm('maintenance.write'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const current = await loadMaint(req.params.id);
  if (!current) return next();
  const { m, eqStatus } = readMaint(req.body, req.user);
  m.equipment_id = current.equipment_id;
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]);
  const errors = await validate(m, eq, eqStatus, req.user);
  if (Object.keys(errors).length) {
    m.id = current.id;
    m.released_at = current.released_at;
    m.released_by = current.released_by;
    return renderForm(res, 400, 'Sửa bản ghi bảo trì', m, errors, { eqStatus: req.body.equipment_status || '', files: await loadFiles(current.id), release: await releaseInfo(current) });
  }
  if (m.kind === 'preventive' && m.status === 'done' && !m.next_due_date && eq.maintenance_interval_months) {
    m.next_due_date = h.addMonths(m.performed_date, eq.maintenance_interval_months);
  }
  await db.query(
    `UPDATE maintenance SET ${COLS.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1`,
    [current.id, ...COLS.map((c) => m[c])],
  );
  const removed = await removeFiles(req.body.remove_files, 'maintenance_id', current.id);
  if (removed.length) await audit(req, 'delete', 'attachment', eq.id, removed.join(', '));
  await saveFiles(req.files, { equipmentId: eq.id, maintenanceId: current.id, userId: req.user.id });
  if (eqStatus && eqStatus !== eq.status) await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [eq.id, eqStatus]);
  await recomputeNextMaintenance(eq.id);
  await audit(req, 'update', 'maintenance', current.id, `${eq.code}: ${m.title} → ${h.labels.maintStatus[m.status]}${m.impact ? ', ' + h.labels.impact[m.impact] : ''}`);
  if (m.kind !== 'preventive' && m.status === 'done' && current.status !== 'done') await torqueRepair(req, { ...m, id: current.id });
  flash(req, 'success', 'Đã cập nhật bản ghi.');
  res.redirect(`/maintenance/${current.id}/edit`);
});

// E2 (QF 16-08): Trưởng phòng xác nhận đưa thiết bị trở lại sử dụng sau khi có kết quả kiểm tra / hiệu chuẩn Đạt.
router.post('/maintenance/:id/release', requirePerm('release.approve'), async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]);
  const ev = await releaseEvidence(eq.id);
  if (!ev.ok) {
    flash(req, 'error', `Chưa có kết quả kiểm tra hoặc hiệu chuẩn Đạt sau ngày ${h.fmtDate(ev.since)} – chưa thể đưa ${eq.code} trở lại sử dụng.`);
    return res.redirect(can(req.user, 'maintenance.write') ? `/maintenance/${m.id}/edit` : `/equipment/${eq.id}?tab=maintenance`);
  }
  const proof = ev.cal ? `hiệu chuẩn Đạt ngày ${h.fmtDate(ev.cal.performed_date)}` : `kiểm tra Đạt lúc ${h.fmtDateTime(ev.chk.performed_at)}`;
  const verification = h.str(req.body.verification, 3000) || m.verification || `Căn cứ ${proof}.`;
  await db.tx(async (t) => {
    await t.query(
      `UPDATE maintenance SET released_by = $2, released_at = now(), verification = $3, status = 'done', performed_date = COALESCE(performed_date, $4) WHERE id = $1`,
      [m.id, req.user.id, verification, h.todayVN()],
    );
    await t.query("UPDATE equipment SET status = 'in_use', updated_at = now() WHERE id = $1", [eq.id]);
  });
  if (m.kind !== 'preventive' && m.status !== 'done') await torqueRepair(req, m);
  await audit(req, 'release', 'equipment', eq.id, `${eq.code}: đưa trở lại sử dụng (phiếu #${m.id}), căn cứ ${proof}`);
  flash(req, 'success', `Đã đưa ${eq.code} trở lại sử dụng.`);
  res.redirect(`/equipment/${eq.id}?tab=maintenance`);
});

// Tải phiếu bảo trì / sửa chữa (các tệp đính kèm của bản ghi).
router.get('/maintenance/:id/files', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const m = await db.one('SELECT m.id, m.equipment_id, m.reported_date, e.code FROM maintenance m JOIN equipment e ON e.id = m.equipment_id WHERE m.id = $1', [req.params.id]);
  if (!m) return next();
  try {
    if (await sendRecordFiles(res, 'maintenance_id', m.id, `BaoTri-${m.code}-${h.fmtDate(m.reported_date).replace(/\//g, '-')}`)) return;
  } catch (e) { return next(e); }
  flash(req, 'error', 'Bản ghi bảo trì này chưa có phiếu đính kèm.');
  res.redirect(`/equipment/${m.equipment_id}?tab=maintenance`);
});

// In phiếu: sự cố → QF 16-07 (Phiếu báo hư); sửa chữa → QF 16-08 (Phiếu kiểm tra, sửa chữa, hiệu chuẩn).
router.get('/maintenance/:id/print', async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  const form = req.query.form === '16-08' || m.kind === 'repair' ? '16-08' : '16-07';
  const [eq, reporter, releaser, ev] = await Promise.all([
    db.one('SELECT * FROM equipment WHERE id = $1', [m.equipment_id]),
    m.reported_by ? db.one('SELECT full_name FROM users WHERE id = $1', [m.reported_by]) : null,
    m.released_by ? db.one('SELECT full_name FROM users WHERE id = $1', [m.released_by]) : null,
    releaseEvidence(m.equipment_id),
  ]);
  res.render('maintenance/print', { m, eq, form, reporter: reporter && reporter.full_name, releaser: releaser && releaser.full_name, ev });
});

router.post('/maintenance/:id/delete', requirePerm('maintenance.write'), async (req, res, next) => {
  const m = await loadMaint(req.params.id);
  if (!m) return next();
  await db.query('DELETE FROM maintenance WHERE id = $1', [m.id]);
  await recomputeNextMaintenance(m.equipment_id);
  await care.withdrawTorque(req, 'repair', m.id, 'Phiếu sửa chữa bị xoá');
  await audit(req, 'delete', 'maintenance', m.id, m.title);
  flash(req, 'success', 'Đã xoá bản ghi.');
  res.redirect(`/equipment/${m.equipment_id}?tab=maintenance`);
});

module.exports = router;
