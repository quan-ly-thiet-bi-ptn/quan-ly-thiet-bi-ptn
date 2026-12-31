const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit, can } = require('../middleware');

const { canUse } = require('../scope');
const UH = require('../usage-hours');
const { useStatus } = require('../use-status');
const { sendXlsx } = require('../xlsx');
const { usageSheets, exportRange } = require('../usage-report');

const router = express.Router();

// Bật / tắt ở trang Cấu hình. Đang tắt thì chuyển về hồ sơ thiết bị.
router.use('/usage', (req, res, next) => {
  if (res.locals.features && res.locals.features.usage_log) return next();
  flash(req, 'info', 'Nhật ký sử dụng đang tạm ẩn – tình trạng thiết bị xem ở Sổ theo dõi thiết bị (QF 16-03).');
  const id = h.intOrNull(req.query.equipment_id);
  return res.redirect(id ? `/equipment/${id}?tab=logbook` : '/equipment');
});
const CONDS = ['ok', 'issue'];
// Trang quay lại sau khi bấm nút: chỉ nhận các tên có sẵn.
const backUrl = (back, id) => ({ quick: `/thao-tac/${id}`, start: '/thao-tac', list: '/usage', home: '/' })[back] || `/equipment/${id}?tab=usage`;
const FUTURE = 'Thời gian không được ở tương lai.';
const inFuture = (ts) => new Date(ts).getTime() > Date.now() + 60000;

router.get('/usage', async (req, res) => {
  const view = ['active', 'mine', 'all'].includes(req.query.view) ? req.query.view : 'active';
  const q = h.str(req.query.q, 100) || '';
  const from = h.dateOrNull(req.query.from) || '';
  const to = h.dateOrNull(req.query.to) || '';
  const equipmentId = h.intOrNull(req.query.equipment_id), userId = h.intOrNull(req.query.user_id);
  const params = [q, `%${q}%`];
  const where = ["($1 = '' OR e.code ILIKE $2 OR e.name ILIKE $2 OR l.purpose ILIKE $2 OR l.sample_ref ILIKE $2 OR u.full_name ILIKE $2)"];
  if (view === 'active') where.push('l.end_at IS NULL');
  if (view === 'mine') { params.push(req.user.id); where.push(`l.user_id = $${params.length}`); }
  if (equipmentId) { params.push(equipmentId); where.push(`l.equipment_id = $${params.length}`); }
  if (userId) { params.push(userId); where.push(`l.user_id = $${params.length}`); }
  if (from) { params.push(`${from}T00:00:00+07:00`); where.push(`l.start_at >= $${params.length}`); }
  if (to) { params.push(`${to}T23:59:59+07:00`); where.push(`l.start_at <= $${params.length}`); }
  const rows = await db.many(
    `SELECT l.*, e.code, e.name, u.full_name AS user_name, x.full_name AS ended_name FROM usage_logs l
     JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users x ON x.id = l.ended_by
     WHERE ${where.join(' AND ')} ORDER BY l.start_at DESC LIMIT 500`, params);
  // Chỉ liệt kê máy và người đã có trong nhật ký.
  const [equipment, people] = await Promise.all([
    db.many(`SELECT e.id, e.code, e.name FROM equipment e WHERE EXISTS (SELECT 1 FROM usage_logs l WHERE l.equipment_id = e.id) ORDER BY ${h.eqOrder('e')}`),
    db.many('SELECT u.id, u.full_name FROM users u WHERE EXISTS (SELECT 1 FROM usage_logs l WHERE l.user_id = u.id) ORDER BY u.full_name'),
  ]);
  const who = view === 'mine' ? req.user.id : userId;
  const exportQs = new URLSearchParams(Object.entries({ from, to, equipment_id: equipmentId, user_id: who }).filter(([, v]) => v)).toString();
  res.render('usage/list', { title: 'Nhật ký sử dụng', equipment, people, equipmentId, userId, exportQs, fmtSpan: UH.fmtSpan, mayEnd: (l) => mayManage(req, l), view, q, from, to, rows });
});

