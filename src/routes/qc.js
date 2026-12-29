// D7.1 – Mẫu QC (X-chart): lập giới hạn lô, duyệt, nhập hằng ngày, xử lý C / K, phiếu hành động khắc phục.
// Giá trị đã nhập không sửa, không xoá: chỉ huỷ có lý do (vẫn giữ hồ sơ). Mọi thao tác ghi Nhật ký hệ thống (A8).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const X = require('../xchart');
const Q = require('../qc');
const { renderChart } = require('../xchart-svg');
const { requirePerm, csrfAfterUpload, flash, audit } = require('../middleware');
const { upload, saveFiles } = require('../services');
const { storageGuard } = require('../storage');

const router = express.Router();
const enter = requirePerm('check.create');
const manage = requirePerm('check.manage');       // PT.TB
const approveCA = requirePerm('release.approve'); // Trưởng phòng
const GRADE_TONE = { D: 'success', C: 'warning', K: 'danger' };

function strictNum(v) {
  const s = String(v ?? '').trim().replace(/\s+/g, '').replace(',', '.');
  if (!s) return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : NaN;
}
const f = (v, d = 3) => (v === null || v === undefined ? '—' : h.fmtNum(Math.round(v * 10 ** d) / 10 ** d));
// Máy P0: mỗi kết quả là 3 mẫu thử, giá trị QC = trung vị. raw: mảng ô nhập → [{ v, s } | null (bỏ trống)] hoặc { error }.
const { N_SPEC, median } = require('../p0');
function readSpecimens(raw, count) {
  const xs = Array.from({ length: count * N_SPEC }, (_, i) => strictNum(raw[i]));
  if (xs.some(Number.isNaN)) return { error: 'có ô không phải số' };
  const sets = Array.from({ length: count }, (_, i) => xs.slice(i * N_SPEC, (i + 1) * N_SPEC));
  const part = sets.findIndex((s) => s.some((x) => x === null) && s.some((x) => x !== null));
  return part >= 0 ? { error: `lần ${part + 1} chưa đủ ${N_SPEC} mẫu thử` } : sets.map((s) => (s[0] === null ? null : { v: median(s), s }));
}
const offStep = (v, d) => d > 0 && Math.abs(v / d - Math.round(v / d)) > 1e-6;
const VIEW = { X, Q, f, GRADE_TONE, N_SPEC };

const chartPoint = (r) => ({ value: r.value, grade: r.qc_grade, date: r.date, session: Q.SESSION[r.qc_session], lot: r.lot_code, CL: r.qc.CL, sigma: r.qc.sigma, tam: r.qc.status === 'tam', url: `/qc/results/${r.id}`, note: (r.qc.reasons || []).join('; ') });

router.get('/qc', async (req, res) => {
  res.render('qc/index', { title: 'Mẫu QC (X-chart)', ...(await Q.overview()), ...VIEW });
});

// ---------- Giới hạn lô (đặt trước /qc/:itemId) ----------
async function loadLimit(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const l = await db.one('SELECT check_item_id FROM qc_limits WHERE id = $1', [id]);
  if (!l) return null;
  const item = await Q.loadItem(l.check_item_id);
  if (!item) return null;
  const limits = await Q.limitsFor(item.id);
  return { item, limits, l: limits.find((x) => x.id === Number(id)) };
}
// CL và σ áp dụng: CL từ các kết quả ban đầu của lô; σ = σ chính thức gần nhất của máy, chưa có thì σ tạm.
function computeLimit(l, limits, R) {
  const init = X.initialLimits((l.initial || []).map((x) => x.v), R);
  const off = Q.latestOfficial(limits);
  return { init, cl: init.CL, sd: init.sigma, ...(off ? { sigma: off.sigma, status: 'chinh_thuc', source: 'mr_20', n: off.n } : { sigma: init.sigma, status: 'tam', source: 'tam_10', n: init.n }) };
}

router.get('/qc/limits/:id', async (req, res, next) => {
  const d = await loadLimit(req.params.id);
  if (!d) return next();
  const R = await Q.rules();
  const c = d.l.state === 'approved' ? null : computeLimit(d.l, d.limits, R);
  const en = d.l.state === 'proposed' ? await Q.recentEn(d.item.equipment_id, R.en_days, h.todayVN()) : null;
  const shown = c || { cl: d.l.cl, sigma: d.l.sigma, sd: d.l.initial_sd, status: d.l.status, source: d.l.sigma_source, n: d.l.n, init: { ok: true, errors: [], n: (d.l.initial || []).length } };
  res.render('qc/limits', { title: `Giới hạn lô ${d.l.lot_code} – ${d.item.code}`, ...d, c: shown, en, R: d.l.rules || R, ...VIEW });
});

