// D7.5, D7.6 – QF 16-22 (hiệu chuẩn mômen, tốc độ rôto) và QF 16-23 (nhiệt độ mâm) máy Mooney.
// Biên bản đã lưu không sửa, không xoá: nhập nhầm thì Trưởng phòng huỷ có lý do. Mọi thao tác ghi Nhật ký hệ thống (A8).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const M = require('../mooney');
const S = require('../mooney-store');
const CE = require('../check-eval');
const { requirePerm, csrfAfterUpload, flash, audit, can } = require('../middleware');
const { upload, saveFiles } = require('../services');
const { storageGuard } = require('../storage');
const { recomputeNextDue, DECISION } = require('./checks-items');

const router = express.Router();
const enter = requirePerm('check.create');
const manage = requirePerm('maintenance.write');  // PT.TB
const approve = requirePerm('release.approve');   // Trưởng phòng
const files5 = [upload.array('files', 5), csrfAfterUpload, storageGuard];

const num = (v) => { const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.'); if (!s) return null; const x = Number(s); return Number.isFinite(x) ? x : NaN; };
const f = (v, d = 2) => (v === null || v === undefined ? '—' : h.fmtNum(Math.round(v * 10 ** d) / 10 ** d));
const sg = (v, d = 2) => (v === null || v === undefined ? '—' : (Math.round(v * 10 ** d) / 10 ** d > 0 ? '+' : '') + f(v, d));
const VIEW = { M, S, f, sg, DECISION };
const cells = (b, key, k) => Array.from({ length: k }, (_, i) => String(h.arr(b[key])[i] ?? '').trim());
const ROWS = [['zero', 'Điểm 0 (khuôn kín rỗng)'], ['zero2', 'Điểm 0 (lắp tang, chưa treo)'], ['two', '2 quả cân'], ['one', '1 quả cân (tuyến tính)'], ['after', '2 quả cân sau hiệu chỉnh span']];

router.get('/mooney', async (req, res) => {
  const [o, kits, records] = await Promise.all([S.overview(), S.kits({ activeOnly: true }), S.recordsOf(null)]);
  res.render('mooney/index', { title: 'Mẫu chuẩn, mômen, nhiệt độ mâm', ...o, kit: await S.kitAt(kits[0], o.today), kits, records, ...VIEW });
});

// ---------- Bộ gá (đặt trước /mooney/:id) ----------
router.get('/mooney/kit', async (req, res) => {
  const [kits, weights] = await Promise.all([S.kits(), db.many(`SELECT id, code, name FROM equipment WHERE reference_standard AND status <> 'retired' ORDER BY ${h.eqOrder('')}`)]);
  for (const k of kits) k.now = await S.kitAt(k, h.todayVN());
  res.render('mooney/kit', { title: 'Bộ gá hiệu chuẩn mômen', kits, weights, today: h.todayVN(), ...VIEW });
});
router.post('/mooney/kit', manage, async (req, res) => {
  const b = req.body, id = h.intOrNull(b.id), back = '/mooney/kit';
  const x = { name: h.str(b.name, 160), w: h.intOrNull(b.weights_equipment_id), m1_name: h.str(b.m1_name, 80), m1_match: h.str(b.m1_match, 80), m2_name: h.str(b.m2_name, 80), m2_match: h.str(b.m2_match, 80), friction: num(b.friction), active: b.active === '1', notes: h.str(b.notes, 1000) };
  const stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  if (!x.name || !x.m1_name || !x.m1_match || !x.m2_name || !x.m2_match) return stop('Nhập đủ tên bộ gá, tên và dòng GCN của 2 quả cân.');
  if (x.m1_match.toLowerCase() === x.m2_match.toLowerCase()) return stop('Hai quả cân phải lấy từ 2 dòng GCN khác nhau.');
  if (!(x.friction >= 0 && x.friction <= 5)) return stop('Ma sát, căn chỉnh: nhập từ 0 đến 5 %.');
  if (!x.w || !(await db.one('SELECT 1 AS x FROM equipment WHERE id = $1 AND reference_standard', [x.w]))) return stop('Chọn bộ quả cân (thiết bị chuẩn).');
  const p = [x.name, x.w, x.m1_name, x.m1_match, x.m2_name, x.m2_match, x.friction, x.active, x.notes];
  const old = id ? await db.one('SELECT * FROM mooney_kits WHERE id = $1', [id]) : null;
  if (id && !old) return stop('Không tìm thấy bộ gá.');
  const r = old ? await db.one('UPDATE mooney_kits SET name=$1, weights_equipment_id=$2, m1_name=$3, m1_match=$4, m2_name=$5, m2_match=$6, friction=$7, active=$8, notes=$9, updated_at=now() WHERE id=$10 RETURNING *', [...p, id])
    : await db.one('INSERT INTO mooney_kits (name, weights_equipment_id, m1_name, m1_match, m2_name, m2_match, friction, active, notes, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *', [...p, req.user.id]);
  const diff = old ? ['name', 'weights_equipment_id', 'm1_name', 'm1_match', 'm2_name', 'm2_match', 'friction', 'active', 'notes'].filter((c) => String(old[c] ?? '') !== String(r[c] ?? '')).map((c) => `${c}: ${old[c] ?? '—'} → ${r[c] ?? '—'}`) : [];
  await audit(req, old ? 'update' : 'create', 'mooney_kit', r.id, `${r.name}${diff.length ? ` – ${diff.join('; ')}` : ''}`.slice(0, 2000));
  flash(req, 'success', 'Đã lưu bộ gá. Biên bản cũ giữ nguyên số liệu lúc lập.');
  res.redirect(back);
});
router.post('/mooney/kit/:id/radius', manage, async (req, res, next) => {
  const k = (await S.kits()).find((x) => String(x.id) === req.params.id);
  if (!k) return next();
  const r = num(req.body.r_mm), u = num(req.body.u_mm), date = h.dateOrNull(req.body.measured_date), ref = h.str(req.body.doc_ref, 160), note = h.str(req.body.note, 500);
  const stop = (m) => { flash(req, 'error', m); return res.redirect('/mooney/kit'); };
  if (!(r > 10 && r < 200)) return stop('Bán kính r: nhập số mm hợp lệ, ví dụ 41,46.');
  if (!(u > 0 && u < 5)) return stop('Nhập U của r (mm, k = 2), lớn hơn 0.');
  if (!date || date > h.todayVN()) return stop('Nhập ngày đo r, không ở tương lai.');
  const x = await db.one('INSERT INTO mooney_kit_radii (kit_id, r_mm, u_mm, measured, measured_date, doc_ref, note, created_by) VALUES ($1, $2, $3, TRUE, $4, $5, $6, $7) RETURNING id', [k.id, r, u, date, ref, note, req.user.id]);
  await audit(req, 'create', 'mooney_kit', k.id, `${k.name}: bán kính tang r = ${h.fmtNum(r)} mm, U = ${h.fmtNum(u)} mm, đo ngày ${h.fmtDate(date)}${ref ? `, ${ref}` : ''} (dòng ${x.id})`);
  flash(req, 'success', `Đã ghi r = ${h.fmtNum(r)} mm. Áp dụng cho biên bản từ ngày ${h.fmtDate(date)}; biên bản cũ không tính lại.`);
  res.redirect('/mooney/kit');
});

// ---------- Biên bản đã lưu ----------
router.get('/mooney/records/:id', async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  const torque = r.form === 'QF 16-22';
  const [files, en, reqs, closed] = await Promise.all([db.many('SELECT id, filename FROM attachments WHERE check_id = $1 ORDER BY id', [r.check_id]), torque && !r.approved_at ? S.enAfter(r) : null,
    torque && !r.approved_at && r.result === 'pass' ? S.closable(r) : [], db.many('SELECT reason, event_date::text AS event_date FROM torque_requests WHERE close_check_id = $1 AND closed_at IS NOT NULL ORDER BY id', [r.check_id])]);
  res.render('mooney/record', { title: `${r.form} – ${r.code} – ${h.fmtDate(r.date)}`, r, d: r.data, files, en: r.en || en, reqs, closed, ROWS, ...VIEW });
});
router.get('/mooney/records/:id/print', async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  const eq = await db.one('SELECT code, name, model FROM equipment WHERE id = $1', [r.equipment_id]);
  res.render(r.form === 'QF 16-22' ? 'mooney/print-1622' : 'mooney/print-1623', { r, d: r.data, eq, en: r.form === 'QF 16-22' ? r.en || await S.enAfter(r) : null, ROWS, today: h.todayVN(), ...VIEW });
});
// QF 16-22: Trưởng phòng duyệt. QF 16-23: PT.TB xác nhận, không cần Trưởng phòng duyệt.
router.post('/mooney/records/:id/approve', enter, async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  if (r.form !== 'QF 16-22') return confirmTemp(req, res, r);
  if (!can(req.user, 'release.approve')) return approve(req, res, next);
  const stop = (m) => { flash(req, 'error', m); return res.redirect(`/mooney/records/${r.check_id}`); };
  if (r.cancelled_at || r.approved_at) return stop('Biên bản đã huỷ hoặc đã duyệt.');
  const note = h.str(req.body.note, 500);
  if (r.result === 'inconclusive' && !r.decision) return stop('Kết quả "Không kết luận được": ghi quyết định trước khi duyệt.');
  let en = null, close = [];
  if (r.form === 'QF 16-22') {
    en = await S.enAfter(r);
    if (r.result === 'pass') {
      if (en.state === 'fail') return stop('Mẫu chuẩn đo sau hiệu chuẩn có En > 1: chưa duyệt Đạt được. Xử lý và đo lại mẫu chuẩn.');
      if (en.state === 'missing' && !note) return stop('Chưa có kết quả mẫu chuẩn sau hiệu chuẩn. Đo mẫu chuẩn, hoặc ghi lý do duyệt.');
      const want = h.arr(req.body.close).map(Number);
      close = (await S.closable(r)).filter((x) => want.includes(x.id));
    }
  }
  const ok = await db.tx(async (t) => {
    const u = await t.query('UPDATE mooney_records SET approved_by = $2, approved_at = now(), approve_note = $3, en = $4 WHERE check_id = $1 AND approved_at IS NULL AND EXISTS (SELECT 1 FROM checks WHERE id = $1 AND cancelled_at IS NULL) RETURNING check_id', [r.check_id, req.user.id, note, en ? JSON.stringify(en) : null]);
    if (!u.rows.length) return false;
    if (close.length) await t.query('UPDATE torque_requests SET closed_at = now(), closed_by = $2, cal_date = $3, close_ref = $4, close_check_id = $5 WHERE id = ANY($1::int[]) AND closed_at IS NULL', [close.map((x) => x.id), req.user.id, r.date, `QF 16-22 số ${r.check_id}`, r.check_id]);
    return true;
  });
  if (!ok) return stop('Biên bản đã huỷ hoặc đã duyệt.');
  await audit(req, 'approve', 'check', r.check_id, `${r.code}: duyệt ${r.form} ngày ${h.fmtDate(r.date)}, ${h.labels.checkResult[r.result]}${close.length ? `, đóng ${close.length} yêu cầu hiệu chuẩn mômen` : ''}${note ? ` – ${note}` : ''}`);
  const left = (await require('../care').torqueOf(r.equipment_id)).filter((x) => !x.closed_at).length;
  flash(req, left && r.form === 'QF 16-22' && r.result === 'pass' ? 'warning' : 'success', `Đã duyệt ${r.form} ${r.code}.${left && r.form === 'QF 16-22' && r.result === 'pass' ? ` Còn ${left} yêu cầu hiệu chuẩn mômen chưa đóng.` : ''}`);
  res.redirect(`/mooney/records/${r.check_id}`);
});
async function confirmTemp(req, res, r) {
  const stop = (m) => { flash(req, 'error', m); return res.redirect(`/mooney/records/${r.check_id}`); };
  if (!can(req.user, 'maintenance.write')) return manage(req, res);
  if (r.cancelled_at || r.approved_at) return stop('Biên bản đã huỷ hoặc đã xác nhận.');
  if (r.result === 'inconclusive' && !r.decision) return stop('Kết quả "Không kết luận được": chờ Trưởng phòng ghi quyết định trước khi xác nhận.');
  const note = h.str(req.body.note, 500);
  const u = await db.one(`UPDATE mooney_records SET approved_by = $2, approved_at = now(), approve_note = $3, data = data || '{"ptb":true}' WHERE check_id = $1 AND approved_at IS NULL AND EXISTS (SELECT 1 FROM checks WHERE id = $1 AND cancelled_at IS NULL) RETURNING check_id`, [r.check_id, req.user.id, note]);
  if (!u) return stop('Biên bản đã huỷ hoặc đã xác nhận.');
  await audit(req, 'approve', 'check', r.check_id, `${r.code}: phụ trách thiết bị xác nhận ${r.form} ngày ${h.fmtDate(r.date)}, ${h.labels.checkResult[r.result]}${note ? ` – ${note}` : ''}`);
  flash(req, 'success', `Đã xác nhận ${r.form} ${r.code}.`);
  return res.redirect(`/mooney/records/${r.check_id}`);
}
router.post('/mooney/records/:id/cancel', approve, async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  const reason = h.str(req.body.reason, 500), back = `/mooney/records/${r.check_id}`;
  if (!reason) { flash(req, 'error', 'Ghi lý do huỷ.'); return res.redirect(back); }
  if (r.cancelled_at) return res.redirect(back);
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [r.equipment_id]);
  const n = await db.tx(async (t) => {
    await t.query('UPDATE checks SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL', [r.check_id, req.user.id, reason]);
    // Yêu cầu đã đóng nhờ biên bản này thì mở lại.
    const o = await t.query('UPDATE torque_requests SET closed_at = NULL, closed_by = NULL, cal_date = NULL, close_ref = NULL, close_check_id = NULL WHERE close_check_id = $1 RETURNING id', [r.check_id]);
    await recomputeNextDue(t, eq, r.date);
    return o.rows.length;
  });
  await audit(req, 'update', 'check', r.check_id, `${r.code}: HUỶ ${r.form} ngày ${h.fmtDate(r.date)} – ${reason}${n ? ` (mở lại ${n} yêu cầu hiệu chuẩn mômen)` : ''}`);
  flash(req, 'success', `Đã huỷ biên bản. Số liệu vẫn lưu trong hồ sơ.${n ? ` Mở lại ${n} yêu cầu hiệu chuẩn mômen.` : ''}`);
  res.redirect(back);
});

