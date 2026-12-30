// D7.5, D7.6 – Dữ liệu cho QF 16-22, QF 16-23: bộ gá, chuẩn lấy từ GCN còn hạn, biên bản, việc cần làm. Phép tính ở src/mooney.js.
const db = require('./db');
const h = require('./helpers');
const M = require('./mooney');
const CE = require('./check-eval');
const { convert } = require('./quantity');
const { getSetting } = require('./settings');

const day = (d) => (d ? String(d).slice(0, 10) : null);
const n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const vnDay = (ts) => h.tsToLocalInput(ts).slice(0, 10);
const rules = () => getSetting('mooney_rules');
const EN_WINDOW = 7; // mẫu chuẩn xác nhận phải đo sau khi hiệu chuẩn, trong 7 ngày

// ---------- Bộ gá ----------
const fixR = (r) => ({ ...r, r_mm: Number(r.r_mm), u_mm: Number(r.u_mm), measured_date: day(r.measured_date) });
async function kits({ activeOnly = false } = {}) {
  const ks = await db.many(`SELECT k.*, e.code AS weights_code, e.name AS weights_name FROM mooney_kits k LEFT JOIN equipment e ON e.id = k.weights_equipment_id ${activeOnly ? 'WHERE k.active' : ''} ORDER BY k.active DESC, k.id`);
  const rs = await db.many('SELECT r.*, u.full_name AS by_name FROM mooney_kit_radii r LEFT JOIN users u ON u.id = r.created_by ORDER BY r.id DESC');
  return ks.map((k) => ({ ...k, friction: Number(k.friction), radii: rs.filter((r) => r.kit_id === k.id).map(fixR) }));
}
// r áp dụng tại ngày hiệu chuẩn: r đo gần nhất tính tới ngày đó; chưa có r đo thì r tạm mới nhất.
function radiusAt(radii, date) {
  const m = radii.filter((r) => r.measured && r.measured_date <= date).sort((a, b) => (a.measured_date === b.measured_date ? b.id - a.id : a.measured_date < b.measured_date ? 1 : -1));
  return m[0] || radii.find((r) => !r.measured) || null;
}
const calInfo = (ctx) => ({ code: ctx.equipment.code, name: ctx.equipment.name, id: ctx.equipment.id, certificate_no: ctx.calibration ? ctx.calibration.certificate_no : null, label_no: ctx.calibration ? ctx.calibration.label_no : null, due_date: ctx.calibration ? day(ctx.calibration.due_date) : null, calibration_id: ctx.calibration ? ctx.calibration.id : null });

function weightOf(points, match) {
  const key = String(match || '').trim().toLowerCase();
  const hit = points.filter((p) => key && `${p.quantity || ''} ${p.point || ''}`.toLowerCase().includes(key));
  if (hit.length !== 1) return { ok: false, reason: hit.length ? `có ${hit.length} dòng khớp "${match}" trong GCN` : `không thấy dòng "${match}" trong GCN` };
  const p = hit[0], g = (v, u) => (n(v) === null || !u ? null : convert(Number(v), u, 'g'));
  const nom = g(p.point_value, p.point_unit), c = g(p.correction_value, p.correction_unit), U = g(p.uncertainty_value, p.uncertainty_unit);
  if (![nom, c, U].every((x) => typeof x === 'number' && Number.isFinite(x))) return { ok: false, reason: `dòng "${match}" chưa có đủ số (khối lượng, số hiệu chính, U)` };
  return { ok: true, m: Math.round((nom + c) * 1e4) / 1e4, U, k: n(p.coverage_k) || 2 };
}
// Trạng thái bộ gá tại 1 ngày → { ok, errors, values: { m1, m2, U1, U2, k, r, Ur, friction }, snap }
async function kitAt(kit, date) {
  const errors = [];
  if (!kit) return { ok: false, errors: ['Chưa khai báo bộ gá hiệu chuẩn mômen'] };
  const ctx = kit.weights_equipment_id ? await CE.refContext(db, kit.weights_equipment_id, date) : null;
  if (!ctx) errors.push(`${kit.name}: chưa chọn bộ quả cân`);
  else if (!ctx.usable.ok) errors.push(`Quả cân ${ctx.equipment.code}: ${ctx.usable.reason}`);
  const a = ctx && ctx.usable.ok ? weightOf(ctx.points, kit.m1_match) : null, b = ctx && ctx.usable.ok ? weightOf(ctx.points, kit.m2_match) : null;
  for (const [w, name] of [[a, kit.m1_name], [b, kit.m2_name]]) if (w && !w.ok) errors.push(`${name}: ${w.reason}`);
  const r = radiusAt(kit.radii, date);
  if (!r) errors.push(`${kit.name}: chưa có bán kính tang r`);
  if (errors.length) return { ok: false, errors, ctx, r };
  return { ok: true, errors, ctx, r,
    values: { m1: a.m, m2: b.m, U1: a.U, U2: b.U, k: a.k, r: r.r_mm, Ur: r.u_mm, friction: kit.friction },
    snap: { kit_id: kit.id, name: kit.name, m1_name: kit.m1_name, m2_name: kit.m2_name, weights: calInfo(ctx), radius: { id: r.id, r_mm: r.r_mm, u_mm: r.u_mm, measured: r.measured, measured_date: r.measured_date, doc_ref: r.doc_ref } } };
}
async function kitU0(date) {
  const k = await kitAt((await kits({ activeOnly: true }))[0], date);
  return k.ok ? { ok: true, U0: M.momentU0({ ...k.values, R: await rules() }) } : { ok: false, reason: k.errors.join('; ') };
}