router.get('/qc/:itemId/limits/new', enter, async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const today = h.todayVN();
  const [limits, lots] = await Promise.all([Q.limitsFor(item.id), db.many("SELECT id, code, lot_no, expiry_date, active FROM reference_materials WHERE kind = 'qc_lot' AND active ORDER BY id DESC")]);
  const cur = Q.currentByLot(limits);
  res.render('qc/limits-new', { title: `Lập giới hạn lô mới – ${item.code}`, item, lots: lots.filter((m) => Q.lotUsable(m, today)).map((m) => ({ ...m, has: cur.has(m.id) })), open: limits.filter((l) => ['draft', 'proposed'].includes(l.state)), R: await Q.rules(), ...VIEW });
});
router.post('/qc/:itemId/limits', enter, async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const lot = await db.one("SELECT * FROM reference_materials WHERE id = $1 AND kind = 'qc_lot'", [h.intOrNull(req.body.lot_id) || 0]);
  if (!lot || !Q.lotUsable(lot, h.todayVN())) { flash(req, 'error', 'Chọn lô mẫu QC còn hạn dùng.'); return res.redirect(`/qc/${item.id}/limits/new`); }
  const r = await db.one(`INSERT INTO qc_limits (lot_id, equipment_id, check_item_id, created_by) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`, [lot.id, item.equipment_id, item.id, req.user.id]);
  if (!r) {
    const o = await db.one("SELECT id FROM qc_limits WHERE lot_id = $1 AND check_item_id = $2 AND state IN ('draft', 'proposed')", [lot.id, item.id]);
    return res.redirect(`/qc/limits/${o.id}`);
  }
  await audit(req, 'create', 'qc_limit', r.id, `${item.code} – ${item.name}: bắt đầu lập giới hạn lô ${lot.code}`);
  res.redirect(`/qc/limits/${r.id}`);
});

// Lưu các kết quả ban đầu (có thể nhập dần); đủ số lượng thì gửi duyệt.
router.post('/qc/limits/:id/values', enter, async (req, res, next) => {
  const d = await loadLimit(req.params.id);
  if (!d) return next();
  const back = `/qc/limits/${d.l.id}`;
  if (d.l.state !== 'draft') { flash(req, 'error', 'Bộ kết quả này đã gửi duyệt, không sửa được.'); return res.redirect(back); }
  const R = await Q.rules();
  const p0 = d.item.is_p0, sets = p0 ? readSpecimens(h.arr(req.body.v), R.init_n) : null;
  if (sets && sets.error) { flash(req, 'error', `Chưa lưu: ${sets.error}.`); return res.redirect(back); }
  const raw = p0 ? sets.map((x) => x && x.v) : h.arr(req.body.v).slice(0, R.init_n).map(strictNum);
  if (raw.some(Number.isNaN)) { flash(req, 'error', 'Chưa lưu: có ô không phải số.'); return res.redirect(back); }
  const old = d.l.initial || [];
  const values = [];
  raw.forEach((v, i) => { if (v !== null) values.push(old[i] && old[i].v === v && (!p0 || String(old[i].s) === String(sets[i].s)) ? old[i] : { v, ...(p0 ? { s: sets[i].s } : {}), at: new Date().toISOString(), by: req.user.full_name }); });
  const send = req.body.action === 'propose';
  const c = computeLimit({ initial: values }, d.limits, R);
  if (send && !Q.lotUsable(d.l, h.todayVN())) { flash(req, 'error', 'Lô mẫu đã hết hạn hoặc ngừng dùng.'); return res.redirect(back); }
  const ok = send && c.init.ok;
  await db.query("UPDATE qc_limits SET initial = $2, cl = $3, sigma = $4, initial_sd = $5, status = $6, sigma_source = $7, n = $8, state = $9 WHERE id = $1 AND state = 'draft'",
    [d.l.id, JSON.stringify(values), c.cl, c.sigma, c.sd, c.status, c.source, c.n, ok ? 'proposed' : 'draft']);
  await audit(req, 'update', 'qc_limit', d.l.id, `${d.item.code} lô ${d.l.lot_code}: ${ok ? 'gửi duyệt' : 'lưu'} ${values.length} kết quả ban đầu (${values.map((x) => `${h.fmtNum(x.v)}${x.s ? ` [${x.s.map((y) => h.fmtNum(y)).join(' / ')}]` : ''}`).join('; ')})${ok ? ` – CL ${f(c.cl)}, σ ${f(c.sigma)}` : ''}`);
  if (send && !ok) flash(req, 'error', `Đã lưu nhưng chưa gửi duyệt được: ${c.init.errors.join('; ')}.`);
  else flash(req, 'success', ok ? 'Đã gửi PT.TB duyệt. Lô chỉ dùng được sau khi duyệt.' : `Đã lưu ${values.length}/${R.init_n} kết quả.`);
  res.redirect(back);
});

