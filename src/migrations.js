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

// Đợt 5: 6 máy đo độ dẻo nhanh vào nhóm P0/PRI, chỉ tiêu, việc hằng ngày, căn 1 mm (tạm), mẫu chuẩn B&D/6-26.
// Chỉ điền ô đang trống; chỉ tiêu, việc, căn, mẫu chuẩn đã có thì giữ nguyên.
async function seedP0() {
  if (await done('dot5_p0')) return;
  const P = require('./p0');
  const today = h.todayVN();
  await db.tx(async (t) => {
    const q = async (sql, args) => (await t.query(sql, args)).rows;
    const eq = await q(`SELECT id, code, category FROM equipment WHERE replace(upper(code), ' ', '') = ANY($1) AND status <> 'retired' ORDER BY ${h.eqOrder('')}`, [P.CODES]);
    if (!eq.length) return; // chưa có thiết bị: lần khởi động sau làm lại
    await q("INSERT INTO catalog_items (kind, name) SELECT 'category', $1::varchar WHERE NOT EXISTS (SELECT 1 FROM catalog_items WHERE kind = 'category' AND lower(name) = lower($1::varchar))", [P.CATEGORY]);
    const M = P.MATERIAL, keys = Object.keys(M);
    const mat = (await q('SELECT id FROM reference_materials WHERE lower(code) = lower($1)', [M.code]))[0]
      || (await q(`INSERT INTO reference_materials (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`, keys.map((k) => M[k])))[0];
    await q("INSERT INTO thickness_gauges (code, nominal_mm, actual_mm, is_provisional, purpose) SELECT 'CAN-1MM-01', 1.000, 1.000, TRUE, 'gap_cal' WHERE NOT EXISTS (SELECT 1 FROM thickness_gauges)");
    const thermo = (await q("SELECT id FROM equipment WHERE replace(upper(code), ' ', '') = '06/TB' AND reference_standard AND status <> 'retired'"))[0];
    const add = { items: 0, updated: 0, tasks: 0 };
    for (const e of eq) {
      if (!P.isP0Category(e.category)) await q('UPDATE equipment SET category = $2, updated_at = now() WHERE id = $1', [e.id, P.CATEGORY]);
      await q("UPDATE equipment SET intermediate_check_form = replace(intermediate_check_form, 'QF 16-10', 'QF 16-24') WHERE id = $1 AND intermediate_check_form LIKE '%QF 16-10%'", [e.id]);
      const items = await q('SELECT * FROM equipment_check_items WHERE equipment_id = $1 AND active ORDER BY seq, id', [e.id]);
      let seq = Math.max(0, ...items.map((i) => i.seq || 0));
      const insert = async (v) => { seq += 1; const k = Object.keys(v); await q(`INSERT INTO equipment_check_items (equipment_id, seq, source, ${k.join(', ')}) VALUES ($1, $2, 'Đợt 5', ${k.map((_, i) => `$${i + 3}`).join(', ')})`, [e.id, seq, ...k.map((x) => v[x])]); add.items += 1; };
      // Mẫu QC: Lmin – Lmax → X-chart theo lô × máy.
      const qc = items.find((i) => i.method === 'xchart') || items.find((i) => i.method === 'control_limits');
      if (!qc) await insert({ group_code: '6a', name: 'Mẫu QC', category: 'routine', frequency: 'daily', form_code: 'QF 16-24', method: 'xchart', decision_rule: 'xchart', unit: P.UNIT, resolution: 0.1, notes: 'Giới hạn theo lô × máy, xem trang Mẫu QC (HD 19-01). Giá trị QC = trung vị 3 mẫu thử.' });
      else { await q("UPDATE equipment_check_items SET method = 'xchart', decision_rule = 'xchart', category = 'routine', limit_text = NULL, form_code = 'QF 16-24', unit = COALESCE(unit, $2), resolution = COALESCE(resolution, 0.1), notes = COALESCE(notes, 'Giới hạn theo lô × máy, xem trang Mẫu QC (HD 19-01). Giá trị QC = trung vị 3 mẫu thử.'), updated_at = now() WHERE id = $1", [qc.id, P.UNIT]); add.updated += 1; }
      const en = items.find((i) => i.method === 'en');
      if (!en) await insert({ group_code: '6b', name: 'Mẫu chuẩn P0 (En ≤ 1)', category: 'periodic', frequency: 'monthly', form_code: 'QF 16-24', method: 'en', decision_rule: 'en', unit: P.UNIT, limit_text: 'En ≤ 1', u_lab: P.U_LAB, n_readings: P.N_SPEC, reference_material_id: mat.id });
      else { await q("UPDATE equipment_check_items SET form_code = 'QF 16-24', unit = COALESCE(unit, $2), u_lab = COALESCE(u_lab, $3), n_readings = COALESCE(n_readings, $4), reference_material_id = COALESCE(reference_material_id, $5), updated_at = now() WHERE id = $1", [en.id, P.UNIT, P.U_LAB, P.N_SPEC, mat.id]); add.updated += 1; }
      if (!items.some((i) => i.method === 'p0_periodic')) await insert({ name: 'Kiểm tra định kỳ: nhiệt độ mâm, thời gian, lực, độ dày', category: 'periodic', frequency: '6m', form_code: 'QF 16-25', method: 'p0_periodic', decision_rule: 'guarded', unit: '°C', nominal: 100, lower_limit: -1, upper_limit: 1, limit_mode: 'relative', limit_text: 'Giới hạn ghi ở đây là nhiệt độ mâm; các phần khác ở Cấu hình', reference_equipment_id: thermo ? thermo.id : null });
      const n0 = Number((await q('SELECT COALESCE(MAX(seq), 0)::int AS s FROM maintenance_tasks WHERE equipment_id = $1', [e.id]))[0].s);
      for (const [i, k] of P.TASKS.entries()) {
        add.tasks += (await q(`INSERT INTO maintenance_tasks (equipment_id, name, frequency, input_kind, unit, seq, special, start_date)
          SELECT $1::int, $2::varchar, 'ngay', $3, $4, $5, $6::varchar, $7 WHERE NOT EXISTS (SELECT 1 FROM maintenance_tasks WHERE equipment_id = $1::int AND (lower(name) = lower($2::varchar) OR special = $6::varchar)) RETURNING id`,
        [e.id, k.name, k.input_kind || 'tick', k.unit || null, n0 + i + 1, k.special || null, today])).length;
      }
    }
    await auditSys(t, `Đợt 5 – máy P0/PRI: ${eq.map((e) => e.code).join(', ')} vào nhóm "${P.CATEGORY}"; sửa ${add.updated}, thêm ${add.items} chỉ tiêu (X-chart, En, QF 16-25), ${add.tasks} việc hằng ngày; U_PTN = ${h.fmtNum(P.U_LAB)} P0; mẫu chuẩn ${M.code}; căn CAN-1MM-01 (tạm, chưa hiệu chuẩn).`);
    await mark(t, 'dot5_p0', { ...add, before: Object.fromEntries(eq.map((e) => [e.id, e.category])) });
  });
}

