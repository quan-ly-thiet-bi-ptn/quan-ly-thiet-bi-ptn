// D7.3 – Việc bảo trì theo thiết bị: đánh dấu hằng ngày, ngày không sử dụng máy, danh sách việc, hiệu chuẩn mômen lại.
// Mọi thao tác ghi Nhật ký hệ thống (A8). Nhật ký bảo trì không sửa, không xoá: ghi nhầm thì huỷ có lý do.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const T = require('../maint-tasks');
const C = require('../care');
const P = require('../pressure');
const PS = require('../pressure-store');
const P0 = require('../p0');
const P0S = require('../p0-store');
const { requirePerm, flash, audit, can } = require('../middleware');

const router = express.Router();
const enter = requirePerm('check.create');
const manage = requirePerm('maintenance.write');     // PT.TB
const closeTorque = requirePerm('release.approve');  // Trưởng phòng

const num = (v) => { const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.'); if (!s) return null; const x = Number(s); return Number.isFinite(x) ? x : NaN; };
const loadEq = (id) => (/^\d+$/.test(String(id)) ? db.one('SELECT id, code, name, status FROM equipment WHERE id = $1', [id]) : null);

// Máy đã có chỉ tiêu mômen, tốc độ rôto → đóng yêu cầu qua biên bản QF 16-22, không ghi tay.
const hasTorque = async (id) => (await db.one("SELECT COUNT(DISTINCT CASE WHEN method = 'speed' THEN 1 ELSE 2 END)::int AS n FROM equipment_check_items WHERE equipment_id = $1 AND active AND method IN ('torque', 'torque_sw', 'speed')", [id])).n === 2;

router.get('/care', async (req, res) => {
  res.render('care/index', { title: 'Bảo trì hằng ngày', ...(await C.overview()), T });
});

// ---------- Hiệu chuẩn mômen lại (đặt trước /care/:id) ----------
router.post('/care/torque/:id/close', closeTorque, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const r = await db.one('SELECT r.*, e.code FROM torque_requests r JOIN equipment e ON e.id = r.equipment_id WHERE r.id = $1', [req.params.id]);
  if (!r) return next();
  const back = `/care/${r.equipment_id}#torque`;
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  const date = h.dateOrNull(req.body.cal_date), ref = h.str(req.body.close_ref, 80), note = h.str(req.body.close_note, 500);
  if (r.closed_at) { flash(req, 'info', 'Yêu cầu này đã đóng.'); return res.redirect(back); }
  if (await hasTorque(r.equipment_id)) return stop('Máy này lập biên bản QF 16-22 trên phần mềm. Yêu cầu đóng khi Trưởng phòng duyệt biên bản.');
  if (!date || date > h.todayVN()) return stop('Nhập ngày hiệu chuẩn mômen, không ở tương lai.');
  if (date < String(r.event_date).slice(0, 10)) return stop(`Ngày hiệu chuẩn phải từ ${h.fmtDate(String(r.event_date).slice(0, 10))} trở đi (sau sự kiện).`);
  if (!ref) return stop('Nhập số biên bản QF 16-22.');
  if (req.body.passed !== '1') return stop('Chỉ đóng khi kết quả hiệu chuẩn mômen Đạt. Không đạt thì báo hư (QF 16-07).');
  // Một lần hiệu chuẩn đóng mọi yêu cầu của máy phát sinh trước đó.
  const up = await db.many(`UPDATE torque_requests SET closed_at = now(), closed_by = $2, cal_date = $3, close_ref = $4, close_note = $5
    WHERE equipment_id = $1 AND closed_at IS NULL AND event_date <= $3::date RETURNING id`, [r.equipment_id, req.user.id, date, ref, note]);
  await audit(req, 'approve', 'torque_request', r.id, `${r.code}: đã hiệu chuẩn mômen ngày ${h.fmtDate(date)}, ${ref}, Đạt (đóng ${up.length} yêu cầu)${note ? ` – ${note}` : ''}`);
  flash(req, 'success', `Đã ghi hiệu chuẩn mômen ${r.code}.`);
  res.redirect(back);
});

