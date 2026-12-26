# Dropdown trong cửa sổ TeleVault

Menu Chế độ xem ở Thùng Rác bị cắt khi mép trái của nút cách cạnh phải cửa sổ ít hơn chiều rộng menu. Căn phải cố định chỉ xử lý một phía. Portal ra body cần sửa xử lý bấm bên ngoài và kế thừa kiểu. Chọn Popover API của Chromium trong Electron để đưa menu lên lớp trên cùng và giữ quan hệ DOM với nút.

Dùng chung cho chế độ xem, tìm kiếm, thẻ, chọn thư mục, quốc gia, cài đặt, thanh bên, trạng thái đồng bộ, giới hạn Telegram và menu ngữ cảnh. Giữ kích thước mong muốn, giới hạn theo cửa sổ, chừa 8 px, đổi hướng nếu thiếu chỗ và cuộn khi cần. Giữ nguyên select hệ thống và tooltip. Kiểm tra cả tiếng Việt và tiếng Anh, thao tác chọn và đóng.
