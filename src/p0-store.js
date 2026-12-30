// Đợt 5 – đọc / ghi dữ liệu máy P0/PRI: căn chuẩn, việc hằng ngày, kiểm tra căn hằng tuần, biên bản QF 16-25, nhắc việc. Phép tính ở src/p0.js.
const db = require('./db');
const h = require('./helpers');
const P = require('./p0');
const CE = require('./check-eval');
const { getSetting } = require('./settings');
const { mondayOf } = require('./notify-content');

const N = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const day = (d) => (d ? String(d).slice(0, 10) : null);
const vnDay = (ts) => h.tsToLocalInput(ts).slice(0, 10);
const rules = () => getSetting('p0_rules');
const RUNNING = ['in_use', 'standby'];

const machines = (ids = null) => db.many(`SELECT e.id, e.code, e.name, e.model, e.status, e.category FROM equipment e WHERE ${P.SQL_P0('e')} AND e.status <> 'retired' AND ($1::int[] IS NULL OR e.id = ANY($1)) ORDER BY ${h.eqOrder('e')}`, [ids]);
const machine = async (id) => (/^\d{1,9}$/.test(String(id)) ? (await machines([Number(id)]))[0] || null : null);
const isP0 = async (id) => !!(await machine(id));

// ---------- Căn chuẩn ----------
const fixGauge = (g) => ({ ...g, nominal_mm: N(g.nominal_mm), actual_mm: N(g.actual_mm), u_mm: N(g.u_mm), cert_date: day(g.cert_date), cert_expiry: day(g.cert_expiry) });
const gauges = async ({ activeOnly = false } = {}) => (await db.many(`SELECT g.*, (SELECT COUNT(*)::int FROM p0_gauge_checks c WHERE c.gauge_id = g.id) AS n_checks FROM thickness_gauges g ${activeOnly ? 'WHERE g.active' : ''} ORDER BY g.active DESC, g.purpose, g.id`)).map(fixGauge);

// ---------- Hằng ngày: điểm 0, hiệu chuẩn khe hở ----------
const fixDaily = (c) => ({ ...c, check_date: day(c.check_date), value: N(c.value) });
const daily = async (ids, from, to, { withCancelled = false } = {}) => (await db.many(
  `SELECT c.*, u.full_name AS by, x.full_name AS cancelled_by_name FROM p0_daily_checks c LEFT JOIN users u ON u.id = c.user_id LEFT JOIN users x ON x.id = c.cancelled_by
   WHERE c.equipment_id = ANY($1::int[]) AND c.check_date BETWEEN $2::date AND $3::date ${withCancelled ? '' : 'AND c.cancelled_at IS NULL'} ORDER BY c.check_date, c.id`, [ids, from, to])).map(fixDaily);