router.post('/qc/limits/:id/decide', manage, async (req, res, next) => {
  const d = await loadLimit(req.params.id);
  if (!d) return next();
  const back = `/qc/limits/${d.l.id}`;
  const reason = h.str(req.body.reason, 500);
  if (d.l.state !== 'proposed') { flash(req, 'info', 'Giới hạn này không ở trạng thái chờ duyệt.'); return res.redirect(back); }
  if (req.body.action === 'reject') {
    if (!reason) { flash(req, 'error', 'Ghi lý do không duyệt.'); return res.redirect(back); }
    await db.query("UPDATE qc_limits SET state = 'rejected', reason = $2, approved_by = $3, approved_at = now() WHERE id = $1 AND state = 'proposed'", [d.l.id, reason, req.user.id]);
    await audit(req, 'update', 'qc_limit', d.l.id, `${d.item.code} lô ${d.l.lot_code}: KHÔNG duyệt giới hạn – ${reason}`);
    flash(req, 'warning', 'Đã ghi không duyệt. KNV có thể lập lại bộ kết quả mới cho lô này.');
    return res.redirect(`/qc/${d.item.id}`);
  }
  const R = await Q.rules();
  const today = h.todayVN();
  const c = computeLimit(d.l, d.limits, R);
  if (!c.init.ok || !(c.sigma > 0)) { flash(req, 'error', `Không duyệt được: ${c.init.errors.join('; ') || 'σ không hợp lệ'}.`); return res.redirect(back); }
  if (!Q.lotUsable(d.l, today)) { flash(req, 'error', 'Không duyệt được: lô mẫu đã hết hạn hoặc ngừng dùng.'); return res.redirect(back); }
  const en = await Q.recentEn(d.item.equipment_id, R.en_days, today);
  if (!en && !reason) { flash(req, 'error', `Máy chưa có kết quả mẫu chuẩn En ≤ 1 trong ${R.en_days} ngày. Muốn duyệt thì phải ghi lý do.`); return res.redirect(back); }
  const up = await db.query("UPDATE qc_limits SET state = 'approved', cl = $2, sigma = $3, initial_sd = $4, status = $5, sigma_source = $6, n = $7, rules = $8, reason = $9, approved_by = $10, approved_at = now() WHERE id = $1 AND state = 'proposed' RETURNING id",
    [d.l.id, c.cl, c.sigma, c.sd, c.status, c.source, c.n, JSON.stringify(R), reason, req.user.id]);
  if (!up.rows.length) return res.redirect(back);
  await audit(req, 'approve', 'qc_limit', d.l.id, `${d.item.code} lô ${d.l.lot_code}: duyệt giới hạn ${Q.STATUS[c.status]} – CL ${f(c.cl)}, σ ${f(c.sigma)} (${X.sigmaSourceText({ sigma_source: c.source, n: c.n })})${en ? '' : `; CHƯA có En ≤ 1 trong ${R.en_days} ngày`}${reason ? ` – ${reason}` : ''}`);
  flash(req, 'success', `Đã duyệt. Lô ${d.l.lot_code} dùng được trên ${d.item.code}.`);
  res.redirect(`/qc/${d.item.id}`);
});

// σ chính thức: duyệt giá trị mới hoặc xem xét và giữ nguyên. Tạo dòng mới cho các lô đang dùng; CL giữ nguyên, kết quả cũ không đánh giá lại.
router.post('/qc/:itemId/sigma', manage, async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const R = await Q.rules();
  const [limits, rows] = await Promise.all([Q.limitsFor(item.id), Q.results(item.id)]);
  const sp = await Q.sigmaProposal(item, limits, rows, R, h.todayVN());
  const keep = req.body.action === 'keep';
  const reason = h.str(req.body.reason, 500);
  const fail = (m) => { flash(req, 'error', m); return res.redirect(`/qc/${item.id}`); };
  if (!sp) return fail('Chưa có lô nào đang dùng.');
  if (keep && !sp.last) return fail('Chưa có σ chính thức để giữ nguyên.');
  if (keep && !reason) return fail('Ghi lý do giữ nguyên σ.');
  if (!keep && !sp.s.ready) return fail(`Chưa đủ ${R.sigma_n} ngày có kết quả để tính σ.`);
  if (!keep && Math.abs(Number(req.body.sigma) - sp.s.sigma) > 1e-9) return fail('Có kết quả mới sau khi mở trang, σ đã thay đổi. Hãy xem lại rồi duyệt.');
  const v = keep ? { sigma: sp.last.sigma, n: sp.last.n, mr: sp.last.mr_bar } : { sigma: sp.s.sigma, n: sp.s.n, mr: sp.s.mrBar };
  await db.tx(async (t) => {
    for (const l of sp.lots) {
      await t.query(
        `INSERT INTO qc_limits (lot_id, equipment_id, check_item_id, state, status, cl, sigma, sigma_source, n, mr_bar, initial, initial_sd, rules, reason, created_by, approved_by, approved_at)
         VALUES ($1, $2, $3, 'approved', 'chinh_thuc', $4, $5, 'mr_20', $6, $7, $8, $9, $10, $11, $12, $12, now())`,
        [l.lot_id, item.equipment_id, item.id, l.cl, v.sigma, v.n, v.mr, JSON.stringify(l.initial || []), l.initial_sd, JSON.stringify(R), reason, req.user.id]);
    }
  });
  await audit(req, 'approve', 'qc_limit', item.id, `${item.code} – ${item.name}: ${keep ? 'xem xét, giữ nguyên' : 'duyệt'} σ chính thức ${f(v.sigma)} (MR̄ ${f(v.mr)}, n = ${v.n}) cho lô ${sp.lots.map((l) => l.lot_code).join(', ')}${reason ? ` – ${reason}` : ''}`);
  flash(req, 'success', keep ? 'Đã ghi xem xét σ, giữ nguyên giá trị.' : `Đã duyệt σ chính thức = ${f(v.sigma)}. Kết quả cũ giữ nguyên đánh giá.`);
  res.redirect(`/qc/${item.id}`);
});

