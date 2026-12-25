# Kế hoạch sửa ảnh bìa

1. Tái hiện bằng kiểm thử danh sách hai kho, tải đồng thời, ảnh đổi phiên bản và thư mục trùng tên.
2. Tách khóa danh sách và kiểm tra kho ở IPC. Ngừng hủy tải TDLib theo file ID.
3. Truyền phiên bản ảnh từ SQLite tới giao diện, cache và prefetch. Kiểm tra bản đồng bộ trước khi dùng lại.
4. Thay truy vấn theo đường dẫn bằng cây ID. Chạy kiểm thử và build.
5. Review độc lập, sửa phát hiện quan trọng, chạy lại npm run test:all, npm run build và kiểm tra Git.
