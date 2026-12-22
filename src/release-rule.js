'use strict';
// E2 (QF 16-08): quy tắc đưa thiết bị từ Hỏng / Đang bảo trì trở lại sử dụng – thuần, có unit test.
const OUT = ['broken', 'maintenance'];
const BACK = ['in_use', 'standby'];

// Trả về null (cho phép) hoặc 'perm' (thiếu quyền phê duyệt) / 'evidence' (chưa có kết quả Đạt sau sửa chữa).
function releaseRule({ current, next, canApprove, evidenceOk }) {
  if (!OUT.includes(current) || !BACK.includes(next)) return null;
  if (!canApprove) return 'perm';
  if (!evidenceOk) return 'evidence';
  return null;
}

const needsRelease = (current, next) => OUT.includes(current) && BACK.includes(next);

module.exports = { releaseRule, needsRelease };