const at = (list, date, kind) => list.filter((c) => c.check_date === date && c.kind === kind && !c.cancelled_at);
// Trạng thái 1 ngày. tasks: việc P0 đang dùng của máy; việc nào ngừng dùng thì không xét.
async function dayStates(ids, date) {
  const [R, tasks, all] = await Promise.all([rules(), db.many('SELECT equipment_id, special FROM maintenance_tasks WHERE equipment_id = ANY($1::int[]) AND active AND special IS NOT NULL AND start_date <= $2::date', [ids, date]), daily(ids, date, date)]);
  return new Map(ids.map((id) => {
    const on = new Set(tasks.filter((t) => t.equipment_id === id).map((t) => t.special)), list = all.filter((c) => c.equipment_id === id), zero = at(list, date, 'zero'), gap = at(list, date, 'gap');
    return [id, { zeros: zero, gaps: gap, seen: list.length, hasZero: on.has('p0_zero') || zero.length > 0, hasGap: on.has('p0_gap') || gap.length > 0, zero: P.zeroState(zero), gap: P.gapState(gap, R), zeroValue: zero.length ? zero[zero.length - 1].value : null }];
  }));
}
const dayState = async (id, date) => (await dayStates([id], date)).get(id);
// Trước khi lưu mẫu QC, mẫu chuẩn của máy P0 → null (được đo) hoặc { text }.
async function gate(equipmentId, date) {
  if (!(await isP0(equipmentId))) return null;
  const s = await dayState(equipmentId, date);
  const text = P.gateText({ gap: s.hasGap ? s.gap : undefined, zero: s.hasZero ? s.zero : undefined, zeroValue: s.zeroValue });
  return text ? { p0: true, text, stop: s.gap === 'fail' || s.zero === 'bad' } : null;
}
// Ngày đã làm của từng việc P0 → Map(`máy|special` → Set ngày), để tính quá hạn cùng các việc bảo trì khác (src/care.js).
async function doneDates(ids, from, today) {
  const R = await rules(), list = await daily(ids, from, today), out = new Map();
  const put = (id, k, d) => { const key = `${id}|${k}`; if (!out.has(key)) out.set(key, new Set()); out.get(key).add(d); };
  for (const key of new Set(list.map((c) => `${c.equipment_id}|${c.check_date}`))) {
    const [id, d] = key.split('|'), mine = list.filter((c) => c.equipment_id === Number(id));
    if (at(mine, d, 'zero').length) put(id, 'p0_zero', d);
    if (['ok', 'fail'].includes(P.gapState(at(mine, d, 'gap'), R))) put(id, 'p0_gap', d);
  }
  return out;
}

// ---------- Kiểm tra căn hằng tuần ----------
const GC = `SELECT c.*, e.code, e.name AS eq_name, e.status AS eq_status, u.full_name AS by, i.full_name AS impact_by_name, x.full_name AS cancelled_by_name FROM p0_gauge_checks c JOIN equipment e ON e.id = c.equipment_id
  LEFT JOIN users u ON u.id = c.user_id LEFT JOIN users i ON i.id = c.impact_by LEFT JOIN users x ON x.id = c.cancelled_by`;
const fixGC = (c) => ({ ...c, date: day(c.check_date) });
const gaugeChecks = async (ids, from, to) => (await db.many(`${GC} WHERE c.equipment_id = ANY($1::int[]) AND c.check_date BETWEEN $2::date AND $3::date ORDER BY c.check_date, c.id`, [ids, from, to])).map(fixGC);
const gaugeCheck = async (id) => { const r = /^\d{1,9}$/.test(String(id)) ? await db.one(`${GC} WHERE c.id = $1`, [id]) : null; return r ? fixGC(r) : null; };
// Máy có phần "Trước" Không đạt từ 2 lần trong 3 tháng → [{ equipment_id, code, n, text }]
async function trends(ids = null) {
  const R = await rules(), today = h.todayVN(), ms = await machines(ids);
  if (!ms.length) return [];
  const list = await gaugeChecks(ms.map((m) => m.id), h.addMonths(today, -R.trend_months), today);
  return ms.map((m) => ({ equipment_id: m.id, code: m.code, n: P.inTrend(list.filter((c) => c.equipment_id === m.id), today, R), text: P.trendText(m.code) })).filter((x) => x.n >= R.trend_n);
}

// Kết quả Không đạt làm máy ngừng sử dụng: "Hỏng / chờ sửa". Chỉ trở lại qua luồng QF 16-08. → true nếu vừa đổi.
async function markBroken(t, equipmentId) {
  return (await t.query("UPDATE equipment SET status = 'broken', updated_at = now() WHERE id = $1 AND status NOT IN ('broken', 'retired') RETURNING id", [equipmentId])).rows.length > 0;
}

// ---------- QF 16-25 ----------
const REC = `SELECT r.*, k.id, k.equipment_id, k.performed_at, k.result, k.decision, k.decided_at, k.followup_note, k.notes, k.cancelled_at, k.cancel_reason, e.code, e.name AS eq_name, e.model, e.status AS eq_status,
    u.full_name AS by_name, a.full_name AS approved_by_name, c.full_name AS cancelled_by_name, d.full_name AS decided_by_name
  FROM p0_records r JOIN checks k ON k.id = r.check_id JOIN equipment e ON e.id = k.equipment_id
  LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN users a ON a.id = r.approved_by LEFT JOIN users c ON c.id = k.cancelled_by LEFT JOIN users d ON d.id = k.decided_by`;
