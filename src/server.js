try { process.loadEnvFile(require('path').join(__dirname, '..', '.env')); } catch { /* không có .env — dùng biến môi trường hệ thống */ }

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const db = require('./db');
const mw = require('./middleware');

const isProd = process.env.NODE_ENV === 'production';

async function ensureAdmin() {
  const row = await db.one("SELECT COUNT(*)::int AS n FROM users WHERE role = 'admin'");
  if (row.n > 0) return;
  const username = process.env.ADMIN_USERNAME || 'admin';
  let password = process.env.ADMIN_PASSWORD;
  if (!password) {
    password = crypto.randomBytes(9).toString('base64url');
    console.warn(`[setup] Chưa đặt ADMIN_PASSWORD → tạo mật khẩu ngẫu nhiên cho "${username}": ${password}`);
    console.warn('[setup] Hãy đăng nhập và đổi mật khẩu ngay.');
  }
  await db.query('INSERT INTO users (username, password_hash, full_name, role) VALUES ($1, $2, $3, $4)', [
    username, await bcrypt.hash(password, 10), process.env.ADMIN_FULLNAME || 'Quản trị hệ thống', 'admin',
  ]);
  console.log(`[setup] Đã tạo tài khoản quản trị "${username}".`);
}

async function main() {
  await db.init();
  await ensureAdmin();
  await require('./migrations').runMigrations();

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'default-src': ["'self'"],
        'style-src': ["'self'", 'https://fonts.googleapis.com'],
        'font-src': ["'self'", 'https://fonts.gstatic.com'],
        'img-src': ["'self'", 'data:'],
        'script-src': ["'self'"],
        'form-action': ["'self'"],
        'upgrade-insecure-requests': isProd ? [] : null,
      },
    },
  }));

  app.locals.footHref = require('./print-foot').footHref;
  app.get('/print-foot.css', (req, res) => res.type('text/css').set('Cache-Control', 'private, max-age=3600').send(require('./print-foot').footCss(req.query.f)));
  app.get('/healthz', (req, res) => res.type('text').send('ok'));
  app.locals.asset = require('./assets').asset; // 0.2 #1: URL tệp tĩnh có ?v=<hash nội dung>
  app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: isProd ? '7d' : 0 }));
  app.use(require('./pwa').router); // manifest, sw.js: công khai, không có dữ liệu
  app.use(require('./routes/cron')); // trước phiên đăng nhập và CSRF: xác thực bằng khoá riêng
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  let secret = process.env.SESSION_SECRET;
  if (!secret) {
    if (isProd) throw new Error('Thiếu biến môi trường SESSION_SECRET');
    secret = crypto.randomBytes(32).toString('hex');
  }
  const store = new mw.PgStore();
  setInterval(() => store.prune(), 60 * 60 * 1000).unref();
  app.use(session({
    name: 'ptn.sid',
    secret,
    store,
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: isProd, maxAge: 8 * 60 * 60 * 1000 },
  }));

  app.use(mw.loadUser);
  app.use(mw.locals);
  const { getSetting } = require('./settings');
  app.use((req, res, next) => {
    Promise.all([getSetting('print'), getSetting('features')]).then(([pr, ft]) => { res.locals.pr = pr; res.locals.features = ft; next(); }, next);
  });
  app.use(mw.csrfGuard);

  app.use(require('./routes/public'));
  app.use(require('./routes/auth'));
  app.use(mw.requireLogin);
  app.use(require('./scope').guard);
  app.use(require('./routes/dashboard'));
  app.use(require('./routes/quick'));
  app.use(require('./routes/equipment'));
  app.use(require('./routes/calibrations'));
  app.use(require('./routes/maintenance'));
  app.use(require('./routes/record-files'));
  app.use(require('./routes/usage'));
  app.use(require('./routes/checks'));
  app.use(require('./routes/checks-items'));
  app.use(require('./routes/qc-month'));
  app.use(require('./routes/qc'));
  app.use(require('./routes/care'));
  app.use(require('./routes/pressure'));
  app.use(require('./routes/mooney'));
  app.use(require('./routes/p0'));
  app.use(require('./routes/env'));
  app.use(require('./routes/catalogs'));
  app.use(require('./routes/plans'));
  app.use(require('./routes/labels'));
  app.use(require('./routes/users'));
  app.use(require('./routes/test-params'));
  app.use(require('./routes/admin'));
  app.use(require('./routes/datatools'));
  app.use(require('./routes/validation'));
  app.use(require('./routes/check-config'));

  app.use((req, res) => res.status(404).render('error', { title: 'Không tìm thấy', message: 'Trang bạn tìm không tồn tại hoặc đã bị xoá.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    if (!res.locals.icon) return res.status(500).type('text').send('Lỗi máy chủ. Vui lòng thử lại.');
    let message = 'Đã xảy ra lỗi. Vui lòng thử lại.';
    if (err.code === 'LIMIT_FILE_SIZE') message = 'Tệp quá lớn (tối đa 10 MB).';
    if (err.code === 'LIMIT_FILE_SIZE' && req.path.startsWith('/backups')) message = 'Tệp sao lưu quá lớn.';
    if (err.code === 'BAD_FILE_TYPE' || err.code === 'STORAGE_FULL' || err.code === 'FILE_STORE') message = err.message;
    res.status(err.status || 500).render('error', { title: 'Lỗi', message });
  });

  // A1: sao lưu tự động (kiểm tra khi khởi động và mỗi 6 giờ; tạo bản mới nếu bản gần nhất đã quá 7 ngày).
  const { maybeAutoBackup } = require('./backup');
  setTimeout(maybeAutoBackup, 30 * 1000).unref();
  setInterval(maybeAutoBackup, 6 * 60 * 60 * 1000).unref();

  // F2: dự phòng gửi email tuần nếu lịch GitHub Actions không chạy.
  const { tick } = require('./notify');
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 30 * 60 * 1000).unref();

  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`[app] Đang chạy tại http://localhost:${port}`));
}

main().catch((err) => {
  console.error('[app] Không khởi động được:', err);
  process.exit(1);
});
