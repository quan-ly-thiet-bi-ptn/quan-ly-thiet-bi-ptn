-- Rollback Đợt 4b (26/12/2026) – việc bảo trì, hiệu chuẩn mômen, xem xét tháng.
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước Đợt 4b.
-- 3) Bảng thừa KHÔNG ảnh hưởng bản cũ → bình thường dừng ở bước 2.
-- 4) Khối dưới chỉ khi muốn xoá hẳn cấu trúc; tự dừng nếu đã có dữ liệu ghi nhận (danh sách việc khởi tạo không tính).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM maintenance_task_logs) OR EXISTS (SELECT 1 FROM equipment_idle_days)
     OR EXISTS (SELECT 1 FROM torque_requests) OR EXISTS (SELECT 1 FROM monthly_reviews) THEN
    RAISE EXCEPTION 'Đã có dữ liệu Đợt 4b (nhật ký bảo trì, ngày nghỉ máy, hiệu chuẩn mômen hoặc xem xét tháng) – không xoá cấu trúc.';
  END IF;
  DROP TABLE IF EXISTS monthly_reviews, torque_requests, equipment_idle_days, maintenance_task_logs, maintenance_tasks;
END $$;
