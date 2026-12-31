// Hàm tiện ích, nhãn tiếng Việt, định dạng ngày và icon SVG (Lucide, giấy phép ISC).
const TZ = process.env.APP_TIMEZONE || 'Asia/Ho_Chi_Minh';
const ALERT_DAYS = Number(process.env.ALERT_DAYS || 30);

const labels = {
  status: {
    in_use: 'Đang sử dụng',
    standby: 'Dự phòng',
    calibrating: 'Đang hiệu chuẩn',
    maintenance: 'Đang bảo trì',
    broken: 'Hỏng / chờ sửa',
    retired: 'Ngưng sử dụng',
  },
  statusTone: { in_use: 'success', standby: 'neutral', calibrating: 'info', maintenance: 'warning', broken: 'danger', retired: 'muted' },
  calType: { calibration: 'Hiệu chuẩn', verification: 'Kiểm định', intermediate_check: 'Kiểm tra giữa kỳ (cũ)' },
  // C3: loại chọn được khi ghi hiệu chuẩn (kiểm tra giữa kỳ chuyển sang mục "Kiểm tra thiết bị").
  calTypeSelectable: ['calibration', 'verification'],
  calResult: { pass: 'Đạt', conditional: 'Đạt có điều kiện', fail: 'Không đạt' },
  calResultTone: { pass: 'success', conditional: 'warning', fail: 'danger' },
  maintKind: { preventive: 'Bảo trì định kỳ', repair: 'Sửa chữa', incident: 'Sự cố / báo hư' },
  // B2: phân loại tài liệu của thiết bị.
  docType: { manual: 'Hướng dẫn sử dụng', certificate: 'Giấy chứng nhận hiệu chuẩn', maint_report: 'Biên bản bảo trì', maint_form: 'Phiếu bảo trì', repair_report: 'Biên bản sửa chữa', photo: 'Ảnh thiết bị', other: 'Khác' },
  provider: { internal: 'Bảo trì nội bộ', external: 'Bảo trì bên ngoài (hợp đồng)' },
  impact: { none: 'Không ảnh hưởng', affected: 'Có ảnh hưởng' },
  checkResult: { pass: 'Đạt', fail: 'Không đạt', inconclusive: 'Không kết luận được' },
  checkResultTone: { pass: 'success', fail: 'danger', inconclusive: 'warning' },
  // B0: tần suất kiểm tra giữa kỳ / hằng ngày.
  icInterval: { daily: 'Hằng ngày', weekly: 'Hằng tuần', '2w': '2 tuần', '1m': '1 tháng', '3m': '3 tháng', '6m': '6 tháng', '12m': '12 tháng', samples: 'Theo số mẫu' },
  catalogKind: { category: 'Loại thiết bị', location: 'Vị trí', department: 'Bộ phận' },
  attCategory: { manual: 'Hướng dẫn sử dụng', certificate: 'Giấy chứng nhận HC', maintenance: 'Biên bản bảo trì', repair: 'Biên bản sửa chữa', photo: 'Ảnh thiết bị', other: 'Khác' },
  planKind: { calibration: 'Kế hoạch hiệu chuẩn (QF 16-04)', check: 'Kế hoạch kiểm tra giữa 2 kỳ HC (QF 16-05)', maintenance: 'Kế hoạch bảo trì (QF 16-02)', rarely_used: 'Kế hoạch vận hành thiết bị ít sử dụng (QF 16-21)' },
  maintKindTone: { preventive: 'info', repair: 'warning', incident: 'danger' },
  maintStatus: { open: 'Chờ xử lý', in_progress: 'Đang xử lý', done: 'Hoàn thành' },
  maintStatusTone: { open: 'danger', in_progress: 'warning', done: 'success' },
  role: { admin: 'Quản trị viên', manager: 'Quản lý thiết bị', approver: 'Trưởng phòng / Người phê duyệt', analyst: 'Kiểm nghiệm viên' },
  condition: { ok: 'Bình thường', issue: 'Bất thường' },
  action: { create: 'Tạo mới', update: 'Cập nhật', delete: 'Xoá', login: 'Đăng nhập', upload: 'Tải tệp lên', finish: 'Kết thúc sử dụng', password: 'Đổi mật khẩu', backup: 'Sao lưu', download: 'Tải về', restore: 'Khôi phục', export: 'Xuất dữ liệu', approve: 'Phê duyệt', release: 'Đưa trở lại sử dụng', merge: 'Gộp danh mục', migrate: 'Chuyển đổi dữ liệu', notify: 'Gửi email' },
  entity: { equipment: 'Thiết bị', calibration: 'Hiệu chuẩn', maintenance: 'Bảo trì/Sự cố', usage: 'Nhật ký sử dụng', attachment: 'Tệp đính kèm', user: 'Người dùng', backup: 'Sao lưu', settings: 'Cấu hình', audit: 'Nhật ký hệ thống', check: 'Kiểm tra thiết bị', check_template: 'Mẫu phiếu kiểm tra', catalog: 'Danh mục', plan: 'Kế hoạch năm', maintenance_task: 'Việc bảo trì', pressure: 'Áp suất khí', p0_daily: 'Kiểm tra hằng ngày máy P0', p0_gauge: 'Kiểm tra căn máy P0', thickness_gauge: 'Căn chuẩn độ dày', torque_request: 'Hiệu chuẩn mômen', monthly_review: 'Xem xét tháng', mooney_kit: 'Bộ gá hiệu chuẩn mômen', test_param: 'Chỉ tiêu thử nghiệm', env_area: 'Khu vực môi trường', env_reading: 'Số liệu môi trường' },
};