// ---------- Nhập biên bản ----------
const common = (b, errors) => {
  const ts = h.localInputToTs(h.str(b.performed_local, 20));
  if (!ts) errors.push('Ngày giờ không hợp lệ.'); else if (new Date(ts) > new Date(Date.now() + 60000)) errors.push('Ngày giờ không được ở tương lai.');
  return { ts, date: ts ? S.vnDay(ts) : h.todayVN() };
};
const opt = (b, key, label, errors, lo, hi) => { const x = num(b[key]); if (Number.isNaN(x) || (x !== null && (x < lo || x > hi))) { errors.push(`${label}: số không hợp lệ.`); return null; } return x; };
const readings = (b, key, k, label, errors) => { const xs = cells(b, key, k).map(num); if (xs.some(Number.isNaN)) errors.push(`${label}: có ô không phải số.`); return xs.filter((x) => x !== null && !Number.isNaN(x)); };

// → { errors: chặn lưu, result: để hiện kết quả tính thử, data: ảnh chụp để lưu, values: dòng check_values }
async function evalTorque(m, b) {
  const errors = [], R = await S.rules(), { ts, date } = common(b, errors), it = m.torque, sp = m.speed;
  if (!it || !sp) return { errors: ['Máy chưa có đủ chỉ tiêu mômen và tốc độ rôto.'], date };
  const reason = h.oneOf(b.reason, Object.keys(M.REASONS), '');
  if (!reason) errors.push('Chọn lý do hiệu chuẩn.');
  const data = { method: it.method, reason, R, temp_top: opt(b, 'temp_top', 'Nhiệt độ mâm trên', errors, 0, 300), temp_bottom: opt(b, 'temp_bottom', 'Nhiệt độ mâm dưới', errors, 0, 300), room_temp: opt(b, 'room_temp', 'Nhiệt độ phòng', errors, 0, 60), rotor: opt(b, 'rotor', 'Tốc độ rôto', errors, 0.1, 20), d: it.resolution, adjust: h.str(b.adjust, 1000), sw_speed: opt(b, 'sw_speed', 'Tốc độ hiển thị phần mềm', errors, 0, 20) };
  let t;
  if (it.method === 'torque') {
    const kits = await S.kits({ activeOnly: true }), kit = await S.kitAt(kits.find((k) => String(k.id) === String(b.kit_id)) || kits[0], date);
    errors.push(...kit.errors);
    const input = { adjust: data.adjust };
    ROWS.forEach(([k, label]) => { input[k] = readings(b, k, 3, label, errors); });
    if (kit.ok) { t = M.evaluateTorque({ input, kit: kit.values, T: it.T, d: it.resolution, approved83: !!it.sec83_approved_at, R }); data.kit = { ...kit.snap, ...kit.values }; }
  } else t = M.evaluateSoftware({ value: num(b.sw_value) === null || Number.isNaN(num(b.sw_value)) ? null : num(b.sw_value), nominal: it.nominal, T: it.T });
  const times = readings(b, 'times', 2, 'Thời gian rôto', errors);
  const sw = await CE.refContext(db, h.intOrNull(b.stopwatch_id) || sp.reference_equipment_id, date);
  if (!sw) errors.push('Chọn đồng hồ bấm giây.'); else if (!sw.usable.ok) errors.push(`Đồng hồ bấm giây ${sw.equipment.code}: ${sw.usable.reason}`); else data.stopwatch = S.calInfo(sw);
  const s = M.evaluateSpeed({ times, LL: sp.lower_limit, UL: sp.upper_limit, R });
  if (t) errors.push(...t.errors); errors.push(...s.errors);
  const ready = t && t.verdict && s.verdict;
  Object.assign(data, { torque: t, speed: s, warnings: t ? t.warnings : [] });
  if (data.kit && !data.kit.radius.measured) data.r_temp = true;
  const verdict = ready ? M.worst([t.verdict, s.verdict]) : null;
  data.next_due = CE.itemDue(it, date, h);
  const refs = [...(data.kit ? [data.kit.weights] : []), ...(data.stopwatch ? [data.stopwatch] : [])];
  const values = ready ? [
    { it, measured: t.final.mean, x_ref: t.final.ref, E: t.final.E, U: t.U0 || null, lo: t.final.ref - it.T, hi: t.final.ref + it.T, rule: CE.MOONEY[it.method], verdict: t.verdict },
    { it: sp, measured: s.t, x_ref: null, E: null, U: null, lo: sp.lower_limit, hi: sp.upper_limit, rule: 'simple', verdict: s.verdict }] : [];
  return { errors, ts, date, data, verdict, values, refs, form: 'QF 16-22', needFile: it.method === 'torque_sw' };
}

