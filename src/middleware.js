const crypto = require('crypto');
const session = require('express-session');
const db = require('./db');
const h = require('./helpers');
const { loadScope, canUse } = require('./scope');

// ---- Phân quyền ----
const PERMS = {
  'equipment.write': ['admin', 'manager'],
  'equipment.delete': ['admin'],
  'calibration.write': ['admin', 'manager'],
  'maintenance.write': ['admin', 'manager'],
  'incident.create': ['admin', 'manager', 'approver', 'analyst'],
  'usage.create': ['admin', 'manager', 'approver', 'analyst'],
  'usage.manage': ['admin', 'manager'],
  'attachment.write': ['admin', 'manager'],
  'users.manage': ['admin'],
  'audit.view': ['admin', 'manager', 'approver'],
  // Đợt 2
  'catalog.manage': ['admin', 'manager'],
  'check.create': ['admin', 'manager', 'approver', 'analyst'],
  'check.manage': ['admin', 'manager'],
  'template.manage': ['admin', 'manager'],
  // F1: Trưởng phòng / Người phê duyệt (quản trị viên cũng có quyền này).
  'calibration.approve': ['admin', 'approver'],
  'release.approve': ['admin', 'approver'],
  'plan.approve': ['admin', 'approver'],
  // Đợt 7: môi trường. Xem xét tháng là việc của PT.KT, đánh dấu ở tài khoản (src/env-store.js).
  'env.manage': ['admin', 'manager'],
};

function can(user, perm) {
  return !!user && (PERMS[perm] || []).includes(user.role);
}

function requireLogin(req, res, next) {
  if (req.user) return next();
  if (req.method === 'GET') req.session.returnTo = req.originalUrl;
  return res.redirect('/login');
}

function requirePerm(perm) {
  return (req, res, next) => {
    if (can(req.user, perm)) return next();
    res.status(403).render('error', { title: 'Không có quyền', message: 'Tài khoản của bạn không có quyền thực hiện thao tác này.' });
  };
}

async function loadUser(req, res, next) {
  req.user = null;
  if (req.session && req.session.userId) {
    req.user = await db.one('SELECT id, username, full_name, email, role, is_tech_lead, is_quality_lead FROM users WHERE id = $1 AND active = TRUE', [req.session.userId]);
    if (!req.user) delete req.session.userId;
    else req.user.scope = await loadScope(req.user);
  }
  next();
}

// ---- CSRF (synchronizer token lưu trong session) ----
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  return req.session.csrf;
}

function csrfValid(req) {
  const sent = (req.body && req.body._csrf) || req.get('x-csrf-token') || '';
  const expected = req.session && req.session.csrf;
  if (!expected || typeof sent !== 'string' || sent.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sent), Buffer.from(expected));
}

// Kiểm tra CSRF cho mọi POST trừ multipart (multipart được kiểm tra sau khi multer đọc body).
function csrfGuard(req, res, next) {
  if (req.method !== 'POST' || req.is('multipart/form-data')) return next();
  if (csrfValid(req)) return next();
  res.status(403).render('error', { title: 'Phiên làm việc hết hạn', message: 'Biểu mẫu đã hết hạn. Vui lòng tải lại trang và thử lại.' });
}

function csrfAfterUpload(req, res, next) {
  if (csrfValid(req)) return next();
  res.status(403).render('error', { title: 'Phiên làm việc hết hạn', message: 'Biểu mẫu đã hết hạn. Vui lòng tải lại trang và thử lại.' });
}

function flash(req, type, message) {
  req.session.flash = { type, message };
}

function locals(req, res, next) {
  res.locals.user = req.user;
  res.locals.can = (perm) => can(req.user, perm);
  res.locals.canOn = (perm, equipmentId) => can(req.user, perm) && canUse(req.user, equipmentId); // thao tác trên 1 thiết bị cụ thể
  res.locals.csrfToken = csrfToken(req);
  res.locals.currentPath = req.path;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.h = h;
  res.locals.L = h.labels;
  res.locals.icon = h.icon;
  res.locals.envLib = require('./env');
  res.locals.today = h.todayVN();
  res.locals.appName = process.env.APP_NAME || 'Quản lý thiết bị PTN';
  res.locals.orgName = process.env.ORG_NAME || '';
  next();
}

// ---- Session store trên PostgreSQL ----
class PgStore extends session.Store {
  get(sid, cb) {
    db.one('SELECT sess FROM sessions WHERE sid = $1 AND expire > now()', [sid])
      .then((r) => cb(null, r ? (typeof r.sess === 'string' ? JSON.parse(r.sess) : r.sess) : null))
      .catch(cb);
  }
  set(sid, sess, cb) {
    const expire = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 86400000);
    db.query(
      `INSERT INTO sessions (sid, sess, expire) VALUES ($1, $2, $3)
       ON CONFLICT (sid) DO UPDATE SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
      [sid, JSON.stringify(sess), expire.toISOString()],
    ).then(() => cb && cb(null)).catch((e) => cb && cb(e));
  }
  destroy(sid, cb) {
    db.query('DELETE FROM sessions WHERE sid = $1', [sid]).then(() => cb && cb(null)).catch((e) => cb && cb(e));
  }
  touch(sid, sess, cb) {
    const expire = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + 86400000);
    db.query('UPDATE sessions SET expire = $2 WHERE sid = $1', [sid, expire.toISOString()]).then(() => cb && cb(null)).catch((e) => cb && cb(e));
  }
  prune() {
    return db.query('DELETE FROM sessions WHERE expire < now()').catch(() => {});
  }
}

// ---- Nhật ký hệ thống ----
async function audit(req, action, entity, entityId, details) {
  try {
    await db.query('INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES ($1, $2, $3, $4, $5)', [
      req.user ? req.user.id : null, action, entity, entityId || null, details ? String(details).slice(0, 1000) : null,
    ]);
  } catch (e) {
    console.error('[audit]', e.message);
  }
}

module.exports = { can, requireLogin, requirePerm, loadUser, csrfGuard, csrfAfterUpload, flash, locals, PgStore, audit };
