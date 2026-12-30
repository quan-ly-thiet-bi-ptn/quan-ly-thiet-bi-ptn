// Kế hoạch năm theo biểu mẫu TT 16 + phê duyệt của Trưởng phòng (F1):
//   QF 16-05 kế hoạch kiểm tra giữa 2 kỳ HC · QF 16-02 kế hoạch bảo trì · QF 16-02-1 tổng hợp sau bảo trì bên ngoài
//   QF 16-21 kế hoạch vận hành thiết bị ít sử dụng.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const KINDS = Object.keys(h.labels.planKind);

function readYear(v) {
  const y = Number.parseInt(v, 10);
  const now = Number(h.todayVN().slice(0, 4));
  return y >= 2000 && y <= 2100 ? y : now;
}

async function approvalOf(kind, year) {
  return db.one(
    `SELECT p.*, u.full_name AS approved_by_name FROM plan_approvals p LEFT JOIN users u ON u.id = p.approved_by WHERE p.kind = $1 AND p.year = $2`,
    [kind, year]);
}

// Tháng (1–12) trong năm có lịch theo hạn kế tiếp + chu kỳ (tháng).
function plannedMonths(anchor, months, year) {
  if (!months || months < 1) return [];
  const [y0, m0] = anchor ? anchor.split('-').map(Number) : [year, 1];
  const base = y0 * 12 + m0;
  const out = [];
  for (let m = 1; m <= 12; m += 1) if (((year * 12 + m - base) % months + months) % months === 0) out.push(m);
  return out;
}

// "tháng 4" / "tháng 4, 10" / "tháng 4 và 10" trong kế hoạch bảo trì bên ngoài.
function monthsFromText(text) {
  const m = /tháng\s+([\d\s,;và-]+)/i.exec(text || '');
  if (!m) return [];
  return [...new Set((m[1].match(/\d{1,2}/g) || []).map(Number).filter((x) => x >= 1 && x <= 12))];
}
// Chu kỳ bảo trì bên ngoài ghi trong văn bản: "1 năm/lần", "6 tháng/lần", "2 đợt/năm" → số tháng; không ghi → null.
function cycleFromText(text) {
  const t = String(text || '').toLowerCase();
  let m = /(\d+)\s*năm\s*\/\s*lần/.exec(t); if (m) return 12 * Number(m[1]);
  m = /(\d+)\s*tháng\s*\/\s*lần/.exec(t); if (m) return Number(m[1]);
  m = /(\d+)\s*(?:đợt|lần)\s*\/\s*năm/.exec(t); if (m && Number(m[1]) > 0) return Math.round(12 / Number(m[1]));
  return null;
}

// E3: các tháng bảo trì bên ngoài trong năm. Neo = tháng ghi trong kế hoạch (nếu đúng năm) hoặc hạn bảo trì kế tiếp;
// lặp theo chu kỳ (văn bản ghi chu kỳ → dùng; không ghi → chu kỳ bảo trì của thiết bị) → chu kỳ 6 tháng hiện 2 đợt.
function externalMonths(text, intervalMonths, nextDate, year) {
  const ext = String(text || '');
  if (!ext) return [];
  const cycle = cycleFromText(ext) || (intervalMonths > 0 && intervalMonths < 12 ? intervalMonths : 12);
  const yearInText = /\b(20\d{2})\b/.exec(ext);
  const listed = monthsFromText(ext);
  let anchor = null;
  if (listed.length && (!yearInText || Number(yearInText[1]) === year)) {
    if (listed.length >= 12 / cycle) return listed.sort((a, b) => a - b); // kế hoạch đã ghi đủ các đợt
    anchor = `${year}-${String(listed[0]).padStart(2, '0')}`;
  } else if (listed.length && yearInText) {
    anchor = `${yearInText[1]}-${String(listed[0]).padStart(2, '0')}`; // kế hoạch năm khác → lặp tiếp theo chu kỳ
  } else if (nextDate) {
    anchor = String(nextDate).slice(0, 7);
  }
  return anchor ? plannedMonths(anchor, cycle, year) : [];
}

