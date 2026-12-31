// F2 – email nhắc việc: tổng hợp thứ Hai và báo ngay. Lỗi gửi thư không bao giờ làm hỏng thao tác của người dùng.
const db = require('./db');
const h = require('./helpers');
const gmail = require('./gmail');
const C = require('./notify-content');
const { getSetting } = require('./settings');
const { audit } = require('./middleware');

const appUrl = (req) => (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || (req ? `${req.protocol}://${req.get('host')}` : '')).replace(/\/$/, '');
const org = async () => (await getSetting('print')).org_line2;

async function putState(key, value) {
  await db.query('INSERT INTO settings (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [key, JSON.stringify(value)]);
}
async function lastResult() {
  const r = await db.one("SELECT value FROM settings WHERE key = 'notify_last'");
  return r ? r.value : null;
}

async function deliver(what, mail, to, req) {
  try {
    await gmail.send({ ...mail, to });
    await putState('notify_last', { at: new Date().toISOString(), what, ok: true, n: to.length });
    await audit(req || {}, 'notify', 'settings', null, `${what} → ${to.length} người nhận`);
  } catch (e) {
    await putState('notify_last', { at: new Date().toISOString(), what, ok: false, error: e.message }).catch(() => {});
    await audit(req || {}, 'notify', 'settings', null, `${what}: KHÔNG gửi được – ${e.message}`);
    throw e;
  }
}

async function digest(req) {
  const [equipment, issues, cals, checks] = await Promise.all([
    db.many(`SELECT * FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`),
    db.many(`SELECT m.title, m.status, m.reported_date, e.code, e.name FROM maintenance m JOIN equipment e ON e.id = m.equipment_id
             WHERE m.status <> 'done' AND m.kind <> 'preventive' ORDER BY m.reported_date, m.id`),
    db.many(`SELECT c.performed_date AS date, e.code, e.name FROM calibrations c JOIN equipment e ON e.id = c.equipment_id
             WHERE c.approved_at IS NULL AND c.type <> 'intermediate_check' ORDER BY c.performed_date, c.id`),
    db.many(`SELECT to_char(k.performed_at AT TIME ZONE '${h.TZ}', 'YYYY-MM-DD') AS date, e.code, e.name, k.followup, k.decision, k.result,
               (k.low_tur_approved_at IS NULL AND EXISTS (SELECT 1 FROM check_values v WHERE v.check_id = k.id AND (v.params->'errors')::text LIKE '%TUR < 2 – chặn%')) AS low_tur
             FROM checks k JOIN equipment e ON e.id = k.equipment_id WHERE k.result = 'inconclusive' AND k.decision IS NULL AND k.qc_grade IS NULL ORDER BY k.performed_at`),
  ]);
  const [qc, care, mooney, p0] = await Promise.all([require('./qc').overview(), require('./care').overview(), require('./mooney-store').overview(), require('./p0-store').overview()]);
  const pending = [
    ...cals.map((c) => ({ ...c, what: 'Đánh giá hiệu chuẩn' })),
    ...checks.filter((k) => k.low_tur || k.followup === 'manager_decision').map((k) => ({ ...k, what: k.low_tur ? 'Kiểm tra: phê duyệt TUR < 2' : 'Kiểm tra: chờ Trưởng phòng quyết định' })),
    ...p0.trends.map((t) => ({ what: t.text, code: t.code, name: '', date: '' })),
    ...[...qc.todo, ...mooney.todo, ...p0.todo].map((t) => ({ what: `${t.what} (${t.who})`, code: t.code, name: t.name, date: '' })),
  ];
  return C.buildDigest({ today: h.todayVN(), equipment, issues, pending, care: care.late, url: appUrl(req), org: await org() });
}

// Mỗi tuần chỉ gửi 1 lần dù được gọi nhiều lần. Trả: sent | already_sent | disabled | not_connected | no_recipients | failed.
async function sendWeekly(req) {
  const s = await getSetting('notify');
  if (!s.weekly) return 'disabled';
  if (!(await gmail.status()).connected) return 'not_connected';
  if (!s.recipients.length) return 'no_recipients';
  const key = `notify_week:${C.mondayOf(h.todayVN())}`;
  // Giữ chỗ trước khi gửi; chỗ giữ dở quá 10 phút (máy chủ tắt giữa chừng) thì cho gửi lại.
  const got = await db.one(
    `INSERT INTO settings (key, value, updated_at) VALUES ($1, '{"state":"sending"}', now())
     ON CONFLICT (key) DO UPDATE SET updated_at = now() WHERE settings.value->>'state' = 'sending' AND settings.updated_at < now() - interval '10 minutes' RETURNING key`, [key]);
  if (!got) return 'already_sent';
  try {
    await deliver('Email tổng hợp tuần', await digest(req), s.recipients);
  } catch (e) {
    console.error('[notify]', e.message);
    await db.query('DELETE FROM settings WHERE key = $1', [key]).catch(() => {});
    return 'failed';
  }
  await putState(key, { state: 'sent' });
  await db.query("DELETE FROM settings WHERE key LIKE 'notify_week:%' AND key < $1", [key]);
  return 'sent';
}

// Dự phòng khi lịch bên ngoài không chạy: máy chủ đang thức vào thứ Hai / thứ Ba, sau 8 giờ, mà tuần này chưa gửi.
async function tick() {
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: h.TZ, weekday: 'short', hour: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
    if (['Mon', 'Tue'].includes(p.weekday) && Number(p.hour) >= 8) {
      const l = await lastResult();
      if (l && !l.ok && Date.now() - Date.parse(l.at) < 6 * 36e5) return; // vừa lỗi: chờ 6 giờ mới tự thử lại
      await sendWeekly();
    }
  } catch (e) { console.error('[notify]', e.message); }
}

