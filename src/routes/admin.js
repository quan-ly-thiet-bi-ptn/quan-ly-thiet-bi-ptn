// Quản trị: sao lưu / khôi phục dữ liệu, cấu hình trang tra cứu QR.
const express = require('express');
const multer = require('multer');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const crypto = require('crypto');
const backup = require('../backup');
const filestore = require('../filestore');
const gmail = require('../gmail');
const notify = require('../notify');
const { parseRecipients, MAX_RECIPIENTS } = require('../notify-content');
const { getSetting, setSetting, PUBLIC_FIELDS } = require('../settings');

const router = express.Router();
const admin = requirePerm('users.manage');

const zipUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Number(process.env.RESTORE_MAX_MB || 150) * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => {
    if (/\.zip$/i.test(file.originalname)) return cb(null, true);
    cb(Object.assign(new Error('Chỉ chấp nhận tệp sao lưu .zip.'), { code: 'BAD_FILE_TYPE', status: 400 }));
  },
});

const sendZip = (res, filename, buf) => {
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
};

// ---------- Sao lưu ----------
router.get('/backups', admin, async (req, res) => {
  const [list, stats] = await Promise.all([
    db.many(`SELECT b.id, b.kind, b.filename, b.size, b.note, b.created_at, u.full_name AS created_by_name
             FROM backups b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.created_at DESC`),
    db.one(`SELECT (SELECT COUNT(*) FROM equipment) AS equipment, (SELECT COUNT(*) FROM calibrations) AS calibrations,
              (SELECT COUNT(*) FROM maintenance) AS maintenance, (SELECT COUNT(*) FROM usage_logs) AS usage,
              (SELECT COUNT(*) FROM attachments) AS files, (SELECT COALESCE(SUM(size), 0) FROM attachments) AS file_bytes`),
  ]);
  const storage = await require('../storage').storageUsage({ fresh: true });
  res.render('admin/backups', { title: 'Sao lưu dữ liệu', list, stats, storage, fmtBytes: require('../storage').fmtBytes, baseUrl: (process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '') });
});

router.post('/backups/download', admin, async (req, res) => {
  const withFiles = req.body.with_files !== '0';
  const b = await backup.createBackup({ withFiles, driveFiles: true });
  await audit(req, 'download', 'backup', null, `${b.filename} – ${b.manifest.counts.equipment || 0} thiết bị, ${b.manifest.attachment_files} tệp`);
  sendZip(res, b.filename, b.buf);
});

router.post('/backups/now', admin, async (req, res) => {
  const b = await backup.createBackup({ withFiles: true });
  await backup.storeBackup({ ...b, kind: 'manual', note: 'Tạo thủ công', userId: req.user.id });
  await audit(req, 'backup', 'backup', null, b.filename);
  flash(req, 'success', `Đã tạo bản sao lưu ${b.filename} trên máy chủ.`);
  res.redirect('/backups');
});

router.get('/backups/:id/download', admin, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const b = await db.one('SELECT filename, data FROM backups WHERE id = $1', [req.params.id]);
  if (!b) return next();
  await audit(req, 'download', 'backup', Number(req.params.id), b.filename);
  sendZip(res, b.filename, Buffer.from(b.data));
});

router.post('/backups/:id/delete', admin, async (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const b = await db.one('SELECT id, filename FROM backups WHERE id = $1', [req.params.id]);
  if (!b) return next();
  await db.query('DELETE FROM backups WHERE id = $1', [b.id]);
  await audit(req, 'delete', 'backup', b.id, b.filename);
  flash(req, 'success', `Đã xoá bản sao lưu ${b.filename}.`);
  res.redirect('/backups');
});