// "3 tháng/lần" / "hằng ngày" / "hằng tuần" trong nội dung bảo trì nội bộ.
function internalCycle(text) {
  const s = String(text || '').toLowerCase();
  if (/(hàng|hằng) ngày|mỗi ngày/.test(s)) return 'daily';
  if (/(hàng|hằng) tuần|mỗi tuần/.test(s)) return 'weekly';
  const m = /(\d+)\s*tháng\s*\/\s*lần/.exec(s);
  if (m) return Number(m[1]);
  if (/(\d+)\s*năm\s*\/\s*lần/.test(s)) return 12 * Number(/(\d+)\s*năm/.exec(s)[1]);
  return null;
}

const CE = require('../check-eval');
const R = require('../reports');
const { pickCurrent } = require('../cal-current');
const { sendFormXlsx, sendXlsx } = require('../xlsx');

// D5 #1, #2 / D6.1: QF 16-05 lập từ chỉ tiêu GIỮA KỲ đang dùng (không gồm kiểm tra hằng ngày / mỗi lần sử dụng).
// Một dòng / thiết bị; thiếu giới hạn → "Chưa quy định" và không cho phê duyệt.
const ITEM_PER_YEAR = { weekly: '52', monthly: '12', '3m': '4', '6m': '2', '12m': '1', procedure: 'Theo HD', daily: 'Hằng ngày', each_use: 'Mỗi lần sử dụng' };
function planRowsFromItems(items, year) {
  const byEq = new Map();
  for (const it of items) {
    if (it.category !== 'periodic' || !it.active) continue;
    if (!byEq.has(it.equipment_id)) byEq.set(it.equipment_id, { id: it.equipment_id, code: it.code, name: it.name_eq, lines: [] });
    const lim = CE.limitText(it);
    const months = (it.plan_months || '').split(',').map((x) => Number(x)).filter((m) => m >= 1 && m <= 12);
    const st = CE.FREQ_STEP[it.frequency];
    const when = it.method === 'en' && it.frequency === 'monthly' ? 'Hằng tháng' : months.length ? months.map((m) => `T${m}`).join(', ')
      : st && st.months ? plannedMonths(it.next_intermediate_check_date, st.months, year).map((m) => `T${m}`).join(', ') : (it.frequency === 'weekly' ? 'Hằng tuần' : '');
    byEq.get(it.equipment_id).lines.push({
      group: it.group_code, content: [it.name, CE.nominalText(it) && !it.name.includes(CE.nominalText(it)) ? `(${CE.nominalText(it)})` : ''].filter(Boolean).join(' '),
      limit: lim || null, per_year: CE.MOONEY[it.method] && months.length ? String(months.length) : ITEM_PER_YEAR[it.frequency] || '', when, note: [it.form_code, it.ref_code || it.material_code].filter(Boolean).join(' · '),
    });
  }
  return [...byEq.values()];
}

const PER_YEAR = { daily: 'Hằng ngày', weekly: '52', '2w': '26', '1m': '12', '3m': '4', '6m': '2', '12m': '1' };
const STEP = { '1m': 1, '3m': 3, '6m': 6, '12m': 12 };

// Bộ lọc chung của báo cáo (PHẦN G): loại thiết bị / vị trí. Bản đã lọc chỉ để xem – không phê duyệt.
async function readFilter(query) {
  const f = { category: h.str(query.category, 100) || '', location: h.str(query.location, 160) || '' };
  const cat = await db.many("SELECT kind, name FROM catalog_items WHERE kind IN ('category', 'location') ORDER BY lower(name)");
  f.categories = cat.filter((x) => x.kind === 'category').map((x) => x.name);
  f.locations = cat.filter((x) => x.kind === 'location').map((x) => x.name);
  f.on = !!(f.category || f.location);
  f.match = (e) => (!f.category || e.category === f.category) && (!f.location || e.location === f.location);
  return f;
}

// G4 – QF 16-04: danh mục + kế hoạch hiệu chuẩn năm.
async function calibrationPlan(year, filter) {
  const today = h.todayVN();
  const list = (await db.many(`SELECT * FROM equipment WHERE status <> 'retired' AND requires_calibration ORDER BY ${h.eqOrder('')}`)).filter(filter.match);
  const ids = list.map((e) => e.id);
  const cals = await db.many(
    "SELECT id, equipment_id, performed_date, due_date, approved_at FROM calibrations WHERE equipment_id = ANY($1::int[]) AND type <> 'intermediate_check'", [ids]);
  const done = new Map();
  const current = new Map();
  for (const e of list) {
    const mine = cals.filter((c) => c.equipment_id === e.id);
    done.set(e.id, mine.map((c) => String(c.performed_date).slice(0, 10)).filter((d) => d.startsWith(String(year))));
    pickCurrent(mine, today).certs.forEach((c) => current.set(c.id, e.id));
  }
  const pts = await db.many('SELECT calibration_id, required_accuracy, accuracy_value, accuracy_unit FROM calibration_points WHERE calibration_id = ANY($1::int[]) ORDER BY calibration_id, seq, id', [[...current.keys()]]);
  const points = new Map();
  pts.forEach((p) => { const k = current.get(p.calibration_id); if (!points.has(k)) points.set(k, []); points.get(k).push(p); });
  return R.calibrationPlanTable(list, { year, today, done, points });
}

