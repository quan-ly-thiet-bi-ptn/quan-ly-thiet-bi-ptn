// Tạo dữ liệu mẫu để chạy thử trên máy: `npm run seed:demo`
// Mặc định KHÔNG chạy khi có DATABASE_URL (tránh ghi dữ liệu giả lên CSDL thật). Thêm --force nếu thực sự muốn.
try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* không có .env */ }
const bcrypt = require('bcryptjs');
const db = require('./db');
const h = require('./helpers');

// Mật khẩu chung của các tài khoản demo (chỉ dùng cho dữ liệu thử).
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'demo-ptn-2026';

async function main() {
  if (process.env.DATABASE_URL && !process.argv.includes('--force')) {
    console.error('Đang trỏ tới CSDL thật (DATABASE_URL). Dừng lại để tránh ghi dữ liệu demo. Dùng --force nếu chắc chắn.');
    process.exit(1);
  }
  await db.init();
  const exists = await db.one('SELECT COUNT(*)::int AS n FROM equipment');
  if (exists.n > 0) { console.log('Đã có dữ liệu thiết bị — bỏ qua.'); return db.end(); }

  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);
  const users = [
    ['quanly', 'Trần Thị Quản Lý', 'manager'],
    ['truongphong', 'Phạm Văn Duyệt', 'approver'],
    ['kiemnghiem1', 'Nguyễn Văn An', 'analyst'],
    ['kiemnghiem2', 'Lê Thị Bình', 'analyst'],
  ];
  const ids = {};
  for (const [u, n, r] of users) {
    const row = await db.one(
      `INSERT INTO users (username, password_hash, full_name, role) VALUES ($1, $2, $3, $4)
       ON CONFLICT (username) DO UPDATE SET full_name = EXCLUDED.full_name RETURNING id`, [u, hash, n, r]);
    ids[u] = row.id;
  }

  const t = h.todayVN();
  const eq = [
    ['CAN-01', 'Cân phân tích 4 số lẻ', 'Cân', 'XS205', 'B712345678', 'Mettler Toledo – Thuỵ Sĩ', 'Phòng Hoá lý', 12, 6, h.addDays(t, -5), h.addDays(t, 40), 'in_use', '0 – 220 g', 'd = 0,1 mg'],
    ['CAN-02', 'Cân kỹ thuật 2 số lẻ', 'Cân', 'PX3202', '8341234', 'Ohaus – Mỹ', 'Phòng Hoá lý', 12, 6, h.addDays(t, 18), h.addDays(t, 90), 'in_use', '0 – 3200 g', 'd = 0,01 g'],
    ['TS-01', 'Tủ sấy đối lưu', 'Tủ sấy', 'UN110', 'L216.1234', 'Memmert – Đức', 'Phòng Hoá lý', 12, 3, h.addDays(t, 120), h.addDays(t, -3), 'in_use', '20 – 300 °C', '± 0,5 °C'],
    ['PH-01', 'Máy đo pH để bàn', 'Máy đo pH', 'S220', 'B523456', 'Mettler Toledo – Thuỵ Sĩ', 'Phòng Hoá lý', 6, null, h.addDays(t, 75), null, 'in_use', 'pH 0 – 14', '± 0,002 pH'],
    ['HPLC-01', 'Máy sắc ký lỏng hiệu năng cao', 'Sắc ký', '1260 Infinity II', 'DEAE123456', 'Agilent – Mỹ', 'Phòng Sắc ký', 12, 6, h.addDays(t, 200), h.addDays(t, 25), 'maintenance', '', ''],
    ['UV-01', 'Máy quang phổ UV-Vis', 'Quang phổ', 'UV-1900i', 'A123456789', 'Shimadzu – Nhật Bản', 'Phòng Sắc ký', 12, 12, h.addDays(t, -40), h.addDays(t, 150), 'calibrating', '190 – 1100 nm', '± 0,1 nm'],
    ['NK-01', 'Nhiệt kế điện tử chuẩn', 'Nhiệt kế', 'TP-101', 'NK2024-01', 'Trung Quốc', 'Kho dụng cụ', 12, null, h.addDays(t, 300), null, 'standby', '-50 – 300 °C', '± 0,1 °C'],
    ['BEP-01', 'Bể điều nhiệt', 'Bể ổn nhiệt', 'WNB 22', 'L822.0099', 'Memmert – Đức', 'Phòng Vi sinh', 12, 6, h.addDays(t, 60), h.addDays(t, 10), 'broken', '10 – 95 °C', '± 0,1 °C'],
  ];
  const eqIds = {};
  for (const [code, name, cat, model, sn, mf, loc, ci, mi, ncal, nmaint, status, range, acc] of eq) {
    const r = await db.one(
      `INSERT INTO equipment (code, name, category, model, serial_no, manufacturer, location, calibration_interval_months, maintenance_interval_months,
         next_calibration_date, next_maintenance_date, status, measuring_range, accuracy, responsible_user_id, in_service_date)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [code, name, cat, model, sn, mf, loc, ci, mi, ncal, nmaint, status, range || null, acc || null, ids.quanly, h.addDays(t, -700)]);
    eqIds[code] = r.id;
  }

  await db.query(
    `INSERT INTO calibrations (equipment_id, type, performed_date, due_date, provider, certificate_no, result, created_by) VALUES
     ($1, 'calibration', $2, $3, 'Trung tâm Kỹ thuật TC-ĐL-CL 3', 'V09.1234/24', 'pass', $4),
     ($5, 'calibration', $6, $7, 'Trung tâm Kỹ thuật TC-ĐL-CL 3', 'V09.5678/25', 'pass', $4),
     ($1, 'intermediate_check', $8, NULL, 'Nội bộ', NULL, 'pass', $4)`,
    [eqIds['CAN-01'], h.addDays(t, -370), h.addDays(t, -5), ids.quanly, eqIds['CAN-02'], h.addDays(t, -347), h.addDays(t, 18), h.addDays(t, -180)]);

  await db.query(
    `INSERT INTO maintenance (equipment_id, kind, title, description, reported_date, status, created_by) VALUES
     ($1, 'incident', 'Bể không giữ được nhiệt độ cài đặt', 'Nhiệt độ dao động ±2 °C so với cài đặt 37 °C.', $2, 'open', $3),
     ($4, 'repair', 'Thay đèn D2 và vệ sinh buồng đo', NULL, $5, 'in_progress', $6)`,
    [eqIds['BEP-01'], h.addDays(t, -2), ids.kiemnghiem2, eqIds['HPLC-01'], h.addDays(t, -6), ids.quanly]);

  await db.query(
    `INSERT INTO usage_logs (equipment_id, user_id, start_at, end_at, purpose, sample_ref, condition_before, condition_after) VALUES
     ($1, $2, now() - interval '1 day 3 hours', now() - interval '1 day 2 hours', 'Cân mẫu xác định độ ẩm', 'M-2026-0101', 'ok', 'ok'),
     ($3, $4, now() - interval '40 minutes', NULL, 'Sấy mẫu xác định độ ẩm', 'M-2026-0102', 'ok', NULL)`,
    [eqIds['CAN-02'], ids.kiemnghiem1, eqIds['TS-01'], ids.kiemnghiem2]);

  console.log('Đã tạo dữ liệu mẫu: 8 thiết bị, 3 tài khoản demo (quanly, kiemnghiem1, kiemnghiem2).');
  console.log('Mật khẩu tài khoản demo nằm trong src/seed-demo.js (DEMO_PASSWORD).');
  await db.end();
}

main().catch((e) => { console.error(e); process.exit(1); });
