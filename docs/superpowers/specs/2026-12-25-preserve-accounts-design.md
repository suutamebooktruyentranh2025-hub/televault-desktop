# Giữ dữ liệu tài khoản TeleVault

Gỡ thao tác xóa tài khoản ở thanh bên, Cài đặt và thao tác xóa dữ liệu ứng dụng ở màn hình đăng nhập. Loại bỏ cả lệnh Electron, API preload, callback và nhãn liên quan để các cửa sổ không thể gọi lại hai chức năng này.

Cả hai đường đăng xuất phải kết thúc phiên Telegram và giữ hồ sơ, cấu hình API cùng cơ sở dữ liệu riêng của TeleVault. TDLib tự quản lý dữ liệu phiên. Hủy thêm tài khoản chỉ được dọn hồ sơ tạm chưa đăng nhập thành công. Giữ chức năng sao lưu, nhập bản sao lưu và thay đổi cấu hình API.