// Ngày hôm nay theo giờ Việt Nam, dạng YYYY-MM-DD.
function todayVN() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// Giờ hiện tại theo VN, dạng YYYY-MM-DDTHH:mm (cho input datetime-local).
function nowLocalInput() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

// 'YYYY-MM-DDTHH:mm' (giờ VN) → chuỗi timestamptz có offset.
function localInputToTs(v) {
  if (!v || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return null;
  return `${v}:00+07:00`;
}

function tsToLocalInput(ts) {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(ts);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

function fmtDate(d) {
  if (!d) return '';
  const s = typeof d === 'string' ? d.slice(0, 10) : todayFromDate(d);
  const [y, m, day] = s.split('-');
  return `${day}/${m}/${y}`;
}

function todayFromDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function fmtDateTime(ts) {
  if (!ts) return '';
  const d = ts instanceof Date ? ts : new Date(ts);
  return new Intl.DateTimeFormat('vi-VN', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

function fmtMoney(n) {
  if (n === null || n === undefined || n === '') return '';
  return new Intl.NumberFormat('vi-VN').format(Number(n)) + ' đ';
}

function fmtSize(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
}

function addMonths(dateStr, months) {
  if (!dateStr || !months) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + Number(months), 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function daysBetween(fromStr, toStr) {
  const a = Date.parse(fromStr + 'T00:00:00Z');
  const b = Date.parse(toStr + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

// Trạng thái hạn: overdue | soon | ok | none
function dueState(dateStr, today = todayVN()) {
  if (!dateStr) return 'none';
  if (dateStr < today) return 'overdue';
  if (dateStr <= addDays(today, ALERT_DAYS)) return 'soon';
  return 'ok';
}

function dueText(dateStr, today = todayVN()) {
  if (!dateStr) return 'Chưa có lịch';
  const n = daysBetween(today, dateStr);
  if (n < 0) return `Quá hạn ${-n} ngày`;
  if (n === 0) return 'Đến hạn hôm nay';
  return `Còn ${n} ngày`;
}

// Hạn kiểm tra giữa kỳ kế tiếp từ ngày thực hiện và mã tần suất (null nếu "theo số mẫu" hoặc chưa đặt).
function nextByInterval(dateStr, code) {
  if (!dateStr || !code) return null;
  if (code === 'daily') return addDays(dateStr, 1);
  if (code === 'weekly') return addDays(dateStr, 7);
  if (code === '2w') return addDays(dateStr, 14);
  const m = /^(\d+)m$/.exec(code);
  return m ? addMonths(dateStr, Number(m[1])) : null;
}

// Đọc số từ chuỗi kiểu "± 0,5 g", "-0.12" → number hoặc null.
function num(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).replace(/±/g, '').replace(/\s+/g, '').replace(',', '.');
  const m = /^[+-]?\d*\.?\d+(e[+-]?\d+)?/i.exec(s);
  return m ? Number(m[0]) : null;
}

// Số gọn để hiển thị (bỏ số 0 thừa), dấu phẩy thập phân theo quy ước Việt Nam (H3): 0.059 → "0,059".
function fmtNum(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return String(Math.round(n * 1e6) / 1e6).replace('.', ',');
}

// Mảng từ trường form lặp lại (urlencoded/multer trả chuỗi khi chỉ có 1 giá trị).
const arr = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);

const dueTone = { overdue: 'danger', soon: 'warning', ok: 'success', none: 'muted' };

// Sắp xếp tự nhiên theo mã thiết bị: phần số đầu mã (06, 08, 19 … 109, 178) rồi đến mã chữ (B1, L 1…).
// alias: bí danh bảng equipment trong câu SQL ('' nếu không dùng bí danh).
function eqOrder(alias = 'e', dir = 'ASC') {
  const c = alias ? `${alias}.code` : 'code';
  const d = dir === 'DESC' ? 'DESC' : 'ASC';
  return `(substring(${c} from '^[0-9]+'))::bigint ${d} NULLS LAST, lower(${c}) ${d}`;
}

// ---- Icon SVG (Lucide) ----
const ICONS = {
  dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
  microscope: '<path d="M6 18h8"/><path d="M3 22h18"/><path d="M14 22a7 7 0 1 0 0-14h-1"/><path d="M9 14h2"/><path d="M9 12a2 2 0 0 1-2-2V6h6v4a2 2 0 0 1-2 2Z"/><path d="M12 6V3a1 1 0 0 0-1-1H9a1 1 0 0 0-1 1v3"/>',
  gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  clipboard: '<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M12 11h4"/><path d="M12 16h4"/><path d="M8 11h.01"/><path d="M8 16h.01"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
  qr: '<rect width="5" height="5" x="3" y="3" rx="1"/><rect width="5" height="5" x="16" y="3" rx="1"/><rect width="5" height="5" x="3" y="16" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3"/><path d="M21 21v.01"/><path d="M12 7v3a2 2 0 0 1-2 2H7"/><path d="M3 12h.01"/><path d="M12 3h.01"/><path d="M12 16v.01"/><path d="M16 12h1"/><path d="M21 12v.01"/><path d="M12 21v-1"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  check: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  edit: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect width="12" height="8" x="6" y="14"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  menu: '<line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/>',
  back: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  stop: '<rect width="14" height="14" x="5" y="5" rx="1"/>',
  shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/>',
  flask: '<path d="M10 2v7.527a2 2 0 0 1-.211.896L4.72 20.55a1 1 0 0 0 .9 1.45h12.76a1 1 0 0 0 .9-1.45l-5.069-10.127A2 2 0 0 1 14 9.527V2"/><path d="M8.5 2h7"/><path d="M7 16h10"/>',
  thermo: '<path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  sortAsc: '<path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="M11 12h4"/><path d="M11 16h7"/><path d="M11 20h10"/>',
  sortDesc: '<path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M11 4h10"/><path d="M11 8h7"/><path d="M11 12h4"/>',
  login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" x2="3" y1="12" y2="12"/>',
  checklist: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  list: '<path d="M3 12h.01"/><path d="M3 18h.01"/><path d="M3 6h.01"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M8 6h13"/>',
  stamp: '<path d="M5 22h14"/><path d="M19.27 13.73A2.5 2.5 0 0 0 17.5 13h-11A2.5 2.5 0 0 0 4 15.5V17a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-1.5c0-.66-.26-1.3-.73-1.77Z"/><path d="M14 13V8.5C14 7 15 7 15 5a3 3 0 0 0-3-3c-1.66 0-3 1-3 3s1 2 1 3.5V13"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21"/>',
  ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
};

function icon(name, size = 18) {
  const body = ICONS[name] || '';
  return `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

// ---- Đọc dữ liệu form ----
const str = (v, max = 500) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s === '' ? null : s.slice(0, max);
};
const dateOrNull = (v) => (v && /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : null);
// Ngày "linh hoạt": chỉ năm, tháng/năm hoặc ngày/tháng/năm.
// Lưu dạng 'YYYY', 'YYYY-MM' hoặc 'YYYY-MM-DD'. Trả null nếu rỗng hoặc không hợp lệ.
function flexDateOrNull(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, '');
  if (!s) return null;
  let y, m, d, m2;
  if ((m2 = s.match(/^(\d{4})$/))) [, y] = m2;
  else if ((m2 = s.match(/^(\d{1,2})[/.-](\d{4})$/))) [, m, y] = m2;
  else if ((m2 = s.match(/^(\d{4})-(\d{1,2})$/))) [, y, m] = m2;
  else if ((m2 = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [, d, m, y] = m2;
  else if ((m2 = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) [, y, m, d] = m2;
  else return null;
  const yy = Number(y);
  if (yy < 1900 || yy > 2100) return null;
  if (m === undefined) return y;
  const mm = Number(m);
  if (mm < 1 || mm > 12) return null;
  const ms = String(mm).padStart(2, '0');
  if (d === undefined) return `${y}-${ms}`;
  const dd = Number(d);
  const last = new Date(Date.UTC(yy, mm, 0)).getUTCDate();
  if (dd < 1 || dd > last) return null;
  return `${y}-${ms}-${String(dd).padStart(2, '0')}`;
}

function fmtFlexDate(v) {
  if (!v) return '';
  const s = String(v);
  if (/^\d{4}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s.slice(5, 7)}/${s.slice(0, 4)}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return fmtDate(s);
  return s;
}

const intOrNull = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Number.parseInt(String(v).replace(/[^\d-]/g, ''), 10);
  return Number.isFinite(n) ? n : null;
};
const oneOf = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);

// Thoát HTML cho chuỗi dựng tay trong view.
function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

module.exports = {
  TZ, ALERT_DAYS, labels, todayVN, nowLocalInput, localInputToTs, tsToLocalInput,
  fmtDate, fmtDateTime, fmtMoney, fmtSize, addMonths, addDays, daysBetween, dueState, dueText, dueTone,
  icon, eqOrder, nextByInterval, num, fmtNum, arr, str, dateOrNull, flexDateOrNull, fmtFlexDate, intOrNull, oneOf, csvCell, esc,
};
