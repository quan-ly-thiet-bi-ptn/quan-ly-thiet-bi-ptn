// A4: Trang tra cứu nhanh khi quét QR – không cần đăng nhập, chỉ đọc.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const h = require('../helpers');
const { getSetting } = require('../settings');

const router = express.Router();

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });

// Lý do thiết bị KHÔNG ĐƯỢC SỬ DỤNG (rỗng nếu được dùng).
function blockReasons(e, today) {
  const r = [];
  if (e.status === 'broken') r.push('Thiết bị hỏng / chờ sửa');
  if (e.status === 'retired') r.push('Thiết bị đã ngưng sử dụng');
  if (e.requires_calibration && e.next_calibration_date && e.next_calibration_date < today) r.push('Quá hạn hiệu chuẩn');
  if (e.requires_intermediate_check && e.next_intermediate_check_date && e.next_intermediate_check_date < today) r.push('Quá hạn kiểm tra giữa kỳ');
  return r;
}

// Trang chính sách quyền riêng tư (Google yêu cầu khi đăng ký OAuth để lưu tệp trên Drive).
router.get(['/chinh-sach-rieng-tu', '/privacy'], (req, res) => res.render('public/privacy'));

router.get('/q/:token', limiter, async (req, res, next) => {
  if (!/^[a-f0-9]{8,32}$/i.test(req.params.token)) return next();
  const e = await db.one(
    `SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id
     WHERE e.public_token = $1`, [req.params.token.toLowerCase()]);
  if (!e) return next();
  // Đã đăng nhập → vào thẳng hồ sơ đầy đủ (trừ khi muốn xem trang tra cứu).
  if (req.user && req.query.view !== 'public') return res.redirect(`/equipment/${e.id}`);
  const pub = await getSetting('public_page');
  if (!pub.enabled) {
    req.session.returnTo = `/equipment/${e.id}`;
    return res.redirect('/login');
  }
  const today = h.todayVN();
  const show = new Set(pub.fields);
  // C1: bảng số hiệu chính của lần hiệu chuẩn mới nhất.
  const cal = show.has('cal_points') ? await db.one(
    `SELECT id, performed_date, certificate_no FROM calibrations WHERE equipment_id = $1 AND type <> 'intermediate_check'
     ORDER BY performed_date DESC, id DESC LIMIT 1`, [e.id]) : null;
  const points = cal ? await db.many('SELECT * FROM calibration_points WHERE calibration_id = $1 ORDER BY seq, id', [cal.id]) : [];
  res.set('Cache-Control', 'no-store');
  res.render('public/equipment', {
    title: `${e.code} – ${e.name}`, e, today, show, reasons: blockReasons(e, today), lastCal: cal, points,
  });
});

// B0: ảnh thiết bị trên trang tra cứu (chỉ ảnh đã chọn làm ảnh thiết bị, khi cấu hình cho phép).
router.get('/q/:token/photo', limiter, async (req, res, next) => {
  if (!/^[a-f0-9]{8,32}$/i.test(req.params.token)) return next();
  const pub = await getSetting('public_page');
  if (!pub.enabled || !pub.fields.includes('photo')) return next();
  const a = await db.one(
    `SELECT a.mime, a.data, a.store, a.ext_id FROM equipment e JOIN attachments a ON a.id = e.photo_attachment_id
     WHERE e.public_token = $1 AND a.mime LIKE 'image/%'`, [req.params.token.toLowerCase()]);
  if (!a) return next();
  res.set('Content-Type', a.mime).set('Cache-Control', 'public, max-age=3600').set('X-Content-Type-Options', 'nosniff');
  let buf;
  try { buf = await require('../filestore').read(a); } catch (e) { return next(e); }
  res.send(buf);
});

// Nút "Đăng nhập để ghi nhật ký / báo sự cố": đăng nhập xong quay về hồ sơ thiết bị.
router.get('/q/:token/login', limiter, async (req, res, next) => {
  if (!/^[a-f0-9]{8,32}$/i.test(req.params.token)) return next();
  const e = await db.one('SELECT id FROM equipment WHERE public_token = $1', [req.params.token.toLowerCase()]);
  if (!e) return next();
  if (req.user) return res.redirect(`/equipment/${e.id}`);
  req.session.returnTo = `/equipment/${e.id}`;
  res.redirect('/login');
});

module.exports = router;
module.exports.blockReasons = blockReasons;
