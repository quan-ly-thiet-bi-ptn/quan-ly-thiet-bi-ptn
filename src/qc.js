// D7.1 – Dữ liệu mẫu QC (X-chart): đọc giới hạn, kết quả, đề nghị σ, việc chờ xử lý. Phép tính nằm ở src/xchart.js.
const db = require('./db');
const h = require('./helpers');
const X = require('./xchart');
const { getSetting } = require('./settings');

const n = (v) => (v === null || v === undefined ? null : Number(v));
const day = (d) => (d ? String(d).slice(0, 10) : null);
const vnDay = (ts) => h.tsToLocalInput(ts).slice(0, 10);
const SESSION = { sang: 'Sáng', chieu: 'Chiều' };
const STATE = { draft: 'Đang nhập', proposed: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Không duyệt' };
const STATUS = { tam: 'Tạm', chinh_thuc: 'Chính thức' };

const rules = () => getSetting('qc_rules');

const ITEM = `SELECT i.*, e.code, e.name AS eq_name, e.status AS eq_status, COALESCE(${require('./p0').SQL_P0('e')}, FALSE) AS is_p0 FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id`;
async function loadItem(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const it = await db.one(`${ITEM} WHERE i.id = $1 AND i.method = 'xchart'`, [id]);
  if (it) it.resolution = n(it.resolution);
  return it;
}
const itemsOf = (equipmentId) => db.many(`SELECT id, name FROM equipment_check_items WHERE equipment_id = $1 AND method = 'xchart' AND active ORDER BY seq, id`, [equipmentId]);

async function limitsFor(itemId) {
  const rows = await db.many(
    `SELECT l.*, m.code AS lot_code, m.lot_no, m.expiry_date, m.active AS lot_active, m.start_date, m.test_condition, c.full_name AS created_by_name, a.full_name AS approved_by_name
     FROM qc_limits l JOIN reference_materials m ON m.id = l.lot_id LEFT JOIN users c ON c.id = l.created_by LEFT JOIN users a ON a.id = l.approved_by
     WHERE l.check_item_id = $1 ORDER BY l.approved_at NULLS LAST, l.id`, [itemId]);
  rows.forEach((l) => { for (const c of ['cl', 'sigma', 'mr_bar', 'initial_sd']) l[c] = n(l[c]); });
  return rows;
}
const lotUsable = (m, date) => m.lot_active !== false && m.active !== false && (!m.expiry_date || day(m.expiry_date) >= date);
// Giới hạn đang áp dụng của mỗi lô = dòng duyệt gần nhất.
function currentByLot(limits) {
  const by = new Map();
  limits.filter((l) => l.state === 'approved').forEach((l) => by.set(l.lot_id, l));
  return by;
}
const latestOfficial = (limits) => limits.filter((l) => l.state === 'approved' && l.status === 'chinh_thuc').pop() || null;
// Lần tính / xem xét σ gần nhất (không kể lô mới chỉ lấy lại σ của máy).
const latestReview = (limits) => limits.filter((l) => l.state === 'approved' && l.mr_bar !== null).pop() || null;

async function results(itemId, { withCancelled = true } = {}) {
  const rows = await db.many(
    `SELECT k.*, v.id AS value_id, v.measured, v.params, m.code AS lot_code, u.full_name AS performed_by_name
     FROM checks k JOIN check_values v ON v.check_id = k.id LEFT JOIN reference_materials m ON m.id = k.qc_lot_id LEFT JOIN users u ON u.id = k.performed_by
     WHERE v.check_item_id = $1 AND k.qc_grade IS NOT NULL ${withCancelled ? '' : 'AND k.cancelled_at IS NULL'}
     ORDER BY k.performed_at, k.id`, [itemId]);
  rows.forEach((r) => { r.value = n(r.measured); r.qc = (r.params && r.params.qc) || {}; r.date = vnDay(r.performed_at); r.pending = pendingOf(r); });
  return rows;
}

// Việc còn thiếu của 1 kết quả: 'extra' (đo thêm), 'handling' (ghi xử lý) hoặc null.
function pendingOf(k) {
  if (k.cancelled_at) return null;
  const q = k.qc || (k.params && k.params.qc) || {};
  if (k.qc_grade === 'C' && q.needExtra && !k.qc_extra) return 'extra';
  if (!k.handling && (k.qc_grade === 'K' || (k.qc_grade === 'C' && q.needHandling))) return 'handling';
  return null;
}
// K còn mở cho tới khi phiếu hành động khắc phục được Trưởng phòng duyệt VÀ có QC đạt sau đó.
function openKs(rows) {
  const live = rows.filter((r) => !r.cancelled_at);
  return live.filter((r, i) => r.qc_grade === 'K').map((r) => {
    const passed = live.slice(live.indexOf(r) + 1).some((x) => x.result === 'pass');
    return { ...r, needPass: !passed, needCA: !r.ca_approved_at, submitted: !!r.ca_submitted_at };
  }).filter((r) => r.needPass || r.needCA);
}

// Lịch sử dùng cho quy tắc xu hướng: cùng lô, trước thời điểm đo; bắt đầu lại sau lần K đã khắc phục xong.
function trendHistory(rows, lotId, before) {
  const list = rows.filter((r) => !r.cancelled_at && r.qc_lot_id === lotId && new Date(r.performed_at) <= before);
  const k = list.map((r) => r.qc_grade === 'K' && !!r.ca_approved_at).lastIndexOf(true);
  return list.slice(k + 1).map((r) => ({ side: r.qc.side, zone: r.qc.zone }));
}

// Đề nghị σ chính thức (lần đầu) hoặc nhắc xem xét lại (6 tháng / sau sửa chữa, hiệu chuẩn).
async function sigmaProposal(item, limits, rows, R, today) {
  const cur = [...currentByLot(limits).values()].filter((l) => lotUsable(l, today));
  if (!cur.length) return null;
  const last = latestReview(limits);
  const since = last ? new Date(last.approved_at) : null;
  const s = X.officialSigma(rows.filter((r) => !r.cancelled_at && r.pending !== 'extra' && (!since || new Date(r.performed_at) > since))
    .map((r) => ({ value: r.value, lot_id: r.qc_lot_id, date: r.date, ts: new Date(r.performed_at).toISOString(), grade: r.qc_grade })), R);
  if (!last) return { kind: 'first', due: s.ready, s, lots: cur, reasons: [] };
  const reasons = [];
  if (h.addMonths(vnDay(last.approved_at), R.review_months) <= today) reasons.push(`Đã ${R.review_months} tháng từ lần xem xét σ gần nhất (${h.fmtDate(vnDay(last.approved_at))})`);
  const ev = await db.many(
    `SELECT title, COALESCE(performed_date, reported_date)::text AS d FROM maintenance WHERE equipment_id = $1 AND kind = 'repair' AND status = 'done' AND COALESCE(performed_date, reported_date) >= $2::date AND created_at > $3
     UNION ALL SELECT 'Hiệu chuẩn', performed_date::text FROM calibrations WHERE equipment_id = $1 AND type <> 'intermediate_check' AND performed_date >= $2::date AND created_at > $3`,
    [item.equipment_id, vnDay(last.approved_at), last.approved_at]);
  ev.forEach((x) => reasons.push(`Sau lần xem xét σ có: ${x.title} (${h.fmtDate(x.d)})`));
  return { kind: 'review', due: reasons.length > 0, s, lots: cur, reasons, last };
}

// Có kết quả En ≤ 1 trong số ngày gần đây (điều kiện khi duyệt giới hạn lô).
async function recentEn(equipmentId, days, today) {
  return db.one(
    `SELECT k.performed_at, v.name, v.error_value FROM check_values v JOIN checks k ON k.id = v.check_id
     WHERE k.equipment_id = $1 AND v.decision_rule = 'en' AND v.verdict = 'pass' AND k.cancelled_at IS NULL AND (k.performed_at AT TIME ZONE '${h.TZ}')::date >= $2::date
     ORDER BY k.performed_at DESC LIMIT 1`, [equipmentId, h.addDays(today, -days)]);
}

// Mẫu chuẩn mà lần đo gần nhất có En > 1 → { name, error_value, performed_at } | null. Xét riêng từng mẫu chuẩn của máy.
async function openEnFail(equipmentId) {
  const CE = require('./check-eval');
  return CE.openEn(await db.many(
    `SELECT v.check_item_id AS item, ${CE.SQL_EN_MAT} AS mat, v.name, v.verdict, v.error_value, k.performed_at
     FROM check_values v JOIN checks k ON k.id = v.check_id JOIN equipment_check_items i ON i.id = v.check_item_id
     WHERE k.equipment_id = $1 AND i.active AND v.decision_rule = 'en' AND v.verdict IN ('pass', 'fail') AND k.cancelled_at IS NULL ORDER BY k.performed_at DESC, k.id DESC`, [equipmentId]));
}

// Tổng quan mọi máy có chỉ tiêu X-chart + danh sách việc cần làm (trang mẫu QC, trang chủ, email tuần).
async function overview(today = h.todayVN()) {
  const R = await rules();
  const items = await db.many(`${ITEM} WHERE i.method = 'xchart' AND i.active AND e.status <> 'retired' ORDER BY ${h.eqOrder('e')}, i.seq`);
  const todo = [], machines = [];
  for (const it of items) {
    const [limits, rows] = await Promise.all([limitsFor(it.id), results(it.id)]);
    const url = `/qc/${it.id}`;
    const add = (what, who, link = url) => todo.push({ code: it.code, name: it.eq_name, what, who, url: link });
    limits.filter((l) => l.state === 'proposed').forEach((l) => add(`Duyệt giới hạn lô ${l.lot_code}`, 'PT.TB', `/qc/limits/${l.id}`));
    const live = rows.filter((r) => !r.cancelled_at);
    live.filter((r) => r.pending === 'extra').forEach((r) => add('QC cảnh báo (C): chờ đo thêm mẫu', 'KNV', `/qc/results/${r.id}`));
    live.filter((r) => r.pending === 'handling').forEach((r) => add(`QC ${r.qc_grade}: chờ ghi hướng xử lý`, 'KNV', `/qc/results/${r.id}`));
    openKs(rows).filter((r) => r.pending !== 'handling').forEach((r) => {
      if (r.needCA) add(r.submitted ? 'QC Không đạt: duyệt phiếu hành động khắc phục' : 'QC Không đạt: chờ gửi phiếu hành động khắc phục', r.submitted ? 'Trưởng phòng' : 'KNV / PT.TB', `/qc/results/${r.id}`);
      else add('QC Không đạt: chờ kết quả QC đạt', 'KNV');
    });
    const sp = await sigmaProposal(it, limits, rows, R, today);
    if (sp && sp.due) add(sp.kind === 'first' ? 'Duyệt σ chính thức' : 'Xem xét lại σ', 'PT.TB');
    const cur = [...currentByLot(limits).values()].filter((l) => lotUsable(l, today));
    machines.push({ it, cur, last: live[live.length - 1] || null, today: live.filter((r) => r.date === today), open: openKs(rows) });
  }
  const lots = await db.many(
    `SELECT m.id, m.code, m.name, m.expiry_date::text AS expiry_date FROM reference_materials m
     WHERE m.active AND m.kind IN ('crm', 'qc_lot') AND m.expiry_date <= $1::date
       AND (EXISTS (SELECT 1 FROM equipment_check_items i WHERE i.active AND (i.reference_material_id = m.id OR (m.kind = 'crm' AND i.method = 'en' AND i.reference_material_id IS NULL AND i.unit = m.unit))) OR EXISTS (SELECT 1 FROM qc_limits l WHERE l.lot_id = m.id))
     ORDER BY m.expiry_date`, [h.addDays(today, R.expire_days)]);
  lots.forEach((m) => todo.push({ code: m.code, name: m.name, what: day(m.expiry_date) < today ? `Lô mẫu đã hết hạn ${h.fmtDate(m.expiry_date)}` : `Lô mẫu hết hạn ${h.fmtDate(m.expiry_date)}`, who: 'PT.TB', url: '/reference-materials' }));
  return { machines, todo, rules: R };
}

// Điều kiện trong ngày trước khi lưu mẫu QC: áp suất khí (Mooney Wallace) hoặc điểm 0, khe hở (máy P0). null = được đo.
const dayGate = async (equipmentId, date) => await require('./pressure-store').gate(equipmentId, date) || require('./p0-store').gate(equipmentId, date);

module.exports = { ITEM, dayGate, SESSION, STATE, STATUS, rules, loadItem, itemsOf, limitsFor, lotUsable, currentByLot, latestOfficial, latestReview, results, pendingOf, openKs, trendHistory, sigmaProposal, recentEn, openEnFail, overview, vnDay };
