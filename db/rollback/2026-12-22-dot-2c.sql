-- Rollback Đợt 2c (22/12/2026) – phiếu kiểm tra theo chỉ tiêu.
-- 1) Deploy lại commit trước Đợt 2c. Đợt 2c KHÔNG tạo bảng mới; chỉ nới cột checks.result từ VARCHAR(10) lên VARCHAR(14)
--    và ghi thêm dữ liệu vào các cột / bảng đã có từ Đợt 2b (check_values.params…, equipment_check_items, reference_materials).
-- 2) Cột rộng hơn không ảnh hưởng bản cũ → KHÔNG cần chạy gì thêm.
-- 3) Chỉ khi muốn thu hẹp lại cột (không bắt buộc): phải chưa có kết quả 'inconclusive'.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM checks WHERE result = 'inconclusive') THEN
    RAISE EXCEPTION 'Có kết quả "Không kết luận được" – xử lý / sao lưu trước khi thu hẹp cột.';
  END IF;
END $$;
-- ALTER TABLE checks ALTER COLUMN result TYPE VARCHAR(10);
