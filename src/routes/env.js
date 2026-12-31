// Đợt 7 – Theo dõi điều kiện môi trường (TT 14, QF 14-01).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const E = require('../env');
const M = require('../env-month');
const S = require('../env-store');
const { renderEnv } = require('../env-svg');
const { isWorkday } = require('../maint-tasks');
const { getSetting } = require('../settings');
const { requirePerm, flash, audit } = require('../middleware');
const { sendXlsx } = require('../xlsx');

const router = express.Router();
const manage = requirePerm('env.manage');
const validMonth = (s) => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s) && s >= '2020-01';
const monthOf = (q) => { const m = h.todayVN().slice(0, 7); return validMonth(q) && q <= m ? q : m; };
const shift = (m, n) => h.addMonths(`${m}-01`, n).slice(0, 7);
const vm = (m) => m.split('-').reverse().join('/');
const deny = (res, message) => res.status(403).render('error', { title: 'Không có quyền', message });
const NO_AREA = 'Bạn không được phân công nhập số liệu khu vực này. Liên hệ phụ trách thiết bị.';
const say = (r) => `đọc ${h.fmtNum(r.temp_read)} °C${r.rh_read === null || r.rh_read === undefined ? '' : `; ${h.fmtNum(r.rh_read)} %RH`} → thực ${h.fmtNum(r.temp_true)} °C${r.rh_true === null || r.rh_true === undefined ? '' : `; ${h.fmtNum(r.rh_true)} %RH`}: ${E.GRADE[r.grade]}`;
const at = (r) => { const s = r.at || r.local; return `${h.fmtDate(s.slice(0, 10))} ${s.slice(11, 16)}`; };

router.param('id', async (req, res, next, id) => {
  try { req.area = await S.area(id); if (req.area) next(); else next('route'); } catch (e) { next(e); }
});

router.get('/env', async (req, res) => {
  const o = await S.overview(req.user), from = h.addDays(o.today, -14), to = h.addDays(o.today, 60);
  const off = S.isManager(req.user) ? await db.many('SELECT d.off_date::text AS off_date, d.reason, u.full_name AS by FROM env_off_days d LEFT JOIN users u ON u.id = d.created_by WHERE d.off_date BETWEEN $1::date AND $2::date ORDER BY d.off_date', [from, to]) : [];
  const stopped = S.isManager(req.user) ? (await S.areas()).filter((a) => !a.active) : [];
  res.render('env/index', { title: 'Môi trường', o, off, stopped, E });
});

// ---------- Ngày không làm việc ----------
router.post('/env/days', manage, async (req, res) => {
  const d = h.dateOrNull(req.body.off_date), today = h.todayVN();
  const bad = (m) => { flash(req, 'error', m); return res.redirect('/env#ngay-nghi'); };
  if (!d || d < h.addDays(today, -366) || d > h.addDays(today, 366)) return bad('Chọn ngày hợp lệ (trong vòng 1 năm).');
  if (req.body.remove === '1') {
    await db.query('DELETE FROM env_off_days WHERE off_date = $1', [d]);
    await audit(req, 'delete', 'env_area', null, `Môi trường: bỏ đánh dấu “Không làm việc” ngày ${h.fmtDate(d)}`);
    flash(req, 'success', `Ngày ${h.fmtDate(d)} tính lại là ngày làm việc.`);
    return res.redirect('/env#ngay-nghi');
  }
  if (!isWorkday(d, await getSetting('work_calendar'))) return bad(`${h.fmtDate(d)} đã là ngày nghỉ theo lịch ở trang Cấu hình.`);
  const reason = h.str(req.body.reason, 200);
  await db.query('INSERT INTO env_off_days (off_date, reason, created_by) VALUES ($1, $2, $3) ON CONFLICT (off_date) DO UPDATE SET reason = EXCLUDED.reason, created_by = EXCLUDED.created_by', [d, reason, req.user.id]);
  await audit(req, 'create', 'env_area', null, `Môi trường: đánh dấu “Không làm việc” ngày ${h.fmtDate(d)}${reason ? ` (${reason})` : ''}`);
  flash(req, 'success', `Đã đánh dấu ${h.fmtDate(d)} là “Không làm việc”.`);
  res.redirect('/env#ngay-nghi');
});

