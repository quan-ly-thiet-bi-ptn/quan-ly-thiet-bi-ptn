// Sao lưu / khôi phục toàn bộ dữ liệu dưới dạng 1 tệp .zip:
//   manifest.json            – thông tin bản sao lưu
//   data/<bảng>.json         – dữ liệu từng bảng (mảng đối tượng)
//   attachments/<id>         – nội dung tệp đính kèm (bỏ qua nếu sao lưu "chỉ dữ liệu")
const { zipSync, unzipSync, strToU8, strFromU8 } = require('fflate');
const db = require('./db');
const h = require('./helpers');

const FORMAT = 'qltb-ptn-backup';
const VERSION = 1;
// Thứ tự chèn khi khôi phục (bảng cha trước). Không sao lưu sessions và backups.
const TABLES = [
  'users', 'catalog_items', 'check_templates', 'check_template_items', 'equipment', 'calibrations', 'calibration_points',
  'maintenance', 'usage_logs', 'reference_materials', 'mooney_kits', 'mooney_kit_radii', 'equipment_check_items', 'qc_limits', 'checks', 'check_values', 'mooney_records', 'attachments', 'plan_approvals',
  'maintenance_tasks', 'maintenance_task_logs', 'equipment_idle_days', 'torque_requests', 'monthly_reviews', 'pressure_limits', 'pressure_checks', 'thickness_gauges', 'p0_daily_checks', 'p0_gauge_checks', 'p0_records',
  'env_areas', 'env_area_users', 'env_area_devices', 'env_readings', 'env_reading_edits', 'env_notices', 'env_off_days', 'env_month_reviews',
  'test_params', 'test_param_equipment', 'user_test_params', 'audit_log', 'settings',
];
const AUTO_KEEP = Number(process.env.BACKUP_KEEP || 4);
const AUTO_DAYS = Number(process.env.BACKUP_EVERY_DAYS || 7);

function stamp() {
  const d = new Date();
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: h.TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}`;
}

async function tableExists(name) {
  const r = await db.one("SELECT 1 AS ok FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = $1", [name]);
  return !!r;
}

// Tạo bản sao lưu. withFiles=false: bỏ nội dung tệp đính kèm (giữ thông tin tệp) để bản sao nhỏ.
async function createBackup({ withFiles = true, driveFiles = false } = {}) {
  const files = {};
  const counts = {};
  for (const t of TABLES) {
    if (!(await tableExists(t))) continue;
    let cols = '*';
    if (t === 'attachments') {
      const names = await db.many("SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'attachments' AND column_name <> 'data' ORDER BY ordinal_position");
      cols = names.map((r) => r.column_name).join(', ');
    }
    const rows = await db.many(`SELECT ${cols} FROM ${t} ORDER BY 1`);
    counts[t] = rows.length;
    files[`data/${t}.json`] = strToU8(JSON.stringify(rows));
  }
  let fileCount = 0;
  const missing = [];
  if (withFiles && counts.attachments) {
    // Đọc từng tệp để tránh giữ quá nhiều dữ liệu cùng lúc trong 1 truy vấn.
    const filestore = require('./filestore');
    const ids = await db.many(`SELECT id FROM attachments ${driveFiles ? "WHERE store <> 'link' " : "WHERE store = 'db' "}ORDER BY id`);
    for (const { id } of ids) {
      const a = await db.one('SELECT data, store, ext_id FROM attachments WHERE id = $1', [id]);
      if (!a) continue;
      try {
        const buf = await filestore.read(a);
        files[`attachments/${id}`] = [new Uint8Array(buf), { level: 0 }];
        fileCount += 1;
      } catch (e) {
        missing.push(id); // tệp trên Drive không đọc được → vẫn sao lưu phần còn lại
        console.error(`[backup] Bỏ qua tệp #${id}: ${e.message}`);
      }
    }
  }
  const manifest = {
    format: FORMAT, version: VERSION, created_at: new Date().toISOString(), app: 'quan-ly-thiet-bi-ptn',
    with_files: withFiles, counts, attachment_files: fileCount, missing_files: missing,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));
  const buf = Buffer.from(zipSync(files, { level: 6 }));
  const filename = `sao-luu-qltb-${stamp()}${withFiles ? '' : '-du-lieu'}.zip`;
  return { buf, filename, manifest };
}

// Đọc và kiểm tra tệp sao lưu. Ném lỗi có thông báo tiếng Việt nếu không hợp lệ.
function readBackup(buf) {
  let z;
  try {
    z = unzipSync(new Uint8Array(buf));
  } catch {
    throw Object.assign(new Error('Tệp không phải tệp .zip hợp lệ.'), { status: 400 });
  }
  if (!z['manifest.json']) throw Object.assign(new Error('Tệp .zip không phải bản sao lưu của phần mềm (thiếu manifest.json).'), { status: 400 });
  const manifest = JSON.parse(strFromU8(z['manifest.json']));
  if (manifest.format !== FORMAT) throw Object.assign(new Error('Tệp không đúng định dạng sao lưu của phần mềm.'), { status: 400 });
  if (manifest.version > VERSION) throw Object.assign(new Error('Bản sao lưu được tạo từ phiên bản phần mềm mới hơn.'), { status: 400 });
  const data = {};
  for (const t of TABLES) {
    const f = z[`data/${t}.json`];
    data[t] = f ? JSON.parse(strFromU8(f)) : [];
  }
  return { manifest, data, z };
}