async function evalTemp(m, b) {
  const errors = [], R = await S.rules(), { ts, date } = common(b, errors), it = m.temp;
  if (!it) return { errors: ['Máy chưa có chỉ tiêu nhiệt độ mâm.'], date };
  const set = opt(b, 'set', 'Nhiệt độ cài đặt', errors, 0, 300), mins = M.minutesOf(R);
  if (set === null) errors.push('Nhập nhiệt độ cài đặt.');
  const data = { R, set, room_temp: opt(b, 'room_temp', 'Nhiệt độ phòng', errors, 0, 60), position: h.str(b.position, 300), stable_min: opt(b, 'stable_min', 'Thời gian ổn định', errors, 0, 600), handling: h.str(b.handling, 1000) };
  if (!data.position) errors.push('Ghi vị trí đặt cảm biến chuẩn.');
  if (data.stable_min === null) errors.push('Nhập thời gian ổn định trước khi đọc.');
  const table = {};
  for (const [k, label] of [['top', 'Mâm trên'], ['bottom', 'Mâm dưới']]) {
    const a = cells(b, `${k}_shown`, mins.length).map(num), c = cells(b, `${k}_read`, mins.length).map(num);
    if ([...a, ...c].some((x) => x === null || Number.isNaN(x))) errors.push(`${label}: nhập đủ số ở cả ${mins.length} thời điểm.`);
    else table[k] = mins.map((t, i) => ({ t, shown: a[i], read: c[i] }));
  }
  const ref = await CE.refContext(db, h.intOrNull(b.ref_id) || it.reference_equipment_id, date);
  let r = null;
  if (!ref) errors.push('Chọn nhiệt kế chuẩn.');
  else if (!ref.usable.ok) errors.push(`Chuẩn ${ref.equipment.code}: ${ref.usable.reason}`);
  else if (set !== null) {
    data.ref = S.calInfo(ref);
    const ch = S.channelCorrections(ref, it, set);
    const bad = ch.find((c) => !c.ok);
    if (bad) errors.push(`Chuẩn ${ref.equipment.code} tại ${f(set)} °C: ${bad.reason}`);
    else if (it.T === null) errors.push('Chỉ tiêu nhiệt độ mâm chưa có giới hạn.');
    else {
      const Us = Math.max(ch[0].U, ch[1].U), U = M.tempU({ U: Us, k: ch[0].k || 2, d: it.resolution || 0, dref: it.ref_resolution || 0, uOther: it.u_other || 0 });
      Object.assign(data, { corr: [ch[0].correction, ch[1].correction], U_ref: Us, U });
      if (it.T - U <= 0) errors.push(`U phép kiểm tra ${f(U)} °C quá lớn so với giới hạn ± ${f(it.T)} °C.`);
      if (table.top && table.bottom) r = M.evaluateTemp({ set, T: it.T, U, top: table.top, bottom: table.bottom, corrTop: ch[0].correction, corrBottom: ch[1].correction, R });
    }
  }
  Object.assign(data, { temp: r, warnings: r ? r.warnings : [], next_due: CE.itemDue(it, date, h) });
  const w = r ? Object.values(r.plates).sort((x, y) => y.dev - x.dev)[0] : null;
  const act = w ? (w.st.actual.max - set >= set - w.st.actual.min ? w.st.actual.max : w.st.actual.min) : null;
  const values = r ? [{ it, measured: act, x_ref: set, E: act - set, U: data.U, lo: set - r.accept, hi: set + r.accept, rule: 'guarded', verdict: r.verdict }] : [];
  return { errors, ts, date, data, verdict: r ? r.verdict : null, values, refs: data.ref ? [data.ref] : [], form: 'QF 16-23' };
}