// ---------- Cấu hình khu vực ----------
const knvList = () => db.many("SELECT id, full_name FROM users WHERE active AND role = 'analyst' ORDER BY full_name");
const formOf = (a) => ({ ...a, temp_min: h.fmtNum(a.temp_min), temp_max: h.fmtNum(a.temp_max), rh_min: h.fmtNum(a.rh_min), rh_max: h.fmtNum(a.rh_max) });
const areaForm = async (res, status, a, errors = {}) => res.status(status).render('env/area-form', { title: a.id ? `Sửa ${a.name}` : 'Thêm khu vực', a, errors, knv: await knvList(), E });

// Số có dấu, phẩy hoặc chấm. → số | null (trống) | undefined (sai)
function dec(raw) {
  const s = String(raw ?? '').trim().replace(/−/g, '-').replace(/^([+-])\s+/, '$1');
  if (!s) return null;
  return /^[+-]?\d{1,4}([.,]\d{1,4})?$/.test(s) ? Number(s.replace(',', '.')) : undefined;
}

function readArea(b) {
  const e = {}, a = { name: h.str(b.name, 120), code: h.str(b.code, 30), rh_controlled: b.rh_controlled === '1', active: b.active === '1', notes: h.str(b.notes, 500), user_ids: [...new Set(h.arr(b.user_ids).map((x) => h.intOrNull(x)).filter(Boolean))] };
  if (!a.name) e.name = 'Nhập tên khu vực.';
  if (!a.code) e.code = 'Nhập mã khu vực.';
  const pair = (lo, hi, label, min, max) => {
    a[lo] = dec(b[lo]); a[hi] = dec(b[hi]);
    if (a[lo] === null || a[hi] === null || a[lo] === undefined || a[hi] === undefined) e[lo] = `${label}: nhập đủ 2 giới hạn bằng số.`;
    else if (a[lo] >= a[hi]) e[lo] = `${label}: giới hạn dưới phải nhỏ hơn giới hạn trên.`;
    else if (a[lo] < min || a[hi] > max) e[lo] = `${label}: giới hạn trong khoảng ${min} – ${max}.`;
  };
  pair('temp_min', 'temp_max', 'Nhiệt độ', -50, 100);
  if (a.rh_controlled) pair('rh_min', 'rh_max', 'Độ ẩm', 0, 100); else { a.rh_min = null; a.rh_max = null; }
  a.min_readings_per_day = /^\d{1,2}$/.test(String(b.min_readings_per_day || '').trim()) ? Number(b.min_readings_per_day) : 0;
  if (a.min_readings_per_day < 1 || a.min_readings_per_day > 12) e.min_readings_per_day = 'Từ 1 đến 12 lần mỗi ngày.';
  const times = String(b.reading_times || '').split(/[;,\s]+/).filter(Boolean).map((x) => x.replace(/^(\d):/, '0$1:'));
  if (times.some((x) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(x)) || times.length > 12) e.reading_times = 'Ghi giờ dạng 08:00; 14:00.';
  a.reading_times = times.sort().join('; ') || null;
  return { a, e };
}
const areaText = (a) => `${a.code} – ${a.name}: ${E.range(a.temp_min, a.temp_max, '°C')}${a.rh_controlled ? `; ${E.range(a.rh_min, a.rh_max, '%RH')}` : '; không kiểm soát độ ẩm'}; tối thiểu ${a.min_readings_per_day} lần/ngày${a.reading_times ? ` (${a.reading_times})` : ''}${a.active ? '' : '; ngừng theo dõi'}${a.user_ids.length ? `; ${a.user_ids.length} KNV được nhập` : ''}`;
// Thiết bị đang gắn có đủ chính xác cho giới hạn này không → câu cảnh báo | ''
function coarseText(a, dev) {
  if (!dev) return '';
  const b = E.bounds(E.limitsOf(a), dev), bad = [b.temp.coarse && `nhiệt độ U = ${h.fmtNum(b.temp.U)} °C`, b.rh && b.rh.coarse && `độ ẩm U = ${h.fmtNum(b.rh.U)} %RH`].filter(Boolean);
  return bad.length ? `${E.TOO_COARSE}: ${bad.join(', ')} (U từ nửa khoảng giới hạn trở lên).` : '';
}
async function saveArea(req, res, old) {
  const { a, e } = readArea(req.body);
  if (old) a.id = old.id;
  const dev = old ? S.current(await S.devices([old.id])) : null;
  if (!e.temp_min && a.rh_controlled && dev && dev.rh_u === null) e.rh_controlled = 'Thiết bị đang gắn chưa có U độ ẩm. Cập nhật hệ số thiết bị trước.';
  const show = () => areaForm(res, 400, { ...req.body, ...a, id: old && old.id, temp_min: req.body.temp_min, temp_max: req.body.temp_max, rh_min: req.body.rh_min, rh_max: req.body.rh_max, min_readings_per_day: req.body.min_readings_per_day, reading_times: req.body.reading_times, has_data: old && old.has_data }, e);
  if (Object.keys(e).length) return show();
  try {
    a.id = await db.tx(async (t) => {
      const v = [a.name, a.code, a.temp_min, a.temp_max, a.rh_controlled, a.rh_min, a.rh_max, a.min_readings_per_day, a.reading_times, a.active, a.notes];
      const id = old ? (await t.query('UPDATE env_areas SET name = $1, code = $2, temp_min = $3, temp_max = $4, rh_controlled = $5, rh_min = $6, rh_max = $7, min_readings_per_day = $8, reading_times = $9, active = $10, notes = $11, updated_at = now() WHERE id = $12 RETURNING id', [...v, old.id])).rows[0].id
        : (await t.query('INSERT INTO env_areas (name, code, temp_min, temp_max, rh_controlled, rh_min, rh_max, min_readings_per_day, reading_times, active, notes) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id', v)).rows[0].id;
      await t.query('DELETE FROM env_area_users WHERE area_id = $1', [id]);
      await t.query("INSERT INTO env_area_users (area_id, user_id) SELECT $1, id FROM users WHERE role = 'analyst' AND id = ANY($2::int[])", [id, a.user_ids]);
      return id;
    });
  } catch (err) {
    if (err.code !== '23505') throw err;
    e.code = 'Mã khu vực đã có.'; return show();
  }
  await audit(req, old ? 'update' : 'create', 'env_area', a.id, old ? `${areaText(old)} → ${areaText(a)}` : areaText(a));
  const c = coarseText(a, dev);
  if (c) flash(req, 'warning', `Đã lưu ${a.name}. ${c}`); else flash(req, 'success', `Đã lưu ${a.name}.${old ? ' Số liệu đã có giữ nguyên đánh giá.' : ' Tiếp theo: gắn thiết bị đo.'}`);
  res.redirect(old ? `/env/${a.id}` : `/env/areas/${a.id}/device`);
}
router.get('/env/areas/new', manage, (req, res) => areaForm(res, 200, { active: true, rh_controlled: true, min_readings_per_day: 2, reading_times: '08:00; 14:00', user_ids: [] }));
router.post('/env/areas', manage, (req, res) => saveArea(req, res, null));
router.get('/env/areas/:id/edit', manage, (req, res) => areaForm(res, 200, formOf(req.area)));
router.post('/env/areas/:id', manage, (req, res) => saveArea(req, res, req.area));
router.post('/env/areas/:id/delete', manage, async (req, res) => {
  const a = req.area;
  if (a.has_data) { flash(req, 'error', `${a.name} đã có số liệu nên không xoá được. Bỏ chọn “Đang theo dõi” để ngừng.`); return res.redirect(`/env/areas/${a.id}/edit`); }
  await db.query('DELETE FROM env_areas WHERE id = $1', [a.id]);
  await audit(req, 'delete', 'env_area', a.id, areaText(a));
  flash(req, 'success', `Đã xoá khu vực ${a.name}.`);
  res.redirect('/env');
});

