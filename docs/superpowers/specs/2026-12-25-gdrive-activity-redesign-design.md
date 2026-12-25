# Thiết kế lại tab Hoạt động (Google Drive → Telegram)

## Mục tiêu
Áp dụng bố cục hiện đại từ prototype `gdrive-activity-redesign.html` vào màn hình **Google Drive → Hoạt động** của TeleVault Desktop để người dùng dễ quét nhanh hàng nghìn tệp đang đồng bộ.

## Thiết kế đã chọn
1. **Header gọn kèm Telemetry & Mật độ hiển thị**:
   - Giữ sub-tab Soft Primary: `Hàng đợi`, `Lỗi`, `Lịch sử` kèm badge đếm `tabular-nums`.
   - Khi đang ở `Hàng đợi` và có tệp chạy thật: hiển thị pill tốc độ tổng (`↓ ...`), số tệp đang chạy và số bot đang hoạt động.
   - Thêm công tắc mật độ **Thoáng / Gọn** (lưu `localStorage` tại `televault_gdrive_activity_density`).
2. **Thanh điều khiển ngữ cảnh (Search + Filter vs Bulk Selection)**:
   - Khi chưa chọn mục nào: hiện ô tìm kiếm theo tên/đường dẫn và (ở tab `Hàng đợi`) các pill lọc theo chặng (`Tất cả`, `Đang tải Drive`, `Đang đẩy Telegram`, `Đang chờ`).
   - Khi tick chọn ≥ 1 dòng: tự chuyển sang thanh thao tác hàng loạt Soft Primary (`Đã chọn N mục`, `Bỏ chọn`, `Thử lại đã chọn` ở tab Lỗi, `Xóa mục đã chọn`).
3. **Pipeline 2 chặng (`Drive → Telegram`) & Badge định dạng**:
   - Badge phần mở rộng tệp dịu màu (`ZIP`, `CBZ`, `MOBI`, `PDF`, `EPUB`, `FILE`) giúp phân biệt loại tệp tức thì.
   - Dòng đang tải Drive: làm nổi bật thanh xanh dương kèm `% · tốc độ`, chặng Telegram thu gọn thành 1 dòng chờ nhẹ.
   - Dòng đang đẩy Telegram: gom chặng Drive thành `✓ Drive đã xong` + pill bot (`@bot`), bên dưới là thanh tiến trình xanh lá.
   - Dòng đang chờ: hiện pill trạng thái tinh gọn thay vì 2 thanh tiến trình trống.
4. **Đồng bộ tab Lỗi & Lịch sử**:
   - Dùng chung badge định dạng, ô tìm kiếm, mật độ Thoáng/Gọn, pill trạng thái sạch thay cho emoji thô, và `e.stopPropagation()` trên nút hành động.