const fixRec = (r) => (r ? { ...r, form: 'QF 16-25', date: vnDay(r.performed_at) } : null);
const record = async (id) => (/^\d{1,9}$/.test(String(id)) ? fixRec(await db.one(`${REC} WHERE r.check_id = $1`, [id])) : null);
const recordsOf = async (equipmentId = null) => (await db.many(`${REC} WHERE ($1::int IS NULL OR k.equipment_id = $1) ORDER BY k.performed_at DESC, k.id DESC LIMIT 100`, [equipmentId])).map(fixRec);
async function periodicItem(equipmentId) {
  const it = (await CE.loadItems(db, equipmentId)).find((i) => i.method === 'p0_periodic');
  if (!it) return null;
  for (const c of ['nominal', 'lower_limit', 'upper_limit', 'resolution', 'ref_resolution', 'u_other']) it[c] = N(it[c]);
  it.T = it.lower_limit !== null && it.upper_limit !== null ? (it.upper_limit - it.lower_limit) / 2 : null;
  return it;
}

// Mẫu QC gần nhất trong hôm nay → { id, qc_grade } | null
const qcToday = (id) => db.one(`SELECT id, qc_grade FROM checks WHERE equipment_id = $1 AND qc_grade IS NOT NULL AND cancelled_at IS NULL AND (performed_at AT TIME ZONE '${h.TZ}')::date = $2::date ORDER BY performed_at DESC, id DESC LIMIT 1`, [id, h.todayVN()]);

