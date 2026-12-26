// Đợt 2b – trang "Công cụ dữ liệu" (chỉ quản trị viên): chạy thử → xác nhận → áp dụng.
const express = require('express');
const { requirePerm, flash } = require('../middleware');
const tools = require('../datatools');

const router = express.Router();
const admin = requirePerm('users.manage');

router.get('/data-tools', admin, async (req, res) => {
  const db = require('../db');
  const last = Object.fromEntries((await db.many("SELECT key, value, updated_at FROM settings WHERE key LIKE 'datatool.%'")).map((r) => [r.key, r]));
  res.render('admin/datatools', { title: 'Công cụ dữ liệu', last });
});

router.get('/data-tools/cal-points', admin, async (req, res) => {
  res.render('admin/datatools-cal', { title: 'Chuyển bảng số hiệu chính sang số', pre: await tools.previewCalPoints(), only: req.query.only || 'todo' });
});

router.post('/data-tools/cal-points/apply', admin, async (req, res) => {
  if (req.body.confirm !== 'on') { flash(req, 'error', 'Hãy đánh dấu ô xác nhận đã xem danh sách.'); return res.redirect('/data-tools/cal-points'); }
  try {
    const n = await tools.applyCalPoints(req.user.id, String(req.body.fp || ''));
    flash(req, 'success', `Đã chuyển ${n} dòng bảng số hiệu chính sang dạng số (cột chữ gốc giữ nguyên).`);
  } catch (e) {
    if (e.status !== 409) throw e;
    flash(req, 'error', e.message);
  }
  res.redirect('/data-tools/cal-points');
});

router.get('/data-tools/d6', admin, async (req, res) => {
  res.render('admin/datatools-d6', { title: 'Nạp cấu hình kiểm tra D6.2', pre: await tools.previewD6() });
});

router.post('/data-tools/d6/apply', admin, async (req, res) => {
  if (req.body.confirm !== 'on') { flash(req, 'error', 'Hãy đánh dấu ô xác nhận đã xem danh sách.'); return res.redirect('/data-tools/d6'); }
  try {
    const r = await tools.applyD6(req.user.id, String(req.body.fp || ''));
    flash(req, 'success', `Đã nạp ${r.nItems} chỉ tiêu kiểm tra và đổi ${r.nFlags} cờ "yêu cầu kiểm tra giữa kỳ".`);
  } catch (e) {
    if (e.status !== 409) throw e;
    flash(req, 'error', e.message);
  }
  res.redirect('/data-tools/d6');
});

// D7.9 – nạp theo từng phần; phần 4a: mẫu QC X-chart và mẫu chuẩn En.
router.get('/data-tools/d7', admin, async (req, res) => {
  res.render('admin/datatools-d7', { title: 'Nạp cấu hình máy Mooney (D7.9)', pre: await tools.previewD7(), CE: require('../check-eval') });
});
router.post('/data-tools/d7/apply', admin, async (req, res) => {
  if (req.body.confirm !== 'on') { flash(req, 'error', 'Hãy đánh dấu ô xác nhận đã xem danh sách.'); return res.redirect('/data-tools/d7'); }
  try {
    const r = await tools.applyD7(req.user.id, String(req.body.fp || ''));
    flash(req, 'success', `Đã nạp ${r.mats} mẫu chuẩn và ${r.items} chỉ tiêu kiểm tra.`);
  } catch (e) {
    if (e.status !== 409) throw e;
    flash(req, 'error', e.message);
  }
  res.redirect('/data-tools/d7');
});

// D7.3 – phần 4b: danh sách việc bảo trì.
router.get('/data-tools/d7b', admin, async (req, res) => {
  res.render('admin/datatools-d7b', { title: 'Nạp việc bảo trì máy Mooney (D7.3)', pre: await tools.previewTasks(), T: require('../maint-tasks') });
});
router.post('/data-tools/d7b/apply', admin, async (req, res) => {
  if (req.body.confirm !== 'on') { flash(req, 'error', 'Hãy đánh dấu ô xác nhận đã xem danh sách.'); return res.redirect('/data-tools/d7b'); }
  try {
    flash(req, 'success', `Đã nạp ${await tools.applyTasks(req.user.id, String(req.body.fp || ''), require('../helpers').todayVN())} việc bảo trì.`);
  } catch (e) {
    if (e.status !== 409) throw e;
    flash(req, 'error', e.message);
  }
  res.redirect('/data-tools/d7b');
});

// D7.9 – phần 4c: bộ gá, chỉ tiêu mômen, tốc độ rôto, nhiệt độ mâm.
router.get('/data-tools/d7c', admin, async (req, res) => {
  res.render('admin/datatools-d7c', { title: 'Nạp chỉ tiêu mômen, nhiệt độ mâm (D7.9)', pre: await tools.previewMooney(), CE: require('../check-eval') });
});
router.post('/data-tools/d7c/apply', admin, async (req, res) => {
  if (req.body.confirm !== 'on') { flash(req, 'error', 'Hãy đánh dấu ô xác nhận đã xem danh sách.'); return res.redirect('/data-tools/d7c'); }
  try {
    const r = await tools.applyMooney(req.user.id, String(req.body.fp || ''));
    flash(req, 'success', `Đã nạp ${r.items} chỉ tiêu và ${r.kits} bộ gá.`);
  } catch (e) {
    if (e.status !== 409) throw e;
    flash(req, 'error', e.message);
  }
  res.redirect('/data-tools/d7c');
});

module.exports = router;
