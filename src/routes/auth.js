const express = require('express');
const bcrypt = require('bcryptjs');
const { rateLimit } = require('express-rate-limit');
const db = require('../db');
const { audit, flash, requireLogin } = require('../middleware');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).render('login', { error: 'Bạn đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.', username: req.body.username || '' }),
});

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  const info = req.query.restored ? 'Đã khôi phục dữ liệu từ bản sao lưu. Vui lòng đăng nhập lại.' : null;
  res.render('login', { error: null, username: '', info });
});

router.post('/login', loginLimiter, async (req, res) => {
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  const u = await db.one('SELECT id, password_hash, active FROM users WHERE lower(username) = $1', [username]);
  const ok = u && u.active && (await bcrypt.compare(password, u.password_hash));
  if (!ok) {
    return res.status(401).render('login', { error: 'Tên đăng nhập hoặc mật khẩu không đúng.', username });
  }
  const returnTo = req.session.returnTo;
  req.session.regenerate(async (err) => {
    if (err) return res.status(500).render('login', { error: 'Không tạo được phiên đăng nhập.', username });
    req.session.userId = u.id;
    req.user = { id: u.id };
    await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
    await audit(req, 'login', 'user', u.id);
    const safe = typeof returnTo === 'string' && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/';
    res.redirect(safe);
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('ptn.sid');
    res.redirect('/login');
  });
});

const myParams = async (u) => (u.role !== 'analyst' ? null : db.many('SELECT p.id, p.name, p.shared FROM test_params p WHERE p.active AND (p.shared OR EXISTS (SELECT 1 FROM user_test_params x WHERE x.param_id = p.id AND x.user_id = $1)) ORDER BY p.shared, p.group_name, p.id', [u.id]));
router.get('/account', requireLogin, async (req, res) => {
  res.render('account', { params: await myParams(req.user), title: 'Tài khoản của tôi', error: null });
});

router.post('/account/password', requireLogin, async (req, res) => {
  const { current_password: cur, new_password: pw, confirm_password: pw2 } = req.body;
  const u = await db.one('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
  let error = null;
  if (!(await bcrypt.compare(String(cur || ''), u.password_hash))) error = 'Mật khẩu hiện tại không đúng.';
  else if (!pw || String(pw).length < 8) error = 'Mật khẩu mới phải có ít nhất 8 ký tự.';
  else if (pw !== pw2) error = 'Xác nhận mật khẩu không khớp.';
  if (error) return res.status(400).render('account', { params: await myParams(req.user), title: 'Tài khoản của tôi', error });
  await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [req.user.id, await bcrypt.hash(String(pw), 10)]);
  await audit(req, 'password', 'user', req.user.id);
  flash(req, 'success', 'Đã đổi mật khẩu.');
  res.redirect('/account');
});

module.exports = router;