// ---------- Ngày không sử dụng máy ----------
router.post('/care/idle', enter, async (req, res) => {
  const ids = [...new Set(h.arr(req.body.equipment_ids).map((x) => h.intOrNull(x)).filter(Boolean))];
  const back = req.body.back === 'index' || ids.length !== 1 ? '/care' : `/care/${ids[0]}`;
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  const today = h.todayVN(), cal = await C.calendar();
  const from = h.dateOrNull(req.body.from), to = h.dateOrNull(req.body.to) || from, reason = h.str(req.body.reason, 200);
  const eqs = ids.length ? await db.many('SELECT id, code FROM equipment WHERE id = ANY($1::int[])', [ids]) : [];
  if (!eqs.length) return stop('Chọn ít nhất 1 máy.');
  if (!from || to < from) return stop('Ngày không hợp lệ.');
  if (from < h.addDays(today, -cal.lookback_days) || to > h.addDays(today, 60)) return stop(`Chỉ đánh dấu được từ ${cal.lookback_days} ngày trước đến 60 ngày tới.`);
  let n = 0; const skip = [];
  for (const e of eqs) {
    const added = [];
    for (let d = from; d <= to; d = h.addDays(d, 1)) {
      const used = await db.one(`SELECT 1 AS x FROM maintenance_task_logs WHERE equipment_id = $1 AND log_date = $2::date AND frequency = 'ngay' AND cancelled_at IS NULL
        UNION ALL SELECT 1 FROM pressure_checks WHERE equipment_id = $1 AND check_date = $2::date AND cancelled_at IS NULL
        UNION ALL SELECT 1 FROM p0_daily_checks WHERE equipment_id = $1 AND check_date = $2::date AND cancelled_at IS NULL
        UNION ALL SELECT 1 FROM p0_gauge_checks WHERE equipment_id = $1 AND check_date = $2::date AND cancelled_at IS NULL
        UNION ALL SELECT 1 FROM checks WHERE equipment_id = $1 AND qc_grade IS NOT NULL AND cancelled_at IS NULL AND (performed_at AT TIME ZONE '${h.TZ}')::date = $2::date LIMIT 1`, [e.id, d]);
      if (used) { skip.push(`${e.code} ${h.fmtDate(d).slice(0, 5)}`); continue; }
      const r = await db.one('INSERT INTO equipment_idle_days (equipment_id, idle_date, reason, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id', [e.id, d, reason, req.user.id]);
      if (r) added.push(d);
    }
    n += added.length;
    if (added.length) await audit(req, 'create', 'maintenance_task', e.id, `${e.code}: không sử dụng máy ${h.fmtDate(added[0])}${added.length > 1 ? ` – ${h.fmtDate(added[added.length - 1])} (${added.length} ngày)` : ''}${reason ? ` – ${reason}` : ''}`);
  }
  flash(req, skip.length ? 'warning' : 'success', `Đã đánh dấu ${n} ngày không sử dụng máy.${skip.length ? ` Bỏ qua vì đã có số liệu: ${skip.slice(0, 8).join(', ')}.` : ''}`);
  res.redirect(back);
});
router.post('/care/:id/idle/remove', enter, async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const d = h.dateOrNull(req.body.date);
  const r = d && await db.one('DELETE FROM equipment_idle_days WHERE equipment_id = $1 AND idle_date = $2 RETURNING id, reason', [e.id, d]);
  if (r) { await audit(req, 'delete', 'maintenance_task', e.id, `${e.code}: bỏ đánh dấu không sử dụng máy ngày ${h.fmtDate(d)}${r.reason ? ` (${r.reason})` : ''}`); flash(req, 'success', `Đã bỏ đánh dấu ngày ${h.fmtDate(d)}.`); }
  res.redirect(`/care/${e.id}${d && d <= h.todayVN() ? `?date=${d}` : ''}`);
});

