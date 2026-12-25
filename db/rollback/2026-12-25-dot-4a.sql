-- Rollback Đợt 4a (25/12/2026) – X-chart mẫu QC, En, reading_simple.
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước Đợt 4a.
-- 3) Cột / bảng thừa KHÔNG ảnh hưởng bản cũ → bình thường dừng ở bước 2.
--    Riêng chỉ tiêu đã chuyển sang X-chart / reading_simple: bản cũ không hiểu → chạy khối A để đưa về cách cũ.
-- 4) Khối B chỉ khi muốn xoá hẳn cấu trúc; tự dừng nếu đã có dữ liệu mới.

-- Khối A: đưa chỉ tiêu về cách đánh giá cũ (kết quả đã ghi không đổi).
-- BEGIN;
-- UPDATE equipment_check_items SET method = 'control_limits', decision_rule = 'control_limits', updated_at = now() WHERE method = 'xchart';
-- UPDATE equipment_check_items SET decision_rule = 'guarded', updated_at = now() WHERE decision_rule = 'reading_simple';
-- COMMIT;

-- Khối B: xoá cấu trúc (chỉ khi chưa có dữ liệu mới).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM qc_limits) OR EXISTS (SELECT 1 FROM checks WHERE qc_grade IS NOT NULL OR en_action IS NOT NULL OR cancelled_at IS NOT NULL)
     OR EXISTS (SELECT 1 FROM attachments WHERE equipment_id IS NULL OR check_id IS NOT NULL)
     OR EXISTS (SELECT 1 FROM equipment_check_items WHERE method = 'xchart' OR decision_rule = 'reading_simple') THEN
    RAISE EXCEPTION 'Đã có dữ liệu Đợt 4a (giới hạn QC, kết quả QC, tệp hoặc chỉ tiêu X-chart) – không xoá cấu trúc.';
  END IF;
  ALTER TABLE attachments DROP COLUMN IF EXISTS reference_material_id, DROP COLUMN IF EXISTS check_id;
  ALTER TABLE attachments ALTER COLUMN equipment_id SET NOT NULL;
  ALTER TABLE checks DROP COLUMN IF EXISTS qc_session, DROP COLUMN IF EXISTS qc_grade, DROP COLUMN IF EXISTS qc_lot_id, DROP COLUMN IF EXISTS qc_limit_id,
    DROP COLUMN IF EXISTS qc_extra, DROP COLUMN IF EXISTS handling, DROP COLUMN IF EXISTS handled_by, DROP COLUMN IF EXISTS handled_at, DROP COLUMN IF EXISTS impact_note,
    DROP COLUMN IF EXISTS ca_ref, DROP COLUMN IF EXISTS ca_submitted_at, DROP COLUMN IF EXISTS ca_return_note, DROP COLUMN IF EXISTS ca_approved_by,
    DROP COLUMN IF EXISTS ca_approved_at, DROP COLUMN IF EXISTS ca_note, DROP COLUMN IF EXISTS cancelled_by, DROP COLUMN IF EXISTS cancelled_at,
    DROP COLUMN IF EXISTS cancel_reason, DROP COLUMN IF EXISTS en_action;
  DROP TABLE qc_limits;
  ALTER TABLE equipment_check_items DROP COLUMN IF EXISTS n_readings, DROP COLUMN IF EXISTS sec83_approved_by, DROP COLUMN IF EXISTS sec83_approved_at, DROP COLUMN IF EXISTS sec83_note;
  ALTER TABLE reference_materials DROP COLUMN IF EXISTS prepared_date, DROP COLUMN IF EXISTS prepared_by, DROP COLUMN IF EXISTS source_material,
    DROP COLUMN IF EXISTS quantity_text, DROP COLUMN IF EXISTS start_date, DROP COLUMN IF EXISTS test_condition;
END $$;
