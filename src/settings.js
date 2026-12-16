// Cấu hình chung lưu trong bảng settings (JSONB).
const db = require('./db');

const DEFAULTS = {
  // A4: trang tra cứu nhanh khi quét QR (không cần đăng nhập).
  public_page: {
    enabled: true,
    fields: ['model', 'serial_no', 'location', 'status', 'calibration', 'maintenance', 'intermediate', 'responsible'],
  },
};

const PUBLIC_FIELDS = {
  model: 'Model',
  serial_no: 'Số serial',
  manufacturer: 'Hãng sản xuất / Xuất xứ',
  location: 'Vị trí',
  status: 'Trạng thái',
  calibration: 'Hạn hiệu chuẩn',
  maintenance: 'Hạn bảo trì',
  intermediate: 'Hạn kiểm tra giữa kỳ',
  responsible: 'Người phụ trách',
  measuring: 'Phạm vi đo / Độ chính xác',
};

async function getSetting(key) {
  const r = await db.one('SELECT value FROM settings WHERE key = $1', [key]);
  const v = r ? (typeof r.value === 'string' ? JSON.parse(r.value) : r.value) : null;
  return { ...(DEFAULTS[key] || {}), ...(v || {}) };
}

async function setSetting(key, value) {
  await db.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [key, JSON.stringify(value)],
  );
}

module.exports = { getSetting, setSetting, PUBLIC_FIELDS };
