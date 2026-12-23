// 0.2 #2 – Trạng thái được phép sử dụng của thiết bị (trang tra cứu QR và hồ sơ thiết bị).
// Hàm thuần, không phụ thuộc web/CSDL để kiểm thử được.
//   stop: lý do KHÔNG SỬ DỤNG (băng đỏ)
//   warn: cảnh báo vàng – { title, items[] }
//   level: 'stop' | 'warn' | 'ok'

const fmtDate = (d) => String(d).slice(0, 10).split('-').reverse().join('/');

function pointLabel(p) {
  const q = p.quantity ? String(p.quantity).trim() : '';
  const pt = p.point ? String(p.point).trim() : '';
  return [q, pt].filter(Boolean).join(' – ') || `Dòng ${p.seq || '?'}`;
}

function useStatus(e, today, { calPoints = [], checkIssues = [] } = {}) {
  const stop = [];
  if (e.status === 'broken') stop.push('Thiết bị hỏng / chờ sửa');
  if (e.status === 'retired') stop.push('Thiết bị đã ngưng sử dụng');
  if (e.requires_calibration && e.next_calibration_date && e.next_calibration_date < today) stop.push('Quá hạn hiệu chuẩn');
  if (e.requires_intermediate_check && e.next_intermediate_check_date && e.next_intermediate_check_date < today) stop.push('Quá hạn kiểm tra giữa kỳ');
  // D4.3: kết quả kiểm tra Không đạt (hoặc Trưởng phòng quyết định ngừng) còn mở → KHÔNG SỬ DỤNG.
  if ((checkIssues || []).some((c) => c.result === 'fail' || c.decision === 'stop')) stop.push('Kết quả kiểm tra Không đạt – chờ sửa chữa và kiểm tra lại');

  const warn = [];
  // (a) Có yêu cầu nhưng chưa có hạn → chưa đủ thông tin để khẳng định được phép sử dụng.
  const missing = [];
  if (e.requires_calibration && !e.next_calibration_date) missing.push('Chưa có hạn hiệu chuẩn');
  if (e.requires_intermediate_check && !e.next_intermediate_check_date) missing.push('Chưa có hạn kiểm tra giữa kỳ');
  const calOk = e.requires_calibration && e.next_calibration_date && e.next_calibration_date >= today;
  // Chỉ thiếu hạn kiểm tra giữa kỳ: nói rõ, tránh hiểu nhầm là thiếu cả hiệu chuẩn.
  if (missing.length === 1 && missing[0] === 'Chưa có hạn kiểm tra giữa kỳ') {
    warn.push({ title: 'Chưa có hạn kiểm tra giữa kỳ', items: [...(calOk ? [`Hiệu chuẩn còn hạn đến ${fmtDate(e.next_calibration_date)}`] : []), 'Cần ghi lần kiểm tra giữa kỳ gần nhất hoặc nhập hạn kiểm tra'] });
  } else if (missing.length) warn.push({ title: 'Chưa có thông tin hiệu chuẩn / kiểm tra', items: missing });
  // (b) Lần hiệu chuẩn mới nhất có điểm Không đạt → chỉ dùng có điều kiện, bắt buộc áp dụng số hiệu chính.
  const failed = (calPoints || []).filter((p) => p.evaluation === 'fail');
  if (failed.length) {
    warn.push({ title: 'Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính', items: failed.map((p) => `Điểm không đạt: ${pointLabel(p)}`) });
  }

  // D4.3: Không kết luận được → sử dụng có điều kiện (vàng) trong thời gian chờ.
  const pending = (checkIssues || []).filter((c) => c.result === 'inconclusive' && c.decision !== 'stop');
  if (pending.length) {
    warn.push({ title: 'Sử dụng có điều kiện – kết quả kiểm tra "Không kết luận được"', items: pending.map((c) => (c.decision === 'recheck' || c.followup === 'repeat' || c.followup === 'better_ref' ? 'Chờ kiểm tra lại' : 'Chờ Trưởng phòng quyết định')) });
  }
  const level = stop.length ? 'stop' : warn.length ? 'warn' : 'ok';
  return { level, stop, warn };
}

module.exports = { useStatus, pointLabel };
