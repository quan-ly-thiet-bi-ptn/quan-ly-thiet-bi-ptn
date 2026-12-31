// Màn hình thao tác nhanh trên điện thoại: quét mã, chọn thiết bị, vào thẳng biểu mẫu sẵn có.
// Chỉ đọc và dẫn đường; quyền ghi vẫn do các biểu mẫu và scope.guard kiểm tra.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { can, flash } = require('../middleware');
const { canUse } = require('../scope');
const { useStatus } = require('../use-status');

const router = express.Router();

const TASKS = {
  'kiem-tra': { title: 'Chọn thiết bị cần kiểm tra', perm: 'check.create', url: (id) => `/checks/new?equipment_id=${id}`, fit: (e) => e.requires_intermediate_check || e.check_template_id || e.has_items },
  'bao-hu': { title: 'Chọn thiết bị bị hư', perm: 'incident.create', url: (id) => `/maintenance/new?equipment_id=${id}&kind=incident`, fit: () => true },
  'su-dung': { title: 'Chọn thiết bị bắt đầu sử dụng', perm: 'usage.create', feature: 'usage_log', url: (id) => `/thao-tac/${id}`, fit: (e) => e.status !== 'broken' },
};

// Việc đến hạn mà người này làm được. Mỗi thiết bị và việc một dòng, trễ hạn lên trước.
async function todoFor(user, byCode, today) {
  const [care, qc, mooney, p0] = await Promise.all([require('../care').overview(), require('../qc').overview(today), require('../mooney-store').overview(), require('../p0-store').overview()]);
  const out = [];
  care.machines.forEach((m) => {
    if (!m.todo && !m.overdue) return;
    out.push({ code: m.code, name: m.name, what: m.overdue ? `Bảo trì: ${m.overdue} việc quá hạn` : `Bảo trì hôm nay: ${m.todo} việc`, url: `/care/${m.id}`, late: m.overdue > 0 });
  });
  [...qc.todo, ...mooney.todo, ...p0.todo].filter((t) => /KNV/.test(t.who || '')).forEach((t) => out.push({ code: t.code, name: t.name, what: t.what, url: t.url, late: !!t.late }));
  const env = await require('../env-store').overview(user);
  const mine = [...env.notices.map((r) => ({ code: r.area_code, name: r.area_name, what: `Môi trường ${require('../env').GRADE[r.grade]} lúc ${r.time} ${h.fmtDate(r.date)}`, url: `/env#thong-bao`, late: r.grade === 'fail' })), ...env.todo];
  return [...out.filter((t) => byCode.has(t.code)), ...mine].sort((a, b) => Number(b.late) - Number(a.late));
}

router.get('/thao-tac', async (req, res) => {
  const today = h.todayVN();
  let key = Object.hasOwn(TASKS, String(req.query.viec)) ? String(req.query.viec) : null;
  if (key && (!can(req.user, TASKS[key].perm) || (TASKS[key].feature && !res.locals.features[TASKS[key].feature]))) key = null;
  const task = key ? TASKS[key] : null;
  const all = (await db.many(
    `SELECT e.id, e.code, e.name, e.location, e.status, e.requires_intermediate_check, e.check_template_id, e.requires_calibration, e.next_calibration_date, e.next_intermediate_check_date,
            EXISTS (SELECT 1 FROM equipment_check_items i WHERE i.equipment_id = e.id AND i.active) AS has_items
     FROM equipment e WHERE e.status <> 'retired' ORDER BY e.code`)).filter((e) => canUse(req.user, e.id));
  const list = (task ? all.filter(task.fit) : all).map((e) => ({ ...e, url: task ? task.url(e.id) : `/thao-tac/${e.id}`, stop: useStatus(e, today).stop[0] || null }));
  const todo = task ? [] : await todoFor(req.user, new Set(all.map((e) => e.code)), today);
  const names = new Map(all.map((e) => [e.id, e]));
  const running = task || !res.locals.features.usage_log ? [] : (await db.many('SELECT l.id, l.equipment_id, l.start_at, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.end_at IS NULL ORDER BY l.start_at'))
    .filter((l) => names.has(l.equipment_id)).map((l) => ({ ...l, code: names.get(l.equipment_id).code, name: names.get(l.equipment_id).name }));
  res.render('quick/index', { title: task ? task.title : 'Thao tác nhanh', task, list, todo, running, fmtSpan: require('../usage-hours').fmtSpan });
});

router.get('/thao-tac/quet', (req, res) => res.render('quick/scan', { title: 'Quét mã thiết bị' }));

router.get('/thao-tac/ma/:token', async (req, res) => {
  const t = String(req.params.token).toLowerCase();
  const e = /^[a-f0-9]{8,32}$/.test(t) ? await db.one('SELECT id FROM equipment WHERE public_token = $1', [t]) : null;
  // Nhiệt ẩm kế của khu vực môi trường: mở thẳng màn hình nhập số liệu.
  const ES = require('../env-store'), area = e && await ES.areaOfDevice(e.id);
  if (area && ES.canEnter(req.user, area)) return res.redirect(`/env/${area.id}/new`);
  if (e) return res.redirect(`/thao-tac/${e.id}`);
  flash(req, 'error', 'Mã QR này không thuộc thiết bị nào trong phần mềm. Quét lại hoặc tìm theo mã thiết bị.');
  res.redirect('/thao-tac/quet');
});

router.get('/thao-tac/:id', async (req, res, next) => {
  if (!/^\d{1,9}$/.test(req.params.id)) return next();
  const e = await db.one('SELECT * FROM equipment WHERE id = $1', [req.params.id]);
  if (!e) return next();
  const today = h.todayVN();
  const [current, checkIssues, kinds, active] = await Promise.all([
    require('../cal-current').currentCertificates(db, e.id, today),
    require('./checks-items').openCheckIssues(e.id),
    db.many('SELECT DISTINCT method FROM equipment_check_items WHERE equipment_id = $1 AND active', [e.id]),
    db.many('SELECT l.id, l.user_id, l.start_at, u.full_name AS user_name FROM usage_logs l LEFT JOIN users u ON u.id = l.user_id WHERE l.equipment_id = $1 AND l.end_at IS NULL ORDER BY l.start_at', [e.id]),
  ]);
  const P0S = require('../p0-store'), p0 = await P0S.isP0(e.id) ? { day: await P0S.dayState(e.id, today), qc: await P0S.qcToday(e.id) } : null;
  const has = new Set(kinds.map((k) => k.method)), ES = require('../env-store'), envArea = await ES.areaOfDevice(e.id);
  res.render('quick/equipment', { envArea: envArea && ES.canEnter(req.user, envArea) ? envArea : null, fmtSpan: require('../usage-hours').fmtSpan, p0, P0: require('../p0'),
    title: `${e.code} – ${e.name}`, e, active, use: useStatus(e, today, { calPoints: current.points, checkIssues }),
    hasItems: has.size > 0, hasQc: has.has('xchart'), hasMooney: Object.keys(require('../check-eval').MOONEY).some((m) => has.has(m)),
  });
});

module.exports = router;
