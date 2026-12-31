'use strict';
// Đợt 7 – đọc / ghi điều kiện môi trường. Phép tính ở src/env.js, bảng tháng ở src/env-month.js.
const db = require('./db');
const h = require('./helpers');
const E = require('./env');
const M = require('./env-month');
const { isWorkday } = require('./maint-tasks');
const { getSetting } = require('./settings');

const N = (v) => (v === null || v === undefined ? null : Number(v));
const day = (d) => (d ? String(d).slice(0, 10) : null);
const now = () => { const s = h.nowLocalInput(); return { local: s, today: s.slice(0, 10), hour: Number(s.slice(11, 13)) }; };

const isManager = (u) => !!u && ['admin', 'manager'].includes(u.role);
const isKT = (u) => !!u && (u.role === 'admin' || u.is_tech_lead);
const isCL = (u) => !!u && (u.role === 'admin' || u.is_quality_lead);
// KNV: khu vực không chọn riêng ai thì mọi KNV đều nhập được.
const canEnter = (u, area) => !!u && (u.role !== 'analyst' || !area.user_ids.length || area.user_ids.includes(u.id));

const fixArea = (a) => ({ ...a, temp_min: N(a.temp_min), temp_max: N(a.temp_max), rh_min: N(a.rh_min), rh_max: N(a.rh_max), user_ids: a.user_ids || [] });
const fixDev = (d) => ({ ...d, from_date: day(d.from_date), to_date: day(d.to_date), cert_date: day(d.cert_date), due_date: day(d.due_date), temp_correction: N(d.temp_correction), temp_u: N(d.temp_u), temp_resolution: N(d.temp_resolution), rh_correction: N(d.rh_correction), rh_u: N(d.rh_u), rh_resolution: N(d.rh_resolution) });
const fixReading = (r) => { const at = h.tsToLocalInput(r.measured_at); return { ...r, at, date: at.slice(0, 10), time: at.slice(11, 16), entered: h.tsToLocalInput(r.created_at).slice(0, 10), temp_read: N(r.temp_read), rh_read: N(r.rh_read), temp_true: N(r.temp_true), rh_true: N(r.rh_true) }; };

const areas = async ({ activeOnly = false, id = null } = {}) => (await db.many(
  `SELECT a.*, (SELECT array_agg(x.user_id) FROM env_area_users x WHERE x.area_id = a.id) AS user_ids, EXISTS (SELECT 1 FROM env_readings r WHERE r.area_id = a.id) AS has_data
   FROM env_areas a WHERE ($1::int IS NULL OR a.id = $1) AND (NOT $2::boolean OR a.active) ORDER BY a.active DESC, a.id`, [id, activeOnly])).map(fixArea);
const area = async (id) => (/^\d{1,9}$/.test(String(id)) ? (await areas({ id: Number(id) }))[0] || null : null);

const devices = async (areaIds) => (await db.many(
  `SELECT d.*, e.code, e.name AS eq_name, e.status, e.requires_calibration, e.next_calibration_date AS due_date, u.full_name AS by FROM env_area_devices d
   JOIN equipment e ON e.id = d.equipment_id LEFT JOIN users u ON u.id = d.created_by WHERE d.area_id = ANY($1::int[]) ORDER BY d.area_id, d.from_date, d.id`, [areaIds])).map(fixDev);
const current = (rows) => rows.find((d) => !d.to_date) || null;

const SELECT_R = `SELECT r.*, u.full_name AS by, x.full_name AS edited_by_name FROM env_readings r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN users x ON x.id = r.edited_by`;
const readings = async (areaId, from, to) => (await db.many(
  `${SELECT_R} WHERE r.area_id = $1 AND r.measured_at >= $2::timestamptz AND r.measured_at < $3::timestamptz ORDER BY r.measured_at, r.id`, [areaId, `${from}T00:00:00+07:00`, `${h.addDays(to, 1)}T00:00:00+07:00`])).map(fixReading);
const reading = async (id) => { const r = /^\d{1,9}$/.test(String(id)) ? await db.one(`${SELECT_R} WHERE r.id = $1`, [id]) : null; return r ? fixReading(r) : null; };

