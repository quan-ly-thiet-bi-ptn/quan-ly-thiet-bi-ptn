// D7.10 – Trang "Xác nhận tính toán" (ISO/IEC 17025 mục 7.11): chạy lại các ca D7.11 trên bản đang chạy, xuất PDF / Excel, ghi nhận lần xác nhận.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const h = require('../helpers');
const { requirePerm, audit, flash } = require('../middleware');
const { getSetting, setSetting } = require('../settings');
const { CASES } = require('../validation-cases');
const pkg = require('../../package.json');

const router = express.Router();
const admin = requirePerm('users.manage');

// Dấu vân tay của mã nguồn tính toán: đổi khi có module nào đổi, kể cả khi không biết mã commit.
const FILES = ['decision', 'xchart', 'xchart-svg', 'mooney', 'maint-tasks', 'pressure', 'p0', 'month-1610', 'month-1624', 'env', 'env-month', 'validation-cases'];
const calcHash = crypto.createHash('sha1').update(FILES.map((f) => fs.readFileSync(path.join(__dirname, '..', `${f}.js`), 'utf8').replace(/\r\n/g, '\n')).join('\0')).digest('hex').slice(0, 10);
const commit = (process.env.RENDER_GIT_COMMIT || '').slice(0, 7);
const VERSION = `${pkg.version}${commit ? ` (${commit})` : ''}`;

const WORD = { pass: 'Đạt', fail: 'Không đạt', inconclusive: 'Không kết luận được', D: 'Đ', C: 'C', K: 'K', todo: 'Cần làm', overdue: 'Quá hạn', warn: 'Vàng', stop: 'Đỏ', true: 'Có', false: 'Không' };
const show = (v) => (typeof v === 'number' ? h.fmtNum(v) : v === null || v === undefined ? '—' : WORD[String(v)] || String(v));

function runCases() {
  const cases = CASES.map((c) => {
    let rows;
    try { rows = c.run().map((r) => ({ what: r.what, expect: show(r.expect), actual: show(r.actual), ok: !!r.ok })); } catch (e) { rows = [{ what: 'Chạy ca kiểm thử', expect: 'Chạy được', actual: `Lỗi: ${e.message}`, ok: false }]; }
    return { id: c.id, name: c.name, rows, ok: rows.every((r) => r.ok) };
  });
  const all = cases.flatMap((c) => c.rows);
  return { cases, total: all.length, passed: all.filter((r) => r.ok).length, ok: all.every((r) => r.ok), at: new Date(), version: VERSION, calcHash };
}
const last = async () => { const v = await getSetting('validation_last'); return v && v.at ? { ...v, current: v.calcHash === calcHash } : null; };

router.get('/validation', admin, async (req, res) => {
  res.render('admin/validation', { title: 'Xác nhận tính toán', v: runCases(), last: await last() });
});
router.get('/validation/print', admin, async (req, res) => {
  res.render('admin/validation-print', { v: runCases(), by: req.user.full_name });
});
router.get('/validation.xlsx', admin, async (req, res) => {
  const v = runCases(), day = h.todayVN();
  require('../xlsx').sendXlsx(res, `Xac-nhan-tinh-toan-${day}.xlsx`, [
    { name: 'Thông tin', columns: [{ header: 'Mục', width: 34 }, { header: 'Nội dung', width: 60 }], rows: [['Phần mềm', res.locals.appName || 'Quản lý thiết bị PTN'], ['Phiên bản', v.version], ['Mã kiểm soát phần tính toán', v.calcHash], ['Thời điểm chạy', h.fmtDateTime(v.at)], ['Người chạy', req.user.full_name], ['Số phép so sánh đạt', `${v.passed}/${v.total}`], ['Kết luận', v.ok ? 'Đạt' : 'Không đạt']] },
    { name: 'Kết quả', columns: [{ header: 'Ca', width: 8 }, { header: 'Tên ca', width: 44 }, { header: 'Nội dung', width: 52 }, { header: 'Mong đợi', width: 20 }, { header: 'Thực tế', width: 20 }, { header: 'Đánh giá', width: 14 }], rows: v.cases.flatMap((c) => c.rows.map((r) => [c.id, c.name, r.what, r.expect, r.actual, r.ok ? 'Đạt' : 'Không đạt'])) },
  ]);
});
router.post('/validation', admin, async (req, res) => {
  const v = runCases();
  await setSetting('validation_last', { at: v.at.toISOString(), by: req.user.full_name, version: v.version, calcHash, passed: v.passed, total: v.total, ok: v.ok });
  await audit(req, 'approve', 'settings', null, `Xác nhận tính toán: ${v.ok ? 'Đạt' : 'Không đạt'}, ${v.passed}/${v.total}, phiên bản ${v.version}, mã ${calcHash}`);
  flash(req, v.ok ? 'success' : 'error', v.ok ? `Đã ghi nhận: Đạt ${v.passed}/${v.total}. Hãy in hoặc tải Excel để lưu hồ sơ.` : `Đã ghi nhận: Không đạt, có ${v.total - v.passed} kết quả sai. Không dùng kết quả tính của phần mềm cho tới khi sửa xong.`);
  res.redirect('/validation');
});

module.exports = router;
