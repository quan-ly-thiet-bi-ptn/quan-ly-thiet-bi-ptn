// D7.3 – Dữ liệu việc bảo trì: đọc lịch, ghi yêu cầu hiệu chuẩn mômen, tổng hợp việc chưa làm. Phép tính ở src/maint-tasks.js.
const db = require('./db');
const h = require('./helpers');
const T = require('./maint-tasks');
const { getSetting } = require('./settings');
const { audit } = require('./middleware');

const day = (d) => (d ? String(d).slice(0, 10) : null);
const nowVN = () => { const s = h.nowLocalInput(); return { today: s.slice(0, 10), hour: Number(s.slice(11, 13)) }; };
const calendar = () => getSetting('work_calendar');
const RUNNING = ['in_use', 'standby']; // máy hỏng / đang sửa / đi hiệu chuẩn thì không nhắc việc hằng ngày

const fixTask = (t) => ({ ...t, start_date: day(t.start_date), last_done_date: day(t.last_done_date) });
const fixLog = (l) => ({ ...l, log_date: day(l.log_date), value: l.value === null ? null : Number(l.value) });

// Trạng thái mọi việc của các máy. eqIds rỗng = tất cả.
async function load(eqIds = null) {
  const { today, hour } = nowVN();
  const cal = await calendar();
  const tasks = (await db.many(
    `SELECT t.*, e.code, e.name AS eq_name, e.status AS eq_status FROM maintenance_tasks t JOIN equipment e ON e.id = t.equipment_id
     WHERE t.active AND e.status <> 'retired' AND ($1::int[] IS NULL OR e.id = ANY($1)) ORDER BY ${h.eqOrder('e')}, t.seq, t.id`, [eqIds])).map(fixTask);
  const from = h.addDays(today, -cal.lookback_days);
  const press = await require('./pressure-store').dailyTasks(eqIds, from, today);
  if (!tasks.length && !press.length) return { today, hour, cal, tasks };
  const ids = tasks.map((t) => t.id), eqs = [...new Set([...tasks, ...press].map((t) => t.equipment_id))];
  const p0Eqs = [...new Set(tasks.filter((t) => t.special).map((t) => t.equipment_id))];
  const [logs, last, idle, p0] = await Promise.all([
    db.many('SELECT task_id, log_date FROM maintenance_task_logs WHERE task_id = ANY($1::int[]) AND cancelled_at IS NULL AND log_date >= $2::date', [ids, from]),
    db.many('SELECT task_id, MAX(log_date) AS log_date FROM maintenance_task_logs WHERE task_id = ANY($1::int[]) AND cancelled_at IS NULL AND log_date <= $2::date GROUP BY task_id', [ids, today]),
    db.many('SELECT equipment_id, idle_date FROM equipment_idle_days WHERE equipment_id = ANY($1::int[]) AND idle_date >= $2::date', [eqs, from]),
    p0Eqs.length ? require('./p0-store').doneDates(p0Eqs, from, today) : new Map(), // máy P0: điểm 0, hiệu chuẩn khe hở nhập ở khối riêng
  ]);
  const dates = new Map(ids.map((i) => [i, new Set()]));
  [...logs, ...last].forEach((l) => dates.get(l.task_id).add(day(l.log_date)));
  // Áp suất của máy nào đứng đầu nhóm việc của máy đó; thứ tự máy như cũ.
  if (press.length) {
    const order = (await db.many(`SELECT e.id FROM equipment e WHERE e.id = ANY($1::int[]) ORDER BY ${h.eqOrder('e')}`, [eqs])).map((e) => e.id);
    const all = order.flatMap((id) => [...press, ...tasks].filter((t) => t.equipment_id === id));
    tasks.splice(0, tasks.length, ...all);
  }
  const idleBy = new Map();
  idle.forEach((x) => { if (!idleBy.has(x.equipment_id)) idleBy.set(x.equipment_id, new Set()); idleBy.get(x.equipment_id).add(day(x.idle_date)); });
  tasks.forEach((t) => {
    t.st = T.taskState(t, { today, hour, cal, idle: idleBy.get(t.equipment_id), dates: t.pressure ? t.dates : t.special ? p0.get(`${t.equipment_id}|${t.special}`) || new Set() : dates.get(t.id) });
    t.idleToday = !!(idleBy.get(t.equipment_id) && idleBy.get(t.equipment_id).has(today));
    t.running = RUNNING.includes(t.eq_status);
  });
  return { today, hour, cal, tasks };
}

const lateText = (t) => (t.frequency === 'ngay' ? `${t.st.missing.length} ngày: ${t.st.missing.map((d) => h.fmtDate(d).slice(0, 5)).join(', ')}` : `hạn ${h.fmtDate(t.st.due)}`);

