# Mindmap Studio — Sơ đồ tư duy cá nhân

Ứng dụng sơ đồ tư duy (mindmap) dùng cá nhân, chạy hoàn toàn trong trình duyệt.
Dữ liệu lưu ngay trên thiết bị của bạn (localStorage), không cần tài khoản, dùng được offline sau lần mở đầu tiên.

**Dùng ngay:** https://drteemo1998.github.io/mindmap-studio/

## Tính năng

- Canvas vô hạn: kéo nền để di chuyển (có quán tính), cuộn/chụm hai ngón để phóng to, bản đồ thu nhỏ (minimap).
- Bố cục tự động hai phía hoặc một phía, chuyển động mượt khi thêm/xóa/thu gọn nhánh.
- Thêm ý con (`Tab`), ý ngang (`Enter`), sửa tại chỗ (nhấp đúp, hoặc `F2` rồi phím `3`), xóa (`Delete`), thu gọn (`Space`), điều hướng bằng phím mũi tên.
- **Bật/tắt thanh tùy chọn bằng phím `F2`** (phím `O` cũng dùng được) thay vì ấn chuột trái: `←`/`→` chọn, `Enter` xác nhận, phím `1`–`7` chọn nhanh; `I` mở bảng chi tiết, `V` dán văn bản, `T` kho chủ đề, `L` thư viện, `E` menu xuất, `F` vừa màn hình, `?` xem tất cả phím tắt.
- Kéo thả một ý lên ý khác để chuyển nhánh; kéo ra chỗ trống để đặt vị trí tự do.
- Nhiều sơ đồ trong thư viện, 6 mẫu sẵn: trống, kế hoạch dự án, học một chủ đề, brainstorm, SWOT, kế hoạch cá nhân.
- **Dán văn bản → tạo mindmap**: bấm **Từ văn bản** (hoặc dán thẳng Ctrl+V khi đang ở canvas), dán bài viết/ghi chú/dàn ý, xem trước cấu trúc rồi tạo sơ đồ; app tự nhận diện tiêu đề, ý chính theo đoạn văn hoặc dàn ý gạch đầu dòng, ý phụ từ các câu quan trọng. Có mức Gọn/Chi tiết và văn bản mẫu để thử. Xử lý ngay trên thiết bị, văn bản gốc được lưu vào ghi chú của ý trung tâm.
- **Kho 1.000 chủ đề** (20 nhóm × 50 chủ đề) trong Thư viện: tìm kiếm, lọc theo nhóm, chọn ngẫu nhiên, bấm một chủ đề để tạo ngay sơ đồ với nhánh gợi ý sẵn. Dữ liệu ở `topics.js`, danh sách đầy đủ ở `danh-sach-1000-chu-de.md`.
- Chi tiết từng ý: màu nhánh, biểu tượng, ghi chú, liên kết, đánh dấu hoàn thành.
- Tìm kiếm ý tưởng (`Ctrl K`), hoàn tác/làm lại (`Ctrl Z` / `Ctrl Shift Z`), nhân bản nhánh (`Ctrl D`).
- Xuất ảnh PNG chất lượng cao, SVG vector, Markdown dàn ý, JSON sao lưu; nhập lại JSON/Markdown.
- Giao diện sáng/tối, tối ưu điện thoại, cài được lên màn hình chính (PWA).

## Lưu ý dữ liệu

Sơ đồ nằm trong trình duyệt của thiết bị đang dùng. Khi đổi máy hoặc xóa dữ liệu trình duyệt,
hãy dùng **Xuất → JSON** (hoặc **Thư viện → Xuất tất cả**) để sao lưu và nhập lại ở máy mới.

## Công nghệ

HTML/CSS/JavaScript thuần trong một file `index.html`, không thư viện ngoài, không máy chủ.
Triển khai bằng GitHub Pages.
