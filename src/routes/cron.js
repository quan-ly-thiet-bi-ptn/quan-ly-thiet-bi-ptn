// F2 – lịch bên ngoài (GitHub Actions) gọi để gửi email tuần. Xác thực bằng khoá CRON_SECRET, không dùng phiên đăng nhập.
const express = require('express');
const crypto = require('crypto');
const { rateLimit } = require('express-rate-limit');

const router = express.Router();
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();

router.post('/cron/weekly', rateLimit({ windowMs: 60 * 1000, limit: 10, standardHeaders: false, legacyHeaders: false }), async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) return res.status(503).json({ status: 'no_secret' });
  const given = /^Bearer (.+)$/.exec(req.get('authorization') || '');
  if (!given || !crypto.timingSafeEqual(sha(given[1]), sha(secret))) return res.status(401).json({ status: 'unauthorized' });
  // Chỉ trả trạng thái: nhật ký GitHub Actions của kho mã công khai ai cũng xem được.
  const status = await require('../notify').sendWeekly(req);
  res.status(['sent', 'already_sent', 'disabled'].includes(status) ? 200 : 503).json({ status });
});

module.exports = router;
