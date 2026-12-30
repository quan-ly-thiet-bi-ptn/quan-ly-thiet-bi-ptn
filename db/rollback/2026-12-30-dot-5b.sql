-- Rollback Đợt 5b – mẫu chuẩn (En) hằng tháng (30/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước đợt này. 3) Chạy khối dưới.
-- Hạn kiểm tra giữa kỳ của máy tự tính lại ở lần đo kế tiếp. Kết quả En giữ nguyên.
DO $$
DECLARE m JSONB;
BEGIN
  SELECT value INTO m FROM settings WHERE key = 'migration.dot5b_en_monthly';
  IF m IS NULL THEN RAISE NOTICE 'Chưa chạy Đợt 5b.'; RETURN; END IF;
  UPDATE equipment_check_items SET frequency = 'weekly' WHERE frequency = 'monthly' AND id IN (SELECT x::int FROM jsonb_array_elements_text(m -> 'items') x);
  UPDATE equipment SET intermediate_check_content = replace(intermediate_check_content, 'mẫu chuẩn (1 tháng)', 'mẫu chuẩn (1 tuần)') WHERE id IN (SELECT x::int FROM jsonb_array_elements_text(m -> 'text') x);
  IF (m ->> 'en_days')::int > 0 THEN UPDATE settings SET value = jsonb_set(value, '{en_days}', '7') WHERE key = 'qc_rules' AND value ->> 'en_days' = '35'; END IF;
  DELETE FROM settings WHERE key = 'migration.dot5b_en_monthly';
END $$;
