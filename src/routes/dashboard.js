const express = require('express');
const db = require('../db');
const h = require('../helpers');

const router = express.Router();

router.get('/', async (req, res) => {
  const today = h.todayVN();
  const soon = h.addDays(today, h.ALERT_DAYS);
  const [counts, calOverdue, calSoon, maintDue, openIssues, active, recent] = await Promise.all([
    db.one(`SELECT
        COUNT(*) FILTER (WHERE status <> 'retired') AS total,
        COUNT(*) FILTER (WHERE status = 'in_use') AS in_use,
        COUNT(*) FILTER (WHERE status IN ('broken', 'maintenance')) AS down,
        COUNT(*) FILTER (WHERE status <> 'retired' AND requires_calibration AND next_calibration_date < $1) AS cal_overdue,
        COUNT(*) FILTER (WHERE status <> 'retired' AND requires_calibration AND next_calibration_date BETWEEN $1 AND $2) AS cal_soon,
        COUNT(*) FILTER (WHERE status <> 'retired' AND requires_maintenance AND next_maintenance_date <= $2) AS maint_due
      FROM equipment`, [today, soon]),
    db.many(`SELECT id, code, name, location, next_calibration_date FROM equipment
             WHERE status <> 'retired' AND requires_calibration AND next_calibration_date < $1 ORDER BY next_calibration_date LIMIT 10`, [today]),
    db.many(`SELECT id, code, name, location, next_calibration_date FROM equipment
             WHERE status <> 'retired' AND requires_calibration AND next_calibration_date BETWEEN $1 AND $2 ORDER BY next_calibration_date LIMIT 10`, [today, soon]),
    db.many(`SELECT id, code, name, next_maintenance_date FROM equipment
             WHERE status <> 'retired' AND requires_maintenance AND next_maintenance_date <= $1 ORDER BY next_maintenance_date LIMIT 10`, [soon]),
    db.many(`SELECT m.id, m.title, m.kind, m.status, m.reported_date, e.id AS equipment_id, e.code FROM maintenance m
             JOIN equipment e ON e.id = m.equipment_id
             WHERE m.status <> 'done' AND m.kind <> 'preventive' ORDER BY m.reported_date LIMIT 10`),
    db.many(`SELECT l.id, l.start_at, l.purpose, l.user_id, e.id AS equipment_id, e.code, e.name, u.full_name AS user_name FROM usage_logs l
             JOIN equipment e ON e.id = l.equipment_id LEFT JOIN users u ON u.id = l.user_id
             WHERE l.end_at IS NULL ORDER BY l.start_at LIMIT 10`),
    db.many(`SELECT status, COUNT(*) AS n FROM equipment GROUP BY status`),
  ]);
  const byStatus = Object.fromEntries(recent.map((r) => [r.status, r.n]));
  const st = require('../storage');
  const storage = req.user && req.user.role === 'admin' ? await st.storageUsage().catch(() => null) : null;
  const qcTodo = (await require('../qc').overview(today)).todo;
  const care = await require('../care').overview();
  const mooneyTodo = (await require('../mooney-store').overview()).todo;
  const p0 = await require('../p0-store').overview();
  const env = await require('../env-store').overview(req.user);
  const pressureTrends = await require('../pressure-store').trends();
  res.render('dashboard', { title: 'Tổng quan', env, p0, pressureTrends, mooneyTodo, qcTodo, care, counts, calOverdue, calSoon, maintDue, openIssues, active, byStatus, today, storage, fmtBytes: st.fmtBytes });
});

module.exports = router;
