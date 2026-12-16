// Nơi lưu nội dung tệp đính kèm:
//  - 'db'     : cột attachments.data trong PostgreSQL (mặc định, như trước đây)
//  - 'gdrive' : Google Drive của tài khoản riêng cho phần mềm (attachments.ext_id = mã tệp trên Drive)
// Kết nối Drive bằng OAuth (phạm vi drive.file: phần mềm chỉ thấy các tệp do chính nó tạo).
// Cần biến môi trường GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET; quản trị viên bấm "Kết nối" ở trang Cấu hình.
const db = require('./db');

const api = {
  oauth: 'https://oauth2.googleapis.com/token',
  auth: 'https://accounts.google.com/o/oauth2/v2/auth',
  drive: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
};
// Chỉ dùng khi chạy thử với máy chủ Google giả lập.
if (process.env.GOOGLE_API_TEST_BASE) {
  const b = process.env.GOOGLE_API_TEST_BASE.replace(/\/$/, '');
  Object.assign(api, { oauth: b + '/token', auth: b + '/auth', drive: b + '/drive', upload: b + '/upload' });
}
const SCOPES = 'https://www.googleapis.com/auth/drive.file openid email';
const FOLDER_NAME = 'QLTB-PTN – Tệp đính kèm';

const configured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);

let conn; // cache: { refresh_token, folder_id, email, connected_at } | null
let token = null; // { value, exp }

async function getConn() {
  if (conn !== undefined) return conn;
  const r = await db.one("SELECT value FROM secrets WHERE key = 'gdrive'");
  conn = r ? r.value : null;
  return conn;
}
async function saveConn(v) {
  if (v) {
    await db.query(
      `INSERT INTO secrets (key, value, updated_at) VALUES ('gdrive', $1, now())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(v)]);
  } else {
    await db.query("DELETE FROM secrets WHERE key = 'gdrive'");
  }
  conn = v || null;
  token = null;
}
async function active() {
  if (!configured()) return false;
  const c = await getConn();
  return !!(c && c.refresh_token && c.folder_id);
}

function driveError(what, status, body) {
  let msg = body;
  try { const j = JSON.parse(body); msg = (j.error && (j.error.message || j.error_description || j.error)) || j.error_description || body; } catch { /* giữ nguyên */ }
  const err = new Error(status === 404 ? 'Không tìm thấy tệp trên Google Drive (có thể đã bị xoá trực tiếp trên Drive).' : `Google Drive – ${what} lỗi (${status}): ${String(msg).slice(0, 200)}`);
  err.status = status === 404 ? 404 : 502;
  err.code = 'FILE_STORE';
  err.driveStatus = status;
  return err;
}

async function postForm(url, params) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });
  const text = await r.text();
  if (!r.ok) throw driveError('xác thực', r.status, text);
  return JSON.parse(text);
}

async function accessToken() {
  if (token && token.exp > Date.now() + 60000) return token.value;
  const c = await getConn();
  if (!c) throw new Error('Chưa kết nối Google Drive.');
  const j = await postForm(api.oauth, {
    client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
    refresh_token: c.refresh_token, grant_type: 'refresh_token',
  });
  token = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  return token.value;
}

async function call(what, url, opts = {}) {
  const t = await accessToken();
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${t}` } });
  if (!r.ok) throw driveError(what, r.status, await r.text());
  return r;
}

// ---- OAuth: trang đồng ý của Google → callback đổi mã lấy refresh_token ----
function authUrl(redirectUri, state) {
  const q = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code',
    scope: SCOPES, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state,
  });
  return `${api.auth}?${q}`;
}

async function finishAuth(code, redirectUri) {
  const j = await postForm(api.oauth, {
    code, client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri, grant_type: 'authorization_code',
  });
  if (!j.refresh_token) throw new Error('Google không trả về khoá dài hạn (refresh token). Hãy thử kết nối lại.');
  let email = null;
  try { email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString('utf8')).email || null; } catch { /* không bắt buộc */ }
  const old = await getConn();
  await saveConn({ refresh_token: j.refresh_token, email, folder_id: null, connected_at: new Date().toISOString() });
  token = { value: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
  // Dùng lại thư mục cũ nếu kết nối lại đúng tài khoản; nếu không thì tạo thư mục mới.
  let folderId = null;
  if (old && old.folder_id && old.email === email) {
    try {
      const r = await call('kiểm tra thư mục', `${api.drive}/files/${encodeURIComponent(old.folder_id)}?fields=id,trashed`);
      const f = await r.json();
      if (!f.trashed) folderId = f.id;
    } catch { /* tạo mới */ }
  }
  if (!folderId) {
    const r = await call('tạo thư mục', `${api.drive}/files?fields=id`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
    });
    folderId = (await r.json()).id;
  }
  await saveConn({ ...(await getConn()), folder_id: folderId });
  return { email, folderId };
}