const KIND = { torque: { evaluate: evalTorque, view: 'mooney/form-torque', title: 'Hiệu chuẩn mômen, tốc độ rôto (QF 16-22)' }, temp: { evaluate: evalTemp, view: 'mooney/form-temp', title: 'Kiểm tra nhiệt độ mâm (QF 16-23)' } };

async function renderForm(res, status, m, kind, b, ev = null) {
  const R = await S.rules(), date = ev ? ev.date : h.todayVN(), extra = {};
  if (kind === 'torque') {
    extra.kits = m.torque && m.torque.method === 'torque' ? await S.kits({ activeOnly: true }) : [];
    extra.kit = extra.kits.length ? await S.kitAt(extra.kits.find((k) => String(k.id) === String(b.kit_id)) || extra.kits[0], date) : null;
    extra.watches = await S.stopwatches(m.speed && m.speed.reference_equipment_id);
  } else extra.refs = await db.many(`SELECT id, code, name FROM equipment WHERE reference_standard AND status <> 'retired' ORDER BY ${h.eqOrder('')}`);
  res.status(status).render(KIND[kind].view, { title: `${KIND[kind].title} – ${m.e.code}`, heading: KIND[kind].title, m, b, ev, R, ROWS, ...extra, ...VIEW });
}
const loadKind = async (req) => { const m = Object.hasOwn(KIND, req.params.kind) ? await S.machine(req.params.id) : null; return m && m.e.status !== 'retired' && (req.params.kind === 'torque' ? m.torque && m.speed : m.temp) ? m : null; };

