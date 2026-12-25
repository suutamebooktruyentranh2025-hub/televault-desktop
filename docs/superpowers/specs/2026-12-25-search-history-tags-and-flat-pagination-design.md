# Lịch sử tìm kiếm kết hợp lọc theo thẻ & tối ưu phân trang cho "Toàn bộ tệp"

## Mục tiêu
1. Bổ sung dropdown **lịch sử tìm kiếm** giống Google Drive ngay dưới ô tìm kiếm trên `DriveTopBar.jsx`, tích hợp **lọc theo thẻ (tag)** cho cả tìm kiếm tệp (`vault:search`) lẫn tìm kiếm thư mục (`searchFolderPage`).
2. Giảm giật/lag khi mở chế độ **Toàn bộ tệp** (`browseScope === 'files'`) hoặc **Truyện** (`browseScope === 'stories'`) với ~22.000 mục.

## Thiết kế đã chọn
### 1. Lịch sử tìm kiếm & lọc theo thẻ trong `DriveTopBar`
- Utility thuần `src/utils/searchHistory.js` quản lý lịch sử trong `localStorage` (`televault:search_history`), tự động trim, bỏ trùng không phân biệt hoa/thường (đưa mục mới lên đầu), giới hạn `8` mục, lọc theo nội dung đang gõ.
- Dropdown chỉ mở khi focus/click vào ô tìm kiếm; đóng khi click ngoài, nhấn `Escape`, hoặc submit. Hỗ trợ `ArrowDown` / `ArrowUp` / `Enter`.
- **Phần Lọc theo thẻ**: hiển thị dạng lưới chip tự xuống dòng (`flex-wrap`, không cuộn ngang) khi có thẻ, dùng tông Soft Primary khi chọn. Khi có thẻ đang bật, hiển thị badge `{n} thẻ` nhỏ gọn bên trong thanh tìm kiếm.
- Khi bật thẻ trong lúc tìm kiếm:
  - Tìm **thư mục** (`foldersOnly = true`): lọc qua tham số `allowedFolders` của `searchFolderPage` (so khớp tiền tố chuẩn NFC).
  - Tìm **tệp** (`foldersOnly = false`): truyền mảng `tags` xuống `vault:search`.

### 2. Phân trang server-side cho chế độ phẳng & tối ưu sort `buildFiles`
- Helper thuần `shouldPaginateListing(viewMode, browseScope)` trong `src/utils/listingPagination.js`:
  - Luôn phân trang (`100` mục/trang) ở chế độ `list` mọi scope.
  - Luôn phân trang ở chế độ `grid` khi `browseScope` là `'files'` hoặc `'stories'` (trước đây Grid tắt phân trang nên đẩy toàn bộ 22k mục qua IPC và render DOM nặng).
  - Giữ nguyên không phân trang ở `grid` trong chế độ duyệt `'folders'` thông thường.
- Trong `electron/lib/ipc/vault/browseHandlers.js` (`buildFiles`): tính trước sort key (`mtime` timestamp hoặc `entryName`) một lần trước khi sort để tránh tạo lại `Date`/chuỗi hàng trăm nghìn lần trên 22k tệp.
