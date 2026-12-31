# Ghi chú thay đổi

Theo tài liệu *Yêu cầu chỉnh sửa phần mềm QLTB* (cập nhật 21/12/2026). Mã mục (0.2 #1, C3, H3…) lấy theo tài liệu đó.

## Đợt 7 – Theo dõi điều kiện môi trường (TT 14, QF 14-01) (31/12/2026)

### Thay đổi CSDL
Thêm 8 bảng `env_*` và 2 cột `users.is_tech_lead`, `users.is_quality_lead`. Không đổi dữ liệu cũ, chạy lại nhiều lần được. Hoàn tác: `db/rollback/2026-12-31-moi-truong.sql`.

### Đã làm
- **Trang Môi trường**: thẻ từng khu vực, nhập nhanh trên điện thoại, giá trị thực và đánh giá hiện ngay khi gõ. Quét QR 174-1, 174-2, 174-3 mở thẳng màn hình nhập của khu vực.
- **Quy tắc đánh giá** (dải bảo vệ w = U, HD 16-02 mục 8.2): Đạt, Cần chú ý, Không đạt theo giá trị thực (= số đọc + số hiệu chính). Hàm tính ở `src/env.js`; giới hạn, U, số hiệu chính lúc đo lưu kèm từng số liệu.
- **Khởi tạo**: Phòng P0&PRI (174-1), Phòng cân (174-2), Phòng Latex (174-3); 25 ÷ 29 °C, 55 ÷ 75 %RH. PT.TB thêm khu vực, đặt giới hạn riêng, đổi thiết bị; số liệu cũ giữ thiết bị và hệ số cũ.
- **Không đạt**: phải ghi hành động, báo PT.KT và PT.CL (kèm email nếu đã kết nối Gmail), dải đỏ đến khi có lần đo Đạt. Cần chú ý: báo PT.KT.
- **Thiết bị quá hạn HC hoặc hỏng**: phải ghi lý do, số liệu gắn nhãn. Chưa gắn thiết bị thì không nhập được.
- **Sửa số liệu**: người nhập sửa trong ngày, PT.TB sửa bất cứ lúc nào; bắt buộc lý do, giữ bản trước và sau.
- **QF 14-01**: bản in A4 dọc và Excel, có thống kê tháng; PT.KT xem xét, số liệu đổi sau đó thì phải xem xét lại.
- **Nhắc việc** ở Tổng quan, Thao tác nhanh: thiếu số liệu, xem xét tháng, giấy chứng nhận mới. Trang Xác nhận tính toán thêm các ca môi trường.
- `src/xlsx.js`: thêm khổ dọc, tiêu đề 2 tầng, gộp ô dọc; biểu mẫu cũ xuất nội dung y như trước.

### PTN đã chốt (31/12/2026)
- Số hiệu chính độ ẩm của 174-1 là −2 %RH theo giấy chứng nhận (chỉ 67, chuẩn 65).
- PT.KT, PT.CL đánh dấu bằng ô tích ở Người dùng; chưa chọn ai thì PT.TB nhận thông báo thay.
- Ngày làm việc theo lịch ở Cấu hình; ngày nghỉ vẫn nhập được.
- Nhắc 10:00 và 16:00 chỉ hiện trong phần mềm.

## Đợt 6 – Xuất Excel "Nhật ký sử dụng thiết bị" theo biểu mẫu (31/12/2026)

Không đổi cấu trúc CSDL, không đổi dữ liệu cũ.

### Đã làm
- **Xuất Excel (biểu mẫu)** ở trang Nhật ký sử dụng và tab Nhật ký sử dụng của hồ sơ thiết bị: A4 ngang, tên đơn vị lấy từ Cấu hình, số giờ là ô số, dòng Tổng cộng có công thức, chỗ ký. Nền đỏ nhạt: tình trạng sau Bất thường; nền vàng: chưa kết thúc. Không chọn ngày thì lấy tháng này.
- **Xuất cho 1 máy**: thêm khối thông tin thiết bị, bỏ cột Mã TB và Tên thiết bị.
- **Trang 2 "Tổng hợp theo thiết bị"**: giờ và số ngày tính bằng `src/usage-hours.js` như trang Giờ hoạt động (gộp lượt chồng giờ, lượt vắt qua đầu hoặc cuối kỳ chỉ tính phần trong kỳ).
- **Cột Cảnh báo**: ghi cảnh báo và lý do. Nội dung cảnh báo lấy từ Nhật ký hệ thống; không có thì chỉ ghi lý do.
- **Trang Nhật ký sử dụng**: thêm ô lọc Thiết bị, Người sử dụng. Nút CSV đổi tên "Xuất CSV (dữ liệu thô)", nhận cùng bộ lọc.
- Mỗi lần xuất đều ghi Nhật ký hệ thống: ai xuất, khoảng thời gian, bộ lọc.
- `src/xlsx.js`: thêm các tuỳ chọn không bắt buộc cho trang biểu mẫu; biểu mẫu cũ xuất nội dung y như trước.

### PTN đã chốt (31/12/2026)
- Kiểm nghiệm viên đang bị giới hạn: file Excel và CSV chỉ có các máy được cấp. Trang danh sách vẫn xem được tất cả.
- Lượt chưa kết thúc không tính vào giờ của file Excel, nên khi có máy đang chạy, số giờ ít hơn trang Giờ hoạt động (trang này tính tới lúc xem).

## Nhật ký máy: nút Bắt đầu / Kết thúc, giờ hoạt động (30/12/2026)

### Thay đổi CSDL
Thêm cột `usage_logs.ended_by` (người bấm Kết thúc). Hoàn tác: `db/rollback/2026-12-30-nhat-ky.sql`.

### Đã làm
- **2 nút** trên màn hình thao tác nhanh (sau khi quét QR) và hồ sơ thiết bị: "Bắt đầu sử dụng", "Kết thúc sử dụng". Bấm là ghi ngay giờ hiện tại. Phép thử, mã mẫu không còn bắt buộc.
- Bấm Kết thúc là xác nhận máy bình thường; máy bất thường thì mở biểu mẫu và phiếu báo hư như trước.
- Mỗi máy chỉ có 1 lượt đang chạy. Người khác được cấp máy đó kết thúc giúp được, phần mềm ghi tên người kết thúc.
- Lượt chạy quá 12 giờ: hỏi lại giờ kết thúc, phòng khi quên bấm. Không nhận giờ ở tương lai.
- Máy đang bị cảnh báo KHÔNG SỬ DỤNG: phải ghi lý do mới bắt đầu được, nay gồm cả mẫu QC, mẫu chuẩn, mômen.
- **Giờ hoạt động** (Nhật ký sử dụng → Giờ hoạt động): giờ, số lượt, số ngày chạy của từng máy theo tháng hoặc năm; bảng 12 tháng; xuất Excel. Lượt chồng giờ tính 1 lần, lượt qua ngày hoặc qua tháng được chia đúng.

## QF 16-23, QF 16-25: bỏ bước Trưởng phòng duyệt (30/12/2026)

Không đổi cấu trúc CSDL, không đổi dữ liệu cũ.

- Hai biên bản này chỉ cần người thực hiện và **phụ trách thiết bị xác nhận** trên phần mềm. Nhắc việc giao cho PT.TB.
- Bản in còn 2 ô ký: Người thực hiện, Phụ trách thiết bị (có tên và ngày xác nhận).
- Biên bản Trưởng phòng đã duyệt trước đây giữ nguyên tên người duyệt, cả trên bản in.
- Không đổi: QF 16-22 vẫn do Trưởng phòng duyệt; Trưởng phòng quyết định kết quả "Không kết luận được" và huỷ biên bản nhập nhầm.

## Máy Mooney: người đo tự chọn mẫu chuẩn (30/12/2026)

### Thay đổi CSDL
Không đổi cấu trúc. Chạy 1 lần khi khởi động: mỗi máy Mooney còn 1 chỉ tiêu "Mẫu chuẩn (En ≤ 1)", không gắn sẵn mẫu; chỉ tiêu thứ hai ngừng dùng; kết quả đã có giữ nguyên số liệu, nối sang chỉ tiêu còn lại. Hoàn tác: `db/rollback/2026-12-30-mooney-en.sql`.

### Đã làm
- **Form đo mẫu chuẩn**: 1 ô chọn mẫu chuẩn và 2 ô kết quả. Danh sách chỉ có mẫu cùng đơn vị (MU); mẫu chưa khai đơn vị không chọn được và được nêu tên dưới ô chọn; chỉ còn 1 mẫu dùng được thì chọn sẵn. Chưa chọn mẫu thì không lưu. Tên kết quả có mã mẫu chuẩn.
- **Nhắc việc**: đo 1 lần trong tháng bằng mẫu nào cũng được là đủ (thay yêu cầu đo cả 2 mẫu).
- **En > 1**: máy khoá tới khi đo lại Đạt bằng chính mẫu đó. Mẫu đó đã ngừng hoặc hết hạn thì đo Đạt bằng mẫu khác.
- **Bản in QF 16-10** mục 5: "chọn 1 mẫu chuẩn, đo 2 lần".

## Đợt 5b – Mẫu chuẩn (En) hằng tháng (30/12/2026)

### Thay đổi CSDL
Không đổi cấu trúc. Chạy 1 lần khi khởi động: chỉ tiêu En của 5 máy Mooney và 6 máy P0 từ 1 tuần sang 1 tháng (mã `monthly`, mã 1 tháng của bảng chỉ tiêu); sửa câu "mẫu chuẩn (1 tuần)" trong hồ sơ; tính lại hạn của máy đã có kết quả; `en_days` 7 → 35 nếu quản trị chưa sửa. Kết quả En giữ nguyên. Hoàn tác: `db/rollback/2026-12-30-dot-5b.sql`.

### Đã làm
- **Hạn đo**: ngày 7 của tháng sau tháng đo, cho cả máy Mooney và P0 (PTN chốt 30/12/2026).
- **Nhắc việc máy P0**: "Tháng này chưa đo mẫu chuẩn (En)", giao PT.TB theo HD 16-12; sau ngày 7 ghi quá hạn, chữ đỏ. Căn chuẩn vẫn theo tuần. Danh sách việc cần làm của máy Mooney cũng hiện chữ đỏ khi quá hạn.
- **Nhắc việc máy Mooney** (bổ sung 30/12/2026): giống máy P0, giao PT.TB theo HD 16-08 mục 8.2, kể cả máy chưa đo lần nào. Hiện ở Tổng quan, email tuần và trang Máy Mooney (thêm cột "Mẫu chuẩn tháng này").
- **Duyệt giới hạn lô QC**: cần En ≤ 1 trong 35 ngày, thiếu thì ghi lý do. Có mẫu chuẩn mà lần đo gần nhất En > 1 thì không duyệt được, kể cả có lý do; xét riêng từng mẫu chuẩn.
- **Bản in** QF 16-10: bỏ dòng "En lớn nhất", mục 5 hằng tháng. QF 16-24: mục 5 hằng tháng. Cả hai in sẵn 2 dòng, có thêm lần đo thì in đủ.
- **Xác nhận tính toán**: thêm ca 17. Cần bấm "Ghi nhận" lại.

### Không đổi
Căn chuẩn P0, việc bảo trì hằng tuần, cách tính En, U_PTN, lô mẫu chuẩn; duyệt QF 16-22 vẫn cần En ≤ 1 trong 7 ngày sau hiệu chuẩn mômen.

## Đợt 5 – Máy đo độ dẻo nhanh P0/PRI, HD 16-12 (29/12/2026)

### Thay đổi CSDL
Chạy lại nhiều lần an toàn: 4 bảng `thickness_gauges`, `p0_daily_checks`, `p0_gauge_checks`, `p0_records` (đều có trong bản sao lưu), cột `maintenance_tasks.special`, cách tính `p0_periodic`. Lần khởi động đầu: 90, 92, 155, 160, 162, 172/TB vào nhóm "Máy đo độ dẻo nhanh (P0/PRI)"; mẫu QC chuyển từ Lmin–Lmax sang X-chart; U_PTN = 1,4255 P0; mẫu chuẩn B&D/6-26; căn CAN-1MM-01 (tạm); 5 việc hằng ngày mỗi máy; biểu mẫu QF 16-24, QF 16-25. Đường lùi: `db/rollback/2026-12-29-dot-5.sql`.

### Đã làm
- **Trang Máy P0/PRI** (Kiểm tra thiết bị → Máy P0/PRI): tình trạng hôm nay, căn và mẫu chuẩn tuần này, hạn QF 16-25, việc cần làm.
- **Mẫu QC**: nhập 3 mẫu thử, giá trị QC là trung vị. Cảnh báo (C) ngoài ±2σ: đo thêm 2 lần, mỗi lần 3 mẫu, lưu riêng.
- **Hằng ngày**: điểm 0 nhập số; hiệu chuẩn khe hở "Hoàn tất" hoặc H:P1, H:P2, H:P3, ghi được nhiều lần. Chưa Đạt mà vẫn lưu mẫu QC hoặc mẫu chuẩn thì phải ghi lý do.
- **Căn hằng tuần**: đo trước hiệu chuẩn khe hở; Không đạt thì đo lại sau hiệu chuẩn và báo PT.TB đánh giá ảnh hưởng. Sau vẫn Không đạt thì máy chuyển "Hỏng / chờ sửa". Trước Không đạt từ 2 lần trong 3 tháng thì báo ở Tổng quan.
- **QF 16-25**: nhiệt độ 2 mâm, thời gian, lực (không bắt buộc), độ dày, kích thước mâm (Ban đầu, Sau sửa chữa). Trưởng phòng duyệt trên phần mềm.
- **Căn chuẩn độ dày**: thêm căn, đổi mã, nhập giấy chứng nhận. Nhắc trước hạn 30 ngày; giấy hết hạn thì không cho đo.
- **Bản in** QF 16-24 (A4 ngang), QF 16-25 (A4 đứng, 1 trang). **Cấu hình**: giới hạn P0/PRI và U_PTN.
- **Xác nhận tính toán**: thêm ca 13–16. Cần bấm "Ghi nhận" lại.

### Cần biết
- Mỗi máy phải có 10 kết quả QC ban đầu (mỗi lần nhập 1 giá trị trung vị, PTN tự lấy từ 3 mẫu) và PT.TB duyệt giới hạn thì mới nhập QC hằng ngày được.
- Kết quả đã lưu giữ giá trị căn lúc đo và nhãn "Tạm". Giấy chứng nhận chỉ áp dụng cho lần đo sau (PTN chốt 29/12/2026).
- Máy "Hỏng / chờ sửa" chỉ dùng lại qua QF 16-08, sau khi có kết quả Đạt mới.
- Phần A của QF 16-25 trên phần mềm có 2 mâm, mỗi mâm 6 lần đọc. Mẫu Word mới có 1 bảng 5 cột và kết luận chung thiếu ô "Không kết luận được": cần sửa mẫu Word cho khớp.
- Chưa có biên bản QF 16-25 nào thì phần mềm chỉ nhắc, không khoá máy.

## Tem thiết bị dùng lâu dài

- Mẫu tem mặc định đổi theo tệp "Tem QR thiet bi 2026": mã, tên Việt/Anh, năm đưa vào sử dụng, mục đích, chu kỳ HC, chu kỳ BT, người kiểm soát, dòng trống ghi tay số hiệu chính. Không in ngày hay trạng thái, nên không phải in lại sau mỗi lần hiệu chuẩn; hạn và trạng thái xem khi quét QR.
- Cỡ mặc định 93 × 54 mm, 10 tem mỗi tờ A4. Mẫu cũ có hạn hiệu chuẩn vẫn chọn được ở ô "Mẫu tem".
- Trang In tem báo thiết bị nào còn thiếu thông tin; bản in ghi địa chỉ mã QR sẽ mở và cảnh báo khi in từ bản thử.
- Dòng đầu trên tem sửa ở Cấu hình. Không đổi cấu trúc CSDL.

## Đợt 4b (bổ sung) – Áp suất khí đóng khuôn máy Mooney Wallace (29/12/2026)

### Thay đổi CSDL
Chỉ thêm, chạy lại nhiều lần an toàn: 2 bảng `pressure_limits`, `pressure_checks` (đều có trong bản sao lưu). Khi khởi động lần đầu, phần mềm nạp 8 giới hạn (4 máy × 2 mâm, đơn vị bar) và ngừng dùng các dòng áp suất cũ trong danh sách việc của 57, 133, 148, 159, 171/TB. Nhật ký `maintenance_task_logs` cũ giữ nguyên. Đường lùi: `db/rollback/2026-12-29-ap-suat.sql`.

### Đã làm
- **Bảo trì hằng ngày** của 57, 133, 159, 171/TB: 2 ô **Áp suất mâm dưới**, **Áp suất mâm trên**, có đơn vị và giới hạn Đạt, đánh giá ngay khi nhập. Ngoài giới hạn: Cảnh báo, hiện ô **Giá trị sau khi chỉnh**. Vẫn ngoài: **Không đạt – không đo mẫu**, có nút lập phiếu báo hư điền sẵn.
- Lưu cả lần đọc đầu và lần sau khi chỉnh, không ghi đè. Ghi nhầm thì huỷ có lý do.
- **Mẫu QC**: chưa nhập áp suất, chưa nhập giá trị sau khi chỉnh hoặc Không đạt thì phải ghi lý do mới lưu được. Lý do nằm trong kết quả, nhật ký hệ thống và mục 7 bản in.
- **Xu hướng**: từ 3 lần đọc đầu ngoài giới hạn trong 7 ngày thì báo ở Tổng quan, hồ sơ thiết bị và trang bảo trì.
- **Hồ sơ thiết bị → Bảo trì**: biểu đồ 60 ngày cho từng mâm, có đường danh định và giới hạn.
- **Bản in QF 16-10**: 2 dòng số; ngày có chỉnh ghi `3,2 → 3,5`, nền vàng; Không đạt nền đỏ; ghi chú giới hạn dưới bảng.
- **Giới hạn áp suất** (Cấu hình, hoặc Bảo trì hằng ngày): Quản trị viên và PT.TB sửa đơn vị, danh định, giới hạn, ngày bắt đầu. Có lịch sử.
- **Xác nhận tính toán**: thêm ca 12. Cần bấm "Ghi nhận" lại.

### Cần biết
- **148/TB không còn dòng áp suất nào**, kể cả "Áp suất khí" của D7.3 (PTN chốt 29/12/2026).
- Giới hạn psi lấy đúng bảng của PTN. Mâm dưới 49,5 – 53,5 psi không trùng khít 3,4 – 3,6 bar (49,3 – 52,2 psi).
- Hai mâm cùng ngày đều phải chỉnh thì tính 2 lần (PTN chốt 29/12/2026).
- Mỗi kết quả giữ giới hạn lúc ghi. Đổi giới hạn không đánh giá lại số cũ, và không chọn được ngày bắt đầu ở quá khứ.
- Áp suất tính vào việc hằng ngày: chưa nhập sau giờ nhắc thì báo quá hạn, ngày "không sử dụng máy" thì không.
- Áp suất Không đạt chưa đổi trạng thái máy và trang QR. Muốn khoá máy thì lập phiếu báo hư.
- Danh sách soạn sẵn (Công cụ dữ liệu → 4) còn 40 việc, không có áp suất.

## Phân quyền kiểm nghiệm viên theo chỉ tiêu (28/12/2026)

### Thay đổi CSDL
Chỉ thêm, chạy lại nhiều lần an toàn: 3 bảng `test_params`, `test_param_equipment`, `user_test_params` (đều có trong bản sao lưu). Đường lùi: `db/rollback/2026-12-28-chi-tieu.sql`.

### Đã làm
- Trang **Chỉ tiêu thử nghiệm** (PT.TB, quản trị viên): chỉ tiêu nào dùng thiết bị nào; một thiết bị thuộc được nhiều chỉ tiêu; nhóm thiết bị dùng chung.
- **Thiết bị → Sửa → Thông tin chung → Chỉ tiêu thử nghiệm**: chọn chỉ tiêu cho từng thiết bị, có sẵn danh sách tên gợi ý, thêm được tên mới. Tên gợi ý chỉ vào danh mục khi được chọn.
- **Bảng đề xuất** 30 dòng (quản trị viên): xem, sửa dấu chọn rồi mới áp dụng.
- **Người dùng**: quản trị viên cấp chỉ tiêu cho từng kiểm nghiệm viên. Mô tả vai trò viết lại.
- Kiểm nghiệm viên xem được mọi hồ sơ, chỉ ghi nhật ký, báo hỏng, kiểm tra, bảo trì trên thiết bị thuộc chỉ tiêu được cấp và thiết bị dùng chung. Máy chủ chặn cả khi gửi thẳng đường dẫn.
- Danh sách thiết bị lọc được theo chỉ tiêu; hồ sơ thiết bị và trang Tài khoản hiện chỉ tiêu.

### Nghiệm thu
1. Sửa từng thiết bị, chọn chỉ tiêu ở Thông tin chung (hoặc Chỉ tiêu thử nghiệm → Bảng đề xuất: sửa, Áp dụng).
2. Người dùng → sửa hoặc thêm một kiểm nghiệm viên, chọn chỉ tiêu.
3. Chỉ tiêu thử nghiệm → Bật giới hạn.
4. Đăng nhập bằng tài khoản đó: máy thuộc chỉ tiêu có nút thao tác, máy khác chỉ xem.

### Cần biết
- Giới hạn mặc định TẮT cho đến khi quản trị viên bật.
- Quản lý thiết bị, Trưởng phòng, quản trị viên không bị giới hạn.
- Lượt sử dụng đã bắt đầu thì người bắt đầu vẫn kết thúc được dù sau đó bị bỏ cấp chỉ tiêu.
- Nhật ký sử dụng đang tắt mặc định, bật ở trang Cấu hình.

## Chỉnh sửa ngày 28/12/2026
- Chân trang mọi bản in: bên trái mã biểu mẫu (ví dụ QF 16-10), bên phải "Trang x/y". Phía trên để trống. Bỏ "TT 16", số biên bản, dòng "In từ phần mềm" và "Lần ban hành 02". Tệp Excel theo biểu mẫu đổi giống vậy.
- Đánh số trang cần Chrome hoặc Edge 131 trở lên. Trình duyệt khác vẫn in mã biểu mẫu nhưng không có số trang.

## Đợt 4d – Đánh giá giấy chứng nhận nhiệt độ mâm (D7.7), Xác nhận tính toán (D7.10)

### Thay đổi CSDL
Không có.

### Đã làm
- **D7.7**: điểm nhiệt độ mâm trên giấy chứng nhận của máy có chỉ tiêu "nhiệt độ mâm" (5 máy Mooney) được xét thêm 2 tiêu chí: (1) |số hiệu chính| + U ≤ 0,5 °C; (2) |số hiệu chính| ≤ 0,25 °C, vượt thì cảnh báo vàng. Hiện trên phiếu QF 16-06, hồ sơ thiết bị và trang QR.
- **Băng xanh "Đã sử dụng số hiệu chính"** (yêu cầu ngày 28/12/2026): khi giấy chứng nhận là "Đạt có điều kiện", Trưởng phòng đã duyệt, điểm có đánh dấu bắt buộc áp dụng số hiệu chính và U trong giới hạn, trang QR và hồ sơ thiết bị hiện băng xanh, ghi rõ số hiệu chính và nhiệt độ hiển thị cần đặt. Thiếu một điều kiện thì vẫn là băng vàng.
- Kết luận đã duyệt giữ nguyên. Phần D7.7 là dòng bổ sung bên dưới.
- Cấu hình → Máy Mooney có thêm 2 giới hạn: |số hiệu chính| tối đa (0,25 °C) và U tối đa khi áp dụng số hiệu chính (0,5 °C).
- **D7.10, trang Xác nhận tính toán** (quản trị viên): chạy lại 11 ca D7.11 trên bản đang chạy, in PDF, tải Excel, ghi nhận lần xác nhận. Phần tính toán đổi sau lần ghi nhận thì trang nhắc làm lại.
- **D7.9**: đã nạp đủ qua công cụ 3, 4, 5. Máy P0/PRI không đổi, theo quyết định của PTN.

### Nghiệm thu (D7.11)
1. Ca 9: hồ sơ 57/TB mâm trên → (1) Đạt, (2) không cảnh báo. Hồ sơ 148/TB mâm trên → (1) 0,7 > 0,5: Không kết luận được, (2) phải áp dụng số hiệu chính. Trang QR: băng xanh "Đã sử dụng số hiệu chính", máy hiển thị 99,6 °C thì khuôn đạt 100 °C.
2. In QF 16-06 của 148/TB: có bảng 2 tiêu chí, kết luận "Đạt có điều kiện" giữ nguyên.
3. Xác nhận tính toán: 65/65, 11 ca Đạt. In PDF, tải Excel, bấm "Ghi nhận".

### Làm khác tài liệu / cần biết
- **U tối đa khi áp dụng số hiệu chính là 0,5 °C theo quyết định của PTN ngày 28/12/2026. Tài liệu D7.7 và HD 16-08 mục 6 ghi 0,25 °C.** PTN cần sửa HD 16-08 hoặc ghi lại căn cứ. Đổi lại 0,25 °C ở trang Cấu hình.
- D7.7 ghi tiêu chí (2) luôn cảnh báo vàng. Theo yêu cầu của PTN, máy đã được duyệt dùng số hiệu chính thì đổi thành băng xanh có ghi chú. Tem thiết bị cũng đổi từ "SỬ DỤNG CÓ ĐIỀU KIỆN" sang "ĐẠT – Đã sử dụng số hiệu chính nhiệt độ mâm". Chỉ áp dụng cho nhiệt độ mâm máy Mooney.
- Cột "Đánh giá" của QF 16-06 vẫn theo công thức (d) ≤ (e), chỉ có Đạt / Không đạt. "Không kết luận được" nằm ở bảng D7.7.
- Bảng D7.7 tính theo giới hạn đang cấu hình, nên đổi cấu hình thì phiếu in lại cũng đổi.
- Các ca ở trang Xác nhận tính toán dùng giới hạn mặc định của tài liệu, không dùng giới hạn PTN tự sửa.

## Đợt 4c – Máy Mooney: hiệu chuẩn mômen, tốc độ rôto (QF 16-22), nhiệt độ mâm (QF 16-23) (D7.5, D7.6)

### Thay đổi CSDL
Chỉ thêm, chạy lại nhiều lần an toàn: 3 bảng `mooney_kits`, `mooney_kit_radii`, `mooney_records` (đều có trong bản sao lưu), 1 cột ở `torque_requests`, nới ràng buộc cách tính của `equipment_check_items`. Rollback: `db/rollback/2026-12-26-dot-4c.sql` (tự dừng nếu đã có biên bản). **Khác các đợt trước**: nếu quay về bản 4b thì phải chạy khối rollback TRƯỚC khi bản cũ khởi động.

### Đã làm
- **Kiểm tra thiết bị → Mômen, nhiệt độ mâm**: hạn của từng máy, việc cần làm, biên bản đã lập. Việc sắp đến hạn (30 ngày), quá hạn và chờ duyệt hiện ở Tổng quan và email tuần.
- **QF 16-22**: MU_ref tính từ khối lượng quả cân trong GCN, r và g; điểm 0, 2 quả, 1 quả, sau hiệu chỉnh span; tốc độ rôto 10 vòng. Nút **Tính thử** xem kết quả trước khi lưu.
- **Bộ gá**: chọn đúng 2 dòng PC-1, PC-2 trong GCN; mỗi lần đo r là 1 dòng mới, giữ lịch sử. Chưa có r đo thì màn hình và bản in ghi **"r tạm – chưa đo"**.
- **148/TB**: nhập giá trị đọc tại 100 MU, đạt khi lệch ≤ 0,5, bắt buộc kèm PDF, ghi "xác nhận bằng phần mềm hãng, chưa liên kết chuẩn".
- **QF 16-23**: 6 thời điểm × 2 mâm, số hiệu chính và U lấy từ GCN, dải bảo vệ ± (0,5 − U), dao động, sai số chỉ thị trung bình.
- **Chuẩn quá hạn, chưa duyệt GCN hoặc ngoài phạm vi hiệu chuẩn thì không lưu được.** Biên bản chụp lại m₁, m₂, r, g, số GCN; đổi chuẩn sau này không đổi biên bản cũ.
- **Không đạt**: máy đỏ trên trang QR, có nút lập QF 16-07. **Duyệt**: Trưởng phòng; khi duyệt thì đóng các yêu cầu hiệu chuẩn mômen đã chọn. Nhập nhầm: huỷ có lý do, yêu cầu mở lại.
- Kế hoạch QF 16-05 có thêm dòng mômen, tốc độ rôto (T2, T5, T8, T11) và nhiệt độ mâm (T10).
- g, hệ số 0,083 và các giới hạn chung sửa ở **Cấu hình**; giới hạn từng máy, tháng làm, chuẩn sửa ở **Chỉ tiêu kiểm tra**.
- **Công cụ dữ liệu → 5**: chạy thử rồi nạp 15 chỉ tiêu và 1 bộ gá.

### Nghiệm thu (D7.11)
1. Công cụ dữ liệu → 5: xem 15 chỉ tiêu, 1 bộ gá; áp dụng; mở lại thấy "Không còn gì để nạp".
2. Trưởng phòng duyệt GCN bộ quả cân 46/TB-6,7 và duyệt mục 8.3 cho chỉ tiêu mômen của 57, 133, 159, 171/TB (hiện U₀ = 0,167).
3. Ca 6: máy 171/TB, 2 quả 99,5 / 100 / 100 → MU_ref 99,74, TB 99,83, E +0,09, Đạt; 100,5 / 100,5 / 100 → 100,33, +0,59, Không đạt. Bấm "Tính thử" là thấy, không cần lưu.
4. Ca 6: chuẩn hết hạn tại ngày làm → không lưu được.
5. Ca 7: 299,8 và 300,6 s → 300,2 s, 1,999 v/ph, Đạt; 296,5 và 296,9 s → Không đạt.
6. Ca 8 với 06/TB (± 0,28 °C): nhiệt độ thực 99,8 – 100,2 → Đạt; một lần 100,4 → Không kết luận được; sai số chỉ thị +0,3 → cảnh báo vàng. Đúng số ± 0,35 của tài liệu (U = 0,15) nằm trong unit test.
7. Đánh dấu "Tháo khuôn vệ sinh", lập QF 16-22 Đạt, đo mẫu chuẩn, Trưởng phòng duyệt → hết báo mômen.
8. In QF 16-22 và QF 16-23, so với biểu mẫu.

### Làm khác tài liệu / cần biết
- Duyệt QF 16-22 Đạt cần mẫu chuẩn En ≤ 1 đo sau hiệu chuẩn, trong 7 ngày. Chưa có thì Trưởng phòng phải ghi lý do; có En > 1 thì không duyệt được.
- Điểm 0 xét từng lần đọc (± 0,5). Điểm 0 sau lắp tang chỉ ghi và cảnh báo.
- Trước hiệu chỉnh Không đạt, sau hiệu chỉnh Đạt: kết luận Đạt, giữ cả hai bộ số và nhắc đánh giá ảnh hưởng (mục 7.10).
- Hạn kế tiếp là ngày cuối của tháng kế hoạch tiếp theo. Nhiệt độ mâm làm tháng 10, xen giữa kỳ hiệu chuẩn bên ngoài tháng 4, nên mỗi năm 1 lần nội bộ.
- QF 16-23 có thêm lựa chọn "Không kết luận được", chờ kiểm tra lại hoặc Trưởng phòng quyết định.
- Biên bản QF 16-23 cũng do Trưởng phòng duyệt. Ô ký của Phụ trách thiết bị để trống, ký tay.
- U của r tạm (0,05 mm) và ma sát ± 0,1 % là giả thiết của HD 16-08. U₀ vượt 0,25 thì không lưu được QF 16-22.
- Độ phân giải hiển thị nhiệt độ của máy và của 06/TB đang đặt 0,1 °C, PTN kiểm tra lại.
- Không cộng số hiệu chính của đồng hồ bấm giây.
- Đã có chỉ tiêu mômen thì không còn ghi tay "đã hiệu chuẩn mômen" như phần 4b.

### Chưa làm (phần 4d)
- Đánh giá GCN nhiệt độ (D7.7), phần còn lại của D7.9, trang Xác nhận tính toán (D7.10).

## Đợt 4b – Máy Mooney: bảo trì hằng ngày, hiệu chuẩn mômen lại, bản in QF 16-10 (D7.3, D7.4)

### Thay đổi CSDL
Chỉ thêm 5 bảng, chạy lại nhiều lần an toàn: `maintenance_tasks`, `maintenance_task_logs`, `equipment_idle_days`, `torque_requests`, `monthly_reviews` (đều có trong bản sao lưu). Rollback: `db/rollback/2026-12-26-dot-4b.sql` (tự dừng nếu đã có dữ liệu ghi nhận).

### Đã làm
- **Bảo trì & sự cố → Bảo trì hằng ngày**: mỗi máy một danh sách việc (hằng ngày, hằng tuần, 6 tháng, hằng năm, khi có sự kiện), đánh dấu Bình thường / Bất thường hoặc nhập số. Bất thường phải ghi mô tả, có nút lập phiếu báo hư điền sẵn.
- PT.TB thêm, sửa, ngừng dùng, chép danh sách việc sang máy khác. Việc đã có nhật ký thì không xoá, không đổi tần suất.
- Ghi nhầm: huỷ dòng có lý do (người ghi trong ngày, hoặc PT.TB), dòng cũ vẫn lưu.
- **Quá hạn**: việc hằng ngày chưa làm sau 17:00; việc hằng tuần quá 7 ngày. Hiện ở Tổng quan và email tuần.
- **Lịch làm việc**: thứ Hai – thứ Sáu, giờ nhắc, số ngày ghi bù, ngày nghỉ lễ sửa ở **Cấu hình**. Nút "Hôm nay không sử dụng máy", đánh dấu được nhiều máy, nhiều ngày.
- **Hiệu chuẩn mômen lại, hạn = ngay**: sau tháo khuôn hoặc thay bi, En > 1 (chọn hiệu chuẩn mômen), mẫu QC = K, đóng phiếu sửa chữa hoặc sự cố. Trong ngày: vàng; từ hôm sau: đỏ trên trang QR và tem.
- **Bản in QF 16-10 lần 02** (nút ở trang Mẫu QC và trang bảo trì): 7 mục, A4 ngang, theo tháng. PT.TB bấm "Đã xem xét tháng" có nhận xét; số liệu đổi sau đó thì bản in ghi rõ.
- **Công cụ dữ liệu → 4**: chạy thử rồi nạp 45 việc cho 57, 133, 148, 159, 171/TB.

### Nghiệm thu (D7.11)
1. Công cụ dữ liệu → 4: xem 45 việc, áp dụng; mở lại thấy "Không còn gì để nạp".
2. Ca 10: máy 171/TB, đánh dấu "Tháo khuôn vệ sinh" → báo phải hiệu chuẩn mômen, hạn hôm nay; quét QR thấy vàng.
3. Ca 10: để trống một việc hằng ngày tới sau 17:00 → việc đó ở mục Quá hạn.
4. Trưởng phòng nhập ngày hiệu chuẩn, số biên bản QF 16-22, xác nhận Đạt → hết báo.
5. Ca 11: in QF 16-10 của tháng có dữ liệu ca 1 – 5 → đủ 7 mục, trạng thái TẠM, ô C vàng, ô K đỏ, En ở mục 5.
6. PT.TB bấm "Đã xem xét tháng" → bản in có tên, ngày.

### Làm khác tài liệu / cần biết
- Chưa có màn hình QF 16-22 (phần 4c) nên Trưởng phòng ghi số biên bản giấy để đóng yêu cầu. Một lần hiệu chuẩn đóng mọi yêu cầu phát sinh từ ngày đó trở về trước.
- Kết quả hiệu chuẩn mômen Không đạt không đóng được yêu cầu: lập phiếu báo hư.
- Chỉ máy có việc gắn cờ "hiệu chuẩn mômen lại" mới bị yêu cầu; thiết bị khác không bị ảnh hưởng.
- Máy hỏng, đang sửa hoặc đi hiệu chuẩn: không nhắc việc bảo trì.
- Việc 6 tháng, hằng năm chưa có ngày làm gần nhất thì ghi "Chưa biết lần gần nhất", không báo quá hạn. PT.TB nhập ngày.
- Tháng còn kết quả QC chưa xử lý xong thì chưa bấm "Đã xem xét" được.
- Theo dõi từ ngày nạp, không báo thiếu các ngày trước đó.

### Chưa làm (các phần sau)
- Tính và in QF 16-22, QF 16-23 (4c); đánh giá GCN nhiệt độ, trang Xác nhận tính toán (4d).

## Đợt 4a – Máy Mooney: mẫu QC X-chart, mẫu chuẩn En, chấp nhận theo giá trị đọc (D7.1, D7.2, D7.8)

### Thay đổi CSDL
Chỉ thêm, chạy lại nhiều lần an toàn. Bảng mới `qc_limits`; thêm cột ở `reference_materials`, `equipment_check_items`, `checks`, `attachments`; nới 2 ràng buộc và cho phép tệp không gắn thiết bị. Rollback: `db/rollback/2026-12-25-dot-4a.sql` (tự dừng nếu đã có dữ liệu mới).

### Sửa lỗi
- **Lưu giấy chứng nhận hiệu chuẩn làm mất phần số của bảng số hiệu chính** (có từ Đợt 2): sửa và lưu một GCN thì các cột số bị xoá, GCN đó không dùng làm chuẩn được. Nay dòng không đổi giữ nguyên số, dòng mới hoặc đã sửa tự chuyển sang số; dòng không đọc được thì cảnh báo. GCN đã mất số trước bản này: chạy lại công cụ "Chuyển bảng số hiệu chính".
- Kết quả Không đạt cũ hơn 30 lần kiểm tra gần nhất không còn bị bỏ sót trên trang QR.

### Đã làm
- **Mẫu QC (Kiểm tra thiết bị → Mẫu QC)**: lập giới hạn lô từ 10 kết quả, PT.TB duyệt, nhập hằng ngày 1 giá trị, đánh giá Đ / C / K, 2 quy tắc xu hướng, biểu đồ X-chart có nhãn GIỚI HẠN TẠM và vạch chuyển lô.
- **C**: ngoài ± 2σ phải đo thêm 2 mẫu; chỉ do xu hướng thì ghi xử lý. Chưa xong thì chưa nhập được kết quả mới, trang QR báo vàng.
- **K**: trang QR báo đỏ. Phải ghi hướng xử lý, rồi gửi số phiếu, đánh giá ảnh hưởng và tệp phiếu hành động khắc phục. Máy mở lại khi **Trưởng phòng duyệt phiếu VÀ có kết quả QC đạt sau đó**.
- Giá trị đã nhập không sửa, không xoá. Nhập nhầm: Trưởng phòng huỷ có lý do, kết quả vẫn lưu.
- **σ chính thức**: MR̄/1,128, đủ 20 ngày thì đề nghị PT.TB duyệt; kết quả cũ giữ nguyên đánh giá; lô sau dùng lại σ của máy; nhắc xem xét sau 6 tháng, sau sửa chữa hoặc hiệu chuẩn.
- **Mẫu chuẩn En**: 2 mức riêng, mỗi mức 2 lần đo; En > 1 phải chọn đo lại / hiệu chuẩn mômen / ngừng sử dụng; đỏ tới khi chính mức đó có En ≤ 1. Đính kèm được GCN mẫu chuẩn.
- **Quy tắc `reading_simple`**: chọn được trong cấu hình chỉ tiêu, cần U₀ ≤ T/2 và Trưởng phòng duyệt mục 8.3. Đổi giới hạn hoặc chuẩn thì phải duyệt lại.
- Quy tắc QC (số σ, 7 điểm, 20 ngày…) sửa ở **Cấu hình**. Việc QC cần làm hiện ở Tổng quan và email tuần.
- **Công cụ dữ liệu → 3**: chạy thử rồi nạp cấu hình cho 57, 133, 148, 159, 171/TB và 2 mẫu chuẩn E&G/6-26, F&H/6-26.

### Nghiệm thu (D7.11)
1. Ca 1: nhập 10 kết quả → CL 78,50; σ 0,258; 77,98 – 79,02; 77,73 – 79,27. Chưa duyệt thì không nhập hằng ngày được.
2. Ca 2: 78,9 → Đ; 79,1 rồi 78,6 và 78,8 → C đã xử lý; 79,1 rồi 78,7 và 79,1 → K; 79,4 → K.
3. Ca 3: 79,05 – 78,7 – 79,1 → "2/3 điểm"; 7 điểm > 78,50 → "7 điểm cùng phía".
4. Ca 4: 20 ngày kết quả → MR̄ 0,374; σ 0,331; sau duyệt 77,84 – 79,16; điểm cũ không đổi. Trên bản thử khó làm vì cần 20 ngày thật; đã chạy tự động.
5. Ca 5: E&G 43,2 và 43,6 → En 0,54 Đạt; F&H 62,3 → En 1,47 Không đạt, phải chọn hướng xử lý.
6. K: gửi phiếu, đo lại đạt nhưng chưa duyệt phiếu → QR vẫn đỏ; Trưởng phòng duyệt → hết đỏ.

### Làm khác tài liệu / cần biết
- **Đủ 20 ngày khác nhau** (kết quả đầu tiên mỗi ngày), không phải 20 kết quả – theo HD 19-01 như PTN đã chọn. Bỏ điểm K khỏi phép tính σ.
- **Máy đọc bậc 0,5 MU**: nếu máy đọc lặp lại một số (VD luôn 78,5) mà CL là 78,45 thì sau 7 lần sẽ báo "7 điểm cùng phía". Đây là đúng theo tài liệu; phần mềm cảnh báo khi σ nhỏ hơn d/√12 = 0,144.
- Quy tắc xu hướng tính riêng từng lô, bắt đầu lại sau khi K đã khắc phục xong. Điểm nằm đúng CL cắt chuỗi 7 điểm.
- U₀ gồm U của chuẩn, độ phân giải chuẩn và u_khác; không gồm độ lặp lại, vì trên máy đọc bậc 0,5 chênh lệch giữa các lần đọc là do độ phân giải.
- Máy P0/PRI giữ cách Lmin–Lmax (PTN chọn làm máy Mooney trước).
- 148/TB chưa có bậc đọc trong tài liệu: PTN nhập ở Chỉ tiêu kiểm tra.

### Chưa làm (các phần sau)
- Bảo trì hằng ngày và bản in QF 16-10 (4b); mômen QF 16-22, nhiệt độ mâm QF 16-23 (4c), gồm cả tự đặt hạn mômen khi En > 1 hoặc K; đánh giá GCN nhiệt độ và trang Xác nhận tính toán (4d).

## Đợt 3c – Email nhắc việc (F2)

**Không thay đổi cấu trúc CSDL** (dùng bảng `settings` và `secrets` sẵn có). Quay lại bản trước bằng cách deploy lại commit cũ. Chưa kết nối Gmail thì phần mềm không gửi gì.

### Đã làm
- **Cấu hình → Email nhắc việc**: danh sách người nhận, bật / tắt email tuần và báo ngay, kết nối Gmail, xem trước, gửi thử, kết quả lần gửi gần nhất.
- **Email thứ Hai hằng tuần**: quá hạn và đến hạn 30 ngày (hiệu chuẩn, kiểm tra giữa kỳ, bảo trì), sự cố đang mở, bản ghi chờ phê duyệt. Mỗi tuần chỉ gửi một lần.
- **Email ngay** khi có phiếu báo hư mới (kể cả mở từ hiệu chuẩn Không đạt) hoặc kết quả kiểm tra Không đạt. Gửi chạy nền: lỗi email không ảnh hưởng việc lưu phiếu.
- Lịch: GitHub Actions gọi `/cron/weekly` bằng khoá `CRON_SECRET`; dự phòng: máy chủ tự gửi vào thứ Hai / thứ Ba sau 8 giờ nếu đang thức.
- Quyền Google chỉ gồm gửi thư, khoá lưu riêng với kết nối Drive. Mọi lần gửi (kể cả lỗi) ghi Nhật ký hệ thống.

### Cần làm khi đưa lên bản chính
1. Bật Gmail API trong Google Cloud. 2. Thêm `CRON_SECRET` trên Render và GitHub. 3. Kết nối Gmail, nhập người nhận, gửi thử (chi tiết ở README).

### Nghiệm thu
1. Staging: nhập người nhận, bấm Xem trước, đối chiếu với Báo cáo định kỳ. Staging không gửi thư (cố ý không có khoá Google).
2. Bản chính: Gửi thử → nhận được email.
3. Bản chính: phiếu báo hư mới thật → nhận email trong vài phút. Thứ Hai kế tiếp → nhận email tuần.

### Đã kiểm tra / chưa kiểm tra
- Đã thử toàn bộ quy trình với máy chủ Google giả lập (gửi, gọi trùng, khoá sai, thu hồi quyền, chưa bật API). Chưa gửi thư thật qua Gmail.

## Đợt 3b – Báo cáo định kỳ (G8) và in tem hàng loạt (G9)

**Không thay đổi cấu trúc CSDL.** Chỉ đọc dữ liệu; quay lại bản trước bằng cách deploy lại commit cũ.

### Đã làm
- **G8 – Báo cáo & biểu mẫu → Báo cáo định kỳ**: theo tháng / quý / năm; trạng thái thiết bị, hiệu chuẩn, kiểm tra, bảo trì trong kỳ, quá hạn, đến hạn 30 ngày, chưa có hạn, sự cố, sửa chữa, thời gian dừng máy, chi phí sửa chữa, kết quả không đạt. Lọc theo loại thiết bị và vị trí; in / lưu PDF; xuất Excel 4 trang tính.
- **G9 – In tem**: chọn thiết bị theo bộ lọc hoặc đánh dấu từng máy; tem 90×45, 63×38, 48×25 mm hoặc tự nhập cỡ, khoảng cách, lề; bỏ qua các ô đã dùng trên tờ decal. Nút "In tem" ở danh sách thiết bị giữ nguyên bộ lọc đang chọn; tem của 1 thiết bị dùng chung mẫu này.
- Trạng thái trên tem: **ĐẠT** + Hạn HC (xanh), **SỬ DỤNG CÓ ĐIỀU KIỆN** (vàng), **KHÔNG SỬ DỤNG** (đỏ), **ĐƯỢC SỬ DỤNG** cho thiết bị không yêu cầu hiệu chuẩn. Có ngày in tem.

### Cách tính
- Thời gian dừng máy (ước tính): từ ngày báo đến ngày đưa trở lại sử dụng (QF 16-08); chưa có QF 16-08 thì đến ngày sửa xong; phiếu còn mở tính đến hôm nay; tối thiểu 1 ngày; phiếu chồng nhau của một thiết bị chỉ tính một lần.
- Chi phí tính vào kỳ theo ngày thực hiện.
- Trạng thái thiết bị, quá hạn, đến hạn là tại ngày lập báo cáo, không phải cuối kỳ (phần mềm không lưu lịch sử trạng thái theo ngày).

### Nghiệm thu
1. Báo cáo năm 2026: có sửa chữa 06/TB, 27 ngày, 2.700.000 đ. Chuyển sang Quý II: vẫn có 06/TB nhưng chi phí 0 đ (hoàn thành ở Quý III).
2. Lọc một loại thiết bị, xuất Excel: số liệu khớp trang in.
3. In tem: lọc một vị trí, bỏ chọn vài máy, chọn cỡ 63×38, in thử giấy thường tỉ lệ 100%, đo lại kích thước tem.
4. Xem tem 08/TB (vàng – số hiệu chính), 140/TB (đỏ – hỏng), 06/TB (xanh – ĐẠT).
5. **Tem dán lên máy phải in từ trang chính thức**: mã QR in từ trang thử trỏ về trang thử.

### Sửa theo góp ý
- Trang tra cứu QR và hồ sơ: thiết bị đã hiệu chuẩn, chỉ thiếu hạn kiểm tra giữa kỳ thì cảnh báo ghi "Chưa có hạn kiểm tra giữa kỳ – Hiệu chuẩn còn hạn đến …", không còn ghi chung "Chưa có thông tin hiệu chuẩn / kiểm tra".

### Làm khác / chưa làm
- Báo cáo định kỳ không có mã biểu mẫu vì TT 16 chưa có biểu mẫu cho báo cáo này.
- Thiết bị chỉ thiếu hạn kiểm tra giữa kỳ vẫn in ĐẠT trên tem; trang tra cứu QR vẫn cảnh báo vàng.
- F2 (email nhắc việc) làm ở đợt 3c.

## Đợt 3a – Biểu mẫu QF 16-01, QF 16-04, lý lịch QF 16-03, xuất Excel (23/12/2026, nhánh `dot-3`)

Trả lời Câu 16–21: giữ tắt nhật ký sử dụng (16); email gửi theo danh sách ở trang Cấu hình, qua Gmail API của qltb.qlcl, hẹn giờ bằng GitHub Actions (17 – làm ở 3c); QF 16-03 thêm trang lý lịch (19); QF 16-06 đã đạt (20); giữ quy trình sao lưu trước khi deploy (21).

### Thay đổi CSDL
- Không có.

### Chức năng
- **Trang "Báo cáo & biểu mẫu"** (menu trái): danh sách biểu mẫu theo năm, tình trạng phê duyệt, nút Excel.
- **G1 – QF 16-01:** danh sách thiết bị năm đúng 11 cột biểu mẫu (2 dòng tiêu đề Việt / Anh). Tần suất kiểm tra lấy từ chỉ tiêu đang dùng; không có thì lấy ở hồ sơ. Tuỳ chọn gồm thiết bị ngưng sử dụng.
- **G4 – QF 16-04:** danh mục thiết bị cần hiệu chuẩn + thời gian thực hiện (tháng theo hạn và chu kỳ; ghi thêm "Đã HC ngày…", "Quá hạn từ…"). Phê duyệt / huỷ phê duyệt như các kế hoạch khác, có ghi Nhật ký. Thiết bị chưa đến kỳ trong năm (chu kỳ 5 năm) không vào bảng nhưng được liệt kê ở phần ghi chú trên màn hình.
- **G3 – QF 16-03:** thêm trang phụ lục lý lịch (thông tin chung, tần suất kiểm soát, các lần hiệu chuẩn, tài liệu kèm theo); bật / tắt được khi in. Bìa và bảng ghi chép giữ nguyên.
- **Lọc theo loại thiết bị / vị trí và xuất Excel** cho QF 16-01, 16-02, 16-02-1, 16-04, 16-05, 16-21. Tệp Excel có tiêu đề đơn vị (trang Cấu hình), chỗ ký, mã biểu mẫu, in ngang A4, lặp hàng tiêu đề. PDF: nút In / Lưu PDF.

### Kiểm tra đã chạy
- `npm test`: **102/102 đạt** (thêm 6). Trên máy với bản sao dữ liệu thật: mọi trang và 6 tệp Excel; mở QF 16-01, 16-02, 16-04, 16-05 bằng Excel không báo lỗi; phê duyệt → huỷ phê duyệt QF 16-04; bản lọc không phê duyệt được và không hiện chữ người duyệt.

### Làm khác / chưa làm
- Cột "Độ chính xác yêu cầu" (QF 16-04): lấy ô "Yêu cầu độ chính xác" của hồ sơ; để trống thì lấy từ bảng số hiệu chính của GCN hiện hành.
- Cột "Ghi chú" (QF 16-01) chỉ ghi trạng thái (Dự phòng, Hỏng, Ngưng sử dụng, Ít sử dụng); không in ô Ghi chú của hồ sơ vì đang chứa thông tin nội bộ ("Nguồn: CSDL…").
- Danh sách của năm cũ lập từ hồ sơ hiện tại (phần mềm không lưu ảnh chụp danh sách từng năm).
- Lần ban hành chưa in vì biểu mẫu giấy TT 16 cũng không ghi.
- Còn lại của Đợt 3: G8 báo cáo định kỳ, G9 in tem (3b); F2 email (3c).

### Danh sách nghiệm thu 3a (trên staging)
1. Menu *Báo cáo & biểu mẫu* → QF 16-01: đối chiếu 5 thiết bị với danh sách 2026 đã lập; bấm Xuất Excel.
2. QF 16-04 năm 2027: tháng thực hiện, độ chính xác yêu cầu; xem các dòng chữ đỏ cần bổ sung.
3. Chọn lọc theo một loại thiết bị → nút phê duyệt biến mất.
4. Hồ sơ 89/TB → Sổ theo dõi → In sổ QF 16-03: có trang lý lịch cuối; bấm "Bỏ trang lý lịch" → mất.

## Đợt 2d – Nhiều GCN, kiểm thử E2, liên kết tài liệu, 2 đợt bảo trì ngoài (22/12/2026, nhánh `dot-2`)

### Thay đổi CSDL
- `attachments`: thêm cột `doc_type` (loại tài liệu) và `url` (đường link). Chỉ thêm cột, không đổi dữ liệu cũ. Rollback: `db/rollback/2026-12-22-dot-2d.sql`.

### Chức năng
- **C1 – nhiều giấy chứng nhận (Câu 14):** hồ sơ thiết bị (tab Thông tin) và trang QR hiện bảng số hiệu chính của **mọi GCN còn hiệu lực** = đã phê duyệt, chưa hết hạn, cùng đợt với GCN đã duyệt mới nhất (cách nhau ≤ 60 ngày). GCN của đợt cũ không hiện nữa (GCN mới thay GCN cũ). GCN mới chưa duyệt → vẫn dùng GCN đã duyệt và ghi chú "Có GCN mới … chưa được phê duyệt". Không có GCN hợp lệ → vẫn hiện đợt mới nhất kèm nhãn "chưa phê duyệt" / "đã hết hạn". Trên dữ liệu thật: 133/TB, 57/TB, 159/TB, 171/TB hiện 2 bảng.
- **C3 – số tem:** bản ghi mới để trống số tem → tự lấy số GCN (đã có từ trước). Kiểm tra dữ liệu thật: **không còn bản ghi cũ nào thiếu số tem** → không cần chạy công cụ điền bổ sung (Câu 15).
- **E2 – kiểm thử:** tách quy tắc đưa trở lại sử dụng thành module thuần `src/release-rule.js` + 4 test. Chạy kịch bản nghiệm thu trên bản sao dữ liệu thật: báo hư 08/TB → Hỏng; sửa hồ sơ về Đang sử dụng → **bị chặn** ("Chưa có kết quả kiểm tra hoặc hiệu chuẩn Đạt sau ngày …"); nút xác nhận QF 16-08 chưa hiện; ghi kiểm tra Đạt → nút hiện → đưa trở lại sử dụng thành công, ghi Nhật ký.
- **B2 – tài liệu:** tab Tài liệu nhóm theo loại (Hướng dẫn sử dụng, Giấy chứng nhận hiệu chuẩn, Biên bản bảo trì, Phiếu bảo trì, Biên bản sửa chữa, Ảnh thiết bị, Khác). Chọn loại khi tải tệp; **thêm đường link** (Google Drive…) – chỉ nhận http/https; đổi loại tệp cũ ngay trên danh sách. Tệp cũ chưa phân loại tự xếp theo nơi gắn (bản ghi hiệu chuẩn → GCN, bảo trì → phiếu bảo trì). Sao lưu / khôi phục giữ cả đường link. Mỗi thao tác ghi Nhật ký.
- **E3 – kế hoạch bảo trì QF 16-02:** **sửa lỗi** bảo trì bên ngoài chu kỳ 6 tháng chỉ hiện 1 đợt. Nay lặp theo chu kỳ từ tháng trong kế hoạch (hoặc hạn bảo trì kế tiếp): 46 thiết bị "Theo hợp đồng bảo trì – kế hoạch 2026: tháng 4", chu kỳ 6 tháng → **tháng 4 và tháng 10**. Văn bản ghi chu kỳ thì theo văn bản ("1 năm/lần" → 1 đợt, như 42/TB; "2 đợt/năm" → 6 tháng). Kế hoạch đã ghi đủ các tháng (VD "tháng 3 và 9") giữ nguyên.

### Kiểm tra đã chạy
- `npm test`: **96/96 đạt** (thêm 15: C1 ×5, E2 ×4, B2 ×2, E3 ×4).
- Trên máy với bản sao dữ liệu thật: các luồng ở trên + trang QR; tải bản sao lưu khi đã có đường link → không lỗi. Khôi phục có xử lý dòng đường link nhưng **chưa chạy thử khôi phục**.

### Làm khác / chưa làm
- C1: định nghĩa "cùng đợt" = cách GCN đã duyệt mới nhất ≤ 60 ngày (sửa được trong `src/cal-current.js`, chưa đưa lên giao diện cấu hình).
- B2: đường link chỉ gắn với thiết bị (chưa gắn vào từng bản ghi hiệu chuẩn / bảo trì). Phần mềm không kiểm tra người xem có quyền mở link Drive hay không.
- E3: QF 16-02-1 (bảo trì bên ngoài thực hiện) không đổi.

### Danh sách nghiệm thu 2d (trên staging)
1. Hồ sơ 133/TB (hoặc 57/TB) → tab Thông tin: 2 bảng số hiệu chính (GCN NHDL… và DDDL…). Trang QR cũng hiện 2 bảng.
2. Tab Tài liệu của một thiết bị: thêm đường link Google Drive loại "Hướng dẫn sử dụng" → hiện trong nhóm đó, bấm mở đúng link; thử link `abc` → báo lỗi. Đổi loại một tệp cũ → chuyển nhóm.
3. Báo hư 1 thiết bị thử, chọn chuyển Hỏng → Sửa hồ sơ về "Đang sử dụng" → bị chặn. Ghi kiểm tra Đạt (sau đó ít nhất 1 phút) → mở phiếu sự cố → "Xác nhận đưa trở lại sử dụng" → thành công.
4. Kế hoạch bảo trì năm 2027 (QF 16-02): cột B có "x" ở tháng 4 và tháng 10 cho các thiết bị bảo trì theo hợp đồng; 42/TB chỉ tháng 4.

## Đợt 2c – Phiếu kiểm tra tự tính theo D4 + cấu hình chỉ tiêu, chất chuẩn, QF 16-05 (22/12/2026, nhánh `dot-2`)

### Thay đổi CSDL
- `checks.result` nới từ VARCHAR(10) lên VARCHAR(14) để chứa `inconclusive` (chỉ nới rộng, không đổi dữ liệu). Không có bảng mới. Rollback: `db/rollback/2026-12-22-dot-2c.sql`.

### Chức năng
- **Chỉ tiêu kiểm tra từng thiết bị** (hồ sơ thiết bị → tab Kiểm tra → *Chỉ tiêu kiểm tra*): thêm / sửa / ngừng dùng mọi giá trị của D4.1 / D6.2 (điểm, LL/UL đối xứng hoặc không, kiểu giới hạn tuyệt đối, chuẩn + cách lấy số hiệu chính, chất chuẩn, d_TB, d_chuẩn, u_khác, U_PTN, quy tắc, tần suất, mẫu phiếu, tháng QF 16-05). Hiện lần làm gần nhất và hạn của **từng chỉ tiêu** (D5 #8). Chỉ tiêu đã có kết quả thì chỉ "ngừng dùng", không xoá.
- **Danh mục chất chuẩn / mẫu kiểm soát** (*Kiểm tra thiết bị → Chất chuẩn*): mẫu chuẩn (giá trị ± U, k), lô mẫu QC (TB, s, Lmin – Lmax), dung dịch chuẩn; hạn dùng; mã không trùng.
- **Phiếu kiểm tra mới** (khi thiết bị có chỉ tiêu; phiếu cũ vẫn dùng được qua "Phiếu cũ"):
  - Tách 2 loại: *Hằng ngày / mỗi lần sử dụng* và *Giữa hai kỳ hiệu chuẩn* (D6.1).
  - Ô nhập theo cách tính: tủ / lò / mâm nhiệt có 3 ô **cài đặt – số đọc trên chuẩn – số chỉ thiết bị** (D5 #4); cân / tốc độ / pH có số chỉ + danh định; mẫu QC, mẫu chuẩn chọn lô trong danh mục.
  - Nhập kèm đơn vị (`20,0003 g` → mg), đo lặp bằng `;` → lấy trung bình và thêm thành phần s/√n.
  - **Tự lấy số hiệu chính và U của chuẩn** từ GCN đã duyệt còn hiệu lực (GCN mới chưa duyệt → dùng GCN đã duyệt và cảnh báo), nội suy, **không ngoại suy**; ngoài phạm vi HC → đỏ, không cho Đạt (D4.2 bước 9).
  - Tính ngay khi nhập: x_ref, E, U (k = 2), TUR, w, AL/AU, quy tắc thực dùng + dòng mô tả quy tắc (D4.4); quy tắc chặt hơn theo TUR + cảnh báo (D6.3, câu 7).
  - **Chặn ghi** khi chuẩn quá hạn / GCN hết hạn / chất chuẩn hết hạn tại ngày kiểm tra (D4.4, câu 12).
  - Lưu **ảnh chụp tham số** (GCN, số hiệu chính, U_chuẩn, giới hạn, quy tắc, số nhập gốc) – chuẩn HC lại sau đó không làm đổi kết quả cũ.
  - Kết luận chung: Không đạt > Không kết luận được > Đạt. **Đạt** → cập nhật hạn = hạn sớm nhất của các chỉ tiêu giữa kỳ; kiểm tra hằng ngày không đổi hạn giữa kỳ. **Không đạt** → mở phiếu báo hư. **Không kết luận được** → bắt buộc chọn hướng xử lý (đo lặp lại / chuẩn U nhỏ hơn / Trưởng phòng quyết định), không cập nhật hạn.
- **Trang chi tiết kết quả** `/checks/:id` + **bản in** đầy đủ tham số. Trưởng phòng (quyền phê duyệt): *Phê duyệt TUR < 2* (lý do → tính lại từ ảnh chụp với w = U) và *Quyết định* cho phép / kiểm tra lại / ngừng sử dụng. Mỗi thao tác ghi Nhật ký.
- **Trạng thái sử dụng** (hồ sơ + trang QR): kết quả Không kết luận được còn mở → băng vàng "Sử dụng có điều kiện – chờ Trưởng phòng quyết định / chờ kiểm tra lại"; Không đạt hoặc Trưởng phòng cho ngừng → băng đỏ. Hết khi có lần kiểm tra Đạt lại cho cùng chỉ tiêu hoặc Trưởng phòng cho phép.
- **QF 16-05 lập từ chỉ tiêu giữa kỳ** (D5 #1, #2; D6.5): một dòng / thiết bị, nội dung – giới hạn – tần suất – tháng thực hiện (theo "tháng QF 16-05" của chỉ tiêu) – mẫu phiếu – chuẩn. Thiếu giới hạn → chữ đỏ "Chưa quy định" và **không cho phê duyệt**. Khi chưa nạp chỉ tiêu nào, giữ cách lập cũ.
- Lọc lịch sử theo "Không kết luận được".

### Kiểm tra đã chạy
- `npm test`: **81/81 đạt** – thêm 16 test cho lớp phiếu (D4.6 cân 85/TB đổi g → mg, tủ 89/TB 3 mức, 165/TB, MST 150/TB với d_TB = 100 → Không kết luận được, máy cán 24 v/ph ngoài phạm vi, khe hở tuyệt đối, theo dõi, định tính, En, mẫu QC + quy tắc 2/3 điểm, chuẩn / chất chuẩn hết hạn, TUR < 2 + phê duyệt, ảnh chụp, QF 16-05 chỉ gồm 1b, 2, 3, 4, 5, 6b, 7, 8b, 10) và trạng thái vàng / đỏ.
- Trên máy với bản sao dữ liệu thật: 89/TB (139,9 Đạt / 140,2 Không kết luận / đo lặp), 165/TB, 150/TB, 169/TB, 85/TB (20,0003 g), 57/TB lô QC, 170/TB dung dịch pH; ngày kiểm tra sau hạn HC của 127/TB-A → bị chặn; số nhập sai → báo lỗi; quyết định của Trưởng phòng và phê duyệt TUR; băng vàng trên hồ sơ và trang QR; bản in; QF 16-05; giao diện điện thoại; các trang cũ vẫn mở bình thường.

### Làm khác / chưa làm
- 150/TB: muốn ra đúng "Không kết luận được" như D6.5 phải nhập **d_TB = 100 v/ph** cho chỉ tiêu (tài liệu không ghi độ phân giải – hiện chỉ 85/TB, 89/TB có sẵn). Các chỉ tiêu thiếu d_TB được đánh dấu đỏ "Thiếu d_TB" ở trang Chỉ tiêu.
- Đồng hồ bấm giây L 1 / L 2: GCN ghi số hiệu chính dạng **s/d (giây/ngày)** – không đổi được sang phút → phiếu báo "không quy đổi được", kết quả thời gian ép Không kết luận được cho tới khi PTN thống nhất cách lấy U của đồng hồ.
- 1b (cân 3 tháng): giới hạn theo HD 16-07 mục 8 chưa tự tính từ e, cấp chính xác – người kiểm tra nhập điểm và giới hạn ngay trên phiếu (được lưu cùng kết quả). Tự tính để Đợt 3.
- pH 170/TB, Nitơ 156/TB, Mooney: cần **thêm chất chuẩn / lô QC / mẫu chuẩn vào danh mục** rồi gắn vào chỉ tiêu (hoặc chọn trên phiếu). Mooney 6b cần nhập U_PTN.
- Sổ theo dõi tháng (in nhiều lần kiểm tra trên một tờ) vẫn theo mẫu phiếu cũ; phiếu mới in từng lần.
- D5 #5 (sửa mẫu QF 16-17) – sửa trong *Mẫu phiếu* (chưa đổi tự động).

### Danh sách nghiệm thu 2c (trên staging, sau khi đã Áp dụng 2 công cụ của 2b)
1. Hồ sơ 89/TB → Kiểm tra → *Chỉ tiêu kiểm tra*: 4 ngăn, ± 0,5 °C, 06/TB, Dải bảo vệ, tháng 2, 5, 8, 11.
2. *Ghi kết quả kiểm tra* 89/TB → *Giữa hai kỳ*: số đọc chuẩn ngăn 1 = 139,9 → Đạt; ngăn 2 = 140,2 → Không kết luận được (U = 0,22; TUR = 2,31; chấp nhận ± 0,28). Lưu → phải chọn hướng xử lý.
3. Hồ sơ / trang QR 89/TB hiện băng vàng "Sử dụng có điều kiện". Đăng nhập Trưởng phòng → mở kết quả → *Quyết định: Cho phép sử dụng* → băng vàng hết, hạn kiểm tra cập nhật.
4. Sửa chỉ tiêu 150/TB: d_TB = 100 → ghi số chỉ 14150, chuẩn 14000 → Không kết luận được.
5. 169/TB tốc độ 24,0 v/ph → báo đỏ "ngoài phạm vi hiệu chuẩn của chuẩn".
6. 85/TB: số chỉ `20,0003 g` → Đạt (E = +0,241 mg).
7. Đổi thời gian kiểm tra sang sau 15/04/2027 → không lưu được (127/TB-A quá hạn).
8. *Kế hoạch năm (QF 16-05)*: chỉ có thiết bị giữa kỳ, cột giới hạn đầy đủ, không có cân 20 g / pH / mẫu QC / nhiệt độ trục cán.
9. In phiếu một lần kiểm tra: có x_ref, E, U, TUR, w, AL/AU, quy tắc, kết luận.

## Đợt 2b – Cấu trúc dữ liệu D4/D6 + công cụ chuyển dữ liệu có chạy thử (22/12/2026, nhánh `dot-2`)

### Thay đổi CSDL (chỉ THÊM – chạy lại an toàn; rollback: `db/rollback/2026-12-22-dot-2b.sql`)
- `calibration_points`: thêm cột số `point_value/unit`, `correction_value/unit`, `uncertainty_value/unit`, `coverage_k`, `accuracy_value/unit`, `numeric_note`, `numeric_at`. **Cột chữ gốc giữ nguyên.**
- Bảng mới `reference_materials` (chất chuẩn, mẫu chuẩn – En, lô mẫu QC – TB, s, Lmin, Lmax).
- Bảng mới `equipment_check_items` (cấu hình chỉ tiêu kiểm tra từng thiết bị theo D4.1/D6.2: điểm, giới hạn, chuẩn, cách lấy số hiệu chính, độ phân giải, tần suất, mẫu phiếu, quy tắc, tháng kế hoạch).
- `checks.result` nhận thêm giá trị `inconclusive`; thêm cột duyệt TUR < 2, hướng xử lý và quyết định của Trưởng phòng.
- `check_values`: thêm cột ảnh chụp tham số (x_ref, E, u_c, U, TUR, w, AL/AU, quy tắc, kết luận, `params` JSON).
- Bản sao lưu / khôi phục gồm 2 bảng mới.

### Công cụ dữ liệu (menu **Công cụ dữ liệu**, chỉ quản trị viên)
- **Chuyển bảng số hiệu chính sang số (C1)** – `src/quantity.js` đọc số kiểu VN (phẩy thập phân, chấm hàng nghìn), đơn vị "0C" → °C, đơn vị dính liền ("1000C" → 100 °C), số hiệu chính không đơn vị → lấy đơn vị cột độ KĐBĐ. Trên bản sao dữ liệu 21/12: 106/106 dòng đọc được, 34 dòng "Cần xác nhận" (18 dòng cách ghi đặc biệt + 16 dòng độ chính xác yêu cầu không có ±).
- **Nạp cấu hình kiểm tra D6.2** – dữ liệu khởi tạo `src/d6-seed.js` (đã áp trả lời câu 1–8 của PTN): 81 chỉ tiêu cho 37 thiết bị; tắt "Yêu cầu kiểm tra giữa kỳ" cho 15 thiết bị không có trong D6.2 (110, 118, 130, 131, 134, 143, 158, 168, 19, 66, 73, 98/TB, B1–B3).
- Cả hai: **chạy thử** in toàn bộ danh sách → đánh dấu xác nhận → áp dụng trong 1 giao dịch; mã kiểm tra danh sách chặn áp dụng nếu dữ liệu đổi sau khi xem; chạy lại không tạo trùng; mỗi dòng thay đổi ghi Nhật ký hệ thống.
- `src/decision.js`: cảnh báo khi chưa có độ phân giải thiết bị.

### Kiểm tra đã chạy
- `npm test`: 65/65 đạt (thêm test bộ đọc số, chuyển 1 dòng GCN, bảng D6.2 đúng các giá trị đã chốt; QF 16-05 chỉ gồm dòng 1b, 2, 3, 4, 5, 6b, 7, 8b, 10).
- Trên máy với bản sao dữ liệu thật (PGlite cục bộ): chạy thử → áp dụng → chạy lại (0 dòng mới); sai mã kiểm tra / thiếu ô xác nhận → bị chặn; nhật ký ghi đủ; các trang cũ vẫn mở bình thường; bản sao lưu có 2 bảng mới.

### Chưa làm (để 2c / 2d)
- Giao diện sửa `equipment_check_items` và danh mục chất chuẩn; phiếu kiểm tra mới dùng `decision.js` (2c); kế hoạch QF 16-05 lấy từ cấu hình chỉ tiêu (2c); C1, E2, B2, E3 (2d).
- Độ phân giải thiết bị (d_TB) chỉ điền cho 85/TB và 89/TB (theo D4.6) – các thiết bị khác PT.TB nhập.

### Danh sách nghiệm thu 2b (trên staging)
1. Menu **Công cụ dữ liệu** → *Chuyển bảng số hiệu chính* → xem tab **Cần xác nhận**: các cách hiểu ("1000C" → 100 °C, "2.000 g" → 2000 g, "0" → 0 mg, độ chính xác không có ± → ±) đúng ý PTN.
2. Đánh dấu xác nhận → **Áp dụng** → thông báo đã chuyển; chạy thử lại → 0 dòng sẽ chuyển.
3. *Nạp cấu hình D6.2* → bảng A (15 thiết bị TẮT) và bảng B (81 chỉ tiêu) đúng HD 16-02 lần 03 → Áp dụng → chạy thử lại → 0 chỉ tiêu mới, 0 cờ.
4. **Nhật ký hệ thống** có các dòng "Chuyển số (C1)…", "Nạp cấu hình D6.2…", "D6.4 – … TẮT yêu cầu kiểm tra giữa kỳ".
5. **Sao lưu** → tải bản chỉ dữ liệu → trong tệp có `equipment_check_items.json`, `reference_materials.json`.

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