const offDays = async (from, to) => new Map((await db.many('SELECT off_date::text AS d, reason FROM env_off_days WHERE off_date BETWEEN $1::date AND $2::date ORDER BY off_date', [from, to])).map((x) => [day(x.d), x.reason || '']));

// Số hiệu chính và U (k = 2) ở điểm hiệu chuẩn gần giữa giới hạn nhất, từ GCN còn hiệu lực. null = hồ sơ chưa có điểm phù hợp.
async function suggest(equipmentId, a) {
  const { currentCertificates } = require('./cal-current');
  const c = await currentCertificates(db, equipmentId, h.todayVN());
  const pick = (unit, mid) => {
    const p = c.points.filter((x) => x.point_unit === unit && x.correction_unit === unit && x.uncertainty_unit === unit && x.correction_value !== null && x.uncertainty_value !== null && x.point_value !== null)
      .sort((x, y) => Math.abs(Number(x.point_value) - mid) - Math.abs(Number(y.point_value) - mid))[0];
    if (!p) return null;
    const k = Number(p.coverage_k) > 0 ? Number(p.coverage_k) : 2;
    return { at: Number(p.point_value), c: Number(p.correction_value), U: Math.round((Number(p.uncertainty_value) * 2 / k) * 1e6) / 1e6, cal: p.calibration_id };
  };
  const t = pick('°C', (a.temp_min + a.temp_max) / 2), rh = a.rh_controlled ? pick('%RH', (a.rh_min + a.rh_max) / 2) : null;
  const cert = c.certs.find((x) => x.id === (t || rh || {}).cal) || c.certs[0];
  if (!cert) return null;
  return { cert_no: cert.certificate_no || cert.label_no || '', cert_date: day(cert.performed_date), note: cert.note, t, rh };
}
// So hệ số đang dùng với hồ sơ hiệu chuẩn → { kind: 'new' | 'diff', text } | null
function certCheck(dev, s, a) {
  if (!s) return null;
  if (s.cert_no && s.cert_no !== (dev.cert_no || '') && s.cert_date > (dev.cert_date || '')) return { kind: 'new', text: `${dev.code} có giấy chứng nhận mới ${s.cert_no} (${h.fmtDate(s.cert_date)}). Cập nhật số hiệu chính và U của ${a.name}` };
  const d = [];
  const cmp = (p, c, U, label, unit) => { if (!p) return; if (p.c !== c) d.push(`số hiệu chính ${label} ${E.sg(p.c)} ${unit}, khu vực đang dùng ${E.sg(c)} ${unit}`); if (p.U !== U) d.push(`U ${label} ${h.fmtNum(p.U)} ${unit}, khu vực đang dùng ${h.fmtNum(U)} ${unit}`); };
  cmp(s.t, dev.temp_correction, dev.temp_u, 'nhiệt độ', '°C');
  if (a.rh_controlled) cmp(s.rh, dev.rh_correction, dev.rh_u, 'độ ẩm', '%RH');
  return d.length ? { kind: 'diff', text: `Hồ sơ hiệu chuẩn ${dev.code} ghi ${d.join('; ')}. Kiểm tra lại dấu và số theo giấy chứng nhận` } : null;
}

