-- Rollback phân quyền theo chỉ tiêu thử nghiệm (28/12/2026).
-- 1) Tải bản sao lưu toàn bộ (trang Sao lưu). 2) Deploy lại commit trước đó.
-- 3) Bảng thừa KHÔNG ảnh hưởng bản cũ → bình thường dừng ở bước 2.
-- 4) Khối dưới chỉ khi muốn xoá hẳn cấu trúc; tự dừng nếu đã có dữ liệu.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM test_params) THEN
    RAISE EXCEPTION 'Đã có danh mục chỉ tiêu thử nghiệm – không xoá cấu trúc.';
  END IF;
  DROP TABLE IF EXISTS user_test_params, test_param_equipment, test_params;
END $$;
