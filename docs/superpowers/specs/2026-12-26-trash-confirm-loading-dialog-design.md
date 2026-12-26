# Hộp thoại xác nhận & khóa màn hình kèm loading khi chuyển vào Thùng rác

## Mục tiêu
Khi người dùng di chuyển tệp hoặc thư mục vào Thùng rác (từ menu chuột phải, nút xóa từng dòng, hoặc thanh chọn nhiều mục), hiển thị **hộp thoại xác nhận**; khi bấm xác nhận:
- **Hiển thị loading + tiến trình trực tiếp ngay trong hộp thoại** (`done/total (%)` hoặc thanh loading khi chưa biết tổng).
- **Khóa toàn bộ thao tác trên màn hình** (chặn click ra ngoài backdrop, chặn nhấn `Escape`, vô hiệu hóa nút Hủy và Xác nhận) cho đến khi thao tác kết thúc.

## Thiết kế đã chọn
1. **Helper thuần `src/utils/trashConfirm.js`**:
   - Xây dựng nội dung xác nhận chuẩn i18n cho 3 trường hợp: 1 tệp, 1 thư mục (kèm tên rút từ path nếu thiếu `itemName`), hoặc nhiều mục (`{n}`).
2. **Mở rộng `ConfirmDialog` & `DialogContext.confirm(message, options)`** (tương thích ngược 100%):
   - Hỗ trợ `title`, `confirmLabel`, `busyLabel`, `onConfirm` bất đồng bộ và `subscribeProgress`.
   - Khi `busy === true`: backdrop & `Escape` bị vô hiệu hóa, nút xác nhận hiển thị spinner + nhãn đang xử lý, kèm thanh tiến trình ngay trong dialog.
3. **Tích hợp vào `moveToTrash` (`src/hooks/vault/useVaultActions.js`)**:
   - Bao phủ cả 3 đường: `handleTrashFile`, `handleTrashFolder`, `handleTrashSelected`.
   - Khi thành công: đóng dialog và hiện toast `trashSuccess`. Khi lỗi: đóng dialog và hiện `alert` chi tiết lỗi.