// Bộ lọc chung của 2 file xuất. Kiểm nghiệm viên đang bị giới hạn chỉ xuất được các máy được cấp.
async function exportFilter(req) {
  const eqId = h.intOrNull(req.query.equipment_id), userId = h.intOrNull(req.query.user_id);
  const eq = eqId ? await db.one('SELECT e.*, r.full_name AS responsible_name FROM equipment e LEFT JOIN users r ON r.id = e.responsible_user_id WHERE e.id = $1', [eqId]) : null;
  const user = userId ? await db.one('SELECT id, full_name FROM users WHERE id = $1', [userId]) : null;
  if ((eqId && !eq) || (userId && !user)) return null;
  const params = [], where = [], add = (sql, v) => { params.push(v); where.push(sql.replace(/\?/g, `$${params.length}`)); };
  if (eq) add('l.equipment_id = ?', eq.id);
  if (user) add('l.user_id = ?', user.id);
  if (req.user.scope) add('l.equipment_id = ANY(?::int[])', [...req.user.scope]);
  return { eq, user, params, where, add, from: h.dateOrNull(req.query.from), to: h.dateOrNull(req.query.to) };
}
const filterText = (f, from, to) => `${from || to ? `từ ${from ? h.fmtDate(from) : 'đầu'} đến ${to ? h.fmtDate(to) : 'nay'}` : 'mọi ngày'}, thiết bị: ${f.eq ? f.eq.code : 'tất cả'}, người sử dụng: ${f.user ? f.user.full_name : 'tất cả'}`;

// Biểu mẫu Excel "Nhật ký sử dụng thiết bị". Không chọn ngày thì lấy tháng hiện tại.
router.get('/usage/export.xlsx', async (req, res, next) => {
  const f = await exportFilter(req);
  if (!f) return next();
  const today = h.todayVN(), { from, to } = exportRange(f.from, f.to, today);
  // Lấy cả lượt bắt đầu trước đó nhưng còn chạy sang khoảng này: trang tổng hợp cần để ra cùng số với trang Giờ hoạt động.
  f.add('COALESCE(l.end_at, l.start_at) >= ?', `${from}T00:00:00+07:00`);
  f.add('l.start_at < ?', `${h.addDays(to, 1)}T00:00:00+07:00`);
  const logs = await db.many(
    `SELECT l.*, e.code, e.name, e.location, u.full_name AS user_name, x.full_name AS ended_name,
       (SELECT a.details FROM audit_log a WHERE a.entity = 'usage' AND a.entity_id = l.id AND a.action = 'create' AND l.override_reason IS NOT NULL ORDER BY a.id DESC LIMIT 1) AS audit_text
     FROM usage_logs l JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users x ON x.id = l.ended_by
     WHERE ${f.where.join(' AND ')} ORDER BY ${h.eqOrder('e')}, l.start_at, l.id`, f.params);
  const sheets = usageSheets({ logs, from, to, eq: f.eq, userName: f.user && f.user.full_name, pr: res.locals.pr, today, limited: !!req.user.scope });
  await audit(req, 'export', 'usage', null, `Excel biểu mẫu: ${filterText(f, from, to)}`);
  const code = f.eq ? `-${f.eq.code.replace(/[^A-Za-z0-9-]+/g, '_')}` : '';
  sendXlsx(res, `nhat-ky-su-dung${code}-${from}-${to}.xlsx`, sheets);
});

