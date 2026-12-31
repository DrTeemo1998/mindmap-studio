# Mindmap Studio — Sơ đồ tư duy cá nhân

Ứng dụng sơ đồ tư duy (mindmap) dùng cá nhân, chạy hoàn toàn trong trình duyệt.
Dữ liệu lưu ngay trên thiết bị của bạn (localStorage), không cần tài khoản, dùng được offline sau lần mở đầu tiên.

**Dùng ngay:** https://drteemo1998.github.io/mindmap-studio/

## Tính năng

- Canvas vô hạn: kéo nền để di chuyển (có quán tính), cuộn/chụm hai ngón để phóng to, bản đồ thu nhỏ (minimap).
- Bố cục tự động hai phía hoặc một phía, chuyển động mượt khi thêm/xóa/thu gọn nhánh.
- Thêm ý con (`Tab`), ý ngang (`Enter`), sửa tại chỗ (nhấp đúp, hoặc `F2` rồi phím `3`), xóa (`Delete`), thu gọn (`Space`), điều hướng bằng phím mũi tên.
- **Thanh tùy chọn chỉ hiện khi ấn `F2`** (ấn `F2` lần nữa hoặc `Esc` để ẩn; chuột trái/right-click không làm hiện option): `←`/`→` chọn, `Enter` xác nhận, phím `1`–`7` chọn nhanh (`5` mở bảng chi tiết); `V` dán văn bản, `T` kho chủ đề, `L` thư viện, `E` menu xuất, `F` vừa màn hình, `?` xem tất cả phím tắt.
- **Quét vùng chọn nhiều đối tượng**: giữ `Shift` rồi kéo chuột quanh các ý (hoặc bật nút quét vùng ở góc dưới trái, tiện cho cảm ứng), `Ctrl`+click để thêm/bỏ từng ý, `Ctrl+A` chọn tất cả ý đang hiện. Nhóm đã chọn có thể kéo di chuyển cùng nhau, nhân bản, thu gọn/mở, xóa, đổi màu/biểu tượng/đánh dấu hoàn thành hàng loạt; `Esc` bỏ chọn nhiều.
- **Kéo giãn / phóng to / thu nhỏ từng ô tùy ý**: chọn một ô rồi kéo 8 ô vuông to quanh shape (hiện rõ khi chọn hoặc di chuột lên ô) (góc đổi cả rộng lẫn cao, cạnh đổi một chiều), có nhãn kích thước px khi kéo; nhấp đúp một chấm để về tự động. Kích thước được lưu theo từng ô, áp dụng cho cả nhóm khi đang chọn nhiều ô, và giữ nguyên khi xuất PNG/SVG/PowerPoint/HTML. Trong bảng chi tiết (`F2` rồi `5`) có ô nhập rộng × cao chính xác, nút Auto và thanh trượt cỡ chữ 70–180%.
- Kéo thả một ý lên ý khác để chuyển nhánh; kéo ra chỗ trống để đặt vị trí tự do.
- Nhiều sơ đồ trong thư viện, 14 mẫu sẵn: trống, kế hoạch dự án, học một chủ đề, brainstorm, SWOT, kế hoạch cá nhân, kế hoạch tuần, ra quyết định, giải quyết vấn đề, đọc sách, thuyết trình, du lịch, kinh doanh nhỏ, học ngoại ngữ.
- **Dán văn bản → tạo mindmap**: bấm **Từ văn bản** (hoặc dán thẳng Ctrl+V khi đang ở canvas), dán bài viết/ghi chú/dàn ý, xem trước cấu trúc rồi tạo sơ đồ; app tự nhận diện tiêu đề, ý chính theo đoạn văn hoặc dàn ý gạch đầu dòng, ý phụ từ các câu quan trọng. Có mức Gọn/Chi tiết và văn bản mẫu để thử. Xử lý ngay trên thiết bị, văn bản gốc được lưu vào ghi chú của ý trung tâm.
- **Kho 2.000 chủ đề** (40 nhóm × 50 chủ đề) trong Thư viện: tìm kiếm, lọc theo nhóm, chọn ngẫu nhiên, bấm một chủ đề để tạo ngay sơ đồ với nhánh gợi ý sẵn. Dữ liệu ở `topics.js`, danh sách đầy đủ ở `danh-sach-1000-chu-de.md`.
- **16 phong cách mindmap** (nút 🎨 Phong cách hoặc phím `P`): Hiện đại tím hồng, Đại dương, Rừng xanh, Hoàng hôn, Kẹo ngọt pastel, Doanh nghiệp, Tối giản trắng, Giấy cổ điển, Cam năng lượng, Lavender, Mùa xuân, Mùa thu, Neon đêm, Nửa đêm, Cà phê, Cầu vồng — đổi màu nhánh, nền, bo góc, độ dày đường nối; lưu riêng cho từng sơ đồ, có nút phong cách ngẫu nhiên.
- Chi tiết từng ý: màu nhánh, biểu tượng, ghi chú, liên kết, đánh dấu hoàn thành.
- Tìm kiếm ý tưởng (`Ctrl K`), hoàn tác/làm lại (`Ctrl Z` / `Ctrl Shift Z`), nhân bản nhánh (`Ctrl D`).
- Xuất ảnh PNG chất lượng cao, SVG vector, Markdown dàn ý, JSON sao lưu; nhập lại JSON/Markdown.
- Xuất **Office có thu gọn / mở rộng**: Word (`.docx`) theo cấp tiêu đề Heading 1–6 (bấm mũi tên ở tiêu đề hoặc dùng Navigation Pane để thu gọn nhánh) và Excel (`.xlsx`) theo nhóm dòng outline (bấm nút `−` / `+` ở lề trái), kèm cột ghi chú và liên kết; PowerPoint (`.pptx`) chứa ảnh mindmap PNG trong suốt (không nền) trên slide 16:9 để đặt lên mẫu slide của bạn. Cũng có xuất riêng ảnh PNG trong suốt.
- Xuất **Web HTML (`.html`) tự chứa** để gửi cho người khác xem: một file duy nhất, không cần máy chủ hay cài app; người nhận mở bằng trình duyệt là xem được sơ đồ tương tác (kéo di chuyển, cuộn/chụm phóng to, thu gọn/mở nhánh, tìm kiếm, xem ghi chú/liên kết, tải JSON để nhập lại).
- Giao diện sáng/tối, tối ưu điện thoại, cài được lên màn hình chính (PWA).

