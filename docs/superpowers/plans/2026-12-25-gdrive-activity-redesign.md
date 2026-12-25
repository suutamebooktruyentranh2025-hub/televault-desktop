# Kế hoạch triển khai thiết kế lại tab Hoạt động

1. **Helper thuần (`gdriveActivityView.js`)**: Viết test RED trước trong `src/utils/__tests__/gdriveActivityView.test.js`, sau đó triển khai `getFileExtensionBadge`, `classifyQueueItemStage`, `summarizeQueueTelemetry`, `filterActivityItems`.
2. **i18n (`src/i18n/locales.js`)**: Thêm đầy đủ key song ngữ đối xứng `vi` và `en`.
3. **Queue UI**: Thiết kế lại `GDriveQueueRow.jsx` (badge định dạng, pipeline 2 chặng, mật độ Thoáng/Gọn) và `GDriveQueueTab.jsx` (lọc theo chặng & tìm kiếm).
4. **Errors & History UI**: Làm sạch `GDriveErrorsTab.jsx` và `GDriveHistoryTab.jsx` với badge định dạng, tìm kiếm, mật độ và pill trạng thái.
5. **Activity Container (`src/screens/gdrive/index.jsx`)**: Thêm telemetry pills, công tắc mật độ, thanh tìm kiếm/lọc theo chặng, và thanh chọn hàng loạt ngữ cảnh.
6. **Review & Verification**: Rà soát `git diff`, kiểm tra `i18n` parity, chạy `npm run test:all && npm run build`.
