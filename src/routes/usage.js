const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit, can } = require('../middleware');

const { canUse } = require('../scope');

const router = express.Router();

// Nhật ký sử dụng đang tạm ẩn (bật lại ở trang Cấu hình khi áp dụng IoT).
router.use('/usage', (req, res, next) => {
  if (res.locals.features && res.locals.features.usage_log) return next();
  flash(req, 'info', 'Nhật ký sử dụng đang tạm ẩn – tình trạng thiết bị xem ở Sổ theo dõi thiết bị (QF 16-03).');
  const id = h.intOrNull(req.query.equipment_id);
  return res.redirect(id ? `/equipment/${id}?tab=logbook` : '/equipment');
});
const CONDS = ['ok', 'issue'];

router.get('/usage', async (req, res) => {
  const view = ['active', 'mine', 'all'].includes(req.query.view) ? req.query.view : 'active';
  const q = h.str(req.query.q, 100) || '';
  const from = h.dateOrNull(req.query.from) || '';
  const to = h.dateOrNull(req.query.to) || '';
  const params = [q, `%${q}%`];
  const where = ["($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR l.purpose ILIKE $2 OR l.sample_ref ILIKE $2 OR u.full_name ILIKE $2)"];
  if (view === 'active') where.push('l.end_at IS NULL');
  if (view === 'mine') { params.push(req.user.id); where.push(`l.user_id = $${params.length}`); }
  if (from) { params.push(`${from}T00:00:00+07:00`); where.push(`l.start_at >= $${params.length}`); }
  if (to) { params.push(`${to}T23:59:59+07:00`); where.push(`l.start_at <= $${params.length}`); }
  const rows = await db.many(
    `SELECT l.*, e.code, e.name, u.full_name AS user_name FROM usage_logs l
     JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id
     WHERE ${where.join(' AND ')} ORDER BY l.start_at DESC LIMIT 500`, params);
  res.render('usage/list', { title: 'Nhật ký sử dụng', view, q, from, to, rows });
});

