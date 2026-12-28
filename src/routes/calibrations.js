const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles, recomputeNextCalibration, sendRecordFiles, removeFiles } = require('../services');
const { storageGuard } = require('../storage');
const { convertPoint } = require('../datatools');

const router = express.Router();
const TYPES = Object.keys(h.labels.calType);
const RESULTS = Object.keys(h.labels.calResult);

const equipmentOptions = () => db.many(`SELECT id, code, name, calibration_interval_months, acceptance_criteria FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`);
const userOptions = () => db.many('SELECT id, full_name, role FROM users WHERE active = TRUE ORDER BY full_name');

router.get('/calibrations', async (req, res) => {
  const today = h.todayVN();
  const view = ['schedule', 'history', 'pending'].includes(req.query.view) ? req.query.view : 'schedule';
  const q = h.str(req.query.q, 100) || '';
  const like = `%${q}%`;
  const schedule = view === 'schedule'
    ? await db.many(
      `SELECT id, code, name, location, status, next_calibration_date, calibration_interval_months
       FROM equipment WHERE status <> 'retired' AND requires_calibration AND ($1 = '' OR code ILIKE $2 OR name ILIKE $2)
       ORDER BY next_calibration_date ASC NULLS LAST, ${h.eqOrder('')}`, [q, like])
    : [];
  const history = view !== 'schedule'
    ? await db.many(
      `SELECT c.*, e.code, e.name, (SELECT COUNT(*) FROM attachments a WHERE a.calibration_id = c.id) AS file_count
       FROM calibrations c JOIN equipment e ON e.id = c.equipment_id
       WHERE ($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR c.certificate_no ILIKE $2 OR c.provider ILIKE $2 OR c.label_no ILIKE $2)
         AND ($3 = FALSE OR (c.approved_at IS NULL AND c.type <> 'intermediate_check'))
       ORDER BY c.performed_date DESC, ${h.eqOrder('e')}, c.id DESC LIMIT 1000`, [q, like, view === 'pending'])
    : [];
  const pending = await db.one("SELECT COUNT(*)::int AS n FROM calibrations WHERE approved_at IS NULL AND type <> 'intermediate_check'");
  res.render('calibrations/list', { title: 'Hiệu chuẩn / kiểm định', view, q, schedule, history, today, pendingCount: pending.n });
});

// C3: quy ước PTN – GCN không ghi số tem riêng thì số tem = số giấy chứng nhận.
function labelOrCertificate(labelNo, certificateNo) {
  return labelNo || certificateNo ? (labelNo || certificateNo).slice(0, 80) : null;
}

function readCal(body) {
  const cert = h.str(body.certificate_no, 120);
  return {
    equipment_id: h.intOrNull(body.equipment_id),
    type: h.oneOf(body.type, TYPES, 'calibration'),
    performed_date: h.dateOrNull(body.performed_date),
    due_date: h.dateOrNull(body.due_date),
    provider: h.str(body.provider, 200),
    certificate_no: cert,
    label_no: labelOrCertificate(h.str(body.label_no, 80), cert),
    issue_date: h.dateOrNull(body.issue_date),
    method: h.str(body.method, 200),
    result: h.oneOf(body.result, RESULTS, 'pass'),
    evaluated_by: h.intOrNull(body.evaluated_by),
    evaluated_date: h.dateOrNull(body.evaluated_date),
    notes: h.str(body.notes, 3000),
  };
}

