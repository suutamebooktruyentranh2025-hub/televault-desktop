# Hide / Show Shared Vaults in Sidebar — Design Spec

## Goal
Cho phép người dùng chủ động **ẩn / hiện** từng Shared Vault trong mục **Chia sẻ với tôi** ở thanh bên (`DriveSidebar`), lưu riêng theo từng tài khoản Telegram trên máy.

## Evaluated Approaches

### Approach A (Selected): Per-account `localStorage` + Sidebar Controls
- Lưu danh sách `chatId` đã ẩn theo tài khoản trong `localStorage` dưới key `televault_hidden_shared_vaults:<accountId>`.
- Logic thuần trong `src/utils/sharedVaultVisibility.js` (có unit test đầy đủ).
- Trên `DriveSidebar`:
  - Hover vào từng Shared Vault đang hiện sẽ thấy nút ẩn (`IconEyeOff`) có `TooltipButton`.
  - Khi có ít nhất 1 Shared Vault bị ẩn, hiển thị dòng thu gọn `Đã ẩn (N)` ngay dưới danh sách; bấm mở để xem các vault bị ẩn kèm nút hiện lại (`IconEye`) và nút `Hiện tất cả` (khi có ≥ 2 vault bị ẩn).
  - Nếu ẩn vault đang mở, tự chuyển sang vault đang hiện tiếp theo hoặc quay về `Kho của tôi`.
- **Trade-off**: Gọn, phản hồi tức thì, không tốn IPC/SQLite, không làm mất index hay quyền thành viên Telegram.

### Approach B (Rejected): Quản lý chỉ trong trang Settings
- Khó khám phá, bắt người dùng rời khỏi màn hình hiện tại mỗi lần muốn ẩn/hiện một vault.

### Approach C (Rejected): Thêm IPC backend + bảng SQLite
- Phức tạp hóa không cần thiết cho một tùy chọn hiển thị cục bộ phía UI.

## Edge Cases
- Chuyển đổi tài khoản Telegram: danh sách ẩn tự động reload theo `accountId`.
- Ẩn toàn bộ Shared Vault: mục `Chia sẻ với tôi` vẫn giữ lại để hiện nhóm `Đã ẩn (N)` cho phép khôi phục.
- Dữ liệu `localStorage` lỗi / hỏng JSON: fallback an toàn về `[]`.
- Tên vault dài: `truncate` + conditional truncation tooltip (`scrollWidth > clientWidth`).
