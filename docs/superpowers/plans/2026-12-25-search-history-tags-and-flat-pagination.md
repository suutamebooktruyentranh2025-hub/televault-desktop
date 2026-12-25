# Kế hoạch triển khai lịch sử tìm kiếm, lọc thẻ & phân trang toàn bộ tệp

1. **Search history helper (`searchHistory.js`)**: Viết test RED trước, sau đó triển khai `addSearchHistory`, `removeSearchHistoryItem`, `filterSearchHistory`, `loadSearchHistory`, `saveSearchHistory`.
2. **Tag-filtered folder search & flat pagination helper**: Viết test cho `allowedFolders` trong `vaultFolderSearch.test.js` và `listingPagination.test.js`; triển khai `searchFolderPage` và `shouldPaginateListing`.
3. **Wire pagination & fast sort**: Áp dụng `shouldPaginateListing` trong `useVault.js` và `BrowserScreen.jsx`; tính trước sort key trong `buildFiles` (`browseHandlers.js`).
4. **Search History + Tag Filter UI**: Cập nhật `useVaultNavigation.js`, `VaultShell.jsx`, `DriveTopBar.jsx` và thêm key song ngữ `vi`/`en` trong `locales.js`.
5. **Review & Verification**: Rà soát `git diff`, chạy `npm run test:all && npm run build`, và kiểm tra parity `i18n`.