// C1 + C2: đọc bảng số hiệu chính; tự tính Tổng sai số = |số hiệu chính| + |độ KĐBĐ| và đề xuất Đạt/Không đạt
// (|Tổng sai số| ≤ Độ chính xác yêu cầu → Đạt) khi người dùng để trống.
const PT = ['quantity', 'point', 'correction', 'uncertainty', 'total_error', 'required_accuracy', 'evaluation', 'used_for', 'mandatory'];
function readPoints(body) {
  const cols = Object.fromEntries(PT.map((k) => [k, h.arr(body[`pt_${k}`])]));
  const n = Math.max(...PT.map((k) => cols[k].length), 0);
  const out = [];
  for (let i = 0; i < n && out.length < 200; i += 1) {
    const p = {};
    for (const k of PT) p[k] = h.str(cols[k][i], k === 'quantity' || k === 'used_for' ? 200 : 80);
    p.mandatory = p.mandatory === '1';
    p.evaluation = ['pass', 'fail'].includes(p.evaluation) ? p.evaluation : null;
    if (![p.quantity, p.point, p.correction, p.uncertainty, p.total_error, p.required_accuracy, p.used_for].some(Boolean)) continue;
    out.push(evaluatePoint(p));
  }
  return out;
}

function evaluatePoint(p) {
  const b = h.num(p.correction);
  const c = h.num(p.uncertainty);
  if (!p.total_error && b !== null && c !== null) p.total_error = h.fmtNum(Math.abs(b) + Math.abs(c));
  const d = h.num(p.total_error);
  const e = h.num(p.required_accuracy);
  if (!p.evaluation && d !== null && e !== null) p.evaluation = Math.abs(d) <= Math.abs(e) ? 'pass' : 'fail';
  return p;
}

// Mỗi lần lưu, bảng số hiệu chính được chuyển luôn sang dạng số (C1) để dùng làm chuẩn khi kiểm tra.
// Dòng không đổi chữ → giữ nguyên giá trị số đã xác nhận trước đó (kể cả hệ số phủ k); dòng mới / đã sửa → chuyển lại.
const NUM_COLS = ['point_value', 'point_unit', 'correction_value', 'correction_unit', 'uncertainty_value', 'uncertainty_unit', 'coverage_k', 'accuracy_value', 'accuracy_unit', 'numeric_note', 'numeric_at'];
const TEXT_COLS = ['point', 'correction', 'uncertainty', 'required_accuracy'];
const textKey = (p) => JSON.stringify(TEXT_COLS.map((c) => String(p[c] ?? '').trim()));
function numericColumns(p, oldRows = []) {
  const i = oldRows.findIndex((o) => o.numeric_at && textKey(o) === textKey(p));
  if (i >= 0) { const [o] = oldRows.splice(i, 1); return Object.fromEntries(NUM_COLS.map((c) => [c, o[c]])); }
  const conv = convertPoint(p);
  if (!conv.ok) return { ...Object.fromEntries(NUM_COLS.map((c) => [c, null])), failed: conv.errors };
  return { coverage_k: null, ...conv.values, numeric_note: conv.notes.join('; ').slice(0, 300) || null, numeric_at: new Date().toISOString() };
}

// Trả về các dòng chưa chuyển được sang số để báo người dùng.
async function savePoints(t, calId, points) {
  const old = (await t.query('SELECT * FROM calibration_points WHERE calibration_id = $1 ORDER BY seq, id', [calId])).rows;
  await t.query('DELETE FROM calibration_points WHERE calibration_id = $1', [calId]);
  const failed = [];
  let seq = 0;
  for (const p of points) {
    seq += 1;
    const num = numericColumns(p, old);
    if (num.failed) failed.push(`dòng ${seq}${p.point ? ` (${p.point})` : ''}: ${num.failed.join(', ')}`);
    await t.query(
      `INSERT INTO calibration_points (calibration_id, seq, quantity, point, correction, uncertainty, total_error, required_accuracy, evaluation, used_for, mandatory, ${NUM_COLS.join(', ')})
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, ${NUM_COLS.map((_, i) => '$' + (i + 12)).join(', ')})`,
      [calId, seq, p.quantity, p.point, p.correction, p.uncertainty, p.total_error, p.required_accuracy, p.evaluation, p.used_for, p.mandatory, ...NUM_COLS.map((c) => num[c])],
    );
  }
  return failed;
}
const failedText = (failed) => (failed.length ? ` Lưu ý: chưa đọc được dạng số của ${failed.join('; ')} – các điểm này không dùng làm chuẩn được, hãy sửa cách ghi (VD "+0,5 g").` : '');