// ---------- Gắn / đổi thiết bị, cập nhật hệ số ----------
const COEF = [['temp_correction', 'Số hiệu chính nhiệt độ', '°C'], ['temp_u', 'U nhiệt độ (k = 2)', '°C'], ['temp_resolution', 'Độ chia nhiệt độ', '°C'], ['rh_correction', 'Số hiệu chính độ ẩm', '%RH'], ['rh_u', 'U độ ẩm (k = 2)', '%RH'], ['rh_resolution', 'Độ chia độ ẩm', '%RH']];
async function deviceForm(req, res, status, form, errors = {}, info = {}) {
  const a = req.area, devs = await S.devices([a.id]), cur = S.current(devs);
  const list = await db.many(`SELECT e.id, e.code, e.name, e.status, e.next_calibration_date, (SELECT x.name FROM env_area_devices d JOIN env_areas x ON x.id = d.area_id WHERE d.equipment_id = e.id AND d.to_date IS NULL AND d.area_id <> $1 LIMIT 1) AS used_in
    FROM equipment e WHERE e.status <> 'retired' ORDER BY (e.name ILIKE '%ẩm%' OR e.name ILIKE '%nhiệt kế%') DESC, ${h.eqOrder('e')}`, [a.id]);
  const s = cur ? await S.suggest(cur.equipment_id, a) : null;
  res.status(status).render('env/device-form', { title: `Thiết bị đo – ${a.name}`, a, devs, cur, list, form, errors, info, diff: cur && S.certCheck(cur, s, a), COEF: COEF.filter((c) => a.rh_controlled || !c[0].startsWith('rh_')), coarse: coarseText(a, cur), E });
}
router.get('/env/areas/:id/device', manage, async (req, res) => {
  const a = req.area, cur = S.current(await S.devices([a.id])), today = h.todayVN(), f = (v) => (v === null || v === undefined ? '' : E.sg(v));
  const want = h.intOrNull(req.query.equipment_id) || (req.query.from === 'cert' && cur ? cur.equipment_id : null);
  let form = cur ? { ...cur, from_date: today, ...Object.fromEntries(COEF.map(([k]) => [k, k.endsWith('correction') ? f(cur[k]) : h.fmtNum(cur[k])])) } : { from_date: today }, info = {};
  if (want) {
    const s = await S.suggest(want, a), same = cur && cur.equipment_id === want;
    form = { equipment_id: want, from_date: today, temp_resolution: same ? h.fmtNum(cur.temp_resolution) : '', rh_resolution: same ? h.fmtNum(cur.rh_resolution) : '', cert_no: s ? s.cert_no : '', cert_date: s ? s.cert_date : '' };
    if (s && s.t) Object.assign(form, { temp_correction: E.sg(s.t.c), temp_u: h.fmtNum(s.t.U) });
    if (s && s.rh) Object.assign(form, { rh_correction: E.sg(s.rh.c), rh_u: h.fmtNum(s.rh.U) });
    info = { asked: true, s };
  }
  await deviceForm(req, res, 200, form, {}, info);
});
router.post('/env/areas/:id/device', manage, async (req, res) => {
  const a = req.area, b = req.body, e = {}, today = h.todayVN(), cur = S.current(await S.devices([a.id]));
  const eq = h.intOrNull(b.equipment_id) ? await db.one("SELECT id, code, status FROM equipment WHERE id = $1 AND status <> 'retired'", [h.intOrNull(b.equipment_id)]) : null;
  const from = h.dateOrNull(b.from_date), v = {};
  if (!eq) e.equipment_id = 'Chọn thiết bị.';
  else {
    const o = await db.one('SELECT x.name FROM env_area_devices d JOIN env_areas x ON x.id = d.area_id WHERE d.equipment_id = $1 AND d.to_date IS NULL AND d.area_id <> $2 LIMIT 1', [eq.id, a.id]);
    if (o) e.equipment_id = `${eq.code} đang dùng ở ${o.name}.`;
  }
  if (!from) e.from_date = 'Chọn ngày bắt đầu dùng.';
  else if (from > today) e.from_date = 'Ngày bắt đầu không được ở tương lai.';
  else if (cur && from < cur.from_date) e.from_date = `Không được trước ngày bắt đầu của thiết bị đang dùng (${h.fmtDate(cur.from_date)}).`;
  for (const [k, label] of COEF) {
    if (k.startsWith('rh_') && !a.rh_controlled) { v[k] = null; continue; }
    v[k] = dec(b[k]);
    if (v[k] === undefined || v[k] === null) e[k] = `${label}: nhập số.`;
    else if (!k.endsWith('correction') && v[k] <= 0) e[k] = `${label}: phải lớn hơn 0.`;
  }
  const cert_no = h.str(b.cert_no, 120), cert_date = h.dateOrNull(b.cert_date);
  if (!cert_no) e.cert_no = 'Nhập số giấy chứng nhận.';
  if (!cert_date) e.cert_date = 'Nhập ngày hiệu chuẩn.'; else if (cert_date > today) e.cert_date = 'Ngày hiệu chuẩn không được ở tương lai.';
  if (Object.keys(e).length) return deviceForm(req, res, 400, { ...b, equipment_id: h.intOrNull(b.equipment_id) }, e);
  const row = [a.id, eq.id, from, ...COEF.map(([k]) => v[k]), cert_no, cert_date, req.user.id];
  const { id, fixed } = await db.tx(async (t) => {
    await t.query('SELECT id FROM env_areas WHERE id = $1 FOR UPDATE', [a.id]);
    const c = (await t.query('SELECT d.id, d.equipment_id, EXISTS (SELECT 1 FROM env_readings r WHERE r.area_device_id = d.id) AS used FROM env_area_devices d WHERE d.area_id = $1 AND d.to_date IS NULL', [a.id])).rows[0];
    // Chưa có số liệu nào dùng dòng này: đây là sửa cấu hình, không phải đổi thiết bị.
    const edit = !!c && !c.used && (c.equipment_id === eq.id || from === cur.from_date);
    if (edit) {
      await t.query('UPDATE env_area_devices SET equipment_id = $12, from_date = LEAST(from_date, $2::date), temp_correction = $3, temp_u = $4, temp_resolution = $5, rh_correction = $6, rh_u = $7, rh_resolution = $8, cert_no = $9, cert_date = $10, created_by = $11, created_at = now() WHERE id = $1', [c.id, from, ...row.slice(3), eq.id]);
      return { id: c.id, fixed: true };
    }
    if (c) await t.query("UPDATE env_area_devices SET to_date = GREATEST(from_date, $2::date - 1) WHERE id = $1", [c.id, from]);
    return { id: (await t.query('INSERT INTO env_area_devices (area_id, equipment_id, from_date, temp_correction, temp_u, temp_resolution, rh_correction, rh_u, rh_resolution, cert_no, cert_date, created_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id', row)).rows[0].id };
  });
  const T = (d) => `${COEF.filter(([k]) => d[k] !== null && d[k] !== undefined).map(([k, l, u]) => `${l} ${k.endsWith('correction') ? E.sg(d[k]) : h.fmtNum(d[k])} ${u}`).join(', ')}, GCN ${d.cert_no || '—'}`;
  await audit(req, 'update', 'env_area', a.id, `${a.name}: ${cur ? `${cur.code} (${T(cur)}) → ` : ''}${eq.code} (${T({ ...v, cert_no })}), từ ${h.fmtDate(from)}`);
  const late = !fixed && cur ? (await db.one('SELECT COUNT(*)::int AS n FROM env_readings WHERE area_device_id = $1 AND measured_at >= $2::timestamptz', [cur.id, `${from}T00:00:00+07:00`])).n : 0;
  const text = `Đã lưu ${eq.code} cho ${a.name}, dùng từ ${h.fmtDate(from)}.${late ? ` ${late} số liệu đã nhập từ ngày này vẫn giữ hệ số cũ.` : ''}`;
  const c = coarseText(a, { ...v, id });
  flash(req, c ? 'warning' : 'success', c ? `${text} ${c}` : text);
  res.redirect(`/env/${a.id}`);
});

