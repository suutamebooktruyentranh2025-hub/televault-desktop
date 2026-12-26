# Kế hoạch triển khai dialog xác nhận & loading khi chuyển vào Thùng rác

1. Viết test `src/utils/__tests__/trashConfirm.test.js` (RED) rồi triển khai `src/utils/trashConfirm.js` (GREEN).
2. Thêm 4 key song ngữ `vi`/`en` trong `src/i18n/locales.js` (`trashConfirmTitle`, `trashConfirmFile`, `trashConfirmFolder`, `trashConfirmMultiple`).
3. Nâng cấp `src/components/ConfirmDialog.jsx` và `src/context/DialogContext.jsx` hỗ trợ `onConfirm` async, `busy`, `progress`, và khóa màn hình.
4. Cập nhật `moveToTrash`, `handleTrashFile`, `handleTrashFolder`, `handleTrashSelected` trong `src/hooks/vault/useVaultActions.js`.
5. Chạy `npm run test:all && npm run build` và kiểm tra parity `i18n`.
