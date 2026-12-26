# Khớp đường dẫn Vault theo tổ tiên & NFC, bỏ fallback `/GoogleDrive/`

## Nguyên nhân gốc
Hàm `resolveTargetVaultPath` trong `electron/lib/ipc/gdriveHandlers.js`:
1. So sánh chuỗi đường dẫn thô bằng `startsWith` (không chuẩn hóa Unicode `NFC/NFD` và không tra ngược `parentId` / `driveId` của subscription).
2. Khi không khớp subscription, fallback cứng về `/GoogleDrive/...` thay vì `/GDrive/...`.

## Thiết kế đã chọn
Tách helper thuần `electron/lib/gdrive/vaultPathResolver.js` với thứ tự khớp ưu tiên:
1. **Khớp chính xác tệp** theo `sub.driveId === node.id`.
2. **Khớp thư mục tổ tiên theo `parentId`** (có chống vòng lặp bằng `Set`), ưu tiên tổ tiên gần nhất (sâu nhất). Khi đó dù tên thư mục đổi hoặc lệch Unicode `NFC`/`NFD`, đường dẫn Vault vẫn luôn chính xác theo subscription.
3. **Fallback khớp tiền tố `drivePath` chuẩn hóa NFC** (ưu tiên tiền tố dài nhất) nếu thiếu thông tin node cha trong cache.
4. **Fallback mặc định về `/GoogleDrive/...` chỉ dành cho tệp thực sự chưa subscribe** (chuẩn hóa dấu `/` lặp), để `_assertSubscriptionExists` trong `gdriveFileUploader.js` vẫn giữ nguyên cơ chế hủy upload khi người dùng gỡ subscription `/GDrive/...`.
