# Hiển thị tiến trình khi xuất bản sao lưu (Backup Export Progress)

## Mục tiêu
Giúp người dùng dễ nhận biết trạng thái và tiến độ thực tế khi xuất bản sao lưu TeleVault, đặc biệt với tài khoản có `index.db` lớn hoặc bật kèm phiên đăng nhập (`td/`).

## Thiết kế đã chọn
Dùng **bảng tiến trình inline ngay trong thẻ Sao lưu (Backup)** ở `SettingsScreen.jsx` kết hợp sự kiện IPC thời gian thực `backup:exportProgress`:
- Không chặn toàn màn hình bằng modal, dùng tông màu Soft Primary (`--gd-primary-light` / `--gd-primary`) đồng bộ với `CoverPrefetchProgressBar`.
- Hiển thị spinner mảnh, mô tả giai đoạn đang xử lý (đã i18n `vi`/`en`), bộ đếm tệp `(completed/total)` khi có, phần trăm `tabular-nums`, và thanh tiến trình có `role="progressbar"`.
- Nút xuất đổi nhãn sang `settingsBackupExporting` khi đang xuất (dùng `transition-colors`, `inline-flex items-center justify-center whitespace-nowrap`).

## Các giai đoạn tiến trình (`backup:exportProgress`)
1. `preparing` (5%) — phát ngay sau khi người dùng xác nhận đường dẫn lưu file (không phát khi hủy hộp thoại).
2. `copying_db` (10% → 40%) — sao lưu SQLite `index.db` bằng `source.backup(dest, { progress })` và làm sạch token khi `!includeSessions`.
3. `copying_vaults` (40% → 60%) — sao chép các cơ sở dữ liệu kho dùng chung (GDrive / Vault index) với `{ completed, total }`.
4. `copying_sessions` (60% → 75%, chỉ khi `includeSessions = true`) — sao chép bất đồng bộ từng file trong `td/` và file cấu hình API kèm nhường event loop (`setImmediate`).
5. `packing` (75% → 98%, hoặc 60% → 98% khi `!includeSessions`) — đóng gói ZIP bất đồng bộ bằng `createZipFromDirectoryAsync` với bảng tra `crc32` 256 phần tử và `{ completed, total }`.
6. `done` (100%) — phát ngay trước khi trả kết quả thành công.

Tất cả giá trị `percent` đều đơn điệu không giảm và được kẹp trong `[0, 100]`.
