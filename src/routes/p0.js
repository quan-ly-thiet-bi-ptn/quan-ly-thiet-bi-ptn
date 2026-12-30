// Đợt 5 – Máy đo độ dẻo nhanh P0/PRI: tổng quan, căn chuẩn, kiểm tra căn hằng tuần (QF 16-24 mục 4), biên bản định kỳ (QF 16-25).
// Số liệu đã lưu không sửa, không xoá: nhập nhầm thì Trưởng phòng huỷ có lý do. Mọi thao tác ghi Nhật ký hệ thống (A8).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const P = require('../p0');
const S = require('../p0-store');
const M = require('../mooney');
const MS = require('../mooney-store');
const CE = require('../check-eval');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles } = require('../services');
const { storageGuard } = require('../storage');
const { recomputeNextDue, DECISION } = require('./checks-items');

const router = express.Router();
const enter = requirePerm('check.create');
const manage = requirePerm('check.manage');       // PT.TB
const catalog = requirePerm('catalog.manage');
const approve = requirePerm('release.approve');   // Trưởng phòng
const MINS = [0, 2, 4, 6, 8, 10], PLATES = [['top', 'Mâm trên'], ['bottom', 'Mâm dưới']], WORD = { pass: 'Đạt', fail: 'Không đạt' };

