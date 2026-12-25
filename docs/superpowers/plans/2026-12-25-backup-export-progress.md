# Kế hoạch triển khai tiến trình xuất bản sao lưu

1. **ZIP bất đồng bộ (`zipStore.js`)**: Viết test trước cho `createZipFromDirectoryAsync`, sau đó thay `crc32` bằng lookup table 256 phần tử và thêm `createZipFromDirectoryAsync` phát tiến trình `{ completed, total }`.
2. **Đóng gói sao lưu (`appBackup.js`)**: Viết test trước cho `createAppBackupArchive({ onProgress })` (cả hai nhánh `includeSessions: false` và `true`), sau đó thêm progress cho `copyIndexDb`, `copyDirectoryRecursiveAsync`, và các giai đoạn `copying_db` → `copying_vaults` → `copying_sessions` → `packing` → `done`.
3. **IPC & Preload**: Phát `backup:exportProgress` trong `sessionHandlers.js` (`preparing` sau khi chọn file và truyền `onProgress`), mở `backup.onExportProgress` trong `preload.js`.
4. **Formatter, i18n & UI**: Viết test trước cho `src/utils/backupProgress.js`, thêm các key song ngữ `vi`/`en` trong `src/i18n/locales.js`, và hiển thị thanh tiến trình inline trong `src/screens/SettingsScreen.jsx`.
5. **Review & Verification**: Rà soát `git diff`, kiểm tra edge cases, chạy `npm run test:all && npm run build` và đối chiếu song ngữ `i18n`.