// ---------- Màn hình của 1 máy × chỉ tiêu + nhập hằng ngày ----------
async function renderItem(req, res, status, item, form = {}, error = null) {
  const today = h.todayVN(), R = await Q.rules();
  const [limits, rows, siblings] = await Promise.all([Q.limitsFor(item.id), Q.results(item.id), Q.itemsOf(item.equipment_id)]);
  const cur = [...Q.currentByLot(limits).values()].filter((l) => Q.lotUsable(l, today));
  const live = rows.filter((r) => !r.cancelled_at);
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : '';
  const shown = month ? rows.filter((r) => r.date.startsWith(month)) : rows.slice(-60);
  const last = live[live.length - 1];
  const lotDefault = last && cur.some((l) => l.lot_id === last.qc_lot_id) ? last.qc_lot_id : cur.length ? cur[cur.length - 1].lot_id : null;
  const now = h.nowLocalInput();
  const pDate = /^\d{4}-\d{2}-\d{2}/.test(form.performed_local || '') ? form.performed_local.slice(0, 10) : today;
  const press = item.active ? await Q.dayGate(item.equipment_id, pDate) : null;
  res.status(status).render('qc/item', { press, pDate,
    title: `Mẫu QC – ${item.code}`, rmonth: month || today.slice(0, 7), reviews: await db.many('SELECT r.*, u.full_name AS by FROM monthly_reviews r LEFT JOIN users u ON u.id = r.reviewed_by WHERE r.check_item_id = $1 AND r.month = $2 ORDER BY r.reviewed_at DESC, r.id DESC', [item.id, month || today.slice(0, 7)]), item, limits, cur, siblings, R, month, error, rows: shown.slice().reverse(), blocking: live.find((r) => r.pending) || null, open: Q.openKs(rows),
    k: { performed_local: now, session: Number(now.slice(11, 13)) < 12 ? 'sang' : 'chieu', lot_id: lotDefault, value: '', v: [], notes: '', ...form },
    svg: renderChart(shown.filter((r) => !r.cancelled_at).map(chartPoint), R, { unit: item.unit || '', title: `X-chart ${item.name} ${item.code}` }),
    sp: await Q.sigmaProposal(item, limits, rows, R, today), hasPeriodic: !!(await db.one("SELECT 1 AS x FROM equipment_check_items WHERE equipment_id = $1 AND active AND method <> 'xchart' LIMIT 1", [item.equipment_id])), ...VIEW,
  });
}
router.get('/qc/:itemId', async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  await renderItem(req, res, 200, item);
});

