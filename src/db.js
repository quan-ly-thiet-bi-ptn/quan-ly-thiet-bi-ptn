// Lớp truy cập CSDL.
// - Có DATABASE_URL (Neon / PostgreSQL thật): dùng driver `pg`.
// - Không có DATABASE_URL (chạy thử trên máy): dùng PGlite (PostgreSQL chạy trong Node), lưu ở ./data/pglite.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
let impl = null;

// Trả DATE dạng chuỗi 'YYYY-MM-DD' (tránh lệch múi giờ), NUMERIC/BIGINT dạng number.
const toNum = (v) => (v === null || v === undefined ? null : Number(v));

async function init() {
  if (process.env.DATABASE_URL) {
    const { Pool, types } = require('pg');
    types.setTypeParser(1082, (v) => v);
    types.setTypeParser(1700, toNum);
    types.setTypeParser(20, toNum);
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DB_POOL_MAX || 5),
      idleTimeoutMillis: 30000,
    });
    pool.on('error', (err) => console.error('[db] lỗi kết nối nền:', err.message));
    impl = { kind: 'postgres', query: (text, params) => pool.query(text, params), exec: (text) => pool.query(text), end: () => pool.end() };
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = path.join(ROOT, 'data', 'pglite');
    fs.mkdirSync(dir, { recursive: true });
    const pg = new PGlite(dir, { parsers: { 1082: (v) => v, 1700: toNum, 20: toNum } });
    await pg.waitReady;
    impl = { kind: 'pglite', query: (text, params) => pg.query(text, params), exec: (text) => pg.exec(text), end: () => pg.close() };
    console.log('[db] Không có DATABASE_URL → dùng PGlite cục bộ tại', dir);
  }
  await impl.exec(fs.readFileSync(path.join(ROOT, 'db', 'schema.sql'), 'utf8'));
}

async function query(text, params = []) {
  return impl.query(text, params);
}

async function one(text, params = []) {
  const r = await impl.query(text, params);
  return r.rows[0] || null;
}

async function many(text, params = []) {
  const r = await impl.query(text, params);
  return r.rows;
}

module.exports = { init, query, one, many, end: () => impl && impl.end(), kind: () => impl && impl.kind };
