'use strict';
// B2: phân loại tài liệu của thiết bị + kiểm tra đường link.
const DOC_TYPES = ['manual', 'certificate', 'maint_report', 'maint_form', 'repair_report', 'other'];

// Loại hiển thị của 1 tệp: loại đã chọn; tệp cũ chưa phân loại → suy ra từ nơi gắn.
function docTypeOf(a) {
  if (a.doc_type) return a.doc_type;
  if (a.category === 'photo') return 'photo';
  if (a.calibration_id) return 'certificate';
  if (a.maintenance_id) return 'maint_form';
  return 'other';
}

// Chỉ nhận http(s), không chứa khoảng trắng / ký tự điều khiển; trả về URL đã chuẩn hoá hoặc null.
function safeUrl(v) {
  const s = String(v || '').trim();
  if (!s || s.length > 2000 || /[\s\u0000-\u001f]/.test(s)) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname) return null;
  return u.href;
}

module.exports = { DOC_TYPES, docTypeOf, safeUrl };