## Lưu ý dữ liệu

Sơ đồ nằm trong trình duyệt của thiết bị đang dùng. Khi đổi máy hoặc xóa dữ liệu trình duyệt,
hãy dùng **Xuất → JSON** (hoặc **Thư viện → Xuất tất cả**) để sao lưu và nhập lại ở máy mới.

## Công nghệ

HTML/CSS/JavaScript thuần trong một file `index.html`, không thư viện ngoài, không máy chủ.
Triển khai bằng GitHub Pages.


## Tài khoản, đăng nhập / đăng xuất và quyền admin

Bản riêng trên Render có trang đăng nhập riêng (`/login`), nút tài khoản trên thanh công cụ để **đăng xuất**, và phân quyền:

- **Admin** (tài khoản chủ sở hữu, biến môi trường `MINDMAP_ADMIN_USERNAME` / `MINDMAP_ADMIN_PASSWORD`, hoặc biến cũ `MINDMAP_USERNAME` / `MINDMAP_PASSWORD`): toàn quyền, gồm nơi **Quản lý tài khoản** trong menu tài khoản.
- **Người dùng**: dùng app và xuất ảnh tổng thể; chỉ khi admin cấp thêm quyền `export-data` mới xuất được Word/Excel/Markdown/JSON và nhập dữ liệu.

Admin cấp tài khoản mới trong **Quản lý tài khoản**: nhập tên đăng nhập, mật khẩu, chọn quyền, bấm tạo cấu hình (mật khẩu đã mã hóa), dán vào biến môi trường `MINDMAP_USERS` trên Render (mảng JSON) rồi triển khai lại. Thu hồi quyền bằng cách xóa tài khoản khỏi biến đó và triển khai lại. Phiên đăng nhập giữ 7 ngày, đăng xuất hủy phiên ngay.


### Đăng ký / đăng nhập bằng Gmail và mã code

Trang đăng nhập có thêm: nút **Đăng nhập / đăng ký bằng Gmail**, thẻ **Code Gmail** và thẻ **Code điện thoại** (đăng ký lần đầu bằng Gmail/code tự tạo tài khoản người dùng; Gmail/số điện thoại của admin được toàn quyền). Tính năng chạy qua Supabase Auth để tài khoản đăng ký được lưu bền. Kích hoạt bằng biến môi trường trên Render: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `MINDMAP_ADMIN_EMAIL` (và tùy chọn `MINDMAP_ADMIN_PHONE`). Trong Supabase cần bật Email provider (OTP), Google provider (kèm OAuth Client ID/Secret của Google Cloud, redirect về Supabase callback), và Phone provider kèm nhà cung cấp SMS (Twilio…) nếu muốn gửi code về số điện thoại — SMS thường tốn phí theo tin. Chưa cấu hình thì các nút Gmail/code hiện mờ kèm thông báo chờ admin kích hoạt, đăng nhập tài khoản/mật khẩu vẫn dùng bình thường.


### Cấp / thu hồi tài khoản ngay trong app

Admin điền tên đăng nhập, mật khẩu, quyền rồi bấm **Cấp tài khoản ngay**; máy chủ tự cập nhật biến `MINDMAP_USERS` và triển khai lại qua Render API, không cần thao tác thủ công trên Render. Nút **Thu hồi** cạnh tài khoản được cấp cũng tự động tương tự. Cần biến môi trường `RENDER_API_KEY` và `RENDER_SERVICE_ID` trên dịch vụ. Nếu chưa có khóa, app quay về cách tạo cấu hình để dán thủ công.