router.get('/plans/:kind', async (req, res, next) => {
  const xlsx = /\.xlsx$/.test(req.params.kind);
  const urlKind = req.params.kind.replace(/\.xlsx$/, '');
  const kind = { check: 'check', maintenance: 'maintenance', 'maintenance-external': 'maintenance_external', 'rarely-used': 'rarely_used', calibration: 'calibration' }[urlKind];
  if (!kind) return next();
  const year = readYear(req.query.year);
  const today = h.todayVN();
  const filter = await readFilter(req.query);
  // Bản lọc không mang chữ phê duyệt của kế hoạch đầy đủ.
  const approval = kind === 'maintenance_external' || filter.on ? null : await approvalOf(kind, year);
  const sendTable = (table) => sendFormXlsx(res, `${table.formCode.replace(/\s+/g, '-')}-${year}.xlsx`, table, {
    pr: res.locals.pr, dateText: approval ? h.fmtDate(approval.approved_at) : `……/……/${year}`,
    signs: [{ title: 'NGƯỜI LẬP', name: req.user.full_name }, { title: 'PHÊ DUYỆT', name: approval ? approval.approved_by_name : '' }],
  });
  if (kind === 'calibration') {
    const table = await calibrationPlan(year, filter);
    if (xlsx) return sendTable(table);
    return res.render('reports/form', { table, year, filter, approval, basePath: '/plans/calibration', approvable: true, backHref: '/calibrations' });
  }
  let rows = [];
  let fromItems = false;
  if (kind === 'check') {
    const items = await db.many(
      `SELECT i.*, e.code, e.category AS eq_category, e.location AS eq_location, e.name AS name_eq, e.next_intermediate_check_date, r.code AS ref_code, m.code AS material_code
       FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id
       LEFT JOIN equipment r ON r.id = i.reference_equipment_id LEFT JOIN reference_materials m ON m.id = i.reference_material_id
       WHERE e.status <> 'retired' AND e.requires_intermediate_check AND i.active AND i.category = 'periodic'
       ORDER BY ${h.eqOrder('e')}, i.seq, i.id`);
    if (items.length) { rows = planRowsFromItems(items.filter((x) => filter.match({ category: x.eq_category, location: x.eq_location })), year); fromItems = true; }
  }
  if (kind === 'check' && fromItems) {
    // đã lập từ chỉ tiêu ở trên
  } else if (kind === 'check') {
    rows = await db.many(
      `SELECT * FROM equipment WHERE status <> 'retired' AND requires_intermediate_check ORDER BY ${h.eqOrder('')}`);
    rows.forEach((e) => {
      e.per_year = e.intermediate_check_interval === 'samples' ? `${e.intermediate_check_samples || '…'} mẫu/lần` : PER_YEAR[e.intermediate_check_interval] || '';
      const step = STEP[e.intermediate_check_interval];
      e.when = step ? plannedMonths(e.next_intermediate_check_date, step, year).map((m) => `T${m}`).join(', ') : (e.intermediate_check_interval ? 'Cả năm' : '');
    });
  } else if (kind === 'maintenance') {
    rows = await db.many(`SELECT * FROM equipment WHERE status <> 'retired' AND requires_maintenance ORDER BY ${h.eqOrder('')}`);
    const done = await db.many(
      `SELECT equipment_id, EXTRACT(MONTH FROM performed_date)::int AS m, provider_type FROM maintenance
       WHERE kind = 'preventive' AND status = 'done' AND EXTRACT(YEAR FROM performed_date) = $1`, [year]);
    rows.forEach((e) => {
      const cyc = internalCycle(e.internal_maintenance);
      e.n = cyc === 'daily' || cyc === 'weekly' ? [] : plannedMonths(null, typeof cyc === 'number' ? cyc : null, year);
      e.n_note = cyc === 'daily' ? '(1)' : cyc === 'weekly' ? '(2)' : '';
      e.b = externalMonths(e.external_maintenance_plan, e.maintenance_interval_months, e.next_maintenance_date, year);
      e.doneN = done.filter((d) => d.equipment_id === e.id && d.provider_type !== 'external').map((d) => d.m);
      e.doneB = done.filter((d) => d.equipment_id === e.id && d.provider_type === 'external').map((d) => d.m);
    });
  } else if (kind === 'maintenance_external') {
    rows = await db.many(
      `SELECT m.*, e.code, e.name, e.purpose, e.location, e.category FROM maintenance m JOIN equipment e ON e.id = m.equipment_id
       WHERE m.provider_type = 'external' AND m.kind <> 'incident' AND EXTRACT(YEAR FROM COALESCE(m.performed_date, m.reported_date)) = $1
       ORDER BY COALESCE(m.performed_date, m.reported_date), ${h.eqOrder('e')}`, [year]);
  } else {
    rows = await db.many(`SELECT * FROM equipment WHERE status <> 'retired' AND rarely_used ORDER BY ${h.eqOrder('')}`);
  }
  if (!fromItems) rows = rows.filter(filter.match);
  if (xlsx) return sendTable(R.planTable(kind, year, rows, fromItems));
  const missingLimits = fromItems ? rows.filter((r) => r.lines.some((l) => !l.limit)).map((r) => r.code) : [];
  res.render('plans/show', { kind, year, rows, approval, today, urlKind, fromItems, missingLimits, filter });
});