// Khôi phục toàn bộ dữ liệu từ bản sao lưu (thay thế dữ liệu hiện tại, trong 1 giao dịch).
async function restoreBackup(buf) {
  const { manifest, data, z } = readBackup(buf);
  if (!data.users.some((u) => u.role === 'admin' && u.active)) {
    throw Object.assign(new Error('Bản sao lưu không có tài khoản quản trị viên đang hoạt động – không khôi phục để tránh mất quyền truy cập.'), { status: 400 });
  }
  // Cột hiện có của từng bảng (bỏ qua cột trong bản sao lưu mà CSDL hiện tại không có).
  const colRows = await db.many(
    `SELECT table_name, column_name, data_type FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = ANY($1)`, [TABLES]);
  const cols = {};
  for (const r of colRows) (cols[r.table_name] = cols[r.table_name] || {})[r.column_name] = r.data_type;

  const restored = {};
  await db.tx(async (t) => {
    await t.query(`TRUNCATE ${TABLES.slice().reverse().join(', ')}, sessions RESTART IDENTITY CASCADE`);
    for (const table of TABLES) {
      const rows = data[table] || [];
      const tcols = cols[table] || {};
      let n = 0;
      for (const row of rows) {
        const rec = { ...row };
        if (table === 'attachments') {
          const f = z[`attachments/${row.id}`];
          if (row.store === 'link') {
            rec.data = null; // B2: đường link – không có nội dung tệp
          } else if (row.store === 'gdrive' && row.ext_id) {
            rec.data = null; // tệp vẫn nằm trên Google Drive → giữ liên kết
          } else {
            if (!f) continue; // bản sao lưu "chỉ dữ liệu": không có nội dung tệp → bỏ qua tệp này
            rec.data = Buffer.from(f);
            rec.store = 'db';
            rec.ext_id = null;
          }
        }
        const keys = Object.keys(rec).filter((k) => k in tcols);
        const vals = keys.map((k) => (tcols[k] === 'jsonb' && rec[k] !== null ? JSON.stringify(rec[k]) : rec[k]));
        await t.query(
          `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(', ')})`,
          vals,
        );
        n += 1;
      }
      restored[table] = n;
      if (tcols.id) {
        await t.query(`SELECT setval(pg_get_serial_sequence('${table}', 'id'), COALESCE((SELECT MAX(id) FROM ${table}), 0) + 1, false)`);
      }
    }
  });
  // Bản sao lưu cũ (trước Đợt 2) → chạy lại bước chuyển đổi dữ liệu cho phù hợp cấu trúc mới.
  require('./settings').clearSettingsCache();
  await require('./migrations').runMigrations();
  return { manifest, restored };
}

async function storeBackup({ buf, filename, kind, note, userId }) {
  await db.query(
    'INSERT INTO backups (kind, filename, size, data, note, created_by) VALUES ($1, $2, $3, $4, $5, $6)',
    [kind, filename, buf.length, buf, note || null, userId || null],
  );
  // Giữ lại AUTO_KEEP bản mới nhất cho mỗi loại tự động / trước khôi phục.
  await db.query(
    `DELETE FROM backups WHERE kind = $1 AND id NOT IN (SELECT id FROM backups WHERE kind = $1 ORDER BY created_at DESC LIMIT $2)`,
    [kind, AUTO_KEEP],
  );
}

let running = false;
// Sao lưu tự động nếu bản tự động gần nhất đã cũ hơn AUTO_DAYS ngày.
async function maybeAutoBackup() {
  if (running) return;
  running = true;
  try {
    const last = await db.one("SELECT created_at FROM backups WHERE kind = 'auto' ORDER BY created_at DESC LIMIT 1");
    if (last && Date.now() - new Date(last.created_at).getTime() < AUTO_DAYS * 86400000) return;
    const eq = await db.one('SELECT COUNT(*)::int AS n FROM equipment');
    if (!eq || eq.n === 0) return;
    // Bản tự động gồm cả tệp đính kèm nếu tổng dung lượng nhỏ (mặc định ≤ 25 MB) để không làm đầy CSDL.
    const sz = await db.one("SELECT COALESCE(SUM(size), 0)::bigint AS s FROM attachments WHERE store = 'db'");
    const { storageUsage } = require('./storage');
    const u = await storageUsage({ fresh: true });
    // Không nhân đôi tệp đính kèm vào bản lưu trên máy chủ khi CSDL đã gần đầy.
    const withFiles = u.level === 'ok' && Number(sz.s) <= Number(process.env.BACKUP_AUTO_MAX_FILES_MB || 25) * 1024 * 1024;
    const b = await createBackup({ withFiles });
    await storeBackup({ ...b, kind: 'auto', note: withFiles ? 'Tự động (gồm tệp đính kèm)' : 'Tự động (chỉ dữ liệu)' });
    console.log(`[backup] Đã tạo bản sao lưu tự động ${b.filename} (${b.buf.length} byte).`);
  } catch (e) {
    console.error('[backup] Lỗi sao lưu tự động:', e.message);
  } finally {
    running = false;
  }
}

module.exports = { createBackup, readBackup, restoreBackup, storeBackup, maybeAutoBackup, TABLES };
