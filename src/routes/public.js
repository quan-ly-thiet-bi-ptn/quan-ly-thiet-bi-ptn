// A4: Trang tra cứu nhanh khi quét QR – không cần đăng nhập, chỉ đọc.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const h = require('../helpers');
const { getSetting } = require('../settings');

const router = express.Router();

// Đăng nhập rồi thì quét QR về đâu: Kiểm nghiệm viên vào màn hình thao tác nhanh, vai trò khác vào hồ sơ thiết bị.
// Nhiệt ẩm kế của khu vực môi trường: mở thẳng màn hình nhập số liệu.
const home = async (user, id) => {
  const ES = require('../env-store'), area = await ES.areaOfDevice(id);
  if (area && ES.canEnter(user, area)) return `/env/${area.id}/new`;
  return user.role === 'analyst' ? `/thao-tac/${id}` : `/equipment/${id}`;
};

const limiter = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false });

// Lý do thiết bị KHÔNG ĐƯỢC SỬ DỤNG (rỗng nếu được dùng).
const { useStatus } = require('../use-status');

// Trang chính sách quyền riêng tư (Google yêu cầu khi đăng ký OAuth để lưu tệp trên Drive).
router.get(['/chinh-sach-rieng-tu', '/privacy'], (req, res) => res.render('public/privacy'));

router.get('/q/:token', limiter, async (req, res, next) => {
  if (!/^[a-f0-9]{8,32}$/i.test(req.params.token)) return next();
  const e = await db.one(
    `SELECT e.*, u.full_name AS responsible_name FROM equipment e LEFT JOIN users u ON u.id = e.responsible_user_id
     WHERE e.public_token = $1`, [req.params.token.toLowerCase()]);
  if (!e) return next();
  // Đã đăng nhập → vào thẳng hồ sơ đầy đủ (trừ khi muốn xem trang tra cứu).
  if (req.user && req.query.view !== 'public') return res.redirect(await home(req.user, e.id));
  const pub = await getSetting('public_page');
  if (!pub.enabled) {
    req.session.returnTo = `/q/${e.public_token}`;
    return res.redirect('/login');
  }
  const today = h.todayVN();
  const show = new Set(pub.fields);
  // C1: bảng số hiệu chính của mọi GCN còn hiệu lực (luôn đọc để xét điểm Không đạt – 0.2 #2).
  const current = await require('../cal-current').currentCertificates(db, e.id, today);
  const checkIssues = await require('./checks-items').openCheckIssues(e.id);
  res.set('Cache-Control', 'no-store');
  res.render('public/equipment', {
    title: `${e.code} – ${e.name}`, e, today, show, use: useStatus(e, today, { calPoints: current.points, checkIssues }), current: show.has('cal_points') ? current : null,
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
  if (req.user) return res.redirect(await home(req.user, e.id));
  req.session.returnTo = `/q/${req.params.token.toLowerCase()}`;
  res.redirect('/login');
});

module.exports = router;