function validate(c, equipment, points) {
  const errors = {};
  if (!equipment) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  if (!c.performed_date) errors.performed_date = 'Vui lòng nhập ngày thực hiện.';
  if (c.performed_date && c.due_date && c.due_date <= c.performed_date) errors.due_date = 'Hạn kế tiếp phải sau ngày thực hiện.';
  if (c.issue_date && c.performed_date && c.issue_date < c.performed_date) errors.issue_date = 'Ngày cấp giấy chứng nhận không được trước ngày hiệu chuẩn.';
  if (c.result === 'pass' && points.some((p) => p.evaluation === 'fail')) {
    errors.result = 'Có điểm hiệu chuẩn “Không đạt” – chọn kết quả “Không đạt” hoặc “Đạt có điều kiện” (ghi rõ điều kiện ở Ghi chú).';
  }
  return errors;
}

// Sau khi hiệu chuẩn: tự điều chỉnh trạng thái thiết bị nếu đang ở "Đang hiệu chuẩn".
async function syncEquipmentStatus(equipment, c) {
  if (equipment.status !== 'calibrating' || c.type === 'intermediate_check') return;
  const status = c.result === 'fail' ? 'broken' : 'in_use';
  await db.query('UPDATE equipment SET status = $2, updated_at = now() WHERE id = $1', [equipment.id, status]);
}

// C2: kết quả Không đạt → (người dùng xác nhận) chuyển thiết bị sang Hỏng / chờ sửa và mở phiếu sự cố.
async function failToIncident(req, eq, c, calId) {
  await db.query("UPDATE equipment SET status = 'broken', updated_at = now() WHERE id = $1", [eq.id]);
  const r = await db.one(
    `INSERT INTO maintenance (equipment_id, kind, title, description, reported_date, status, created_by, reported_by, out_of_service_label)
     VALUES ($1, 'incident', $2, $3, $4, 'open', $5, $5, FALSE) RETURNING id`,
    [eq.id, `Kết quả hiệu chuẩn không đạt (${h.fmtDate(c.performed_date)})`,
      `Bản ghi hiệu chuẩn #${calId}${c.certificate_no ? ', GCN ' + c.certificate_no : ''}: kết quả Không đạt. Cần đánh giá ảnh hưởng đến kết quả thử nghiệm trước đó.`,
      h.todayVN(), req.user.id],
  );
  await audit(req, 'create', 'maintenance', r.id, `${eq.code}: sự cố từ kết quả hiệu chuẩn không đạt`);
  require('../notify').incident(req, r.id);
  return r.id;
}

async function renderForm(res, status, title, c, errors, extra = {}) {
  const [equipment, users] = await Promise.all([equipmentOptions(), userOptions()]);
  res.status(status).render('calibrations/form', { title, c, errors, equipment, users, files: [], points: [], ...extra });
}

router.get('/calibrations/new', requirePerm('calibration.write'), async (req, res) => {
  const c = { equipment_id: h.intOrNull(req.query.equipment_id), type: 'calibration', result: 'pass', performed_date: h.todayVN(), evaluated_by: req.user.id, evaluated_date: h.todayVN() };
  await renderForm(res, 200, 'Ghi nhận hiệu chuẩn', c, {});
});