// ---------- Máy và chỉ tiêu ----------
async function machine(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const e = await db.one('SELECT * FROM equipment WHERE id = $1', [id]);
  if (!e) return null;
  const items = (await CE.loadItems(db, e.id)).filter((x) => CE.MOONEY[x.method]);
  if (!items.length) return null;
  const last = new Map((await db.many(
    `SELECT v.check_item_id AS id, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date)::text AS last FROM check_values v JOIN checks k ON k.id = v.check_id
     WHERE k.equipment_id = $1 AND k.cancelled_at IS NULL AND v.check_item_id IS NOT NULL AND (v.verdict = 'pass' OR k.decision = 'allow') GROUP BY v.check_item_id`, [e.id])).map((r) => [r.id, r.last]));
  items.forEach((i) => { for (const c of ['nominal', 'lower_limit', 'upper_limit', 'resolution', 'ref_resolution', 'u_other']) i[c] = n(i[c]); i.T = i.lower_limit !== null && i.upper_limit !== null ? (i.upper_limit - i.lower_limit) / 2 : null; i.last = last.get(i.id) || null; i.due = CE.itemDue(i, i.last, h); });
  const by = (...ms) => items.find((i) => ms.includes(i.method)) || null;
  return { e, items, torque: by('torque', 'torque_sw'), speed: by('speed'), temp: by('plate_temp') };
}
const stopwatches = (includeId) => db.many("SELECT id, code, name FROM equipment WHERE reference_standard AND status <> 'retired' AND (name ILIKE '%bấm giây%' OR id = $1) ORDER BY code", [includeId || 0]);

// ---------- Biên bản ----------
const REC = `SELECT r.*, k.id, k.equipment_id, k.performed_at, k.result, k.decision, k.decided_at, k.followup_note, k.notes, k.cancelled_at, k.cancel_reason, e.code, e.name AS eq_name, e.status AS eq_status,
    u.full_name AS by_name, a.full_name AS approved_by_name, c.full_name AS cancelled_by_name, d.full_name AS decided_by_name
  FROM mooney_records r JOIN checks k ON k.id = r.check_id JOIN equipment e ON e.id = k.equipment_id
  LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN users a ON a.id = r.approved_by LEFT JOIN users c ON c.id = k.cancelled_by LEFT JOIN users d ON d.id = k.decided_by`;