// ---------- Nhập nhanh ----------
async function entryForm(req, res, status, form, errors = {}, old = null) {
  const a = req.area, devs = await S.devices([a.id]), cur = S.current(devs), t = S.now();
  const L = old ? E.limitsOf({ ...old.limits, rh_controlled: old.limits.rh_min !== null }) : E.limitsOf(a);
  const D = devs.map((d) => ({ id: d.id, code: d.code, from: d.from_date, to: d.to_date, due: d.requires_calibration ? d.due_date : null, broken: ['broken', 'retired'].includes(d.status), b: E.bounds(L, d), rt: d.temp_resolution, rr: d.rh_resolution }));
  const at0 = String(form.measured_local || '').slice(0, 10), shown = (old && devs.find((d) => d.id === old.area_device_id)) || E.deviceAt(devs, at0) || cur;
  const count = old ? 0 : (await S.readings(a.id, t.today, t.today)).length;
  res.status(status).render('env/entry', { title: old ? 'Sửa số liệu môi trường' : `Nhập số liệu – ${a.name}`, a, lim: L, D, dev: shown, bounds: shown ? E.bounds(L, shown) : null, form, errors, old, count, now: t.local, hist: old ? await S.edits(old.id) : [], flag: old && at0 === old.date ? old.device_flag : shown ? E.deviceFlag(shown, at0) : null, E });
}
router.get('/env/:id/new', async (req, res) => {
  const a = req.area;
  if (!S.canEnter(req.user, a)) return deny(res, NO_AREA);
  if (!a.active) { flash(req, 'error', `${a.name} đã ngừng theo dõi.`); return res.redirect(`/env/${a.id}`); }
  await entryForm(req, res, 200, { measured_local: S.now().local });
});
router.post('/env/:id/new', async (req, res) => {
  const a = req.area;
  if (!S.canEnter(req.user, a)) return deny(res, NO_AREA);
  if (!a.active) { flash(req, 'error', `${a.name} đã ngừng theo dõi.`); return res.redirect(`/env/${a.id}`); }
  const { errors, row, warns } = await S.check(a, req.body);
  if (Object.keys(errors).length) return entryForm(req, res, 400, req.body, errors);
  let id;
  try { id = await S.insert(a.id, row, req.user.id); } catch (err) {
    if (err.code !== '23505') throw err;
    return entryForm(req, res, 400, req.body, { measured_local: `Đã có số liệu lúc ${at(row)}. Kiểm tra lại, không nhập trùng.` });
  }
  await audit(req, 'create', 'env_reading', id, `${a.name} ${at(row)}, ${row.dev.code}: ${say(row)}${row.device_flag ? `; ${E.FLAG[row.device_flag]}: ${row.flag_reason}` : ''}${row.action_taken ? `; đã làm: ${row.action_taken}` : ''}`);
  if (row.grade === 'fail') require('../notify').envFail(req, id);
  const tail = warns.length ? ` Kiểm tra lại số đọc: ${warns.join('; ')}.` : '';
  const head = `Đã lưu ${a.name}: ${say(row)}.`;
  if (row.grade === 'pass') flash(req, 'success', head + tail);
  else flash(req, row.grade === 'fail' ? 'error' : 'warning', `${head} ${row.grade === 'fail' ? 'Phần mềm đã báo PT.KT và PT.CL. Đo lại sau khi xử lý; khu vực trở lại bình thường khi có lần đo Đạt.' : E.WARN_TEXT}${tail}`);
  res.redirect('/env');
});