// Đợt 5b: mẫu chuẩn (En) của máy Mooney và máy P0 từ hằng tuần sang hằng tháng. Không đụng tới kết quả đã có.
async function monthlyEn() {
  if (await done('dot5b_en_monthly')) return;
  const { MACHINES } = require('./d7-seed'), P = require('./p0');
  const codes = [...MACHINES.map((m) => m.code), ...P.CODES].map((c) => c.toUpperCase().replace(/ /g, ''));
  await db.tx(async (t) => {
    const eq = (await t.query("SELECT * FROM equipment WHERE replace(upper(code), ' ', '') = ANY($1) AND status <> 'retired'", [codes])).rows;
    if (!eq.length) return; // chưa có thiết bị: lần khởi động sau làm lại
    const ids = eq.map((e) => e.id);
    const items = (await t.query("UPDATE equipment_check_items SET frequency = 'monthly', updated_at = now() WHERE method = 'en' AND frequency = 'weekly' AND equipment_id = ANY($1::int[]) RETURNING id, equipment_id", [ids])).rows;
    const text = (await t.query("UPDATE equipment SET intermediate_check_content = replace(intermediate_check_content, 'mẫu chuẩn (1 tuần)', 'mẫu chuẩn (1 tháng)'), updated_at = now() WHERE id = ANY($1::int[]) AND intermediate_check_content LIKE '%mẫu chuẩn (1 tuần)%' RETURNING id", [ids])).rows;
    // Tính lại hạn kiểm tra giữa kỳ của máy đã có kết quả.
    const { recomputeNextDue } = require('./routes/checks-items'), dues = {};
    for (const e of eq.filter((x) => items.some((i) => i.equipment_id === x.id))) {
      const had = (await t.query("SELECT 1 FROM check_values v JOIN checks k ON k.id = v.check_id JOIN equipment_check_items i ON i.id = v.check_item_id WHERE i.equipment_id = $1 AND i.method = 'en' AND k.cancelled_at IS NULL LIMIT 1", [e.id])).rows.length;
      if (had) { const before = e.next_intermediate_check_date ? String(e.next_intermediate_check_date).slice(0, 10) : null, d = await recomputeNextDue(t, e, h.todayVN()); if (d) dues[e.code] = [before, d]; }
    }
    // Số ngày cần có En ≤ 1 khi duyệt giới hạn lô QC: 7 (mặc định cũ) → 35; quản trị đã sửa số khác thì giữ nguyên.
    const days = (await t.query("UPDATE settings SET value = jsonb_set(value, '{en_days}', '35'), updated_at = now() WHERE key = 'qc_rules' AND value ->> 'en_days' = '7' RETURNING key")).rows.length;
    await auditSys(t, `Đợt 5b – mẫu chuẩn (En) hằng tháng: ${items.length} chỉ tiêu của ${eq.map((e) => e.code).join(', ')}${Object.keys(dues).length ? `; hạn mới: ${Object.entries(dues).map(([c, [a, b]]) => `${c} ${a ? h.fmtDate(a) : '—'} → ${h.fmtDate(b)}`).join(', ')}` : ''}${days ? '; en_days 7 → 35' : ''}.`);
    await mark(t, 'dot5b_en_monthly', { items: items.map((i) => i.id), text: text.map((x) => x.id), dues, en_days: days });
  });
  require('./settings').clearSettingsCache();
}