router.post('/plans/:kind/:year/approve', requirePerm('plan.approve'), async (req, res, next) => {
  const kind = { check: 'check', maintenance: 'maintenance', 'rarely-used': 'rarely_used', calibration: 'calibration' }[req.params.kind];
  if (!kind || !KINDS.includes(kind)) return next();
  const year = readYear(req.params.year);
  const note = h.str(req.body.note, 300);
  if (kind === 'check') {
    const miss = await db.many(
      `SELECT DISTINCT e.code FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id
       WHERE e.status <> 'retired' AND e.requires_intermediate_check AND i.active AND i.category = 'periodic'
         AND (i.lower_limit IS NULL OR i.upper_limit IS NULL) AND COALESCE(TRIM(i.limit_text), '') = ''`);
    if (miss.length) {
      flash(req, 'error', `Chưa phê duyệt được: chưa quy định giới hạn cho ${miss.map((x) => x.code).join(', ')} (D5 #1).`);
      return res.redirect(`/plans/${req.params.kind}?year=${year}`);
    }
  }
  await db.query(
    `INSERT INTO plan_approvals (kind, year, approved_by, approved_at, note) VALUES ($1, $2, $3, now(), $4)
     ON CONFLICT (kind, year) DO UPDATE SET approved_by = EXCLUDED.approved_by, approved_at = now(), note = EXCLUDED.note`,
    [kind, year, req.user.id, note]);
  await audit(req, 'approve', 'plan', year, `${h.labels.planKind[kind]} năm ${year}${note ? ': ' + note : ''}`);
  flash(req, 'success', `Đã phê duyệt ${h.labels.planKind[kind].toLowerCase()} năm ${year}.`);
  res.redirect(`/plans/${req.params.kind}?year=${year}`);
});

router.post('/plans/:kind/:year/unapprove', requirePerm('plan.approve'), async (req, res, next) => {
  const kind = { check: 'check', maintenance: 'maintenance', 'rarely-used': 'rarely_used', calibration: 'calibration' }[req.params.kind];
  if (!kind) return next();
  const year = readYear(req.params.year);
  await db.query('DELETE FROM plan_approvals WHERE kind = $1 AND year = $2', [kind, year]);
  await audit(req, 'delete', 'plan', year, `Huỷ phê duyệt ${h.labels.planKind[kind].toLowerCase()} năm ${year}`);
  flash(req, 'info', 'Đã huỷ phê duyệt để chỉnh sửa kế hoạch.');
  res.redirect(`/plans/${req.params.kind}?year=${year}`);
});

