# Tính nhất quán của ảnh bìa

Xóa toàn bộ cache sau mỗi lần chuyển kho hoặc quét Drive gây tải lại hàng loạt và vẫn có thể nhận phản hồi cũ. Dùng thời hạn cache cũng để lại một khoảng thời gian hiển thị sai. Chọn cách gắn dữ liệu với đúng nguồn và phiên bản.

- Dùng cùng ID kho cho danh sách, phân trang và ảnh bìa. Từ chối yêu cầu danh sách cá nhân đến muộn nếu kho đã đổi.
- TDLib dùng chung file ID. Khi hết giờ, tác vụ ảnh bìa chỉ ngừng chờ. TDLib có thể tiếp tục tải trong nền.
- Drive ưu tiên MD5, dự phòng bằng thời điểm sửa. Dùng phiên bản cho cache bộ nhớ, tệp, tác vụ đang chạy và lỗi tạm thời. Chỉ dùng bản đồng bộ khi có bằng chứng khớp phiên bản. Giữ tệp cũ trên đĩa để tránh xóa khi đang đọc.
- Duyệt cây bằng CTE đệ quy theo parent_id, bỏ qua nhánh trong thùng rác. Giữ hành vi toàn kho khi chọn root.

## Bổ sung sau review

- Kiểm tra MD5 của tệp thực tế trước khi dùng ảnh trong Vault. Khi chỉ có thời gian sửa, tải từ Drive nếu chưa có cache cho phiên bản đó.
- Dùng cùng truy vấn cây ID cho danh sách đệ quy, tải trước và đồng bộ thư mục.
- Gắn phạm vi kho cho bộ lọc thẻ và kết quả tìm kiếm. Bỏ qua phản hồi danh sách và thống kê đến muộn.