// ---------- Danh sách việc của máy ----------
function readTask(body) {
  const t = { name: h.str(body.name, 160), frequency: h.oneOf(body.frequency, Object.keys(T.FREQ), null), input_kind: h.oneOf(body.input_kind, Object.keys(T.KIND), 'tick'), unit: h.str(body.unit, 20), seq: h.intOrNull(body.seq) || 1,
    needs_torque_cal: body.needs_torque_cal === '1', start_date: h.dateOrNull(body.start_date), last_done_date: h.dateOrNull(body.last_done_date), active: body.active === '1' };
  if (t.input_kind === 'tick') t.unit = null;
  const errors = [];
  if (!t.name) errors.push('Nhập tên việc');
  if (!t.frequency) errors.push('Chọn tần suất');
  if (!t.start_date) errors.push('Nhập ngày bắt đầu theo dõi');
  if (t.last_done_date && t.last_done_date > h.todayVN()) errors.push('Lần làm gần nhất không được ở tương lai');
  return { t, errors };
}
const TASK_COLS = ['name', 'frequency', 'input_kind', 'unit', 'seq', 'needs_torque_cal', 'start_date', 'last_done_date', 'active'];
const taskText = (t) => `${t.name} – ${T.FREQ[t.frequency]}${t.input_kind === 'so' ? `, nhập số${t.unit ? ` (${t.unit})` : ''}` : ''}${t.needs_torque_cal ? ', hiệu chuẩn mômen lại' : ''}${t.last_done_date ? `, lần gần nhất ${h.fmtDate(t.last_done_date)}` : ''}${t.active ? '' : ', NGỪNG DÙNG'}`;

