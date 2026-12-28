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

const EN_ACTION = { remeasure: 'Đo lại', torque_cal: 'Hiệu chuẩn mômen', stop: 'Ngừng sử dụng' };
function qcStep(c) {
  if (!c.handling) return 'chờ ghi hướng xử lý';
  if (!c.ca_approved_at) return c.ca_submitted_at ? 'chờ Trưởng phòng duyệt phiếu hành động khắc phục' : 'chờ gửi phiếu hành động khắc phục';
  return 'chờ kết quả QC đạt';
}

function useStatus(e, today, { calPoints = [], checkIssues = [] } = {}) {
  const stop = [];
  if (e.status === 'broken') stop.push('Thiết bị hỏng / chờ sửa');
  if (e.status === 'retired') stop.push('Thiết bị đã ngưng sử dụng');
  if (e.requires_calibration && e.next_calibration_date && e.next_calibration_date < today) stop.push('Quá hạn hiệu chuẩn');
  if (e.requires_intermediate_check && e.next_intermediate_check_date && e.next_intermediate_check_date < today) stop.push('Quá hạn kiểm tra giữa kỳ');
  // D4.3: kết quả kiểm tra Không đạt (hoặc Trưởng phòng quyết định ngừng) còn mở → KHÔNG SỬ DỤNG.
  // D7.3: hiệu chuẩn mômen lại – trong ngày: vàng; từ hôm sau: đỏ.
  const torque = (checkIssues || []).find((c) => c.kind === 'torque');
  if (torque && torque.level === 'stop') stop.push(`Quá hạn hiệu chuẩn mômen (QF 16-22), hạn ${fmtDate(torque.due)} – ${torque.reasons.join('; ')}`);
  const failed4 = (checkIssues || []).filter((c) => c.result === 'fail' || c.decision === 'stop');
  if (failed4.some((c) => !c.qc_grade && !c.en_action)) stop.push('Kết quả kiểm tra Không đạt – chờ sửa chữa và kiểm tra lại');
  // D7.1: mẫu QC Không đạt (K) – khoá tới khi phiếu hành động khắc phục được duyệt và có QC đạt sau đó.
  failed4.filter((c) => c.qc_grade).forEach((c) => { const s = `Mẫu QC Không đạt (K) ngày ${fmtDate(c.date)} – ${qcStep(c)}`; if (!stop.includes(s)) stop.push(s); });
  // D7.2: En > 1.
  failed4.filter((c) => !c.qc_grade && c.en_action).forEach((c) => { const s = `Mẫu chuẩn En > 1 – ${EN_ACTION[c.en_action].toLowerCase()}, chờ kết quả En ≤ 1`; if (!stop.includes(s)) stop.push(s); });

  const warn = [];
  if (torque && torque.level === 'warn') warn.push({ title: 'Phải hiệu chuẩn mômen (QF 16-22) trước khi đo mẫu khách', items: torque.reasons });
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
  // D7.7: nhiệt độ mâm có |số hiệu chính| vượt giới hạn cũng phải áp dụng số hiệu chính.
  const failed = (calPoints || []).filter((p) => (p.evaluation === 'fail' || (p.plate && p.plate.need)) && !(p.plate && p.plate.applied));
  // Đã được duyệt sử dụng với số hiệu chính → không cảnh báo, chỉ ghi chú trên băng xanh.
  const applied = (calPoints || []).filter((p) => p.plate && p.plate.applied);
  const notes = applied.length ? [{ title: 'Đã sử dụng số hiệu chính nhiệt độ mâm, Trưởng phòng đã duyệt', items: applied.map((p) => `${pointLabel(p)}: ${p.plate.applyText}`) }] : [];
  if (failed.length) {
    warn.push({ title: 'Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính', items: failed.map((p) => `${p.evaluation === 'fail' ? 'Điểm không đạt: ' : ''}${pointLabel(p)}${p.plate && p.plate.need ? `. ${p.plate.text2}` : ''}`) });
  }

  // D4.3: Không kết luận được → sử dụng có điều kiện (vàng) trong thời gian chờ.
  if ((checkIssues || []).some((c) => c.result === 'inconclusive' && c.qc_grade)) warn.push({ title: 'Mẫu QC cảnh báo (C) – chưa được đo mẫu', items: ['Chờ đo thêm mẫu QC hoặc ghi xử lý'] });
  const pending = (checkIssues || []).filter((c) => c.result === 'inconclusive' && c.decision !== 'stop' && !c.qc_grade);
  if (pending.length) {
    warn.push({ title: 'Sử dụng có điều kiện – kết quả kiểm tra "Không kết luận được"', items: pending.map((c) => (c.decision === 'recheck' || c.followup === 'repeat' || c.followup === 'better_ref' ? 'Chờ kiểm tra lại' : 'Chờ Trưởng phòng quyết định')) });
  }
  const level = stop.length ? 'stop' : warn.length ? 'warn' : 'ok';
  return { level, stop, warn, notes };
}

module.exports = { useStatus, pointLabel, EN_ACTION };
