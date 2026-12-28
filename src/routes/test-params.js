// Chỉ tiêu thử nghiệm: gắn thiết bị với chỉ tiêu, bật giới hạn thao tác của kiểm nghiệm viên. Mọi thay đổi ghi Nhật ký hệ thống (A8).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const SEED = require('../test-params-seed');
const { getSetting, setSetting } = require('../settings');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const manage = requirePerm('catalog.manage'); // PT.TB, quản trị viên
const admin = requirePerm('users.manage');
const clean = (v, n) => (h.str(v, n) || '').replace(/\s+/g, ' ').trim();
const ids = (v) => [...new Set(h.arr(v).map((x) => h.intOrNull(x)).filter(Boolean))];

const equipmentList = () => db.many(`SELECT id, code, name, status FROM equipment WHERE status <> 'retired' ORDER BY ${h.eqOrder('')}`);
const paramsOf = (where = '', p = []) => db.many(
  `SELECT p.*, COALESCE((SELECT array_agg(e.code ORDER BY e.code) FROM test_param_equipment x JOIN equipment e ON e.id = x.equipment_id WHERE x.param_id = p.id), '{}') AS codes,
     COALESCE((SELECT array_agg(u.full_name ORDER BY u.full_name) FROM user_test_params x JOIN users u ON u.id = x.user_id WHERE x.param_id = p.id AND u.role = 'analyst' AND u.active), '{}') AS knv
   FROM test_params p ${where} ORDER BY p.active DESC, p.shared DESC, p.group_name NULLS LAST, p.id`, p);

// Việc còn thiếu trước khi bật giới hạn.
async function gaps() {
  const [knv, eq] = await Promise.all([
    db.many("SELECT u.id, u.full_name FROM users u WHERE u.role = 'analyst' AND u.active AND NOT EXISTS (SELECT 1 FROM user_test_params x JOIN test_params p ON p.id = x.param_id AND p.active WHERE x.user_id = u.id) ORDER BY u.full_name"),
    db.many(`SELECT e.id, e.code, e.name FROM equipment e WHERE e.status <> 'retired' AND NOT EXISTS (SELECT 1 FROM test_param_equipment x JOIN test_params p ON p.id = x.param_id AND p.active WHERE x.equipment_id = e.id) ORDER BY ${h.eqOrder('e')}`),
  ]);
  return { knv, eq };
}

router.get('/test-params', manage, async (req, res) => {
  res.render('test-params/index', { title: 'Chỉ tiêu thử nghiệm', params: await paramsOf(), gaps: await gaps(), scope: await getSetting('knv_scope') });
});

router.post('/test-params/scope', admin, async (req, res) => {
  const on = req.body.enabled === '1';
  if (on && !(await db.one('SELECT 1 AS x FROM test_param_equipment x JOIN test_params p ON p.id = x.param_id WHERE p.active LIMIT 1'))) {
    flash(req, 'error', 'Chưa có chỉ tiêu nào gắn thiết bị. Lập bảng chỉ tiêu trước khi bật.');
    return res.redirect('/test-params');
  }
  if (on !== !!(await getSetting('knv_scope')).enabled) {
    await setSetting('knv_scope', { enabled: on });
    await audit(req, 'update', 'settings', null, `Giới hạn kiểm nghiệm viên theo chỉ tiêu: ${on ? 'BẬT' : 'TẮT'}`);
  }
  flash(req, 'success', on ? 'Đã bật. Kiểm nghiệm viên chỉ thao tác trên thiết bị thuộc chỉ tiêu được cấp và thiết bị dùng chung.' : 'Đã tắt. Kiểm nghiệm viên thao tác được trên mọi thiết bị.');
  res.redirect('/test-params');
});

// ---------- Bảng đề xuất: xem, sửa dấu chọn rồi mới áp dụng ----------
async function proposal() {
  const [eqs, have] = await Promise.all([equipmentList(), db.many('SELECT lower(name) AS n FROM test_params')]);
  const byCode = new Map(eqs.map((e) => [e.code, e])), names = new Set(have.map((x) => x.n)), used = new Set();
  const rows = SEED.map((s, i) => ({ ...s, i, exists: names.has(s.name.toLowerCase()), found: s.eq.map((c) => byCode.get(c)).filter(Boolean), missing: s.eq.filter((c) => !byCode.has(c)) }));
  rows.forEach((r) => r.found.forEach((e) => used.add(e.id)));
  return { rows, eqs, left: eqs.filter((e) => !used.has(e.id)) };
}
router.get('/test-params/proposal', admin, async (req, res) => {
  res.render('test-params/proposal', { title: 'Bảng đề xuất chỉ tiêu – thiết bị', ...(await proposal()) });
});
router.post('/test-params/proposal', admin, async (req, res) => {
  const { rows } = await proposal();
  const picked = rows.filter((r) => !r.exists && req.body[`use_${r.i}`] === '1').map((r) => { const s = new Set(ids(req.body[`eq_${r.i}`])); return { ...r, take: r.found.filter((e) => s.has(e.id)) }; });
  if (!picked.length) { flash(req, 'error', 'Chưa chọn chỉ tiêu nào để thêm.'); return res.redirect('/test-params/proposal'); }
  const made = [];
  await db.tx(async (t) => {
    for (const r of picked) {
      const x = await t.query('INSERT INTO test_params (name, group_name, shared, notes, created_by) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING RETURNING id', [r.name, r.group, !!r.shared, r.note || null, req.user.id]);
      if (!x.rows.length) continue;
      await t.query('INSERT INTO test_param_equipment (param_id, equipment_id) SELECT $1, unnest($2::int[])', [x.rows[0].id, r.take.map((e) => e.id)]);
      made.push({ ...r, id: x.rows[0].id });
    }
  });
  for (const r of made) await audit(req, 'create', 'test_param', r.id, `${r.name} (từ bảng đề xuất): ${r.take.map((e) => e.code).join(', ') || 'chưa gắn thiết bị'}`);
  flash(req, 'success', `Đã thêm ${made.length} chỉ tiêu. Bấm tên chỉ tiêu để sửa tiếp.`);
  res.redirect('/test-params');
});

