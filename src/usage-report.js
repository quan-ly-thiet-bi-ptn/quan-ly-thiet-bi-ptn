'use strict';
// Biểu mẫu Excel "Nhật ký sử dụng thiết bị": 2 trang (nhật ký, tổng hợp theo thiết bị). Hàm thuần, không phụ thuộc web/CSDL.
const h = require('./helpers');
const UH = require('./usage-hours');
const { orgHead } = require('./xlsx');

const RED = 'FDE2E1', YELLOW = 'FFF2CC';
const EMPTY = 'Không có lượt sử dụng trong khoảng thời gian đã chọn';
const FOOTER = 'Nhật ký sử dụng thiết bị – in từ phần mềm Quản lý thiết bị PTN';
const NOTE = 'Ghi chú: Thời gian tính từ lúc bấm Bắt đầu đến lúc bấm Kết thúc trên phần mềm. Nền đỏ nhạt: tình trạng sau Bất thường (xem phiếu báo hư QF 16-07). Nền vàng: lượt chưa kết thúc. '
  + 'Cột Cảnh báo ghi các cảnh báo phần mềm hiện khi bắt đầu và lý do người dùng vẫn sử dụng.';
const NOTE_SUM = 'Ghi chú: Lượt chồng giờ trên cùng một máy chỉ tính một lần; lượt qua đêm chia theo từng ngày và chỉ tính phần giờ nằm trong khoảng thời gian đã chọn, nên tổng giờ có thể khác tổng ở trang Nhật ký sử dụng. Lượt chưa kết thúc chưa tính giờ.';

const dayOf = (ts) => h.tsToLocalInput(ts).slice(0, 10);
const timeOf = (ts) => h.tsToLocalInput(ts).slice(11, 16);
const longDate = (d) => `${d.slice(8, 10)} tháng ${d.slice(5, 7)} năm ${d.slice(0, 4)}`;
const uniq = (list) => [...new Set(list.filter(Boolean))];
const cond = (v) => h.labels.condition[v] || '';

// Lúc bắt đầu, phần mềm ghi các cảnh báo vào Nhật ký hệ thống: "… vẫn sử dụng dù cảnh báo (A; B): lý do".
function warningText(l) {
  const reason = l.override_reason || '';
  if (!reason) return '';
  const mark = 'vẫn sử dụng dù cảnh báo (', s = String(l.audit_text || ''), i = s.lastIndexOf(mark), tail = `): ${reason}`;
  return i >= 0 && s.endsWith(tail) ? `${s.slice(i + mark.length, s.length - tail.length)} – Lý do: ${reason}` : reason;
}

function endText(l) {
  if (!l.end_at) return '';
  const d = dayOf(l.end_at);
  return d === dayOf(l.start_at) ? timeOf(l.end_at) : `${d.slice(8, 10)}/${d.slice(5, 7)} ${timeOf(l.end_at)}`;
}

function noteText(l) {
  return [l.notes, l.ended_by && l.ended_by !== l.user_id ? `Kết thúc bởi: ${l.ended_name || 'không rõ'}` : '', l.end_at ? '' : 'ĐANG SỬ DỤNG – chưa kết thúc'].filter(Boolean).join('\n');
}

// Cột của trang 1; many: cột chỉ có khi xuất nhiều máy.
const COLS = [
  { header: 'STT', width: 5, get: (l, i) => i + 1 },
  { header: 'Ngày', width: 11, get: (l) => h.fmtDate(dayOf(l.start_at)) },
  { header: 'Mã TB', width: 10, many: true, get: (l) => l.code },
  { header: 'Tên thiết bị', width: 24, left: true, many: true, get: (l) => l.name },
  { header: 'Bắt đầu', width: 8, get: (l) => timeOf(l.start_at) },
  { header: 'Kết thúc', width: 8, get: endText },
  { header: 'Thời gian', sub: '(giờ)', width: 9, numFmt: '0.0', sum: true, get: (l) => (l.end_at ? UH.hours((new Date(l.end_at) - new Date(l.start_at)) / 60000) : null) },
  { header: 'Người sử dụng', width: 17, left: true, get: (l) => l.user_name },
  { header: 'Mục đích / phép thử', width: 22, left: true, get: (l) => l.purpose },
  { header: 'Mã mẫu / số lô', width: 15, left: true, get: (l) => l.sample_ref },
  { header: 'Tình trạng', sub: 'trước', width: 11, get: (l) => cond(l.condition_before) },
  { header: 'Tình trạng', sub: 'sau', width: 11, get: (l) => cond(l.condition_after) },
  { header: 'Cảnh báo khi bắt đầu – lý do vẫn sử dụng', width: 26, left: true, get: warningText },
  { header: 'Ghi chú', width: 22, left: true, get: noteText },
];
const COLS_SUM = [
  { header: 'STT', width: 5 }, { header: 'Mã TB', width: 10 }, { header: 'Tên thiết bị', width: 30, left: true }, { header: 'Vị trí', width: 16, left: true },
  { header: 'Số lượt', width: 9 }, { header: 'Tổng giờ', width: 10, numFmt: '0.0' }, { header: 'Số ngày sử dụng', width: 11 }, { header: 'Số lượt Bất thường', width: 11 },
  { header: 'Lần sử dụng gần nhất', width: 16 }, { header: 'Người sử dụng', width: 28, left: true },
];

