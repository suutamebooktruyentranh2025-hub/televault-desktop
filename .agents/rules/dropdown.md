---
trigger: always_on
---

# Dropdown và menu ngữ cảnh

- Dùng `src/components/FloatingMenu.jsx` cho dropdown tùy biến, danh sách gợi ý, bảng trạng thái nổi và menu ngữ cảnh. Đặt trong phần tử bọc nút mở hoặc truyền `anchor` là phần tử DOM. Dùng `x`, `y` theo viewport cho menu chuột phải. Giữ nguyên select gốc.
- Đo kích thước thực, chừa ít nhất 8 px ở cả bốn cạnh, đổi hướng khi thiếu chỗ, giới hạn chiều rộng và cho cuộn dọc nếu nội dung cao. Cho mô tả dài xuống dòng. Tránh tọa độ cố định, ước lượng chiều cao theo số dòng và phụ thuộc vào z-index để vượt overflow.
- Kiểm tra khi mở ở hai mép ngang, gần đáy, trong vùng overflow, khi thu nhỏ cửa sổ hoặc cuộn. Thử tiếng Việt và tiếng Anh, chọn mục cuối, đóng bằng cách bấm ngoài và kiểm tra Escape nếu có.