const fixRec = (r) => (r ? { ...r, date: vnDay(r.performed_at) } : null);
const record = async (id) => (/^\d+$/.test(String(id)) ? fixRec(await db.one(`${REC} WHERE r.check_id = $1`, [id])) : null);
const recordsOf = async (equipmentId) => (await db.many(`${REC} WHERE ($1::int IS NULL OR k.equipment_id = $1) ORDER BY k.performed_at DESC, k.id DESC LIMIT 100`, [equipmentId || null])).map(fixRec);

// Mẫu chuẩn đo SAU khi hiệu chuẩn, trong 7 ngày: lấy kết quả mới nhất của từng mức.
async function enAfter(rec) {
  const rows = await db.many(
    `SELECT DISTINCT ON (v.check_item_id) v.check_item_id, v.check_id, v.name, v.measured, v.x_ref, v.error_value, v.verdict, v.params, k.performed_at FROM check_values v JOIN checks k ON k.id = v.check_id
     WHERE k.equipment_id = $1 AND v.decision_rule = 'en' AND k.cancelled_at IS NULL AND k.performed_at >= $2 AND k.performed_at < $2::timestamptz + interval '${EN_WINDOW} days'
     ORDER BY v.check_item_id, k.performed_at DESC, k.id DESC`, [rec.equipment_id, rec.performed_at]);
  const list = rows.map((v) => { const mt = (v.params && v.params.meta && v.params.meta.material) || {}, inp = (v.params && v.params.input) || {};
    return { check_id: v.check_id, name: v.name, lot: mt.lot_no || mt.code || '', x: inp.assigned ?? n(v.x_ref), U_ref: inp.U_ref ?? null, U_lab: inp.U_lab ?? null, measured: n(v.measured), En: n(v.error_value), verdict: v.verdict, date: vnDay(v.performed_at) }; });
  return { list, state: !list.length ? 'missing' : list.some((x) => x.verdict !== 'pass') ? 'fail' : 'pass' };
}
// Yêu cầu hiệu chuẩn mômen còn mở mà biên bản này có thể đóng. Sự kiện cùng ngày nhưng ghi sau giờ hiệu chuẩn: không chọn sẵn.
async function closable(rec) {
  return (await db.many('SELECT * FROM torque_requests WHERE equipment_id = $1 AND closed_at IS NULL AND event_date <= $2::date ORDER BY event_date, id', [rec.equipment_id, rec.date]))
    .map((r) => ({ ...r, event_date: day(r.event_date), due_date: day(r.due_date), preset: day(r.event_date) < rec.date || new Date(r.created_at).getTime() < new Date(rec.performed_at).getTime() + 60000 }));
}

// ---------- Mẫu chuẩn (En) hằng tháng ----------
// HD 16-08 mục 8.2: mỗi máy đo đủ các mẫu chuẩn, 1 lần/tháng. Máy P0 có danh sách riêng (src/p0-store.js).
// → Map(máy → { e, done, late, due, last, left: [tên mẫu chưa đo], partial, remind })
async function enStates(today) {
  const items = await db.many(`SELECT i.id, i.name, e.id AS equipment_id, e.code, e.name AS eq_name, e.status FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id
    WHERE i.active AND i.method = 'en' AND i.frequency = 'monthly' AND i.form_code = 'QF 16-10' AND e.status <> 'retired' AND NOT COALESCE(${require('./p0').SQL_P0('e')}, FALSE) ORDER BY ${h.eqOrder('e')}, i.seq, i.id`);
  const out = new Map();
  if (!items.length) return out;
  const T = require('./maint-tasks'), ids = [...new Set(items.map((i) => i.equipment_id))], from = `${today.slice(0, 7)}-01`;
  const [last, idle, cal] = await Promise.all([
    db.many(`SELECT v.check_item_id AS id, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date)::text AS last FROM check_values v JOIN checks k ON k.id = v.check_id
             WHERE v.check_item_id = ANY($1::int[]) AND k.cancelled_at IS NULL GROUP BY v.check_item_id`, [items.map((i) => i.id)]),
    db.many('SELECT equipment_id, idle_date::text AS d FROM equipment_idle_days WHERE equipment_id = ANY($1::int[]) AND idle_date BETWEEN $2::date AND $3::date', [ids, from, today]),
    getSetting('work_calendar')]);
  for (const id of ids) {
    const mine = items.filter((i) => i.equipment_id === id).map((i) => ({ name: i.name, last: (last.find((x) => x.id === i.id) || {}).last || null }));
    const left = mine.filter((i) => !CE.enMonth(i.last, today).done), dates = mine.map((i) => i.last).filter(Boolean).sort(), off = new Set(idle.filter((x) => x.equipment_id === id).map((x) => x.d));
    // Trong tháng có ít nhất 1 ngày làm việc tính tới hôm nay thì mới nhắc.
    let worked = false;
    for (let d = from; d <= today && !worked; d = h.addDays(d, 1)) worked = T.isWorkday(d, cal, off);
    const e = items.find((i) => i.equipment_id === id);
    out.set(id, { e: { id, code: e.code, name: e.eq_name }, ...CE.enMonth(left.length ? null : dates[0], today), last: dates[dates.length - 1] || null, left: left.map((i) => i.name), partial: left.length > 0 && left.length < mine.length, remind: left.length > 0 && worked && ['in_use', 'standby'].includes(e.status) });
  }
  return out;
}