const num = (v) => { const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.'); if (!s) return null; const x = Number(s); return Number.isFinite(x) ? x : NaN; };
const cells = (b, key, k) => Array.from({ length: k }, (_, i) => String(h.arr(b[key])[i] ?? '').trim());
const f = (v, d = 2) => (v === null || v === undefined ? '—' : h.fmtNum(Math.round(v * 10 ** d) / 10 ** d));
const VIEW = { P, S, f, DECISION, MINS, PLATES, WORD };
const oneDec = (x) => Math.abs(x * 10 - Math.round(x * 10)) < 1e-6;

router.get('/p0', async (req, res) => {
  const [o, gauges, records] = await Promise.all([S.overview(), S.gauges({ activeOnly: true }), S.recordsOf(null)]);
  const checks = o.machines.length ? (await S.gaugeChecks(o.machines.map((m) => m.id), h.addMonths(o.today, -3), o.today)).reverse() : [];
  res.render('p0/index', { title: 'Máy P0/PRI', ...o, gauges, records, checks, ...VIEW });
});

// ---------- Căn chuẩn (dùng chung các máy) ----------
async function renderGauges(res, status, form = null, error = null) {
  res.status(status).render('p0/gauges', { title: 'Căn chuẩn độ dày', gauges: await S.gauges(), form: form || { nominal_mm: '', actual_mm: '', purpose: 'gap_cal', active: true }, error, R: await S.rules(), today: h.todayVN(), ...VIEW });
}
const gaugeText = (g) => `${g.code}: danh định ${h.fmtNum(g.nominal_mm)} mm, ${P.PURPOSE[g.purpose].toLowerCase()}, ${g.is_provisional ? 'tạm, chưa hiệu chuẩn' : `giá trị thực ${h.fmtNum(g.actual_mm)} mm, U ${h.fmtNum(g.u_mm)} mm, GCN ${g.cert_no} ngày ${h.fmtDate(g.cert_date)}, hạn ${h.fmtDate(g.cert_expiry)}`}${g.active ? '' : ', NGỪNG DÙNG'}`;
router.get('/p0/gauges', async (req, res) => {
  const g = h.intOrNull(req.query.edit) ? (await S.gauges()).find((x) => x.id === h.intOrNull(req.query.edit)) : null;
  await renderGauges(res, 200, g);
});
router.post('/p0/gauges', catalog, async (req, res, next) => {
  const b = req.body, id = h.intOrNull(b.gauge_id), old = id ? (await S.gauges()).find((x) => x.id === id) : null, errors = [], R = await S.rules();
  if (id && !old) return next();
  const pos = (k, label, hi) => { const x = num(b[k]); if (x !== null && !(x > 0 && x <= hi)) { errors.push(`${label}: số không hợp lệ`); return null; } return x; };
  const g = { code: h.str(b.code, 60), nominal_mm: pos('nominal_mm', 'Danh định', 50), actual_mm: pos('actual_mm', 'Giá trị thực', 50), u_mm: pos('u_mm', 'U', 1), cert_no: h.str(b.cert_no, 120), cert_date: h.dateOrNull(b.cert_date), cert_expiry: h.dateOrNull(b.cert_expiry), purpose: h.oneOf(b.purpose, Object.keys(P.PURPOSE), ''), active: b.active === '1', notes: h.str(b.notes, 500) };
  const cert = [g.u_mm, g.cert_no, g.cert_date].filter((x) => x !== null && x !== '');
  if (!g.code) errors.push('Nhập mã căn');
  if (g.nominal_mm === null && !errors.some((x) => x.startsWith('Danh định'))) errors.push('Nhập giá trị danh định (mm)');
  if (!g.purpose) errors.push('Chọn mục đích');
  // Có giấy chứng nhận thì phải đủ: giá trị thực, U, số, ngày. Không có gì thì căn là "tạm".
  g.is_provisional = !cert.length;
  if (cert.length && (cert.length < 3 || g.actual_mm === null)) errors.push('Giấy chứng nhận: nhập đủ giá trị thực, U, số GCN và ngày cấp');
  if (g.is_provisional) {
    if (g.actual_mm !== null && g.actual_mm !== g.nominal_mm) errors.push('Chưa có giấy chứng nhận thì chưa nhập giá trị thực khác danh định');
    if (old && !old.is_provisional) errors.push('Căn đã có giấy chứng nhận, không chuyển về "Tạm" được. Cần đổi căn thì thêm căn mới');
    g.actual_mm = g.nominal_mm; g.u_mm = null; g.cert_no = null; g.cert_date = null; g.cert_expiry = null;
  } else if (g.cert_date) {
    if (g.cert_date > h.todayVN()) errors.push('Ngày cấp GCN không được ở tương lai');
    g.cert_expiry = g.cert_expiry || P.certExpiry(g.cert_date);
    if (g.cert_expiry <= g.cert_date) errors.push('Hạn GCN phải sau ngày cấp');
    if (g.actual_mm !== null && g.nominal_mm !== null && Math.abs(g.actual_mm - g.nominal_mm) > 0.1) errors.push('Giá trị thực lệch danh định quá 0,1 mm, kiểm tra lại đơn vị (mm)');
  }
  if (g.code && (await S.gauges()).some((x) => x.id !== id && x.code.toLowerCase() === g.code.toLowerCase())) errors.push(`Mã ${g.code} đã có`);
  if (errors.length) return renderGauges(res, 400, { ...b, id, active: g.active, is_provisional: old ? old.is_provisional : true }, `${errors.join('; ')}.`);
  const cols = ['code', 'nominal_mm', 'actual_mm', 'u_mm', 'cert_no', 'cert_date', 'cert_expiry', 'is_provisional', 'purpose', 'active', 'notes'], vals = cols.map((c) => g[c]);
  if (old) await db.query(`UPDATE thickness_gauges SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = now() WHERE id = $1`, [old.id, ...vals]);
  const r = old || await db.one(`INSERT INTO thickness_gauges (created_by, ${cols.join(', ')}) VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')}) RETURNING id`, [req.user.id, ...vals]);
  await audit(req, old ? 'update' : 'create', 'thickness_gauge', r.id, old ? `${gaugeText(old)} → ${gaugeText(g)}` : gaugeText(g));
  const wide = g.u_mm !== null && g.u_mm > R.gauge_u_max;
  flash(req, wide ? 'warning' : 'success', `Đã lưu căn ${g.code}.${wide ? ` U = ${h.fmtNum(g.u_mm)} mm lớn hơn ${h.fmtNum(R.gauge_u_max)} mm, xem lại có phù hợp không.` : ''}${old && old.is_provisional && !g.is_provisional ? ' Kết quả ghi từ bây giờ dùng giá trị thực trong giấy chứng nhận. Kết quả cũ giữ nguyên.' : ''}`);
  res.redirect('/p0/gauges');
});

// ---------- Kiểm tra căn hằng tuần ----------
// Đọc zero, R1–R3 của 1 phần → null (bỏ trống hết) | { zero, R } ; lỗi thì ghi vào errors.
function readPart(b, zKey, rKey, label, errors, z2Key) {
  const z = num(b[zKey]), R = cells(b, rKey, 3).map(num), z2 = z2Key ? num(b[z2Key]) : undefined, all = [z, ...R, ...(z2Key ? [z2] : [])];
  if (all.every((x) => x === null)) return null;
  if (all.some((x) => x === null || Number.isNaN(x))) { errors.push(`${label}: nhập đủ ${z2Key ? 'Z₁, R₁, R₂, R₃, Z₂' : 'điểm 0, R₁, R₂, R₃'} là số`); return null; }
  if (!all.every(oneDec) || R.some((x) => x <= 0 || x > 1000) || [z, ...(z2Key ? [z2] : [])].some((x) => Math.abs(x) > 100)) { errors.push(`${label}: nhập số máy hiển thị (đơn vị P0, 1 chữ số lẻ), ví dụ căn 1 mm đọc 100,0`); return null; }
  return { zero: z, R, ...(z2Key ? { zero2: z2 } : {}) };
}
async function loadMachine(req) { const m = await S.machine(req.params.id); return m || null; }
async function renderGauge(req, res, status, m, b, ev = null) {
  const date = b.date, day = await S.dayState(m.id, date), list = await S.gaugeChecks([m.id], date, date);
  res.status(status).render('p0/gauge-form', { title: `Kiểm tra căn – ${m.code}`, m, b, ev, day, gauges: await S.gauges({ activeOnly: true }), done: list.filter((c) => !c.cancelled_at), today: h.todayVN(), R: await S.rules(), ...VIEW });
}
const minDate = async () => h.addDays(h.todayVN(), -(await require('../care').calendar()).lookback_days);
router.get('/p0/:id/gauge', enter, async (req, res, next) => {
  const m = await loadMachine(req);
  if (!m) return next();
  const d = h.dateOrNull(req.query.date), today = h.todayVN();
  await renderGauge(req, res, 200, m, { date: d && d <= today && d >= await minDate() ? d : today });
});
router.post('/p0/:id/gauge', enter, async (req, res, next) => {
  const m = await loadMachine(req);
  if (!m) return next();
  const b = req.body, today = h.todayVN(), errors = [], R = await S.rules(), rows = [], ev = {}, reason = h.str(b.order_reason, 500), notes = h.str(b.notes, 500);
  b.date = h.dateOrNull(b.date) || today;
  if (b.date > today || b.date < await minDate()) { errors.push('Ngày kiểm tra: chỉ ghi được hôm nay và vài ngày trước'); b.date = today; }
  const day = await S.dayState(m.id, b.date), have = (await S.gaugeChecks([m.id], b.date, b.date)).filter((c) => !c.cancelled_at);
  if (await db.one('SELECT 1 AS x FROM equipment_idle_days WHERE equipment_id = $1 AND idle_date = $2::date', [m.id, b.date])) errors.push(`Ngày ${h.fmtDate(b.date)} đang đánh dấu "không sử dụng máy"`);
  for (const g of await S.gauges({ activeOnly: true })) {
    if (have.some((c) => c.gauge_id === g.id)) continue;
    const label = `Căn ${g.code}`, before = readPart(b, `z_${g.id}`, `r_${g.id}`, `${label}, trước hiệu chuẩn`, errors), after = readPart(b, `az_${g.id}`, `ar_${g.id}`, `${label}, sau hiệu chuẩn`, errors);
    if (!before) { if (after) errors.push(`${label}: nhập phần "Trước hiệu chuẩn khe hở"`); continue; }
    if (P.gaugeExpired(g, b.date)) { errors.push(`${label}: giấy chứng nhận đã hết hạn ${h.fmtDate(g.cert_expiry)}`); continue; }
    const snap = P.snapGauge(g), e = P.evaluateWeekly({ gauge: snap, before, after }, R);
    ev[g.id] = e; errors.push(...e.errors.map((x) => `${label}: ${x}`));
    if (e.verdict) rows.push({ g, snap, e });
  }
  if (!rows.length && !errors.length) errors.push('Nhập số đọc của ít nhất 1 căn');
  // Căn phải đo TRƯỚC khi hiệu chuẩn khe hở của ngày. Phần "Trước" Không đạt thì hiệu chuẩn rồi đo lại là đúng trình tự.
  const lateOrder = day.gaps.some((x) => x.result === 'done') && rows.some((r) => !r.e.needAfter);
  if (lateOrder && !reason) errors.push('Hôm đó đã ghi hiệu chuẩn khe hở "Hoàn tất" trước khi đo căn. Ghi lý do ở ô bên dưới');
  if (errors.length) return renderGauge(req, res, 400, m, b, { errors, byGauge: ev, needReason: lateOrder });
  const stop = rows.some((r) => r.e.stop);
  let broken = false;
  const ids = await db.tx(async (t) => {
    const out = [];
    for (const r of rows) {
      const x = await t.query(`INSERT INTO p0_gauge_checks (equipment_id, check_date, gauge_id, gauge, before, after, result, order_reason, notes, user_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        ON CONFLICT (equipment_id, check_date, gauge_id) WHERE cancelled_at IS NULL DO NOTHING RETURNING id`, [m.id, b.date, r.g.id, JSON.stringify(r.snap), JSON.stringify(r.e.before), r.e.after ? JSON.stringify(r.e.after) : null, r.e.verdict, lateOrder ? reason : null, notes, req.user.id]);
      if (x.rows.length) out.push({ id: x.rows[0].id, ...r });
    }
    if (out.some((r) => r.e.stop)) broken = await S.markBroken(t, m.id);
    return out;
  });
  if (!ids.length) { flash(req, 'info', 'Căn này đã có người ghi trong ngày.'); return res.redirect(`/p0/${m.id}/gauge?date=${b.date}`); }
  const part = (e) => `R̄ ${P.fx(e.mean, 4)}, E ${P.sg(e.E)}, ΔR ${P.fx(e.dR, 3)} mm`;
  for (const r of ids) await audit(req, 'create', 'p0_gauge', r.id, `${m.code} ngày ${h.fmtDate(b.date)}, căn ${r.snap.code}${r.snap.provisional ? ' (tạm)' : ''}: trước hiệu chuẩn ${part(r.e.before)} → ${WORD[r.e.before.verdict]}${r.e.after ? `; sau hiệu chuẩn ${part(r.e.after)} → ${WORD[r.e.after.verdict]}` : ''}${lateOrder ? ` · đo sau khi đã hiệu chuẩn khe hở: ${reason}` : ''}`.slice(0, 2000));
  if (broken) await audit(req, 'update', 'equipment', m.id, `${m.code}: chuyển "${h.labels.status.broken}" vì căn chuẩn Không đạt sau khi hiệu chuẩn khe hở`);
  ids.filter((r) => r.e.notify).forEach((r) => require('../notify').gaugeFail(req, r.id));
  const hit = ids.find((r) => r.e.stop) || ids.find((r) => r.e.notify);
  if (stop) flash(req, 'error', `${m.code}: căn chuẩn vẫn KHÔNG ĐẠT sau hiệu chuẩn. Ngừng sử dụng máy, lập phiếu báo hư QF 16-07.`);
  else if (hit) flash(req, 'warning', `${m.code}: trước hiệu chuẩn Không đạt, sau hiệu chuẩn Đạt. Báo PT.TB trong ngày để đánh giá ảnh hưởng.`);
  else flash(req, 'success', `${m.code}: căn chuẩn Đạt.${ids.some((r) => r.snap.provisional) ? ` ${P.PROVISIONAL}.` : ''}${day.gap === 'ok' ? '' : ' Tiếp theo: hiệu chuẩn khe hở của ngày.'}`);
  res.redirect(hit ? `/p0/gauge/${hit.id}` : `/care/${m.id}${b.date === today ? '' : `?date=${b.date}`}`);
});
router.get('/p0/gauge/:id', async (req, res, next) => {
  const c = await S.gaugeCheck(req.params.id);
  if (!c) return next();
  res.render('p0/gauge-show', { title: `Kiểm tra căn – ${c.code} – ${h.fmtDate(c.date)}`, c, ...VIEW });
});
router.post('/p0/gauge/:id/impact', manage, async (req, res, next) => {
  const c = await S.gaugeCheck(req.params.id);
  if (!c) return next();
  const text = h.str(req.body.comment, 2000), back = `/p0/gauge/${c.id}`, stop = (m) => { flash(req, 'error', m); return res.redirect(back); };
  if (c.cancelled_at || c.before.verdict !== 'fail') return stop('Lần kiểm tra này không cần đánh giá ảnh hưởng.');
  if (!text) return stop('Ghi đánh giá ảnh hưởng.');
  const r = await db.one('UPDATE p0_gauge_checks SET impact_comment = $2, impact_by = $3, impact_at = now() WHERE id = $1 AND impact_at IS NULL AND cancelled_at IS NULL RETURNING id', [c.id, text, req.user.id]);
  if (!r) return stop('Đã có đánh giá ảnh hưởng.');
  await audit(req, 'update', 'p0_gauge', c.id, `${c.code}: đánh giá ảnh hưởng căn chuẩn Không đạt ngày ${h.fmtDate(c.date)} – ${text}`);
  flash(req, 'success', 'Đã ghi đánh giá ảnh hưởng.');
  res.redirect(back);
});
router.post('/p0/gauge/:id/cancel', approve, async (req, res, next) => {
  const c = await S.gaugeCheck(req.params.id);
  if (!c) return next();
  const reason = h.str(req.body.reason, 500), back = `/p0/gauge/${c.id}`;
  if (!reason) { flash(req, 'error', 'Ghi lý do huỷ.'); return res.redirect(back); }
  const r = await db.one('UPDATE p0_gauge_checks SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL RETURNING id', [c.id, req.user.id, reason]);
  if (r) { await audit(req, 'update', 'p0_gauge', c.id, `${c.code}: HUỶ kiểm tra căn ${c.gauge.code} ngày ${h.fmtDate(c.date)} – ${reason}`); flash(req, 'success', `Đã huỷ. Số liệu vẫn lưu trong hồ sơ.${c.result === 'fail' ? ' Tình trạng máy không tự đổi, xem lại hồ sơ thiết bị.' : ''}`); }
  res.redirect(back);
});

// ---------- QF 16-25: biên bản đã lưu ----------
router.get('/p0/records/:id', async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  res.render('p0/record', { title: `QF 16-25 – ${r.code} – ${h.fmtDate(r.date)}`, r, d: r.data, files: await db.many('SELECT id, filename FROM attachments WHERE check_id = $1 ORDER BY id', [r.check_id]), ...VIEW });
});
router.get('/p0/records/:id/print', async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  res.render('p0/print-1625', { r, d: r.data, eq: await db.one('SELECT code, name, model, serial_no FROM equipment WHERE id = $1', [r.equipment_id]), today: h.todayVN(), ...VIEW });
});
// PT.TB xác nhận biên bản, không cần Trưởng phòng duyệt.
router.post('/p0/records/:id/approve', manage, async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  const back = `/p0/records/${r.check_id}`, stop = (m) => { flash(req, 'error', m); return res.redirect(back); }, note = h.str(req.body.note, 500);
  if (r.cancelled_at || r.approved_at) return stop('Biên bản đã huỷ hoặc đã xác nhận.');
  if (r.result === 'inconclusive' && !r.decision) return stop('Kết quả "Không kết luận được": chờ Trưởng phòng ghi quyết định trước khi xác nhận.');
  const u = await db.one(`UPDATE p0_records SET approved_by = $2, approved_at = now(), approve_note = $3, data = data || '{"ptb":true}' WHERE check_id = $1 AND approved_at IS NULL AND EXISTS (SELECT 1 FROM checks WHERE id = $1 AND cancelled_at IS NULL) RETURNING check_id`, [r.check_id, req.user.id, note]);
  if (!u) return stop('Biên bản đã huỷ hoặc đã xác nhận.');
  await audit(req, 'approve', 'check', r.check_id, `${r.code}: phụ trách thiết bị xác nhận QF 16-25 ngày ${h.fmtDate(r.date)}, ${h.labels.checkResult[r.result]}${note ? ` – ${note}` : ''}`);
  flash(req, 'success', `Đã xác nhận QF 16-25 ${r.code}.`);
  res.redirect(back);
});
router.post('/p0/records/:id/cancel', approve, async (req, res, next) => {
  const r = await S.record(req.params.id);
  if (!r) return next();
  const reason = h.str(req.body.reason, 500), back = `/p0/records/${r.check_id}`;
  if (!reason) { flash(req, 'error', 'Ghi lý do huỷ.'); return res.redirect(back); }
  if (r.cancelled_at) return res.redirect(back);
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [r.equipment_id]);
  await db.tx(async (t) => {
    await t.query('UPDATE checks SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL', [r.check_id, req.user.id, reason]);
    await recomputeNextDue(t, eq, r.date);
  });
  await audit(req, 'update', 'check', r.check_id, `${r.code}: HUỶ QF 16-25 ngày ${h.fmtDate(r.date)} – ${reason}`);
  flash(req, 'success', `Đã huỷ biên bản. Số liệu vẫn lưu trong hồ sơ.${r.result === 'fail' ? ' Tình trạng máy không tự đổi, xem lại hồ sơ thiết bị.' : ''}`);
  res.redirect(back);
});

