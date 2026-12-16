// B1: Danh mục chuẩn hoá Loại thiết bị / Vị trí / Bộ phận – thêm, đổi tên, gộp (cập nhật mọi thiết bị liên quan), xoá.
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, flash, audit } = require('../middleware');

const router = express.Router();
const KINDS = Object.keys(h.labels.catalogKind);
const manage = requirePerm('catalog.manage');

const kindOf = (v) => h.oneOf(v, KINDS, 'category');
const back = (kind) => `/catalogs?kind=${kind}`;

router.get('/catalogs', manage, async (req, res) => {
  const kind = kindOf(req.query.kind);
  const items = await db.many(
    `SELECT c.id, c.name, (SELECT COUNT(*) FROM equipment e WHERE lower(e.${kind}) = lower(c.name)) AS n
     FROM catalog_items c WHERE c.kind = $1 ORDER BY lower(c.name)`, [kind]);
  const orphans = await db.many(
    `SELECT e.${kind} AS name, COUNT(*) AS n FROM equipment e
     WHERE e.${kind} IS NOT NULL AND NOT EXISTS (SELECT 1 FROM catalog_items c WHERE c.kind = $1 AND lower(c.name) = lower(e.${kind}))
     GROUP BY e.${kind} ORDER BY e.${kind}`, [kind]);
  res.render('catalogs/index', { title: 'Danh mục', kind, items, orphans });
});

router.post('/catalogs', manage, async (req, res) => {
  const kind = kindOf(req.body.kind);
  const name = (h.str(req.body.name, 160) || '').replace(/\s+/g, ' ');
  if (!name) { flash(req, 'error', 'Vui lòng nhập tên.'); return res.redirect(back(kind)); }
  const dup = await db.one('SELECT name FROM catalog_items WHERE kind = $1 AND lower(name) = lower($2)', [kind, name]);
  if (dup) { flash(req, 'error', `“${dup.name}” đã có trong danh mục.`); return res.redirect(back(kind)); }
  const r = await db.one('INSERT INTO catalog_items (kind, name) VALUES ($1, $2) RETURNING id', [kind, name]);
  await audit(req, 'create', 'catalog', r.id, `${h.labels.catalogKind[kind]}: ${name}`);
  flash(req, 'success', `Đã thêm “${name}”.`);
  res.redirect(back(kind));
});

async function loadItem(id) {
  if (!/^\d+$/.test(String(id))) return null;
  return db.one('SELECT * FROM catalog_items WHERE id = $1', [id]);
}

router.post('/catalogs/:id/rename', manage, async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it) return next();
  const name = (h.str(req.body.name, 160) || '').replace(/\s+/g, ' ');
  if (!name) { flash(req, 'error', 'Vui lòng nhập tên mới.'); return res.redirect(back(it.kind)); }
  const dup = await db.one('SELECT name FROM catalog_items WHERE kind = $1 AND lower(name) = lower($2) AND id <> $3', [it.kind, name, it.id]);
  if (dup) { flash(req, 'error', `“${dup.name}” đã có – dùng chức năng Gộp để hợp nhất hai giá trị.`); return res.redirect(back(it.kind)); }
  const n = await db.tx(async (t) => {
    await t.query('UPDATE catalog_items SET name = $2 WHERE id = $1', [it.id, name]);
    const r = await t.query(`UPDATE equipment SET ${it.kind} = $2, updated_at = now() WHERE lower(${it.kind}) = lower($1)`, [it.name, name]);
    return r.rowCount ?? r.affectedRows ?? 0;
  });
  await audit(req, 'update', 'catalog', it.id, `${h.labels.catalogKind[it.kind]}: “${it.name}” → “${name}” (${n} thiết bị)`);
  flash(req, 'success', `Đã đổi tên thành “${name}” và cập nhật ${n} thiết bị.`);
  res.redirect(back(it.kind));
});

router.post('/catalogs/merge', manage, async (req, res) => {
  const kind = kindOf(req.body.kind);
  const src = await loadItem(req.body.source_id);
  const dst = await loadItem(req.body.target_id);
  if (!src || !dst || src.kind !== kind || dst.kind !== kind || src.id === dst.id) {
    flash(req, 'error', 'Chọn hai giá trị khác nhau để gộp.');
    return res.redirect(back(kind));
  }
  const n = await db.tx(async (t) => {
    const r = await t.query(`UPDATE equipment SET ${kind} = $2, updated_at = now() WHERE lower(${kind}) = lower($1)`, [src.name, dst.name]);
    await t.query('DELETE FROM catalog_items WHERE id = $1', [src.id]);
    return r.rowCount ?? r.affectedRows ?? 0;
  });
  await audit(req, 'merge', 'catalog', dst.id, `${h.labels.catalogKind[kind]}: gộp “${src.name}” vào “${dst.name}” (${n} thiết bị)`);
  flash(req, 'success', `Đã gộp “${src.name}” vào “${dst.name}”, cập nhật ${n} thiết bị.`);
  res.redirect(back(kind));
});

router.post('/catalogs/:id/delete', manage, async (req, res, next) => {
  const it = await loadItem(req.params.id);
  if (!it) return next();
  const used = await db.one(`SELECT COUNT(*)::int AS n FROM equipment WHERE lower(${it.kind}) = lower($1)`, [it.name]);
  if (used.n > 0) { flash(req, 'error', `“${it.name}” đang dùng cho ${used.n} thiết bị – hãy gộp vào giá trị khác thay vì xoá.`); return res.redirect(back(it.kind)); }
  await db.query('DELETE FROM catalog_items WHERE id = $1', [it.id]);
  await audit(req, 'delete', 'catalog', it.id, `${h.labels.catalogKind[it.kind]}: ${it.name}`);
  flash(req, 'success', `Đã xoá “${it.name}”.`);
  res.redirect(back(it.kind));
});

module.exports = router;
