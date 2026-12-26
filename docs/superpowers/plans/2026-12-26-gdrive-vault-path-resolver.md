# Kế hoạch sửa `resolveTargetVaultPath`

1. Viết test đơn vị `electron/lib/gdrive/__tests__/vaultPathResolver.test.js` (RED) cho mọi nhánh: khớp file theo `driveId`, khớp tổ tiên theo `parentId`, tổ tiên gần nhất thắng, khớp tiền tố `drivePath` chuẩn NFC dài nhất, fallback `/GDrive/`, và chống vòng lặp `parentId`.
2. Tạo `electron/lib/gdrive/vaultPathResolver.js` (GREEN).
3. Cập nhật `electron/lib/ipc/gdriveHandlers.js` import helper và xóa bản inline.
4. Cập nhật `electron/lib/gdrive/gdriveFileUploader.js` cho phép `/GDrive/` song song `/GoogleDrive/`.
5. Cập nhật `electron/lib/gdrive/__tests__/gdriveCacheIpc.test.js` kỳ vọng `/GDrive/Unsubscribed.pdf`.
6. Rà soát `git diff` và chạy `npm run test:all && npm run build`.