router.get('/usage/export.csv', async (req, res) => {
  const from = h.dateOrNull(req.query.from);
  const to = h.dateOrNull(req.query.to);
  const params = [];
  const where = [];
  if (from) { params.push(`${from}T00:00:00+07:00`); where.push(`l.start_at >= $${params.length}`); }
  if (to) { params.push(`${to}T23:59:59+07:00`); where.push(`l.start_at <= $${params.length}`); }
  const rows = await db.many(
    `SELECT l.*, e.code, e.name, u.full_name AS user_name FROM usage_logs l
     JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.start_at`, params);
  const lines = [['Mã TB', 'Tên thiết bị', 'Người sử dụng', 'Bắt đầu', 'Kết thúc', 'Mục đích / phép thử', 'Mã mẫu', 'Tình trạng trước', 'Tình trạng sau', 'Ghi chú'].join(',')];
  for (const r of rows) {
    lines.push([r.code, r.name, r.user_name, h.fmtDateTime(r.start_at), h.fmtDateTime(r.end_at), r.purpose, r.sample_ref, h.labels.condition[r.condition_before], r.condition_after ? h.labels.condition[r.condition_after] : '', r.notes].map(h.csvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nhat-ky-su-dung-${h.todayVN()}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

const equipmentOptions = () => db.many(`SELECT id, code, name, status, next_calibration_date, requires_calibration, requires_intermediate_check, next_intermediate_check_date
  FROM equipment WHERE status NOT IN ('retired', 'broken') ORDER BY ${h.eqOrder('')}`);

const myEquipment = async (req) => (await equipmentOptions()).filter((x) => canUse(req.user, x.id));

// E4: cảnh báo khi bắt đầu sử dụng thiết bị quá hạn hiệu chuẩn / kiểm tra giữa kỳ hoặc đang hiệu chuẩn / bảo trì.
function usageWarnings(eq, today = h.todayVN()) {
  if (!eq) return [];
  const w = [];
  if (eq.requires_calibration && eq.next_calibration_date && eq.next_calibration_date < today) w.push(`Quá hạn hiệu chuẩn (${h.fmtDate(eq.next_calibration_date)})`);
  if (eq.requires_intermediate_check && eq.next_intermediate_check_date && eq.next_intermediate_check_date < today) w.push(`Quá hạn kiểm tra giữa kỳ (${h.fmtDate(eq.next_intermediate_check_date)})`);
  if (['calibrating', 'maintenance'].includes(eq.status)) w.push(`Đang ở trạng thái “${h.labels.status[eq.status]}”`);
  return w;
}

router.get('/usage/new', requirePerm('usage.create'), async (req, res) => {
  const l = { equipment_id: h.intOrNull(req.query.equipment_id), start_local: h.nowLocalInput(), condition_before: 'ok' };
  const equipment = await myEquipment(req);
  const eq = equipment.find((x) => x.id === l.equipment_id);
  if (l.equipment_id && !eq) {
    // E4: thiết bị hỏng / ngưng sử dụng → chặn, không cho ghi nhật ký sử dụng.
    const blocked = await db.one('SELECT id, code, status FROM equipment WHERE id = $1', [l.equipment_id]);
    if (blocked) {
      flash(req, 'error', `${blocked.code} đang ở trạng thái “${h.labels.status[blocked.status]}” – KHÔNG ĐƯỢC SỬ DỤNG.`);
      return res.redirect(`/equipment/${blocked.id}`);
    }
  }
  res.render('usage/form', { title: 'Bắt đầu sử dụng thiết bị', l, errors: {}, equipment, warnings: usageWarnings(eq) });
});

router.post('/usage', requirePerm('usage.create'), async (req, res) => {
  const l = {
    equipment_id: h.intOrNull(req.body.equipment_id),
    start_local: h.str(req.body.start_local, 20),
    purpose: h.str(req.body.purpose, 300),
    sample_ref: h.str(req.body.sample_ref, 200),
    condition_before: h.oneOf(req.body.condition_before, CONDS, 'ok'),
    notes: h.str(req.body.notes, 3000),
    override_reason: h.str(req.body.override_reason, 300),
  };
  const eq = l.equipment_id ? await db.one('SELECT * FROM equipment WHERE id = $1', [l.equipment_id]) : null;
  const errors = {};
  if (!eq) errors.equipment_id = 'Vui lòng chọn thiết bị.';
  else if (['broken', 'retired'].includes(eq.status)) errors.equipment_id = `Thiết bị đang ở trạng thái “${h.labels.status[eq.status]}”, không được sử dụng.`;
  const startTs = h.localInputToTs(l.start_local);
  if (!startTs) errors.start_local = 'Thời gian bắt đầu không hợp lệ.';
  if (!l.purpose) errors.purpose = 'Vui lòng nhập mục đích / phép thử.';
  const warnings = usageWarnings(eq);
  if (warnings.length && !l.override_reason) errors.override_reason = 'Thiết bị đang có cảnh báo – nhập lý do vẫn sử dụng (hoặc chọn thiết bị khác).';
  if (Object.keys(errors).length) {
    return res.status(400).render('usage/form', { title: 'Bắt đầu sử dụng thiết bị', l, errors, equipment: await myEquipment(req), warnings });
  }
  const r = await db.one(
    `INSERT INTO usage_logs (equipment_id, user_id, start_at, purpose, sample_ref, condition_before, notes, override_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [eq.id, req.user.id, startTs, l.purpose, l.sample_ref, l.condition_before, l.notes, warnings.length ? l.override_reason : null],
  );
  await audit(req, 'create', 'usage', r.id, `${eq.code}: ${l.purpose}${warnings.length ? ` – vẫn sử dụng dù cảnh báo (${warnings.join('; ')}): ${l.override_reason}` : ''}`);
  flash(req, 'success', `Đã ghi nhận bắt đầu sử dụng ${eq.code}. Nhớ bấm “Kết thúc” khi dùng xong.`);
  res.redirect(`/equipment/${eq.id}?tab=usage`);
});

async function loadLog(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one(
    `SELECT l.*, e.code, e.name, u.full_name AS user_name FROM usage_logs l
     JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id WHERE l.id = $1`, [id]);
}

function mayManage(req, l) {
  return l.user_id === req.user.id || can(req.user, 'usage.manage');
}

router.get('/usage/:id/finish', async (req, res, next) => {
  const l = await loadLog(req.params.id);
  if (!l) return next();
  if (!mayManage(req, l)) return res.status(403).render('error', { title: 'Không có quyền', message: 'Chỉ người sử dụng hoặc quản lý thiết bị mới kết thúc được lượt sử dụng này.' });
  if (l.end_at) { flash(req, 'info', 'Lượt sử dụng này đã kết thúc.'); return res.redirect(`/equipment/${l.equipment_id}?tab=usage`); }
  res.render('usage/finish', { title: 'Kết thúc sử dụng', l, errors: {}, endLocal: h.nowLocalInput() });
});

router.post('/usage/:id/finish', async (req, res, next) => {
  const l = await loadLog(req.params.id);
  if (!l) return next();
  if (!mayManage(req, l)) return res.status(403).render('error', { title: 'Không có quyền', message: 'Bạn không có quyền với lượt sử dụng này.' });
  const endLocal = h.str(req.body.end_local, 20);
  const endTs = h.localInputToTs(endLocal);
  const cond = h.oneOf(req.body.condition_after, CONDS, null);
  const extra = h.str(req.body.notes, 3000);
  const errors = {};
  if (!endTs) errors.end_local = 'Thời gian kết thúc không hợp lệ.';
  if (!cond) errors.condition_after = 'Vui lòng chọn tình trạng thiết bị sau khi sử dụng.';
  else if (new Date(endTs) < new Date(l.start_at)) errors.end_local = 'Thời gian kết thúc phải sau thời gian bắt đầu.';
  if (Object.keys(errors).length) return res.status(400).render('usage/finish', { title: 'Kết thúc sử dụng', l, errors, endLocal });
  const notes = [l.notes, extra].filter(Boolean).join('\n');
  await db.query('UPDATE usage_logs SET end_at = $2, condition_after = $3, notes = $4 WHERE id = $1 AND end_at IS NULL', [l.id, endTs, cond, notes || null]);
  await audit(req, 'finish', 'usage', l.id, `${l.code}: ${h.labels.condition[cond]}`);
  if (cond === 'issue') {
    flash(req, 'warning', 'Đã kết thúc sử dụng. Thiết bị có vấn đề — vui lòng mô tả sự cố để quản lý xử lý.');
    return res.redirect(`/maintenance/new?equipment_id=${l.equipment_id}&kind=incident`);
  }
  flash(req, 'success', `Đã kết thúc sử dụng ${l.code}.`);
  res.redirect(`/equipment/${l.equipment_id}?tab=usage`);
});

router.post('/usage/:id/delete', requirePerm('usage.manage'), async (req, res, next) => {
  const l = await loadLog(req.params.id);
  if (!l) return next();
  await db.query('DELETE FROM usage_logs WHERE id = $1', [l.id]);
  await audit(req, 'delete', 'usage', l.id, `${l.code} – ${l.user_name || ''} – ${h.fmtDateTime(l.start_at)}`);
  flash(req, 'success', 'Đã xoá lượt sử dụng.');
  res.redirect('/usage?view=all');
});

module.exports = router;