// Máy Mooney: gộp 2 chỉ tiêu mẫu chuẩn (nhớt thấp, nhớt cao) thành 1, người đo tự chọn mẫu chuẩn (PTN chốt 30/12/2026).
// Kết quả đã có giữ nguyên số liệu và tên, chỉ nối sang chỉ tiêu còn lại.
async function oneMooneyEn() {
  if (await done('mooney_en_one')) return;
  const codes = require('./d7-seed').MACHINES.map((m) => m.code.toUpperCase().replace(/ /g, ''));
  await db.tx(async (t) => {
    const q = async (s, p) => (await t.query(s, p)).rows;
    const eq = await q("SELECT * FROM equipment WHERE replace(upper(code), ' ', '') = ANY($1) AND status <> 'retired'", [codes]);
    if (!eq.length) return; // chưa có thiết bị: lần khởi động sau làm lại
    const { recomputeNextDue } = require('./routes/checks-items'), before = [], moved = [];
    for (const e of eq) {
      const [keep, ...rest] = await q("SELECT id, name, reference_material_id, n_readings, u_lab FROM equipment_check_items WHERE equipment_id = $1 AND active AND method = 'en' AND form_code = 'QF 16-10' ORDER BY group_code, seq, id", [e.id]);
      if (!keep) continue;
      before.push({ code: e.code, keep, off: rest.map((x) => x.id) });
      if (rest.length) {
        const ids = rest.map((x) => x.id);
        moved.push(...(await q('UPDATE check_values v SET check_item_id = $1 FROM (SELECT id, check_item_id AS was FROM check_values WHERE check_item_id = ANY($2::int[])) o WHERE v.id = o.id RETURNING v.id, o.was', [keep.id, ids])).map((x) => [x.id, x.was]));
        await t.query('UPDATE equipment_check_items SET active = FALSE, updated_at = now() WHERE id = ANY($1::int[])', [ids]);
      }
      const u = [keep, ...rest].find((x) => x.u_lab !== null);
      await t.query("UPDATE equipment_check_items SET name = 'Mẫu chuẩn (En ≤ 1)', reference_material_id = NULL, n_readings = COALESCE(n_readings, 2), unit = COALESCE(unit, 'MU'), u_lab = $2, updated_at = now() WHERE id = $1", [keep.id, u ? u.u_lab : null]);
      if ((await q('SELECT 1 FROM check_values v JOIN checks k ON k.id = v.check_id WHERE v.check_item_id = $1 AND k.cancelled_at IS NULL LIMIT 1', [keep.id])).length) await recomputeNextDue(t, e, h.todayVN());
    }
    if (before.length) await auditSys(t, `Máy Mooney – mẫu chuẩn (En): mỗi máy còn 1 chỉ tiêu, người đo tự chọn mẫu chuẩn: ${before.map((x) => x.code).join(', ')}; ngừng ${before.reduce((s, x) => s + x.off.length, 0)} chỉ tiêu, nối ${moved.length} kết quả cũ sang chỉ tiêu còn lại (số liệu giữ nguyên).`);
    await mark(t, 'mooney_en_one', { before, moved });
  });
}

