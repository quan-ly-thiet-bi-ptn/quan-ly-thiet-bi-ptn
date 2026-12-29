-- Rollback áp suất khí máy Mooney Wallace (29/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước đợt này.
-- 3) Bảng thừa KHÔNG ảnh hưởng bản cũ. Muốn dùng lại dòng "Áp suất khí" cũ: mở Danh sách việc của máy, chọn "Đang dùng".
-- 4) Khối dưới chỉ khi muốn xoá hẳn cấu trúc; tự dừng nếu đã có số liệu.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pressure_checks) THEN
    RAISE EXCEPTION 'Đã có số liệu áp suất – không xoá cấu trúc.';
  END IF;
  DROP TABLE IF EXISTS pressure_checks, pressure_limits;
  DELETE FROM settings WHERE key = 'migration.dot4b_pressure';
END $$;
