-- Rollback Đợt 4c (26/12/2026) – QF 16-22, QF 16-23.
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước Đợt 4c.
-- 3) TRƯỚC khi bản cũ khởi động phải bỏ chỉ tiêu kiểu mới (bản cũ siết lại ràng buộc cách tính) → chạy khối dưới.
-- Khối dưới tự dừng nếu đã có biên bản. Lịch sử bán kính tang bị xoá theo bộ gá.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM mooney_records) OR EXISTS (SELECT 1 FROM mooney_kit_radii WHERE measured) THEN
    RAISE EXCEPTION 'Đã có biên bản QF 16-22 / QF 16-23 hoặc số đo bán kính tang – không xoá cấu trúc.';
  END IF;
  DELETE FROM equipment_check_items WHERE method IN ('torque', 'torque_sw', 'speed', 'plate_temp');
  ALTER TABLE equipment_check_items DROP CONSTRAINT IF EXISTS equipment_check_items_method_check;
  ALTER TABLE equipment_check_items ADD CONSTRAINT equipment_check_items_method_check CHECK (method IN ('indication', 'setpoint', 'monitor', 'en', 'control_limits', 'xchart'));
  ALTER TABLE torque_requests DROP COLUMN IF EXISTS close_check_id;
  DROP TABLE IF EXISTS mooney_records, mooney_kit_radii, mooney_kits;
END $$;
