'use strict';
// Kiểm nghiệm viên chỉ THAO TÁC trên thiết bị thuộc chỉ tiêu được cấp (và thiết bị dùng chung). Xem hồ sơ thì không giới hạn.
const db = require('./db');
const { getSetting } = require('./settings');

// null = không giới hạn; Set = các thiết bị được thao tác.
async function loadScope(user) {
  if (!user || user.role !== 'analyst' || !(await getSetting('knv_scope')).enabled) return null;
  const rows = await db.many(
    `SELECT DISTINCT pe.equipment_id AS id FROM test_param_equipment pe JOIN test_params p ON p.id = pe.param_id
     WHERE p.active AND (p.shared OR EXISTS (SELECT 1 FROM user_test_params u WHERE u.param_id = p.id AND u.user_id = $1))`, [user.id]);
  return new Set(rows.map((r) => r.id));
}
const canUse = (user, equipmentId) => !!user && (!user.scope || user.scope.has(Number(equipmentId)));

const list = (v) => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const one = async (sql, id) => list((await db.one(sql, [id]) || {}).id);
const item = (id) => one('SELECT equipment_id AS id FROM equipment_check_items WHERE id = $1', id);
const N = '(\\d{1,9})';
// [phương thức, đường dẫn, (khớp, req) => các mã thiết bị]. Đường dẫn ghi dữ liệu không có ở đây thì KNV đang bị giới hạn không dùng được.
const RULES = [
  ['GET', '/(?:checks|usage|maintenance)/new', (m, req) => list(req.query.equipment_id)],
  ['GET', '/usage/export\\.(?:xlsx|csv)', (m, req) => list(req.query.equipment_id)],
  ['POST', '/checks(?:/evaluate)?', (m, req) => list(req.body && req.body.equipment_id)],
  ['POST', '/usage', (m, req) => list(req.body && req.body.equipment_id)],
  ['POST', '/usage/start', (m, req) => list(req.body && req.body.equipment_id)],
  ['POST', `/usage/${N}/finish`, () => []],          // người bắt đầu, hoặc người được cấp máy này: kiểm tra ở route
  ['POST', '/maintenance', () => []],                // có tệp đính kèm nên kiểm tra ở route, sau khi đọc biểu mẫu
  ['POST', '/care/idle', (m, req) => list(req.body && req.body.equipment_ids)],
  ['POST', `/care/${N}(?:/idle/remove)?`, (m) => [m[1]]],
  ['POST', `/care/logs/${N}/cancel`, (m) => one('SELECT equipment_id AS id FROM maintenance_task_logs WHERE id = $1', m[1])],
  ['POST', `/care/pressure/${N}/cancel`, (m) => one('SELECT equipment_id AS id FROM pressure_checks WHERE id = $1', m[1])],
  ['POST', `/care/p0/${N}/cancel`, (m) => one('SELECT equipment_id AS id FROM p0_daily_checks WHERE id = $1', m[1])],
  ['GET', `/p0/${N}/gauge`, (m) => [m[1]]],
  ['POST', `/p0/${N}/gauge`, (m) => [m[1]]],
  ['GET', `/qc/${N}/limits/new`, (m) => item(m[1])],
  ['POST', `/qc/${N}(?:/limits)?`, (m) => item(m[1])],
  ['POST', `/qc/limits/${N}/values`, (m) => one('SELECT equipment_id AS id FROM qc_limits WHERE id = $1', m[1])],
  ['POST', `/qc/results/${N}/(?:extra|handling|ca)`, (m) => one('SELECT equipment_id AS id FROM checks WHERE id = $1', m[1])],
  ['GET', `/mooney/${N}/(?:torque|temp)`, (m) => [m[1]]],
  ['POST', `/mooney/${N}/(?:torque|temp)`, (m) => [m[1]]],
  // Môi trường: phân quyền theo khu vực, kiểm tra ở route.
  ['POST', `/env/${N}/(?:new|review)`, () => []],
  ['POST', `/env/readings/${N}/(?:edit|seen)`, () => []],
].map(([method, p, ids]) => ({ method, re: new RegExp(`^${p}/?$`, 'i'), ids }));

const deny = (res, message) => res.status(403).render('error', { title: 'Không có quyền', message });

async function guard(req, res, next) {
  if (!req.user || !req.user.scope) return next();
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  for (const r of RULES) {
    const m = r.method === method && r.re.exec(req.path);
    if (!m) continue;
    const bad = (await r.ids(m, req)).filter((id) => /^\d{1,9}$/.test(String(id)) && !canUse(req.user, id)).map(Number);
    if (!bad.length) return next();
    const codes = (await db.many('SELECT code FROM equipment WHERE id = ANY($1::int[]) ORDER BY code', [bad])).map((x) => x.code);
    if (!codes.length) return next(); // không có thiết bị này: để route báo như thường lệ
    return deny(res, `${codes.join(', ')} không thuộc chỉ tiêu bạn được cấp. Bạn vẫn xem được hồ sơ. Cần thao tác thì liên hệ quản trị viên.`);
  }
  return method === 'GET' ? next() : deny(res, 'Tài khoản của bạn không có quyền thực hiện thao tác này.');
}

module.exports = { loadScope, canUse, guard };
