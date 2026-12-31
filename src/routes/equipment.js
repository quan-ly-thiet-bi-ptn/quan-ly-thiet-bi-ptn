const express = require('express');
const { DOC_TYPES, docTypeOf, safeUrl } = require('../docs');
const QRCode = require('qrcode');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit, can } = require('../middleware');
const { upload, saveFiles, attachCheckValues, logbookEntries } = require('../services');
const { storageGuard } = require('../storage');
const filestore = require('../filestore');
const { sendCsv, sendXlsx } = require('../xlsx');

const EP = require('../equipment-params');

const router = express.Router();
const STATUSES = Object.keys(h.labels.status);

function baseUrl(req) {
  return (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
}

function readEquipment(body) {
  return {
    code: (h.str(body.code, 60) || '').replace(/\s+/g, ' ').trim() || null,
    name: h.str(body.name, 200),
    name_en: h.str(body.name_en, 200),
    category: h.str(body.category, 100),
    model: h.str(body.model, 120),
    serial_no: h.str(body.serial_no, 120),
    manufacturer: h.str(body.manufacturer, 120),
    country_of_origin: h.str(body.country_of_origin, 120),
    software_version: h.str(body.software_version, 160),
    purpose: h.str(body.purpose, 3000),
    supplier: h.str(body.supplier, 160),
    location: h.str(body.location, 160),
    department: h.str(body.department, 120),
    purchase_date: h.flexDateOrNull(body.purchase_date),
    in_service_date: h.flexDateOrNull(body.in_service_date),
    status: h.oneOf(body.status, STATUSES, 'in_use'),
    responsible_user_id: h.intOrNull(body.responsible_user_id),
    controller_title: h.str(body.controller_title, 160),
    rarely_used: body.rarely_used === '1',
    reference_standard: body.reference_standard === '1',
    calibration_interval_months: h.intOrNull(body.calibration_interval_months),
    maintenance_interval_months: h.intOrNull(body.maintenance_interval_months),
    next_calibration_date: h.dateOrNull(body.next_calibration_date),
    next_maintenance_date: h.dateOrNull(body.next_maintenance_date),
    requires_calibration: body.requires_calibration === '1',
    requires_maintenance: body.requires_maintenance === '1',
    requires_intermediate_check: body.requires_intermediate_check === '1',
    next_intermediate_check_date: h.dateOrNull(body.next_intermediate_check_date),
    intermediate_check_interval: h.oneOf(body.intermediate_check_interval, Object.keys(h.labels.icInterval), null),
    intermediate_check_samples: h.intOrNull(body.intermediate_check_samples),
    intermediate_check_content: h.str(body.intermediate_check_content, 3000),
    intermediate_check_form: h.str(body.intermediate_check_form, 120),
    intermediate_check_tolerance: h.str(body.intermediate_check_tolerance, 300),
    check_template_id: h.intOrNull(body.check_template_id),
    internal_maintenance: h.str(body.internal_maintenance, 3000),
    external_maintenance_plan: h.str(body.external_maintenance_plan, 300),
    acceptance_criteria: h.str(body.acceptance_criteria, 3000),
    measuring_range: h.str(body.measuring_range, 200),
    accuracy: h.str(body.accuracy, 200),
    specs: h.str(body.specs, 5000),
    notes: h.str(body.notes, 5000),
  };
}

const FLEX_DATE_COLS = ['purchase_date', 'in_service_date'];

function validate(e, body = {}) {
  const errors = {};
  for (const k of FLEX_DATE_COLS) {
    if (e[k] === null && h.str(body[k])) {
      errors[k] = 'Nhập năm (2019), tháng/năm (03/2019) hoặc ngày/tháng/năm (15/03/2019).';
      e[k] = h.str(body[k], 20); // giữ lại giá trị đã nhập để người dùng sửa
    }
  }
  if (!e.code) errors.code = 'Vui lòng nhập mã thiết bị.';
  else if (e.code.length > 40) errors.code = 'Mã thiết bị tối đa 40 ký tự.';
  else if (!/^[\p{L}\p{N}._\-/ ,()]+$/u.test(e.code)) errors.code = 'Mã chỉ gồm chữ, số, khoảng trắng và các ký tự . _ - / , ( )';
  if (!e.name) errors.name = 'Vui lòng nhập tên thiết bị.';
  if (e.intermediate_check_interval !== 'samples') e.intermediate_check_samples = e.intermediate_check_samples || null;
  for (const k of ['calibration_interval_months', 'maintenance_interval_months']) {
    if (e[k] !== null && (e[k] < 1 || e[k] > 120)) errors[k] = 'Chu kỳ từ 1 đến 120 tháng.';
  }
  return errors;
}

// Chỉ tiêu thử nghiệm: phần dành riêng cho biểu mẫu thêm / sửa.
const paramForm = async (picked, text = '') => ({ paramList: await EP.options(), paramPicked: picked, paramText: text });
async function auditParams(req, code, c) {
  if (!c) return;
  for (const p of c.created) await audit(req, 'create', 'test_param', p.id, `${p.name} (thêm từ hồ sơ ${code})`);
}
const paramChange = (c) => (c ? `Chỉ tiêu: ${c.before || 'chưa có'} → ${c.after || 'chưa có'}` : '');

async function formOptions() {
  const [users, catalog, templates] = await Promise.all([
    db.many("SELECT id, full_name FROM users WHERE active = TRUE ORDER BY full_name"),
    db.many('SELECT kind, name FROM catalog_items ORDER BY lower(name)'),
    db.many('SELECT id, form_code, title FROM check_templates WHERE active ORDER BY form_code, title'),
  ]);
  const pick = (k) => catalog.filter((r) => r.kind === k).map((r) => r.name);
  return { users, templates, categories: pick('category'), locations: pick('location'), departments: pick('department') };
}

// B1: Loại thiết bị / Vị trí / Bộ phận phải chọn từ danh mục (không phân biệt hoa thường → lưu đúng tên chuẩn).
async function checkCatalog(e, errors, current = {}) {
  for (const kind of ['category', 'location', 'department']) {
    if (!e[kind]) continue;
    const r = await db.one('SELECT name FROM catalog_items WHERE kind = $1 AND lower(name) = lower($2)', [kind, e[kind]]);
    if (r) e[kind] = r.name;
    else if (e[kind] !== current[kind]) errors[kind] = `“${e[kind]}” chưa có trong danh mục ${h.labels.catalogKind[kind]}. Chọn giá trị có sẵn hoặc thêm vào trang Danh mục.`;
  }
}

// E2: không cho chuyển Hỏng / Đang bảo trì → Đang sử dụng / Dự phòng nếu chưa có kết quả Đạt sau sửa chữa
// và người thao tác không có quyền phê duyệt.
async function releaseBlock(user, current, next) {
  const { releaseRule, needsRelease } = require('../release-rule');
  if (!needsRelease(current.status, next)) return null;
  const canApprove = can(user, 'release.approve');
  const ev = canApprove ? await releaseEvidence(current.id) : { ok: false };
  const rule = releaseRule({ current: current.status, next, canApprove, evidenceOk: ev.ok });
  if (rule === 'perm') return 'Chỉ Trưởng phòng / Người phê duyệt mới được đưa thiết bị trở lại sử dụng (QF 16-08). Hãy dùng nút “Xác nhận đưa trở lại sử dụng” trên phiếu sửa chữa / sự cố.';
  if (rule === 'evidence') return `Chưa có kết quả kiểm tra hoặc hiệu chuẩn Đạt sau ngày ${h.fmtDate(ev.since)}. Hãy ghi kết quả kiểm tra / hiệu chuẩn trước khi đưa thiết bị trở lại sử dụng.`;
  return null;
}

// Bằng chứng Đạt sau lần sửa chữa / sự cố gần nhất.
async function releaseEvidence(equipmentId) {
  // Bằng chứng phải được ghi SAU khi lập phiếu sự cố / sửa chữa và không sớm hơn ngày sửa xong.
  const m = await db.one(
    `SELECT COALESCE(performed_date, reported_date) AS since, created_at FROM maintenance
     WHERE equipment_id = $1 AND kind IN ('repair', 'incident') ORDER BY reported_date DESC, id DESC LIMIT 1`, [equipmentId]);
  // Máy P0 tự chuyển "Hỏng / chờ sửa" khi kiểm tra Không đạt: bằng chứng phải có sau lần Không đạt gần nhất.
  const bad = await db.one(`SELECT day, at FROM (SELECT check_date AS day, created_at AS at FROM p0_gauge_checks WHERE equipment_id = $1 AND result = 'fail' AND cancelled_at IS NULL
    UNION ALL SELECT (k.performed_at AT TIME ZONE '${h.TZ}')::date, k.created_at FROM checks k JOIN p0_records r ON r.check_id = k.id WHERE k.equipment_id = $1 AND k.result = 'fail' AND k.cancelled_at IS NULL) x ORDER BY at DESC LIMIT 1`, [equipmentId]);
  const src = [m && { day: m.since, at: m.created_at }, bad].filter(Boolean).sort((a, b) => new Date(b.at) - new Date(a.at))[0];
  const since = src ? src.day : '1900-01-01';
  const after = src ? src.at : new Date(0);
  const cal = await db.one(
    `SELECT id, performed_date FROM calibrations WHERE equipment_id = $1 AND result IN ('pass', 'conditional')
       AND performed_date >= $2 AND created_at > $3
     ORDER BY performed_date DESC LIMIT 1`, [equipmentId, since, after]);
  const chk = await db.one(
    `SELECT id, performed_at FROM checks WHERE equipment_id = $1 AND result = 'pass' AND cancelled_at IS NULL
       AND (performed_at AT TIME ZONE '${h.TZ}')::date >= $2 AND performed_at >= date_trunc('minute', $3::timestamptz) AND created_at > $3
     ORDER BY performed_at DESC LIMIT 1`, [equipmentId, since, after]);
  return { ok: !!(cal || chk), since, cal, chk };
}

const COLS = Object.keys(readEquipment({}));

// A3: mã thiết bị duy nhất, không phân biệt hoa thường.
async function codeTaken(code, exceptId = 0) {
  const r = await db.one('SELECT code FROM equipment WHERE lower(code) = lower($1) AND id <> $2', [code, exceptId]);
  return r ? r.code : null;
}

// A2: các cột cho phép sắp xếp trên danh sách.
const SORTS = {
  code: (d) => h.eqOrder('e', d),
  name: (d) => `lower(e.name) ${d}, ${h.eqOrder('e')}`,
  category: (d) => `lower(e.category) ${d} NULLS LAST, ${h.eqOrder('e')}`,
  location: (d) => `lower(e.location) ${d} NULLS LAST, ${h.eqOrder('e')}`,
  status: (d) => `e.status ${d}, ${h.eqOrder('e')}`,
  cal: (d) => `CASE WHEN e.requires_calibration THEN 0 ELSE 1 END, e.next_calibration_date ${d} NULLS LAST, ${h.eqOrder('e')}`,
  maint: (d) => `CASE WHEN e.requires_maintenance THEN 0 ELSE 1 END, e.next_maintenance_date ${d} NULLS LAST, ${h.eqOrder('e')}`,
};
function orderBy(q) {
  const f = SORTS[q.sort] || SORTS.code;
  return f(q.dir === 'desc' ? 'DESC' : 'ASC');
}

function readListQuery(query) {
  return {
    q: h.str(query.q, 100) || '',
    status: query.status === 'all' ? 'all' : (h.str(query.status, 20) || ''),
    category: h.str(query.category, 100) || '',
    location: h.str(query.location, 160) || '',
    due: h.str(query.due, 20) || '',
    param: h.intOrNull(query.param) || '',
    sort: SORTS[query.sort] ? query.sort : '',
    dir: query.dir === 'desc' ? 'desc' : '',
  };
}

// ---------- Danh sách ----------
function buildFilter(q) {
  const where = [];
  const params = [];
  const today = h.todayVN();
  const soon = h.addDays(today, h.ALERT_DAYS);
  if (q.q) {
    params.push(`%${q.q}%`);
    where.push(`(e.code ILIKE $${params.length} OR e.name ILIKE $${params.length} OR e.serial_no ILIKE $${params.length} OR e.model ILIKE $${params.length} OR e.manufacturer ILIKE $${params.length})`);
  }
  if (q.status && STATUSES.includes(q.status)) { params.push(q.status); where.push(`e.status = $${params.length}`); }
  else if (!q.status) where.push("e.status <> 'retired'");
  if (q.category) { params.push(q.category); where.push(`e.category = $${params.length}`); }
  if (q.location) { params.push(q.location); where.push(`e.location = $${params.length}`); }
  if (q.param) { params.push(q.param); where.push(`EXISTS (SELECT 1 FROM test_param_equipment x WHERE x.equipment_id = e.id AND x.param_id = $${params.length})`); }
  if (q.due === 'cal_overdue') { params.push(today); where.push(`e.requires_calibration AND e.next_calibration_date < $${params.length}`); }
  if (q.due === 'cal_soon') { params.push(today, soon); where.push(`e.requires_calibration AND e.next_calibration_date BETWEEN $${params.length - 1} AND $${params.length}`); }
  if (q.due === 'maint_due') { params.push(soon); where.push(`e.requires_maintenance AND e.next_maintenance_date <= $${params.length}`); }
  if (q.due === 'ic_due') { params.push(soon); where.push(`e.requires_intermediate_check AND e.next_intermediate_check_date <= $${params.length}`); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

router.get('/equipment', async (req, res) => {
  const q = readListQuery(req.query);
  const f = buildFilter(q);
  const items = await db.many(
    `SELECT e.*, u.full_name AS responsible_name,
       (SELECT COUNT(*) FROM usage_logs ul WHERE ul.equipment_id = e.id AND ul.end_at IS NULL) AS in_use_now
     FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id
     ${f.sql} ORDER BY ${orderBy(q)} LIMIT 2000`,
    f.params,
  );
  const opts = await formOptions();
  res.render('equipment/list', { title: 'Thiết bị', items, q, testParams: await db.many('SELECT id, name FROM test_params WHERE active ORDER BY shared DESC, group_name, id'), ...opts });
});

// A7: xuất đầy đủ mọi trường của hồ sơ thiết bị (CSV hoặc Excel).
const yn = (b) => (b ? 'Có' : 'Không');
const EXPORT_FIELDS = [
  ['Mã thiết bị', (e) => e.code, 16],
  ['Tên thiết bị', (e) => e.name, 34],
  ['Tên tiếng Anh', (e) => e.name_en, 28],
  ['Loại thiết bị', (e) => e.category, 18],
  ['Model', (e) => e.model, 18],
  ['Số serial', (e) => e.serial_no, 16],
  ['Hãng sản xuất', (e) => e.manufacturer, 18],
  ['Nước sản xuất', (e) => e.country_of_origin, 14],
  ['Phiên bản phần mềm', (e) => e.software_version, 14],
  ['Mục đích sử dụng', (e) => e.purpose, 34],
  ['Nhà cung cấp', (e) => e.supplier, 20],
  ['Vị trí', (e) => e.location, 20],
  ['Bộ phận', (e) => e.department, 16],
  ['Người kiểm soát', (e) => e.responsible_name, 20],
  ['Chức danh người kiểm soát', (e) => e.controller_title, 20],
  ['Năm nhận / Ngày trang bị', (e) => h.fmtFlexDate(e.purchase_date), 13],
  ['Ngày đưa vào sử dụng', (e) => h.fmtFlexDate(e.in_service_date), 13],
  ['Trạng thái', (e) => h.labels.status[e.status], 16],
  ['Yêu cầu hiệu chuẩn', (e) => yn(e.requires_calibration), 11],
  ['Chu kỳ HC (tháng)', (e) => e.calibration_interval_months, 10],
  ['Hạn hiệu chuẩn', (e) => h.fmtDate(e.next_calibration_date), 13],
  ['Yêu cầu bảo trì', (e) => yn(e.requires_maintenance), 11],
  ['Chu kỳ BT (tháng)', (e) => e.maintenance_interval_months, 10],
  ['Hạn bảo trì', (e) => h.fmtDate(e.next_maintenance_date), 13],
  ['Yêu cầu kiểm tra giữa kỳ', (e) => yn(e.requires_intermediate_check), 11],
  ['Tần suất kiểm tra', (e) => (e.intermediate_check_interval === 'samples' && e.intermediate_check_samples ? `${e.intermediate_check_samples} mẫu/lần` : h.labels.icInterval[e.intermediate_check_interval] || ''), 12],
  ['Nội dung kiểm tra (HD 16-02)', (e) => e.intermediate_check_content, 34],
  ['Biểu mẫu kiểm tra', (e) => e.intermediate_check_form, 14],
  ['Sai số cho phép (kiểm tra)', (e) => e.intermediate_check_tolerance, 14],
  ['Hạn kiểm tra giữa kỳ', (e) => h.fmtDate(e.next_intermediate_check_date), 13],
  ['Bảo trì nội bộ (HD 16-01)', (e) => e.internal_maintenance, 30],
  ['Bảo trì bên ngoài', (e) => e.external_maintenance_plan, 30],
  ['Thiết bị ít sử dụng', (e) => yn(e.rarely_used), 10],
  ['Thiết bị truyền chuẩn', (e) => yn(e.reference_standard), 10],
  ['Yêu cầu độ chính xác', (e) => e.acceptance_criteria, 24],
  ['Phạm vi đo', (e) => e.measuring_range, 20],
  ['Độ chính xác', (e) => e.accuracy, 16],
  ['Thông số khác', (e) => e.specs, 40],
  ['Ghi chú', (e) => e.notes, 40],
  ['Link tra cứu QR', (e) => e.qr_url, 36],
  ['Ngày tạo hồ sơ', (e) => h.fmtDateTime(e.created_at), 16],
  ['Cập nhật lần cuối', (e) => h.fmtDateTime(e.updated_at), 16],
];

async function exportRows(req) {
  const q = readListQuery(req.query);
  const f = buildFilter(q);
  const rows = await db.many(`SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id ${f.sql} ORDER BY ${orderBy(q)}`, f.params);
  const base = baseUrl(req);
  rows.forEach((e) => { e.qr_url = `${base}/q/${e.public_token}`; });
  return rows;
}
const exportColumns = () => EXPORT_FIELDS.map(([header, , width]) => ({ header, width }));
const exportCells = (rows) => rows.map((e) => EXPORT_FIELDS.map(([, get]) => get(e)));

router.get('/equipment/export.csv', async (req, res) => {
  const rows = await exportRows(req);
  sendCsv(res, `danh-sach-thiet-bi-${h.todayVN()}.csv`, exportColumns(), exportCells(rows));
});

router.get('/equipment/export.xlsx', async (req, res) => {
  const rows = await exportRows(req);
  sendXlsx(res, `danh-sach-thiet-bi-${h.todayVN()}.xlsx`, [{ name: 'Thiết bị', columns: exportColumns(), rows: exportCells(rows) }]);
});

// ---------- Tạo mới ----------
router.get('/equipment/new', requirePerm('equipment.write'), async (req, res) => {
  res.render('equipment/form', { title: 'Thêm thiết bị', e: { status: 'in_use', requires_calibration: true, requires_maintenance: true }, errors: {}, ...(await paramForm([])), ...(await formOptions()) });
});

router.post('/equipment', requirePerm('equipment.write'), async (req, res) => {
  const e = readEquipment(req.body), pr = EP.read(req.body);
  const errors = validate(e, req.body);
  if (!errors.code) {
    const dup = await codeTaken(e.code);
    if (dup) errors.code = `Mã thiết bị đã tồn tại (${dup}).`;
  }
  await checkCatalog(e, errors);
  if (!Object.keys(errors).length) {
    try {
      const vals = COLS.map((c) => e[c]);
      let pc = null;
      const r = await db.tx(async (t) => {
        const x = await t.query(`INSERT INTO equipment (${COLS.join(', ')}) VALUES (${COLS.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, vals);
        pc = await EP.save(t, x.rows[0].id, pr, req.user.id);
        return x.rows[0];
      });
      await auditParams(req, e.code, pc);
      await audit(req, 'create', 'equipment', r.id, `${e.code} – ${e.name}${pc ? `; ${paramChange(pc)}` : ''}`);
      flash(req, 'success', `Đã thêm thiết bị ${e.code}.`);
      return res.redirect(`/equipment/${r.id}`);
    } catch (err) {
      if (err.code === '23505') errors.code = 'Mã thiết bị đã tồn tại.';
      else throw err;
    }
  }
  res.status(400).render('equipment/form', { title: 'Thêm thiết bị', e, errors, ...(await paramForm(pr ? pr.picked : [], pr ? pr.text : '')), ...(await formOptions()) });
});

// ---------- Chi tiết ----------
async function loadEquipment(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one(
    `SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id WHERE e.id = $1`,
    [id],
  );
}

router.get('/equipment/:id', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const tab = ['info', 'calibration', 'checks', 'maintenance', 'logbook', 'usage', 'files'].includes(req.query.tab) ? req.query.tab : 'info';
  const [calibrations, maintenance, usage, files, activeUsage] = await Promise.all([
    db.many(`SELECT c.*, u.full_name AS created_by_name,
               (SELECT COUNT(*) FROM attachments a WHERE a.calibration_id = c.id) AS file_count
             FROM calibrations c LEFT JOIN users u ON u.id = c.created_by
             WHERE c.equipment_id = $1 ORDER BY c.performed_date DESC, c.id DESC`, [e.id]),
    db.many(`SELECT m.*, u.full_name AS created_by_name,
               (SELECT COUNT(*) FROM attachments a WHERE a.maintenance_id = m.id) AS file_count FROM maintenance m LEFT JOIN users u ON u.id = m.created_by
             WHERE m.equipment_id = $1 ORDER BY m.reported_date DESC, m.id DESC`, [e.id]),
    db.many(`SELECT l.*, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
             WHERE l.equipment_id = $1 ORDER BY l.start_at DESC LIMIT 100`, [e.id]),
    db.many(`SELECT a.id, a.filename, a.mime, a.size, a.created_at, a.calibration_id, a.maintenance_id, a.category, a.doc_type, a.store, a.url, u.full_name AS uploaded_by_name
             FROM attachments a LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.equipment_id = $1 ORDER BY a.created_at DESC`, [e.id]),
    db.many(`SELECT l.*, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id
             WHERE l.equipment_id = $1 AND l.end_at IS NULL ORDER BY l.start_at`, [e.id]),
  ]);
  const latestCal = calibrations.find((c) => c.type !== 'intermediate_check') || null;
  const [current, checks, template] = await Promise.all([
    require('../cal-current').currentCertificates(db, e.id, h.todayVN()),
    db.many(`SELECT k.*, u.full_name AS performed_by_name, t.form_code AS tpl_code, t.title AS tpl_title FROM checks k
             LEFT JOIN users u ON u.id = k.performed_by LEFT JOIN check_templates t ON t.id = k.template_id
             WHERE k.equipment_id = $1 ORDER BY k.performed_at DESC LIMIT 200`, [e.id]),
    e.check_template_id ? db.one('SELECT id, form_code, title FROM check_templates WHERE id = $1', [e.check_template_id]) : null,
  ]);
  await attachCheckValues(checks);
  const logbook = await logbookEntries(e);
  const checkIssues = await require('./checks-items').openCheckIssues(e.id);
  const use = require('../use-status').useStatus(e, h.todayVN(), { calPoints: current.points, checkIssues });
  const hasQc = !!(await db.one("SELECT 1 AS x FROM equipment_check_items WHERE equipment_id = $1 AND method = 'xchart' AND active LIMIT 1", [e.id]));
  const hasCare = !!(await db.one('SELECT 1 AS x FROM maintenance_tasks WHERE equipment_id = $1 AND active UNION ALL SELECT 1 FROM pressure_limits WHERE equipment_id = $1 LIMIT 1', [e.id]));
  const pressure = await require('../pressure-store').profile(e.id, tab === 'maintenance');
  const hasMooney = !!(await db.one('SELECT 1 AS x FROM equipment_check_items WHERE equipment_id = $1 AND method = ANY($2) AND active LIMIT 1', [e.id, Object.keys(require('../check-eval').MOONEY)]));
  const P0S = require('../p0-store'), p0 = await P0S.isP0(e.id) ? { day: await P0S.dayState(e.id, h.todayVN()), qc: await P0S.qcToday(e.id), trend: (await P0S.trends([e.id]))[0] || null } : null;
  const testParams = await db.many('SELECT p.id, p.name FROM test_params p JOIN test_param_equipment x ON x.param_id = p.id WHERE x.equipment_id = $1 AND p.active ORDER BY p.shared DESC, p.id', [e.id]);
  res.render('equipment/show', { usageExport: require('../scope').canUse(req.user, e.id) ? require('../usage-report').monthRange(h.todayVN()) : null, fmtSpan: require('../usage-hours').fmtSpan, p0, P0: require('../p0'), pressure, hasMooney, testParams, title: `${e.code} – ${e.name}`, e, hasQc, hasCare, use, tab, logbook, calibrations, maintenance, usage, files, activeUsage, latestCal, current, checks, template, docs: { docTypeOf, DOC_TYPES }, qrUrl: `${baseUrl(req)}/q/${e.public_token}` });
});

// ---------- QF 16-03: In sổ theo dõi thiết bị ----------
router.get('/equipment/:id/logbook/print', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const year = /^\d{4}$/.test(req.query.year || '') ? Number(req.query.year) : null;
  const routine = req.query.routine === '1';
  const profile = req.query.profile !== '0'; // G3: phụ lục lý lịch (mặc định in kèm)
  const [entries, responsible, cals, files, items] = await Promise.all([
    logbookEntries(e, { year, routine }),
    e.responsible_user_id ? db.one('SELECT full_name FROM users WHERE id = $1', [e.responsible_user_id]) : null,
    profile ? db.many(
      `SELECT performed_date, due_date, provider, certificate_no, label_no, result, approved_at FROM calibrations
       WHERE equipment_id = $1 AND type <> 'intermediate_check' ORDER BY performed_date DESC, id DESC`, [e.id]) : [],
    profile ? db.many(
      `SELECT filename, category, doc_type, calibration_id, maintenance_id, store, created_at FROM attachments
       WHERE equipment_id = $1 ORDER BY created_at DESC, id DESC`, [e.id]) : [],
    profile ? db.many('SELECT frequency FROM equipment_check_items WHERE equipment_id = $1 AND active', [e.id]) : [],
  ]);
  const R = require('../reports');
  const cur = profile ? await require('../cal-current').currentCertificates(db, e.id, h.todayVN()) : { points: [] };
  res.render('equipment/logbook-print', {
    accuracy: R.requiredAccuracy(e, cur.points),
    e, entries, year, routine, profile, cals, responsible: responsible ? responsible.full_name : '',
    docs: files.map((f) => ({ ...f, type: docTypeOf(f) })).filter((f) => f.type !== 'photo'),
    cyc: { check: R.checkFreqText(e, items.map((x) => x.frequency)), cal: e.requires_calibration ? R.cycleText(e.calibration_interval_months) : '', maint: e.requires_maintenance ? R.cycleText(e.maintenance_interval_months) : '' },
  });
});

// ---------- Sửa ----------
router.get('/equipment/:id/edit', requirePerm('equipment.write'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  res.render('equipment/form', { title: `Sửa ${e.code}`, e, errors: {}, ...(await paramForm(await EP.selected(e.id))), ...(await formOptions()) });
});

router.post('/equipment/:id', requirePerm('equipment.write'), async (req, res, next) => {
  const current = await loadEquipment(req.params.id);
  if (!current) return next();
  const e = readEquipment(req.body), pr = EP.read(req.body);
  const errors = validate(e, req.body);
  if (!errors.code) {
    const dup = await codeTaken(e.code, current.id);
    if (dup) errors.code = `Mã thiết bị đã tồn tại (${dup}).`;
  }
  await checkCatalog(e, errors, current);
  const block = await releaseBlock(req.user, current, e.status);
  if (block) errors.status = block;
  if (!Object.keys(errors).length) {
    try {
      const sets = COLS.map((c, i) => `${c} = $${i + 2}`).join(', ');
      const pc = await db.tx(async (t) => {
        await t.query(`UPDATE equipment SET ${sets}, updated_at = now() WHERE id = $1`, [current.id, ...COLS.map((c) => e[c])]);
        return EP.save(t, current.id, pr, req.user.id);
      });
      await auditParams(req, e.code, pc);
      const changed = COLS.filter((c) => String(current[c] ?? '') !== String(e[c] ?? '')).join(', ');
      if (current.status !== e.status && ['broken', 'maintenance'].includes(current.status) && ['in_use', 'standby'].includes(e.status)) {
        await audit(req, 'release', 'equipment', current.id, `${e.code}: ${h.labels.status[current.status]} → ${h.labels.status[e.status]}`);
      }
      await audit(req, 'update', 'equipment', current.id, `${e.code}${changed || pc ? ': ' + [changed, paramChange(pc)].filter(Boolean).join('; ') : ''}`);
      flash(req, 'success', 'Đã lưu thay đổi.');
      return res.redirect(`/equipment/${current.id}`);
    } catch (err) {
      if (err.code === '23505') errors.code = 'Mã thiết bị đã tồn tại.';
      else throw err;
    }
  }
  e.id = current.id;
  res.status(400).render('equipment/form', { title: `Sửa ${current.code}`, e, errors, ...(await paramForm(pr ? pr.picked : await EP.selected(current.id), pr ? pr.text : '')), ...(await formOptions()) });
});

router.post('/equipment/:id/delete', requirePerm('equipment.delete'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const env = await db.one('SELECT a.name FROM env_area_devices d JOIN env_areas a ON a.id = d.area_id WHERE d.equipment_id = $1 LIMIT 1', [e.id]);
  if (env) { flash(req, 'error', `Không xoá được ${e.code}: thiết bị có trong hồ sơ môi trường ${env.name}. Chuyển trạng thái “Ngưng sử dụng” thay cho xoá.`); return res.redirect(`/equipment/${e.id}`); }
  await db.query('DELETE FROM equipment WHERE id = $1', [e.id]);
  await audit(req, 'delete', 'equipment', e.id, `${e.code} – ${e.name}`);
  flash(req, 'success', `Đã xoá thiết bị ${e.code} và toàn bộ hồ sơ liên quan.`);
  res.redirect('/equipment');
});

// ---------- QR & tem ----------
router.get('/equipment/:id/qr.svg', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  // A4: QR trỏ tới mã định danh cố định (không đổi khi sửa mã thiết bị hoặc tạo lại CSDL).
  const svg = await QRCode.toString(`${baseUrl(req)}/q/${e.public_token}`, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.type('image/svg+xml').set('Cache-Control', 'private, max-age=86400').send(svg);
});

router.get('/equipment/:id/label', async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  res.redirect(`/labels/print?size=93x54&from=eq&ids=${e.id}`); // dùng chung mẫu tem in hàng loạt
});

// ---------- Tệp đính kèm ----------
router.post('/equipment/:id/attachments', requirePerm('attachment.write'), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  if (!req.files || !req.files.length) {
    flash(req, 'error', 'Chưa chọn tệp nào.');
  } else {
    const docType = h.oneOf(req.body.doc_type, DOC_TYPES, null);
    await saveFiles(req.files, { equipmentId: e.id, userId: req.user.id, docType });
    await audit(req, 'upload', 'attachment', e.id, `${docType ? '[' + h.labels.docType[docType] + '] ' : ''}${req.files.map((f) => f.originalname).join(', ')}`.slice(0, 500));
    flash(req, 'success', `Đã tải lên ${req.files.length} tệp.`);
  }
  res.redirect(`/equipment/${e.id}?tab=files`);
});

// B2: thêm đường link tài liệu (VD Google Drive) thay cho tải tệp.
router.post('/equipment/:id/links', requirePerm('attachment.write'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const url = safeUrl(req.body.url);
  const title = h.str(req.body.title, 255);
  const docType = h.oneOf(req.body.doc_type, DOC_TYPES, 'other');
  if (!url || !title) {
    flash(req, 'error', !url ? 'Đường link không hợp lệ – phải bắt đầu bằng https:// hoặc http://.' : 'Vui lòng nhập tên tài liệu.');
    return res.redirect(`/equipment/${e.id}?tab=files`);
  }
  const r = await db.one(
    `INSERT INTO attachments (equipment_id, filename, mime, size, data, uploaded_by, store, url, doc_type)
     VALUES ($1, $2, 'text/uri-list', 0, NULL, $3, 'link', $4, $5) RETURNING id`, [e.id, title, req.user.id, url, docType]);
  await audit(req, 'create', 'attachment', e.id, `${e.code}: đường link #${r.id} [${h.labels.docType[docType]}] ${title} – ${url}`.slice(0, 500));
  flash(req, 'success', `Đã thêm đường link “${title}”.`);
  res.redirect(`/equipment/${e.id}?tab=files`);
});

// B2: đổi loại tài liệu (phân loại lại tệp cũ).
router.post('/attachments/:id/type', requirePerm('attachment.write'), async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const a = await db.one('SELECT id, equipment_id, filename, doc_type, calibration_id, maintenance_id, category FROM attachments WHERE id = $1', [req.params.id]);
  if (!a) return next();
  const docType = h.oneOf(req.body.doc_type, DOC_TYPES, null);
  if (docType && docType !== a.doc_type) {
    await db.query('UPDATE attachments SET doc_type = $2 WHERE id = $1', [a.id, docType]);
    await audit(req, 'update', 'attachment', a.equipment_id, `${a.filename}: loại ${h.labels.docType[docTypeOf(a)]} → ${h.labels.docType[docType]}`);
    flash(req, 'success', `Đã phân loại “${a.filename}”: ${h.labels.docType[docType]}.`);
  }
  res.redirect(`/equipment/${a.equipment_id}?tab=files`);
});

// B0: ảnh thiết bị (hiện trên hồ sơ và trang tra cứu QR).
const photoUpload = upload.single('photo');
router.post('/equipment/:id/photo', requirePerm('equipment.write'), photoUpload, csrfAfterUpload, storageGuard, async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const f = req.file;
  if (!f || !f.mimetype.startsWith('image/')) {
    flash(req, 'error', 'Vui lòng chọn ảnh PNG, JPG hoặc WebP.');
    return res.redirect(`/equipment/${e.id}`);
  }
  const pname = Buffer.from(f.originalname, 'latin1').toString('utf8').slice(0, 255);
  const st = await filestore.put({ name: pname, mime: f.mimetype, buffer: f.buffer });
  const r = await db.one(
    `INSERT INTO attachments (equipment_id, filename, mime, size, data, uploaded_by, category, store, ext_id) VALUES ($1, $2, $3, $4, $5, $6, 'photo', $7, $8) RETURNING id`,
    [e.id, pname, f.mimetype, f.size, st.data, req.user.id, st.store, st.ext_id],
  );
  await db.query('UPDATE equipment SET photo_attachment_id = $2, updated_at = now() WHERE id = $1', [e.id, r.id]);
  await audit(req, 'upload', 'equipment', e.id, `${e.code}: ảnh thiết bị`);
  flash(req, 'success', 'Đã cập nhật ảnh thiết bị.');
  res.redirect(`/equipment/${e.id}`);
});

router.get('/attachments/:id', async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const a = await db.one('SELECT filename, mime, data, store, ext_id, url FROM attachments WHERE id = $1', [req.params.id]);
  if (!a) return next();
  if (a.store === 'link') { const u = safeUrl(a.url); return u ? res.redirect(u) : next(); }
  let buf;
  try { buf = await filestore.read(a); } catch (e) { return next(e); }
  const inline = req.query.view === '1' && (a.mime === 'application/pdf' || a.mime.startsWith('image/'));
  res.setHeader('Content-Type', a.mime);
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.filename)}`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.send(buf);
});

router.post('/equipment/:id/photo/delete', requirePerm('equipment.write'), async (req, res, next) => {
  const e = await loadEquipment(req.params.id);
  if (!e) return next();
  const a = e.photo_attachment_id && await db.one('SELECT id, filename, store, ext_id FROM attachments WHERE id = $1', [e.photo_attachment_id]);
  await db.query('UPDATE equipment SET photo_attachment_id = NULL, updated_at = now() WHERE id = $1', [e.id]);
  if (a) {
    await db.query('DELETE FROM attachments WHERE id = $1', [a.id]);
    await filestore.remove(a);
    await audit(req, 'delete', 'attachment', e.id, `Ảnh thiết bị: ${a.filename}`);
  }
  flash(req, 'success', 'Đã xoá ảnh thiết bị.');
  res.redirect(`/equipment/${e.id}`);
});

router.post('/attachments/:id/delete', requirePerm('attachment.write'), async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const a = await db.one('SELECT id, equipment_id, filename, store, ext_id, check_id, reference_material_id FROM attachments WHERE id = $1', [req.params.id]);
  if (!a) return next();
  // Phiếu hành động khắc phục là hồ sơ của kết quả QC: không xoá khi đã gửi / đã duyệt.
  if (a.check_id && (await db.one('SELECT ca_submitted_at FROM checks WHERE id = $1', [a.check_id])).ca_submitted_at) {
    flash(req, 'error', 'Tệp này thuộc phiếu hành động khắc phục đã gửi duyệt, không xoá được.');
    return res.redirect(`/qc/results/${a.check_id}`);
  }
  const own = a.check_id && await require('./checks-items').recordUrl(a.check_id);
  if (own) {
    flash(req, 'error', 'Tệp này thuộc biên bản QF 16-22 / QF 16-23 / QF 16-25, không xoá được.');
    return res.redirect(own);
  }
  await db.query('DELETE FROM attachments WHERE id = $1', [a.id]);
  await filestore.remove(a);
  await db.query('UPDATE equipment SET photo_attachment_id = NULL WHERE photo_attachment_id = $1', [a.id]);
  await audit(req, 'delete', 'attachment', a.equipment_id, a.filename);
  flash(req, 'success', `Đã xoá tệp ${a.filename}.`);
  if (a.check_id) return res.redirect(`/qc/results/${a.check_id}`);
  if (a.reference_material_id) return res.redirect(`/reference-materials/${a.reference_material_id}/edit`);
  res.redirect(`/equipment/${a.equipment_id}?tab=files`);
});

module.exports = router;
module.exports.loadEquipment = loadEquipment;
Object.assign(module.exports, { readListQuery, buildFilter, baseUrl, formOptions });
module.exports.releaseEvidence = releaseEvidence;