router.post('/backups/restore', admin, zipUpload.single('file'), csrfAfterUpload, async (req, res) => {
  if (!req.file) {
    flash(req, 'error', 'Chưa chọn tệp sao lưu.');
    return res.redirect('/backups');
  }
  if (String(req.body.confirm || '').trim().toUpperCase() !== 'KHOI PHUC') {
    flash(req, 'error', 'Vui lòng gõ đúng KHOI PHUC để xác nhận.');
    return res.redirect('/backups');
  }
  let info;
  try {
    info = backup.readBackup(req.file.buffer).manifest;
  } catch (e) {
    flash(req, 'error', e.message);
    return res.redirect('/backups');
  }
  // Lưu bản hiện tại trước khi ghi đè để có thể quay lại.
  const pre = await backup.createBackup({ withFiles: true });
  await backup.storeBackup({ ...pre, kind: 'pre_restore', note: `Trước khi khôi phục từ ${req.file.originalname}`, userId: req.user.id });
  const who = req.user.full_name;
  let result;
  try {
    result = await backup.restoreBackup(req.file.buffer);
  } catch (e) {
    console.error('[restore]', e);
    flash(req, 'error', `Khôi phục thất bại, dữ liệu hiện tại giữ nguyên. Chi tiết: ${e.message}`);
    return res.redirect('/backups');
  }
  // Phiên đăng nhập đã bị xoá khi khôi phục → ghi nhật ký không gắn người dùng.
  await db.query('INSERT INTO audit_log (user_id, action, entity, details) VALUES (NULL, $1, $2, $3)', [
    'restore', 'backup',
    `${who} khôi phục từ ${req.file.originalname} (tạo lúc ${h.fmtDateTime(info.created_at)}): ${result.restored.equipment} thiết bị, ${result.restored.attachments} tệp. Bản trước khi khôi phục: ${pre.filename}`,
  ]).catch((e) => console.error('[audit]', e.message));
  req.session.destroy(() => {
    res.clearCookie('ptn.sid');
    res.redirect('/login?restored=1');
  });
});

// ---------- Cấu hình trang tra cứu QR ----------
// D7.1: quy tắc mẫu QC. [khoá, nhãn, nhỏ nhất, lớn nhất, cho số lẻ, ghi chú]
const QC_FIELDS = [
  ['init_n', 'Số kết quả ban đầu để lập giới hạn', 5, 30], ['sigma_n', 'Số ngày có kết quả để tính σ chính thức', 10, 100],
  ['warn_k', 'Giới hạn cảnh báo: số lần σ', 1, 5, true], ['action_k', 'Giới hạn hành động: số lần σ', 1, 6, true],
  ['run_n', 'Số điểm liên tiếp cùng phía CL', 5, 15], ['extra_n', 'Số mẫu đo thêm khi C', 1, 5],
  ['lot_months', 'Hạn dùng lô QC mặc định (tháng)', 1, 36], ['review_months', 'Nhắc xem xét lại σ (tháng)', 1, 36],
  ['expire_days', 'Nhắc trước khi lô hết hạn (ngày)', 1, 180], ['en_days', 'Khi duyệt giới hạn: cần En ≤ 1 trong (ngày)', 1, 90, false, 'Số ngày tối đa từ lần đo mẫu chuẩn đạt gần nhất đến ngày duyệt giới hạn lô QC (mẫu chuẩn đo 1 lần/tháng).'],
];
router.post('/settings/qc', admin, async (req, res) => {
  const old = await getSetting('qc_rules');
  const v = {}, bad = [];
  for (const [k, label, lo, hi, dec] of QC_FIELDS) {
    const x = Number(String(req.body[k] ?? '').trim().replace(',', '.') || NaN);
    if (!(x >= lo && x <= hi) || (!dec && !Number.isInteger(x))) bad.push(`${label} (${lo} – ${hi})`); else v[k] = x;
  }
  if (!bad.length && v.action_k <= v.warn_k) bad.push('Giới hạn hành động phải lớn hơn giới hạn cảnh báo');
  if (bad.length) { flash(req, 'error', `Chưa lưu. Kiểm tra lại: ${bad.join('; ')}.`); return res.redirect('/settings#qc'); }
  await setSetting('qc_rules', v);
  const diff = QC_FIELDS.filter(([k]) => old[k] !== v[k]).map(([k, label]) => `${label}: ${old[k]} → ${v[k]}`);
  await audit(req, 'update', 'settings', null, `Quy tắc mẫu QC: ${diff.join('; ') || '(không đổi)'}`);
  flash(req, 'success', 'Đã lưu quy tắc mẫu QC.');
  res.redirect('/settings#qc');
});