// Tính và kiểm tra 1 lần nhập / sửa. old: số liệu đang sửa. → { errors, row, warns }
async function check(a, body, { old = null } = {}) {
  const errors = {}, warns = [], t = now();
  const local = String(body.measured_local || '').slice(0, 16), ts = h.localInputToTs(local);
  if (!ts || Number.isNaN(Date.parse(ts)) || h.tsToLocalInput(new Date(ts)) !== local) errors.measured_local = 'Chọn ngày giờ đo.';
  else if (local > t.local) errors.measured_local = 'Thời gian đo không được ở tương lai.';
  const same = old && !errors.measured_local && local.slice(0, 10) === old.date;
  const devs = await devices([a.id]);
  const dev = errors.measured_local ? null : same ? devs.find((d) => d.id === old.area_device_id) : E.deviceAt(devs, local.slice(0, 10));
  if (!errors.measured_local && !dev) errors.measured_local = devs.length ? `Khu vực chưa gắn thiết bị đo vào ngày ${h.fmtDate(local)}.` : 'Khu vực chưa gắn thiết bị đo. Báo phụ trách thiết bị.';
  const L = old ? E.limitsOf({ ...old.limits, rh_controlled: old.limits.rh_min !== null }) : E.limitsOf(a), hasRh = L.rh_min !== null;
  const tp = E.parseReading(body.temp_read, 'temp'), rp = hasRh ? E.parseReading(body.rh_read, 'rh') : { value: null };
  if (tp.error) errors.temp_read = tp.error;
  if (rp.error) errors.rh_read = rp.error;
  const row = { measured_at: ts, local, note: h.str(body.note, 500), action_taken: h.str(body.action_taken, 1000), flag_reason: h.str(body.flag_reason, 500), device_flag: null, dev, L };
  if (dev) {
    row.device_flag = same ? old.device_flag : E.deviceFlag(dev, local.slice(0, 10));
    if (!row.device_flag) row.flag_reason = null;
    else if (!row.flag_reason) errors.flag_reason = `${E.FLAG[row.device_flag]}: ghi lý do vẫn dùng.`;
  }
  if (dev && !tp.error && !rp.error) {
    Object.assign(row, { temp_read: tp.value, rh_read: rp.value }, E.evaluate({ temp: tp.value, rh: rp.value }, L, dev));
    if (row.needAction && !row.action_taken) errors.action_taken = 'Không đạt: ghi hành động đã làm.';
    if (E.offStep(tp.value, dev.temp_resolution)) warns.push(`nhiệt độ ${h.fmtNum(tp.value)} °C không khớp độ chia ${h.fmtNum(dev.temp_resolution)} °C`);
    if (hasRh && E.offStep(rp.value, dev.rh_resolution)) warns.push(`độ ẩm ${h.fmtNum(rp.value)} %RH không khớp độ chia ${h.fmtNum(dev.rh_resolution)} %RH`);
  }
  return { errors, row, warns };
}

// Cần chú ý → PT.KT; Không đạt → PT.KT và PT.CL. Thông báo chưa xem mà hết lý do (sửa số) thì bỏ.
async function syncNotices(t, id, grade) {
  const want = grade === 'fail' ? ['kt', 'cl'] : grade === 'warn' ? ['kt'] : [];
  await t.query('DELETE FROM env_notices WHERE reading_id = $1 AND seen_at IS NULL AND NOT (target = ANY($2::text[]))', [id, want]);
  await t.query('INSERT INTO env_notices (reading_id, target) SELECT $1::int, x FROM unnest($2::text[]) x WHERE NOT EXISTS (SELECT 1 FROM env_notices n WHERE n.reading_id = $1 AND n.target = x AND n.seen_at IS NULL)', [id, want]);
}
const VALS = (r) => [r.dev.id, r.measured_at, r.temp_read, r.rh_read, r.temp_true, r.rh_true, r.temp_grade, r.rh_grade, r.grade, r.device_flag, r.flag_reason, r.note, r.action_taken];
const insert = (areaId, r, userId) => db.tx(async (t) => {
  const id = (await t.query(`INSERT INTO env_readings (area_id, area_device_id, measured_at, temp_read, rh_read, temp_true, rh_true, temp_grade, rh_grade, grade, device_flag, flag_reason, note, action_taken, limits, user_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`, [areaId, ...VALS(r), JSON.stringify(r.L), userId])).rows[0].id;
  await syncNotices(t, id, r.grade);
  return id;
});
const snap = (r) => ({ at: r.at || r.local, device: r.area_device_id || r.dev.id, temp_read: r.temp_read, rh_read: r.rh_read, temp_true: r.temp_true, rh_true: r.rh_true, grade: r.grade, note: r.note, action_taken: r.action_taken, flag_reason: r.flag_reason });
const update = (old, r, { reason, userId }) => db.tx(async (t) => {
  await t.query('INSERT INTO env_reading_edits (reading_id, before, after, reason, edited_by) VALUES ($1, $2, $3, $4, $5)', [old.id, JSON.stringify(snap(old)), JSON.stringify(snap(r)), reason, userId]);
  await t.query(`UPDATE env_readings SET area_device_id = $2, measured_at = $3, temp_read = $4, rh_read = $5, temp_true = $6, rh_true = $7, temp_grade = $8, rh_grade = $9, grade = $10, device_flag = $11, flag_reason = $12, note = $13, action_taken = $14,
    edited_by = $15, edited_at = now(), edit_reason = $16 WHERE id = $1`, [old.id, ...VALS(r), userId, reason]);
  if (old.grade !== r.grade) await syncNotices(t, old.id, r.grade);
});
const edits = (id) => db.many('SELECT x.*, u.full_name AS by FROM env_reading_edits x LEFT JOIN users u ON u.id = x.edited_by WHERE x.reading_id = $1 ORDER BY x.id DESC', [id]);
// Người nhập (trong ngày nhập) hoặc PT.TB / quản trị viên.
const canEdit = (u, r) => isManager(u) || (!!u && r.user_id === u.id && r.entered === h.todayVN());

