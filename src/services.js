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

async function saveFiles(files, { equipmentId, calibrationId = null, maintenanceId = null, materialId = null, checkId = null, userId, docType = null }) {
  for (const f of files || []) {
    if (!f || !f.size) continue;
    const name = fixName(f.originalname).slice(0, 255);
    const st = await require('./filestore').put({ name, mime: f.mimetype, buffer: f.buffer });
    await db.query(
      `INSERT INTO attachments (equipment_id, calibration_id, maintenance_id, filename, mime, size, data, uploaded_by, store, ext_id, doc_type, reference_material_id, check_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
      [equipmentId || null, calibrationId, maintenanceId, name, f.mimetype, f.size, st.data, userId, st.store, st.ext_id, docType, materialId, checkId],
    );
  }
}

// Xoá các tệp đã đánh dấu (ô "Xoá") trong form sửa bản ghi hiệu chuẩn / bảo trì; chỉ xoá tệp thuộc đúng bản ghi đó.
async function removeFiles(raw, col, recordId) {
  const ids = [].concat(raw || []).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return [];
  const rows = await db.many(`SELECT id, filename, store, ext_id FROM attachments WHERE ${col} = $1 AND id = ANY($2::int[])`, [recordId, ids]);
  const filestore = require('./filestore');
  for (const a of rows) {
    await db.query('DELETE FROM attachments WHERE id = $1', [a.id]);
    await filestore.remove(a);
  }
  return rows.map((a) => a.filename);
}

// Tải hồ sơ đính kèm của 1 bản ghi hiệu chuẩn / bảo trì: 1 tệp thì tải thẳng, nhiều tệp thì gộp .zip.
async function sendRecordFiles(res, where, id, zipBase) {
  const rows = await db.many(`SELECT id, filename, mime, data, store, ext_id FROM attachments WHERE ${where} = $1 ORDER BY id`, [id]);
  if (!rows.length) return false;
  if (rows.length === 1) { res.redirect(`/attachments/${rows[0].id}`); return true; }
  const filestore = require('./filestore');
  const files = {};
  for (const r of rows) {
    const buf = await filestore.read(r);
    const clean = r.filename.replace(/[\\/:*?"<>|]/g, '_');
    let name = clean;
    for (let i = 2; files[name]; i++) name = clean.replace(/(\.[^.]*)?$/, (ext) => ` (${i})${ext}`);
    files[name] = new Uint8Array(buf);
  }
  const { zipSync } = require('fflate');
  const zip = Buffer.from(zipSync(files, { level: 0 }));
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(zipBase.replace(/[\\/:*?"<>|]/g, '_') + '.zip')}`);
  res.send(zip);
  return true;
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


// QF 16-03 – Sổ theo dõi thiết bị: gom hiệu chuẩn/kiểm định (HC/KĐ), kiểm tra (KT), bảo trì (BT), sửa chữa (SC)
// thành các dòng theo thứ tự ngày. Kiểm tra hằng ngày/tuần Đạt được gộp thành 1 dòng mỗi tháng (chi tiết trên phiếu QF 16-09…).
const ROUTINE = ['daily', 'weekly', '2w'];
async function logbookEntries(eq, { year = null, routine = false } = {}) {
  const h = require('./helpers');
  const L = h.labels;
  const yf = (col) => (year ? ` AND EXTRACT(YEAR FROM ${col}) = ${Number(year)}` : '');
  const num = (v) => (v === null || v === undefined || v === '' ? '' : String(h.fmtNum(v)).replace('.', ','));
  const [cals, checks, maints] = await Promise.all([
    db.many(`SELECT * FROM calibrations WHERE equipment_id = $1${yf('performed_date')} ORDER BY performed_date, id`, [eq.id]),
    db.many(`SELECT k.*, (k.performed_at AT TIME ZONE '${h.TZ}')::date AS d, u.full_name AS by_name, t.form_code AS tpl_code
      FROM checks k LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN check_templates t ON t.id = k.template_id
      WHERE k.equipment_id = $1 AND k.cancelled_at IS NULL${yf(`(k.performed_at AT TIME ZONE '${h.TZ}')`)} ORDER BY k.performed_at, k.id`, [eq.id]),
    db.many(`SELECT m.*, r.full_name AS reporter, a.full_name AS releaser FROM maintenance m
      LEFT JOIN users r ON r.id = m.reported_by LEFT JOIN users a ON a.id = m.released_by
      WHERE m.equipment_id = $1${yf('COALESCE(m.performed_date, m.reported_date)')} ORDER BY COALESCE(m.performed_date, m.reported_date), m.id`, [eq.id]),
  ]);
  await attachCheckValues(checks);
  const out = [];
  const push = (e) => out.push({ user: '', notes: '', ...e });

  cals.forEach((c) => {
    const code = c.type === 'verification' ? 'KĐ' : c.type === 'intermediate_check' ? 'KT' : 'HC';
    const parts = [`${code}: ${L.calType[c.type] || 'Hiệu chuẩn'}`];
    if (c.certificate_no) parts.push(`GCN số ${c.certificate_no}`);
    if (c.label_no) parts.push(`tem ${c.label_no}`);
    if (c.due_date) parts.push(`hạn kế tiếp ${h.fmtDate(c.due_date)}`);
    push({ ts: c.created_at, date: c.performed_date, kind: code, status: L.calResult[c.result] || '', content: parts.join(', '), by: c.provider || '', notes: c.notes || '', tone: c.result === 'fail' ? 'fail' : '' });
  });

  const monthly = new Map();
  checks.forEach((k) => {
    const d = typeof k.d === 'string' ? k.d.slice(0, 10) : h.tsToLocalInput(k.performed_at).slice(0, 10);
    if (!routine && (ROUTINE.includes(eq.intermediate_check_interval) || k.qc_grade) && k.result === 'pass') {
      const key = d.slice(0, 7);
      const g = monthly.get(key) || { n: 0, last: d, by: new Set(), form: k.form_code || k.tpl_code || eq.intermediate_check_form || '' };
      g.n += 1; g.last = d; g.ts = k.performed_at; if (k.by_name) g.by.add(k.by_name);
      monthly.set(key, g);
      return;
    }
    const vals = (k.values || []).map((v) => `${v.name}${v.target !== null && v.target !== undefined ? ' ' + num(v.target) : ''}: ${num(v.measured)}${v.unit ? ' ' + v.unit : ''}`).join('; ');
    push({ ts: k.performed_at, date: d, kind: 'KT', status: L.checkResult[k.result] || '', content: `KT: Kiểm tra${k.form_code || k.tpl_code ? ' theo ' + (k.form_code || k.tpl_code) : ''}${vals ? ' – ' + vals : ''}`, by: k.by_name || '', notes: k.notes || '', tone: k.result === 'fail' ? 'fail' : '' });
  });
  monthly.forEach((g, key) => {
    const [y, m] = key.split('-');
    push({ ts: g.ts, date: g.last, kind: 'KT', status: 'Đạt', content: `KT: Kiểm tra định kỳ tháng ${m}/${y}: ${g.n} lần, đều đạt${g.form ? ' (chi tiết trên ' + g.form + ')' : ''}`, by: [...g.by].join(', '), tone: '' });
  });

  maints.forEach((m) => {
    const code = m.kind === 'preventive' ? 'BT' : 'SC';
    const ext = m.provider_type === 'external' ? ' (bên ngoài)' : m.provider_type === 'internal' ? ' (nội bộ)' : '';
    const desc = [m.title, m.description, m.cause ? 'Nguyên nhân: ' + m.cause : ''].filter(Boolean).join('. ');
    if (m.kind === 'incident') {
      push({ ts: m.created_at, date: m.reported_date, kind: 'SC', user: m.reporter || '', status: 'Hỏng / bất thường', content: `SC: Báo hư – ${desc}`, by: m.performed_by || '', notes: m.nc_ref ? 'NC: ' + m.nc_ref : '', tone: 'fail' });
    } else {
      push({ ts: m.created_at, date: m.performed_date || m.reported_date, kind: code, user: m.reporter && m.kind === 'repair' ? m.reporter : '', status: m.status === 'done' ? 'Hoạt động tốt' : L.maintStatus[m.status], content: `${code}${ext}: ${desc}`, by: m.performed_by || '', notes: m.verification && m.kind !== 'repair' ? m.verification : '' });
    }
    if (m.released_at) {
      push({ ts: m.released_at, date: h.tsToLocalInput(m.released_at).slice(0, 10), kind: 'SC', status: 'Hoạt động tốt', content: `SC: Đưa trở lại sử dụng${m.verification ? ' – ' + m.verification : ''}`, by: m.releaser || '', notes: 'QF 16-08' });
    }
  });

  const key = (e) => (typeof e.date === 'string' ? e.date.slice(0, 10) : h.tsToLocalInput(e.date).slice(0, 10));
  out.forEach((e) => { e.date = key(e); });
  const t = (e) => (e.ts ? new Date(e.ts).getTime() : 0);
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : t(a) - t(b)));
}

module.exports = { recomputeNextCalibration, recomputeNextMaintenance, upload, saveFiles, attachCheckValues, logbookEntries, sendRecordFiles, removeFiles };
