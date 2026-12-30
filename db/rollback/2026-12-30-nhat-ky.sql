-- Hoàn tác: bỏ cột người bấm Kết thúc của nhật ký sử dụng (giờ bắt đầu / kết thúc giữ nguyên).
ALTER TABLE usage_logs DROP COLUMN IF EXISTS ended_by;
