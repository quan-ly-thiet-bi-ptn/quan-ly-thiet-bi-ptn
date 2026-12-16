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
