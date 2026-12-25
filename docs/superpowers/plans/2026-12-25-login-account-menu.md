# Bỏ mục chuyển tài khoản khi đăng nhập

1. Dùng Chrome với dữ liệu giả lập nhiều tài khoản và xác nhận kiểm thử phát hiện danh sách cũ.
2. Gỡ SettingsSelect và các props riêng cho đăng nhập. Giữ nguyên callback của VaultShell.
3. Kiểm tra đăng nhập, hủy thêm tài khoản và menu kho. Rà soát diff, chạy kiểm thử và build.