// ---------- Tổng quan, nhắc việc ----------
// machines: [{ …máy, day, gauge, en, qc, periodic, trend }]; todo: [{ code, name, what, who, url, late }]
async function overview(today = h.todayVN()) {
  const R = await rules(), ms = await machines(), week = mondayOf(today), month = `${today.slice(0, 7)}-01`, from = week < month ? week : month, soon = h.addDays(today, 30), todo = [];
  if (!ms.length) return { today, machines: [], todo, trends: [], week };
  const ids = ms.map((m) => m.id);
  const [checks, tr, gs, items, last, qcs, idle, recs, days] = await Promise.all([
    gaugeChecks(ids, h.addMonths(today, -12), today), trends(), gauges({ activeOnly: true }),
    db.many("SELECT id, equipment_id, method, frequency, plan_months FROM equipment_check_items WHERE equipment_id = ANY($1::int[]) AND active AND method IN ('xchart', 'en', 'p0_periodic') ORDER BY seq, id", [ids]),
    db.many(`SELECT v.check_item_id AS id, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date)::text AS last, MAX((k.performed_at AT TIME ZONE '${h.TZ}')::date) FILTER (WHERE v.verdict = 'pass' OR k.decision = 'allow')::text AS ok
             FROM check_values v JOIN checks k ON k.id = v.check_id WHERE k.equipment_id = ANY($1::int[]) AND k.cancelled_at IS NULL AND v.check_item_id IS NOT NULL GROUP BY v.check_item_id`, [ids]),
    db.many(`SELECT DISTINCT ON (equipment_id) equipment_id, id, qc_grade FROM checks WHERE equipment_id = ANY($1::int[]) AND qc_grade IS NOT NULL AND cancelled_at IS NULL AND (performed_at AT TIME ZONE '${h.TZ}')::date = $2::date ORDER BY equipment_id, performed_at DESC`, [ids, today]),
    db.many('SELECT equipment_id, idle_date::text AS d FROM equipment_idle_days WHERE equipment_id = ANY($1::int[]) AND idle_date >= $2::date', [ids, from]),
    db.many(`${REC} WHERE r.approved_at IS NULL AND k.cancelled_at IS NULL ORDER BY k.performed_at`), dayStates(ids, today),
  ]);
  const cal = await getSetting('work_calendar'), T = require('./maint-tasks'), out = [];
  recs.map(fixRec).forEach((r) => todo.push({ code: r.code, name: r.eq_name, what: `${r.result === 'inconclusive' && !r.decision ? 'Quyết định cho' : 'Xác nhận'} biên bản QF 16-25 ngày ${h.fmtDate(r.date)} (${h.labels.checkResult[r.result]})`, who: (r.result === 'inconclusive' && !r.decision) ? 'Trưởng phòng' : 'PT.TB', url: `/p0/records/${r.check_id}` }));
  for (const m of ms) {
    const mine = checks.filter((c) => c.equipment_id === m.id && !c.cancelled_at), it = (k) => items.find((i) => i.equipment_id === m.id && i.method === k) || null, l = (i) => (i && last.find((x) => x.id === i.id)) || {};
    const en = it('en'), per = it('p0_periodic'), qcItem = it('xchart'), g = mine[mine.length - 1] || null, running = RUNNING.includes(m.status);
    const add = (what, who, url, late = false) => todo.push({ code: m.code, name: m.name, what, who, url, late });
    mine.filter((c) => c.before.verdict === 'fail' && !c.impact_at).forEach((c) => add(`Căn "Trước" Không đạt ngày ${h.fmtDate(c.date)}: đánh giá ảnh hưởng đến kết quả đã thử`, 'PT.TB', `/p0/gauge/${c.id}`, c.date < today));
    // Trong tuần này máy có ít nhất 1 ngày làm việc tính tới hôm nay thì mới nhắc.
    const off = new Set(idle.filter((x) => x.equipment_id === m.id).map((x) => x.d));
    const worked = (a) => { for (let d = a; d <= today; d = h.addDays(d, 1)) if (T.isWorkday(d, cal, off)) return true; return false; }, works = worked(week);
    const gDone = mine.some((c) => c.date >= week && c.gauge.purpose === 'gap_cal'), em = CE.enMonth(l(en).last || null, today);
    if (running && works && !gDone) add('Tuần này chưa kiểm tra độ dày bằng căn (đo trước khi hiệu chuẩn khe hở)', 'KNV', `/p0/${m.id}/gauge`);
    // Mẫu chuẩn: 1 lần/tháng, sau ngày 7 mà chưa đo thì quá hạn (HD 16-12 mục 8.2).
    if (running && en && !em.done && worked(month)) add(CE.enText(em, h), 'PT.TB', `/checks/new?equipment_id=${m.id}&scope=periodic`, em.late);
    const lastOk = l(per).ok || null, due = per ? (lastOk ? CE.nextDueOf(per.frequency, lastOk, h) : today) : null;
    if (per && due && due <= soon) add(lastOk ? `Kiểm tra định kỳ (QF 16-25): ${due < today ? 'quá hạn' : 'hạn'} ${h.fmtDate(due)}` : 'Chưa có biên bản kiểm tra định kỳ (QF 16-25)', 'PT.TB', `/p0/${m.id}/periodic`, !!lastOk && due < today);
    out.push({ ...m, day: days.get(m.id), qc: qcs.find((k) => k.equipment_id === m.id) || null, qcItem, gauge: g, gDone, en: l(en).last || null, enItem: en, eDone: em.done, eLate: em.late, periodic: { item: per, last: lastOk, due }, trend: tr.find((x) => x.equipment_id === m.id) || null, idle: off.has(today) });
  }
  gs.forEach((g) => { const w = P.certWarn(g, today, R); if (w) todo.push({ code: g.code, name: 'Căn chuẩn độ dày', what: w.text, who: 'PT.TB', url: '/p0/gauges', late: w.late }); });
  return { today, week, machines: out, todo, trends: tr };
}

module.exports = { rules, machines, machine, isP0, fixGauge, gauges, daily, fixDaily, dayState, gate, doneDates, gaugeChecks, gaugeCheck, trends, markBroken, record, recordsOf, periodicItem, qcToday, overview, vnDay };