// machines: từng máy (số việc hôm nay, quá hạn); late: danh sách việc chưa làm / quá hạn; torque: yêu cầu hiệu chuẩn mômen còn mở.
async function overview() {
  const d = await load();
  const machines = [];
  for (const t of d.tasks) {
    let m = machines[machines.length - 1];
    if (!m || m.id !== t.equipment_id) { m = { id: t.equipment_id, code: t.code, name: t.eq_name, status: t.eq_status, running: t.running, idle: t.idleToday, todo: 0, overdue: 0, unknown: 0, total: 0 }; machines.push(m); }
    m.total += 1;
    if (t.running && t.st.state === 'todo') m.todo += 1;
    if (t.running && t.st.state === 'overdue') m.overdue += 1;
    if (t.st.state === 'unknown') m.unknown += 1;
  }
  const late = d.tasks.filter((t) => t.running && t.st.state === 'overdue').map((t) => ({ equipment_id: t.equipment_id, code: t.code, name: t.eq_name, task: t.name, freq: T.FREQ[t.frequency], detail: lateText(t) }));
  return { today: d.today, cal: d.cal, machines, late, torque: await openTorque() };
}

// ---------- Hiệu chuẩn mômen lại (QF 16-22) ----------
const TQ = `SELECT r.*, e.code, e.name AS eq_name, u.full_name AS created_by_name, c.full_name AS closed_by_name FROM torque_requests r
  JOIN equipment e ON e.id = r.equipment_id LEFT JOIN users u ON u.id = r.created_by LEFT JOIN users c ON c.id = r.closed_by`;
const fixTq = (r) => ({ ...r, due_date: day(r.due_date), event_date: day(r.event_date), cal_date: day(r.cal_date) });
const openTorque = async () => (await db.many(`${TQ} WHERE r.closed_at IS NULL AND e.status <> 'retired' ORDER BY r.due_date, r.id`)).map(fixTq);
const torqueOf = async (equipmentId) => (await db.many(`${TQ} WHERE r.equipment_id = $1 ORDER BY r.id DESC LIMIT 100`, [equipmentId])).map(fixTq);

// Map(equipment_id → { kind: 'torque', due, level, reasons }) cho băng trạng thái.
async function torqueIssues(ids) {
  const rows = (await db.many('SELECT equipment_id, due_date, reason FROM torque_requests WHERE closed_at IS NULL AND equipment_id = ANY($1::int[]) ORDER BY due_date, id', [ids])).map((r) => ({ ...r, due_date: day(r.due_date) }));
  const by = new Map();
  rows.forEach((r) => { if (!by.has(r.equipment_id)) by.set(r.equipment_id, []); by.get(r.equipment_id).push(r); });
  const today = h.todayVN();
  return new Map([...by].map(([id, rs]) => [id, { kind: 'torque', ...T.torqueState(rs, today) }]));
}

// Chỉ máy có việc bảo trì gắn cờ "hiệu chuẩn mômen lại" (tức là máy Mooney). Gọi lại nhiều lần không tạo trùng.
async function requestTorque(req, { equipmentId, source, sourceId, eventDate, dueDate, reason }) {
  if (source !== 'task' && !(await db.one('SELECT 1 AS x FROM maintenance_tasks WHERE equipment_id = $1 AND active AND needs_torque_cal LIMIT 1', [equipmentId]))) return false;
  const r = await db.one(
    `INSERT INTO torque_requests (equipment_id, source, source_id, event_date, due_date, reason, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (source, source_id) DO NOTHING RETURNING id`, [equipmentId, source, sourceId, eventDate, dueDate || eventDate, reason, req.user ? req.user.id : null]);
  if (!r) return false;
  const e = await db.one('SELECT code FROM equipment WHERE id = $1', [equipmentId]);
  await audit(req, 'create', 'torque_request', r.id, `${e.code}: hạn hiệu chuẩn mômen (QF 16-22) = ${h.fmtDate(dueDate || eventDate)} – ${reason}`);
  return true;
}
async function withdrawTorque(req, source, sourceId, note) {
  const r = await db.one('UPDATE torque_requests SET withdrawn = TRUE, closed_at = now(), closed_by = $3, close_note = $4 WHERE source = $1 AND source_id = $2 AND closed_at IS NULL RETURNING id', [source, sourceId, req.user ? req.user.id : null, note.slice(0, 500)]);
  if (r) await audit(req, 'update', 'torque_request', r.id, `Rút yêu cầu hiệu chuẩn mômen – ${note}`);
}

module.exports = { nowVN, calendar, load, overview, fixTask, fixLog, lateText, openTorque, torqueOf, torqueIssues, requestTorque, withdrawTorque };
