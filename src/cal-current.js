'use strict';
// C1 (Câu 14): các giấy chứng nhận (GCN) "còn hiệu lực" của một thiết bị.
//  - GCN còn hiệu lực = đã phê duyệt và chưa hết hạn (due_date ≥ hôm nay hoặc không ghi hạn).
//  - GCN mới thay thế GCN cũ: chỉ lấy GCN cùng đợt với GCN đã duyệt mới nhất
//    (ngày thực hiện cách nhau ≤ BATCH_DAYS ngày) – thiết bị có nhiều GCN trong một đợt hiện đủ.
//  - Không có GCN hợp lệ → vẫn hiện đợt mới nhất kèm ghi chú (chưa duyệt / hết hạn) để không mất thông tin.
const BATCH_DAYS = 60;

const dayNum = (d) => Math.floor(Date.parse(String(d instanceof Date ? d.toISOString() : d).slice(0, 10) + 'T00:00:00Z') / 864e5);
const iso = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

// Thuần: rows = các bản ghi HC / kiểm định (không gồm kiểm tra giữa kỳ), today = 'YYYY-MM-DD'.
// Trả về { certs: [{...row, note}], newerPending: row|null }
function pickCurrent(rows, today) {
  const sorted = [...rows].sort((a, b) => dayNum(b.performed_date) - dayNum(a.performed_date) || b.id - a.id);
  if (!sorted.length) return { certs: [], newerPending: null };
  const approved = sorted.filter((r) => r.approved_at);
  const anchor = approved[0] || sorted[0];
  const pool = approved.length ? approved : sorted;
  const batch = pool.filter((r) => dayNum(anchor.performed_date) - dayNum(r.performed_date) <= BATCH_DAYS && dayNum(r.performed_date) <= dayNum(anchor.performed_date));
  const valid = batch.filter((r) => r.approved_at && (!r.due_date || iso(r.due_date) >= today));
  const certs = (valid.length ? valid : batch).map((r) => ({
    ...r,
    note: !r.approved_at ? 'chưa phê duyệt' : r.due_date && iso(r.due_date) < today ? `đã hết hạn ${iso(r.due_date)}` : null,
  }));
  const newerPending = sorted.find((r) => !r.approved_at && dayNum(r.performed_date) > dayNum(anchor.performed_date)) || null;
  return { certs, newerPending: approved.length ? newerPending : null };
}

// D7.7: điểm nhiệt độ mâm (đơn vị °C, có đủ số) của máy có chỉ tiêu "nhiệt độ mâm" → gắn p.plate. Kết luận đã lưu trên GCN không đổi.
// Trưởng phòng đã duyệt "Đạt có điều kiện", điểm đánh dấu bắt buộc áp dụng SHC và U đạt giới hạn → p.plate.applied (băng xanh kèm ghi chú).
async function attachPlate(db, equipmentId, pts, cals) {
  const temp = pts.filter((p) => p.correction_unit === '°C' && p.uncertainty_unit === '°C' && p.accuracy_unit === '°C');
  if (!temp.length || !(await db.one("SELECT 1 AS x FROM equipment_check_items WHERE equipment_id = $1 AND active AND method = 'plate_temp' LIMIT 1", [equipmentId]))) return pts;
  const R = await require('./settings').getSetting('mooney_rules'), n = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
  temp.forEach((p) => { p.plate = require('./mooney').evaluatePlateCal({ correction: n(p.correction_value), U: n(p.uncertainty_value), T: Math.abs(n(p.accuracy_value)), at: p.point_unit === '°C' ? n(p.point_value) : null, R });
    const c = cals.find((x) => x.id === p.calibration_id);
    if (p.plate) p.plate.applied = !!(c && c.approved_at && c.result === 'conditional' && p.mandatory && p.plate.correction !== 0 && p.plate.uOk); });
  return pts;
}

async function currentCertificates(db, equipmentId, today) {
  const rows = await db.many(
    `SELECT id, type, result, performed_date, due_date, certificate_no, label_no, provider, approved_at FROM calibrations
     WHERE equipment_id = $1 AND type <> 'intermediate_check'`, [equipmentId]);
  const res = pickCurrent(rows, today);
  if (res.certs.length) {
    const pts = await db.many(`SELECT * FROM calibration_points WHERE calibration_id = ANY($1::int[]) ORDER BY calibration_id, seq, id`, [res.certs.map((c) => c.id)]);
    await attachPlate(db, equipmentId, pts, res.certs);
    res.certs.forEach((c) => { c.points = pts.filter((p) => p.calibration_id === c.id); });
  }
  res.points = res.certs.flatMap((c) => c.points);
  return res;
}

module.exports = { attachPlate, pickCurrent, currentCertificates, BATCH_DAYS };
