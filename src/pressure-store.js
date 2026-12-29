// Đợt 4b bổ sung – đọc / ghi áp suất khí. Phép tính ở src/pressure.js.
const db = require('./db');
const h = require('./helpers');
const P = require('./pressure');

const N = (v) => (v === null || v === undefined ? null : Number(v));
const day = (d) => (d ? String(d).slice(0, 10) : null);
const fixLimit = (l) => ({ ...l, active_from: day(l.active_from), nominal: N(l.nominal), lower_limit: N(l.lower_limit), upper_limit: N(l.upper_limit) });
const fixCheck = (c) => ({ ...c, check_date: day(c.check_date), value: N(c.value), nominal: N(c.nominal), lower_limit: N(c.lower_limit), upper_limit: N(c.upper_limit) });

// ids = null: mọi máy chưa ngưng sử dụng.
const limits = async (ids = null) => (await db.many(
  `SELECT l.*, e.code, e.name AS eq_name, e.status AS eq_status, u.full_name AS by FROM pressure_limits l JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.created_by
   WHERE e.status <> 'retired' AND ($1::int[] IS NULL OR e.id = ANY($1)) ORDER BY ${h.eqOrder('e')}, l.active_from, l.id`, [ids])).map(fixLimit);
const checks = async (ids, from, to, { withCancelled = false } = {}) => (await db.many(
  `SELECT c.*, u.full_name AS by, x.full_name AS cancelled_by_name FROM pressure_checks c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN users x ON x.id = c.cancelled_by
   WHERE c.equipment_id = ANY($1::int[]) AND c.check_date BETWEEN $2::date AND $3::date ${withCancelled ? '' : 'AND c.cancelled_at IS NULL'} ORDER BY c.check_date, c.id`, [ids, from, to])).map(fixCheck);

// Việc hằng ngày "Áp suất mâm …" để tính quá hạn cùng các việc bảo trì khác (src/care.js).
async function dailyTasks(ids, from, today) {
  const ls = (await limits(ids)).filter((l) => l.active_from <= today);
  if (!ls.length) return [];
  const g = new Map();
  for (const l of ls) { const k = `${l.equipment_id}|${l.position}`; if (!g.has(k)) g.set(k, l); }
  const cs = await checks([...new Set(ls.map((l) => l.equipment_id))], from, today);
  const eq = new Map();
  cs.forEach((c) => { if (!eq.has(c.equipment_id)) eq.set(c.equipment_id, []); eq.get(c.equipment_id).push(c); });
  const grouped = new Map([...eq].map(([id, list]) => [id, [...P.group(list).values()]]));
  return [...g.values()].map((l) => ({
    id: `p_${l.position}`, pressure: l.position, equipment_id: l.equipment_id, code: l.code, eq_name: l.eq_name, eq_status: l.eq_status,
    name: `Áp suất ${P.POS[l.position]}`, frequency: 'ngay', input_kind: 'so', unit: l.unit, start_date: l.active_from, active: true, needs_torque_cal: false,
    dates: new Set((grouped.get(l.equipment_id) || []).filter((x) => x.position === l.position && P.isDone(x.state)).map((x) => x.date)),
  }));
}

// Máy phải chỉnh từ 3 lần trong 7 ngày → [{ equipment_id, code, n, text }]
async function trends(ids = null) {
  const today = h.todayVN();
  const rows = await db.many(
    `SELECT c.equipment_id, e.code, c.check_date, c.result, c.is_after_adjust FROM pressure_checks c JOIN equipment e ON e.id = c.equipment_id
     WHERE c.cancelled_at IS NULL AND e.status <> 'retired' AND c.check_date > $1::date AND ($2::int[] IS NULL OR e.id = ANY($2)) ORDER BY ${h.eqOrder('e')}, c.id`, [h.addDays(today, -P.TREND.days), ids]);
  const by = new Map();
  rows.forEach((r) => { if (!by.has(r.equipment_id)) by.set(r.equipment_id, { code: r.code, list: [] }); by.get(r.equipment_id).list.push({ ...r, check_date: day(r.check_date) }); });
  return [...by].map(([id, x]) => ({ equipment_id: id, code: x.code, n: P.adjustCount(x.list, today) })).filter((x) => x.n >= P.TREND.count).map((x) => ({ ...x, text: P.trendText(x.code, x.n) }));
}

// Trước khi lưu mẫu QC của ngày `date` → null (được đo / máy không theo dõi áp suất) hoặc { states, text }
async function gate(equipmentId, date) {
  const ls = await limits([equipmentId]);
  const on = Object.keys(P.POS).filter((p) => P.limitAt(ls, p, date));
  if (!on.length) return null;
  const g = P.group(await checks([equipmentId], date, date));
  const states = Object.fromEntries(on.map((p) => [p, (g.get(`${date}|${p}`) || { state: 'none' }).state]));
  const text = P.gateText(states);
  return text ? { states, text } : null;
}

// t: giao dịch đang mở. → { saved, dup }
async function save(t, { equipmentId, date, rows, userId }) {
  const saved = [], dup = [];
  for (const r of rows) {
    const x = await t.query(
      `INSERT INTO pressure_checks (equipment_id, check_date, position, value, unit, result, is_after_adjust, nominal, lower_limit, upper_limit, note, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (equipment_id, check_date, position, is_after_adjust) WHERE cancelled_at IS NULL DO NOTHING RETURNING id`,
      [equipmentId, date, r.position, r.value, r.unit, r.result, r.is_after_adjust, r.nominal, r.lower_limit, r.upper_limit, r.note, userId]);
    if (x.rows.length) saved.push({ ...r, id: x.rows[0].id }); else dup.push(r);
  }
  return { saved, dup };
}

// Trang hồ sơ thiết bị: cảnh báo xu hướng và biểu đồ. null = máy không theo dõi áp suất.
async function profile(equipmentId, withCharts) {
  const ls = await limits([equipmentId]);
  if (!ls.length) return null;
  const trend = (await trends([equipmentId]))[0] || null;
  if (!withCharts) return { trend, charts: [], table: [] };
  const days = 60, today = h.todayVN(), g = [...P.group(await checks([equipmentId], h.addDays(today, 1 - days), today)).values()].filter((x) => x.first).sort((a, b) => a.date.localeCompare(b.date));
  const { renderPressure } = require('./pressure-svg');
  const charts = Object.entries(P.POS).map(([position, name]) => {
    const unit = (P.limitAt(ls, position, today) || ls.find((l) => l.position === position) || { unit: 'bar' }).unit, label = `Áp suất ${name}`, all = g.filter((x) => x.position === position), pts = all.filter((x) => x.first.unit === unit);
    return { label, unit, skipped: all.length - pts.length, svg: renderPressure(pts.map((x) => ({ date: x.date, value: x.first.value, state: x.state, after: x.after ? x.after.value : null, nominal: x.first.nominal, lower_limit: x.first.lower_limit, upper_limit: x.first.upper_limit })), { unit, title: `${label} theo ngày` }) };
  });
  const table = g.slice().reverse().map((x) => ({ date: x.date, label: P.POS[x.position], text: `${P.cellText(x.first, x.after, x.first.unit === 'bar' ? 1 : 0)} ${x.first.unit}`, say: P.STATE[x.state], tone: P.TONE[x.state], by: x.first.by }));
  return { trend, days, charts, table };
}

module.exports = { profile, limits, checks, dailyTasks, trends, gate, save, fixCheck };
