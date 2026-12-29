// Đợt 4b bổ sung – Cấu hình giới hạn áp suất khí máy Mooney Wallace (Quản trị viên, Phụ trách thiết bị).
// Đổi giới hạn = thêm dòng mới có ngày bắt đầu; kết quả đã ghi giữ giới hạn cũ.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const P = require('../pressure');
const PS = require('../pressure-store');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const manage = requirePerm('maintenance.write');
const KEYS = ['nominal', 'lower_limit', 'upper_limit'];

async function render(res, status, form = null, error = null) {
  const today = h.todayVN(), by = new Map();
  (await PS.limits()).forEach((l) => { if (!by.has(l.equipment_id)) by.set(l.equipment_id, { id: l.equipment_id, code: l.code, name: l.eq_name, all: [] }); by.get(l.equipment_id).all.push(l); });
  const machines = [...by.values()].map((m) => ({ ...m, cur: Object.fromEntries(Object.keys(P.POS).map((p) => [p, P.limitAt(m.all, p, today) || m.all.find((l) => l.position === p)])), history: m.all.slice().reverse() }));
  res.status(status).render('care/pressure-limits', { title: 'Giới hạn áp suất khí', machines, today, form, error, P });
}

router.get('/pressure-limits', manage, (req, res) => render(res, 200));

router.post('/pressure-limits/:id', manage, async (req, res, next) => {
  const all = /^\d{1,9}$/.test(req.params.id) ? await PS.limits([Number(req.params.id)]) : [];
  if (!all.length) return next();
  const e = { id: all[0].equipment_id, code: all[0].code }, today = h.todayVN();
  const unit = h.oneOf(req.body.unit, Object.keys(P.UNITS), null), from = h.dateOrNull(req.body.active_from) || today;
  const bad = (m) => render(res, 400, { ...req.body, id: e.id }, `${e.code}: ${m}.`);
  if (!unit) return bad('chọn đơn vị');
  if (from < today) return bad('ngày bắt đầu áp dụng không được ở quá khứ');
  const errors = [], rows = [];
  for (const [position, label] of Object.entries(P.POS)) {
    const old = P.limitAt(all, position, from), v = {};
    for (const k of KEYS) { const x = P.parseValue(req.body[`${position}_${k}`], unit); if (x.value === undefined) errors.push(`${label}: ${x.empty ? 'nhập đủ danh định và 2 giới hạn' : x.error}`); else v[k] = x.value; }
    if (KEYS.some((k) => v[k] === undefined)) continue;
    // Chỉ đổi đơn vị mà giữ nguyên số cũ → dùng số chuẩn của đơn vị mới.
    if (old && old.unit !== unit && KEYS.every((k) => v[k] === old[k])) Object.assign(v, P.DEFAULTS[unit][position]);
    if (!(v.lower_limit < v.upper_limit && v.nominal >= v.lower_limit && v.nominal <= v.upper_limit)) { errors.push(`${label}: giới hạn dưới phải nhỏ hơn giới hạn trên và danh định nằm giữa`); continue; }
    if (!old || old.unit !== unit || KEYS.some((k) => v[k] !== old[k])) rows.push({ position, label, old, v });
  }
  if (errors.length) return bad([...new Set(errors)].join('; '));
  if (!rows.length) { flash(req, 'info', `${e.code}: không có gì thay đổi.`); return res.redirect('/pressure-limits'); }
  await db.tx(async (t) => {
    for (const r of rows) await t.query('INSERT INTO pressure_limits (equipment_id, position, unit, nominal, lower_limit, upper_limit, active_from, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)', [e.id, r.position, unit, r.v.nominal, r.v.lower_limit, r.v.upper_limit, from, req.user.id]);
  });
  const say = (l) => `${P.fv(l.nominal, l.unit)} (${P.range(l)}) ${l.unit}`;
  await audit(req, 'update', 'pressure', e.id, `${e.code} – giới hạn áp suất từ ${h.fmtDate(from)}: ${rows.map((r) => `${r.label} ${r.old ? `${say(r.old)} → ` : ''}${say({ ...r.v, unit })}`).join('; ')}`);
  flash(req, 'success', `Đã lưu giới hạn áp suất ${e.code}, áp dụng từ ${h.fmtDate(from)}. Kết quả đã ghi giữ nguyên đánh giá.`);
  res.redirect('/pressure-limits');
});

module.exports = router;
