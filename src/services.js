// Nghiệp vụ dùng chung: tính lại ngày đến hạn, tải tệp lên.
const multer = require('multer');
const db = require('./db');

// Ngày hiệu chuẩn kế tiếp = due_date của bản ghi hiệu chuẩn/kiểm định mới nhất (bỏ qua kiểm tra giữa kỳ).
async function recomputeNextCalibration(equipmentId) {
  await db.query(
    `UPDATE equipment SET next_calibration_date = COALESCE((
        SELECT due_date FROM calibrations
        WHERE equipment_id = $1 AND due_date IS NOT NULL AND type <> 'intermediate_check'
        ORDER BY performed_date DESC, id DESC LIMIT 1), next_calibration_date),
      updated_at = now()
     WHERE id = $1`,
    [equipmentId],
  );
}

// Ngày bảo trì kế tiếp = next_due_date của lần bảo trì định kỳ hoàn thành gần nhất.
async function recomputeNextMaintenance(equipmentId) {
  await db.query(
    `UPDATE equipment SET next_maintenance_date = COALESCE((
        SELECT next_due_date FROM maintenance
        WHERE equipment_id = $1 AND kind = 'preventive' AND status = 'done' AND next_due_date IS NOT NULL
        ORDER BY performed_date DESC NULLS LAST, id DESC LIMIT 1), next_maintenance_date),
      updated_at = now()
     WHERE id = $1`,
    [equipmentId],
  );
}

const ALLOWED_MIME = new Set([
  'application/pdf', 'image/png', 'image/jpeg', 'image/webp',
  'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_MIME.has(file.mimetype)) return cb(null, true);
    const err = new Error('Chỉ chấp nhận tệp PDF, ảnh (PNG/JPG/WebP), Word hoặc Excel.');
    err.code = 'BAD_FILE_TYPE';
    err.status = 400;
    cb(err);
  },
});

function fixName(name) {
  // multer giải mã tên tệp theo latin1 → chuyển lại UTF-8 cho tên tiếng Việt.
  try {
    const fixed = Buffer.from(name, 'latin1').toString('utf8');
    return fixed.includes('�') ? name : fixed;
  } catch {
    return name;
  }
}

async function saveFiles(files, { equipmentId, calibrationId = null, maintenanceId = null, userId }) {
  for (const f of files || []) {
    if (!f || !f.size) continue;
    await db.query(
      `INSERT INTO attachments (equipment_id, calibration_id, maintenance_id, filename, mime, size, data, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [equipmentId, calibrationId, maintenanceId, fixName(f.originalname).slice(0, 255), f.mimetype, f.size, f.buffer, userId],
    );
  }
}

// Gắn các giá trị đo (check_values) vào danh sách kết quả kiểm tra.
async function attachCheckValues(checks) {
  if (!checks.length) return checks;
  const rows = await db.many('SELECT * FROM check_values WHERE check_id = ANY($1::int[]) ORDER BY check_id, seq, id', [checks.map((k) => k.id)]);
  const by = new Map();
  rows.forEach((r) => { if (!by.has(r.check_id)) by.set(r.check_id, []); by.get(r.check_id).push(r); });
  checks.forEach((k) => { k.values = by.get(k.id) || []; });
  return checks;
}

module.exports = { recomputeNextCalibration, recomputeNextMaintenance, upload, saveFiles, attachCheckValues };
