-- Rollback Đợt 2b (22/12/2026). CHỈ chạy khi cần quay lại bản trước Đợt 2b, SAU KHI đã sao lưu.
-- Bước 1: deploy lại commit trước Đợt 2b (main 5a90a67 hoặc dot-2 12876a6).
-- Bước 2: (tuỳ chọn – các cột/bảng thừa không ảnh hưởng bản cũ) chạy đoạn dưới trong Neon SQL Editor.
-- Dữ liệu cũ (cột chữ của bảng số hiệu chính, phiếu kiểm tra cũ) không bị đụng tới khi rollback.
BEGIN;
-- Chặn rollback nếu đã có phiếu kết luận "Không kết luận được" (bản cũ không hiểu giá trị này).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM checks WHERE result = 'inconclusive') THEN
    RAISE EXCEPTION 'Có phiếu kiểm tra "Không kết luận được" – xử lý các phiếu này trước khi rollback';
  END IF;
END $$;
ALTER TABLE checks DROP CONSTRAINT IF EXISTS checks_result_check;
ALTER TABLE checks ADD CONSTRAINT checks_result_check CHECK (result IN ('pass', 'fail'));
ALTER TABLE check_values
  DROP COLUMN IF EXISTS check_item_id, DROP COLUMN IF EXISTS ref_reading, DROP COLUMN IF EXISTS x_ref,
  DROP COLUMN IF EXISTS error_value, DROP COLUMN IF EXISTS u_c, DROP COLUMN IF EXISTS expanded_u, DROP COLUMN IF EXISTS tur,
  DROP COLUMN IF EXISTS guard_w, DROP COLUMN IF EXISTS accept_low, DROP COLUMN IF EXISTS accept_high,
  DROP COLUMN IF EXISTS decision_rule, DROP COLUMN IF EXISTS verdict, DROP COLUMN IF EXISTS params;
ALTER TABLE checks
  DROP COLUMN IF EXISTS low_tur_approved_by, DROP COLUMN IF EXISTS low_tur_approved_at, DROP COLUMN IF EXISTS low_tur_reason,
  DROP COLUMN IF EXISTS followup, DROP COLUMN IF EXISTS followup_note, DROP COLUMN IF EXISTS decided_by,
  DROP COLUMN IF EXISTS decided_at, DROP COLUMN IF EXISTS decision;
DROP TABLE IF EXISTS equipment_check_items;
DROP TABLE IF EXISTS reference_materials;
ALTER TABLE calibration_points
  DROP COLUMN IF EXISTS point_value, DROP COLUMN IF EXISTS point_unit, DROP COLUMN IF EXISTS correction_value,
  DROP COLUMN IF EXISTS correction_unit, DROP COLUMN IF EXISTS uncertainty_value, DROP COLUMN IF EXISTS uncertainty_unit,
  DROP COLUMN IF EXISTS coverage_k, DROP COLUMN IF EXISTS accuracy_value, DROP COLUMN IF EXISTS accuracy_unit,
  DROP COLUMN IF EXISTS numeric_note, DROP COLUMN IF EXISTS numeric_at;
-- Cờ của công cụ chuyển đổi (Đợt 2b) – xoá để có thể chạy lại.
DELETE FROM settings WHERE key LIKE 'datatool.%';
COMMIT;
