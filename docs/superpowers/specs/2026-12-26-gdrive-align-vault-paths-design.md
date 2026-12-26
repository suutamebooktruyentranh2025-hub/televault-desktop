# Sắp xếp lại tệp Vault theo cấu trúc Google Drive

## Mục tiêu
Cho phép người dùng tự động di chuyển các tệp đang nằm ngoài thư mục đồng bộ (như `/Others/`) vào đúng vị trí tương ứng bên trong thư mục `/GDrive/...` đã subscribe bằng cách cập nhật caption trực tiếp trên Telegram qua TDLib (không upload lại), đồng thời **giữ nguyên** tệp trùng lặp và tệp độc nhất không có trên Google Drive.

## Thiết kế đã chọn
1. **Hai pha an toàn (dry-run + token digest)**: tương tự `gdrive:repairPaths`.
   - Gọi `gdrive:alignVaultPaths()` không token: chỉ trả về `{ ok: true, token, count, skippedDuplicates }`.
   - Người dùng xác nhận hộp thoại trước khi gọi `gdrive:alignVaultPaths(token)` để thực thi.
2. **Quy tắc khớp an toàn (`electron/lib/gdrive/vaultPathAligner.js`)**:
   - Chỉ xét tệp không nằm trong Rác (`!isInTrash`) và chưa nằm trong bất kỳ thư mục subscription đang bật nào.
   - Ưu tiên khớp qua `gdrive_manifest` (`driveFileId` → node cache).
   - Nếu chưa có manifest: chỉ khớp khi tồn tại **duy nhất 1** node không nằm trong Rác trong `gdrive_cache_nodes` trùng cả **tên chuẩn hóa NFC (không phân biệt hoa/thường)** lẫn **kích thước từng byte**.
   - Chỉ chấp nhận đích thuộc subscription đang bật (bỏ qua fallback `/GoogleDrive/`).
   - **Bảo vệ trùng lặp**: nếu đường dẫn đích đã tồn tại hoặc SHA-256 của tệp đã có sẵn bên trong thư mục `/GDrive/...` đã subscribe → tăng `skippedDuplicates` và giữ nguyên.
3. **Thực thi qua TDLib & tiến trình trực tiếp**:
   - Gọi `vault.renameFile(messageId, toPath, { vaultPath: fromPath, sha256 })`, sau đó cập nhật `gdrive_manifest` với `vaultPath: toPath`.
   - Phát sự kiện `gdrive:alignProgress` (`{ completed, total }`) để hiển thị tiến trình trên nút bấm trong Cài đặt Google Drive.
