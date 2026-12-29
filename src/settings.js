// Cấu hình chung lưu trong bảng settings (JSONB). Có bộ nhớ đệm trong tiến trình (1 máy chủ).
const db = require('./db');

const DEFAULTS = {
  // A4: trang tra cứu nhanh khi quét QR (không cần đăng nhập).
  public_page: {
    enabled: true,
    fields: ['model', 'serial_no', 'location', 'status', 'calibration', 'maintenance', 'intermediate', 'responsible', 'cal_points'],
  },
  // Tiêu đề in theo biểu mẫu giấy TT 16.
  print: {
    org_line1: 'CÔNG TY TNHH MỘT THÀNH VIÊN TỔNG CÔNG TY CAO SU ĐỒNG NAI',
    org_line2: 'PHÒNG QUẢN LÝ CHẤT LƯỢNG',
    place: 'Đồng Nai',
    label_org: 'PHÒNG QLCL – TCT CAO SU ĐỒNG NAI', // dòng đầu của tem thiết bị
  },
  // D7.1: quy tắc mẫu QC (X-chart) – sửa ở trang Cấu hình.
  qc_rules: { ...require('./xchart').RULES },
  // D7.3: lịch làm việc và giờ nhắc việc bảo trì – sửa ở trang Cấu hình.
  work_calendar: { ...require('./maint-tasks').CALENDAR },
  // D7.5, D7.6: g, hệ số MU, giới hạn hiệu chuẩn mômen và nhiệt độ mâm.
  mooney_rules: { ...require('./mooney').RULES },
  // Đợt 5: giới hạn kiểm tra căn, thời gian, lực, đường kính mâm của máy P0.
  p0_rules: { ...require('./p0').RULES },
  // Kiểm nghiệm viên chỉ thao tác trên thiết bị thuộc chỉ tiêu được cấp – bật ở trang Chỉ tiêu thử nghiệm.
  knv_scope: { enabled: false },
  // F2: email nhắc việc.
  notify: { recipients: [], weekly: true, instant: true },
  // Tính năng bật/tắt. Nhật ký sử dụng tạm ẩn – sẽ dùng lại khi thiết bị kết nối IoT (dữ liệu cũ vẫn giữ).
  features: {
    usage_log: false,
  },
};

const PUBLIC_FIELDS = {
  photo: 'Ảnh thiết bị',
  model: 'Model',
  serial_no: 'Số serial',
  manufacturer: 'Hãng sản xuất / Nước sản xuất',
  location: 'Vị trí',
  status: 'Trạng thái',
  calibration: 'Hạn hiệu chuẩn',
  maintenance: 'Hạn bảo trì',
  intermediate: 'Hạn kiểm tra giữa kỳ',
  responsible: 'Người kiểm soát',
  measuring: 'Phạm vi đo / Độ chính xác',
  cal_points: 'Bảng số hiệu chính (lần hiệu chuẩn mới nhất)',
};

const cache = new Map();

async function getSetting(key) {
  if (cache.has(key)) return cache.get(key);
  const r = await db.one('SELECT value FROM settings WHERE key = $1', [key]);
  const v = r ? (typeof r.value === 'string' ? JSON.parse(r.value) : r.value) : null;
  const out = { ...(DEFAULTS[key] || {}), ...(v || {}) };
  cache.set(key, out);
  return out;
}

async function setSetting(key, value) {
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
  cache.delete(key);
}

function clearSettingsCache() {
  cache.clear();
}

module.exports = { getSetting, setSetting, clearSettingsCache, PUBLIC_FIELDS };
