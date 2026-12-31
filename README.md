# Phần mềm quản lý thiết bị phòng thử nghiệm

Ứng dụng web quản lý thiết bị phòng thử nghiệm, có các phân hệ phục vụ yêu cầu về thiết bị của ISO/IEC 17025:

| Phân hệ | Chức năng |
|---|---|
| **Hồ sơ thiết bị** | Lý lịch thiết bị (mã, model, serial, hãng, vị trí, người phụ trách, phạm vi đo, độ chính xác…), tài liệu đính kèm, **mã QR + in tem**, xuất Excel (CSV) |
| **Hiệu chuẩn / kiểm định** | Ghi nhận kết quả, số tem, ngày cấp GCN, **bảng số hiệu chính** (dán từ Excel), tự đánh giá Đạt/Không đạt, Trưởng phòng phê duyệt, in QF 16-06; Không đạt → tự lập phiếu báo hư |
| **Kiểm tra thiết bị** | Kiểm tra giữa kỳ / hằng ngày theo mẫu phiếu QF 16-09…16-20, nhập nhanh trên điện thoại sau khi quét QR, tự so giới hạn, in bảng tháng; kế hoạch năm QF 16-05 |
| **Bảo trì & sự cố** | Bảo trì nội bộ / bên ngoài, kế hoạch năm QF 16-02 (N/B), tổng hợp QF 16-02-1; phiếu báo hư QF 16-07 (đánh giá ảnh hưởng, số NC); phiếu sửa chữa QF 16-08; chỉ Trưởng phòng được đưa thiết bị trở lại sử dụng khi đã có kết quả kiểm tra / hiệu chuẩn Đạt |
| **Danh mục** | Chuẩn hoá Loại thiết bị / Vị trí / Bộ phận; đổi tên, gộp giá trị trùng (cập nhật mọi thiết bị) |
| **Sổ theo dõi thiết bị (QF 16-03)** | Tự tổng hợp hiệu chuẩn / kiểm định, kiểm tra, bảo trì, sửa chữa theo ngày; in đúng biểu mẫu (trang bìa + trang ghi chép khổ ngang). Nhật ký sử dụng (Bắt đầu / Kết thúc sử dụng) bật hoặc tắt ở trang Cấu hình |
| **Tổng quan** | Bảng chỉ số và danh sách cảnh báo |
| **Môi trường (TT 14, QF 14-01)** | Nhập nhiệt độ, độ ẩm trên điện thoại, tự cộng số hiệu chính và đánh giá có tính U; cảnh báo, biểu đồ, thống kê, in và xuất Excel QF 14-01 |
| **Người dùng & nhật ký hệ thống** | 4 vai trò, lưu vết mọi thao tác |

**Vai trò**

- **Quản trị viên**: toàn quyền, quản lý tài khoản, xoá thiết bị.
- **Quản lý thiết bị**: thêm/sửa thiết bị, hiệu chuẩn, bảo trì, xử lý sự cố, tài liệu.
- **Trưởng phòng / Người phê duyệt**: xem toàn bộ, phê duyệt đánh giá hiệu chuẩn, đưa thiết bị trở lại sử dụng, phê duyệt kế hoạch năm.
- **Kiểm nghiệm viên**: xem hồ sơ, ghi kết quả kiểm tra, số liệu môi trường, nhật ký sử dụng, báo hư.
- **PT.KT, PT.CL**: ô tích thêm trên từng tài khoản, nhận thông báo môi trường; PT.KT xem xét QF 14-01 hằng tháng.

**Nâng cấp dữ liệu:** khi khởi động, ứng dụng tự chạy các bước chuyển đổi một lần (`src/migrations.js`, đánh dấu trong bảng `settings`) – ví dụ tách các dòng “Nhãn: giá trị” trong Ghi chú sang trường mới, chuyển cột Hãng/Xuất xứ sang Nước sản xuất. Dữ liệu cũ được giữ nguyên.

**Công nghệ:** Node.js 20+, Express 5, EJS, PostgreSQL (Neon). Không cần bước build.

---

## 1. Chạy thử trên máy

```powershell
npm install
copy .env.example .env      # rồi điền ADMIN_PASSWORD, SESSION_SECRET
npm run seed:demo           # (tuỳ chọn) tạo dữ liệu mẫu
npm run dev
```

Mở <http://localhost:3000> và đăng nhập bằng `ADMIN_USERNAME` / `ADMIN_PASSWORD` trong `.env`.
Khi `DATABASE_URL` để trống, ứng dụng dùng **PGlite** (PostgreSQL chạy ngay trong Node, dữ liệu lưu ở `data/pglite`), nên không cần cài PostgreSQL.

---

