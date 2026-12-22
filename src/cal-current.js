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

async function currentCertificates(db, equipmentId, today) {
  const rows = await db.many(
    `SELECT id, type, performed_date, due_date, certificate_no, label_no, provider, approved_at FROM calibrations
     WHERE equipment_id = $1 AND type <> 'intermediate_check'`, [equipmentId]);
  const res = pickCurrent(rows, today);
  if (res.certs.length) {
    const pts = await db.many(`SELECT * FROM calibration_points WHERE calibration_id = ANY($1::int[]) ORDER BY calibration_id, seq, id`, [res.certs.map((c) => c.id)]);
    res.certs.forEach((c) => { c.points = pts.filter((p) => p.calibration_id === c.id); });
  }
  res.points = res.certs.flatMap((c) => c.points);
  return res;
}

module.exports = { pickCurrent, currentCertificates, BATCH_DAYS };