// G1 – QF 16-01: danh sách thiết bị năm.
router.get(['/reports/qf-16-01', '/reports/qf-16-01.xlsx'], async (req, res) => {
  const year = readYear(req.query.year);
  const filter = await readFilter(req.query);
  const retired = req.query.retired === '1';
  const list = (await db.many(`SELECT * FROM equipment ${retired ? '' : "WHERE status <> 'retired'"} ORDER BY ${h.eqOrder('')}`)).filter(filter.match);
  const freqs = new Map();
  (await db.many('SELECT equipment_id, frequency FROM equipment_check_items WHERE active')).forEach((x) => { if (!freqs.has(x.equipment_id)) freqs.set(x.equipment_id, []); freqs.get(x.equipment_id).push(x.frequency); });
  const table = R.equipmentListTable(list, { year, freqs });
  if (req.path.endsWith('.xlsx')) {
    return sendFormXlsx(res, `QF-16-01-${year}.xlsx`, table, { pr: res.locals.pr, dateText: `……/……/${year}`, signs: [{ title: 'NGƯỜI LẬP', name: req.user.full_name }, { title: 'PHÊ DUYỆT', name: '' }] });
  }
  return res.render('reports/form', { table, year, filter: { ...filter, retired }, approval: null, basePath: '/reports/qf-16-01', approvable: false, backHref: '/reports' });
});

// G8 – báo cáo định kỳ tháng / quý / năm.
router.get(['/reports/periodic', '/reports/periodic.xlsx'], async (req, res) => {
  const PR = require('../period-report');
  const today = h.todayVN();
  const type = h.oneOf(req.query.type, ['month', 'quarter', 'year'], 'month');
  const n = h.intOrNull(req.query.n) || (type === 'quarter' ? Math.ceil(Number(today.slice(5, 7)) / 3) : Number(today.slice(5, 7)));
  const period = PR.periodRange(type, readYear(req.query.year), n);
  const filter = await readFilter(req.query);
  const equipment = (await db.many(`SELECT * FROM equipment ORDER BY ${h.eqOrder('')}`)).filter(filter.match);
  const ids = equipment.map((e) => e.id);
  const [calibrations, checks, maintenance] = await Promise.all([
    db.many(`SELECT c.equipment_id, c.performed_date, c.result, e.code, e.name FROM calibrations c JOIN equipment e ON e.id = c.equipment_id
             WHERE c.equipment_id = ANY($1::int[]) AND c.type <> 'intermediate_check' AND c.performed_date BETWEEN $2 AND $3`, [ids, period.from, period.to]),
    db.many(`SELECT k.equipment_id, to_char(k.performed_at AT TIME ZONE '${h.TZ}', 'YYYY-MM-DD') AS performed_date, k.result, e.code, e.name FROM checks k JOIN equipment e ON e.id = k.equipment_id
             WHERE k.equipment_id = ANY($1::int[]) AND k.cancelled_at IS NULL AND (k.performed_at AT TIME ZONE '${h.TZ}')::date BETWEEN $2 AND $3`, [ids, period.from, period.to]),
    db.many(`SELECT m.id, m.equipment_id, m.kind, m.title, m.status, m.reported_date, m.performed_date, m.cost, m.provider_type,
               to_char(m.released_at AT TIME ZONE '${h.TZ}', 'YYYY-MM-DD') AS released_date
             FROM maintenance m WHERE m.equipment_id = ANY($1::int[])`, [ids]),
  ]);
  const r = PR.buildReport({ period, today, equipment, calibrations, checks, maintenance });
  if (req.path.endsWith('.xlsx')) return sendXlsx(res, `bao-cao-thiet-bi-${period.year}-${{ month: 'thang', quarter: 'quy', year: 'nam' }[period.type]}${period.type === 'year' ? '' : '-' + period.n}.xlsx`, PR.reportSheets(r));
  return res.render('reports/periodic', { r, today, filter, money: PR.money });
});

router.get('/reports', async (req, res) => {
  const year = readYear(req.query.year);
  const approvals = await db.many('SELECT p.kind, p.approved_at, u.full_name AS by_name FROM plan_approvals p LEFT JOIN users u ON u.id = p.approved_by WHERE p.year = $1', [year]);
  res.render('reports/index', { title: 'Báo cáo & biểu mẫu', year, approvals: Object.fromEntries(approvals.map((a) => [a.kind, a])) });
});

module.exports = router;
module.exports.plannedMonths = plannedMonths;
module.exports.planRowsFromItems = planRowsFromItems;
module.exports.monthsFromText = monthsFromText;
module.exports.externalMonths = externalMonths;
module.exports.cycleFromText = cycleFromText;
module.exports.internalCycle = internalCycle;