// Tháng chứa ngày d: ngày đầu và ngày cuối.
const monthRange = (d) => { const from = `${d.slice(0, 7)}-01`; return { from, to: h.addDays(h.addMonths(from, 1), -1) }; };
// Khoảng xuất: không chọn ngày → tháng này; chỉ "từ" → đến hôm nay; chỉ "đến" → từ đầu tháng đó; nhập ngược → đổi chỗ.
function exportRange(from, to, today) {
  if (!from && !to) return monthRange(today);
  const a = from || monthRange(to).from, b = to || (from > today ? from : today);
  return a > b ? { from: b, to: a } : { from: a, to: b };
}

// limited: người xuất chỉ được cấp một số máy.
// logs: các lượt có phần nằm trong khoảng from–to, đã sắp theo thứ tự thiết bị rồi theo giờ bắt đầu.
// eq: thiết bị khi xuất cho 1 máy; userName: khi lọc theo người.
function usageSheets({ logs, from, to, eq, userName, pr, today, limited }) {
  const period = `Từ ngày ${h.fmtDate(from)} đến ngày ${h.fmtDate(to)}`;
  const started = logs.filter((l) => { const d = dayOf(l.start_at); return d >= from && d <= to; });
  const list = [...started].sort((a, b) => new Date(a.start_at) - new Date(b.start_at) || a.id - b.id);
  const columns = COLS.filter((c) => !eq || !c.many);
  const issues = (rows) => rows.filter((l) => l.condition_after === 'issue').length;
  const filters = `Thiết bị: ${eq ? eq.code : limited ? 'các máy được cấp' : 'tất cả'} – Người sử dụng: ${userName || 'tất cả'}`;
  const sheet1 = {
    name: 'Nhật ký sử dụng', columns,
    rows: list.map((l, i) => columns.map((c) => c.get(l, i))),
    rowFills: list.map((l) => (l.condition_after === 'issue' ? RED : l.end_at ? null : YELLOW)),
    totalRow: {
      label: 'Tổng cộng', col: columns.findIndex((c) => c.sum),
      text: `${list.length} lượt sử dụng · ${uniq(list.map((l) => l.equipment_id)).length} thiết bị · ${issues(list)} lượt tình trạng sau Bất thường · ${list.filter((l) => !l.end_at).length} lượt đang sử dụng (chưa tính giờ)`,
    },
    form: {
      ...orgHead(pr, longDate(today)), look: 'log', titleSize: 16, title: 'NHẬT KÝ SỬ DỤNG THIẾT BỊ', subtitle: [`${period} – ${filters}`], autoFilter: true, emptyText: EMPTY, footnote: NOTE, footerLeft: FOOTER,
      info: eq ? [
        ['Mã TB', eq.code], ['Tên thiết bị', eq.name],
        ['Model / hãng', [eq.model, eq.manufacturer].filter(Boolean).join(' / ') || '—'], ['Số máy (serial)', eq.serial_no || '—'],
        ['Vị trí', eq.location || '—'], ['Người phụ trách', eq.responsible_name || '—'],
        ['Hạn hiệu chuẩn tiếp theo', eq.requires_calibration === false ? 'Không yêu cầu hiệu chuẩn' : h.fmtDate(eq.next_calibration_date) || '—'],
      ] : [],
      signs: [{ title: 'NGƯỜI LẬP (Phụ trách thiết bị)', name: '' }, { title: 'TRƯỞNG PHÒNG THỬ NGHIỆM (Xem xét)', name: '' }],
    },
  };

  const by = new Map();
  logs.forEach((l) => { if (!by.has(l.equipment_id)) by.set(l.equipment_id, []); by.get(l.equipment_id).push(l); });
  const inRange = new Set(started), fills = [];
  const rows = [...by.values()].map((g, i) => {
    const mine = g.filter((l) => inRange.has(l)), t = UH.rangeHours(g, from, to), bad = issues(mine), last = g[g.length - 1];
    fills.push(COLS_SUM.map((c, k) => (k === 7 && bad ? RED : null)));
    return [i + 1, g[0].code, g[0].name, g[0].location, mine.length, t.minutes || g.some((l) => l.end_at) ? UH.hours(t.minutes) : null, t.days, bad,
      `${h.fmtDate(dayOf(last.start_at))}${mine.some((l) => !l.end_at) ? ' (đang dùng)' : ''}`, uniq(g.map((l) => l.user_name)).join(', ')];
  });
  const sheet2 = {
    name: 'Tổng hợp theo thiết bị', columns: COLS_SUM, rows, rowFills: fills,
    form: { left: [], right: [], look: 'log', title: 'TỔNG HỢP SỬ DỤNG THEO THIẾT BỊ', subtitle: [`${period} – ${filters}`], emptyText: EMPTY, footnote: NOTE_SUM, footerLeft: FOOTER },
  };
  return [sheet1, sheet2];
}

module.exports = { usageSheets, exportRange, monthRange, warningText };
