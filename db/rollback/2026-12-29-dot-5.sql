-- Rollback Đợt 5 – máy đo độ dẻo nhanh P0/PRI (29/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Chạy khối dưới. 3) Deploy lại commit trước đợt này.
-- Bản cũ không hiểu cách tính 'p0_periodic' (sẽ báo lỗi khi khởi động nếu còn dòng này), nên phải chạy khối dưới TRƯỚC khi deploy.
-- Khối tự dừng nếu đã có số liệu P0.
DO $$
DECLARE before JSONB;
BEGIN
  IF EXISTS (SELECT 1 FROM p0_daily_checks) OR EXISTS (SELECT 1 FROM p0_gauge_checks) OR EXISTS (SELECT 1 FROM p0_records)
     OR EXISTS (SELECT 1 FROM checks k JOIN equipment e ON e.id = k.equipment_id WHERE e.category ILIKE '%p0/pri%' AND k.form_code IN ('QF 16-24', 'QF 16-25')) THEN
    RAISE EXCEPTION 'Đã có số liệu P0 – không xoá cấu trúc.';
  END IF;
  SELECT value -> 'before' INTO before FROM settings WHERE key = 'migration.dot5_p0';
  UPDATE equipment e SET category = before ->> e.id::text, intermediate_check_form = replace(intermediate_check_form, 'QF 16-24', 'QF 16-10') WHERE before ? e.id::text;
  DELETE FROM maintenance_tasks t WHERE t.special IS NOT NULL AND NOT EXISTS (SELECT 1 FROM maintenance_task_logs l WHERE l.task_id = t.id);
  DELETE FROM equipment_check_items WHERE method = 'p0_periodic';
  UPDATE equipment_check_items i SET method = 'control_limits', decision_rule = 'control_limits', form_code = 'QF 16-10'
   WHERE i.method = 'xchart' AND i.form_code = 'QF 16-24' AND NOT EXISTS (SELECT 1 FROM qc_limits l WHERE l.check_item_id = i.id);
  UPDATE equipment_check_items SET form_code = 'QF 16-10' WHERE form_code = 'QF 16-24';
  DROP TABLE IF EXISTS p0_records, p0_gauge_checks, p0_daily_checks, thickness_gauges;
  ALTER TABLE maintenance_tasks DROP COLUMN IF EXISTS special;
  DELETE FROM settings WHERE key IN ('migration.dot5_p0', 'p0_rules');
END $$;
