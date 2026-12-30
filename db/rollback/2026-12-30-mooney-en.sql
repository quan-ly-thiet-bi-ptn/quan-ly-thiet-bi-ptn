-- Rollback: máy Mooney gộp 2 chỉ tiêu mẫu chuẩn (En) thành 1 (30/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước. 3) Chạy khối dưới.
-- Kết quả ghi sau khi gộp vẫn nằm ở chỉ tiêu "nhớt thấp".
DO $$
DECLARE m JSONB; b JSONB; r JSONB;
BEGIN
  SELECT value INTO m FROM settings WHERE key = 'migration.mooney_en_one';
  IF m IS NULL THEN RAISE NOTICE 'Chưa chạy.'; RETURN; END IF;
  FOR b IN SELECT * FROM jsonb_array_elements(m -> 'before') LOOP
    UPDATE equipment_check_items SET name = b -> 'keep' ->> 'name', reference_material_id = (b -> 'keep' ->> 'reference_material_id')::int,
      n_readings = (b -> 'keep' ->> 'n_readings')::int, u_lab = (b -> 'keep' ->> 'u_lab')::numeric WHERE id = (b -> 'keep' ->> 'id')::int;
    UPDATE equipment_check_items SET active = TRUE WHERE id IN (SELECT x::int FROM jsonb_array_elements_text(b -> 'off') x);
  END LOOP;
  FOR r IN SELECT * FROM jsonb_array_elements(m -> 'moved') LOOP
    UPDATE check_values SET check_item_id = (r ->> 1)::int WHERE id = (r ->> 0)::int;
  END LOOP;
  DELETE FROM settings WHERE key = 'migration.mooney_en_one';
END $$;