## 2. Đưa mã nguồn lên GitHub

1. Tạo repository mới (nên để **Private**) trên <https://github.com/new>. Không tick README hay .gitignore.
2. Trong thư mục dự án:

```powershell
git remote add origin https://github.com/<tai-khoan>/<ten-repo>.git
git branch -M main
git push -u origin main
```

> File `.env` và thư mục `data/` đã nằm trong `.gitignore`, nên mật khẩu và dữ liệu cục bộ không bị đẩy lên GitHub.

---

## 3. Tạo CSDL miễn phí trên Neon

1. Đăng ký tại <https://neon.tech> (gói **Free**).
2. **Create project**, region nên chọn **AWS Asia Pacific (Singapore)**.
3. Mở **Connection Details** và sao chép chuỗi kết nối, dạng:
   `postgresql://user:password@ep-xxxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`

Không cần tạo bảng. Ứng dụng tự tạo bảng ở lần chạy đầu tiên.

---

## 4. Deploy miễn phí lên Render

1. Đăng ký <https://render.com> bằng tài khoản GitHub.
2. **New → Blueprint**, chọn repository vừa đẩy lên. Render đọc file `render.yaml` và tạo sẵn web service.
3. Điền các biến môi trường Render yêu cầu:
   - `DATABASE_URL`: chuỗi kết nối Neon ở bước 3.
   - `ADMIN_PASSWORD`: mật khẩu tài khoản `admin` (tối thiểu 8 ký tự).
   - `ORG_NAME`: tên đơn vị, hiển thị trên giao diện và tem QR.
   - `SESSION_SECRET`: Render tự sinh.
4. Bấm **Apply**. Sau 2–3 phút, website chạy tại `https://<ten-service>.onrender.com`.
5. Đăng nhập bằng `admin` và mật khẩu vừa đặt. Vào **Người dùng** để tạo tài khoản cho nhân viên.

Mỗi lần `git push` lên nhánh `main`, Render tự deploy lại.

### Giới hạn của gói miễn phí

| | Giới hạn | Ảnh hưởng |
|---|---|---|
| Render Free | Service "ngủ" sau 15 phút không có truy cập | Lần mở đầu tiên sau đó chờ khoảng 30–60 giây |
| Render Free | 750 giờ chạy mỗi tháng | Đủ cho 1 service chạy cả tháng |
| Neon Free | 0,5 GB dung lượng | Đủ cho hàng nghìn thiết bị. Tệp đính kèm lưu trong CSDL, nên hạn chế tải ảnh lớn (giới hạn 10 MB/tệp) |

Để dùng ổn định lâu dài, có thể nâng Render lên gói Starter, hoặc chuyển sang Hostinger (Business/VPS) mà **không cần sửa code**: chỉ cần chạy `npm start` với cùng các biến môi trường.

---

## 5. Biến môi trường

| Biến | Bắt buộc | Mô tả |
|---|---|---|
| `DATABASE_URL` | Có (production) | Chuỗi kết nối PostgreSQL / Neon |
| `SESSION_SECRET` | Có (production) | Chuỗi bí mật ngẫu nhiên để ký cookie |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | Lần đầu | Tạo tài khoản quản trị khi CSDL chưa có quản trị viên |
| `APP_NAME`, `ORG_NAME` | Không | Tên hiển thị |
| `ALERT_DAYS` | Không | Số ngày cảnh báo trước hạn (mặc định 30) |
| `BASE_URL` | Không | URL công khai, dùng để tạo mã QR (mặc định lấy theo tên miền đang truy cập) |
| `APP_TIMEZONE` | Không | Mặc định `Asia/Ho_Chi_Minh` |
| `BACKUP_EVERY_DAYS`, `BACKUP_KEEP` | Không | Chu kỳ sao lưu tự động (mặc định 7 ngày) và số bản giữ lại (mặc định 4) |
| `BACKUP_AUTO_MAX_FILES_MB` | Không | Bản tự động kèm tệp đính kèm nếu tổng tệp ≤ giá trị này (mặc định 25 MB) |
| `RESTORE_MAX_MB` | Không | Dung lượng tối đa tệp sao lưu khi khôi phục (mặc định 150 MB) |
| `STORAGE_LIMIT_MB` | Không | Dung lượng gói CSDL đang dùng (mặc định 512 = Neon miễn phí). Từ 80 % cảnh báo, từ 95 % chặn tải tệp mới |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Không | Bật lưu tệp đính kèm trên Google Drive (OAuth client loại Web application, redirect URI `<BASE_URL>/settings/gdrive/callback`). Sau đó quản trị viên bấm **Cấu hình → Kết nối Google Drive** |
| `CRON_SECRET` | Không | Khoá (≥ 16 ký tự) cho lịch gửi email tuần; phải giống secret `CRON_SECRET` trong GitHub Actions |