async function sendTest(req) {
  const s = await getSetting('notify');
  if (!s.recipients.length) throw new Error('Chưa có địa chỉ người nhận.');
  const d = await digest(req);
  await deliver('Email gửi thử', { ...d, subject: `[THỬ] ${d.subject}` }, s.recipients, req);
  return s.recipients.length;
}

// Báo ngay – chạy nền, không chờ, không ném lỗi.
// extra: thêm người nhận ngoài danh sách chung (async () => [địa chỉ]).
function alertLater(req, what, load, extra = null) {
  const url = appUrl(req);
  const user = req.user;
  (async () => {
    const s = await getSetting('notify');
    if (!s.instant) return;
    const to = [...new Set([...s.recipients, ...(extra ? await extra() : [])].map((x) => String(x).trim().toLowerCase()))].filter(Boolean);
    if (!to.length || !(await gmail.status()).connected) return;
    const d = await load(url);
    if (d) await deliver(`${what} ${d.code}`, C.buildAlert({ ...d, org: await org() }), to, { user });
  })().catch((e) => console.error('[notify]', e.message));
}

const incident = (req, id) => alertLater(req, 'Email báo hư', async (url) => {
  const m = await db.one(`SELECT m.title, m.description, m.reported_date, m.equipment_id, e.code, e.name, e.location, u.full_name AS by FROM maintenance m
    JOIN equipment e ON e.id = m.equipment_id LEFT JOIN users u ON u.id = COALESCE(m.reported_by, m.created_by) WHERE m.id = $1 AND m.status <> 'done'`, [id]);
  return m && { kind: 'incident', ...m, date: h.fmtDate(m.reported_date), detail: [m.title, m.description].filter(Boolean).join(' – ').slice(0, 800), url: `${url}/equipment/${m.equipment_id}?tab=maintenance` };
});

const checkFail = (req, id) => alertLater(req, 'Email kiểm tra Không đạt', async (url) => {
  const k = await db.one(`SELECT k.performed_at, k.result, k.notes, e.code, e.name, e.location, u.full_name AS by,
      (SELECT string_agg(v.name, ', ' ORDER BY v.seq) FROM check_values v WHERE v.check_id = k.id AND (v.verdict = 'fail' OR (v.verdict IS NULL AND v.ok = FALSE))) AS bad
    FROM checks k JOIN equipment e ON e.id = k.equipment_id LEFT JOIN users u ON u.id = k.performed_by WHERE k.id = $1`, [id]);
  return k && k.result === 'fail' ? { kind: 'check_fail', ...k, date: h.fmtDateTime(k.performed_at), detail: k.bad || k.notes, url: `${url}/checks/${id}` } : null;
});

// Máy P0: căn "Trước" Không đạt → báo PT.TB trong ngày để đánh giá ảnh hưởng.
const gaugeFail = (req, id) => alertLater(req, 'Email căn chuẩn Không đạt', async (url) => {
  const c = await db.one('SELECT c.check_date, c.before, c.after, c.result, e.code, e.name, e.location, u.full_name AS by FROM p0_gauge_checks c JOIN equipment e ON e.id = c.equipment_id LEFT JOIN users u ON u.id = c.user_id WHERE c.id = $1', [id]);
  return c && { kind: c.result === 'fail' ? 'gauge_stop' : 'gauge_before', ...c, date: h.fmtDate(c.check_date), detail: `Căn chuẩn độ dày, trước hiệu chuẩn khe hở: ${c.before.why.join('; ')}${c.after ? `. Sau hiệu chuẩn: ${c.result === 'pass' ? 'Đạt' : `Không đạt (${c.after.why.join('; ')})`}` : ''}`, url: `${url}/p0/gauge/${id}` };
});

// Môi trường Không đạt → danh sách nhận chung và email của PT.KT, PT.CL.
const envFail = (req, id) => alertLater(req, 'Email môi trường Không đạt', async (url) => {
  const ES = require('./env-store'), E = require('./env'), r = await ES.reading(id), a = r && await ES.area(r.area_id);
  if (!r || r.grade !== 'fail') return null;
  const v = (k, x, y, u) => (x === null ? null : `${k}: đọc ${h.fmtNum(x)}, thực ${h.fmtNum(y)} ${u} (${E.GRADE[r[k === 'Nhiệt độ' ? 'temp_grade' : 'rh_grade']]})`);
  return { kind: 'env_fail', heading: `Môi trường KHÔNG ĐẠT: ${a.name}`, code: a.code, name: a.name, labels: { item: 'Khu vực', date: 'Thời gian đo', by: 'Người đo', detail: 'Kết quả' }, date: `${h.fmtDate(r.date)} ${r.time}`, by: r.by,
    detail: [v('Nhiệt độ', r.temp_read, r.temp_true, '°C'), v('Độ ẩm', r.rh_read, r.rh_true, '%RH'), `Đã làm: ${r.action_taken}`].filter(Boolean).join('; '), note: 'PT.KT xem xét ảnh hưởng đến các kết quả thử nghiệm thực hiện trong thời gian môi trường không đạt (TT 14 mục 5.4.4).', url: `${url}/env/${a.id}` };
}, async () => { const l = await require('./env-store').leads(); return [...l.kt, ...l.cl].map((u) => u.email).filter((e) => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e || '')); });
module.exports = { envFail, gaugeFail, sendWeekly, sendTest, digest, tick, incident, checkFail, lastResult };
