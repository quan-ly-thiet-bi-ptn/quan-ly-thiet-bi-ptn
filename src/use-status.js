// 0.2 #2 – Trạng thái được phép sử dụng của thiết bị (trang tra cứu QR và hồ sơ thiết bị).
// Hàm thuần, không phụ thuộc web/CSDL để kiểm thử được.
//   stop: lý do KHÔNG SỬ DỤNG (băng đỏ)
//   warn: cảnh báo vàng – { title, items[] }
//   level: 'stop' | 'warn' | 'ok'

function pointLabel(p) {
  const q = p.quantity ? String(p.quantity).trim() : '';
  const pt = p.point ? String(p.point).trim() : '';
  return [q, pt].filter(Boolean).join(' – ') || `Dòng ${p.seq || '?'}`;
}

function useStatus(e, today, { calPoints = [] } = {}) {
  const stop = [];
  if (e.status === 'broken') stop.push('Thiết bị hỏng / chờ sửa');
  if (e.status === 'retired') stop.push('Thiết bị đã ngưng sử dụng');
  if (e.requires_calibration && e.next_calibration_date && e.next_calibration_date < today) stop.push('Quá hạn hiệu chuẩn');
  if (e.requires_intermediate_check && e.next_intermediate_check_date && e.next_intermediate_check_date < today) stop.push('Quá hạn kiểm tra giữa kỳ');

  const warn = [];
  // (a) Có yêu cầu nhưng chưa có hạn → chưa đủ thông tin để khẳng định được phép sử dụng.
  const missing = [];
  if (e.requires_calibration && !e.next_calibration_date) missing.push('Chưa có hạn hiệu chuẩn');
  if (e.requires_intermediate_check && !e.next_intermediate_check_date) missing.push('Chưa có hạn kiểm tra giữa kỳ');
  if (missing.length) warn.push({ title: 'Chưa có thông tin hiệu chuẩn / kiểm tra', items: missing });
  // (b) Lần hiệu chuẩn mới nhất có điểm Không đạt → chỉ dùng có điều kiện, bắt buộc áp dụng số hiệu chính.
  const failed = (calPoints || []).filter((p) => p.evaluation === 'fail');
  if (failed.length) {
    warn.push({ title: 'Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính', items: failed.map((p) => `Điểm không đạt: ${pointLabel(p)}`) });
  }

  const level = stop.length ? 'stop' : warn.length ? 'warn' : 'ok';
  return { level, stop, warn };
}

module.exports = { useStatus, pointLabel };
