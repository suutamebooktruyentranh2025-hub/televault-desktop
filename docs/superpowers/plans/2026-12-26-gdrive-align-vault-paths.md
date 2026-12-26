# Kế hoạch triển khai sắp xếp lại tệp theo cấu trúc Google Drive

1. Thêm `gdriveCacheNodesListFiles()` trong `electron/lib/db/indexDb.js`.
2. Viết test `electron/lib/gdrive/__tests__/vaultPathAligner.test.js` (RED) rồi triển khai `electron/lib/gdrive/vaultPathAligner.js` (GREEN).
3. Đăng ký IPC `gdrive:alignVaultPaths` (+ `gdrive:alignProgress`) trong `electron/lib/ipc/gdriveHandlers.js` và mở API trong `electron/preload.js`.
4. Thêm key song ngữ `vi`/`en` trong `src/i18n/locales.js`.
5. Nối state/handler trong `src/screens/gdrive/useGDriveSyncState.js`, `index.jsx`, `GDriveSettingsDrawer.jsx`, và thêm card bảo trì trong `GDriveSettingsTab.jsx`.
6. Chạy `npm run test:all && npm run build` và kiểm tra parity `i18n`.
