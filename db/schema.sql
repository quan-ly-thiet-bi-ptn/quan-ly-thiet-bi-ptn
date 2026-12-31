-- Schema: Phần mềm quản lý thiết bị phòng thử nghiệm
-- Chạy tự động khi khởi động ứng dụng (idempotent).

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(60)  NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  full_name     VARCHAR(120) NOT NULL,
  email         VARCHAR(160),
  role          VARCHAR(20)  NOT NULL DEFAULT 'analyst'
                CHECK (role IN ('admin', 'manager', 'analyst')),
  active        BOOLEAN      NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS equipment (
  id                          SERIAL PRIMARY KEY,
  code                        VARCHAR(40)  NOT NULL UNIQUE,
  name                        VARCHAR(200) NOT NULL,
  category                    VARCHAR(100),
  model                       VARCHAR(120),
  serial_no                   VARCHAR(120),
  manufacturer                VARCHAR(120),
  supplier                    VARCHAR(160),
  location                    VARCHAR(160),
  department                  VARCHAR(120),
  purchase_date               VARCHAR(10),  -- 'YYYY' | 'YYYY-MM' | 'YYYY-MM-DD'
  in_service_date             VARCHAR(10),
  status                      VARCHAR(20) NOT NULL DEFAULT 'in_use'
                              CHECK (status IN ('in_use', 'standby', 'calibrating', 'maintenance', 'broken', 'retired')),
  responsible_user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  calibration_interval_months INTEGER CHECK (calibration_interval_months > 0),
  maintenance_interval_months INTEGER CHECK (maintenance_interval_months > 0),
  next_calibration_date       DATE,
  next_maintenance_date       DATE,
  measuring_range             VARCHAR(200),
  accuracy                    VARCHAR(200),
  specs                       TEXT,
  notes                       TEXT,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_equipment_next_cal   ON equipment (next_calibration_date);
CREATE INDEX IF NOT EXISTS idx_equipment_next_maint ON equipment (next_maintenance_date);

CREATE TABLE IF NOT EXISTS calibrations (
  id             SERIAL PRIMARY KEY,
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  type           VARCHAR(30) NOT NULL DEFAULT 'calibration'
                 CHECK (type IN ('calibration', 'verification', 'intermediate_check')),
  performed_date DATE NOT NULL,
  due_date       DATE,
  provider       VARCHAR(200),
  certificate_no VARCHAR(120),
  result         VARCHAR(20) NOT NULL DEFAULT 'pass'
                 CHECK (result IN ('pass', 'conditional', 'fail')),
  notes          TEXT,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_calibrations_equipment ON calibrations (equipment_id, performed_date DESC);

CREATE TABLE IF NOT EXISTS maintenance (
  id             SERIAL PRIMARY KEY,
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  kind           VARCHAR(20) NOT NULL DEFAULT 'preventive'
                 CHECK (kind IN ('preventive', 'repair', 'incident')),
  title          VARCHAR(200) NOT NULL,
  description    TEXT,
  reported_date  DATE NOT NULL,
  performed_date DATE,
  status         VARCHAR(20) NOT NULL DEFAULT 'open'
                 CHECK (status IN ('open', 'in_progress', 'done')),
  performed_by   VARCHAR(160),
  cost           NUMERIC(14, 0),
  next_due_date  DATE,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_maintenance_equipment ON maintenance (equipment_id, reported_date DESC);

CREATE TABLE IF NOT EXISTS usage_logs (
  id               SERIAL PRIMARY KEY,
  equipment_id     INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  start_at         TIMESTAMPTZ NOT NULL,
  end_at           TIMESTAMPTZ,
  purpose          VARCHAR(300),
  sample_ref       VARCHAR(200),
  condition_before VARCHAR(10) NOT NULL DEFAULT 'ok' CHECK (condition_before IN ('ok', 'issue')),
  condition_after  VARCHAR(10) CHECK (condition_after IN ('ok', 'issue')),
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_equipment ON usage_logs (equipment_id, start_at DESC);

CREATE TABLE IF NOT EXISTS attachments (
  id             SERIAL PRIMARY KEY,
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  calibration_id INTEGER REFERENCES calibrations(id) ON DELETE CASCADE,
  maintenance_id INTEGER REFERENCES maintenance(id) ON DELETE CASCADE,
  filename       VARCHAR(255) NOT NULL,
  mime           VARCHAR(120) NOT NULL,
  size           INTEGER NOT NULL,
  data           BYTEA NOT NULL,
  uploaded_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attachments_equipment ON attachments (equipment_id);

CREATE TABLE IF NOT EXISTS audit_log (
  id         SERIAL PRIMARY KEY,
  user_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action     VARCHAR(40) NOT NULL,
  entity     VARCHAR(40) NOT NULL,
  entity_id  INTEGER,
  details    TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  sid    VARCHAR(255) PRIMARY KEY,
  sess   JSONB NOT NULL,
  expire TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expire ON sessions (expire);

-- Nâng cấp: ngày trang bị / ngày đưa vào sử dụng cho phép chỉ nhập năm hoặc tháng/năm.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'equipment' AND column_name = 'purchase_date' AND data_type = 'date') THEN
    ALTER TABLE equipment ALTER COLUMN purchase_date TYPE VARCHAR(10) USING to_char(purchase_date, 'YYYY-MM-DD');
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'equipment' AND column_name = 'in_service_date' AND data_type = 'date') THEN
    ALTER TABLE equipment ALTER COLUMN in_service_date TYPE VARCHAR(10) USING to_char(in_service_date, 'YYYY-MM-DD');
  END IF;
END $$;

-- ===== Đợt 1 (16/12/2026) =====
-- A4: mã định danh cố định cho tem QR.
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS public_token VARCHAR(32);
UPDATE equipment SET public_token = substr(md5(random()::text || id::text || clock_timestamp()::text), 1, 16) WHERE public_token IS NULL;
ALTER TABLE equipment ALTER COLUMN public_token SET DEFAULT substr(md5(random()::text || clock_timestamp()::text), 1, 16);
CREATE UNIQUE INDEX IF NOT EXISTS idx_equipment_public_token ON equipment (public_token);

-- A5: yêu cầu hiệu chuẩn / bảo trì / kiểm tra giữa kỳ (mặc định theo việc đã nhập chu kỳ hay chưa).
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS requires_calibration BOOLEAN;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS requires_maintenance BOOLEAN;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS requires_intermediate_check BOOLEAN;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS next_intermediate_check_date DATE;
UPDATE equipment SET requires_calibration = (calibration_interval_months IS NOT NULL) WHERE requires_calibration IS NULL;
UPDATE equipment SET requires_maintenance = (maintenance_interval_months IS NOT NULL) WHERE requires_maintenance IS NULL;
UPDATE equipment SET requires_intermediate_check = FALSE WHERE requires_intermediate_check IS NULL;
ALTER TABLE equipment ALTER COLUMN requires_calibration SET DEFAULT FALSE;
ALTER TABLE equipment ALTER COLUMN requires_maintenance SET DEFAULT FALSE;
ALTER TABLE equipment ALTER COLUMN requires_intermediate_check SET DEFAULT FALSE;
ALTER TABLE equipment ALTER COLUMN requires_calibration SET NOT NULL;
ALTER TABLE equipment ALTER COLUMN requires_maintenance SET NOT NULL;
ALTER TABLE equipment ALTER COLUMN requires_intermediate_check SET NOT NULL;

-- A3: mã thiết bị duy nhất không phân biệt hoa thường (bỏ qua nếu dữ liệu cũ đang trùng).
DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS idx_equipment_code_ci ON equipment (lower(code));
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Có mã thiết bị trùng nhau khi không phân biệt hoa thường – chưa tạo chỉ mục.';
END $$;

-- Cấu hình chung (bật/tắt trang tra cứu QR…).
CREATE TABLE IF NOT EXISTS settings (
  key        VARCHAR(60) PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A1: bản sao lưu tự động / trước khi khôi phục.
CREATE TABLE IF NOT EXISTS backups (
  id         SERIAL PRIMARY KEY,
  kind       VARCHAR(20) NOT NULL DEFAULT 'auto' CHECK (kind IN ('auto', 'manual', 'pre_restore')),
  filename   VARCHAR(160) NOT NULL,
  size       INTEGER NOT NULL,
  data       BYTEA NOT NULL,
  note       VARCHAR(300),
  created_by INTEGER, -- không đặt khoá ngoại: bản sao lưu phải còn nguyên khi khôi phục (TRUNCATE users)
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE backups DROP CONSTRAINT IF EXISTS backups_created_by_fkey;

-- A8: nhật ký hệ thống chỉ được thêm, không sửa/xoá.
CREATE INDEX IF NOT EXISTS idx_audit_user ON audit_log (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity, entity_id);
CREATE OR REPLACE FUNCTION audit_log_readonly() RETURNS trigger AS $$
BEGIN
  -- Cho phép duy nhất việc gỡ liên kết người dùng (ON DELETE SET NULL), mọi sửa đổi khác bị chặn.
  IF TG_OP = 'UPDATE' AND NEW.user_id IS NULL AND OLD.user_id IS NOT NULL
     AND NEW.action = OLD.action AND NEW.entity = OLD.entity AND NEW.entity_id IS NOT DISTINCT FROM OLD.entity_id
     AND NEW.details IS NOT DISTINCT FROM OLD.details AND NEW.created_at = OLD.created_at THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Nhật ký hệ thống không được sửa hoặc xoá';
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_audit_log_readonly ON audit_log;
CREATE TRIGGER trg_audit_log_readonly BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION audit_log_readonly();

-- ===== Đợt 2 (16/12/2026) =====
-- F1: vai trò Trưởng phòng / Người phê duyệt.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin', 'manager', 'approver', 'analyst'));

-- B0: trường mới cho hồ sơ thiết bị (QF 16-01, QF 16-03, ISO 17025 mục 6.4.13).
ALTER TABLE equipment ALTER COLUMN code TYPE VARCHAR(60);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS name_en VARCHAR(200);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS country_of_origin VARCHAR(120);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS purpose TEXT;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS software_version VARCHAR(160);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS acceptance_criteria TEXT;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS intermediate_check_interval VARCHAR(20);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS intermediate_check_samples INTEGER;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS intermediate_check_content TEXT;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS intermediate_check_form VARCHAR(120);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS intermediate_check_tolerance VARCHAR(300);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS internal_maintenance TEXT;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS external_maintenance_plan VARCHAR(300);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS rarely_used BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS controller_title VARCHAR(160);
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS photo_attachment_id INTEGER;
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS check_template_id INTEGER;

-- B1: danh mục chuẩn hoá (Loại thiết bị, Vị trí, Bộ phận).
CREATE TABLE IF NOT EXISTS catalog_items (
  id         SERIAL PRIMARY KEY,
  kind       VARCHAR(20) NOT NULL CHECK (kind IN ('category', 'location', 'department')),
  name       VARCHAR(160) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_catalog_kind_name ON catalog_items (kind, lower(name));

-- B2 (chuẩn bị): phân loại tệp đính kèm.
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS category VARCHAR(30);

-- C1: bảng số hiệu chính có cấu trúc (ISO 17025 mục 6.4.11).
CREATE TABLE IF NOT EXISTS calibration_points (
  id                SERIAL PRIMARY KEY,
  calibration_id    INTEGER NOT NULL REFERENCES calibrations(id) ON DELETE CASCADE,
  seq               INTEGER NOT NULL DEFAULT 0,
  quantity          VARCHAR(160),
  point             VARCHAR(80),
  correction        VARCHAR(80),
  uncertainty       VARCHAR(80),
  total_error       VARCHAR(80),
  required_accuracy VARCHAR(80),
  evaluation        VARCHAR(10) CHECK (evaluation IN ('pass', 'fail')),
  used_for          VARCHAR(200),
  mandatory         BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_cal_points ON calibration_points (calibration_id, seq);

-- C2, C3: đánh giá kết quả hiệu chuẩn, trường bổ sung.
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS label_no VARCHAR(80);
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS issue_date DATE;
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS method VARCHAR(200);
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS evaluated_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS evaluated_date DATE;
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE calibrations ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- D: kiểm tra giữa kỳ / hằng ngày theo mẫu phiếu.
CREATE TABLE IF NOT EXISTS check_templates (
  id          SERIAL PRIMARY KEY,
  form_code   VARCHAR(40) NOT NULL,
  title       VARCHAR(200) NOT NULL,
  description TEXT,
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS check_template_items (
  id          SERIAL PRIMARY KEY,
  template_id INTEGER NOT NULL REFERENCES check_templates(id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL DEFAULT 0,
  name        VARCHAR(160) NOT NULL,
  unit        VARCHAR(30),
  target      NUMERIC,
  tolerance   NUMERIC,
  min_value   NUMERIC,
  max_value   NUMERIC
);
CREATE INDEX IF NOT EXISTS idx_check_tpl_items ON check_template_items (template_id, seq);
CREATE TABLE IF NOT EXISTS checks (
  id           SERIAL PRIMARY KEY,
  equipment_id INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  template_id  INTEGER REFERENCES check_templates(id) ON DELETE SET NULL,
  form_code    VARCHAR(40),
  performed_at TIMESTAMPTZ NOT NULL,
  performed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reference_equipment VARCHAR(200),
  result       VARCHAR(10) NOT NULL CHECK (result IN ('pass', 'fail')),
  notes        TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_checks_equipment ON checks (equipment_id, performed_at DESC);
CREATE TABLE IF NOT EXISTS check_values (
  id        SERIAL PRIMARY KEY,
  check_id  INTEGER NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  seq       INTEGER NOT NULL DEFAULT 0,
  name      VARCHAR(160) NOT NULL,
  unit      VARCHAR(30),
  target    NUMERIC,
  tolerance NUMERIC,
  min_value NUMERIC,
  max_value NUMERIC,
  measured  NUMERIC,
  ok        BOOLEAN
);
CREATE INDEX IF NOT EXISTS idx_check_values ON check_values (check_id, seq);

-- E1: phiếu báo hư (QF 16-07). E2: đưa trở lại sử dụng (QF 16-08). E3: bảo trì nội bộ / bên ngoài.
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS reported_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS test_parameter VARCHAR(200);
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS cause TEXT;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS out_of_service_label BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS impact VARCHAR(10) CHECK (impact IN ('none', 'affected'));
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS impact_desc TEXT;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS impact_action TEXT;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS nc_ref VARCHAR(80);
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS provider_type VARCHAR(10) CHECK (provider_type IN ('internal', 'external'));
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS verification TEXT;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS released_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE maintenance ADD COLUMN IF NOT EXISTS released_at TIMESTAMPTZ;
UPDATE maintenance SET reported_by = created_by WHERE reported_by IS NULL AND kind = 'incident';

-- E4: lý do khi vẫn sử dụng thiết bị đang có cảnh báo.
ALTER TABLE usage_logs ADD COLUMN IF NOT EXISTS override_reason VARCHAR(300);

-- F1: phê duyệt kế hoạch năm (hiệu chuẩn, kiểm tra giữa kỳ, bảo trì).
CREATE TABLE IF NOT EXISTS plan_approvals (
  id          SERIAL PRIMARY KEY,
  kind        VARCHAR(20) NOT NULL CHECK (kind IN ('calibration', 'check', 'maintenance', 'rarely_used')),
  year        INTEGER NOT NULL,
  approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note        VARCHAR(300)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_plan_approvals ON plan_approvals (kind, year);

-- Lưu tệp đính kèm trên Google Drive: store = 'db' (trong cột data) hoặc 'gdrive' (ext_id = mã tệp trên Drive).
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS store VARCHAR(10) NOT NULL DEFAULT 'db';
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS ext_id VARCHAR(200);
ALTER TABLE attachments ALTER COLUMN data DROP NOT NULL;
-- Thông tin bí mật (khoá kết nối Google Drive) – không đưa vào bản sao lưu.
CREATE TABLE IF NOT EXISTS secrets (
  key        VARCHAR(60) PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Thiết bị truyền chuẩn: được chọn làm "Thiết bị kiểm tra" trong phiếu kiểm tra (tự lấy ngày HC, tem HC).
ALTER TABLE equipment ADD COLUMN IF NOT EXISTS reference_standard BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS reference_ids INTEGER[];
ALTER TABLE checks ADD COLUMN IF NOT EXISTS reference_note VARCHAR(200);
ALTER TABLE checks ALTER COLUMN reference_equipment TYPE VARCHAR(1000);

-- ===== Đợt 2b (22/12/2026) – D4 / D6: quy tắc quyết định có tính độ KĐBĐ =====
-- Chỉ THÊM bảng / cột (giữ nguyên dữ liệu cũ). Hướng rollback: db/rollback/2026-12-22-dot-2b.sql.

-- C1 / D4.1: bảng số hiệu chính dạng số – điền bởi công cụ "Chuyển bảng số hiệu chính" (chạy thử trước).
-- Cột chữ cũ (point, correction, uncertainty, required_accuracy) giữ nguyên làm bản gốc.
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS point_value NUMERIC;
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS point_unit VARCHAR(30);
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS correction_value NUMERIC;
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS correction_unit VARCHAR(30);
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS uncertainty_value NUMERIC;
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS uncertainty_unit VARCHAR(30);
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS coverage_k NUMERIC;            -- trống = 2
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS accuracy_value NUMERIC;         -- độ chính xác yêu cầu ±
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS accuracy_unit VARCHAR(30);
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS numeric_note VARCHAR(300);     -- ghi chú khi chuyển đổi
ALTER TABLE calibration_points ADD COLUMN IF NOT EXISTS numeric_at TIMESTAMPTZ;

-- D5 #10 / D6.3: chất chuẩn, mẫu chuẩn (En), lô mẫu QC (giới hạn kiểm soát – TB và s do PTN nhập).
CREATE TABLE IF NOT EXISTS reference_materials (
  id             SERIAL PRIMARY KEY,
  code           VARCHAR(60)  NOT NULL,
  name           VARCHAR(200) NOT NULL,
  kind           VARCHAR(20)  NOT NULL CHECK (kind IN ('crm', 'qc_lot', 'solution', 'other')),
  unit           VARCHAR(30),
  assigned_value NUMERIC,      -- giá trị ấn định (mẫu chuẩn / dung dịch chuẩn)
  uncertainty    NUMERIC,      -- U mở rộng của giá trị ấn định
  coverage_k     NUMERIC,
  qc_mean        NUMERIC,      -- đường trung bình lô QC
  qc_sd          NUMERIC,      -- s của lô QC
  qc_min         NUMERIC,      -- Lmin
  qc_max         NUMERIC,      -- Lmax
  lot_no         VARCHAR(80),
  certificate_no VARCHAR(120),
  expiry_date    DATE,
  active         BOOLEAN NOT NULL DEFAULT TRUE,
  notes          TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
DO $$
BEGIN
  CREATE UNIQUE INDEX IF NOT EXISTS idx_refmat_code_ci ON reference_materials (lower(code));
EXCEPTION WHEN unique_violation THEN
  RAISE NOTICE 'Có mã chất chuẩn trùng nhau – chưa tạo chỉ mục.';
END $$;

-- D4.1 / D6.2: cấu hình chỉ tiêu kiểm tra của từng thiết bị (mọi giá trị sửa được trên giao diện).
CREATE TABLE IF NOT EXISTS equipment_check_items (
  id                     SERIAL PRIMARY KEY,
  equipment_id           INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  seq                    INTEGER NOT NULL DEFAULT 0,
  group_code             VARCHAR(20),   -- số dòng trong D6.2 (1a, 1b, 2…)
  name                   VARCHAR(200) NOT NULL,
  category               VARCHAR(10)  NOT NULL DEFAULT 'periodic' CHECK (category IN ('periodic', 'routine')), -- giữa kỳ (QF 16-05) / hằng ngày
  frequency              VARCHAR(20)  NOT NULL CHECK (frequency IN ('each_use', 'daily', 'weekly', 'monthly', '3m', '6m', '12m', 'procedure')),
  form_code              VARCHAR(40),
  method                 VARCHAR(20)  NOT NULL CHECK (method IN ('indication', 'setpoint', 'monitor', 'en', 'control_limits')),
  decision_rule          VARCHAR(20)  NOT NULL CHECK (decision_rule IN ('simple', 'guarded', 'monitor', 'en', 'control_limits')),
  unit                   VARCHAR(30),
  nominal                NUMERIC,       -- giá trị danh định / điểm cài đặt
  nominal_text           VARCHAR(120),
  lower_limit            NUMERIC,       -- LL (tương đối với danh định khi limit_mode = 'relative')
  upper_limit            NUMERIC,       -- UL
  limit_mode             VARCHAR(10)  NOT NULL DEFAULT 'relative' CHECK (limit_mode IN ('relative', 'absolute')),
  limit_text             VARCHAR(200),
  reference_equipment_id INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  reference_material_id  INTEGER REFERENCES reference_materials(id) ON DELETE SET NULL,
  reference_mode         VARCHAR(12)  NOT NULL DEFAULT 'interpolate' CHECK (reference_mode IN ('interpolate', 'exact')),
  resolution             NUMERIC,       -- d_TB
  ref_resolution         NUMERIC,       -- d_chuẩn
  u_other                NUMERIC,       -- thành phần chuẩn khác
  u_lab                  NUMERIC,       -- U_PTN (En)
  plan_months            VARCHAR(40),   -- tháng thực hiện trên QF 16-05, VD "2,5,8,11"
  active                 BOOLEAN NOT NULL DEFAULT TRUE,
  source                 VARCHAR(40),   -- 'D6.2' khi nạp từ cấu hình khởi tạo
  notes                  TEXT,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_eq_check_items ON equipment_check_items (equipment_id, seq);

-- D4.4: kết quả 3 trạng thái + ảnh chụp tham số tại thời điểm kiểm tra (không tính lại khi chuẩn HC lại).
ALTER TABLE checks DROP CONSTRAINT IF EXISTS checks_result_check;
ALTER TABLE checks ADD CONSTRAINT checks_result_check CHECK (result IN ('pass', 'fail', 'inconclusive'));
ALTER TABLE checks ADD COLUMN IF NOT EXISTS low_tur_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS low_tur_approved_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS low_tur_reason VARCHAR(300);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS followup VARCHAR(20) CHECK (followup IN ('repeat', 'better_ref', 'manager_decision'));
ALTER TABLE checks ADD COLUMN IF NOT EXISTS followup_note VARCHAR(500);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS decision VARCHAR(20) CHECK (decision IN ('allow', 'recheck', 'stop'));
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS check_item_id INTEGER REFERENCES equipment_check_items(id) ON DELETE SET NULL;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS ref_reading NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS x_ref NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS error_value NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS u_c NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS expanded_u NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS tur NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS guard_w NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS accept_low NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS accept_high NUMERIC;
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS decision_rule VARCHAR(20);
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS verdict VARCHAR(14) CHECK (verdict IN ('pass', 'fail', 'inconclusive'));
ALTER TABLE check_values ADD COLUMN IF NOT EXISTS params JSONB;

-- ===== Đợt 2c (22/12/2026) – phiếu kiểm tra theo chỉ tiêu =====
-- Nới cột kết quả để chứa 'inconclusive' (12 ký tự). Chỉ nới rộng kiểu VARCHAR – không ghi lại bảng, không đổi dữ liệu.
ALTER TABLE checks ALTER COLUMN result TYPE VARCHAR(14);

-- ===== Đợt 2d (22/12/2026) – B2: phân loại tài liệu và đường link =====
-- Thêm cột, không đổi dữ liệu cũ. Đường link: store = 'link', data = NULL, size = 0, url = địa chỉ.
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS doc_type VARCHAR(30);
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS url TEXT;

-- ===== Đợt 4a (25/12/2026) – D7.1, D7.2, D7.8: X-chart mẫu QC, En, chấp nhận theo giá trị đọc =====
-- Chỉ THÊM bảng / cột và NỚI ràng buộc. Hướng rollback: db/rollback/2026-12-25-dot-4a.sql.
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS prepared_date DATE;           -- ngày chuẩn bị lô QC
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS prepared_by VARCHAR(120);
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS source_material VARCHAR(200);  -- nguồn CV60…
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS quantity_text VARCHAR(80);
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS start_date DATE;               -- ngày bắt đầu dùng
ALTER TABLE reference_materials ADD COLUMN IF NOT EXISTS test_condition VARCHAR(200);

ALTER TABLE equipment_check_items DROP CONSTRAINT IF EXISTS equipment_check_items_method_check;
ALTER TABLE equipment_check_items ADD CONSTRAINT equipment_check_items_method_check CHECK (method IN ('indication', 'setpoint', 'monitor', 'en', 'control_limits', 'xchart', 'torque', 'torque_sw', 'speed', 'plate_temp', 'p0_periodic')); -- nới thêm ở Đợt 4c, Đợt 5
ALTER TABLE equipment_check_items DROP CONSTRAINT IF EXISTS equipment_check_items_decision_rule_check;
ALTER TABLE equipment_check_items ADD CONSTRAINT equipment_check_items_decision_rule_check CHECK (decision_rule IN ('simple', 'guarded', 'monitor', 'en', 'control_limits', 'xchart', 'reading_simple'));
ALTER TABLE equipment_check_items ADD COLUMN IF NOT EXISTS n_readings INTEGER;           -- số lần đo bắt buộc mỗi lần kiểm tra
ALTER TABLE equipment_check_items ADD COLUMN IF NOT EXISTS sec83_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL; -- HD 16-02 mục 8.3
ALTER TABLE equipment_check_items ADD COLUMN IF NOT EXISTS sec83_approved_at TIMESTAMPTZ;
ALTER TABLE equipment_check_items ADD COLUMN IF NOT EXISTS sec83_note VARCHAR(300);

-- Giới hạn X-chart theo lô × máy × chỉ tiêu. Mỗi lần lập / tính lại là 1 dòng mới; dòng đã duyệt không bị sửa.
CREATE TABLE IF NOT EXISTS qc_limits (
  id             SERIAL PRIMARY KEY,
  lot_id         INTEGER NOT NULL REFERENCES reference_materials(id),
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  check_item_id  INTEGER NOT NULL REFERENCES equipment_check_items(id) ON DELETE CASCADE,
  state          VARCHAR(10) NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'proposed', 'approved', 'rejected')),
  status         VARCHAR(12) NOT NULL DEFAULT 'tam' CHECK (status IN ('tam', 'chinh_thuc')),
  cl             NUMERIC,
  sigma          NUMERIC,
  sigma_source   VARCHAR(10) CHECK (sigma_source IN ('tam_10', 'mr_20')),
  n              INTEGER,       -- số kết quả dùng để tính σ
  mr_bar         NUMERIC,
  initial        JSONB NOT NULL DEFAULT '[]', -- 10 kết quả ban đầu của lô
  initial_sd     NUMERIC,       -- độ lệch chuẩn 10 kết quả (giữ để tham khảo khi σ lấy theo máy)
  rules          JSONB,         -- ảnh chụp quy tắc lúc duyệt
  reason         VARCHAR(500),
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  approved_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_qc_limits ON qc_limits (check_item_id, lot_id, approved_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_qc_limits_open ON qc_limits (check_item_id, lot_id) WHERE state IN ('draft', 'proposed');

-- Kết quả QC hằng ngày dùng chung bảng checks / check_values; giá trị đo không sửa, không xoá – chỉ huỷ có lý do.
ALTER TABLE checks ADD COLUMN IF NOT EXISTS qc_session VARCHAR(5) CHECK (qc_session IN ('sang', 'chieu'));
ALTER TABLE checks ADD COLUMN IF NOT EXISTS qc_grade VARCHAR(1) CHECK (qc_grade IN ('D', 'C', 'K'));
ALTER TABLE checks ADD COLUMN IF NOT EXISTS qc_lot_id INTEGER REFERENCES reference_materials(id);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS qc_limit_id INTEGER REFERENCES qc_limits(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS qc_extra JSONB;                 -- { values, at, by } – đo thêm khi C
ALTER TABLE checks ADD COLUMN IF NOT EXISTS handling TEXT;                  -- hướng xử lý
ALTER TABLE checks ADD COLUMN IF NOT EXISTS handled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS handled_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS impact_note TEXT;               -- đánh giá ảnh hưởng từ lần QC đạt gần nhất
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_ref VARCHAR(80);             -- số phiếu hành động khắc phục
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_submitted_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_return_note VARCHAR(500);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_approved_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS ca_note VARCHAR(500);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS cancelled_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE checks ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR(500);
ALTER TABLE checks ADD COLUMN IF NOT EXISTS en_action VARCHAR(12) CHECK (en_action IN ('remeasure', 'torque_cal', 'stop')); -- En > 1

-- Tệp gắn với chất chuẩn (GCN mẫu chuẩn) hoặc với 1 lần kiểm tra (phiếu hành động khắc phục).
ALTER TABLE attachments ALTER COLUMN equipment_id DROP NOT NULL;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS reference_material_id INTEGER REFERENCES reference_materials(id) ON DELETE CASCADE;
ALTER TABLE attachments ADD COLUMN IF NOT EXISTS check_id INTEGER REFERENCES checks(id) ON DELETE CASCADE;

-- ===== Đợt 4b (26/12/2026) – D7.3, D7.4: việc bảo trì theo thiết bị, yêu cầu hiệu chuẩn mômen, xem xét tháng =====
-- Chỉ THÊM bảng. Hướng rollback: db/rollback/2026-12-26-dot-4b.sql.
CREATE TABLE IF NOT EXISTS maintenance_tasks (
  id               SERIAL PRIMARY KEY,
  equipment_id     INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  name             VARCHAR(160) NOT NULL,
  frequency        VARCHAR(10) NOT NULL CHECK (frequency IN ('ngay', 'tuan', '6_thang', 'nam', 'su_kien')),
  input_kind       VARCHAR(5) NOT NULL DEFAULT 'tick' CHECK (input_kind IN ('tick', 'so')),
  unit             VARCHAR(20),
  seq              INTEGER NOT NULL DEFAULT 1,
  needs_torque_cal BOOLEAN NOT NULL DEFAULT FALSE,  -- làm xong phải hiệu chuẩn mômen lại (QF 16-22)
  start_date       DATE NOT NULL,                   -- bắt đầu theo dõi, trước ngày này không báo thiếu
  last_done_date   DATE,                            -- lần làm gần nhất trước khi dùng phần mềm (6 tháng / năm)
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_maint_tasks ON maintenance_tasks (equipment_id, seq);

-- Nhật ký làm việc: không sửa, không xoá – ghi nhầm thì huỷ có lý do. Tên / tần suất chụp lại lúc ghi.
CREATE TABLE IF NOT EXISTS maintenance_task_logs (
  id            SERIAL PRIMARY KEY,
  task_id       INTEGER NOT NULL REFERENCES maintenance_tasks(id) ON DELETE CASCADE,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  log_date      DATE NOT NULL,
  value         NUMERIC,
  status        VARCHAR(10) NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'abnormal')),
  note          VARCHAR(500),
  task_name     VARCHAR(160) NOT NULL,
  frequency     VARCHAR(10) NOT NULL,
  unit          VARCHAR(20),
  user_id       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at  TIMESTAMPTZ,
  cancel_reason VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_maint_task_logs ON maintenance_task_logs (equipment_id, log_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_maint_task_logs_day ON maintenance_task_logs (task_id, log_date) WHERE cancelled_at IS NULL;

CREATE TABLE IF NOT EXISTS equipment_idle_days (
  id            SERIAL PRIMARY KEY,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  idle_date     DATE NOT NULL,
  reason        VARCHAR(200),
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (equipment_id, idle_date)
);

-- "Hạn QF 16-22 = ngay": sau tháo khuôn / thay bi, En > 1, mẫu QC = K, đóng phiếu sửa chữa.
CREATE TABLE IF NOT EXISTS torque_requests (
  id            SERIAL PRIMARY KEY,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  source        VARCHAR(10) NOT NULL CHECK (source IN ('task', 'en', 'qc', 'repair')),
  source_id     INTEGER NOT NULL,
  event_date    DATE NOT NULL,
  due_date      DATE NOT NULL,
  reason        VARCHAR(300) NOT NULL,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  cal_date      DATE,
  close_ref     VARCHAR(80),
  close_note    VARCHAR(500),
  withdrawn     BOOLEAN NOT NULL DEFAULT FALSE,  -- sự kiện gốc bị huỷ
  closed_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  closed_at     TIMESTAMPTZ,
  UNIQUE (source, source_id)
);
CREATE INDEX IF NOT EXISTS idx_torque_open ON torque_requests (equipment_id) WHERE closed_at IS NULL;

-- PT.TB xem xét QF 16-10 hằng tháng; xem xét lại = dòng mới, giữ lịch sử.
CREATE TABLE IF NOT EXISTS monthly_reviews (
  id             SERIAL PRIMARY KEY,
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  check_item_id  INTEGER NOT NULL REFERENCES equipment_check_items(id) ON DELETE CASCADE,
  month          VARCHAR(7) NOT NULL,
  comment        VARCHAR(2000) NOT NULL,
  reviewed_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_monthly_reviews ON monthly_reviews (check_item_id, month, reviewed_at DESC);

-- ===== Đợt 4c (26/12/2026) – D7.5, D7.6: hiệu chuẩn mômen, tốc độ rôto (QF 16-22), nhiệt độ mâm (QF 16-23) =====
-- Chỉ THÊM bảng, thêm cột, nới ràng buộc cách tính. Hướng rollback: db/rollback/2026-12-26-dot-4c.sql.
ALTER TABLE equipment_check_items DROP CONSTRAINT IF EXISTS equipment_check_items_method_check;
ALTER TABLE equipment_check_items ADD CONSTRAINT equipment_check_items_method_check CHECK (method IN ('indication', 'setpoint', 'monitor', 'en', 'control_limits', 'xchart', 'torque', 'torque_sw', 'speed', 'plate_temp', 'p0_periodic'));

-- Bộ gá hiệu chuẩn mômen: 2 quả cân lấy khối lượng từ GCN của thiết bị quả cân (đúng dòng PC-1, PC-2) + tang.
CREATE TABLE IF NOT EXISTS mooney_kits (
  id                    SERIAL PRIMARY KEY,
  name                  VARCHAR(160) NOT NULL,
  weights_equipment_id  INTEGER REFERENCES equipment(id) ON DELETE SET NULL,
  m1_name               VARCHAR(80) NOT NULL,   -- tên in trên biên bản, VD 46/TB-6
  m1_match              VARCHAR(80) NOT NULL,   -- chữ nhận ra dòng của quả cân trong GCN, VD PC-1
  m2_name               VARCHAR(80) NOT NULL,
  m2_match              VARCHAR(80) NOT NULL,
  friction              NUMERIC NOT NULL DEFAULT 0.1, -- ma sát puly, căn chỉnh dây: ± % (HD 16-08 Phụ lục 1)
  active                BOOLEAN NOT NULL DEFAULT TRUE,
  notes                 TEXT,
  created_by            INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Bán kính hiệu dụng r của tang: mỗi lần đo là 1 dòng mới, không sửa, giữ lịch sử.
CREATE TABLE IF NOT EXISTS mooney_kit_radii (
  id             SERIAL PRIMARY KEY,
  kit_id         INTEGER NOT NULL REFERENCES mooney_kits(id) ON DELETE CASCADE,
  r_mm           NUMERIC NOT NULL CHECK (r_mm > 0),
  u_mm           NUMERIC NOT NULL CHECK (u_mm >= 0),  -- U (k = 2)
  measured       BOOLEAN NOT NULL,                    -- FALSE = r tạm theo thiết kế, chưa đo
  measured_date  DATE,
  doc_ref        VARCHAR(160),
  note           VARCHAR(500),
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (NOT measured OR measured_date IS NOT NULL)
);
-- Biên bản QF 16-22 / QF 16-23. Kết quả chung nằm ở checks / check_values; ở đây là số đọc, chuẩn đã dùng và phê duyệt.
-- Không sửa, không xoá: nhập nhầm thì Trưởng phòng huỷ có lý do.
CREATE TABLE IF NOT EXISTS mooney_records (
  check_id      INTEGER PRIMARY KEY REFERENCES checks(id) ON DELETE CASCADE,
  form          VARCHAR(8) NOT NULL CHECK (form IN ('QF 16-22', 'QF 16-23')),
  data          JSONB NOT NULL,
  en            JSONB,                        -- ảnh chụp xác nhận mẫu chuẩn lúc duyệt
  approved_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at   TIMESTAMPTZ,
  approve_note  VARCHAR(500)
);
ALTER TABLE torque_requests ADD COLUMN IF NOT EXISTS close_check_id INTEGER REFERENCES checks(id) ON DELETE SET NULL;

-- ===== Phân quyền Kiểm nghiệm viên theo chỉ tiêu thử nghiệm (28/12/2026) =====
-- Chỉ THÊM bảng. Hướng rollback: db/rollback/2026-12-28-chi-tieu.sql.
CREATE TABLE IF NOT EXISTS test_params (
  id          SERIAL PRIMARY KEY,
  name        VARCHAR(120) NOT NULL,
  group_name  VARCHAR(80),
  shared      BOOLEAN NOT NULL DEFAULT FALSE,  -- thiết bị dùng chung: mọi KNV được thao tác
  active      BOOLEAN NOT NULL DEFAULT TRUE,
  notes       VARCHAR(500),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_test_params_name ON test_params (lower(name));
CREATE TABLE IF NOT EXISTS test_param_equipment (
  param_id      INTEGER NOT NULL REFERENCES test_params(id) ON DELETE CASCADE,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  PRIMARY KEY (param_id, equipment_id)
);
CREATE INDEX IF NOT EXISTS idx_test_param_eq ON test_param_equipment (equipment_id);
CREATE TABLE IF NOT EXISTS user_test_params (
  user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  param_id  INTEGER NOT NULL REFERENCES test_params(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, param_id)
);

-- ===== Áp suất khí đóng khuôn máy Mooney Wallace (Đợt 4b bổ sung, 29/12/2026) =====
-- Chỉ THÊM bảng. Hướng rollback: db/rollback/2026-12-29-ap-suat.sql.
-- Giới hạn: đổi = thêm dòng mới có ngày bắt đầu, không sửa dòng cũ.
CREATE TABLE IF NOT EXISTS pressure_limits (
  id            SERIAL PRIMARY KEY,
  equipment_id  INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  position      VARCHAR(5) NOT NULL CHECK (position IN ('lower', 'upper')),
  unit          VARCHAR(5) NOT NULL CHECK (unit IN ('bar', 'psi')),
  nominal       NUMERIC NOT NULL,
  lower_limit   NUMERIC NOT NULL,
  upper_limit   NUMERIC NOT NULL,
  active_from   DATE NOT NULL,
  created_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (lower_limit < upper_limit AND nominal BETWEEN lower_limit AND upper_limit)
);
CREATE INDEX IF NOT EXISTS idx_pressure_limits ON pressure_limits (equipment_id, position, active_from);

-- Kết quả: không sửa, không xoá – ghi nhầm thì huỷ có lý do. Giới hạn chụp lại lúc ghi.
CREATE TABLE IF NOT EXISTS pressure_checks (
  id               SERIAL PRIMARY KEY,
  equipment_id     INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  check_date       DATE NOT NULL,
  position         VARCHAR(5) NOT NULL CHECK (position IN ('lower', 'upper')),
  value            NUMERIC NOT NULL CHECK (value > 0),
  unit             VARCHAR(5) NOT NULL CHECK (unit IN ('bar', 'psi')),
  result           VARCHAR(5) NOT NULL CHECK (result IN ('pass', 'warn')),
  is_after_adjust  BOOLEAN NOT NULL DEFAULT FALSE,
  nominal          NUMERIC NOT NULL,
  lower_limit      NUMERIC NOT NULL,
  upper_limit      NUMERIC NOT NULL,
  note             VARCHAR(500),
  user_id          INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at     TIMESTAMPTZ,
  cancel_reason    VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_pressure_checks ON pressure_checks (equipment_id, check_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pressure_checks_day ON pressure_checks (equipment_id, check_date, position, is_after_adjust) WHERE cancelled_at IS NULL;

-- ===== Đợt 5 – Máy đo độ dẻo nhanh P0/PRI (HD 16-12, QF 16-24, QF 16-25; 29/12/2026) =====
-- Chỉ THÊM bảng, thêm cột, nới ràng buộc cách tính. Hướng rollback: db/rollback/2026-12-29-dot-5.sql.
ALTER TABLE equipment_check_items DROP CONSTRAINT IF EXISTS equipment_check_items_method_check;
ALTER TABLE equipment_check_items ADD CONSTRAINT equipment_check_items_method_check CHECK (method IN ('indication', 'setpoint', 'monitor', 'en', 'control_limits', 'xchart', 'torque', 'torque_sw', 'speed', 'plate_temp', 'p0_periodic'));
ALTER TABLE maintenance_tasks ADD COLUMN IF NOT EXISTS special VARCHAR(10) CHECK (special IN ('p0_zero', 'p0_gap')); -- nhập ở khối riêng: điểm 0, hiệu chuẩn khe hở

-- Căn chuẩn độ dày, dùng chung cho mọi máy P0. Chưa có giấy chứng nhận: is_provisional, dùng giá trị danh định.
CREATE TABLE IF NOT EXISTS thickness_gauges (
  id              SERIAL PRIMARY KEY,
  code            VARCHAR(60) NOT NULL,
  nominal_mm      NUMERIC NOT NULL CHECK (nominal_mm > 0),
  actual_mm       NUMERIC NOT NULL CHECK (actual_mm > 0),
  u_mm            NUMERIC CHECK (u_mm > 0),          -- U (k = 2)
  cert_no         VARCHAR(120),
  cert_date       DATE,
  cert_expiry     DATE,
  is_provisional  BOOLEAN NOT NULL DEFAULT TRUE,
  purpose         VARCHAR(12) NOT NULL CHECK (purpose IN ('gap_cal', 'range_check')),
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  notes           VARCHAR(500),
  created_by      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (is_provisional OR (u_mm IS NOT NULL AND cert_no IS NOT NULL AND cert_date IS NOT NULL AND cert_expiry IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_thickness_gauges_code ON thickness_gauges (lower(code));

-- Điểm 0 và hiệu chuẩn khe hở hằng ngày: nhiều lần mỗi ngày. Không sửa, không xoá – ghi nhầm thì huỷ có lý do.
CREATE TABLE IF NOT EXISTS p0_daily_checks (
  id             SERIAL PRIMARY KEY,
  equipment_id   INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  check_date     DATE NOT NULL,
  kind           VARCHAR(4) NOT NULL CHECK (kind IN ('zero', 'gap')),
  value          NUMERIC,
  result         VARCHAR(5) CHECK (result IN ('done', 'H:P1', 'H:P2', 'H:P3')),
  note           VARCHAR(500),
  user_id        INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at   TIMESTAMPTZ,
  cancel_reason  VARCHAR(500),
  CHECK ((kind = 'zero' AND value IS NOT NULL AND result IS NULL) OR (kind = 'gap' AND value IS NULL AND result IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_p0_daily ON p0_daily_checks (equipment_id, check_date);

-- Kiểm tra độ dày bằng căn hằng tuần (QF 16-24 mục 4). gauge, before, after: ảnh chụp căn, số đọc và kết quả lúc ghi.
CREATE TABLE IF NOT EXISTS p0_gauge_checks (
  id              SERIAL PRIMARY KEY,
  equipment_id    INTEGER NOT NULL REFERENCES equipment(id) ON DELETE CASCADE,
  check_date      DATE NOT NULL,
  gauge_id        INTEGER NOT NULL REFERENCES thickness_gauges(id),
  gauge           JSONB NOT NULL,
  before          JSONB NOT NULL,
  after           JSONB,
  result          VARCHAR(4) NOT NULL CHECK (result IN ('pass', 'fail')),
  order_reason    VARCHAR(500),      -- đo sau khi đã hiệu chuẩn khe hở trong ngày
  notes           VARCHAR(500),
  impact_comment  VARCHAR(2000),     -- PT.TB đánh giá ảnh hưởng khi phần "Trước" Không đạt
  impact_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  impact_at       TIMESTAMPTZ,
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  cancelled_at    TIMESTAMPTZ,
  cancel_reason   VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS idx_p0_gauge_checks ON p0_gauge_checks (equipment_id, check_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_p0_gauge_checks_day ON p0_gauge_checks (equipment_id, check_date, gauge_id) WHERE cancelled_at IS NULL;

-- Biên bản QF 16-25. Kết quả chung nằm ở checks / check_values. Không sửa, không xoá: nhập nhầm thì Trưởng phòng huỷ có lý do.
CREATE TABLE IF NOT EXISTS p0_records (
  check_id      INTEGER PRIMARY KEY REFERENCES checks(id) ON DELETE CASCADE,
  kind          VARCHAR(10) NOT NULL CHECK (kind IN ('periodic', 'initial', 'repair', 'adhoc')),
  data          JSONB NOT NULL,
  approved_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  approved_at   TIMESTAMPTZ,
  approve_note  VARCHAR(500)
);

-- Nhật ký sử dụng: người bấm Kết thúc (có thể khác người bắt đầu).
ALTER TABLE usage_logs ADD COLUMN IF NOT EXISTS ended_by INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- ===== Đợt 7 (31/12/2026) – Theo dõi điều kiện môi trường (TT 14, QF 14-01) =====
-- Chỉ THÊM bảng, thêm cột. Hướng rollback: db/rollback/2026-12-31-moi-truong.sql.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_tech_lead BOOLEAN NOT NULL DEFAULT FALSE;    -- Phụ trách Kỹ thuật (PT.KT)
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_quality_lead BOOLEAN NOT NULL DEFAULT FALSE; -- Phụ trách Chất lượng (PT.CL)

CREATE TABLE IF NOT EXISTS env_areas (
  id                    SERIAL PRIMARY KEY,
  name                  VARCHAR(120) NOT NULL,
  code                  VARCHAR(30) NOT NULL,
  temp_min              NUMERIC NOT NULL,
  temp_max              NUMERIC NOT NULL,
  rh_controlled         BOOLEAN NOT NULL DEFAULT TRUE,
  rh_min                NUMERIC,
  rh_max                NUMERIC,
  min_readings_per_day  INTEGER NOT NULL DEFAULT 2 CHECK (min_readings_per_day BETWEEN 1 AND 12),
  reading_times         VARCHAR(120),
  active                BOOLEAN NOT NULL DEFAULT TRUE,
  notes                 VARCHAR(500),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (temp_min < temp_max),
  CHECK (NOT rh_controlled OR (rh_min IS NOT NULL AND rh_max IS NOT NULL AND rh_min < rh_max))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_env_areas_code ON env_areas (upper(code));

-- KNV được nhập khu vực. Không có dòng nào = mọi KNV.
CREATE TABLE IF NOT EXISTS env_area_users (
  area_id  INTEGER NOT NULL REFERENCES env_areas(id) ON DELETE CASCADE,
  user_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (area_id, user_id)
);

-- Lịch sử thiết bị và hệ số theo khu vực. to_date rỗng = đang dùng. Đổi thiết bị hoặc cập nhật hệ số = dòng mới.
CREATE TABLE IF NOT EXISTS env_area_devices (
  id               SERIAL PRIMARY KEY,
  area_id          INTEGER NOT NULL REFERENCES env_areas(id) ON DELETE CASCADE,
  equipment_id     INTEGER NOT NULL REFERENCES equipment(id) ON DELETE RESTRICT,
  from_date        DATE NOT NULL,
  to_date          DATE,
  temp_correction  NUMERIC NOT NULL DEFAULT 0,
  temp_u           NUMERIC NOT NULL CHECK (temp_u >= 0),
  temp_resolution  NUMERIC,
  rh_correction    NUMERIC,
  rh_u             NUMERIC CHECK (rh_u >= 0),
  rh_resolution    NUMERIC,
  cert_no          VARCHAR(120),
  cert_date        DATE,
  created_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_env_area_devices_current ON env_area_devices (area_id) WHERE to_date IS NULL;
CREATE INDEX IF NOT EXISTS idx_env_area_devices ON env_area_devices (area_id, from_date);

CREATE TABLE IF NOT EXISTS env_readings (
  id              SERIAL PRIMARY KEY,
  area_id         INTEGER NOT NULL REFERENCES env_areas(id) ON DELETE RESTRICT,
  area_device_id  INTEGER NOT NULL REFERENCES env_area_devices(id) ON DELETE RESTRICT,
  measured_at     TIMESTAMPTZ NOT NULL,
  temp_read       NUMERIC NOT NULL,
  rh_read         NUMERIC,
  temp_true       NUMERIC NOT NULL,
  rh_true         NUMERIC,
  temp_grade      VARCHAR(4) NOT NULL CHECK (temp_grade IN ('pass', 'warn', 'fail')),
  rh_grade        VARCHAR(4) CHECK (rh_grade IN ('pass', 'warn', 'fail')),
  grade           VARCHAR(4) NOT NULL CHECK (grade IN ('pass', 'warn', 'fail')),
  limits          JSONB NOT NULL,        -- giới hạn kiểm soát của khu vực lúc đo
  device_flag     VARCHAR(10) CHECK (device_flag IN ('overdue', 'broken')),
  flag_reason     VARCHAR(500),
  note            VARCHAR(500),
  action_taken    VARCHAR(1000),
  user_id         INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  edited_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
  edited_at       TIMESTAMPTZ,
  edit_reason     VARCHAR(500)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_env_readings_at ON env_readings (area_id, measured_at);

-- Mỗi lần sửa giữ nguyên bản trước và sau.
CREATE TABLE IF NOT EXISTS env_reading_edits (
  id          SERIAL PRIMARY KEY,
  reading_id  INTEGER NOT NULL REFERENCES env_readings(id) ON DELETE CASCADE,
  before      JSONB NOT NULL,
  after       JSONB NOT NULL,
  reason      VARCHAR(500) NOT NULL,
  edited_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  edited_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Thông báo trong phần mềm: 'kt' = PT.KT, 'cl' = PT.CL.
CREATE TABLE IF NOT EXISTS env_notices (
  id          SERIAL PRIMARY KEY,
  reading_id  INTEGER NOT NULL REFERENCES env_readings(id) ON DELETE CASCADE,
  target      VARCHAR(2) NOT NULL CHECK (target IN ('kt', 'cl')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  seen_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  seen_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_env_notices_open ON env_notices (target) WHERE seen_at IS NULL;

CREATE TABLE IF NOT EXISTS env_off_days (
  off_date    DATE PRIMARY KEY,
  reason      VARCHAR(200),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS env_month_reviews (
  id           SERIAL PRIMARY KEY,
  area_id      INTEGER NOT NULL REFERENCES env_areas(id) ON DELETE CASCADE,
  month        VARCHAR(7) NOT NULL,
  comment      VARCHAR(2000),
  reviewed_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_env_month_reviews ON env_month_reviews (area_id, month, reviewed_at DESC);