router.get('/usage/export.csv', async (req, res, next) => {
  const f = await exportFilter(req);
  if (!f) return next();
  if (f.from) f.add('l.start_at >= ?', `${f.from}T00:00:00+07:00`);
  if (f.to) f.add('l.start_at <= ?', `${f.to}T23:59:59+07:00`);
  const rows = await db.many(
    `SELECT l.*, e.code, e.name, u.full_name AS user_name, x.full_name AS ended_name FROM usage_logs l
     JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users x ON x.id = l.ended_by
     ${f.where.length ? 'WHERE ' + f.where.join(' AND ') : ''} ORDER BY l.start_at`, f.params);
  await audit(req, 'export', 'usage', null, `CSV dữ liệu thô: ${filterText(f, f.from, f.to)}`);
  const lines = [['Mã TB', 'Tên thiết bị', 'Người sử dụng', 'Bắt đầu', 'Kết thúc', 'Số giờ', 'Người kết thúc', 'Mục đích / phép thử', 'Mã mẫu', 'Tình trạng trước', 'Tình trạng sau', 'Ghi chú'].join(',')];
  for (const r of rows) {
    lines.push([r.code, r.name, r.user_name, h.fmtDateTime(r.start_at), h.fmtDateTime(r.end_at), r.end_at ? UH.fmtHours((new Date(r.end_at) - new Date(r.start_at)) / 60000) : '', r.ended_name, r.purpose, r.sample_ref, h.labels.condition[r.condition_before], r.condition_after ? h.labels.condition[r.condition_after] : '', r.notes].map(h.csvCell).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="nhat-ky-su-dung-${h.todayVN()}.csv"`);
  res.send('﻿' + lines.join('\r\n'));
});

// Giờ hoạt động theo máy, theo tháng (phục vụ quản lý năng lượng ISO 50001).
async function hoursOf(year) {
  const now = new Date();
  const logs = await db.many(
    `SELECT l.id, l.equipment_id, l.start_at, l.end_at, e.code, e.name, e.location FROM usage_logs l JOIN equipment e ON e.id = l.equipment_id
     WHERE l.start_at < $2 AND COALESCE(l.end_at, now()) >= $1 ORDER BY ${h.eqOrder('e')}, l.start_at`,
    [`${year}-01-01T00:00:00+07:00`, `${year + 1}-01-01T00:00:00+07:00`]);
  const info = new Map(logs.map((l) => [l.equipment_id, l]));
  const all = UH.yearHours(logs, year, now).map((g) => ({ ...g, code: info.get(g.equipment_id).code, name: info.get(g.equipment_id).name, location: info.get(g.equipment_id).location }));
  return { all, long: logs.filter((l) => !l.end_at && UH.isLong(l, now)) };
}
const yearOf = (v) => { const y = /^20\d{2}$/.test(String(v || '')) ? Number(v) : 0; return y || Number(h.todayVN().slice(0, 4)); };

router.get('/usage/hours', async (req, res) => {
  const today = h.todayVN(), year = yearOf(req.query.year);
  const month = /^([0-9]|1[0-2])$/.test(String(req.query.month || '')) ? Number(req.query.month) : Number(today.slice(5, 7));
  const { all, long } = await hoursOf(year);
  const rows = all.map((g) => ({ ...g, ...UH.pick(g, month) })).filter((r) => r.minutes || r.sessions).sort((a, b) => b.minutes - a.minutes);
  const total = rows.reduce((s, r) => ({ minutes: s.minutes + r.minutes, sessions: s.sessions + r.sessions }), { minutes: 0, sessions: 0 });
  const first = await db.one('SELECT min(start_at) AS t FROM usage_logs');
  const last = Number(today.slice(0, 4)), from = Math.min(year, first && first.t ? Number(h.tsToLocalInput(first.t).slice(0, 4)) : last);
  const years = Array.from({ length: Math.max(last, year) - from + 1 }, (_, i) => Math.max(last, year) - i);
  res.render('usage/hours', { title: 'Giờ hoạt động thiết bị', UH, year, month, years, all, rows, total, long });
});

router.get('/usage/hours.xlsx', async (req, res) => {
  const year = yearOf(req.query.year), { all } = await hoursOf(year), M = [...Array(12).keys()];
  const sum = (g) => { const t = UH.pick(g, 0); return [UH.hours(t.minutes), t.sessions, t.days]; };
  sendXlsx(res, `gio-hoat-dong-thiet-bi-${year}.xlsx`, [{
    name: `Giờ hoạt động ${year}`,
    columns: [{ header: 'Mã TB', width: 14 }, { header: 'Tên thiết bị', width: 36 }, { header: 'Vị trí', width: 20 }, ...M.map((m) => ({ header: `T${m + 1} (giờ)`, width: 10 })), { header: `Cả năm ${year} (giờ)`, width: 18 }, { header: 'Số lượt', width: 10 }, { header: 'Số ngày chạy', width: 13 }],
    rows: all.map((g) => [g.code, g.name, g.location || '', ...g.months.map((m) => UH.hours(m.minutes)), ...sum(g)]),
  }]);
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
// Thêm các lý do KHÔNG SỬ DỤNG lấy từ kết quả kiểm tra (mẫu QC, mẫu chuẩn, mômen…), giống băng đỏ trên hồ sơ.
async function allWarnings(eq) {
  if (!eq) return [];
  const issues = await require('./checks-items').openCheckIssues(eq.id);
  const stop = useStatus({ status: eq.status }, h.todayVN(), { checkIssues: issues }).stop;
  return [...usageWarnings(eq), ...(['broken', 'retired'].includes(eq.status) ? [] : stop)];
}

// Ghi 1 lượt bắt đầu. Mỗi máy chỉ có 1 lượt đang chạy: khoá dòng thiết bị để 2 người bấm cùng lúc không tạo 2 lượt.
const startLog = (eq, userId, startTs, d = {}) => db.tx(async (t) => {
  await t.query('SELECT id FROM equipment WHERE id = $1 FOR UPDATE', [eq.id]);
  const open = (await t.query('SELECT l.id, l.start_at, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.equipment_id = $1 AND l.end_at IS NULL ORDER BY l.start_at LIMIT 1', [eq.id])).rows[0];
  if (open) return { open };
  return (await t.query(
    `INSERT INTO usage_logs (equipment_id, user_id, start_at, purpose, sample_ref, condition_before, notes, override_reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [eq.id, userId, startTs, d.purpose || null, d.sample_ref || null, d.condition_before || 'ok', d.notes || null, d.override_reason || null])).rows[0];
});
const runningText = (eq, o) => `${eq.code} đang chạy từ ${h.fmtDateTime(o.start_at)}, ${o.user_name || 'không rõ'} bấm bắt đầu. Bấm Kết thúc trước rồi mới bắt đầu lượt mới.`;

// Nút Bắt đầu: ghi ngay giờ hiện tại. Máy đang có cảnh báo thì mở biểu mẫu để nhập lý do.
router.post('/usage/start', requirePerm('usage.create'), async (req, res, next) => {
  const id = h.intOrNull(req.body.equipment_id), eq = id ? await db.one('SELECT * FROM equipment WHERE id = $1', [id]) : null;
  if (!eq) return next();
  const back = backUrl(req.body.back, eq.id);
  if (['broken', 'retired'].includes(eq.status)) {
    flash(req, 'error', `${eq.code} đang ở trạng thái “${h.labels.status[eq.status]}” – KHÔNG ĐƯỢC SỬ DỤNG.`);
    return res.redirect(back);
  }
  if ((await allWarnings(eq)).length) return res.redirect(`/usage/new?equipment_id=${eq.id}`);
  const r = await startLog(eq, req.user.id, h.localInputToTs(h.nowLocalInput()));
  if (r.open) { flash(req, 'info', runningText(eq, r.open)); return res.redirect(back); }
  await audit(req, 'create', 'usage', r.id, `${eq.code}: bắt đầu sử dụng`);
  flash(req, 'success', `Đã ghi bắt đầu sử dụng ${eq.code}. Dùng xong nhớ bấm “Kết thúc sử dụng”.`);
  res.redirect(back);
});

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
  res.render('usage/form', { title: 'Bắt đầu sử dụng thiết bị', l, errors: {}, equipment, warnings: await allWarnings(eq) });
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
  else if (inFuture(startTs)) errors.start_local = FUTURE;
  const warnings = await allWarnings(eq);
  if (warnings.length && !l.override_reason) errors.override_reason = 'Thiết bị đang có cảnh báo – nhập lý do vẫn sử dụng (hoặc chọn thiết bị khác).';
  const r = Object.keys(errors).length ? null : await startLog(eq, req.user.id, startTs, { ...l, override_reason: warnings.length ? l.override_reason : null });
  if (r && r.open) errors.equipment_id = runningText(eq, r.open);
  if (Object.keys(errors).length) {
    return res.status(400).render('usage/form', { title: 'Bắt đầu sử dụng thiết bị', l, errors, equipment: await myEquipment(req), warnings });
  }
  await audit(req, 'create', 'usage', r.id, `${eq.code}: ${l.purpose || 'bắt đầu sử dụng'}${warnings.length ? ` – vẫn sử dụng dù cảnh báo (${warnings.join('; ')}): ${l.override_reason}` : ''}`);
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
  // Máy chỉ có 1 lượt đang chạy, nên người dùng sau được kết thúc giúp khi người trước quên bấm.
  return l.user_id === req.user.id || can(req.user, 'usage.manage') || (can(req.user, 'usage.create') && canUse(req.user, l.equipment_id));
}