// Đợt 7: 3 khu vực môi trường gắn 174-1, 174-2, 174-3 (hệ số theo GCN 16/04/2026; độ ẩm 174-1: máy chỉ 67, chuẩn 65 nên số hiệu chính là −2).
async function seedEnv() {
  if (await done('dot7_env')) return;
  const SEED = [['KV-01', 'Phòng P0&PRI', '174-1', -2, 'HLDL26001472.02'], ['KV-02', 'Phòng cân', '174-2', 0, 'HLDL26001472.01'], ['KV-03', 'Phòng Latex', '174-3', 0, 'HLDL26001472.03']];
  const today = h.todayVN();
  await db.tx(async (t) => {
    const eq = (await t.query("SELECT id, code FROM equipment WHERE status <> 'retired' AND regexp_replace(upper(code), '(/TB)?\\s*$', '') = ANY($1)", [SEED.map((s) => s[2])])).rows;
    if (!eq.length) return; // chưa có thiết bị: lần khởi động sau làm lại
    const made = [];
    for (const [code, name, dev, rhC, cert] of SEED) {
      const a = (await t.query(`INSERT INTO env_areas (name, code, temp_min, temp_max, rh_controlled, rh_min, rh_max, min_readings_per_day, reading_times)
        SELECT $1::varchar, $2::varchar, 25, 29, TRUE, 55, 75, 2, '08:00; 14:00' WHERE NOT EXISTS (SELECT 1 FROM env_areas WHERE upper(code) = upper($2::varchar)) RETURNING id`, [name, code])).rows[0];
      const e = eq.find((x) => x.code.toUpperCase().replace(/(\/TB)?\s*$/, '') === dev);
      if (a && e) await t.query(`INSERT INTO env_area_devices (area_id, equipment_id, from_date, temp_correction, temp_u, temp_resolution, rh_correction, rh_u, rh_resolution, cert_no, cert_date)
        VALUES ($1, $2, $3, 0, 1, 1, $4, 2, 2, $5, '2026-04-16')`, [a.id, e.id, today, rhC, cert]);
      if (a) made.push(`${name} – ${e ? e.code : 'chưa có thiết bị'}`);
    }
    await auditSys(t, `Đợt 7 – môi trường: tạo ${made.length} khu vực (${made.join('; ')}), 25 ÷ 29 °C, 55 ÷ 75 %RH, theo dõi từ ${h.fmtDate(today)}.`);
    await mark(t, 'dot7_env', { areas: made });
  });
}

async function runMigrations() {
  await publicPageFields();
  await seedTemplates();
  await splitNotes();
  await seedCatalogs();
  await markReferenceStandards();
  await seedPressure();
  await seedP0();
  await monthlyEn();
  await oneMooneyEn();
  await seedEnv();
}

module.exports = { runMigrations, parseInterval, splitMaker };