// D7.3: lịch làm việc, giờ nhắc, ngày nghỉ lễ.
router.post('/settings/calendar', admin, async (req, res) => {
  const { parseHolidays } = require('../maint-tasks');
  const workdays = [...new Set(h.arr(req.body.workdays).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
  const late = h.intOrNull(req.body.late_hour), back = h.intOrNull(req.body.lookback_days), hol = parseHolidays(req.body.holidays), bad = [];
  if (!workdays.length) bad.push('chọn ít nhất 1 ngày làm việc');
  if (late === null || late < 0 || late > 23) bad.push('giờ báo quá hạn 0 – 23');
  if (back === null || back < 1 || back > 31) bad.push('số ngày ghi bù 1 – 31');
  if (hol.bad.length) bad.push(`ngày nghỉ không hợp lệ: ${hol.bad.slice(0, 3).join(', ')}`);
  if (bad.length) { flash(req, 'error', `Chưa lưu. Kiểm tra lại: ${bad.join('; ')}.`); return res.redirect('/settings#calendar'); }
  await setSetting('work_calendar', { workdays, late_hour: late, lookback_days: back, holidays: hol.list });
  await audit(req, 'update', 'settings', null, `Lịch làm việc: ${workdays.map((d) => (d ? `T${d + 1}` : 'CN')).join(', ')}; quá hạn sau ${late}:00; ghi bù ${back} ngày; nghỉ lễ: ${hol.list.map((x) => `${h.fmtDate(x.from)}–${h.fmtDate(x.to)}`).join(', ') || 'không'}`.slice(0, 2000));
  flash(req, 'success', 'Đã lưu lịch làm việc.');
  res.redirect('/settings#calendar');
});

// D7.5, D7.6: g, hệ số MU, điểm 0, thời gian và giới hạn nhiệt độ mâm.
const MOONEY_FIELDS = require('../mooney').FIELDS;
// Máy P0/PRI: giới hạn (settings.p0_rules) và U_PTN của mẫu chuẩn (áp cho mọi máy trong nhóm).
const P0 = require('../p0');
router.post('/settings/p0', admin, async (req, res) => {
  const old = await getSetting('p0_rules'), v = {}, bad = [], read = (k) => Number(String(req.body[k] ?? '').trim().replace(',', '.') || NaN), u = read('u_lab');
  for (const [k, label, lo, hi, int] of P0.FIELDS) { const x = read(k); if (!(x >= lo && x <= hi) || (int && !Number.isInteger(x))) bad.push(`${label} (${h.fmtNum(lo)} – ${h.fmtNum(hi)})`); else v[k] = x; }
  if (!(u > 0 && u <= 20)) bad.push('U_PTN (lớn hơn 0, tối đa 20)');
  if (bad.length) { flash(req, 'error', `Chưa lưu. Kiểm tra lại: ${bad.join('; ')}.`); return res.redirect('/settings#p0'); }
  const items = (await p0UItems()).filter((i) => i.u_lab !== u);
  await setSetting('p0_rules', v);
  if (items.length) await db.query('UPDATE equipment_check_items SET u_lab = $2, updated_at = now() WHERE id = ANY($1::int[])', [items.map((i) => i.id), u]);
  const ch = [...P0.FIELDS.filter(([k]) => old[k] !== v[k]).map(([k, label]) => `${label}: ${h.fmtNum(old[k])} → ${h.fmtNum(v[k])}`), ...(items.length ? [`U_PTN: ${items.map((i) => `${i.code} ${i.u_lab === null ? '(trống)' : h.fmtNum(i.u_lab)}`).join(', ')} → ${h.fmtNum(u)} P0`] : [])];
  await audit(req, 'update', 'settings', null, `Quy tắc máy P0/PRI: ${ch.join('; ') || '(không đổi)'}`.slice(0, 2000));
  flash(req, 'success', 'Đã lưu quy tắc máy P0/PRI. Áp dụng cho kết quả ghi sau đó.');
  res.redirect('/settings#p0');
});
const p0UItems = async () => (await db.many(`SELECT i.id, i.u_lab, e.code FROM equipment_check_items i JOIN equipment e ON e.id = i.equipment_id WHERE i.method = 'en' AND i.active AND e.status <> 'retired' AND ${P0.SQL_P0('e')} ORDER BY ${h.eqOrder('e')}`)).map((i) => ({ ...i, u_lab: i.u_lab === null ? null : Number(i.u_lab) }));
router.post('/settings/mooney', admin, async (req, res) => {
  const old = await getSetting('mooney_rules'), v = {}, bad = [];
  for (const [k, label, lo, hi, int] of MOONEY_FIELDS) {
    const x = Number(String(req.body[k] ?? '').trim().replace(',', '.') || NaN);
    if (!(x >= lo && x <= hi) || (int && !Number.isInteger(x))) bad.push(`${label} (${lo} – ${hi})`); else v[k] = x;
  }
  if (!bad.length && v.temp_minutes % v.temp_step !== 0) bad.push('Thời gian theo dõi phải chia hết cho khoảng cách giữa 2 lần đọc');
  if (bad.length) { flash(req, 'error', `Chưa lưu. Kiểm tra lại: ${bad.join('; ')}.`); return res.redirect('/settings#mooney'); }
  await setSetting('mooney_rules', v);
  await audit(req, 'update', 'settings', null, `Quy tắc máy Mooney: ${MOONEY_FIELDS.filter(([k]) => old[k] !== v[k]).map(([k, label]) => `${label}: ${old[k]} → ${v[k]}`).join('; ') || '(không đổi)'}`.slice(0, 2000));
  flash(req, 'success', 'Đã lưu quy tắc máy Mooney.');
  res.redirect('/settings#mooney');
});

router.get('/settings', admin, async (req, res) => {
  const gd = await filestore.status();
  const [nt, gm, nl] = await Promise.all([getSetting('notify'), gmail.status(), notify.lastResult()]);
  res.render('admin/settings', { wc: await getSetting('work_calendar'), qr: await getSetting('qc_rules'), QC_FIELDS, mr: await getSetting('mooney_rules'), MOONEY_FIELDS, p0r: await getSetting('p0_rules'), P0_FIELDS: P0.FIELDS, p0u: await p0UItems(), nt, gm, nl, cronReady: (process.env.CRON_SECRET || '').length >= 16, title: 'Cấu hình', pub: await getSetting('public_page'), pr: await getSetting('print'), ft: await getSetting('features'), PUBLIC_FIELDS, gd, gdRedirect: gdRedirect(req), fmtBytes: require('../storage').fmtBytes });
});

// ---------- Lưu tệp đính kèm trên Google Drive ----------
const gdRedirect = (req) => `${(process.env.BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '')}/settings/gdrive/callback`;

router.get('/settings/gdrive/connect', admin, (req, res) => {
  if (!filestore.configured()) {
    flash(req, 'error', 'Chưa khai báo GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong biến môi trường.');
    return res.redirect('/settings#gdrive');
  }
  req.session.gdState = crypto.randomBytes(16).toString('hex');
  res.redirect(filestore.authUrl(gdRedirect(req), req.session.gdState));
});

// Địa chỉ chuyển hướng dùng chung cho Drive và Gmail (Google Cloud chỉ cần khai báo 1 địa chỉ); phân biệt bằng state.
router.get('/settings/gdrive/callback', admin, async (req, res, next) => {
  const state = req.session.gmState;
  if (!state || req.query.state !== state) return next();
  delete req.session.gmState;
  try {
    if (req.query.error || !req.query.code) throw new Error(`Google từ chối: ${String(req.query.error || 'thiếu mã').slice(0, 100)}`);
    const r = await gmail.finishAuth(String(req.query.code), gdRedirect(req));
    await audit(req, 'update', 'settings', null, `Kết nối Gmail ${r.email || ''} để gửi email nhắc việc`);
    flash(req, 'success', `Đã kết nối Gmail ${r.email || ''}. Bấm “Gửi thử” để kiểm tra.`);
  } catch (e) {
    console.error('[gmail]', e.message);
    flash(req, 'error', `Không kết nối được Gmail: ${e.message}`);
  }
  res.redirect('/settings#notify');
});

router.get('/settings/gdrive/callback', admin, async (req, res) => {
  const state = req.session.gdState;
  delete req.session.gdState;
  if (req.query.error) {
    flash(req, 'error', `Google từ chối kết nối: ${String(req.query.error).slice(0, 100)}.`);
    return res.redirect('/settings#gdrive');
  }
  if (!state || req.query.state !== state || !req.query.code) {
    flash(req, 'error', 'Phiên kết nối Google Drive không hợp lệ hoặc đã hết hạn. Vui lòng bấm Kết nối lại.');
    return res.redirect('/settings#gdrive');
  }
  try {
    const r = await filestore.finishAuth(String(req.query.code), gdRedirect(req));
    await audit(req, 'update', 'settings', null, `Kết nối Google Drive ${r.email || ''} để lưu tệp đính kèm`);
    flash(req, 'success', `Đã kết nối Google Drive ${r.email || ''}. Tệp tải lên từ nay được lưu trên Drive.`);
  } catch (e) {
    console.error('[gdrive]', e.message);
    flash(req, 'error', `Không kết nối được Google Drive: ${e.message}`);
  }
  res.redirect('/settings#gdrive');
});

// ---------- F2: email nhắc việc ----------
router.get('/settings/gmail/connect', admin, (req, res) => {
  if (!gmail.configured()) {
    flash(req, 'error', 'Chưa khai báo GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trong biến môi trường.');
    return res.redirect('/settings#notify');
  }
  req.session.gmState = crypto.randomBytes(16).toString('hex');
  res.redirect(gmail.authUrl(gdRedirect(req), req.session.gmState));
});

router.post('/settings/gmail/disconnect', admin, async (req, res) => {
  await gmail.disconnect();
  await audit(req, 'update', 'settings', null, 'Ngắt kết nối Gmail');
  flash(req, 'success', 'Đã ngắt kết nối Gmail. Phần mềm ngừng gửi email nhắc việc.');
  res.redirect('/settings#notify');
});

router.post('/settings/notify', admin, async (req, res) => {
  const { list, bad } = parseRecipients(req.body.recipients);
  if (bad.length || list.length > MAX_RECIPIENTS) {
    flash(req, 'error', bad.length ? `Chưa lưu. Địa chỉ email không hợp lệ: ${bad.slice(0, 5).join(', ')}` : `Chưa lưu. Tối đa ${MAX_RECIPIENTS} địa chỉ.`);
    return res.redirect('/settings#notify');
  }
  const v = { recipients: list, weekly: req.body.weekly === '1', instant: req.body.instant === '1' };
  await setSetting('notify', v);
  await audit(req, 'update', 'settings', null, `Email nhắc việc: ${list.join(', ') || '(không có người nhận)'}; hằng tuần: ${v.weekly ? 'bật' : 'tắt'}; báo ngay: ${v.instant ? 'bật' : 'tắt'}`);
  flash(req, 'success', `Đã lưu ${list.length} người nhận.`);
  res.redirect('/settings#notify');
});

router.get('/settings/notify/preview', admin, async (req, res) => {
  res.render('admin/notify-preview', { title: 'Xem trước email', d: await notify.digest(req) });
});

router.post('/settings/notify/test', admin, async (req, res) => {
  try {
    const n = await notify.sendTest(req);
    flash(req, 'success', `Đã gửi thử tới ${n} địa chỉ. Kiểm tra cả mục Thư rác.`);
  } catch (e) {
    flash(req, 'error', `Không gửi được: ${e.message}`);
  }
  res.redirect('/settings#notify');
});

router.post('/settings/gdrive/migrate', admin, async (req, res) => {
  try {
    const r = await filestore.migrateToDrive();
    require('../storage').invalidate();
    await audit(req, 'update', 'attachment', null, `Chuyển ${r.moved} tệp từ CSDL sang Google Drive`);
    flash(req, r.left ? 'info' : 'success', r.left ? `Đã chuyển ${r.moved} tệp, còn ${r.left} tệp – bấm chuyển tiếp.` : `Đã chuyển ${r.moved} tệp. Toàn bộ tệp đính kèm đã nằm trên Google Drive.`);
  } catch (e) {
    console.error('[gdrive]', e.message);
    flash(req, 'error', `Chuyển tệp bị gián đoạn: ${e.message}. Các tệp đã chuyển vẫn dùng bình thường; có thể bấm chuyển tiếp.`);
  }
  res.redirect('/settings#gdrive');
});

router.post('/settings/gdrive/disconnect', admin, async (req, res) => {
  const st = await filestore.status();
  if (st.driveFiles && req.body.confirm !== '1') {
    flash(req, 'error', `Còn ${st.driveFiles} tệp đang nằm trên Google Drive – nếu ngắt kết nối sẽ không mở được các tệp này.`);
    return res.redirect('/settings#gdrive');
  }
  await filestore.disconnect();
  await audit(req, 'update', 'settings', null, 'Ngắt kết nối Google Drive');
  flash(req, 'success', 'Đã ngắt kết nối Google Drive. Tệp tải lên từ nay lưu trong CSDL.');
  res.redirect('/settings#gdrive');
});

router.post('/settings', admin, async (req, res) => {
  const raw = req.body.fields;
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []).filter((f) => f in PUBLIC_FIELDS);
  const value = { enabled: req.body.enabled === '1', fields: list };
  await setSetting('public_page', value);
  const pr = { org_line1: h.str(req.body.org_line1, 200) || '', org_line2: h.str(req.body.org_line2, 200) || '', place: h.str(req.body.place, 60) || '', label_org: h.str(req.body.label_org, 80) || '' };
  await setSetting('print', pr);
  const ft = { usage_log: req.body.usage_log === '1' };
  await setSetting('features', ft);
  await audit(req, 'update', 'settings', null, `Trang tra cứu QR: ${value.enabled ? 'bật' : 'tắt'}; hiển thị: ${list.map((f) => PUBLIC_FIELDS[f]).join(', ') || '(không)'}; tiêu đề in: ${pr.org_line2}; nhật ký sử dụng: ${ft.usage_log ? 'bật' : 'tắt'}`);
  flash(req, 'success', 'Đã lưu cấu hình.');
  res.redirect('/settings');
});

module.exports = router;