router.post('/calibrations', requirePerm('calibration.write'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res) => {
  const c = readCal(req.body);
  const points = readPoints(req.body);
  const eq = c.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [c.equipment_id]) : null;
  const errors = validate(c, eq, points);
  if (Object.keys(errors).length) return renderForm(res, 400, 'Ghi nhận hiệu chuẩn', c, errors, { points });
  if (!c.due_date && c.type !== 'intermediate_check' && eq.calibration_interval_months) {
    c.due_date = h.addMonths(c.performed_date, eq.calibration_interval_months);
  }
  let failed = [];
  const id = await db.tx(async (t) => {
    const r = await t.query(
      `INSERT INTO calibrations (equipment_id, type, performed_date, due_date, provider, certificate_no, label_no, issue_date, method, result, evaluated_by, evaluated_date, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING id`,
      [eq.id, c.type, c.performed_date, c.due_date, c.provider, c.certificate_no, c.label_no, c.issue_date, c.method, c.result, c.evaluated_by, c.evaluated_date, c.notes, req.user.id],
    );
    failed = await savePoints(t, r.rows[0].id, points);
    return r.rows[0].id;
  });
  await saveFiles(req.files, { equipmentId: eq.id, calibrationId: id, userId: req.user.id });
  await recomputeNextCalibration(eq.id);
  await audit(req, 'create', 'calibration', id, `${eq.code}: ${h.labels.calType[c.type]} ${c.performed_date} – ${h.labels.calResult[c.result]}${points.length ? `, ${points.length} điểm HC` : ''}`);
  if (c.result === 'fail' && req.body.fail_action === '1') {
    const mid = await failToIncident(req, eq, c, id);
    flash(req, 'warning', `Kết quả Không đạt: ${eq.code} đã chuyển sang “Hỏng / chờ sửa” và mở phiếu sự cố. Hãy đánh giá ảnh hưởng đến kết quả thử nghiệm trước đó.`);
    return res.redirect(`/maintenance/${mid}/edit`);
  }
  await syncEquipmentStatus(eq, c);
  flash(req, failed.length ? 'warning' : 'success', `Đã ghi nhận ${h.labels.calType[c.type].toLowerCase()} cho ${eq.code}${c.due_date ? '. Hạn kế tiếp: ' + h.fmtDate(c.due_date) : ''}. Chờ Trưởng phòng phê duyệt đánh giá.${failedText(failed)}`);
  res.redirect(`/equipment/${eq.id}?tab=calibration`);
});

async function loadCal(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM calibrations WHERE id = $1', [id]);
}
const loadFiles = (id) => db.many('SELECT id, filename, size FROM attachments WHERE calibration_id = $1 ORDER BY id', [id]);
const loadPoints = (id) => db.many('SELECT * FROM calibration_points WHERE calibration_id = $1 ORDER BY seq, id', [id]);

router.get('/calibrations/:id/edit', requirePerm('calibration.write'), async (req, res, next) => {
  const c = await loadCal(req.params.id);
  if (!c) return next();
  const [files, points] = await Promise.all([loadFiles(c.id), loadPoints(c.id)]);
  await renderForm(res, 200, 'Sửa bản ghi hiệu chuẩn', c, {}, { files, points });
});

router.post('/calibrations/:id', requirePerm('calibration.write'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const current = await loadCal(req.params.id);
  if (!current) return next();
  const c = readCal(req.body);
  const points = readPoints(req.body);
  c.equipment_id = current.equipment_id; // không đổi thiết bị của bản ghi
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [c.equipment_id]);
  const errors = validate(c, eq, points);
  if (Object.keys(errors).length) {
    c.id = current.id;
    c.approved_at = current.approved_at;
    return renderForm(res, 400, 'Sửa bản ghi hiệu chuẩn', c, errors, { files: await loadFiles(current.id), points });
  }
  if (!c.due_date && c.type !== 'intermediate_check' && eq.calibration_interval_months) {
    c.due_date = h.addMonths(c.performed_date, eq.calibration_interval_months);
  }
  let failed = [];
  await db.tx(async (t) => {
    // Sửa sau khi đã phê duyệt → huỷ phê duyệt, cần duyệt lại.
    await t.query(
      `UPDATE calibrations SET type = $2, performed_date = $3, due_date = $4, provider = $5, certificate_no = $6, label_no = $7, issue_date = $8,
         method = $9, result = $10, evaluated_by = $11, evaluated_date = $12, notes = $13, approved_by = NULL, approved_at = NULL WHERE id = $1`,
      [current.id, c.type, c.performed_date, c.due_date, c.provider, c.certificate_no, c.label_no, c.issue_date, c.method, c.result, c.evaluated_by, c.evaluated_date, c.notes],
    );
    failed = await savePoints(t, current.id, points);
  });
  const removed = await removeFiles(req.body.remove_files, 'calibration_id', current.id);
  if (removed.length) await audit(req, 'delete', 'attachment', eq.id, removed.join(', '));
  await saveFiles(req.files, { equipmentId: eq.id, calibrationId: current.id, userId: req.user.id });
  await recomputeNextCalibration(eq.id);
  await audit(req, 'update', 'calibration', current.id, `${eq.code}: ${c.performed_date} – ${h.labels.calResult[c.result]}${current.approved_at ? ' (huỷ phê duyệt cũ)' : ''}`);
  if (c.result === 'fail' && current.result !== 'fail' && req.body.fail_action === '1') {
    const mid = await failToIncident(req, eq, c, current.id);
    flash(req, 'warning', `Kết quả Không đạt: ${eq.code} đã chuyển sang “Hỏng / chờ sửa” và mở phiếu sự cố.`);
    return res.redirect(`/maintenance/${mid}/edit`);
  }
  flash(req, failed.length ? 'warning' : 'success', (current.approved_at ? 'Đã cập nhật. Bản ghi cần được phê duyệt lại.' : 'Đã cập nhật bản ghi hiệu chuẩn.') + failedText(failed));
  res.redirect(`/equipment/${eq.id}?tab=calibration`);
});

