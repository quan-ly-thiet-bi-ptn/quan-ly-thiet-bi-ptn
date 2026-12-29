// G9 – in tem hàng loạt.
const express = require('express');
const QRCode = require('qrcode');
const db = require('../db');
const h = require('../helpers');
const T = require('../labels');
const { pickCurrent, attachPlate } = require('../cal-current');
const { readListQuery, buildFilter, baseUrl, formOptions } = require('./equipment');
const { openCheckIssuesMany } = require('./checks-items');

const router = express.Router();

async function withStatus(list) {
  const today = h.todayVN();
  const ids = list.map((e) => e.id);
  const [cals, issues] = await Promise.all([
    db.many("SELECT id, equipment_id, performed_date, due_date, certificate_no, label_no, result, approved_at FROM calibrations WHERE equipment_id = ANY($1::int[]) AND type <> 'intermediate_check'", [ids]),
    openCheckIssuesMany(ids),
  ]);
  const cur = new Map(list.map((e) => [e.id, pickCurrent(cals.filter((c) => c.equipment_id === e.id), today)]));
  const certIds = [...cur.values()].flatMap((c) => c.certs.map((x) => x.id));
  const pts = await db.many('SELECT * FROM calibration_points WHERE calibration_id = ANY($1::int[]) ORDER BY calibration_id, seq, id', [certIds]);
  await Promise.all(list.map((e) => { const cs = cur.get(e.id).certs, my = new Set(cs.map((c) => c.id)); return attachPlate(db, e.id, pts.filter((p) => my.has(p.calibration_id)), cs); }));
  return list.map((e) => {
    const current = cur.get(e.id);
    const my = new Set(current.certs.map((c) => c.id));
    return { e, current, st: T.labelStatus(e, today, { current, points: pts.filter((p) => my.has(p.calibration_id)), checkIssues: issues.get(e.id) || [] }) };
  });
}

router.get('/labels', async (req, res) => {
  const q = readListQuery(req.query);
  const f = buildFilter(q);
  const list = await db.many(`SELECT e.* FROM equipment e ${f.sql} ORDER BY ${h.eqOrder('e')} LIMIT 2000`, f.params);
  const opts = await formOptions();
  res.render('labels/index', { title: 'In tem thiết bị', items: (await withStatus(list)).map((x) => ({ ...x, fx: T.fixedInfo(x.e) })), q, kinds: T.KINDS, kind: T.readKind(req.query.kind), presets: T.PRESETS, categories: opts.categories, locations: opts.locations });
});

router.get('/labels/sheet.css', (req, res) => {
  res.type('text/css').set('Cache-Control', 'private, max-age=3600').send(T.layoutCss(T.readLayout(req.query)));
});

router.get('/labels/print', async (req, res) => {
  const ids = [...new Set(h.arr(req.query.ids).flatMap((x) => String(x).split(',')).map(Number).filter((x) => Number.isInteger(x) && x > 0 && x < 2 ** 31))].slice(0, 2000);
  const layout = T.readLayout(req.query), kind = T.readKind(req.query.kind), base = baseUrl(req);
  const list = ids.length ? await db.many(`SELECT e.* FROM equipment e WHERE e.id = ANY($1::int[]) ORDER BY ${h.eqOrder('e')}`, [ids]) : [];
  const items = await withStatus(list);
  // Tem dán nhiều năm: mức sửa lỗi Q để vẫn quét được khi trầy xước.
  for (const x of items) { x.fx = T.fixedInfo(x.e); x.qr = await QRCode.toString(`${base}/q/${x.e.public_token}`, { type: 'svg', margin: 0, errorCorrectionLevel: kind === 'fixed' ? 'Q' : 'M' }); }
  const cells = [...Array(layout.skip).fill(null), ...items];
  const pages = [];
  for (let i = 0; i < cells.length; i += layout.perPage) pages.push(cells.slice(i, i + layout.perPage));
  const css = new URLSearchParams({ size: 'custom', w: layout.w, h: layout.h, gap: layout.gap, mx: layout.mx, my: layout.my }).toString();
  res.render('labels/print', { pages: items.length ? pages : [], n: items.length, layout, css, kind, kinds: T.KINDS, qrHost: base.replace(/^https?:\/\//, ''), qrTest: /staging|localhost|127\.0\.0\.1/i.test(base), ids: list.map((e) => e.id).join(','), presets: T.PRESETS, back: req.query.from === 'eq' && ids.length === 1 ? `/equipment/${ids[0]}` : '/labels' });
});

module.exports = router;