### Email nhắc việc (F2)

1. Google Cloud: bật **Gmail API** trong cùng dự án đang dùng cho Drive (dùng lại OAuth client và địa chỉ chuyển hướng cũ).
2. Render: khai báo `CRON_SECRET`. GitHub: Settings → Secrets and variables → Actions → thêm secret `CRON_SECRET` cùng giá trị.
3. Phần mềm: **Cấu hình → Email nhắc việc** → nhập người nhận → **Kết nối Gmail** (chỉ xin quyền gửi thư) → **Gửi thử**.

Lịch nằm ở `.github/workflows/weekly-email.yml` (chỉ chạy trên nhánh `main`). GitHub tự tắt lịch của kho công khai sau 60 ngày không có commit; khi đó máy chủ vẫn tự gửi vào thứ Hai / thứ Ba sau 8 giờ nếu đang thức. Mỗi tuần chỉ gửi một lần.

### Lưu trữ và sao lưu

- Toàn bộ dữ liệu **và tệp đính kèm** nằm trong PostgreSQL (Neon), không nằm trên ổ đĩa của Render → deploy lại / khởi động lại không mất dữ liệu.
- Gói Neon miễn phí chỉ khoảng 0,5 GB: trang **Sao lưu dữ liệu** hiện dung lượng đã dùng (CSDL, tệp đính kèm, bản sao lưu trên máy chủ). Ảnh chụp được trình duyệt tự thu nhỏ (≤ 1600 px) trước khi tải lên; bản sao lưu tự động không kèm tệp khi CSDL đã dùng trên 80 %.
- **Lưu tệp trên Google Drive** (khuyên dùng): khai báo 2 biến GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET rồi kết nối ở trang Cấu hình bằng tài khoản Google riêng của phần mềm. Tệp mới lưu vào thư mục “QLTB-PTN – Tệp đính kèm” (phạm vi `drive.file`: phần mềm chỉ thấy tệp do nó tạo); nút “Chuyển … tệp sang Drive” chuyển dần tệp cũ. Xoá tệp trong phần mềm → tệp vào Thùng rác Drive. Bản sao lưu tải về máy vẫn gồm đủ tệp; bản lưu trên máy chủ chỉ kèm tệp còn nằm trong CSDL.
- **Sao lưu dữ liệu** (menu của Quản trị viên): tải về 1 tệp `.zip` (dữ liệu JSON + tệp đính kèm), khôi phục từ tệp `.zip`. Trước khi khôi phục, hệ thống tự lưu bản "Trước khi khôi phục".
- Sao lưu tự động hằng tuần, giữ 4 bản gần nhất trên máy chủ. Các bản này nằm trong cùng CSDL nên **vẫn cần tải bản sao lưu về máy định kỳ** (khuyến nghị hằng tháng) để phòng sự cố tài khoản Neon.
- Gói miễn phí của Render "ngủ" sau 15 phút không truy cập (lần mở đầu chờ ~50 giây). Để giữ thức: tạo giám sát miễn phí trên [UptimeRobot](https://uptimerobot.com) gọi `https://<tên-ứng-dụng>.onrender.com/healthz` mỗi 5 phút, hoặc nâng gói Starter.

### Tem QR

Tem QR mã hoá đường dẫn cố định `/q/<mã định danh>` – không đổi khi sửa mã thiết bị hay khôi phục CSDL. Quét QR khi chưa đăng nhập sẽ mở trang tra cứu nhanh (chỉ đọc); Quản trị viên bật/tắt và chọn thông tin hiển thị ở menu **Cấu hình**.

---

## 6. Cấu trúc thư mục

```
db/schema.sql        Cấu trúc CSDL (tự chạy khi khởi động)
src/server.js        Khởi tạo Express, bảo mật, phiên đăng nhập
src/db.js            Kết nối PostgreSQL / PGlite
src/middleware.js    Phân quyền, CSRF, session store, nhật ký hệ thống
src/routes/          equipment, calibrations, maintenance, usage, users, dashboard, auth
views/               Giao diện EJS
public/              CSS, JS, favicon
render.yaml          Cấu hình deploy Render
```

## 7. Bảo mật

- Mật khẩu băm bằng bcrypt. Đăng nhập bị giới hạn 10 lần sai trong 15 phút.
- Mọi biểu mẫu có token chống CSRF. Cookie phiên là `HttpOnly`, `SameSite=Lax` và `Secure` khi chạy production.
- Helmet + Content-Security-Policy, không dùng script inline.
- Mọi thao tác thêm / sửa / xoá được lưu trong **Nhật ký hệ thống**.