// ---------- Sửa số liệu ----------
async function loadReading(req, res, next) {
  const r = await S.reading(req.params.rid);
  if (!r) return next('route');
  req.reading = r; req.area = await S.area(r.area_id);
  next();
}
const NO_EDIT = 'Chỉ người nhập (trong ngày nhập) hoặc phụ trách thiết bị được sửa số liệu.';
router.get('/env/readings/:rid/edit', loadReading, async (req, res) => {
  const r = req.reading;
  if (!S.canEdit(req.user, r)) return deny(res, NO_EDIT);
  await entryForm(req, res, 200, { measured_local: r.at, temp_read: h.fmtNum(r.temp_read), rh_read: h.fmtNum(r.rh_read), note: r.note, action_taken: r.action_taken, flag_reason: r.flag_reason }, {}, r);
});
router.post('/env/readings/:rid/edit', loadReading, async (req, res) => {
  const r = req.reading, a = req.area;
  if (!S.canEdit(req.user, r)) return deny(res, NO_EDIT);
  const { errors, row } = await S.check(a, req.body, { old: r }), reason = h.str(req.body.edit_reason, 500);
  if (!reason) errors.edit_reason = 'Ghi lý do sửa.';
  if (Object.keys(errors).length) return entryForm(req, res, 400, req.body, errors, r);
  try { await S.update(r, row, { reason, userId: req.user.id }); } catch (err) {
    if (err.code !== '23505') throw err;
    return entryForm(req, res, 400, req.body, { measured_local: `Đã có số liệu khác lúc ${at(row)}.` }, r);
  }
  await audit(req, 'update', 'env_reading', r.id, `${a.name}: ${at(r)} ${say(r)} ⇒ ${at(row)} ${say(row)}. Lý do: ${reason}`);
  if (row.grade === 'fail' && r.grade !== 'fail') require('../notify').envFail(req, r.id);
  flash(req, row.grade === 'pass' ? 'success' : 'warning', `Đã sửa số liệu ${at(row)}: ${say(row)}.`);
  res.redirect(`/env/${a.id}?month=${row.local.slice(0, 7)}`);
});
router.post('/env/readings/:rid/seen', loadReading, async (req, res) => {
  const u = req.user, l = await S.leads(), may = ['kt', 'cl'].filter((k) => (k === 'kt' ? u.is_tech_lead : u.is_quality_lead) || (!l[k].length && S.isManager(u)));
  if (!may.length) return deny(res, 'Chỉ PT.KT, PT.CL xác nhận đã xem thông báo môi trường.');
  const n = await db.many('UPDATE env_notices SET seen_by = $1, seen_at = now() WHERE reading_id = $2 AND target = ANY($3::text[]) AND seen_at IS NULL RETURNING target', [u.id, req.reading.id, may]);
  if (n.length) await audit(req, 'update', 'env_reading', req.reading.id, `${req.area.name} ${at(req.reading)}: ${n.map((x) => E.TARGET[x.target]).join(', ')} đã xem thông báo ${E.GRADE[req.reading.grade]}`);
  res.redirect(req.body.back === 'home' ? '/' : '/env');
});

