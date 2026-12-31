-- Rollback Đợt 7 – Theo dõi điều kiện môi trường (31/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước đợt này.
-- 3) Bảng và 2 cột thừa của users KHÔNG ảnh hưởng bản cũ.
-- 4) Khối dưới chỉ khi muốn xoá hẳn cấu trúc; tự dừng nếu đã có số liệu.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM env_readings) THEN
    RAISE EXCEPTION 'Đã có số liệu môi trường – không xoá cấu trúc.';
  END IF;
  DROP TABLE IF EXISTS env_month_reviews, env_off_days, env_notices, env_reading_edits, env_readings, env_area_devices, env_area_users, env_areas;
  ALTER TABLE users DROP COLUMN IF EXISTS is_tech_lead, DROP COLUMN IF EXISTS is_quality_lead;
  DELETE FROM settings WHERE key = 'migration.dot7_env';
END $$;