const reviews = (areaId, month) => db.many('SELECT r.*, u.full_name AS by FROM env_month_reviews r LEFT JOIN users u ON u.id = r.reviewed_by WHERE r.area_id = $1 AND r.month = $2 ORDER BY r.reviewed_at DESC, r.id DESC', [areaId, month]);

async function loadMonth(a, month) {
  const t = now(), from = `${month}-01`, to = h.addDays(h.addMonths(from, 1), -1);
  const [devs, rs, off, revs, cal] = await Promise.all([devices([a.id]), readings(a.id, from, to), offDays(from, to), reviews(a.id, month), getSetting('work_calendar')]);
  const m = M.buildMonth({ month, area: a, devices: devs, readings: rs, cal, off, today: t.today, hour: t.hour });
  const at = revs.length ? new Date(revs[0].reviewed_at) : null;
  const changed = !!at && rs.some((r) => [r.created_at, r.edited_at].some((x) => x && new Date(x) > at));
  return { m, devs, readings: rs, off, reviews: revs, changed, closed: M.monthClosed(month, t.today, cal, off) };
}

// Trạng thái mọi khu vực đang theo dõi + việc cần làm. user: chỉ lấy việc của người này (PT.TB và quản trị thấy tất cả).
async function overview(user = null) {
  const t = now(), week = h.addDays(t.today, -6), list = await areas({ activeOnly: true }), ids = list.map((a) => a.id);
  if (!ids.length) return { ...t, areas: [], todo: [], lacking: 0, week: { warn: 0, fail: 0 }, notices: [] };
  const prev = h.addDays(`${t.today.slice(0, 7)}-01`, -1).slice(0, 7);
  const [devs, last, today, wk, cal, off, revs, notes] = await Promise.all([
    devices(ids),
    db.many(`SELECT DISTINCT ON (r.area_id, r.grade) r.*, u.full_name AS by FROM env_readings r LEFT JOIN users u ON u.id = r.user_id WHERE r.area_id = ANY($1::int[]) ORDER BY r.area_id, r.grade, r.measured_at DESC, r.id DESC`, [ids]),
    db.many('SELECT area_id, COUNT(*)::int AS n FROM env_readings WHERE area_id = ANY($1::int[]) AND measured_at >= $2::timestamptz AND measured_at < $3::timestamptz GROUP BY area_id', [ids, `${t.today}T00:00:00+07:00`, `${h.addDays(t.today, 1)}T00:00:00+07:00`]),
    db.one("SELECT COUNT(*) FILTER (WHERE grade = 'warn')::int AS warn, COUNT(*) FILTER (WHERE grade = 'fail')::int AS fail FROM env_readings WHERE measured_at >= $1::timestamptz", [`${week}T00:00:00+07:00`]),
    getSetting('work_calendar'), offDays(t.today, t.today),
    db.many(`SELECT a.id FROM env_areas a WHERE a.id = ANY($1::int[]) AND EXISTS (SELECT 1 FROM env_readings r WHERE r.area_id = a.id AND to_char(r.measured_at AT TIME ZONE '${h.TZ}', 'YYYY-MM') = $2)
      AND NOT EXISTS (SELECT 1 FROM env_month_reviews v WHERE v.area_id = a.id AND v.month = $2)`, [ids, prev]),
    db.many(`SELECT n.id AS notice_id, n.target, r.*, a.name AS area_name, a.code AS area_code, u.full_name AS by FROM env_notices n JOIN env_readings r ON r.id = n.reading_id JOIN env_areas a ON a.id = r.area_id LEFT JOIN users u ON u.id = r.user_id WHERE n.seen_at IS NULL ORDER BY r.measured_at DESC, n.id LIMIT 60`),
  ]);
  const workday = isWorkday(t.today, cal) && !off.has(t.today), todo = [], all = isManager(user) || !user;
  for (const a of list) {
    a.devs = devs.filter((d) => d.area_id === a.id); a.dev = current(a.devs);
    const ls = last.filter((r) => r.area_id === a.id).map(fixReading);
    a.last = ls.slice().sort((x, y) => (x.at < y.at ? 1 : x.at > y.at ? -1 : y.id - x.id))[0] || null;
    a.fail = E.openFail(ls);
    a.count = (today.find((x) => x.area_id === a.id) || { n: 0 }).n;
    a.mine = canEnter(user, a);
    const push = (x, ok) => { if (all || ok) todo.push({ code: a.code, name: a.name, late: false, ...x }); };
    if (a.fail) push({ what: 'Môi trường KHÔNG ĐẠT, chưa có lần đo Đạt sau đó', who: 'KNV, PT.KT', url: `/env/${a.id}/new`, late: true }, a.mine || isKT(user));
    if (!a.dev) { push({ what: 'Môi trường: chưa gắn thiết bị đo', who: 'PT.TB', url: `/env/areas/${a.id}/device` }, false); continue; }
    a.bounds = E.bounds(E.limitsOf(a), a.dev); a.flag = E.deviceFlag(a.dev, t.today);
    a.remind = E.reminder({ count: a.count, min: a.min_readings_per_day, hour: t.hour, workday });
    if (a.remind) push({ what: a.remind.text, who: 'KNV', url: `/env/${a.id}/new`, late: a.remind.level === 2 }, a.mine);
    if (revs.some((r) => r.id === a.id)) push({ what: `Xem xét QF 14-01 tháng ${prev.slice(5)}/${prev.slice(0, 4)}`, who: 'PT.KT', url: `/env/${a.id}?month=${prev}#review` }, isKT(user));
    if (all) { a.cert = certCheck(a.dev, await suggest(a.dev.equipment_id, a), a); if (a.cert && a.cert.kind === 'new') push({ what: a.cert.text, who: 'PT.TB', url: `/env/areas/${a.id}/device?from=cert` }, false); }
  }
  // Chưa chọn ai làm PT.KT / PT.CL thì PT.TB nhận thay để không bị sót.
  const who = await leads(), see = (k) => (user ? !!(k === 'kt' ? user.is_tech_lead : user.is_quality_lead) || (!who[k].length && isManager(user)) : false);
  const mine = new Map();
  notes.filter((x) => see(x.target)).forEach((x) => { const k = mine.get(x.id); if (k) k.targets.push(x.target); else mine.set(x.id, { ...fixReading(x), targets: [x.target] }); });
  return { ...t, workday, areas: list, todo: todo.sort((a, b) => Number(b.late) - Number(a.late)), lacking: workday ? list.filter((a) => a.count < a.min_readings_per_day).length : 0, week: wk, notices: [...mine.values()], leads: who };
}

// Người giữ vai trò PT.KT, PT.CL (đánh dấu ở trang Người dùng).
async function leads() {
  const r = await db.many('SELECT id, full_name, email, is_tech_lead, is_quality_lead FROM users WHERE active AND (is_tech_lead OR is_quality_lead) ORDER BY full_name');
  return { kt: r.filter((x) => x.is_tech_lead), cl: r.filter((x) => x.is_quality_lead) };
}

// Khu vực đang dùng thiết bị này để đo (quét QR mở thẳng màn hình nhập).
const areaOfDevice = async (equipmentId) => { const r = await db.one('SELECT a.id FROM env_area_devices d JOIN env_areas a ON a.id = d.area_id WHERE d.equipment_id = $1 AND d.to_date IS NULL AND a.active ORDER BY a.id LIMIT 1', [equipmentId]); return r ? area(r.id) : null; };

module.exports = { now, areas, area, devices, current, readings, reading, offDays, suggest, certCheck, check, insert, update, edits, canEnter, canEdit, isKT, isCL, isManager, reviews, loadMonth, overview, leads, areaOfDevice };
