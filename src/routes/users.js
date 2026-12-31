const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');
const { getSetting } = require('../settings');
const { sendCsv, sendXlsx } = require('../xlsx');

const router = express.Router();
const ROLES = Object.keys(h.labels.role);

router.get('/users', requirePerm('users.manage'), async (req, res) => {
  const users = await db.many(`SELECT u.id, u.username, u.full_name, u.email, u.role, u.active, u.is_tech_lead, u.is_quality_lead, u.last_login_at, u.created_at,
      (SELECT string_agg(p.name, ', ' ORDER BY p.group_name, p.id) FROM user_test_params x JOIN test_params p ON p.id = x.param_id WHERE x.user_id = u.id AND p.active) AS params
    FROM users u ORDER BY u.active DESC, u.full_name`);
  res.render('users/list', { title: 'Người dùng', users, scope: await getSetting('knv_scope') });
});

// Chỉ tiêu cấp cho kiểm nghiệm viên (nhóm dùng chung không cần cấp).
const paramOptions = () => db.many('SELECT p.id, p.name, p.group_name, (SELECT COUNT(*)::int FROM test_param_equipment x WHERE x.param_id = p.id) AS n FROM test_params p WHERE p.active AND NOT p.shared ORDER BY p.group_name NULLS LAST, p.id');
async function saveParams(t, userId, u) {
  await t.query('DELETE FROM user_test_params WHERE user_id = $1 AND param_id IN (SELECT id FROM test_params WHERE active AND NOT shared)', [userId]);
  await t.query('INSERT INTO user_test_params (user_id, param_id) SELECT $1, id FROM test_params WHERE active AND NOT shared AND id = ANY($2::int[]) ON CONFLICT DO NOTHING', [userId, u.params]);
  const r = await t.query('SELECT p.name FROM user_test_params x JOIN test_params p ON p.id = x.param_id WHERE x.user_id = $1 AND p.active ORDER BY p.group_name, p.id', [userId]);
  return r.rows.map((x) => x.name).join(', ');
}
const leadText = (u) => [u.is_tech_lead && 'Phụ trách Kỹ thuật', u.is_quality_lead && 'Phụ trách Chất lượng'].filter(Boolean).map((x) => `; ${x}`).join('');
const paramText = (u, names) => leadText(u) + (u.role === 'analyst' ? `; chỉ tiêu: ${names || 'chưa cấp'}` : '');

router.get('/users/new', requirePerm('users.manage'), async (req, res) => {
  res.render('users/form', { title: 'Thêm người dùng', u: { role: 'analyst', active: true, params: [] }, errors: {}, paramList: await paramOptions() });
});

function readUser(body) {
  return {
    username: (h.str(body.username, 60) || '').toLowerCase(),
    full_name: h.str(body.full_name, 120),
    email: h.str(body.email, 160),
    role: h.oneOf(body.role, ROLES, 'analyst'),
    active: body.active === '1',
    is_tech_lead: body.is_tech_lead === '1',
    is_quality_lead: body.is_quality_lead === '1',
    params: [...new Set(h.arr(body.param_ids).map((x) => h.intOrNull(x)).filter(Boolean))],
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
      const hash = await bcrypt.hash(u.password, 10);
      let names = '';
      const r = await db.tx(async (t) => {
        const x = await t.query(
        'INSERT INTO users (username, password_hash, full_name, email, role, active, is_tech_lead, is_quality_lead) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id',
        [u.username, hash, u.full_name, u.email, u.role, u.active, u.is_tech_lead, u.is_quality_lead],
        );
        names = await saveParams(t, x.rows[0].id, u);
        return x.rows[0];
      });
      await audit(req, 'create', 'user', r.id, `${u.username} (${h.labels.role[u.role]})${paramText(u, names)}`);
      flash(req, 'success', `Đã tạo tài khoản ${u.username}.`);
      return res.redirect('/users');
    } catch (err) {
      if (err.code === '23505') errors.username = 'Tên đăng nhập đã tồn tại.';
      else throw err;
    }
  }
  delete u.password;
  res.status(400).render('users/form', { title: 'Thêm người dùng', u, errors, paramList: await paramOptions() });
});

async function loadUserRow(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const u = await db.one('SELECT id, username, full_name, email, role, active, is_tech_lead, is_quality_lead FROM users WHERE id = $1', [id]);
  if (u) u.params = (await db.many('SELECT param_id FROM user_test_params WHERE user_id = $1', [u.id])).map((x) => x.param_id);
  return u;
}

router.get('/users/:id/edit', requirePerm('users.manage'), async (req, res, next) => {
  const u = await loadUserRow(req.params.id);
  if (!u) return next();
  res.render('users/form', { title: `Sửa ${u.username}`, u, errors: {}, paramList: await paramOptions() });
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
      const names = await db.tx(async (t) => {
        await t.query('UPDATE users SET username = $2, full_name = $3, email = $4, role = $5, active = $6, is_tech_lead = $7, is_quality_lead = $8 WHERE id = $1',
          [current.id, u.username, u.full_name, u.email, u.role, u.active, u.is_tech_lead, u.is_quality_lead]);
        return saveParams(t, current.id, u);
      });
      if (u.password) await db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [current.id, await bcrypt.hash(u.password, 10)]);
      if (!u.active) await db.query("DELETE FROM sessions WHERE (sess->>'userId')::int = $1", [current.id]);
      await audit(req, 'update', 'user', current.id, `${u.username}: ${h.labels.role[u.role]}${u.active ? '' : ', đã khoá'}${u.password ? ', đặt lại mật khẩu' : ''}${paramText(u, names)}`);
      flash(req, 'success', `Đã cập nhật tài khoản ${u.username}.`);
      return res.redirect('/users');
    } catch (err) {
      if (err.code === '23505') errors.username = 'Tên đăng nhập đã tồn tại.';
      else throw err;
    }
  }
  u.id = current.id;
  delete u.password;
  res.status(400).render('users/form', { title: `Sửa ${current.username}`, u, errors, paramList: await paramOptions() });
});

