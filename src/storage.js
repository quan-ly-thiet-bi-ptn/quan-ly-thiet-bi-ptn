// Theo dõi dung lượng CSDL: tệp đính kèm và bản sao lưu đang lưu ngay trong PostgreSQL.
// Gói Neon miễn phí giới hạn khoảng 0,5 GB → đặt STORAGE_LIMIT_MB theo gói đang dùng (mặc định 512).
const db = require('./db');

const WARN = 0.8; // từ 80 % → cảnh báo quản trị viên
const BLOCK = 0.95; // từ 95 % → chặn tải tệp mới
const limitBytes = () => Math.max(1, Number(process.env.STORAGE_LIMIT_MB || 512)) * 1024 * 1024;

let cached = null;
let cachedAt = 0;

async function storageUsage({ fresh = false } = {}) {
  if (!fresh && cached && Date.now() - cachedAt < 5 * 60 * 1000) return cached;
  const r = await db.one(
    `SELECT pg_database_size(current_database())::bigint AS db,
            (SELECT COALESCE(SUM(size), 0) FROM attachments WHERE store = 'db')::bigint AS files,
            (SELECT COUNT(*) FROM attachments WHERE store = 'db')::int AS file_count,
            (SELECT COALESCE(SUM(size), 0) FROM backups)::bigint AS backups,
            (SELECT COUNT(*) FROM backups)::int AS backup_count`);
  const limit = limitBytes();
  const used = Number(r.db);
  const pct = used / limit;
  cached = {
    used, limit, pct,
    files: Number(r.files), fileCount: r.file_count,
    backups: Number(r.backups), backupCount: r.backup_count,
    level: pct >= BLOCK ? 'full' : pct >= WARN ? 'warn' : 'ok',
  };
  cachedAt = Date.now();
  return cached;
}

function invalidate() { cached = null; }

// Middleware đặt sau multer: chặn khi tải thêm sẽ vượt ngưỡng chặn.
async function storageGuard(req, res, next) {
  try {
    const files = req.files || (req.file ? [req.file] : []);
    const incoming = files.reduce((s, f) => s + (f.size || 0), 0);
    if (!incoming) return next();
    if (await require('./filestore').active()) return next(); // tệp sẽ lưu trên Google Drive
    const u = await storageUsage({ fresh: true });
    if (u.used + incoming > u.limit * BLOCK) {
      const err = new Error(`Dung lượng lưu trữ gần đầy (${fmtBytes(u.used)} / ${fmtBytes(u.limit)}). Không thể tải thêm tệp – báo quản trị viên xoá bớt bản sao lưu / tệp cũ hoặc nâng gói lưu trữ.`);
      err.code = 'STORAGE_FULL';
      err.status = 413;
      return next(err);
    }
    invalidate();
    return next();
  } catch (e) {
    return next(e);
  }
}

function fmtBytes(n) {
  const v = Number(n) || 0;
  if (v >= 1024 * 1024 * 1024) return `${(v / 1024 / 1024 / 1024).toFixed(2).replace('.', ',')} GB`;
  if (v >= 1024 * 1024) return `${(v / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB`;
  return `${v} B`;
}

module.exports = { storageUsage, storageGuard, invalidate, fmtBytes, WARN, BLOCK };
