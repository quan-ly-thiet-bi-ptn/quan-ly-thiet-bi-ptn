const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const ROLES = Object.keys(h.labels.role);

router.get('/users', requirePerm('users.manage'), async (req, res) => {
  const users = await db.many('SELECT id, username, full_name, email, role, active, last_login_at, created_at FROM users ORDER BY active DESC, full_name');
  res.render('users/list', { title: 'Người dùng', users });
});

router.get('/users/new', requirePerm('users.manage'), (req, res) => {
  res.render('users/form', { title: 'Thêm người dùng', u: { role: 'analyst', active: true }, errors: {} });
});

function readUser(body) {
  return {
    username: (h.str(body.username, 60) || '').toLowerCase(),
    full_name: h.str(body.full_name, 120),
    email: h.str(body.email, 160),
    role: h.oneOf(body.role, ROLES, 'analyst'),
    active: body.active === '1',
    password: body.password ? String(body.password) : '',
  };
}

function validate(u, isNew) {
  const errors = {};
  if (!/^[a-z0-9._-]{3,60}$/.test(u.username)) errors.username = 'Tên đăng nhập 3–60 ký tự: chữ thường không dấu, số, . _ -';
  if (!u.full_name) errors.full_name = 'Vui lòng nhập họ tên.';
  if (u.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(u.email)) errors.email = 'Email không hợp lệ.';
  if (isNew && u.password.length < 8) errors.password = 'Mật khẩu tối thiểu 8 ký tự.';
  if (!isNew && u.password && u.password.length < 8) errors.password = 'Mật khẩu tối thiểu 8 ký tự.';
  return errors;
}

router.post('/users', requirePerm('users.manage'), async (req, res) => {
  const u = readUser(req.body);
  const errors = validate(u, true);
  if (!Object.keys(errors).length) {
    try {
      const r = await db.one(
        'INSERT INTO users (username, password_hash, full_name, email, role, active) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [u.username, await bcrypt.hash(u.password, 10), u.full_name, u.email, u.role, u.active],
      );
      await audit(req, 'create', 'user', r.id, `${u.username} (${h.labels.role[u.role]})`);
      flash(req, 'success', `Đã tạo tài khoản ${u.username}.`);
      return res.redirect('/users');
    } catch (err) {
      if (err.code === '23505') errors.username = 'Tên đăng nhập đã tồn tại.';
      else throw err;
    }
  }
  delete u.password;
  res.status(400).render('users/form', { title: 'Thêm người dùng', u, errors });
});

async function loadUserRow(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT id, username, full_name, email, role, active FROM users WHERE id = $1', [id]);
}

router.get('/users/:id/edit', requirePerm('users.manage'), async (req, res, next) => {
  const u = await loadUserRow(req.params.id);
  if (!u) return next();
  res.render('users/form', { title: `Sửa ${u.username}`, u, errors: {} });
});

router.post('/users/:id', requirePerm('users.manage'), async (req, res, next) => {
  const current = await loadUserRow(req.params.id);
  if (!current) return next();
  const u = readUser(req.body);
  const errors = validate(u, false);
  if (current.id === req.user.id) {
    if (u.role !== 'admin') errors.role = 'Bạn không thể tự hạ quyền quản trị của chính mình.';
    if (!u.active) errors.active = 'Bạn không thể tự khoá tài khoản của chính mình.';
  }
  if (!Object.keys(errors).length) {
    try {
      await db.query('UPDATE users SET username = $2, full_name = $3, email = $4, role = $5, active = $6 WHERE id = $1',
        [current.id, u.username, u.full_name, u.email, u.role, u.active]);
      if (u.password) await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [current.id, await bcrypt.hash(u.password, 10)]);
      if (!u.active) await db.query("DELETE FROM sessions WHERE (sess->>'userId')::int = $1", [current.id]);
      await audit(req, 'update', 'user', current.id, `${u.username}: ${h.labels.role[u.role]}${u.active ? '' : ', đã khoá'}${u.password ? ', đặt lại mật khẩu' : ''}`);
      flash(req, 'success', `Đã cập nhật tài khoản ${u.username}.`);
      return res.redirect('/users');
    } catch (err) {
      if (err.code === '23505') errors.username = 'Tên đăng nhập đã tồn tại.';
      else throw err;
    }
  }
  u.id = current.id;
  delete u.password;
  res.status(400).render('users/form', { title: `Sửa ${current.username}`, u, errors });
});

router.get('/audit', requirePerm('audit.view'), async (req, res) => {
  const entity = h.oneOf(req.query.entity, Object.keys(h.labels.entity), '');
  const params = [];
  let where = '';
  if (entity) { params.push(entity); where = 'WHERE a.entity = $1'; }
  const rows = await db.many(
    `SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${where} ORDER BY a.created_at DESC LIMIT 500`, params);
  res.render('audit', { title: 'Nhật ký hệ thống', rows, entity });
});

module.exports = router;