// A8: nhật ký hệ thống – phân trang toàn bộ, lọc, xuất CSV/Excel. Không có chức năng sửa/xoá.
function readAuditQuery(query) {
  return {
    from: h.dateOrNull(query.from) || '',
    to: h.dateOrNull(query.to) || '',
    user_id: h.intOrNull(query.user_id) || '',
    entity: h.oneOf(query.entity, Object.keys(h.labels.entity), ''),
    action: h.oneOf(query.action, Object.keys(h.labels.action), ''),
    equipment_id: h.intOrNull(query.equipment_id) || '',
    q: h.str(query.q, 100) || '',
  };
}

async function auditFilter(q) {
  const where = [];
  const params = [];
  if (q.from) { params.push(`${q.from}T00:00:00+07:00`); where.push(`a.created_at >= $${params.length}`); }
  if (q.to) { params.push(`${h.addDays(q.to, 1)}T00:00:00+07:00`); where.push(`a.created_at < $${params.length}`); }
  if (q.user_id) { params.push(q.user_id); where.push(`a.user_id = $${params.length}`); }
  if (q.entity) { params.push(q.entity); where.push(`a.entity = $${params.length}`); }
  if (q.action) { params.push(q.action); where.push(`a.action = $${params.length}`); }
  if (q.equipment_id) {
    const e = await db.one('SELECT id, code FROM equipment WHERE id = $1', [q.equipment_id]);
    if (e) {
      // Bản ghi của chính thiết bị, hoặc bản ghi liên quan có nhắc tới mã thiết bị ở phần chi tiết.
      params.push(e.id, `${e.code}:%`, `${e.code} –%`, `${e.code}`);
      const n = params.length;
      where.push(`((a.entity IN ('equipment', 'attachment') AND a.entity_id = $${n - 3}) OR a.details ILIKE $${n - 2} OR a.details ILIKE $${n - 1} OR a.details = $${n})`);
    }
  }
  if (q.q) { params.push(`%${q.q}%`); where.push(`a.details ILIKE $${params.length}`); }
  return { sql: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}

const AUDIT_PAGE = 50;

router.get('/audit', requirePerm('audit.view'), async (req, res) => {
  const q = readAuditQuery(req.query);
  const f = await auditFilter(q);
  const page = Math.max(1, h.intOrNull(req.query.page) || 1);
  const [total, rows, users, equipment] = await Promise.all([
    db.one(`SELECT COUNT(*)::int AS n FROM audit_log a ${f.sql}`, f.params),
    db.many(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${f.sql}
             ORDER BY a.created_at DESC, a.id DESC LIMIT ${AUDIT_PAGE} OFFSET ${(page - 1) * AUDIT_PAGE}`, f.params),
    db.many('SELECT id, full_name, active FROM users ORDER BY active DESC, full_name'),
    db.many(`SELECT id, code, name FROM equipment ORDER BY ${h.eqOrder('')}`),
  ]);
  const pages = Math.max(1, Math.ceil(total.n / AUDIT_PAGE));
  res.render('audit', { title: 'Nhật ký hệ thống', rows, q, page, pages, total: total.n, users, equipment, pageSize: AUDIT_PAGE });
});

async function auditExport(req) {
  const q = readAuditQuery(req.query);
  const f = await auditFilter(q);
  const rows = await db.many(`SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ${f.sql}
                              ORDER BY a.created_at DESC, a.id DESC LIMIT 100000`, f.params);
  const columns = [{ header: 'Thời gian', width: 18 }, { header: 'Người thực hiện', width: 22 }, { header: 'Thao tác', width: 16 },
    { header: 'Đối tượng', width: 16 }, { header: 'Mã đối tượng', width: 10 }, { header: 'Chi tiết', width: 80 }];
  const cells = rows.map((r) => [h.fmtDateTime(r.created_at), r.full_name || '', h.labels.action[r.action] || r.action,
    h.labels.entity[r.entity] || r.entity, r.entity_id, r.details || '']);
  await audit(req, 'export', 'audit', null, `Xuất ${rows.length} dòng nhật ký`);
  return { columns, cells };
}

router.get('/audit/export.csv', requirePerm('audit.view'), async (req, res) => {
  const { columns, cells } = await auditExport(req);
  sendCsv(res, `nhat-ky-he-thong-${h.todayVN()}.csv`, columns, cells);
});

router.get('/audit/export.xlsx', requirePerm('audit.view'), async (req, res) => {
  const { columns, cells } = await auditExport(req);
  sendXlsx(res, `nhat-ky-he-thong-${h.todayVN()}.xlsx`, [{ name: 'Nhật ký', columns, rows: cells }]);
});

module.exports = router;
