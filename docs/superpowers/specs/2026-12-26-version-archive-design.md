# Phiên bản cũ trong TeleVault

Người dùng sao lưu từ máy tính và Google Drive, tự quyết định giữ hoặc xóa từng phiên bản. Khôi phục chỉ thay đổi Telegram. Không tự dọn lịch sử.

## Phương án

Một thư mục thông thường dễ triển khai nhưng lẫn vào tìm kiếm và đồng bộ. Một kho riêng giúp lọc hàng loạt nhưng khó lần theo một tệp. Chọn kho riêng kèm lịch sử theo đường dẫn, dùng lại danh sách và tác vụ của kho cho menu chuột phải.

## Hành vi

- Tách lịch sử khỏi Thùng rác. Dùng đường dẫn nội bộ có phiên bản, thời gian, lý do, nguồn, định danh riêng và đường dẫn gốc trong caption Telegram. Quét lại chỉ mục vẫn đọc được lịch sử. Giữ nguyên message ID, các phần tệp và SHA. Không xuất dữ liệu đăng nhập.
- Khi thay thế, tải lên đường dẫn tạm riêng, xác minh kết quả rồi đổi tên bản cũ và đưa bản mới vào chỗ trống. Nếu đổi tên lỗi, cố gắng trả bản cũ về và giữ bản tạm để phục hồi. Không ghi đè âm thầm. Giữ chính sách Drive cho xung đột với tệp không liên quan.
- Chỉ lưu trữ khi có bằng chứng xóa tại nguồn và bản đang quản lý khớp manifest. Không suy diễn từ mất kết nối, mất quyền Drive hay thiếu thư mục gốc. Nhận diện di chuyển rõ ràng bằng hash duy nhất hoặc ID Drive. Giữ lịch sử đường dẫn. Không tự thay đổi nguồn sau rollback kể cả đồng bộ hai chiều.
- Khi khôi phục vào chỗ đang có tệp, xác nhận và đưa bản hiện tại vào lịch sử trước. Kiểm tra lại đúng Vault, đường dẫn và bản đích trước khi thao tác. Không cho khôi phục nhiều phiên bản vào cùng một đường dẫn trong một lượt.
- Sidebar Phiên bản cũ mở danh sách toàn chiều ngang với tìm kiếm, nguồn, lý do, ngày, số mục và chọn nhiều. Mỗi hàng có đường dẫn gốc, kích thước, thời gian, thông tin phiên bản, tải xuống. Menu lịch sử mở danh sách lọc theo tệp. Xác nhận khóa màn hình và phản hồi song ngữ. Thử lỗi từng bước với dữ liệu giả và SQLite.

## Quyết định sau kiểm tra

- Chỉ tự động xử lý thay đổi Drive cho liên kết đã xác thực bằng nội dung và ID trong kho tương ứng. Không dùng tên và dung lượng làm bằng chứng. Sự kiện mất quyền hoặc biến mất khỏi danh sách không xác nhận xóa. Lần quét lại giữ con trỏ các thay đổi chưa xử lý.
- Nhận dạng thư mục nguồn local bằng đường dẫn, Vault, thiết bị và inode. Khi thư mục thay đổi, cần xác lập lại nguồn bằng đồng bộ ban đầu. Không xóa tệp trên máy nếu có bản lưu trữ hoặc giao dịch thay thế dở dang cho đường dẫn đó.
- Đường dẫn lưu trữ Telegram giữ tệp và thông tin cơ bản. Liên kết đổi tên, trạng thái bảo vệ sau khôi phục và liên kết Drive đã xác minh nằm trong chỉ mục cục bộ. Khi sang máy khác nên chuyển cả bản sao lưu chỉ mục.
- Bản khôi phục trong kho không ghi ngược ra nguồn. Khi nội dung nguồn tiếp tục thay đổi, một bản sao lưu mới có thể thay thế bản vừa khôi phục và giữ nó trong lịch sử.
