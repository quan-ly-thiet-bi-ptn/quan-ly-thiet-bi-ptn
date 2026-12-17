// Trang "Tệp đính kèm" của 1 bản ghi hiệu chuẩn / bảo trì: tải lên, xem, tải về, xoá.
// Thêm / xoá tệp ở đây KHÔNG làm huỷ phê duyệt bản ghi (khác với lưu form sửa bản ghi).
const express = require('express');
const db = require('../db');
const h = require('../helpers');
const { requirePerm, csrfAfterUpload, flash, audit, can } = require('../middleware');
const { upload, saveFiles, removeFiles } = require('../services');
const { storageGuard } = require('../storage');

const router = express.Router();

const KINDS = {
  calibrations: {
    perm: 'calibration.write', col: 'calibration_id', tab: 'calibration', upload: false, // tải lên trong form sửa bản ghi
    heading: 'Giấy chứng nhận hiệu chuẩn', section: 'Hiệu chuẩn', sectionUrl: '/calibrations',
    load: (id) => db.one(`SELECT c.id, c.equipment_id, c.performed_date AS date, c.type, c.provider, c.certificate_no, e.code, e.name
                          FROM calibrations c JOIN equipment e ON e.id = c.equipment_id WHERE c.id = $1`, [id]),
    describe: (r) => [h.labels.calType[r.type], r.provider, r.certificate_no && `Số GCN ${r.certificate_no}`].filter(Boolean).join(' · '),
    accept: '.pdf,.png,.jpg,.jpeg,.webp',
  },
  maintenance: {
    perm: 'maintenance.write', col: 'maintenance_id', tab: 'maintenance', upload: true,
    heading: 'Phiếu bảo trì / sửa chữa', section: 'Bảo trì & sự cố', sectionUrl: '/maintenance',
    load: (id) => db.one(`SELECT m.id, m.equipment_id, m.reported_date AS date, m.kind, m.title, e.code, e.name
                          FROM maintenance m JOIN equipment e ON e.id = m.equipment_id WHERE m.id = $1`, [id]),
    describe: (r) => [h.labels.maintKind[r.kind], r.title].filter(Boolean).join(' · '),
    accept: '.pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx',
  },
};

for (const [base, k] of Object.entries(KINDS)) {
  const url = (id) => `/${base}/${id}/attach`;
  const loadRec = async (req) => (/^\d+$/.test(req.params.id) ? k.load(req.params.id) : null);

  router.get(`/${base}/:id/attach`, async (req, res, next) => {
    const r = await loadRec(req);
    if (!r) return next();
    const files = await db.many(
      `SELECT a.id, a.filename, a.size, a.created_at, u.full_name AS uploaded_by_name FROM attachments a
       LEFT JOIN users u ON u.id = a.uploaded_by WHERE a.${k.col} = $1 ORDER BY a.id`, [r.id]);
    res.render('records/files', {
      title: `${k.heading} – ${r.code}`, k, r, files, action: url(r.id), canWrite: can(req.user, k.perm),
      summary: k.describe(r), editUrl: `/${base}/${r.id}/edit`, back: `/equipment/${r.equipment_id}?tab=${k.tab}`,
    });
  });

  if (k.upload) router.post(`/${base}/:id/attach`, requirePerm(k.perm), upload.array('files', 5), csrfAfterUpload, storageGuard, async (req, res, next) => {
    const r = await loadRec(req);
    if (!r) return next();
    const n = (req.files || []).filter((f) => f && f.size).length;
    if (!n) { flash(req, 'error', 'Chưa chọn tệp để tải lên.'); return res.redirect(url(r.id)); }
    await saveFiles(req.files, { equipmentId: r.equipment_id, [k.col === 'calibration_id' ? 'calibrationId' : 'maintenanceId']: r.id, userId: req.user.id });
    await audit(req, 'upload', 'attachment', r.equipment_id, `${r.code}: ${req.files.map((f) => f.originalname).join(', ')}`.slice(0, 500));
    flash(req, 'success', `Đã tải lên ${n} tệp.`);
    res.redirect(url(r.id));
  });

  router.post(`/${base}/:id/attach/:fid/delete`, requirePerm(k.perm), async (req, res, next) => {
    const r = await loadRec(req);
    if (!r) return next();
    const removed = await removeFiles(req.params.fid, k.col, r.id);
    if (removed.length) {
      await audit(req, 'delete', 'attachment', r.equipment_id, `${r.code}: ${removed.join(', ')}`);
      flash(req, 'success', `Đã xoá tệp ${removed.join(', ')}.`);
    }
    res.redirect(url(r.id));
  });
}

module.exports = router;
