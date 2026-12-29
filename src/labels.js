'use strict';
// G9 – tem thiết bị: trạng thái hiệu chuẩn (ISO/IEC 17025 mục 6.4.8) và bố trí tem trên tờ A4. Hàm thuần.
const h = require('./helpers');
const { useStatus } = require('./use-status');
const { cycleText } = require('./reports');

// Mẫu tem: 'fixed' = thông tin ít thay đổi, dùng nhiều năm (hạn và trạng thái xem qua QR); 'status' = có hạn HC, in lại sau mỗi lần hiệu chuẩn.
const KINDS = { fixed: 'Tem dùng lâu dài', status: 'Tem có hạn hiệu chuẩn (in lại hằng năm)' };
const readKind = (v) => (v === 'status' ? 'status' : 'fixed');

const PRESETS = [
  { key: '93x54', w: 93, h: 54, name: 'Chuẩn 93 × 54 mm' },
  { key: '90x45', w: 90, h: 45, name: 'Lớn 90 × 45 mm' },
  { key: '63x38', w: 63, h: 38, name: 'Vừa 63 × 38 mm' },
  { key: '48x25', w: 48, h: 25, name: 'Nhỏ 48 × 25 mm' },
];
const LIMIT = { w: [40, 190], h: [22, 130], gap: [0, 20], mx: [0, 60], my: [0, 60], skip: [0, 200] };

const n = (v, [lo, hi], def) => { const s = String(v ?? '').trim().replace(',', '.'); const x = s === '' ? NaN : Number(s); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, Math.round(x * 10) / 10)) : def; };

// Đọc cỡ tem + lề; lề để trống → tự canh giữa tờ. Trả bố trí { w, h, gap, mx, my, cols, rows, perPage, skip }.
function readLayout(q = {}) {
  const p = PRESETS.find((x) => x.key === q.size);
  const custom = q.size === 'custom';
  const w = p ? p.w : custom ? n(q.w, LIMIT.w, 93) : 93;
  const ht = p ? p.h : custom ? n(q.h, LIMIT.h, 54) : 54;
  const gap = n(q.gap, LIMIT.gap, 2);
  const mx = n(q.mx, LIMIT.mx, null);
  const my = n(q.my, LIMIT.my, null);
  const fit = (total, margin, size) => Math.max(1, Math.floor((total - margin + gap + 0.001) / (size + gap)));
  const cols = fit(210, mx === null ? 10 : mx, w);
  const rows = fit(297, my === null ? 10 : my, ht);
  const center = (total, k, size) => Math.round(((total - k * size - (k - 1) * gap) / 2) * 10) / 10;
  const perPage = cols * rows;
  return {
    size: custom ? 'custom' : (p || PRESETS[0]).key, w, h: ht, gap, cols, rows, perPage,
    mx: mx === null ? center(210, cols, w) : mx, my: my === null ? center(297, rows, ht) : my, autoX: mx === null, autoY: my === null,
    skip: Math.min(perPage - 1, Math.floor(n(q.skip, LIMIT.skip, 0))),
  };
}

// CSS theo cỡ tem (CSP không cho style nội tuyến nên phục vụ như 1 tệp CSS).
function layoutCss(l) {
  const font = Math.max(5, Math.min(l.w / 9, l.h / 4.5));
  const qr = Math.min(l.h * 0.66, l.w * 0.34);
  return `.tem-sheet{padding:${l.my}mm 0 0 ${l.mx}mm;grid-template-columns:repeat(${l.cols},${l.w}mm);grid-auto-rows:${l.h}mm;gap:${l.gap}mm}`
    + `.tem{font-size:${font.toFixed(2)}pt}.tem-qr{width:${qr.toFixed(1)}mm;height:${qr.toFixed(1)}mm}`
    + (l.h < 32 ? '' : `.tem-fixed{font-size:${Math.max(5, Math.min(l.w / 10, l.h / 5.8)).toFixed(2)}pt}.tem-fixed .tem-qr{width:${(Math.min(l.w * 0.315, l.h * 0.7)).toFixed(1)}mm;height:${(Math.min(l.w * 0.315, l.h * 0.7)).toFixed(1)}mm}`);
}