router.get('/usage/:id/finish', async (req, res, next) => {
  const l = await loadLog(req.params.id);
  if (!l) return next();
  if (!mayManage(req, l)) return res.status(403).render('error', { title: 'Không có quyền', message: 'Thiết bị này không thuộc chỉ tiêu bạn được cấp nên bạn không kết thúc được lượt sử dụng.' });
  if (l.end_at) { flash(req, 'info', 'Lượt sử dụng này đã kết thúc.'); return res.redirect(`/equipment/${l.equipment_id}?tab=usage`); }
  res.render('usage/finish', { title: 'Kết thúc sử dụng', l, errors: {}, endLocal: h.nowLocalInput(), long: UH.isLong(l, new Date()), fmtSpan: UH.fmtSpan });
});

router.post('/usage/:id/finish', async (req, res, next) => {
  const l = await loadLog(req.params.id);
  if (!l) return next();
  if (!mayManage(req, l)) return res.status(403).render('error', { title: 'Không có quyền', message: 'Bạn không có quyền với lượt sử dụng này.' });
  const back = backUrl(req.body.back, l.equipment_id), quick = req.body.quick === '1';
  if (l.end_at) { flash(req, 'info', `Lượt sử dụng này đã kết thúc lúc ${h.fmtDateTime(l.end_at)}.`); return res.redirect(back); }
  const long = UH.isLong(l, new Date());
  if (quick && long) return res.redirect(`/usage/${l.id}/finish`); // chạy quá lâu: hỏi lại giờ kết thúc
  const endLocal = quick ? h.nowLocalInput() : h.str(req.body.end_local, 20);
  const endTs = h.localInputToTs(endLocal);
  const cond = quick ? 'ok' : h.oneOf(req.body.condition_after, CONDS, null);
  const extra = h.str(req.body.notes, 3000);
  const errors = {};
  if (!endTs) errors.end_local = 'Thời gian kết thúc không hợp lệ.';
  if (!cond) errors.condition_after = 'Vui lòng chọn tình trạng thiết bị sau khi sử dụng.';
  if (endTs && inFuture(endTs)) errors.end_local = FUTURE;
  else if (endTs && new Date(endTs) < new Date(l.start_at)) errors.end_local = 'Thời gian kết thúc phải sau thời gian bắt đầu.';
  if (Object.keys(errors).length) return res.status(400).render('usage/finish', { title: 'Kết thúc sử dụng', l, errors, endLocal, long, fmtSpan: UH.fmtSpan });
  const notes = [l.notes, extra].filter(Boolean).join('\n');
  const saved = await db.one('UPDATE usage_logs SET end_at = $2, condition_after = $3, notes = $4, ended_by = $5 WHERE id = $1 AND end_at IS NULL RETURNING id', [l.id, endTs, cond, notes || null, req.user.id]);
  if (!saved) { flash(req, 'info', 'Lượt sử dụng này đã kết thúc.'); return res.redirect(back); }
  const span = UH.fmtSpan(l.start_at, endTs);
  await audit(req, 'finish', 'usage', l.id, `${l.code}: ${h.labels.condition[cond]}, chạy ${span}${l.user_id === req.user.id ? '' : ` (người bắt đầu: ${l.user_name || 'không rõ'})`}`);
  if (cond === 'issue') {
    flash(req, 'warning', 'Đã kết thúc sử dụng. Thiết bị có vấn đề — vui lòng mô tả sự cố để quản lý xử lý.');
    return res.redirect(`/maintenance/new?equipment_id=${l.equipment_id}&kind=incident`);
  }
  flash(req, 'success', `Đã kết thúc sử dụng ${l.code}, máy chạy ${span}.`);
  res.redirect(back);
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