router.get('/mooney/:id/:kind', enter, async (req, res, next) => {
  const m = await loadKind(req);
  if (!m) return next();
  const open = (await require('../care').torqueOf(m.e.id)).filter((x) => !x.closed_at), src = open.length ? open[0].source : null;
  await renderForm(res, 200, m, req.params.kind, { performed_local: h.nowLocalInput(), reason: M.SOURCE_REASON[src] || 'periodic', rotor: '2', set: m.temp && m.temp.nominal !== null ? h.fmtNum(m.temp.nominal) : '', stable_min: '', stopwatch_id: m.speed && m.speed.reference_equipment_id, ref_id: m.temp && m.temp.reference_equipment_id });
});
router.post('/mooney/:id/:kind', enter, ...files5, async (req, res, next) => {
  const m = await loadKind(req);
  if (!m) return next();
  const b = req.body, kind = req.params.kind, ev = await KIND[kind].evaluate(m, b), files = (req.files || []).filter((x) => x && x.size);
  if (b.action !== 'save') { ev.preview = true; return renderForm(res, 200, m, kind, b, ev); }
  if (ev.needFile && !files.some((x) => x.mimetype === 'application/pdf')) ev.errors.push('Đính kèm chứng chỉ PDF do phần mềm xuất ra.');
  if (ev.errors.length || !ev.verdict) return renderForm(res, 400, m, kind, b, ev);
  const refs = ev.refs, eq = m.e;
  let due = null;
  const id = await db.tx(async (t) => {
    const k = await t.query(
      `INSERT INTO checks (equipment_id, form_code, performed_at, performed_by, reference_equipment, reference_ids, result, notes, followup) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [eq.id, ev.form, ev.ts, req.user.id, refs.map((r) => `${r.name} (${r.code}) – GCN ${r.certificate_no || '—'}`).join('; ') || null, refs.map((r) => r.id), ev.verdict, h.str(b.notes, 3000), ev.verdict === 'inconclusive' ? 'repeat' : null]);
    const cid = k.rows[0].id;
    let seq = 0;
    for (const v of ev.values) {
      seq += 1;
      await t.query(
        `INSERT INTO check_values (check_id, seq, name, unit, target, min_value, max_value, measured, ok, check_item_id, x_ref, error_value, expanded_u, accept_low, accept_high, decision_rule, verdict, params)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [cid, seq, v.it.name.slice(0, 160), v.it.unit, v.x_ref, v.lo, v.hi, v.measured, v.verdict === 'pass' ? true : v.verdict === 'fail' ? false : null, v.it.id, v.x_ref, v.E, v.U, v.lo, v.hi, v.rule, v.verdict,
          JSON.stringify({ meta: { name: v.it.name, unit: v.it.unit, method: v.it.method, form: ev.form }, warnings: ev.data.warnings, errors: [] })]);
    }
    await t.query('INSERT INTO mooney_records (check_id, form, data) VALUES ($1, $2, $3)', [cid, ev.form, JSON.stringify(ev.data)]);
    if (ev.verdict === 'pass') due = await recomputeNextDue(t, eq, ev.date);
    return cid;
  });
  if (files.length) await saveFiles(files, { equipmentId: eq.id, checkId: id, userId: req.user.id });
  await audit(req, 'create', 'check', id, `${eq.code}: ${ev.form} – ${h.labels.checkResult[ev.verdict]} – ${ev.values.map((v) => `${v.it.name}: ${f(v.measured)} ${v.it.unit || ''}${v.E !== null ? ` (E ${sg(v.E)})` : ''}`).join('; ')}${ev.data.r_temp ? ' · r tạm, chưa đo' : ''}${due ? ` · hạn kế tiếp ${h.fmtDate(due)}` : ''}`.slice(0, 2000));
  if (ev.verdict === 'fail') { require('../notify').checkFail(req, id); flash(req, 'error', `${eq.code}: ${ev.form} KHÔNG ĐẠT. Ngừng sử dụng máy, lập phiếu báo hư QF 16-07.`); }
  else if (ev.verdict === 'inconclusive') flash(req, 'warning', `${eq.code}: KHÔNG KẾT LUẬN ĐƯỢC. Kiểm tra lại, hoặc chờ Trưởng phòng quyết định.`);
  else flash(req, 'success', `Đã lưu ${ev.form} ${eq.code}: Đạt. Chờ ${ev.form === 'QF 16-22' ? 'Trưởng phòng duyệt' : 'phụ trách thiết bị xác nhận'}.`);
  res.redirect(`/mooney/records/${id}`);
});

module.exports = router;
