// D7.4 – QF 16-10 lần 02: bản in theo tháng × máy × chỉ tiêu và xem xét tháng của PT.TB.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const X = require('../xchart');
const Q = require('../qc');
const C = require('../care');
const PS = require('../pressure-store');
const CE = require('../check-eval');
const { buildMonth } = require('../month-1610');
const { buildMonth1624 } = require('../month-1624');
const P0 = require('../p0');
const P0S = require('../p0-store');
const { renderChart } = require('../xchart-svg');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const day = (d) => (d ? String(d).slice(0, 10) : null);
const validMonth = (s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s || '') && s >= '2020-01';
const shift = (m, n) => h.addMonths(`${m}-01`, n).slice(0, 7);

async function enOf(equipmentId, month) {
  const rows = await db.many(
    `SELECT k.id, k.performed_at, k.notes, k.en_action, v.name, v.measured, v.verdict, v.params, u.full_name AS by, m.certificate_no, m.expiry_date
     FROM check_values v JOIN checks k ON k.id = v.check_id LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN reference_materials m ON m.id = (v.params -> 'meta' -> 'material' ->> 'id')::int
     WHERE k.equipment_id = $1 AND v.decision_rule = 'en' AND k.cancelled_at IS NULL AND to_char(k.performed_at AT TIME ZONE '${h.TZ}', 'YYYY-MM') = $2 ORDER BY k.performed_at, k.id, v.seq`, [equipmentId, month]);
  const A = require('../use-status').EN_ACTION;
  return rows.map((r) => {
    const p = r.params || {}, i = p.input || {}, m = (p.meta && p.meta.material) || {};
    return { date: Q.vnDay(r.performed_at), material: m.code || r.name, certificate: r.certificate_no, expiry: day(m.expiry_date) || day(r.expiry_date), assigned: Number(i.assigned), U_ref: Number(i.U_ref), U_lab: Number(i.U_lab),
      readings: CE.parseReadings(p.meta && p.meta.raw && p.meta.raw.readings, p.meta && p.meta.unit).values, measured: Number(r.measured), En: p.En === undefined || p.En === null ? null : Number(p.En), verdict: r.verdict, by: r.by, notes: [r.en_action && r.verdict !== 'pass' ? `Xử lý: ${A[r.en_action]}` : '', p.gate ? `${p.gate.text.replace(/^Kiểm tra máy P0 trong ngày: /, 'Đo khi ')} – ${p.gate.reason}` : '', r.notes || ''].filter(Boolean).join('; ') };
  });
}

async function load(item, month) {
  const from = `${month}-01`, to = h.addDays(`${shift(month, 1)}-01`, -1);
  const [all, limits, en, tasks, logs, idle, maint, torque, reviews, pLimits, pChecks] = await Promise.all([
    Q.results(item.id, { withCancelled: false }), Q.limitsFor(item.id), enOf(item.equipment_id, month),
    db.many('SELECT * FROM maintenance_tasks WHERE equipment_id = $1 ORDER BY seq, id', [item.equipment_id]),
    db.many('SELECT l.*, u.full_name AS by FROM maintenance_task_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.equipment_id = $1 AND l.log_date BETWEEN $2 AND $3 ORDER BY l.log_date, l.id', [item.equipment_id, from, to]),
    db.many('SELECT idle_date::text AS d FROM equipment_idle_days WHERE equipment_id = $1 AND idle_date BETWEEN $2 AND $3', [item.equipment_id, from, to]),
    db.many(`SELECT id, kind, title, status, performed_by, reported_date::text AS reported_date, performed_date::text AS performed_date FROM maintenance
             WHERE equipment_id = $1 AND (reported_date BETWEEN $2 AND $3 OR performed_date BETWEEN $2 AND $3) ORDER BY reported_date, id`, [item.equipment_id, from, to]),
    C.torqueOf(item.equipment_id),
    db.many('SELECT r.*, u.full_name AS by FROM monthly_reviews r LEFT JOIN users u ON u.id = r.reviewed_by WHERE r.check_item_id = $1 AND r.month = $2 ORDER BY r.reviewed_at DESC, r.id DESC', [item.id, month]),
    PS.limits([item.equipment_id]), PS.checks([item.equipment_id], from, to, { withCancelled: true }),
  ]);
  const results = all.filter((r) => r.date.startsWith(month));
  const live = logs.map(C.fixLog);
  const p0 = item.is_p0 ? await Promise.all([P0S.daily([item.equipment_id], from, to, { withCancelled: true }), P0S.gaugeChecks([item.equipment_id], from, to), P0S.recordsOf(item.equipment_id), P0S.rules()]) : null;
  const m = (p0 ? buildMonth1624 : buildMonth)({ ...(p0 ? { daily: p0[0], gauges: p0[1], records: p0[2], R: p0[3] } : {}), month, results, en, tasks: tasks.map(C.fixTask), logs: live.filter((l) => !l.cancelled_at), idle: idle.map((x) => x.d), maint, torque, pressure: { limits: pLimits, checks: pChecks } });
  // Giới hạn đã dùng để đánh giá trong tháng; chưa có kết quả thì lấy giới hạn đang áp dụng.
  const used = new Set(results.map((r) => r.qc_limit_id));
  const shown = used.size ? limits.filter((l) => used.has(l.id)) : [...Q.currentByLot(limits.filter((l) => l.approved_at && Q.vnDay(l.approved_at) <= to)).values()].filter((l) => Q.lotUsable(l, to));
  // Có số liệu mới, huỷ hoặc xử lý sau lần xem xét gần nhất?
  let changed = false;
  if (reviews.length) {
    const at = new Date(reviews[0].reviewed_at);
    const c = await db.one(`SELECT 1 AS x FROM checks WHERE equipment_id = $1 AND to_char(performed_at AT TIME ZONE '${h.TZ}', 'YYYY-MM') = $2
      AND GREATEST(created_at, handled_at, ca_submitted_at, ca_approved_at, cancelled_at) > $3 AND (qc_grade IS NOT NULL OR EXISTS (SELECT 1 FROM check_values v WHERE v.check_id = checks.id AND v.decision_rule = 'en')) LIMIT 1`, [item.equipment_id, month, reviews[0].reviewed_at]);
    changed = !!c || [...logs, ...pChecks, ...(p0 ? [...p0[0], ...p0[1]] : [])].some((l) => [l.created_at, l.cancelled_at, l.impact_at].some((x) => x && new Date(x) > at));
  }
  return { results, limits: shown, m, reviews, changed, pending: results.filter((r) => r.pending).length };
}