// ---------- Thêm, sửa, xoá ----------
async function form(res, status, x, error = null) {
  res.status(status).render('test-params/form', { title: x.id ? `Chỉ tiêu ${x.name}` : 'Thêm chỉ tiêu', x, error, eqs: await equipmentList(), groups: (await db.many('SELECT DISTINCT group_name AS g FROM test_params WHERE group_name IS NOT NULL ORDER BY 1')).map((r) => r.g) });
}
const read = (b) => ({ name: clean(b.name, 120), group_name: clean(b.group_name, 80) || null, shared: b.shared === '1', active: b.active === '1', notes: h.str(b.notes, 500), eq: ids(b.equipment_ids) });
const load = async (id) => {
  const x = /^\d{1,9}$/.test(String(id)) && await db.one('SELECT * FROM test_params WHERE id = $1', [id]);
  if (x) x.eq = (await db.many('SELECT equipment_id AS id FROM test_param_equipment WHERE param_id = $1', [x.id])).map((r) => r.id);
  return x || null;
};
async function save(req, x, id) {
  if (!x.name) return 'Nhập tên chỉ tiêu.';
  if (await db.one('SELECT 1 AS x FROM test_params WHERE lower(name) = lower($1) AND id <> $2', [x.name, id || 0])) return `Đã có chỉ tiêu “${x.name}”.`;
  const pid = await db.tx(async (t) => {
    const v = [x.name, x.group_name, x.shared, x.active, x.notes];
    const r = id ? await t.query('UPDATE test_params SET name = $1, group_name = $2, shared = $3, active = $4, notes = $5 WHERE id = $6 RETURNING id', [...v, id])
      : await t.query('INSERT INTO test_params (name, group_name, shared, active, notes, created_by) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [...v, req.user.id]);
    const p = r.rows[0].id;
    // Thiết bị đã ngưng sử dụng không hiện trên biểu mẫu → giữ nguyên liên kết cũ.
    await t.query("DELETE FROM test_param_equipment WHERE param_id = $1 AND equipment_id IN (SELECT id FROM equipment WHERE status <> 'retired')", [p]);
    await t.query('INSERT INTO test_param_equipment (param_id, equipment_id) SELECT $1, id FROM equipment WHERE id = ANY($2::int[]) ON CONFLICT DO NOTHING', [p, x.eq]);
    return p;
  });
  const [p] = await paramsOf('WHERE p.id = $1', [pid]);
  await audit(req, id ? 'update' : 'create', 'test_param', pid, `${p.name}${p.shared ? ' (dùng chung)' : ''}${p.active ? '' : ' (ngừng dùng)'}: ${p.codes.join(', ') || 'chưa gắn thiết bị'}`);
  flash(req, 'success', `Đã lưu chỉ tiêu ${p.name}: ${p.codes.length} thiết bị.`);
  return null;
}
router.get('/test-params/new', manage, (req, res) => form(res, 200, { active: true, eq: [] }));
router.post('/test-params', manage, async (req, res) => {
  const x = read(req.body), err = await save(req, x, null);
  return err ? form(res, 400, x, err) : res.redirect('/test-params');
});
router.get('/test-params/:id/edit', manage, async (req, res, next) => {
  const x = await load(req.params.id);
  return x ? form(res, 200, x) : next();
});
router.post('/test-params/:id', manage, async (req, res, next) => {
  const cur = await load(req.params.id);
  if (!cur) return next();
  const x = read(req.body), err = await save(req, x, cur.id);
  return err ? form(res, 400, { ...x, id: cur.id }, err) : res.redirect('/test-params');
});
router.post('/test-params/:id/delete', manage, async (req, res, next) => {
  const x = await load(req.params.id);
  if (!x) return next();
  const n = (await db.one('SELECT COUNT(*)::int AS n FROM user_test_params WHERE param_id = $1', [x.id])).n;
  if (n) { flash(req, 'error', `“${x.name}” đang cấp cho ${n} tài khoản. Bỏ cấp trước, hoặc bỏ chọn “Đang dùng”.`); return res.redirect('/test-params'); }
  await db.query('DELETE FROM test_params WHERE id = $1', [x.id]);
  await audit(req, 'delete', 'test_param', x.id, x.name);
  flash(req, 'success', `Đã xoá chỉ tiêu “${x.name}”. Hồ sơ thiết bị không đổi.`);
  res.redirect('/test-params');
});

module.exports = router;
