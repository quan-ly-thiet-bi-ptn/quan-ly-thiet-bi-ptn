// Chuyển đổi dữ liệu một lần (chạy sau schema.sql khi khởi động). Mỗi bước có cờ trong bảng settings
// (khoá "migration.<tên>") để không chạy lại; mọi bước giữ nguyên dữ liệu hiện có.
const db = require('./db');
const h = require('./helpers');

async function done(name) {
  return !!(await db.one('SELECT 1 AS ok FROM settings WHERE key = $1', [`migration.${name}`]));
}
async function mark(t, name, info) {
  await t.query(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO NOTHING`,
    [`migration.${name}`, JSON.stringify({ at: new Date().toISOString(), ...info })],
  );
}
async function auditSys(t, details) {
  await t.query("INSERT INTO audit_log (user_id, action, entity, details) VALUES (NULL, 'migrate', 'equipment', $1)", [details.slice(0, 1000)]);
}

// ---------- D2: mẫu phiếu kiểm tra dựng sẵn theo các biểu mẫu TT 16 ----------
// Giá trị chuẩn / sai số chỉ điền khi biểu mẫu giấy đã ghi sẵn; còn lại để trống cho người dùng nhập theo từng máy.
const TEMPLATES = [
  ['QF 16-09', 'Kiểm tra cân hằng ngày', 'Cân phân tích, cân kỹ thuật. Ghi khối lượng quả cân chuẩn (đã hiệu chuẩn) vào "Giá trị chuẩn".',
    [['Giá trị chỉ thị với quả cân chuẩn', 'g']]],
  ['QF 16-16', 'Kiểm tra cân định kỳ', 'Kiểm tra kỹ thuật và đo lường theo HD 16-07.',
    [['Độ lặp lại tại ½ Pmax (Imax − Imin)', 'g'], ['Độ lặp lại tại Pmax (Imax − Imin)', 'g'], ['Tải lệch tâm tại ⅓ Pmax (sai lệch lớn nhất)', 'g'], ['Sai số tại Pmin', 'g'], ['Sai số tại ½ Pmax', 'g'], ['Sai số tại Pmax', 'g']]],
  ['QF 16-10', 'Kiểm tra mẫu kiểm soát (QC) hằng ngày', 'Mooney, máy đo độ dẻo… Nhập Lmin/Lmax của mẫu QC.',
    [['Giá trị đo mẫu QC – sáng', ''], ['Giá trị đo mẫu QC – chiều', '']]],
  ['QF 16-11', 'Kiểm tra hiệu chuẩn pH hằng ngày', 'Máy đo pH.',
    [['Dung dịch chuẩn pH 4,01', 'pH', 4.01], ['Dung dịch chuẩn pH 7,00', 'pH', 7.00], ['Dung dịch chuẩn pH 10,01', 'pH', 10.01]]],
  ['QF 16-12', 'Theo dõi nhiệt độ thiết bị', 'Tủ sấy, bộ công phá mẫu… "Giá trị chuẩn" = nhiệt độ cài đặt.',
    [['Nhiệt độ', '°C']]],
  ['QF 16-13', 'Theo dõi nhiệt độ tủ sấy lão hoá', '',
    [['Ngăn 1', '°C'], ['Ngăn 2', '°C'], ['Ngăn 3', '°C'], ['Ngăn 4', '°C']]],
  ['QF 16-14', 'Theo dõi nhiệt độ bếp hồng ngoại', 'Bếp B1, B2, B3.',
    [['L 1/1', '°C'], ['L 1/2', '°C'], ['L 2/1', '°C'], ['L 2/2', '°C'], ['L 3/1', '°C'], ['L 3/2', '°C']]],
  ['QF 16-15', 'Theo dõi nhiệt độ máy ép màu', '',
    [['Mặt trên', '°C'], ['Mặt dưới', '°C']]],
  ['QF 16-17', 'Kiểm tra mẫu thu hồi hằng ngày', 'Nitơ tổng – mẫu QC Glyxin 10 mg/L.',
    [['Tỷ lệ thu hồi', '', null, null, 0.95, 1.05]]],
  ['QF 16-18', 'Theo dõi nhiệt độ trục cán', 'Nhiệt độ quy định 30 ± 5 °C.',
    [['Nhiệt độ trục cán', '°C', 30, 5]]],
  ['QF 16-19', 'Kiểm tra máy cán', 'Khe hở 1,52 – 1,86 mm; tốc độ trục cán sai số ± 1.',
    [['Khe hở bên trái', 'mm', null, null, 1.52, 1.86], ['Khe hở bên phải', 'mm', null, null, 1.52, 1.86], ['Tốc độ trục cán 1', 'v/ph', 24.0, 1], ['Tốc độ trục cán 2', 'v/ph', 33.6, 1]]],
  ['QF 16-20', 'Kiểm tra bộ tốc độ máy đo MST', '',
    [['Tốc độ vòng quay', 'v/ph']]],
];

async function seedTemplates() {
  if (await done('dot2_templates')) return;
  await db.tx(async (t) => {
    const has = await t.query('SELECT COUNT(*)::int AS n FROM check_templates');
    if (has.rows[0].n === 0) {
      for (const [code, title, desc, items] of TEMPLATES) {
        const r = await t.query('INSERT INTO check_templates (form_code, title, description) VALUES ($1, $2, $3) RETURNING id', [code, title, desc || null]);
        let seq = 0;
        for (const [name, unit, target = null, tol = null, min = null, max = null] of items) {
          seq += 1;
          await t.query(
            'INSERT INTO check_template_items (template_id, seq, name, unit, target, tolerance, min_value, max_value) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
            [r.rows[0].id, seq, name, unit || null, target, tol, min, max],
          );
        }
      }
    }
    await mark(t, 'dot2_templates', { templates: TEMPLATES.length });
  });
}

// ---------- B0: tách các dòng "Nhãn: giá trị" trong Ghi chú sang trường mới ----------
const NOTE_FIELDS = {
  'Mục đích sử dụng': 'purpose',
  'Người kiểm soát': 'controller_title',
  'Bảo trì bên ngoài': 'external_maintenance_plan',
  'Bảo trì nội bộ (HD 16-01)': 'internal_maintenance',
  'Kiểm tra định kỳ (HD 16-02)': 'intermediate_check_content',
  'Bảo trì nội bộ': 'internal_maintenance',
  'Kiểm tra định kỳ': 'intermediate_check_content',
  'Nội dung kiểm tra': 'intermediate_check_content',
  'Tên tiếng Anh': 'name_en',
  'Yêu cầu độ chính xác': 'acceptance_criteria',
  'Biểu mẫu kiểm tra': 'intermediate_check_form',
  'Sai số cho phép': 'intermediate_check_tolerance',
};

function parseInterval(v) {
  const s = String(v || '').trim().toLowerCase();
  if (/^(hàng|hằng) ngày\*?$/.test(s)) return { code: 'daily', exact: !s.endsWith('*') };
  if (/^(hàng|hằng) tuần$/.test(s)) return { code: 'weekly', exact: true };
  if (/^2 tuần$/.test(s)) return { code: '2w', exact: true };
  let m = /^(\d+) tháng$/.exec(s);
  if (m && ['1', '3', '6', '12'].includes(m[1])) return { code: `${m[1]}m`, exact: true };
  if (/^1 năm$/.test(s)) return { code: '12m', exact: true };
  m = /^(\d+) mẫu\s*\/\s*lần$/.exec(s);
  if (m) return { code: 'samples', samples: Number(m[1]), exact: true };
  return null;
}
const yearsToMonths = (v) => { const m = /^(\d+) năm$/.exec(String(v || '').trim()); return m ? Number(m[1]) * 12 : null; };

// Tách "PUMA- Đài Loan" → hãng PUMA, nước Đài Loan; còn lại coi cả chuỗi là tên nước.
function splitMaker(v) {
  const m = /^([A-Z0-9][A-Za-z0-9 .&]*?)\s*-\s*(.+)$/.exec(String(v).trim());
  return m ? { manufacturer: m[1].trim(), country: m[2].trim() } : { manufacturer: null, country: String(v).trim() };
}

async function splitNotes() {
  if (await done('dot2_notes')) return;
  await db.tx(async (t) => {
    const rows = (await t.query('SELECT * FROM equipment ORDER BY id')).rows;
    const tpls = (await t.query('SELECT id, form_code FROM check_templates')).rows;
    let touched = 0;
    let codesRestored = 0;
    for (const e of rows) {
      const set = {};
      const keep = [];
      for (const line of String(e.notes || '').split(/\r?\n/)) {
        const m = /^([^:]{2,60}):\s*(.*)$/.exec(line);
        if (!m) { if (line.trim()) keep.push(line); continue; }
        const label = m[1].trim();
        const val = m[2].trim();
        if (!val) continue;
        const field = NOTE_FIELDS[label];
        if (field) {
          if (!e[field]) set[field] = val;
          else if (String(e[field]) !== val) keep.push(line);
          continue;
        }
        if (label === 'Năm nhận' || label === 'Năm đưa vào sử dụng') {
          const col = label === 'Năm nhận' ? 'purchase_date' : 'in_service_date';
          const fd = h.flexDateOrNull(val);
          if (fd && !e[col]) set[col] = fd;
          else if (!fd || e[col] !== fd) keep.push(line);
          continue;
        }
        if (label === 'Tần suất kiểm tra') {
          const iv = parseInterval(val);
          if (iv && !e.intermediate_check_interval) {
            set.intermediate_check_interval = iv.code;
            if (iv.samples) set.intermediate_check_samples = iv.samples;
            set.requires_intermediate_check = true;
            if (!iv.exact) keep.push(line);
          } else keep.push(line);
          continue;
        }
        if (label === 'Tần suất hiệu chuẩn' || label === 'Tần suất bảo trì') {
          const col = label === 'Tần suất hiệu chuẩn' ? 'calibration_interval_months' : 'maintenance_interval_months';
          const months = yearsToMonths(val);
          if (months && !e[col]) set[col] = months;
          else if (!months || Number(e[col]) !== months) keep.push(line);
          continue;
        }
        if (label === 'Mã gốc trong QF 16-01') {
          // A3 đã cho phép khoảng trắng, dấu phẩy, ngoặc → trả lại mã gốc nếu chưa bị trùng.
          const dup = (await t.query('SELECT 1 FROM equipment WHERE lower(code) = lower($1) AND id <> $2', [val, e.id])).rows.length;
          if (!dup && val.length <= 40 && e.code !== val) { set.code = val; codesRestored += 1; keep.push(`Mã cũ trên phần mềm: ${e.code}`); }
          else if (e.code !== val) keep.push(line);
          continue;
        }
        keep.push(line); // Nguồn, Cảnh báo… giữ nguyên trong Ghi chú
      }
      // Thông số khác: "Tên tiếng Anh", "Yêu cầu độ chính xác", "Model" trùng cột Model.
      const specKeep = [];
      for (const line of String(e.specs || '').split(/\r?\n/)) {
        const m = /^([^:]{1,60}):\s*(.*)$/.exec(line);
        const label = m ? m[1].trim() : '';
        const val = m ? m[2].trim() : '';
        if (label === 'Tên tiếng Anh' && val && !e.name_en) { set.name_en = val; continue; }
        if (label === 'Yêu cầu độ chính xác' && val && !e.acceptance_criteria) { set.acceptance_criteria = val; continue; }
        if (label === 'Model' && val && e.model && e.model.trim() === val) continue;
        if (line.trim() || specKeep.length) specKeep.push(line);
      }
      // Hãng sản xuất / Xuất xứ → Nước sản xuất (dữ liệu hiện có là tên nước).
      if (e.manufacturer && !e.country_of_origin) {
        const s = splitMaker(e.manufacturer);
        set.country_of_origin = s.country;
        set.manufacturer = s.manufacturer;
      }
      // Gắn mẫu phiếu kiểm tra theo mã biểu mẫu đầu tiên.
      const form = set.intermediate_check_form || e.intermediate_check_form;
      if (form && !e.check_template_id) {
        const code = (/QF\s*16-\d+/i.exec(form) || [])[0];
        const tp = code && tpls.find((x) => x.form_code.replace(/\s+/g, ' ').toUpperCase() === code.replace(/\s+/g, ' ').toUpperCase());
        if (tp) set.check_template_id = tp.id;
      }
      const notes = keep.join('\n').trim() || null;
      const specs = specKeep.join('\n').trim() || null;
      if (notes !== (e.notes || null)) set.notes = notes;
      if (specs !== (e.specs || null)) set.specs = specs;
      const cols = Object.keys(set);
      if (!cols.length) continue;
      touched += 1;
      await t.query(
        `UPDATE equipment SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`,
        [e.id, ...cols.map((c) => set[c])],
      );
    }
    if (rows.length) await auditSys(t, `Đợt 2 – tách Ghi chú sang trường mới: ${touched}/${rows.length} thiết bị; trả lại ${codesRestored} mã gốc QF 16-01; Hãng/Xuất xứ → Nước sản xuất.`);
    await mark(t, 'dot2_notes', { equipment: rows.length, touched, codesRestored });
    if (rows.length) console.log(`[migrate] Tách Ghi chú: ${touched}/${rows.length} thiết bị, trả lại ${codesRestored} mã gốc.`);
  });
}

// ---------- B1: danh mục từ dữ liệu hiện có ----------
async function seedCatalogs() {
  if (await done('dot2_catalogs')) return;
  await db.tx(async (t) => {
    for (const kind of ['category', 'location', 'department']) {
      await t.query(
        `INSERT INTO catalog_items (kind, name)
         SELECT DISTINCT ON (lower(${kind})) $1, ${kind} FROM equipment WHERE ${kind} IS NOT NULL AND btrim(${kind}) <> ''
         ORDER BY lower(${kind}), ${kind}
         ON CONFLICT DO NOTHING`, [kind],
      );
    }
    await mark(t, 'dot2_catalogs', {});
  });
}

// A4 + C1: hiện ảnh và bảng số hiệu chính trên trang tra cứu QR (thêm vào cấu hình đã lưu).
async function publicPageFields() {
  if (await done('dot2_public_fields')) return;
  await db.tx(async (t) => {
    const r = (await t.query("SELECT value FROM settings WHERE key = 'public_page'")).rows[0];
    if (r) {
      const v = typeof r.value === 'string' ? JSON.parse(r.value) : r.value;
      v.fields = Array.from(new Set([...(v.fields || []), 'photo', 'cal_points']));
      await t.query("UPDATE settings SET value = $1, updated_at = now() WHERE key = 'public_page'", [JSON.stringify(v)]);
    }
    await mark(t, 'dot2_public_fields', {});
  });
}

// Đánh dấu sẵn thiết bị truyền chuẩn theo tên / loại (có chữ "chuẩn" hoặc "quả cân"); sửa lại được trong form thiết bị.
async function markReferenceStandards() {
  if (await done('reference_standard')) return;
  await db.tx(async (t) => {
    const r = await t.query(
      `UPDATE equipment SET reference_standard = TRUE
       WHERE NOT reference_standard AND (name ILIKE '%chuẩn%' OR category ILIKE '%chuẩn%' OR name ILIKE '%quả cân%' OR category ILIKE '%quả cân%')
       RETURNING code`);
    if (r.rows.length) await auditSys(t, `Đánh dấu thiết bị truyền chuẩn (theo tên/loại): ${r.rows.map((x) => x.code).join(', ')}`.slice(0, 1000));
    await mark(t, 'reference_standard', { count: r.rows.length });
  });
}

// Đợt 4b bổ sung: giới hạn áp suất khí cho 4 máy Wallace; ngừng dùng các dòng áp suất cũ trong danh sách việc (nhật ký cũ giữ nguyên).
async function seedPressure() {
  if (await done('dot4b_pressure')) return;
  const P = require('./pressure');
  const today = h.todayVN();
  await db.tx(async (t) => {
    const eq = (await t.query("SELECT id, code FROM equipment WHERE replace(upper(code), ' ', '') = ANY($1)", [[...P.WALLACE, '148/TB']])).rows;
    if (!eq.length) return; // chưa có thiết bị: lần khởi động sau làm lại
    const key = (e) => e.code.toUpperCase().replace(/\s+/g, '');
    const wallace = eq.filter((e) => P.WALLACE.includes(key(e)));
    let n = 0;
    for (const e of wallace) {
      for (const [position, v] of Object.entries(P.DEFAULTS.bar)) {
        const r = await t.query(
          `INSERT INTO pressure_limits (equipment_id, position, unit, nominal, lower_limit, upper_limit, active_from)
           SELECT $1::int, $2::varchar, 'bar', $3::numeric, $4::numeric, $5::numeric, $6::date WHERE NOT EXISTS (SELECT 1 FROM pressure_limits WHERE equipment_id = $1::int AND position = $2::varchar) RETURNING id`,
          [e.id, position, v.nominal, v.lower_limit, v.upper_limit, today]);
        n += r.rows.length;
      }
    }
    // 148/TB (Montech) không kiểm tra áp suất – PTN chốt 29/12/2026.
    const off = (await t.query(
      `UPDATE maintenance_tasks SET active = FALSE, updated_at = now()
       WHERE active AND equipment_id = ANY($1::int[]) AND lower(btrim(name)) IN ('áp suất khí', 'kiểm tra áp suất khí', 'áp suất mâm trên', 'áp suất mâm dưới') RETURNING id`, [eq.map((e) => e.id)])).rows.length;
    await auditSys(t, `Áp suất khí: thêm ${n} giới hạn cho ${wallace.map((e) => e.code).join(', ')}; ngừng dùng ${off} dòng áp suất cũ trong danh sách việc bảo trì (giữ nguyên nhật ký).`);
    await mark(t, 'dot4b_pressure', { limits: n, tasks_off: off });
  });
}

async function runMigrations() {
  await publicPageFields();
  await seedTemplates();
  await splitNotes();
  await seedCatalogs();
  await markReferenceStandards();
  await seedPressure();
}

module.exports = { runMigrations, parseInterval, splitMaker };