// ---------- QF 16-25: nhập ----------
async function evalPeriodic(m, it, b) {
  const errors = [], R = await S.rules(), ts = h.localInputToTs(h.str(b.performed_local, 20)), date = ts ? S.vnDay(ts) : h.todayVN();
  if (!ts) errors.push('Ngày giờ không hợp lệ.'); else if (new Date(ts) > new Date(Date.now() + 60000)) errors.push('Ngày giờ không được ở tương lai.');
  const opt = (key, label, lo, hi) => { const x = num(b[key]); if (Number.isNaN(x) || (x !== null && (x < lo || x > hi))) { errors.push(`${label}: số không hợp lệ.`); return null; } return x; };
  const nums = (key, k, label, need = true) => { const xs = cells(b, key, k).map(num); if (!need && xs.every((x) => x === null)) return null; if (xs.some((x) => x === null || !(x > 0))) { errors.push(`${label}: nhập đủ ${k} số lớn hơn 0.`); return null; } return xs; };
  const kind = h.oneOf(b.kind, Object.keys(P.KINDS), '');
  if (!kind) errors.push('Chọn loại kiểm tra.');
  const data = { R, kind, room_temp: opt('room_temp', 'Nhiệt độ phòng', 0, 60), room_rh: opt('room_rh', 'Độ ẩm phòng', 0, 100), action: h.str(b.action_note, 2000) }, parts = {}, refs = [];
  // A. Nhiệt độ mâm
  const set = it.nominal, table = {};
  for (const [k, label] of PLATES) {
    const read = cells(b, `${k}_read`, MINS.length).map(num), shown = cells(b, `${k}_shown`, MINS.length).map(num);
    if (read.some((x) => x === null || Number.isNaN(x))) errors.push(`A. ${label}: nhập đủ ${MINS.length} số đọc chuẩn.`);
    else if (shown.some(Number.isNaN)) errors.push(`A. ${label}: số hiển thị máy có ô không phải số.`);
    else table[k] = MINS.map((t, i) => ({ t, read: read[i], shown: shown[i] }));
  }
  const ref = await CE.refContext(db, h.intOrNull(b.ref_id) || it.reference_equipment_id, date);
  if (!ref) errors.push('A. Chọn nhiệt kế chuẩn.');
  else if (!ref.usable.ok) errors.push(`A. Chuẩn ${ref.equipment.code}: ${ref.usable.reason}`);
  else if (it.T === null || set === null) errors.push('A. Chỉ tiêu chưa có nhiệt độ danh định hoặc giới hạn.');
  else {
    data.ref = MS.calInfo(ref); refs.push(data.ref);
    const ch = MS.channelCorrections(ref, it, set), bad = ch.find((c) => !c.ok);
    if (bad) errors.push(`A. Chuẩn ${ref.equipment.code} tại ${f(set)} °C: ${bad.reason}`);
    else {
      const Us = Math.max(ch[0].U, ch[1].U), U = M.tempU({ U: Us, k: ch[0].k || 2, d: it.resolution || 0, dref: it.ref_resolution || 0, uOther: it.u_other || 0 });
      Object.assign(data, { U_ref: Us, U });
      if (it.T - U <= 0) errors.push(`A. U phép kiểm tra ${f(U)} °C quá lớn so với giới hạn ± ${f(it.T)} °C.`);
      if (table.top && table.bottom) parts.temp = P.evaluateTemp({ set, T: it.T, U, corr: [ch[0].correction, ch[1].correction], top: table.top, bottom: table.bottom });
    }
  }
  // B. Thời gian
  const sw = await CE.refContext(db, h.intOrNull(b.stopwatch_id) || 0, date);
  if (!sw) errors.push('B. Chọn đồng hồ bấm giây.'); else if (!sw.usable.ok) errors.push(`B. Đồng hồ bấm giây ${sw.equipment.code}: ${sw.usable.reason}`); else { data.stopwatch = MS.calInfo(sw); refs.push(data.stopwatch); }
  const heat = nums('heat', 3, 'B. Thời gian gia nhiệt'), press = nums('press', 3, 'B. Thời gian nén');
  if (heat && press) parts.time = P.evaluateTime({ heat, press }, R);
  // C. Lực nén (không bắt buộc)
  const force = nums('force', 3, 'C. Lực nén', false), fu = opt('force_u', 'C. U của chuẩn lực', 0, 100), fc = h.str(b.force_cert, 120), fr = h.str(b.force_ref, 160);
  if (force) {
    data.force_info = { ref: fr, cert: fc, by: h.oneOf(b.force_by, ['ptn', 'hang'], 'ptn') };
    if (!fr || !fc || !(fu > 0)) errors.push('C. Có đo lực thì nhập chuẩn lực, số GCN và U.'); else parts.force = P.evaluateForce({ xs: force, U: fu }, R);
  } else if (fr || fc || fu !== null) errors.push('C. Nhập đủ 3 lần đo lực, hoặc bỏ trống cả phần C.');
  // D. Độ dày
  const lines = [];
  for (const g of await S.gauges({ activeOnly: true })) {
    const label = `D. Căn ${g.code}`, before = readPart(b, `z_${g.id}`, `r_${g.id}`, label, errors, `z2_${g.id}`), after = readPart(b, `az_${g.id}`, `ar_${g.id}`, `${label}, sau hiệu chuẩn`, errors, `az2_${g.id}`);
    if (!before) { if (after) errors.push(`${label}: nhập phần trước hiệu chuẩn.`); continue; }
    if (P.gaugeExpired(g, date)) { errors.push(`${label}: giấy chứng nhận đã hết hạn ${h.fmtDate(g.cert_expiry)}`); continue; }
    lines.push({ gauge: P.snapGauge(g), before, after });
  }
  if (!lines.some((l) => l.gauge.purpose === 'gap_cal')) { if (!errors.some((x) => x.startsWith('D.'))) errors.push('D. Nhập số đọc căn hiệu chuẩn khe hở (1 mm).'); } else parts.thickness = P.evaluateThickness(lines, R);
  const useless = parts.thickness && parts.thickness.rows.find((x) => x.after && x.before.verdict === 'pass');
  if (useless) errors.push(`D. Căn ${useless.gauge.code}: phần trước đã Đạt, không nhập phần "Sau hiệu chuẩn".`);
  // E. Kích thước, bề mặt (chỉ Ban đầu, Sau sửa chữa)
  if (['initial', 'repair'].includes(kind)) {
    const dia = opt('dia', 'E. Đường kính mâm trên', 1, 100), surface = h.oneOf(b.surface, ['pass', 'fail'], ''), cutter = h.oneOf(b.cutter, ['pass', 'fail'], '');
    data.caliper = h.str(b.caliper, 160);
    if (dia === null || !surface || !cutter || !data.caliper) errors.push('E. Nhập đường kính mâm trên, thước kẹp đã dùng, đánh giá bề mặt mâm và dao cắt mẫu.'); else parts.initial = P.evaluateInitial({ dia, surface, cutter }, R);
  }
  const ready = parts.temp && parts.time && parts.thickness && (!['initial', 'repair'].includes(kind) || parts.initial);
  Object.assign(data, { parts, next_due: CE.itemDue(it, date, h) });
  return { errors, ts, date, kind, data, refs, verdict: ready ? P.overall(parts) : null };
}
// Dòng chỉ tiêu mang kết luận CHUNG (để hạn kiểm tra và trạng thái máy theo cả biên bản); các phần là dòng chi tiết.
function valuesOf(it, d, verdict) {
  const p = d.parts, R = d.R, row = (name, unit, measured, target, lo, hi, U, rule, v) => ({ name, unit, measured, target, lo, hi, U, rule, verdict: v });
  const plate = (k, l) => { const x = p.temp.plates[k]; return row(`A. Nhiệt độ ${l.toLowerCase()}`, '°C', x.max - p.temp.set >= p.temp.set - x.min ? x.max : x.min, p.temp.set, p.temp.lo, p.temp.hi, p.temp.U, 'guarded', x.verdict); };
  return [{ item: it.id, ...row(it.name, null, null, null, null, null, null, 'guarded', verdict) }, ...PLATES.map(([k, l]) => plate(k, l)),
    row('B. Thời gian gia nhiệt', 's', p.time.heat.mean, R.time_nom, R.time_nom - R.time_tol, R.time_nom + R.time_tol, null, 'simple', p.time.heat.verdict), row('B. Thời gian nén', 's', p.time.press.mean, R.time_nom, R.time_nom - R.time_tol, R.time_nom + R.time_tol, null, 'simple', p.time.press.verdict),
    ...(p.force ? [row('C. Lực nén', 'N', p.force.mean, R.force_nom, R.force_nom - R.force_tol + p.force.U, R.force_nom + R.force_tol - p.force.U, p.force.U, 'guarded', p.force.verdict)] : []),
    ...p.thickness.rows.map((x) => row(`D. Độ dày, căn ${x.gauge.code}`, 'mm', (x.after || x.before).mean, x.gauge.ref, x.gauge.ref - R.gauge_e, x.gauge.ref + R.gauge_e, null, 'reading_simple', x.verdict)),
    ...(p.initial ? [row('E. Đường kính mâm trên', 'mm', p.initial.dia, R.dia_nom, R.dia_nom - R.dia_tol, R.dia_nom + R.dia_tol, null, 'simple', p.initial.verdict)] : [])];
}
async function renderPeriodic(res, status, m, it, b, ev = null) {
  const [refs, watches, gauges, R] = await Promise.all([db.many(`SELECT id, code, name FROM equipment WHERE reference_standard AND status <> 'retired' ORDER BY ${h.eqOrder('')}`), MS.stopwatches(null), S.gauges({ activeOnly: true }), S.rules()]);
  res.status(status).render('p0/periodic-form', { title: `QF 16-25 – ${m.code}`, m, it, b, ev, refs, watches, gauges, R, ...VIEW });
}
const loadPeriodic = async (req) => { const m = await loadMachine(req), it = m && await S.periodicItem(m.id); return it ? { m, it } : null; };
router.get('/p0/:id/periodic', manage, async (req, res, next) => {
  const x = await loadPeriodic(req);
  if (!x) return next();
  await renderPeriodic(res, 200, x.m, x.it, { performed_local: h.nowLocalInput(), kind: x.m.status === 'broken' ? 'repair' : 'periodic', ref_id: x.it.reference_equipment_id });
});
router.post('/p0/:id/periodic', manage, upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const x = await loadPeriodic(req);
  if (!x) return next();
  const { m, it } = x, b = req.body, ev = await evalPeriodic(m, it, b), files = (req.files || []).filter((y) => y && y.size);
  if (b.action !== 'save') return renderPeriodic(res, 200, m, it, b, { ...ev, preview: true });
  if (ev.errors.length || !ev.verdict) return renderPeriodic(res, 400, m, it, b, ev);
  const eq = await db.one('SELECT * FROM equipment WHERE id = $1', [m.id]), values = valuesOf(it, ev.data, ev.verdict);
  let due = null, broken = false;
  const id = await db.tx(async (t) => {
    const cid = (await t.query('INSERT INTO checks (equipment_id, form_code, performed_at, performed_by, reference_equipment, reference_ids, result, notes, followup) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id',
      [m.id, 'QF 16-25', ev.ts, req.user.id, ev.refs.map((r) => `${r.name} (${r.code}) – GCN ${r.certificate_no || '—'}`).join('; ') || null, ev.refs.map((r) => r.id), ev.verdict, h.str(b.notes, 3000), ev.verdict === 'inconclusive' ? 'repeat' : null])).rows[0].id;
    let seq = 0;
    for (const v of values) {
      seq += 1;
      await t.query(`INSERT INTO check_values (check_id, seq, name, unit, target, min_value, max_value, measured, ok, check_item_id, x_ref, error_value, expanded_u, accept_low, accept_high, decision_rule, verdict, params)
        VALUES ($1, $2, $3, $4, $5::numeric, $6::numeric, $7::numeric, $8, $9, $10, $5::numeric, $11, $12, $6::numeric, $7::numeric, $13, $14, $15)`,
      [cid, seq, v.name.slice(0, 160), v.unit, v.target, v.lo, v.hi, v.measured, v.verdict === 'pass' ? true : v.verdict === 'fail' ? false : null, v.item || null, v.target === null ? null : v.measured - v.target, v.U, v.rule, v.verdict, JSON.stringify({ meta: { name: v.name, unit: v.unit, method: 'p0_periodic', form: 'QF 16-25' }, warnings: [], errors: [] })]);
    }
    await t.query('INSERT INTO p0_records (check_id, kind, data) VALUES ($1, $2, $3)', [cid, ev.kind, JSON.stringify(ev.data)]);
    if (ev.verdict === 'pass') due = await recomputeNextDue(t, eq, ev.date);
    if (ev.verdict === 'fail') broken = await S.markBroken(t, m.id);
    return cid;
  });
  if (files.length) await saveFiles(files, { equipmentId: m.id, checkId: id, userId: req.user.id });
  await audit(req, 'create', 'check', id, `${m.code}: QF 16-25 (${P.KINDS[ev.kind]}) – ${h.labels.checkResult[ev.verdict]} – ${values.slice(1).map((v) => `${v.name}: ${f(v.measured, 4)} ${v.unit} ${h.labels.checkResult[v.verdict]}`).join('; ')}${due ? ` · hạn kế tiếp ${h.fmtDate(due)}` : ''}`.slice(0, 2000));
  if (broken) await audit(req, 'update', 'equipment', m.id, `${m.code}: chuyển "${h.labels.status.broken}" vì QF 16-25 Không đạt`);
  if (ev.verdict === 'fail') { require('../notify').checkFail(req, id); flash(req, 'error', `${m.code}: QF 16-25 KHÔNG ĐẠT. Ngừng sử dụng máy, lập phiếu báo hư QF 16-07.`); }
  else if (ev.verdict === 'inconclusive') flash(req, 'warning', `${m.code}: KHÔNG KẾT LUẬN ĐƯỢC. Kiểm tra lại, hoặc chờ Trưởng phòng quyết định.`);
  else flash(req, 'success', `Đã lưu QF 16-25 ${m.code}: Đạt. Chờ phụ trách thiết bị xác nhận.`);
  res.redirect(`/p0/records/${id}`);
});

module.exports = router;