// Trạng thái ghi trên tem. current = pickCurrent(...) kèm certs[].result và points.
//  level: ok | warn | stop; title: chữ lớn; note: lý do / hạn.
function labelStatus(e, today, { current = { certs: [] }, points = [], checkIssues = [] } = {}) {
  const u = useStatus(e, today, { calPoints: points, checkIssues });
  const stop = [...u.stop];
  if (e.status === 'maintenance' || e.status === 'calibrating') stop.unshift(h.labels.status[e.status]);
  const certs = current.certs || [];
  if (e.requires_calibration && certs.some((c) => c.result === 'fail')) stop.push('Kết quả hiệu chuẩn Không đạt');
  if (stop.length) return { level: 'stop', title: 'KHÔNG SỬ DỤNG', note: stop.join('; ') };
  const warn = [];
  if (e.requires_calibration) {
    if (!certs.length) warn.push('Chưa có GCN hiệu chuẩn');
    else if (!e.next_calibration_date) warn.push('Chưa có hạn hiệu chuẩn');
    if (certs.some((c) => !c.approved_at)) warn.push('GCN chưa phê duyệt');
    // Nhiệt độ mâm đã được duyệt sử dụng với số hiệu chính (p.plate.applied) → không còn là điều kiện chờ, chỉ ghi chú.
    const open = points.filter((p) => (p.evaluation === 'fail' || (p.plate && p.plate.need)) && !(p.plate && p.plate.applied));
    if (open.length) warn.push('Bắt buộc áp dụng số hiệu chính');
    else if (certs.some((c) => c.result === 'conditional' && !points.some((p) => p.calibration_id === c.id && p.plate && p.plate.applied))) warn.push('Hiệu chuẩn Đạt có điều kiện');
  }
  // Kết quả kiểm tra "Không kết luận được" còn chờ xử lý. Chỉ thiếu hạn kiểm tra giữa kỳ thì KHÔNG in lên tem
  // (việc bổ sung hồ sơ, đã nhắc ở trang tra cứu và báo cáo).
  if (checkIssues.some((c) => c.result === 'inconclusive')) warn.push('Chờ kết luận kiểm tra');
  if (warn.length) return { level: 'warn', title: 'SỬ DỤNG CÓ ĐIỀU KIỆN', note: [...new Set(warn)].join('; ') };
  if (e.requires_calibration && points.some((p) => p.plate && p.plate.applied)) return { level: 'ok', title: 'ĐẠT', note: 'Đã sử dụng số hiệu chính nhiệt độ mâm', shc: true };
  if (e.requires_calibration) return { level: 'ok', title: 'ĐẠT', note: `Hạn HC: ${h.fmtDate(e.next_calibration_date)}` };
  return { level: 'ok', title: 'ĐƯỢC SỬ DỤNG', note: 'Không yêu cầu hiệu chuẩn' };
}

// Các dòng của tem dùng lâu dài; thiếu dữ liệu ghi "-". missing: mục nên bổ sung ở hồ sơ trước khi in.
function fixedInfo(e) {
  const ctl = String(e.controller_title || '').trim();
  const short = /\(([^()]+)\)\s*$/.exec(ctl); // "Phụ trách thiết bị (PT.TB)" → "PT.TB"
  const used = h.fmtFlexDate(e.in_service_date), purpose = String(e.purpose || '').trim();
  const cal = e.requires_calibration ? cycleText(e.calibration_interval_months) : '', maint = e.requires_maintenance ? cycleText(e.maintenance_interval_months) : '';
  const lines = [['Đưa vào sử dụng', used || '-'], ['Mục đích', purpose || '-'], ['Chu kỳ HC', cal || '-'], ['Chu kỳ BT', maint || '-'], ['Người kiểm soát', (short ? short[1] : ctl) || '-']];
  const missing = [!e.name_en && 'tên tiếng Anh', !used && 'năm đưa vào sử dụng', !purpose && 'mục đích', e.requires_calibration && !cal && 'chu kỳ hiệu chuẩn', e.requires_maintenance && !maint && 'chu kỳ bảo trì', !ctl && 'người kiểm soát'].filter(Boolean);
  return { lines, missing };
}

module.exports = { KINDS, readKind, fixedInfo, PRESETS, readLayout, layoutCss, labelStatus };
