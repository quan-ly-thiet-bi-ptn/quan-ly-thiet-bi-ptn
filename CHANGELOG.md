# Ghi chú thay đổi

Theo tài liệu *Yêu cầu chỉnh sửa phần mềm QLTB* (cập nhật 21/12/2026). Mã mục (0.2 #1, C3, H3…) lấy theo tài liệu đó.

## Đợt 2a – Bộ tính quy tắc quyết định (21/12/2026, nhánh `dot-2`)

### Đã làm
- `src/decision.js` – module thuần (không CSDL, không giao diện) theo D4.2 và D6.3:
  - `refCorrectionAt` – lấy số hiệu chính của chuẩn: đúng điểm; nội suy tuyến tính giữa 2 điểm (U lấy giá trị lớn hơn); **không ngoại suy** → "Ngoài phạm vi hiệu chuẩn của chuẩn". Chế độ `exact` cho quả cân / chất chuẩn (không nội suy).
  - `weightCombination` – quả cân ghép: cộng số hiệu chính, cộng tuyến tính U (câu hỏi 8).
  - `evaluate` – x_ref, E (sai số chỉ thị hoặc tủ/lò: E = x_ref − cài đặt), u_c, U (k = 2), TUR, w, AL/AU, kết luận 3 trạng thái; đo lặp thêm (s/√n)²; chế độ "theo dõi" cho dòng 8a; trả về **ảnh chụp tham số** để lưu.
  - `chooseRule` – TUR ≥ 4 giữ cấu hình; 2 ≤ TUR < 4 bắt buộc w = U + cảnh báo; TUR < 2 chặn kết luận tới khi Trưởng phòng duyệt (câu hỏi 7).
  - `evaluateEn` (mẫu chuẩn), `evaluateControl` (mẫu QC: Lmin–Lmax, cảnh báo 2/3 điểm ngoài ±2s, 7 điểm cùng phía; TB và s do PTN nhập – câu hỏi 11).
  - `evaluateCalibrationPoint` (D4.5 / C2) và `referenceUsable` (chuẩn quá hạn → chặn – câu hỏi 12).
- `test/decision.test.js` – 37 ca: toàn bộ bảng D4.6 (simple + guarded), giới hạn không đối xứng, cân 85/TB, tủ 89/TB (3 số đọc), tủ 165/TB, MST 150/TB, máy cán 24 v/ph ngoài phạm vi 74/TB, nội suy / không ngoại suy, quả cân ghép, TUR < 2, đo lặp, En, QC, D4.5 với dữ liệu thật.
- **Chưa nối vào giao diện** – sẽ nối ở 2c (phiếu kiểm tra mới) và 2d (đánh giá sau hiệu chuẩn). Không thay đổi CSDL.

### Lưu ý khi nối vào đánh giá sau hiệu chuẩn (C2)
Với quy tắc w = U, một số điểm hiện đang ghi "Không đạt" sẽ thành **Không kết luận được** (|số hiệu chính| + U vượt giới hạn nhưng |số hiệu chính| chưa vượt giới hạn + U): 08/TB 105 °C, 141/TB 150 °C, 148/TB 100 °C (Upper). 130/TB vẫn Không đạt. Theo câu hỏi 13, các thiết bị này sẽ hiện băng vàng chờ Trưởng phòng quyết định.

## Đợt 1 – P1 (21/12/2026, nhánh `dot-1`)

### Đã làm
| Mục | Nội dung | File chính |
|---|---|---|
| 0.2 #1 | Cache-busting: mọi URL JS/CSS/favicon có `?v=<hash nội dung tệp>`. Phiên bản mới thì URL mới, trình duyệt không dùng JS cũ (sửa luôn A6 trên trình duyệt đã mở bản cũ). | `src/assets.js`, `src/server.js`, 8 view có `<link>`/`<script>` |
| 0.2 #2 | Trang tra cứu QR có 3 mức: đỏ **KHÔNG SỬ DỤNG** / vàng / xanh. Vàng khi (a) thiết bị có yêu cầu hiệu chuẩn hoặc kiểm tra giữa kỳ nhưng chưa có hạn → "Chưa có thông tin hiệu chuẩn / kiểm tra"; (b) lần hiệu chuẩn mới nhất có điểm *Không đạt* → "Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính" + liệt kê điểm. Băng vàng cũng hiện trên hồ sơ thiết bị (người đã đăng nhập quét QR được chuyển thẳng vào hồ sơ). | `src/use-status.js`, `views/partials/use-status.ejs`, `src/routes/public.js`, `views/public/equipment.ejs`, `views/equipment/show.ejs` |
| 0.2 #4 | Trang Người dùng: thêm mô tả quyền "Trưởng phòng / Người phê duyệt" và màu nhãn vai trò; ghi rõ Quản trị viên có cả quyền phê duyệt. | `views/users/list.ejs` |
| 0.2 #5 | Nút "Thiết bị ít sử dụng (QF 16-21)" ở trang Bảo trì & sự cố và trang Kiểm tra thiết bị. | `views/maintenance/list.ejs`, `views/checks/list.ejs`, `views/partials/top.ejs` |
| H3 | Số thập phân hiển thị dấu phẩy (0,059 thay vì 0.059) ở mọi nơi dùng `fmtNum`, ô nhập giá trị kiểm tra, trạng thái tự đánh giá, tổng sai số tự tính, dung lượng tệp. Ô nhập vẫn nhận cả phẩy và chấm. | `src/helpers.js`, `public/js/app.js` |
| C3 | Lưu bản ghi hiệu chuẩn với Số tem trống → tự lấy Số giấy chứng nhận. Chỉ áp cho bản ghi **mới tạo / mới sửa**; bản ghi cũ không đổi (chờ PTN quyết định – câu hỏi 15). | `src/routes/calibrations.js`, `views/calibrations/form.ejs` |
| Test | Nền test `npm test` (`node:test` có sẵn trong Node, không thêm thư viện); 16 ca. | `test/*.test.js`, `package.json` |

### Migration / script dữ liệu
- **Không có** thay đổi cấu trúc CSDL, không có script dữ liệu. Rollback: deploy lại commit trước (`0fe86d4`).

### Kiểm tra đã chạy
- `npm test`: 16/16 đạt.
- Trên máy (PGlite): trang QR 3 trường hợp (chưa có hạn HC → vàng; có điểm Không đạt → vàng + điểm; bình thường → xanh) cả giao diện điện thoại; hồ sơ thiết bị hiện băng vàng; URL tĩnh có `?v=`; trang Người dùng có 4 vai trò; 2 nút QF 16-21; tạo bản ghi HC để trống số tem → tem = số GCN; ô giới hạn hiển thị `0,001`; không có lỗi console.

### Làm khác tài liệu / chưa làm
- 0.2 #3: đã xử lý trước đó bằng **Google Drive** thay cho S3/R2 – chờ PTN xác nhận.
- C3: chưa điền số tem cho bản ghi cũ (cần quyết định câu hỏi 15, sẽ có dry-run).
- Băng vàng (b) dựa trên **lần hiệu chuẩn mới nhất**; khi làm C1 (nhiều GCN còn hiệu lực – Đợt 2) sẽ xét tất cả GCN còn hiệu lực.

### Danh sách nghiệm thu (tự kiểm tra trên bản chính sau deploy)
1. **0.2 #1** – Mở trang bất kỳ, nhấn Ctrl+U (xem nguồn trang): dòng `app.js` và `app.css` có dạng `/static/js/app.js?v=…`. Trên máy đã từng mở bản cũ: form hiệu chuẩn, nhập ngày thực hiện 18/04/2026 với thiết bị chu kỳ 12 tháng → Hạn kế tiếp tự điền 18/04/2027 **không cần Ctrl+F5**.
2. **0.2 #2 (a)** – Quét QR (hoặc mở `/q/<mã>?view=public`) một thiết bị có "Yêu cầu hiệu chuẩn" nhưng chưa có hạn → băng vàng "Chưa có thông tin hiệu chuẩn / kiểm tra".
3. **0.2 #2 (b)** – Quét QR **141/TB** → băng vàng "Sử dụng có điều kiện – bắt buộc áp dụng số hiệu chính", có dòng điểm 150 °C không đạt.
4. **0.2 #2** – Thiết bị bình thường vẫn băng xanh; thiết bị hỏng / quá hạn vẫn băng đỏ.
5. **0.2 #4** – Trang Người dùng có mô tả "Trưởng phòng / Người phê duyệt".
6. **0.2 #5** – Trang Bảo trì & sự cố và Kiểm tra thiết bị có nút "Thiết bị ít sử dụng (QF 16-21)" mở đúng kế hoạch.
7. **H3** – Hồ sơ / phiếu kiểm tra hiển thị số thập phân bằng dấu phẩy.
8. **C3** – Ghi nhận 1 kết quả hiệu chuẩn, để trống Số tem → sau khi lưu, Số tem = Số giấy chứng nhận.
