# Display Logged-In Telegram Account Username — Design Spec

## Goal
Hiển thị `@username` của tài khoản Telegram đang đăng nhập (và các tài khoản trong danh sách chuyển đổi) để người dùng dễ nhận biết đúng tài khoản, đặc biệt khi dùng nhiều tài khoản Telegram trên cùng một máy.

## Current State
- `electron/lib/telegram/telegramCoordinator.js` gọi `getMe` khi `authState === 'ready'`, nhưng chỉ trích xuất `{ name, phone, restrictionReason, isPremium }` — bỏ qua `username` / `usernames`.
- `electron/lib/auth/AccountManager.js` lưu thông tin tài khoản vào `accounts.json` bằng spread `{ ...existing, id: accountId, ...payload }`, nên `username` tự động được lưu và broadcast về renderer.
- `src/components/DriveSidebar.jsx` chỉ hiển thị `activeAccount.name` và trạng thái (`Sẵn sàng` / cảnh báo). Popover chuyển tài khoản chỉ hiển thị `acc.name`.
- `src/screens/SettingsScreen.jsx` chỉ hiển thị `account?.name` ở header pill và `account?.name` + `account?.phone` ở thẻ Tài khoản.

## Evaluated Approaches

### Approach A (Selected): TDLib `getMe` → `AccountManager` → Sidebar + Settings
- Trích xuất `username` qua helper thuần `extractTelegramUsername(me)` / `extractTelegramAccountInfo(me)` hỗ trợ cả chuẩn TDLib 1.8+ (`usernames.active_usernames`, `usernames.editable_username`) và chuẩn cũ (`username`).
- Lưu `username` vào `accounts.json` thông qua `onAccountInfo` sẵn có.
- Hiển thị `@username` tại 4 vị trí tự nhiên nhất:
  1. Dòng phụ của nút tài khoản ở cuối `DriveSidebar` (khi không có flood-wait hoặc restriction).
  2. Popover chuyển tài khoản trong `DriveSidebar`.
  3. Header pill trên `SettingsScreen`.
  4. Thẻ Tài khoản trong tab Account của `SettingsScreen`.
- **Trade-off**: Rất gọn, tận dụng hoàn toàn luồng `onAccountInfo` và `accounts.json` hiện có, không thêm IPC mới.

### Approach B (Rejected): Chỉ hiển thị trong tab Settings → Tài khoản
- Khả năng khám phá kém, buộc người dùng rời khỏi kho file mới kiểm tra được mình đang ở tài khoản nào.

### Approach C (Rejected): Thêm pill tài khoản trên `DriveTopBar`
- Trùng lặp với widget tài khoản ở `DriveSidebar` và làm chật thanh công cụ phía trên.

## Edge Cases & Rules
- **Tài khoản không có username**: Ở dòng phụ `DriveSidebar`, fallback về `t('telegramReady')`. Ở popover chuyển tài khoản và `SettingsScreen`, ẩn gọn dòng `@username`.
- **Người dùng gỡ username đã đặt trước đó**: `extractTelegramUsername(me)` trả về `''` (chuỗi rỗng, không phải `undefined`) để ghi đè `username` cũ trong `accounts.json`, tránh giữ dữ liệu stale.
- **Flood-wait / bị hạn chế**: Trong nút tài khoản `DriveSidebar`, thông báo khẩn cấp (`telegramWaiting`, `telegramRestricted`) được ưu tiên trên dòng 2 thay cho `@username`; `@username` vẫn hiện trong popover và Settings.
- **Username dài**: Dùng `truncate` kèm conditional truncation tooltip (`scrollWidth > clientWidth`) theo quy chuẩn UI.
- **Chuẩn hoá ký tự `@`**: Bỏ tiền tố `@` và khoảng trắng khi lưu (`'  @@alice  '` → `'alice'`), và thêm đúng một `@` khi hiển thị (`'@alice'`).
- **Đóng popover bằng Escape**: Bổ sung xử lý phím `Escape` trong `DriveSidebar`.
- **i18n**: Không hardcode chuỗi UI mới nào; tái sử dụng các key sẵn có (`telegramWaiting`, `telegramRestricted`, `telegramReady`, `defaultUserName`).