// F1 + C2: Trưởng phòng phê duyệt đánh giá kết quả hiệu chuẩn.
router.post('/calibrations/:id/approve', requirePerm('calibration.approve'), async (req, res, next) => {
  const c = await loadCal(req.params.id);
  if (!c) return next();
  const eq = await db.one('SELECT code FROM equipment WHERE id = $1', [c.equipment_id]);
  await db.query('UPDATE calibrations SET approved_by = $2, approved_at = now() WHERE id = $1', [c.id, req.user.id]);
  await audit(req, 'approve', 'calibration', c.id, `${eq.code}: ${c.performed_date} – ${h.labels.calResult[c.result]}`);
  flash(req, 'success', `Đã phê duyệt đánh giá hiệu chuẩn ${eq.code} ngày ${h.fmtDate(c.performed_date)}.`);
  res.redirect(req.body.back === 'pending' ? '/calibrations?view=pending' : `/equipment/${c.equipment_id}?tab=calibration`);
});

// Tải giấy chứng nhận hiệu chuẩn (các tệp đính kèm của bản ghi).
router.get('/calibrations/:id/files', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const c = await db.one('SELECT c.id, c.equipment_id, c.performed_date, c.certificate_no, e.code FROM calibrations c JOIN equipment e ON e.id = c.equipment_id WHERE c.id = $1', [req.params.id]);
  if (!c) return next();
  try {
    if (await sendRecordFiles(res, 'calibration_id', c.id, `GCN-${c.code}-${h.fmtDate(c.performed_date).replace(/\//g, '-')}`)) return;
  } catch (e) { return next(e); }
  flash(req, 'error', 'Bản ghi hiệu chuẩn này chưa có giấy chứng nhận đính kèm.');
  res.redirect(`/equipment/${c.equipment_id}?tab=calibration`);
});

// C2 / G6: in phiếu đánh giá kết quả hiệu chuẩn theo bố cục QF 16-06.
router.get('/calibrations/:id/print', async (req, res, next) => {
  const c = await loadCal(req.params.id);
  if (!c) return next();
  const [eq, points, ev, ap] = await Promise.all([
    db.one('SELECT * FROM equipment WHERE id = $1', [c.equipment_id]),
    loadPoints(c.id),
    c.evaluated_by ? db.one('SELECT full_name FROM users WHERE id = $1', [c.evaluated_by]) : null,
    c.approved_by ? db.one('SELECT full_name FROM users WHERE id = $1', [c.approved_by]) : null,
  ]);
  await require('../cal-current').attachPlate(db, eq.id, points, [c]);
  res.render('calibrations/print', { c, eq, points, evaluator: ev && ev.full_name, approver: ap && ap.full_name });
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
module.exports.evaluatePoint = evaluatePoint;
module.exports.numericColumns = numericColumns;
module.exports.labelOrCertificate = labelOrCertificate;