router.post('/qc/:itemId', enter, async (req, res, next) => {
  const item = await Q.loadItem(req.params.itemId);
  if (!item) return next();
  const k = { performed_local: h.str(req.body.performed_local, 20) || '', session: h.oneOf(req.body.session, ['sang', 'chieu'], ''), lot_id: h.intOrNull(req.body.lot_id), value: h.str(req.body.value, 40) || '', v: h.arr(req.body.v).slice(0, N_SPEC).map((x) => h.str(x, 40) || ''), notes: h.str(req.body.notes, 1000) || '', pressure_reason: h.str(req.body.pressure_reason, 500) || '' };
  const bad = (m) => renderItem(req, res, 400, item, k, m);
  if (!item.active) return bad('Chỉ tiêu này đã ngừng dùng.');
  if (item.eq_status === 'retired') return bad('Thiết bị đã ngưng sử dụng.');
  const spec = item.is_p0 ? readSpecimens(k.v, 1) : null;
  if (spec && (spec.error || !spec[0])) return bad(`Nhập đủ ${N_SPEC} mẫu thử là số.`);
  const s3 = spec && spec[0].s;
  if (spec) k.value = h.fmtNum(spec[0].v);
  const value = spec ? spec[0].v : strictNum(k.value), ts = h.localInputToTs(k.performed_local), date = k.performed_local.slice(0, 10);
  if (value === null || Number.isNaN(value)) return bad('Nhập 1 giá trị đo là số.');
  if (!ts || Number.isNaN(Date.parse(ts))) return bad('Thời gian không hợp lệ.');
  if (Date.parse(ts) > Date.now() + 5 * 60000) return bad('Thời gian đo không được ở tương lai.');
  if (!k.session) return bad('Chọn buổi sáng hoặc chiều.');
  const R = await Q.rules();
  const [limits, rows] = await Promise.all([Q.limitsFor(item.id), Q.results(item.id)]);
  const lim = Q.currentByLot(limits).get(k.lot_id);
  if (!lim) return bad('Lô này chưa có giới hạn được PT.TB duyệt trên máy này.');
  if (!Q.lotUsable(lim, date)) return bad(`Lô ${lim.lot_code} đã hết hạn dùng hoặc ngừng dùng.`);
  const firstApproved = limits.find((l) => l.state === 'approved' && l.lot_id === k.lot_id);
  if (date < Q.vnDay(firstApproved.approved_at)) return bad(`Không ghi được kết quả trước ngày duyệt giới hạn (${h.fmtDate(Q.vnDay(firstApproved.approved_at))}).`);
  const live = rows.filter((r) => !r.cancelled_at);
  const dup = live.find((r) => r.value === value && r.qc_lot_id === k.lot_id && new Date(r.performed_at).getTime() === Date.parse(ts));
  if (dup) return res.redirect(`/qc/results/${dup.id}`); // bấm Lưu 2 lần
  const wait = live.find((r) => r.pending);
  if (wait) { flash(req, 'error', wait.pending === 'extra' ? 'Kết quả cảnh báo (C) này chưa đo thêm mẫu. Nhập đủ rồi mới ghi kết quả mới.' : 'Kết quả này chưa ghi hướng xử lý. Ghi xong rồi mới nhập kết quả mới.'); return res.redirect(`/qc/results/${wait.id}`); }

  // Máy Wallace: chưa nhập áp suất hoặc áp suất Không đạt; máy P0: điểm 0, khe hở chưa Đạt → phải ghi lý do mới lưu được (không chặn cứng).
  const press = await Q.dayGate(item.equipment_id, date);
  if (press && !k.pressure_reason) return bad(`${press.text}. ${press.p0 ? 'Làm và ghi kiểm tra hằng ngày trước' : 'Nhập áp suất trước'}, hoặc ghi lý do vẫn đo mẫu QC ở ô bên dưới rồi lưu lại.`);

  const ev = X.evaluateX({ value, CL: lim.cl, sigma: lim.sigma, history: Q.trendHistory(rows, k.lot_id, new Date(ts)) }, R);
  if (!ev.ok) return bad(ev.errors.join('; '));
  const lastPass = live.filter((r) => r.result === 'pass' && new Date(r.performed_at) < new Date(ts)).pop();
  const verdict = ev.grade === 'K' ? 'fail' : ev.grade === 'C' ? 'inconclusive' : 'pass';
  const qc = { limit_id: lim.id, CL: lim.cl, sigma: lim.sigma, status: lim.status, sigma_source: lim.sigma_source, n: lim.n, z: ev.z, side: ev.side, zone: ev.zone, reasons: ev.reasons, needExtra: ev.needExtra, needHandling: ev.needHandling, rules: R, last_pass_at: lastPass ? lastPass.performed_at : null, ...(s3 ? { specimens: s3 } : {}), ...(press ? { [press.p0 ? 'gate' : 'pressure']: { text: press.text, reason: k.pressure_reason } } : {}) };
  const params = {
    meta: { item_id: item.id, name: item.name, unit: item.unit || '', method: 'xchart', rule_configured: 'xchart', material: { id: lim.lot_id, code: lim.lot_code, lot_no: lim.lot_no, expiry_date: lim.expiry_date, qc_min: null, qc_max: null }, raw: { readings: s3 ? s3.map((x) => h.fmtNum(x)).join('; ') : k.value }, ...(s3 ? { stat: 'median' } : {}) },
    qc, ruleText: 'X-chart – HD 19-01', errors: [], warnings: ev.reasons, evaluated_at: new Date().toISOString(),
  };
  const id = await db.tx(async (t) => {
    const r = await t.query(
      `INSERT INTO checks (equipment_id, form_code, performed_at, performed_by, reference_note, result, notes, qc_session, qc_grade, qc_lot_id, qc_limit_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [item.equipment_id, item.form_code, ts, req.user.id, `Lô QC ${lim.lot_code}`, verdict, k.notes || null, k.session, ev.grade, lim.lot_id, lim.id]);
    await t.query(
      `INSERT INTO check_values (check_id, seq, name, unit, target, min_value, max_value, measured, ok, check_item_id, x_ref, error_value, accept_low, accept_high, decision_rule, verdict, params)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7, $8, $9, $4, $10, $11, $12, 'xchart', $13, $14)`,
      [r.rows[0].id, item.name.slice(0, 160), item.unit, lim.cl, ev.actLow, ev.actHigh, value, verdict === 'pass' ? true : verdict === 'fail' ? false : null, item.id, value - lim.cl, ev.warnLow, ev.warnHigh, verdict, JSON.stringify(params)]);
    await t.query('UPDATE reference_materials SET start_date = $2 WHERE id = $1 AND start_date IS NULL', [lim.lot_id, date]);
    return r.rows[0].id;
  });
  await audit(req, 'create', 'check', id, `${item.code} – ${item.name}, lô ${lim.lot_code}, ${Q.SESSION[k.session].toLowerCase()}: ${s3 ? `${s3.map((x) => h.fmtNum(x)).join(' / ')}, trung vị ` : ''}${h.fmtNum(value)} ${item.unit || ''} → ${ev.grade}${ev.reasons.length ? ` (${ev.reasons.join('; ')})` : ''}; CL ${f(lim.cl)}, σ ${f(lim.sigma)}${press ? `; ${press.text} – vẫn đo vì: ${k.pressure_reason}` : ''}`);
  const off = (s3 || [value]).find((x) => offStep(x, item.resolution)), step = off !== undefined ? ` Lưu ý: ${h.fmtNum(off)} không đúng bậc đọc ${h.fmtNum(item.resolution)} của máy, kiểm tra lại số đã ghi.` : '';
  if (ev.grade === 'K') {
    await torqueK(req, item, id, date);
    require('../notify').checkFail(req, id);
    flash(req, 'error', `KHÔNG ĐẠT (K). Ngừng sử dụng ${item.code}. Ghi hướng xử lý và gửi phiếu hành động khắc phục.${step}`);
  } else if (ev.grade === 'C') flash(req, 'warning', `CẢNH BÁO (C). ${ev.needExtra ? `Đo thêm ${R.extra_n} ${s3 ? `lần, mỗi lần ${N_SPEC} mẫu QC,` : 'mẫu QC'} trước khi đo mẫu thử.` : 'Ghi hướng xử lý cảnh báo xu hướng.'}${step}`);
  else { flash(req, step ? 'warning' : 'success', `Đạt (Đ): ${h.fmtNum(value)} ${item.unit || ''}.${step}`); return res.redirect(`/qc/${item.id}`); }
  res.redirect(`/qc/results/${id}`);
});

// D7.5: mẫu QC = K → hiệu chuẩn mômen lại (chỉ máy có việc bảo trì gắn cờ này).
const torqueK = (req, item, id, date) => require('../care').requestTorque(req, { equipmentId: item.equipment_id, source: 'qc', sourceId: id, eventDate: date, reason: 'Mẫu QC Không đạt (K)' });

// ---------- Một kết quả ----------
async function loadResult(id) {
  if (!/^\d+$/.test(String(id))) return null;
  const v = await db.one('SELECT check_item_id FROM check_values v JOIN checks k ON k.id = v.check_id WHERE v.check_id = $1 AND k.qc_grade IS NOT NULL LIMIT 1', [id]);
  if (!v) return null;
  const item = await Q.loadItem(v.check_item_id) || await db.one(`${Q.ITEM} WHERE i.id = $1`, [v.check_item_id]);
  const rows = await Q.results(v.check_item_id);
  return { item, rows, k: rows.find((r) => r.id === Number(id)) };
}
router.get('/qc/results/:id', async (req, res, next) => {
  const d = await loadResult(req.params.id);
  if (!d) return next();
  const [who, files] = await Promise.all([
    db.one(`SELECT h1.full_name AS handled, c.full_name AS ca, x.full_name AS cancelled FROM checks k LEFT JOIN users h1 ON h1.id = k.handled_by LEFT JOIN users c ON c.id = k.ca_approved_by LEFT JOIN users x ON x.id = k.cancelled_by WHERE k.id = $1`, [d.k.id]),
    db.many('SELECT id, filename, created_at FROM attachments WHERE check_id = $1 ORDER BY id', [d.k.id]),
  ]);
  res.render('qc/result', { title: `Kết quả QC – ${d.item.code}`, item: d.item, k: d.k, who, files, open: Q.openKs(d.rows).find((r) => r.id === d.k.id) || null, R: d.k.qc.rules || await Q.rules(), ...VIEW });
});
const act = (perm, fn) => [perm, async (req, res, next) => {
  const d = await loadResult(req.params.id);
  if (!d) return next();
  const back = `/qc/results/${d.k.id}`;
  const stop = (m, type = 'error') => { flash(req, type, m); return res.redirect(back); };
  if (d.k.cancelled_at) return stop('Kết quả này đã bị huỷ.');
  return fn(req, res, d, stop, back);
}];

// Ghi lại đánh giá sau khi đo thêm / ghi xử lý. Giá trị đo ban đầu không đổi.
async function settle(t, k) {
  const wait = Q.pendingOf(k);
  const verdict = k.qc_grade === 'K' ? 'fail' : wait ? 'inconclusive' : 'pass';
  await t.query('UPDATE checks SET qc_grade = $2, result = $3 WHERE id = $1', [k.id, k.qc_grade, verdict]);
  await t.query("UPDATE check_values SET verdict = $2, ok = $3 WHERE check_id = $1", [k.id, verdict, verdict === 'pass' ? true : verdict === 'fail' ? false : null]);
  return verdict;
}

router.post('/qc/results/:id/extra', ...act(enter, async (req, res, d, stop, back) => {
  const { k, item } = d;
  if (k.pending !== 'extra') return stop('Kết quả này không cần đo thêm, hoặc đã nhập rồi.', 'info');
  const R = k.qc.rules, sets = item.is_p0 ? readSpecimens(h.arr(req.body.v), R.extra_n) : null;
  if (sets && (sets.error || sets.some((x) => !x))) return stop(`Nhập đủ ${R.extra_n} lần, mỗi lần ${N_SPEC} mẫu thử là số.`);
  const xs = sets ? sets.map((x) => x.v) : h.arr(req.body.v).map(strictNum);
  if (xs.length !== R.extra_n || xs.some((v) => v === null || Number.isNaN(v))) return stop(`Nhập đủ ${R.extra_n} kết quả là số.`);
  const r = X.resolveExtra({ extra: xs, CL: k.qc.CL, sigma: k.qc.sigma }, R);
  let verdict;
  await db.tx(async (t) => {
    const up = await t.query('UPDATE checks SET qc_extra = $2 WHERE id = $1 AND qc_extra IS NULL RETURNING id', [k.id, JSON.stringify({ values: xs, ...(sets ? { sets: sets.map((x) => x.s) } : {}), at: new Date().toISOString(), by: req.user.full_name, text: r.text })]);
    if (!up.rows.length) return;
    k.qc_extra = { values: xs }; k.qc_grade = r.grade;
    verdict = await settle(t, k);
  });
  if (!verdict) return stop('Đã có người nhập kết quả đo thêm.', 'info');
  await audit(req, 'update', 'check', k.id, `${item.code}: đo thêm QC ${xs.map((v, i) => `${h.fmtNum(v)}${sets ? ` [${sets[i].s.map((y) => h.fmtNum(y)).join(' / ')}]` : ''}`).join('; ')} → ${r.grade === 'K' ? `K (${r.text})` : r.text}`);
  if (r.grade === 'K') { await torqueK(req, item, k.id, k.date); require('../notify').checkFail(req, k.id); return stop(`${r.text} → KHÔNG ĐẠT (K). Ngừng sử dụng ${item.code}. Ghi hướng xử lý và gửi phiếu hành động khắc phục.`); }
  return stop(verdict === 'pass' ? 'C – đã xử lý. Được phép đo mẫu.' : 'Mẫu đo thêm đạt. Còn cảnh báo xu hướng: ghi hướng xử lý.', verdict === 'pass' ? 'success' : 'warning');
}));

router.post('/qc/results/:id/handling', ...act(enter, async (req, res, d, stop) => {
  const { k, item } = d;
  const text = h.str(req.body.handling, 3000);
  if (k.pending !== 'handling') return stop('Kết quả này không chờ ghi xử lý.', 'info');
  if (!text) return stop('Ghi hướng xử lý.');
  let verdict;
  await db.tx(async (t) => {
    const up = await t.query('UPDATE checks SET handling = $2, handled_by = $3, handled_at = now() WHERE id = $1 AND handling IS NULL RETURNING id', [k.id, text, req.user.id]);
    if (!up.rows.length) return;
    k.handling = text;
    verdict = await settle(t, k);
  });
  await audit(req, 'update', 'check', k.id, `${item.code}: hướng xử lý QC ${k.qc_grade} – ${text}`);
  return stop(verdict === 'fail' ? 'Đã ghi hướng xử lý. Bước tiếp theo: gửi phiếu hành động khắc phục.' : 'Đã ghi xử lý. C – đã xử lý.', verdict === 'fail' ? 'warning' : 'success');
}));

// Phiếu hành động khắc phục của K: gửi → Trưởng phòng duyệt hoặc trả lại.
router.post('/qc/results/:id/ca', enter, upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
  const d = await loadResult(req.params.id);
  if (!d) return next();
  const { k, item } = d;
  const stop = (m, type = 'error') => { flash(req, type, m); return res.redirect(`/qc/results/${k.id}`); };
  if (k.cancelled_at || k.qc_grade !== 'K' || k.ca_approved_at || k.ca_submitted_at) return stop('Không gửi được: phiếu đã gửi, đã duyệt, hoặc kết quả không phải K.');
  if (!k.handling) return stop('Ghi hướng xử lý trước.');
  const ref = h.str(req.body.ca_ref, 80), impact = h.str(req.body.impact_note, 3000);
  const files = (req.files || []).filter((x) => x && x.size);
  const has = files.length || await db.one('SELECT 1 AS x FROM attachments WHERE check_id = $1 LIMIT 1', [k.id]);
  if (!ref || !impact || !has) return stop('Cần đủ: số phiếu, đánh giá ảnh hưởng và tệp phiếu hành động khắc phục.');
  await saveFiles(files, { equipmentId: item.equipment_id, checkId: k.id, userId: req.user.id });
  await db.query('UPDATE checks SET ca_ref = $2, impact_note = $3, ca_submitted_at = now(), ca_return_note = NULL WHERE id = $1 AND ca_approved_at IS NULL', [k.id, ref, impact]);
  await audit(req, 'update', 'check', k.id, `${item.code}: gửi phiếu hành động khắc phục ${ref} (${files.length} tệp) – ảnh hưởng: ${impact}`);
  return stop('Đã gửi. Chờ Trưởng phòng duyệt.', 'success');
});
router.post('/qc/results/:id/ca/decide', ...act(approveCA, async (req, res, d, stop) => {
  const { k, item } = d;
  const note = h.str(req.body.note, 500);
  if (!k.ca_submitted_at || k.ca_approved_at) return stop('Không có phiếu nào chờ duyệt.', 'info');
  if (req.body.action === 'return') {
    if (!note) return stop('Ghi lý do trả lại.');
    await db.query('UPDATE checks SET ca_submitted_at = NULL, ca_return_note = $2 WHERE id = $1 AND ca_approved_at IS NULL', [k.id, note]);
    await audit(req, 'update', 'check', k.id, `${item.code}: TRẢ LẠI phiếu hành động khắc phục ${k.ca_ref} – ${note}`);
    return stop('Đã trả lại phiếu để bổ sung.', 'warning');
  }
  await db.query('UPDATE checks SET ca_approved_by = $2, ca_approved_at = now(), ca_note = $3 WHERE id = $1 AND ca_submitted_at IS NOT NULL AND ca_approved_at IS NULL', [k.id, req.user.id, note]);
  await audit(req, 'approve', 'check', k.id, `${item.code}: duyệt phiếu hành động khắc phục ${k.ca_ref}${note ? ` – ${note}` : ''}`);
  const o = Q.openKs((await loadResult(k.id)).rows).find((r) => r.id === k.id);
  return stop(o ? `Đã duyệt. ${item.code} vẫn khoá cho tới khi có kết quả QC đạt.` : `Đã duyệt. ${item.code} đã có kết quả QC đạt, hết khoá do kết quả này.`, o ? 'warning' : 'success');
}));

// Huỷ kết quả nhập nhầm: chỉ Trưởng phòng / quản trị viên, có lý do; kết quả vẫn lưu và hiện là "đã huỷ".
router.post('/qc/results/:id/cancel', ...act(approveCA, async (req, res, d, stop) => {
  const reason = h.str(req.body.reason, 500);
  if (!reason) return stop('Ghi lý do huỷ.');
  await db.query('UPDATE checks SET cancelled_by = $2, cancelled_at = now(), cancel_reason = $3 WHERE id = $1 AND cancelled_at IS NULL', [d.k.id, req.user.id, reason]);
  await require('../care').withdrawTorque(req, 'qc', d.k.id, `Kết quả QC bị huỷ: ${reason}`);
  await audit(req, 'update', 'check', d.k.id, `${d.item.code}: HUỶ kết quả QC ${h.fmtNum(d.k.value)} (${d.k.qc_grade}, ${h.fmtDateTime(d.k.performed_at)}) – ${reason}`);
  return stop('Đã huỷ kết quả. Giá trị vẫn lưu trong hồ sơ, không tính vào biểu đồ.', 'success');
}));

module.exports = router;