// ---------- Tổng quan ----------
async function overview(today = h.todayVN()) {
  const soon = h.addDays(today, 30);
  const eqs = await db.many(`SELECT e.id FROM equipment e WHERE e.status <> 'retired' AND EXISTS (SELECT 1 FROM equipment_check_items i WHERE i.equipment_id = e.id AND i.active AND i.method = ANY($1)) ORDER BY ${h.eqOrder('e')}`, [Object.keys(CE.MOONEY)]);
  const machines = [], todo = [], en = await enStates(today);
  for (const s of en.values()) if (s.remind) todo.push({ code: s.e.code, name: s.e.name, what: CE.enText(s, h, s.partial ? s.left : []), who: 'PT.TB', url: `/checks/new?equipment_id=${s.e.id}&scope=periodic`, late: s.late });
  for (const { id } of eqs) {
    const m = await machine(id);
    machines.push(m);
    const it = [['QF 16-22', [m.torque, m.speed], 'torque'], ['QF 16-23', [m.temp], 'temp']];
    for (const [form, list, path] of it) {
      const due = list.filter(Boolean).map((x) => x.due).filter(Boolean).sort()[0];
      if (due && due <= soon) todo.push({ code: m.e.code, name: m.e.name, what: `${form === 'QF 16-22' ? 'Hiệu chuẩn mômen, tốc độ rôto' : 'Kiểm tra nhiệt độ mâm'} (${form}): ${due < today ? 'quá hạn' : 'hạn'} ${h.fmtDate(due)}`, who: 'KNV', url: `/mooney/${m.e.id}/${path}`, late: due < today });
    }
  }
  (await db.many(`${REC} WHERE r.approved_at IS NULL AND k.cancelled_at IS NULL ORDER BY k.performed_at`)).map(fixRec)
    .forEach((r) => todo.unshift({ code: r.code, name: r.eq_name, what: `Duyệt biên bản ${r.form} ngày ${h.fmtDate(r.date)} (${h.labels.checkResult[r.result]})`, who: 'Trưởng phòng', url: `/mooney/records/${r.check_id}` }));
  return { machines, todo, today, en };
}

// Số hiệu chính của nhiệt kế chuẩn 2 kênh tại điểm set. GCN ghi riêng từng kênh thì lấy đúng dòng kênh 1 / kênh 2; ghi chung thì 1 số hiệu chính cho cả 2 kênh.
const channelCorrections = (ref, it, set) => [1, 2].map((i) => {
  const own = ref.points.filter((p) => new RegExp(`kênh\\s*(số\\s*)?${i}(?!\\d)`, 'i').test(p.quantity || ''));
  return require('./decision').refCorrectionAt(CE.refPointsInUnit(own.length ? own : ref.points, it.unit || '°C').points, set, { mode: it.reference_mode || 'interpolate' });
});

module.exports = { channelCorrections, rules, kits, radiusAt, kitAt, kitU0, calInfo, machine, stopwatches, record, recordsOf, enAfter, closable, overview, EN_WINDOW, weightOf, vnDay };