async function renderTasks(res, status, e, form, error) {
  const [tasks, others, next] = await Promise.all([
    db.many('SELECT t.*, (SELECT COUNT(*)::int FROM maintenance_task_logs l WHERE l.task_id = t.id) AS n_logs FROM maintenance_tasks t WHERE t.equipment_id = $1 ORDER BY t.active DESC, t.seq, t.id', [e.id]),
    db.many(`SELECT e.id, e.code, e.name FROM equipment e WHERE e.id <> $1 AND EXISTS (SELECT 1 FROM maintenance_tasks t WHERE t.equipment_id = e.id AND t.active) ORDER BY ${h.eqOrder('e')}`, [e.id]),
    db.one('SELECT COALESCE(MAX(seq), 0)::int + 1 AS s FROM maintenance_tasks WHERE equipment_id = $1', [e.id]),
  ]);
  res.status(status).render('care/tasks', { title: `Việc bảo trì – ${e.code}`, e, tasks: tasks.map(C.fixTask), others, error, form: form || { frequency: 'ngay', input_kind: 'tick', seq: next.s, start_date: h.todayVN(), active: true }, T });
}
router.get('/care/:id/tasks', manage, async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const edit = h.intOrNull(req.query.edit);
  const t = edit ? await db.one('SELECT t.*, (SELECT COUNT(*)::int FROM maintenance_task_logs l WHERE l.task_id = t.id) AS n_logs FROM maintenance_tasks t WHERE t.id = $1 AND t.equipment_id = $2', [edit, e.id]) : null;
  await renderTasks(res, 200, e, t && C.fixTask(t));
});
router.post('/care/:id/tasks', manage, async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const id = h.intOrNull(req.body.task_id);
  const old = id ? await db.one('SELECT t.*, (SELECT COUNT(*)::int FROM maintenance_task_logs l WHERE l.task_id = t.id) AS n_logs FROM maintenance_tasks t WHERE t.id = $1 AND t.equipment_id = $2', [id, e.id]) : null;
  if (id && !old) return next();
  const { t, errors } = readTask(req.body);
  if (old && old.n_logs && (t.frequency !== old.frequency || t.input_kind !== old.input_kind)) errors.push('Việc đã có nhật ký: không đổi được tần suất và kiểu nhập. Hãy ngừng dùng rồi tạo việc mới');
  if (old && old.special && (t.frequency !== old.frequency || t.input_kind !== old.input_kind || t.unit !== old.unit)) errors.push('Điểm 0, hiệu chuẩn khe hở của máy P0: không đổi được tần suất, kiểu nhập và đơn vị');
  if (errors.length) return renderTasks(res, 400, e, { ...t, id, n_logs: old ? old.n_logs : 0, special: old && old.special }, errors.join('; ') + '.');
  const vals = TASK_COLS.map((c) => t[c]);
  if (old) await db.query(`UPDATE maintenance_tasks SET ${TASK_COLS.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [old.id, ...vals]);
  const r = old || await db.one(`INSERT INTO maintenance_tasks (equipment_id, created_by, ${TASK_COLS.join(', ')}) VALUES ($1, $2, ${TASK_COLS.map((_, i) => `$${i + 3}`).join(', ')}) RETURNING id`, [e.id, req.user.id, ...vals]);
  await audit(req, old ? 'update' : 'create', 'maintenance_task', r.id, `${e.code}: ${old ? `${taskText(C.fixTask(old))} → ` : ''}${taskText(t)}`);
  flash(req, 'success', 'Đã lưu việc bảo trì.');
  res.redirect(`/care/${e.id}/tasks`);
});
router.post('/care/:id/tasks/:taskId/delete', manage, async (req, res, next) => {
  const e = await loadEq(req.params.id), id = h.intOrNull(req.params.taskId);
  const t = e && id && await db.one('SELECT * FROM maintenance_tasks WHERE id = $1 AND equipment_id = $2', [id, e.id]);
  if (!t) return next();
  const r = await db.one('DELETE FROM maintenance_tasks t WHERE id = $1 AND special IS NULL AND NOT EXISTS (SELECT 1 FROM maintenance_task_logs l WHERE l.task_id = t.id) RETURNING id', [t.id]);
  if (r) await audit(req, 'delete', 'maintenance_task', t.id, `${e.code}: ${taskText(C.fixTask(t))}`);
  flash(req, r ? 'success' : 'error', r ? 'Đã xoá việc.' : t.special ? 'Việc này gắn với kiểm tra hằng ngày của máy P0 nên không xoá được. Hãy bỏ chọn "Đang dùng".' : 'Việc đã có nhật ký nên không xoá được. Hãy bỏ chọn "Đang dùng".');
  res.redirect(`/care/${e.id}/tasks`);
});
router.post('/care/:id/tasks/copy', manage, async (req, res, next) => {
  const e = await loadEq(req.params.id), src = await loadEq(h.intOrNull(req.body.from_id) || 0);
  if (!e || !src) return next();
  const rows = await db.many( // việc riêng của máy P0 chỉ chép sang máy P0
    `INSERT INTO maintenance_tasks (equipment_id, name, frequency, input_kind, unit, seq, needs_torque_cal, special, start_date, created_by)
     SELECT $1, s.name, s.frequency, s.input_kind, s.unit, s.seq, s.needs_torque_cal, s.special, $3, $4 FROM maintenance_tasks s
     WHERE s.equipment_id = $2 AND s.active AND (s.special IS NULL OR $5::boolean) AND NOT EXISTS (SELECT 1 FROM maintenance_tasks x WHERE x.equipment_id = $1 AND (lower(x.name) = lower(s.name) OR x.special = s.special)) RETURNING id`, [e.id, src.id, h.todayVN(), req.user.id, await P0S.isP0(e.id)]);
  if (rows.length) await audit(req, 'create', 'maintenance_task', e.id, `${e.code}: chép ${rows.length} việc bảo trì từ ${src.code}`);
  flash(req, 'success', `Đã chép ${rows.length} việc từ ${src.code}. Việc trùng tên được bỏ qua.`);
  res.redirect(`/care/${e.id}/tasks`);
});

// ---------- Đánh dấu việc trong ngày ----------
async function renderDay(req, res, status, e, date, form = {}, error = null) {
  const d = await C.load([e.id]);
  const [logs, idle, recent, torque, qc] = await Promise.all([
    db.many('SELECT l.*, u.full_name AS by FROM maintenance_task_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.equipment_id = $1 AND l.log_date = $2 AND l.cancelled_at IS NULL', [e.id, date]),
    db.many("SELECT idle_date::text AS date, reason FROM equipment_idle_days WHERE equipment_id = $1 AND idle_date >= $2::date ORDER BY idle_date", [e.id, h.addDays(d.today, -d.cal.lookback_days)]),
    db.many(`SELECT l.*, u.full_name AS by, c.full_name AS cancelled_by_name FROM maintenance_task_logs l LEFT JOIN users u ON u.id = l.user_id LEFT JOIN users c ON c.id = l.cancelled_by
             WHERE l.equipment_id = $1 AND (l.frequency <> 'ngay' OR l.status = 'abnormal' OR l.cancelled_at IS NOT NULL) ORDER BY l.log_date DESC, l.id DESC LIMIT 30`, [e.id]),
    C.torqueOf(e.id), db.one("SELECT id FROM equipment_check_items WHERE equipment_id = $1 AND method = 'xchart' AND active ORDER BY seq LIMIT 1", [e.id]),
  ]);
  const press = await pressureDay(e.id, date), trend = (await PS.trends([e.id]))[0] || null;
  const p0 = await P0S.isP0(e.id) ? { ...(await P0S.dayState(e.id, date)), trend: (await P0S.trends([e.id]))[0] || null } : null;
  const logBy = new Map(logs.map((l) => [l.task_id, C.fixLog(l)]));
  res.status(status).render('care/show', { title: `Bảo trì – ${e.code}`, e, date, ...d, tasks: d.tasks.filter((t) => !t.pressure && !t.special), pTasks: d.tasks.filter((t) => t.pressure || t.special), press, trend, P, p0, P0, logBy, idle, idleDay: idle.find((x) => x.date === date) || null, recent: recent.map(C.fixLog), torque, qc, viaForm: await hasTorque(e.id), preset: require('../d7-seed').hasPreset(e.code), form, error, T, C });
}
// Ô áp suất của 1 ngày: [{ position, label, unit, …giới hạn, first, after, state }]; rỗng = máy không theo dõi áp suất.
async function pressureDay(equipmentId, date) {
  const limits = await PS.limits([equipmentId]);
  if (!limits.length) return { limits, have: new Map(), rows: [] };
  const list = await PS.checks([equipmentId], date, date), have = P.group(list);
  return { limits, have, rows: Object.keys(P.POS).map((position) => {
    const l = P.limitAt(limits, position, date), g = have.get(`${date}|${position}`) || { first: null, after: null, state: 'none' };
    return l || g.first ? { position, label: `Áp suất ${P.POS[position]}`, l: g.first || l, first: g.first, after: g.after, state: g.state } : null;
  }).filter(Boolean) };
}
// Điểm 0, hiệu chuẩn khe hở của máy P0: mỗi lần lưu thêm 1 lần ghi. → { rows, errors, seen }
async function readP0(e, date, body) {
  const out = { rows: [], errors: [], seen: h.intOrNull(body.p0_seen) || 0 }, z = num(body.p0_zero), gap = h.str(body.p0_gap, 5), note = h.str(body.p0_note, 500);
  if ((z === null && !gap) || !(await P0S.isP0(e.id))) return out;
  const s = await P0S.dayState(e.id, date);
  if (z !== null && s.hasZero) {
    if (!(Math.abs(z) <= 100) || Math.abs(z * 10 - Math.round(z * 10)) > 1e-6) out.errors.push('Điểm 0: nhập số có 1 chữ số lẻ, ví dụ 0,0');
    else out.rows.push({ kind: 'zero', value: z, result: null, note });
  }
  if (gap && s.hasGap) { if (Object.hasOwn(P0.GAP, gap)) out.rows.push({ kind: 'gap', value: null, result: gap, note }); else out.errors.push('Hiệu chuẩn khe hở: chọn Hoàn tất hoặc mã lỗi'); }
  if (out.rows.length && s.seen !== out.seen) out.errors.push('Điểm 0 hoặc hiệu chuẩn khe hở vừa có lần ghi mới. Xem lại rồi lưu nếu vẫn cần ghi thêm');
  return out;
}
const minDate = (req, cal) => h.addDays(h.todayVN(), can(req.user, 'maintenance.write') ? -366 : -cal.lookback_days);
router.get('/care/:id', async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const today = h.todayVN(), d = h.dateOrNull(req.query.date);
  await renderDay(req, res, 200, e, d && d <= today && d >= minDate(req, await C.calendar()) ? d : today);
});
router.post('/care/:id', enter, async (req, res, next) => {
  const e = await loadEq(req.params.id);
  if (!e) return next();
  const today = h.todayVN(), cal = await C.calendar(), date = h.dateOrNull(req.body.date);
  if (!date || date > today || date < minDate(req, cal)) { flash(req, 'error', `Chỉ ghi được cho hôm nay và ${cal.lookback_days} ngày trước.`); return res.redirect(`/care/${e.id}`); }
  if (e.status === 'retired') { flash(req, 'error', 'Thiết bị đã ngưng sử dụng.'); return res.redirect(`/care/${e.id}`); }
  const tasks = (await db.many('SELECT * FROM maintenance_tasks WHERE equipment_id = $1 AND active ORDER BY seq, id', [e.id])).map(C.fixTask).filter((t) => !t.special);
  const idle = await db.one('SELECT 1 AS x FROM equipment_idle_days WHERE equipment_id = $1 AND idle_date = $2', [e.id, date]);
  const rows = [], errors = [];
  for (const t of tasks) {
    const st = h.oneOf(req.body[`st_${t.id}`], ['ok', 'abnormal'], ''), raw = req.body[`v_${t.id}`], note = h.str(req.body[`n_${t.id}`], 500);
    const value = t.input_kind === 'so' ? num(raw) : null;
    if (!st && value === null && !note) continue;
    if (Number.isNaN(value)) { errors.push(`${t.name}: không phải số`); continue; }
    const status = st || (value !== null ? 'ok' : '');
    if (!status) { errors.push(`${t.name}: có ghi chú nhưng chưa chọn Bình thường hoặc Bất thường`); continue; }
    if (t.input_kind === 'so' && value === null && status === 'ok') { errors.push(`${t.name}: nhập giá trị`); continue; }
    if (status === 'abnormal' && !note) { errors.push(`${t.name}: bất thường thì phải ghi mô tả`); continue; }
    if (idle && t.frequency === 'ngay') { errors.push(`Ngày ${h.fmtDate(date)} đang đánh dấu "không sử dụng máy". Bỏ đánh dấu trước khi ghi việc hằng ngày`); break; }
    rows.push({ t, status, value, note });
  }
  const pd = await pressureDay(e.id, date);
  const pf = P.readForm({ limits: pd.limits, date, have: pd.have, field: (k) => h.str(req.body[k], 500) });
  errors.unshift(...pf.errors);
  if (pf.rows.length && idle && !errors.some((x) => x.includes('không sử dụng máy'))) errors.push(`Ngày ${h.fmtDate(date)} đang đánh dấu "không sử dụng máy". Bỏ đánh dấu trước khi ghi áp suất`);
  const zf = await readP0(e, date, req.body);
  errors.unshift(...zf.errors);
  if (zf.rows.length && idle && !errors.some((x) => x.includes('không sử dụng máy'))) errors.push(`Ngày ${h.fmtDate(date)} đang đánh dấu "không sử dụng máy". Bỏ đánh dấu trước khi ghi`);
  if (errors.length) return renderDay(req, res, 400, e, date, req.body, errors.join('; ') + '.');
  if (!rows.length && !pf.rows.length && !zf.rows.length) return renderDay(req, res, 400, e, date, req.body, 'Chưa chọn việc nào.');
  const saved = [], dup = [];
  let ps, late = false;
  await db.tx(async (tx) => {
    if (zf.rows.length) {
      await tx.query('SELECT id FROM equipment WHERE id = $1 FOR UPDATE', [e.id]);
      late = (await tx.query('SELECT COUNT(*)::int AS n FROM p0_daily_checks WHERE equipment_id = $1 AND check_date = $2::date AND cancelled_at IS NULL', [e.id, date])).rows[0].n !== zf.seen; // bấm Lưu 2 lần
      if (!late) for (const r of zf.rows) await tx.query('INSERT INTO p0_daily_checks (equipment_id, check_date, kind, value, result, note, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7)', [e.id, date, r.kind, r.value, r.result, r.note, req.user.id]);
    }
    ps = await PS.save(tx, { equipmentId: e.id, date, rows: pf.rows, userId: req.user.id });
    for (const r of rows) {
      const x = await tx.query(
        `INSERT INTO maintenance_task_logs (task_id, equipment_id, log_date, value, status, note, task_name, frequency, unit, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (task_id, log_date) WHERE cancelled_at IS NULL DO NOTHING RETURNING id`, [r.t.id, e.id, date, r.value, r.status, r.note, r.t.name, r.t.frequency, r.t.unit, req.user.id]);
      if (x.rows.length) saved.push({ ...r, id: x.rows[0].id }); else dup.push(r.t.name);
    }
  });
  if (saved.length) await audit(req, 'create', 'maintenance_task', e.id, `${e.code} – bảo trì ngày ${h.fmtDate(date)}: ${saved.map((r) => `${r.t.name}${r.value !== null ? ` ${h.fmtNum(r.value)} ${r.t.unit || ''}`.trimEnd() : ''}: ${h.labels.condition[r.status === 'ok' ? 'ok' : 'issue']}${r.note ? ` (${r.note})` : ''}`).join('; ')}`.slice(0, 2000));
  if (ps.saved.length) await audit(req, 'create', 'pressure', e.id, `${e.code} – áp suất ngày ${h.fmtDate(date)}: ${ps.saved.map((r) => `${P.POS[r.position]}${r.is_after_adjust ? ' sau khi chỉnh' : ''} ${P.fv(r.value, r.unit)} ${r.unit} (Đạt ${P.range(r)}): ${r.result === 'pass' ? 'Đạt' : r.is_after_adjust ? 'Không đạt' : 'Cảnh báo'}${r.note ? ` – ${r.note}` : ''}`).join('; ')}`.slice(0, 2000));
  const now = ps.saved.length ? (await pressureDay(e.id, date)).rows.filter((x) => ps.saved.some((r) => r.position === x.position)) : [];
  const pBad = now.filter((x) => x.state === 'fail'), pWait = now.filter((x) => x.state === 'adjust');
  if (late) zf.rows = [];
  if (zf.rows.length) await audit(req, 'create', 'p0_daily', e.id, `${e.code} – kiểm tra máy P0 ngày ${h.fmtDate(date)}: ${zf.rows.map((r) => (r.kind === 'zero' ? `điểm 0 = ${P0.fx(r.value)}` : `hiệu chuẩn khe hở: ${P0.GAP[r.result]}`)).join('; ')}${zf.rows[0].note ? ` – ${zf.rows[0].note}` : ''}`);
  const zs = zf.rows.length ? await P0S.dayState(e.id, date) : null;
  const tq = [];
  for (const r of saved.filter((x) => x.t.needs_torque_cal)) if (await C.requestTorque(req, { equipmentId: e.id, source: 'task', sourceId: r.id, eventDate: date, reason: r.t.name })) tq.push(r.t.name);
  const bad = saved.filter((r) => r.status === 'abnormal');
  const parts = [];
  if (zs) {
    if (zf.rows.some((r) => r.kind === 'zero')) parts.push(`Điểm 0 = ${P0.fx(zs.zeroValue)}: ${P0.ZERO_STATE[zs.zero]}.`);
    if (zf.rows.some((r) => r.kind === 'gap')) parts.push(`Hiệu chuẩn khe hở: ${P0.GAP_STATE[zs.gap]}.`);
  }
  const zBad = zs && (zs.zero === 'bad' || zs.gap === 'fail'), zWait = zs && zs.gap === 'retry';
  if (saved.length || (!ps.saved.length && !zs)) parts.push(`Đã lưu ${saved.length} việc của ${e.code}.`);
  if (ps.saved.length) parts.push(`Đã lưu áp suất ${now.map((x) => `${P.POS[x.position]} ${P.cellText(x.first, x.after)} ${x.first.unit}: ${P.STATE[x.state]}`).join('; ')}.`);
  if (pBad.length) parts.push(P.FAIL_HINT);
  pWait.forEach((x) => parts.push(P.warnText(x.position, x.first.value, x.first)));
  dup.push(...ps.dup.map((r) => `Áp suất ${P.POS[r.position]}${r.is_after_adjust ? ' sau khi chỉnh' : ''}`));
  if (dup.length) parts.push(`Đã có người ghi trước: ${dup.join(', ')}.`);
  if (tq.length) parts.push(`${tq.join(', ')} → phải hiệu chuẩn mômen (QF 16-22), hạn ${h.fmtDate(date)}.`);
  if (bad.length) parts.push(`Bất thường: ${bad.map((r) => r.t.name).join(', ')}. Cân nhắc lập phiếu báo hư (QF 16-07) ở mục "Nhật ký gần đây".`);
  flash(req, pBad.length || zBad ? 'error' : zWait || bad.length || tq.length || dup.length || pWait.length ? 'warning' : 'success', parts.join(' '));
  res.redirect(`/care/${e.id}${date === today ? '' : `?date=${date}`}`);
});
// Huỷ lần ghi điểm 0 / hiệu chuẩn khe hở nhầm (cùng quy tắc với áp suất, việc bảo trì).
router.post('/care/p0/:id/cancel', enter, async (req, res, next) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return next();
  const row = await db.one('SELECT c.*, e.code FROM p0_daily_checks c JOIN equipment e ON e.id = c.equipment_id WHERE c.id = $1', [req.params.id]);
  if (!row) return next();
  const l = P0S.fixDaily(row), back = `/care/${l.equipment_id}?date=${l.check_date}`, reason = h.str(req.body.reason, 500);
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  if (l.cancelled_at) return stop('Lần ghi này đã huỷ.');
  if (!can(req.user, 'maintenance.write') && !(l.user_id === req.user.id && h.tsToLocalInput(l.created_at).slice(0, 10) === h.todayVN())) return stop('Chỉ người ghi (trong ngày) hoặc PT.TB được huỷ.');
  if (!reason) return stop('Ghi lý do huỷ.');
  await db.query('UPDATE p0_daily_checks SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL', [l.id, req.user.id, reason]);
  await audit(req, 'update', 'p0_daily', l.equipment_id, `${l.code}: HUỶ ${l.kind === 'zero' ? `điểm 0 = ${P0.fx(l.value)}` : `hiệu chuẩn khe hở: ${P0.GAP[l.result]}`} ngày ${h.fmtDate(l.check_date)} – ${reason}`);
  flash(req, 'success', 'Đã huỷ. Có thể ghi lại.');
  res.redirect(back);
});
// Huỷ giá trị áp suất ghi nhầm (cùng quy tắc). Huỷ lần đọc đầu thì huỷ luôn giá trị sau khi chỉnh.
router.post('/care/pressure/:id/cancel', enter, async (req, res, next) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return next();
  const row = await db.one('SELECT c.*, e.code FROM pressure_checks c JOIN equipment e ON e.id = c.equipment_id WHERE c.id = $1', [req.params.id]);
  if (!row) return next();
  const l = PS.fixCheck(row), back = `/care/${l.equipment_id}?date=${l.check_date}`, reason = h.str(req.body.reason, 500);
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  if (l.cancelled_at) return stop('Giá trị này đã huỷ.');
  if (!can(req.user, 'maintenance.write') && !(l.user_id === req.user.id && h.tsToLocalInput(l.created_at).slice(0, 10) === h.todayVN())) return stop('Chỉ người ghi (trong ngày) hoặc PT.TB được huỷ.');
  if (!reason) return stop('Ghi lý do huỷ.');
  const off = await db.many(`UPDATE pressure_checks SET cancelled_by = $4, cancelled_at = now(), cancel_reason = $5
    WHERE equipment_id = $1 AND check_date = $2::date AND position = $3 AND cancelled_at IS NULL AND (id = $6 OR NOT $7::boolean) RETURNING value, unit, is_after_adjust`, [l.equipment_id, l.check_date, l.position, req.user.id, reason, l.id, l.is_after_adjust]);
  await audit(req, 'update', 'pressure', l.equipment_id, `${l.code}: HUỶ áp suất ${P.POS[l.position]} ngày ${h.fmtDate(l.check_date)} (${off.map((x) => `${P.fv(x.value, x.unit)} ${x.unit}${x.is_after_adjust ? ' sau khi chỉnh' : ''}`).join(', ')}) – ${reason}`);
  flash(req, 'success', 'Đã huỷ. Có thể ghi lại.');
  res.redirect(back);
});
// Huỷ dòng ghi nhầm: người ghi (trong ngày ghi) hoặc PT.TB.
router.post('/care/logs/:id/cancel', enter, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const l = await db.one('SELECT l.*, e.code FROM maintenance_task_logs l JOIN equipment e ON e.id = l.equipment_id WHERE l.id = $1', [req.params.id]);
  if (!l) return next();
  const d = String(l.log_date).slice(0, 10), back = `/care/${l.equipment_id}?date=${d}`, reason = h.str(req.body.reason, 500);
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  if (l.cancelled_at) return stop('Dòng này đã huỷ.');
  if (!can(req.user, 'maintenance.write') && !(l.user_id === req.user.id && h.tsToLocalInput(l.created_at).slice(0, 10) === h.todayVN())) return stop('Chỉ người ghi (trong ngày) hoặc PT.TB được huỷ.');
  if (!reason) return stop('Ghi lý do huỷ.');
  await db.query('UPDATE maintenance_task_logs SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL', [l.id, req.user.id, reason]);
  await C.withdrawTorque(req, 'task', l.id, `Dòng bảo trì bị huỷ: ${reason}`);
  await audit(req, 'update', 'maintenance_task', l.task_id, `${l.code}: HUỶ dòng bảo trì "${l.task_name}" ngày ${h.fmtDate(d)} – ${reason}`);
  flash(req, 'success', 'Đã huỷ. Có thể ghi lại.');
  res.redirect(back);
});

module.exports = router;
