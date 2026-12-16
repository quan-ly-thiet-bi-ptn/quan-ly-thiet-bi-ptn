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