// Phần đầu QF 16-24: căn chuẩn và mẫu chuẩn đã dùng trong tháng; chưa có thì lấy đang cấu hình.
async function printP0(item, m, month) {
  const used = (await P0S.gaugeChecks([item.equipment_id], `${month}-01`, h.addDays(`${shift(month, 1)}-01`, -1))).filter((c) => !c.cancelled_at).map((c) => c.gauge);
  const gauges = used.length ? [...new Map(used.map((g) => [`${g.code}|${g.ref}|${g.provisional}`, g])).values()] : (await P0S.gauges({ activeOnly: true })).map(P0.snapGauge);
  const it = await db.one("SELECT i.u_lab, m.code, m.assigned_value, m.uncertainty, m.expiry_date FROM equipment_check_items i LEFT JOIN reference_materials m ON m.id = i.reference_material_id WHERE i.equipment_id = $1 AND i.method = 'en' AND i.active ORDER BY i.seq, i.id LIMIT 1", [item.equipment_id]);
  return { gauges, enItem: it, P0 };
}

router.get('/qc/:itemId/print', async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const today = h.todayVN(), month = validMonth(req.query.month) && req.query.month <= today.slice(0, 7) ? req.query.month : today.slice(0, 7);
  const [d, eq, R] = await Promise.all([load(item, month), db.one('SELECT * FROM equipment WHERE id = $1', [item.equipment_id]), Q.rules()]);
  const rules = (d.results.length && d.results[d.results.length - 1].qc.rules) || R;
  const svg = renderChart(d.results.map((r) => ({ value: r.value, grade: r.qc_grade, date: r.date, session: Q.SESSION[r.qc_session], lot: r.lot_code, CL: r.qc.CL, sigma: r.qc.sigma, tam: r.qc.status === 'tam', note: (r.qc.reasons || []).join('; ') })), rules, { unit: item.unit || '', title: `X-chart tháng ${month}` });
  const p0 = item.is_p0 ? await printP0(item, d.m, month) : {};
  res.render(item.is_p0 ? 'qc/print-1624' : 'qc/print-1610', { ...p0, item, eq, month, today, prev: shift(month, -1), next: shift(month, 1), R: rules, svg, X, Q, ...d });
});

router.post('/qc/:itemId/review', requirePerm('check.manage'), async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const month = req.body.month, comment = h.str(req.body.comment, 2000);
  if (!validMonth(month) || month > h.todayVN().slice(0, 7)) { flash(req, 'error', 'Tháng không hợp lệ.'); return res.redirect(`/qc/${item.id}`); }
  const back = `/qc/${item.id}?month=${month}#review`;
  if (!comment) { flash(req, 'error', 'Ghi nhận xét trước khi xác nhận đã xem xét.'); return res.redirect(back); }
  const d = await load(item, month);
  if (d.pending) { flash(req, 'error', `Chưa xác nhận được: còn ${d.pending} kết quả QC chưa xử lý xong trong tháng.`); return res.redirect(back); }
  const r = await db.one('INSERT INTO monthly_reviews (equipment_id, check_item_id, month, comment, reviewed_by) VALUES ($1, $2, $3, $4, $5) RETURNING id', [item.equipment_id, item.id, month, comment, req.user.id]);
  await audit(req, 'approve', 'monthly_review', r.id, `${item.code} – ${item.name}: đã xem xét ${item.is_p0 ? 'QF 16-24' : 'QF 16-10'} tháng ${month.split('-').reverse().join('/')} – ${comment}`);
  flash(req, 'success', `Đã ghi xem xét tháng ${month.split('-').reverse().join('/')}.`);
  res.redirect(back);
});

module.exports = router;
module.exports.loadMonth = load;