// ---------- Trang khu vực, xem xét tháng, bản in ----------
const chartsOf = (d) => {
  const last = d.m.heads[d.m.heads.length - 1];
  if (!d.readings.length || !last) return [];
  const b = E.bounds(d.m.L, d.devs.find((x) => x.id === d.readings[d.readings.length - 1].area_device_id));
  return ['temp', 'rh'].filter((k) => b[k]).map((k) => ({ kind: k, title: `${E.KIND[k].label} thực (${E.KIND[k].unit})`, svg: renderEnv(d.readings.filter((r) => r[`${k}_true`] !== null).map((r) => ({ at: r.at, value: r[`${k}_true`], grade: r[`${k}_grade`] })), b[k], { kind: k, month: d.m.month }) }));
};
router.get('/env/:id', async (req, res) => {
  const a = req.area, month = monthOf(req.query.month), d = await S.loadMonth(a, month), cur = S.current(d.devs);
  const recent = (await db.many(`SELECT DISTINCT ON (grade) id, grade, measured_at FROM env_readings WHERE area_id = $1 ORDER BY grade, measured_at DESC, id DESC`, [a.id])).map((r) => ({ ...r, at: h.tsToLocalInput(r.measured_at) }));
  const cert = cur && S.isManager(req.user) ? S.certCheck(cur, await S.suggest(cur.equipment_id, a), a) : null;
  res.render('env/show', { title: a.name, a, month, vm, prev: shift(month, -1), next: month < h.todayVN().slice(0, 7) ? shift(month, 1) : null, ...d, cur, cert, coarse: coarseText(a, cur), fail: E.openFail(recent), lines: cur ? E.lines(E.bounds(E.limitsOf(a), cur)) : null, charts: chartsOf(d), canEnter: S.canEnter(req.user, a) && a.active, canEdit: (r) => S.canEdit(req.user, r), isKT: S.isKT(req.user), flag: cur && E.deviceFlag(cur, h.todayVN()), statText: M.statText, E });
});
router.post('/env/:id/review', async (req, res) => {
  const a = req.area, month = req.body.month;
  if (!S.isKT(req.user)) return deny(res, 'Chỉ Phụ trách Kỹ thuật (PT.KT) xem xét bảng theo dõi hằng tháng.');
  if (!validMonth(month) || month > h.todayVN().slice(0, 7)) { flash(req, 'error', 'Tháng không hợp lệ.'); return res.redirect(`/env/${a.id}`); }
  const d = await S.loadMonth(a, month), back = `/env/${a.id}?month=${month}#review`;
  if (!d.closed) { flash(req, 'error', `Tháng ${vm(month)} còn ngày làm việc. Xem xét khi hết tháng.`); return res.redirect(back); }
  if (!d.readings.length) { flash(req, 'error', `Tháng ${vm(month)} chưa có số liệu.`); return res.redirect(back); }
  const comment = h.str(req.body.comment, 2000);
  const r = await db.one('INSERT INTO env_month_reviews (area_id, month, comment, reviewed_by) VALUES ($1, $2, $3, $4) RETURNING id', [a.id, month, comment, req.user.id]);
  await audit(req, 'approve', 'monthly_review', r.id, `${a.name}: đã xem xét QF 14-01 tháng ${vm(month)}${comment ? ` – ${comment}` : ''}`);
  flash(req, 'success', `Đã ghi xem xét QF 14-01 tháng ${vm(month)}.`);
  res.redirect(back);
});

const ORG1 = 'TỔNG CÔNG TY CAO SU ĐỒNG NAI'; // theo mẫu giấy QF 14-01 (ngắn hơn tên ở trang Cấu hình)
router.get('/env/:id/print', async (req, res) => {
  const a = req.area, month = monthOf(req.query.month), d = await S.loadMonth(a, month);
  res.render('env/print-1401', { envXlsx: require('../env-xlsx'), a, month, ...d, pr: { ...res.locals.pr, org_line1: ORG1 }, statText: M.statText, E });
});
router.get('/env/:id/export.xlsx', async (req, res) => {
  const a = req.area, month = monthOf(req.query.month), d = await S.loadMonth(a, month);
  await audit(req, 'export', 'env_reading', a.id, `QF 14-01 ${a.name} tháng ${vm(month)}`);
  sendXlsx(res, `QF-14-01_${a.code.normalize('NFD').replace(/[^\w-]+/g, '')}_${month}.xlsx`, [require('../env-xlsx').sheet1401({ a, ...d }, { ...res.locals.pr, org_line1: ORG1 })]);
});

module.exports = router;