async function disconnect() {
  const c = await getConn();
  if (c && c.refresh_token) {
    // Thu hồi quyền phía Google (không bắt buộc thành công). Tệp trên Drive vẫn giữ nguyên.
    fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(c.refresh_token)}`, { method: 'POST' }).catch(() => {});
  }
  // Giữ lại tài khoản + thư mục để kết nối lại đúng tài khoản thì dùng tiếp thư mục cũ.
  await saveConn(c && c.folder_id ? { email: c.email, folder_id: c.folder_id, refresh_token: null } : null);
}

// ---- Tệp ----
async function driveUpload({ name, mime, buffer }) {
  const c = await getConn();
  const boundary = `qltb${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  const meta = JSON.stringify({ name, parents: [c.folder_id] });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
    Buffer.from(buffer),
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const r = await call('tải tệp lên', `${api.upload}/files?uploadType=multipart&fields=id`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  return (await r.json()).id;
}

// Lưu nội dung tệp: trả về các cột cần ghi vào bảng attachments.
// Drive lỗi → lưu tạm trong CSDL để không mất tệp người dùng vừa tải.
async function put({ name, mime, buffer }) {
  if (await active()) {
    try {
      const id = await driveUpload({ name, mime, buffer });
      return { store: 'gdrive', ext_id: id, data: null };
    } catch (e) {
      console.error('[gdrive] Không tải lên được, lưu tạm trong CSDL:', e.message);
    }
  }
  return { store: 'db', ext_id: null, data: buffer };
}

// Đọc nội dung tệp từ 1 dòng attachments (cần các cột store, ext_id, data).
async function read(row) {
  if (row.store === 'gdrive') {
    if (!(await active())) throw Object.assign(new Error('Tệp lưu trên Google Drive nhưng phần mềm chưa kết nối Drive. Báo quản trị viên kết nối lại ở trang Cấu hình.'), { status: 503, code: 'FILE_STORE' });
    const r = await call('đọc tệp', `${api.drive}/files/${encodeURIComponent(row.ext_id)}?alt=media`);
    return Buffer.from(await r.arrayBuffer());
  }
  return Buffer.from(row.data);
}

// Xoá tệp: chuyển vào Thùng rác của Drive (khôi phục được trong 30 ngày).
async function remove(row) {
  if (row.store !== 'gdrive' || !row.ext_id || !(await active())) return;
  try {
    await call('xoá tệp', `${api.drive}/files/${encodeURIComponent(row.ext_id)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }),
    });
  } catch (e) {
    console.error('[gdrive] Không chuyển được tệp vào thùng rác:', e.message);
  }
}

// Chuyển các tệp đang lưu trong CSDL sang Drive (từng đợt, tối đa maxMs mili giây).
async function migrateToDrive({ maxMs = 20000 } = {}) {
  if (!(await active())) throw new Error('Chưa kết nối Google Drive.');
  const start = Date.now();
  let moved = 0;
  for (;;) {
    if (Date.now() - start > maxMs) break;
    const a = await db.one("SELECT id, filename, mime, data FROM attachments WHERE store = 'db' ORDER BY id LIMIT 1");
    if (!a) break;
    const id = await driveUpload({ name: a.filename, mime: a.mime, buffer: Buffer.from(a.data) });
    await db.query("UPDATE attachments SET store = 'gdrive', ext_id = $2, data = NULL WHERE id = $1 AND store = 'db'", [a.id, id]);
    moved += 1;
  }
  const left = await db.one("SELECT COUNT(*)::int AS n FROM attachments WHERE store = 'db'");
  return { moved, left: left.n };
}

async function status() {
  const c = configured() ? await getConn() : null;
  const r = await db.one(
    `SELECT COUNT(*) FILTER (WHERE store = 'db')::int AS db_n, COALESCE(SUM(size) FILTER (WHERE store = 'db'), 0)::bigint AS db_b,
            COUNT(*) FILTER (WHERE store = 'gdrive')::int AS gd_n, COALESCE(SUM(size) FILTER (WHERE store = 'gdrive'), 0)::bigint AS gd_b
     FROM attachments`);
  return {
    configured: configured(), connected: !!(c && c.refresh_token && c.folder_id), email: c && c.email, folderId: c && c.folder_id,
    connectedAt: c && c.connected_at,
    dbFiles: r.db_n, dbBytes: Number(r.db_b), driveFiles: r.gd_n, driveBytes: Number(r.gd_b),
  };
}

module.exports = { api, configured, active, authUrl, finishAuth, disconnect, put, read, remove, migrateToDrive, status, _reset: () => { conn = undefined; token = null; } };
