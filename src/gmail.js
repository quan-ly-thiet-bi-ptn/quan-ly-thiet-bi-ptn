// F2 – gửi thư qua Gmail API bằng hộp thư riêng của phần mềm (quyền gmail.send: chỉ gửi, không đọc được thư).
// Khoá lưu riêng trong bảng secrets (key 'gmail'), độc lập với kết nối Google Drive.
const db = require('./db');
const { buildMime } = require('./notify-content');

const SCOPE = 'https://www.googleapis.com/auth/gmail.send';
const api = { oauth: 'https://oauth2.googleapis.com/token', auth: 'https://accounts.google.com/o/oauth2/v2/auth', send: 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send' };
if (process.env.GOOGLE_API_TEST_BASE) { // chỉ dùng khi chạy thử với máy chủ Google giả lập
  const b = process.env.GOOGLE_API_TEST_BASE.replace(/\/$/, '');
  Object.assign(api, { oauth: b + '/token', auth: b + '/auth', send: b + '/gmail/send' });
}
const configured = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
const cred = () => ({ client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET });

async function getConn() {
  const r = await db.one("SELECT value FROM secrets WHERE key = 'gmail'");
  return r ? r.value : null;
}
async function status() {
  const c = configured() ? await getConn() : null;
  return { configured: configured(), connected: !!(c && c.refresh_token), email: c && c.email, connectedAt: c && c.connected_at };
}

async function request(what, url, opts) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(20000) });
  const body = await r.text();
  if (r.ok) return JSON.parse(body);
  let msg = body;
  try { const j = JSON.parse(body); msg = (j.error && j.error.message) || j.error_description || j.error || body; } catch { /* giữ nguyên */ }
  if (/invalid_grant/.test(body)) msg = 'quyền gửi thư đã hết hiệu lực hoặc bị thu hồi – bấm Kết nối Gmail lại ở trang Cấu hình';
  else if (/has not been used in project|SERVICE_DISABLED|accessNotConfigured/.test(body)) msg = 'chưa bật Gmail API trong Google Cloud';
  throw new Error(`Gmail – ${what} lỗi (${r.status}): ${String(msg).slice(0, 200)}`);
}
const form = (params) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params) });

const authUrl = (redirectUri, state) => `${api.auth}?${new URLSearchParams({
  client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: `${SCOPE} openid email`, access_type: 'offline', prompt: 'consent', state,
})}`;

async function finishAuth(code, redirectUri) {
  const j = await request('xác thực', api.oauth, form({ ...cred(), code, redirect_uri: redirectUri, grant_type: 'authorization_code' }));
  if (!String(j.scope || '').split(' ').includes(SCOPE)) throw new Error('Chưa đánh dấu quyền “Gửi email” trên trang của Google. Hãy kết nối lại và chọn quyền này.');
  if (!j.refresh_token) throw new Error('Google không trả về khoá dài hạn. Hãy thử kết nối lại.');
  let email = null;
  try { email = JSON.parse(Buffer.from(String(j.id_token).split('.')[1], 'base64url').toString('utf8')).email || null; } catch { /* không bắt buộc */ }
  await db.query(`INSERT INTO secrets (key, value, updated_at) VALUES ('gmail', $1, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [JSON.stringify({ refresh_token: j.refresh_token, email, connected_at: new Date().toISOString() })]);
  return { email };
}

// Chỉ xoá khoá phía phần mềm. KHÔNG gọi thu hồi của Google: lệnh đó thu hồi luôn quyền Drive đang lưu tệp đính kèm.
const disconnect = () => db.query("DELETE FROM secrets WHERE key = 'gmail'");

async function send({ to, subject, html, text }) {
  const c = configured() ? await getConn() : null;
  if (!c || !c.refresh_token) throw new Error('Chưa kết nối Gmail.');
  const t = await request('xác thực', api.oauth, form({ ...cred(), refresh_token: c.refresh_token, grant_type: 'refresh_token' }));
  const raw = Buffer.from(buildMime({ from: c.email, to, subject, html, text }), 'utf8').toString('base64url');
  return request('gửi thư', api.send, { method: 'POST', headers: { Authorization: `Bearer ${t.access_token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ raw }) });
}

module.exports = { configured, status, authUrl, finishAuth, disconnect, send };
