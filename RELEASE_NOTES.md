# Release Notes - TeleVault Desktop v2.6.2

**Ngày phát hành / Release Date** 2027-01-02

Khắc phục lỗi thiếu bộ công cụ `yt-dlp` / `FFmpeg` đóng gói (`TOOLS_MISSING`) trên các bản cài đặt macOS và Windows.

## Cải tiến và sửa lỗi

- **Đóng gói đúng bộ công cụ YouTube (`yt-dlp` / `FFmpeg`).** Tách `extraResources` theo từng nền tảng (`build/youtube-tools/darwin-${arch}` cho macOS và `build/youtube-tools/win32-${arch}` cho Windows) thay vì dùng macro `${os}` của `electron-builder` (vốn bung thành `mac`/`win` nên bị bỏ qua khi đóng gói), kèm unit test chặn tái phát.

[Toàn bộ thay đổi từ v2.6.1 đến v2.6.2](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.6.1...v2.6.2)

---

# Release Notes - TeleVault Desktop v2.6.1

**Ngày phát hành / Release Date** 2027-01-02

Làm mới toàn diện không gian Đồng bộ YouTube với giao diện đồng nhất Google Drive, pipeline tải/upload đa bước qua Multi-Bot Pool, tính năng **Tự động thêm vào hàng đợi** (cả copy liên tiếp lẫn dán nhiều link), quét toàn bộ playlist từ URL kênh `/playlists` kèm chống trùng 2 tầng, và tối ưu cuộn hàng đợi mượt mà 60fps.

## Tính năng chính

- **Đồng bộ YouTube thế hệ mới (Đồng nhất với Google Drive).** Làm mới hoàn toàn tab YouTube với giao diện `ActivityWorkspaceCard` hiển thị phẳng từng video qua 3 tab **Hàng đợi**, **Lỗi**, **Lịch sử**, thanh tiến độ trực tiếp nhiều bước (`Tải xuống` → `Ghép video` → `Mã hoá` → `Tải lên`), chọn thư mục tạm tùy chỉnh (`tempDir`) và khởi động nhanh không bị chặn bởi `yt-dlp`.
- **Tự động thêm vào hàng đợi & dán nhiều liên kết cùng lúc.** Bổ sung công tắc **Tự thêm hàng đợi** hỗ trợ theo dõi clipboard nền khi copy từng link liên tiếp lẫn dán nhiều link cùng lúc mà không cần chờ preview hay xác nhận, kèm thanh tiến độ thêm lô trực tiếp (`processed / total`, `%`, thống kê đã thêm / trùng / lỗi).
- **Quét toàn bộ playlist từ URL kênh `/playlists` & chống trùng 2 tầng.** Hỗ trợ các đường dẫn kênh (`/@handle/playlists`, `/channel/.../playlists`, `/c/.../playlists`, `/user/.../playlists`), lọc bỏ playlist đang chờ hoặc đã đồng bộ xong (`completed`), đồng thời bổ sung tùy chọn **Chặn trùng video giữa các playlist** (mặc định bật) để tránh tải/upload lặp lại cùng một video trên toàn Vault.
- **Tải lên song song qua Multi-Bot Pool & chống lỗi tải tốt hơn.** Hỗ trợ phân luồng tải xuống/tải lên song song theo đúng giới hạn cài đặt ứng dụng (`max_concurrent_transfers`), tự thử lại thông minh khi tải lỗi tạm thời và hiển thị rõ bot đang tải lên.

## Cải tiến và sửa lỗi

- **Tối ưu hiệu năng cuộn hàng đợi YouTube đạt 60fps.** Giới hạn tần suất phát tiến độ (`250ms`), gom frame bằng `requestAnimationFrame`, chuyển thanh tiến trình sang GPU `transform`, khóa chiều cao dòng và thêm độ trễ hover-intent (`120ms`) cho `TooltipButton`.
- **Cải thiện điều phối hàng đợi playlist & hiển thị `%`.** Chỉ mở playlist kế tiếp khi còn slot trống thay vì quét đồng thời hàng loạt playlist, và tính `%` tổng trực tiếp theo tiến độ từng video đang chạy thay vì đứng ở `0%`.
- **Khắc phục lỗi React tái sử dụng bảng.** Gắn `key` riêng biệt cho từng tab **Hàng đợi**, **Lỗi** và **Lịch sử** để chuyển tab luôn hiển thị đúng nội dung và đặt lại vị trí cuộn.
- **Tự kiểm tra lại công cụ & dọn lỗi cũ.** Tự động kiểm tra lại `yt-dlp`/`ffmpeg` khi khởi động bị timeout và ẩn báo lỗi thừa cho video đã được tải lại thành công.

[Toàn bộ thay đổi từ v2.5.0 đến v2.6.1](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.5.0...v2.6.1)

---

# Release Notes - TeleVault Desktop v2.5.0

**Ngày phát hành / Release Date** 2027-01-01

Bổ sung kiểm tra dung lượng ổ đĩa trước khi tải, phân bổ tải lên tệp lớn (>5 GiB) qua nhiều bot kèm dự phòng theo từng phần, sắp xếp & kéo-thả thứ tự hàng đợi, cùng hướng dẫn kết nối Google Drive minh hoạ từng bước.

## Tính năng chính

- **Kiểm tra dung lượng ổ đĩa & giới hạn luồng theo dung lượng trống.** Tự động kiểm tra dung lượng trống khả dụng trước khi tải tệp từ Google Drive hoặc tải xuống nhiều phần (kèm vùng đệm an toàn 512 MiB), bỏ qua kèm thông báo rõ ràng khi thiếu chỗ thay vì lỗi giữa chừng, đồng thời tự điều chỉnh số luồng chia mảnh song song theo dung lượng đĩa còn lại.
- **Phân bổ tải lên tệp lớn (>5 GiB) qua nhiều bot.** Chia mảnh và phân phối các phần của tệp dung lượng lớn đồng thời trên Multi-Bot Upload Pool để tăng tốc độ tải lên; khi một bot gặp lỗi hoặc bị giới hạn tốc độ, từng phần sẽ tự động chuyển dự phòng sang bot khác mà không cần tải lại cả tệp.
- **Sắp xếp & kéo-thả thứ tự hàng đợi.** Hỗ trợ sắp xếp hàng đợi đồng bộ Google Drive và hàng đợi Truyền tải theo tên hoặc dung lượng, đồng thời kéo-thả trực tiếp từng tác vụ để thay đổi mức độ ưu tiên.

## Cải tiến và sửa lỗi

- **Hướng dẫn kết nối Google Drive minh hoạ từng bước.** Bổ sung hộp thoại hướng dẫn trực quan 5 bước kèm hình minh hoạ cho việc tạo OAuth Client ID/Secret trên Google Cloud và sửa lỗi không cuộn được biểu mẫu đăng nhập Google Drive.
- **Khắc phục hiển thị changelog bản cập nhật.** Giải mã phản hồi GitHub Releases theo đúng chuẩn UTF-8 để tránh vỡ ký tự tiếng Việt và hỗ trợ hiển thị mã nội dòng (`inline code`) trong hộp thoại Bản cập nhật mới.
- **Tinh chỉnh quét và đồng bộ Google Drive.** Cải thiện hiển thị trạng thái trực tiếp khi kiểm tra thay đổi / chuẩn bị đồng bộ, tăng độ ổn định của bộ nhớ đệm quét thư mục và lưu trữ phiên bản tệp.

[Toàn bộ thay đổi từ v2.4.0 đến v2.5.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.4.0...v2.5.0)

---

# Release Notes - TeleVault Desktop v2.4.0

**Ngày phát hành / Release Date** 2026-12-30

Bổ sung cơ chế mã hoá tệp phía máy khách **`TVENC1`** tương thích hoàn toàn với TeleVault Mobile, nút ổ khoá Khoá/Mở khoá ngay trong Cài đặt và gộp thông minh thư mục con định dạng ở chế độ **Toàn bộ truyện**.

## Tính năng chính

- **Mã hoá tệp khi tải lên (TVENC1).** Hỗ trợ mã hoá AES-256-GCM theo từng chunk trên máy trước khi gửi lên Telegram (cả tải lên 1 phần và chia mảnh multi-part), tương thích hoàn toàn định dạng `TVENC1` và dẫn xuất khoá PBKDF2 / HKDF với TeleVault Mobile. Hộp thoại **Tuỳ chọn tải lên** cho phép bật/tắt mã hoá và tạo tên tệp ngẫu nhiên (giữ nguyên phần mở rộng) kèm xem trước trực tiếp.
- **Ổ khoá Khoá / Mở khoá trong Cài đặt.** Bổ sung card **Mã hoá tệp (TVENC1)** kèm icon ổ khoá và 6 chính sách tự khoá (`immediate`, `after_1m`, `after_5m`, `after_15m`, `after_30m`, `never`). Ứng dụng mặc định ở trạng thái **Đang khoá** (tải về giữ nguyên bản mã hoá `.tvenc`); khi **Mở khoá**, tải về sẽ tự động giải mã ra định dạng gốc.
- **Gộp thông minh chế độ Toàn bộ truyện.** Chỉ hiển thị bộ truyện chính (ví dụ `Abc`) thay vì tách riêng các thư mục con định dạng (`Abc (CBZ)`, `Abc (MOBI)`, `EPUB`, `PDF`... hoặc biến thể song ngữ/rút gọn), đồng thời cộng dồn đệ quy dung lượng, số tệp, ảnh bìa và danh sách định dạng.

## Cải tiến và sửa lỗi

- Hiển thị tên hiển thị dễ đọc và badge `TVENC1` cho các tệp mã hoá trong Vault của tôi, Kho chia sẻ và kết quả tìm kiếm.
- Tự động dọn sạch tệp tạm đã giải mã khi khoá phiên, đổi tài khoản hoặc thoát ứng dụng; nối hook tự khoá theo sự kiện mất/lấy lại tiêu điểm cửa sổ (`browser-window-blur` / `browser-window-focus`).
- Cảnh báo rõ ràng khi OS Keychain / Credential Store không khả dụng nếu người dùng chọn chính sách lưu lâu dài (`never`).
- Cộng dồn đệ quy chính xác dung lượng và số tệp con cho các thư mục truyện, giữ nguyên tách biệt đối với thư mục danh mục chứa nhiều truyện khác nhau.

[Toàn bộ thay đổi từ v2.3.0 đến v2.4.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.3.0...v2.4.0)

---

# Release Notes - TeleVault Desktop v2.3.0

**Ngày phát hành dự kiến / Planned Release Date** 2026-12-29

Đồng nhất giao diện tab Truyền tải với Google Drive Hoạt động, bổ sung phân trang chuẩn cho toàn bộ danh sách tác vụ, tách tốc độ tải xuống/tải lên và làm mới hộp thoại Bản cập nhật mới.

## Tính năng chính

- **Tách riêng Tải lên & Tải xuống trong Truyền tải.** Chia tab Truyền tải thành 2 mục cấp cao **Tải lên** và **Tải xuống** với nút **Tạm dừng / Tiếp tục / Hủy tất cả** độc lập cho từng chiều, dùng chung giao diện thẻ `ActivityWorkspaceCard`, cột chọn hàng loạt và phân trang chuẩn.
- **Phân trang chuẩn cho Google Drive Hoạt động.** Thay thế nút "Hiển thị thêm" ở 3 tab **Hàng đợi**, **Lỗi** và **Lịch sử** bằng thanh phân trang `25 / 50 / 100 / 200` dòng/trang để duyệt nhanh và mượt hơn với danh sách hàng chục nghìn tệp.
- **Thanh tiến độ header & tách tốc độ.** Hiển thị tách biệt tốc độ `↓` tải xuống và `↑` tải lên thay vì cộng dồn, gộp thẻ **Đang tải thư mục** và danh sách tải về vào cùng một thẻ nổi gọn gàng, đồng thời đưa pill tiến độ của tab Truyền tải lên header giống Google Drive.
- **Thiết kế lại hộp thoại Bản cập nhật mới.** Hiển thị tiêu đề in đậm chuẩn xác (loại bỏ dấu `**` thô), thêm chip chuyển phiên bản, bộ lọc nhanh theo loại thay đổi và ghim banner tiến độ/sẵn sàng cài đặt.

## Cải tiến và sửa lỗi

- Đưa toàn bộ các tệp trong thư mục vào hàng đợi tải ngay khi bắt đầu tải thư mục thay vì chờ xong từng tệp một.
- Sửa lỗi báo sai `0 thành công, N lỗi` khi tạm dừng hoặc hủy tải thư mục; tạm dừng giờ giữ nguyên chờ đến khi bấm **Tiếp tục**, và hủy toàn bộ được ghi nhận đúng là đã hủy.
- Sửa nút mở thư mục ở tác vụ tải xuống để ưu tiên đúng đường dẫn **Thư mục tải về** đã cấu hình trong Cài đặt.
- Khắc phục lỗi icon quay vẫn chạy khi đã tạm dừng ở sidebar, thanh header và thẻ nổi tiến trình.
- Ổn định throughput upload, sửa lỗi race condition khi khởi động bot pool, lỗi ENOENT khi tạm dừng lúc tính hash và bổ sung trailing flush cho progress throttle.

[Toàn bộ thay đổi từ v2.2.0 đến v2.3.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.2.0...v2.3.0)

---

# Release Notes - TeleVault Desktop v2.2.0

**Ngày phát hành dự kiến / Planned Release Date** 2026-12-26

Bạn có thể khôi phục bản cũ của tệp đồng bộ, quay lại đúng thư mục sau khi chuyển tab và theo dõi riêng từng bước chuyển tệp từ Google Drive sang Telegram.

## Tính năng chính

- **Phiên bản cũ.** Khi đồng bộ thay thế tệp hoặc xác nhận tệp đã bị xóa ở nguồn, TeleVault giữ lại bản trước trên Telegram cho đến khi bạn xóa. Tìm theo tên hoặc đường dẫn, lọc theo nguồn, lý do và ngày để tải xuống, khôi phục hoặc xóa vĩnh viễn.
- **Ghi nhớ vị trí từng tab.** Trong cùng phiên làm việc, bạn có thể chuyển sang tab khác rồi trở lại Vault của tôi mà vẫn giữ thư mục đang mở, vị trí cuộn và các tệp đã chọn. Dùng nút lùi và tiến trên chuột để di chuyển giữa các thư mục.
- **Tìm kiếm thư mục.** Tìm thư mục trong Vault và mục Trùng lặp, mở thư mục rồi quay lại kết quả tìm kiếm. Lịch sử tìm kiếm và bộ lọc theo thẻ giúp tìm lại nội dung nhanh hơn.
- **Theo dõi đồng bộ Google Drive.** Tab Hoạt động hiển thị riêng tiến độ tải từ Drive và tải lên Telegram. Bạn có thể xem tốc độ, lọc tác vụ và chọn chế độ hiển thị gọn.

**Lưu ý khi khôi phục.** Thao tác này chỉ thay đổi kho Telegram. Nếu đường dẫn đích đã có tệp, TeleVault giữ tệp đó trong Phiên bản cũ. Tệp nguồn trên máy hoặc Google Drive vẫn giữ nguyên.

## Cải tiến và sửa lỗi

- Sắp xếp lại tệp trong Vault theo cấu trúc Google Drive mà không cần tải lên lại. Bạn có thể xem số tệp khớp tên và kích thước trước khi xác nhận di chuyển.
- Sửa lỗi mở nhầm thư mục lồng nhau hoặc trùng tên trên Drive và loại bỏ tác vụ đồng bộ đã lỗi thời khi quét lại.
- Hiển thị tiến độ từng bước khi xuất bản sao lưu, kể cả lúc nén tệp ZIP.
- Khi hủy thêm tài khoản, ứng dụng quay lại tài khoản trước đó. Đăng xuất vẫn giữ dữ liệu tài khoản trên thiết bị. Ứng dụng đã bỏ các tùy chọn xóa tài khoản và khôi phục cài đặt gốc.

[Toàn bộ thay đổi từ v2.1.0 đến v2.2.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.1.0...v2.2.0)

---

# Release Notes - TeleVault Desktop v2.1.0

**Ngày phát hành / Release Date** 2026-12-25

Bạn có thể quản lý nhiều Vault trong cùng một tài khoản Telegram, tải tệp lên kho chia sẻ và duyệt thư viện bằng ảnh bìa.

## Tính năng chính

- **Quản lý nhiều Vault.** Tạo và chuyển giữa các kho trong mục Vault của tôi. Ảnh đại diện kênh Telegram giúp phân biệt các kho, còn nhãn đồng bộ cho biết Google Drive đang gửi tệp vào đâu.
- **Tải lên kho chia sẻ.** Nếu có quyền ghi, bạn có thể tạo thư mục, tải từng tệp hoặc cả thư mục lên kho ngay trong mục Chia sẻ với tôi.
- **Duyệt bằng ảnh bìa.** Chế độ lưới trong Vault và Google Drive tự chọn ảnh bìa thư mục và hiển thị định dạng như CBZ, MOBI hoặc PDF. Bạn có thể tải trước ảnh bìa, theo dõi tiến trình và hủy khi cần.

## Cải tiến và sửa lỗi

- Chuyển giữa danh sách và lưới trong Vault bằng một nút. Thẻ thư mục gọn hơn, với thông tin chi tiết vẫn có trong danh sách.
- Giữ phiên đăng nhập Google Drive khi đổi kho đích và bổ sung hướng dẫn khôi phục kết nối.
- Tách dữ liệu theo từng Vault để tránh hiển thị nhầm thư mục hoặc ảnh bìa khi chuyển kho.
- Cập nhật ảnh bìa khi Drive ghi nhận phiên bản mới. Duyệt, tải trước và đồng bộ đúng nhánh thư mục kể cả khi tên trùng nhau hoặc chứa ký tự `_` và `%`.
- Khắc phục trường hợp tải ảnh bìa quá thời gian chờ làm gián đoạn lượt tải tệp đang chạy.

[Toàn bộ thay đổi từ v2.0.0 đến v2.1.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v2.0.0...v2.1.0)

---

# Release Notes - TeleVault Desktop v2.0.0

**Ngày phát hành / Release Date:** 2026-12-24

## Tính năng chính

- 🚀 **Tăng tốc Upload Telegram (Upload Boost):** Bổ sung **Multi-Bot Upload Pool** (hỗ trợ cả Vault cá nhân và Shared Vault, tự dịch lỗi quyền bot rõ ràng kèm nút kiểm tra quyền ghi), Smart Pacing & Cooldown, tự động xoay vòng nhiều tài khoản trên Shared Vault và mở rộng số luồng tải đồng thời tự động theo số lượng bot đang bật (tối đa 20 luồng).
- ⚡ **Tìm kiếm Vault siêu nhanh & thông minh hơn:** Hỗ trợ tách từ (multi-token) và chuẩn hóa dấu phân cách (`-`, `_`, `.`, `/`) kèm cột `search_text` chuẩn hóa sẵn trong SQLite (ví dụ gõ `Win breaker` khớp ngay `Wind Breaker`, `Wind_Breaker`).
- 👤 **Quản lý Tài khoản đầy đủ:** Hiển thị `@username` Telegram, cô lập và ẩn/hiện Shared Vault theo từng tài khoản, bổ sung tính năng **Xóa tài khoản** (trên menu chuyển tài khoản ở Sidebar và trong **Cài đặt → Tài khoản**) kèm hộp thoại xác nhận và dọn sạch dữ liệu cục bộ.
- 🔄 **Đồng bộ Google Drive ổn định & linh hoạt hơn:** Quét nhanh theo phạm vi thư mục theo dõi, hỗ trợ xóa hàng loạt các mục đã chọn ở Hàng đợi / Lỗi / Lịch sử, tự phục hồi mượt sau khi tắt app đột ngột (không còn rò rỉ file tạm Drive sang popup upload thủ công và giải phóng ngay tác vụ kẹt `running`).

## Cải tiến và sửa lỗi

- Sửa lỗi hiển thị `100%` sớm trên thanh tiến trình đồng bộ Google Drive và hiển thị rõ số file còn lại (`Còn {n} file`).
- Khắc phục vòng lặp MD5 retry khi tải file Google Drive và tăng khả năng chịu lỗi timeout khi quét lịch sử TDLib.
- Ẩn dropdown chọn Vault đích thừa khi chưa có Shared Vault có quyền ghi; tự xóa dòng lỗi bot ngay khi bấm **Kiểm tra** thành công.
- **Đồng bộ giao diện (UI Polish):** Thống nhất tab header kiểu **Soft Primary Pills** cho cả Google Drive và Cài đặt, đồng nhất thanh tiêu đề card Cài đặt và khung Kiểm tra cập nhật, bỏ nhãn lặp thừa và bổ sung giải thích rõ cho **Thư mục tải xuống**, **Thư mục tạm Drive** và **Giới hạn cache**.

[Toàn bộ thay đổi từ v1.0.0 đến v2.0.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v1.0.0...v2.0.0)

---

# Release Notes - TeleVault Desktop v1.0.0

**Ngày phát hành / Release Date** 2026-12-19

Quản lý tệp trên Telegram và đồng bộ dữ liệu từ Google Drive ngay trên Windows và macOS.

## Tính năng chính

- 📂 **MyVault và Chia sẻ với tôi.** Tìm kiếm, đổi tên và di chuyển tệp. Khi mở một thư mục rồi quay lại, bạn tiếp tục từ trang và vị trí cuộn trước đó.
- ⚡ **Duyệt thư mục lớn.** Chế độ danh sách chia mỗi trang thành 100 mục và chỉ hiển thị các hàng gần vùng đang xem để giảm độ trễ khi cuộn.
- 🔄 **Đồng bộ Google Drive.** Chọn thư mục, thiết lập bộ lọc và theo dõi tiến trình trong tab Hoạt động.
- ⏳ **Kiểm soát tải lên.** Khi Telegram giới hạn tần suất, các lượt gửi mới trên cùng tài khoản cùng chờ. Ứng dụng ghi nhớ thời hạn này ngay cả khi khởi động lại.
- 🗑️ **Thùng rác.** Xem lại các mục đã xóa, khôi phục mục cần giữ hoặc dọn sạch thùng rác.

## Cải tiến và sửa lỗi

- Kết quả tìm kiếm trong Vault được phân trang và làm mới khi dữ liệu thay đổi.
- Khi di chuyển hoặc đổi tên, ứng dụng báo rõ những mục chưa cập nhật được trên Telegram. Tên tệp tải lên không còn xuất hiện ký tự thay thế.
- Các tài khoản có quyền ghi vào cùng một Vault có thể dùng chung tiến trình đồng bộ Google Drive. Bộ lọc được áp dụng khi quét và tải tệp.
- Nút **Dọn sạch thùng rác** có mặt ở cả ba chế độ xem.

## Khi Telegram giới hạn tần suất

Ứng dụng giãn cách các lượt gửi mới ít nhất 1,5 giây và chờ thêm 2 giây sau thời hạn Telegram yêu cầu. Nếu Telegram không nêu thời hạn, ứng dụng chờ 32 giây.

Nếu thời gian Telegram yêu cầu vượt 60 giây hoặc tệp vẫn lỗi sau 3 lần gửi, hàng đợi tạm dừng. Khi hết thời gian chờ, các tệp đang xếp hàng sẽ tiếp tục. Với tệp đã báo lỗi, chọn **Thử lại** trong **Truyền tải**. Nếu Google Drive đã tự tạm dừng, hãy tiếp tục đồng bộ sau khi hết thời gian chờ.

[Toàn bộ thay đổi từ v0.6.0 đến v1.0.0](https://github.com/suutamebooktruyentranh2025-hub/televault-desktop/compare/v0.6.0...v1.0.0)

---

# Release Notes - TeleVault Desktop v0.6.0

**Ngày phát hành / Release Date:** 2026-12-11  
**Phiên bản / Version:** `v0.6.0` (So sánh với `v0.5.0`)  
**Mục tiêu chính / Milestone:** Tái cấu trúc đồng bộ giao diện toàn ứng dụng (Google Drive, Bảng điều khiển, Truyền tải, Thùng rác, Cài đặt), Củng cố độ ổn định & bảo mật lõi, Mở rộng bộ kiểm thử tự động toàn diện và Cập nhật tài liệu với giấy phép MIT.

---

## 🌟 Điểm nổi bật v0.6.0 (Release Highlights)

- ✨ **Tái cấu trúc đồng bộ Giao diện (Unified Workspace UI)**:
  - **Google Drive (`Workspace + Activity Drawer`)**: Gộp 5 tab thành 2 không gian chính (*Tệp & Thư mục* và *Hoạt động*), dải tiến trình gọn 1 dòng và ngăn Cài đặt trượt ngang (`Escape`/backdrop để đóng).
  - **Truyền tải (`Unified Workspace`)**: Bố cục toàn màn hình với 2 tab Soft Primary, ô tìm kiếm nhanh, dải tốc độ trực tiếp và nút thử lại tất cả lỗi.
  - **Thùng rác & Cài đặt**: Đồng bộ header `h-9`, dải thông tin & empty state cho Thùng rác; tách Cài đặt thành 4 tab gọn gàng với lưới 2 cột và tooltip Floating Dark Bubble.
- ⚡ **Thu gọn Biểu đồ Xu hướng Bảng điều khiển (Compact Bento Hero)**:
  - Khóa chiều cao biểu đồ `128px` theo chiều rộng thực bằng `ResizeObserver`, gom 2 thẻ KPI sang cột trái giúp tiết kiệm ~65% chiều cao và hiển thị ngay bảng xếp hạng bên dưới.
- 🔧 **Củng cố Độ ổn định & Bảo mật (Stability & Security Hardening)**:
  - Sửa deadlock khi đăng xuất Telegram trong `TelegramCoordinator.logOutTelegram` và dọn sạch file SQLite WAL/SHM.
  - Bảo mật giao thức `tv-local://` (kiểm tra giới hạn thư mục gốc + mã hóa đường dẫn có dấu/ký tự đặc biệt) và sửa lỗi `ErrorBoundary` bị che khuất / treo `BootScreen`.
  - Tuần tự hóa vòng đời dịch vụ đồng bộ trong `sessionHandlers.js` và đảm bảo graceful shutdown khi thoát ứng dụng.
- 🧪 **Mở rộng Bộ Kiểm thử Toàn diện (`npm run test:all`)**:
  - Tích hợp toàn bộ 424 test (`@televault/core` + `electron` + `src`) chạy thống nhất qua Electron Node runtime.
- 📝 **Tài liệu & Giấy phép MIT**:
  - Làm mới `README.md` / `README.en.md` với logo, badge phiên bản và đồng bộ URL repository `televault-desktop` kèm file `LICENSE` (MIT).

---

# Release Notes - TeleVault Desktop v0.5.0

**Ngày phát hành / Release Date:** 2026-10-20  
**Phiên bản / Version:** `v0.5.0` (So sánh với `v0.4.0`)  
**Mục tiêu chính / Milestone:** Tự động trích xuất Nhật ký Thay đổi (Changelog) chi tiết lên GitHub Release, Nâng cấp bộ phân tích changelog sinh động với Badge & Emoji, Sửa triệt để lỗi hiển thị phiên bản tĩnh `v0.3.1` sang phiên bản động thực tế.

---

## 🌟 Điểm nổi bật v0.5.0 (Release Highlights)

- 📝 **Tự động Trích xuất & Đồng bộ Nhật ký Thay đổi (Automated Release Notes)**:
  - Tự động trích xuất nội dung từ `RELEASE_NOTES.md` hoặc git commits để đưa vào thân bài GitHub Release, loại bỏ hoàn toàn hiện tượng chỉ hiển thị link so sánh của GitHub.
  - Tích hợp script `extract-release-notes.js` trực tiếp trong quy trình CI/CD GitHub Actions.
- 🎨 **Nâng cấp Bộ phân tích Changelog với Badge & Emoji (Smart Changelog Parser)**:
  - Tự động nhận diện các emoji (`✨`, `⚡`, `🐛`, `🔄`, v.v.) và tiền tố (`[Mới]`, `[Sửa lỗi]`, `[Cải tiến]`, Conventional Commits `feat:`, `fix:`, `perf:`).
  - Tự động lọc bỏ các metadata không cần thiết và gán badge màu sắc trực quan trong hộp thoại cập nhật.
- 🔧 **Sửa lỗi Hiển thị Phiên bản Ứng dụng (Dynamic Version Resolution)**:
  - Khắc phục lỗi hiển thị cố định `v0.3.1` trong Cài đặt và Kiểm tra cập nhật do gọi nhầm vào API chưa tồn tại.
  - Inject trực tiếp biến `__APP_VERSION__` từ `package.json` vào Vite và bổ sung IPC handler `update:getVersion` trả về phiên bản thực tế của Electron.
- 🧪 **Bổ sung Kiểm thử Đơn vị (Unit Tests)**:
  - Bổ sung bộ test cho script trích xuất ghi chú và bộ bóc tách changelog.

---

# Release Notes - TeleVault Desktop v0.4.0

**Ngày phát hành / Release Date:** 2026-10-20  
**Phiên bản / Version:** `v0.4.0` (So sánh với `v0.3.3`)  
**Mục tiêu chính / Milestone:** Tự động cài đặt và khởi động lại bản cập nhật mới trên macOS (Seamless Silent DMG Auto-Install), Khắc phục triệt để lỗi "File is in use" và nhu cầu kéo thả thủ công vào Applications, Chuẩn hóa đồng bộ nút Cài đặt và Khởi động lại trên mọi nền tảng.

---

## 🌟 Điểm nổi bật v0.4.0 (Release Highlights)

- ⚡ **Tự động Cài đặt và Khởi động lại trên macOS (Seamless DMG Auto-Install)**:
  - Tự động mount tệp `.dmg` cập nhật ở chế độ ẩn (`hdiutil attach ... -nobrowse -quiet`).
  - Tự động thay thế tệp ứng dụng trong thư mục `/Applications/` (hoặc bundle `.app` đang chạy) mà người dùng không cần phải thoát app thủ công trước hay kéo thả bằng tay trong Finder.
  - Tự động unmount ổ đĩa cập nhật và kích hoạt Electron relaunch vào phiên bản mới tức thì.
  - Tích hợp cơ chế fallback an toàn: tự động mở DMG nếu gặp lỗi phân quyền hệ thống.
- 🔄 **Đồng bộ hóa Trải nghiệm Cập nhật trên mọi Nền tảng (Cross-platform Consistency)**:
  - Nút cài đặt trên cả Windows và macOS giờ đây đều hiển thị thống nhất: **"Cài đặt và Khởi động lại"** / **"Install and Restart"**.
- 🌐 **Chuẩn hóa Quốc tế hóa (i18n)**:
  - Đồng bộ đối xứng 100% giữa hai từ điển `vi` và `en` trong `locales.js`.
- 🧪 **Kiểm thử Toàn diện (Unit Tests)**:
  - Bổ sung bộ test mô phỏng toàn diện quy trình mount, copy, unmount, relaunch và fallback của updater.

---

# Release Notes - TeleVault Desktop v0.3.3

**Ngày phát hành / Release Date:** 2026-10-19  
**Phiên bản / Version:** `v0.3.3` (So sánh với `v0.3.2`)  
**Mục tiêu chính / Milestone:** Bộ sưu tập 12 Chủ đề giao diện (Themes) & Thiết kế lại Cài đặt, Bảng xếp hạng Top Thư mục & Top File (Phân trang, Sắp xếp đa cột, Tooltip nổi), Tối ưu hoá Bộ lọc Thẻ (Tag Filter) & Thanh công cụ Quản lý tệp trùng lặp.

---

## 🌟 Điểm nổi bật v0.3.3 (Release Highlights)

- 🎨 **Bộ sưu tập 12 Chủ đề giao diện & Bộ chọn trực quan (12 Theme Options & Card Picker)**:
  - Hỗ trợ 12 phong cách giao diện cá nhân hóa: Dark, Light, Telegram, Midnight, Slate, Ocean, Forest, Sunset, Cyberpunk, Rose, Lavender, Amber.
  - Bộ chọn chủ đề dạng thẻ (`ThemeCardPicker`) trực quan, hiển thị bảng màu thực tế (palette preview) giúp dễ dàng lựa chọn.
- ⚙️ **Thiết kế lại khu vực Cài đặt (Settings Screen Redesign)**:
  - Phân vùng cấu hình rõ ràng: Giao diện & Hiển thị, Kiểm tra Cập nhật phần mềm (Update Checker), và Khối Liên hệ Admin / Hỗ trợ (`AdminContactLinks`).
  - Chuẩn hoá toàn bộ các dropdown chọn lựa bằng component tuỳ chỉnh `SettingsSelect`, loại bỏ select mặc định thô của trình duyệt và đồng bộ visual hoàn hảo theo mọi theme.
- 📊 **Nâng cấp Bảng điều khiển (Dashboard Rank Lists & Upload Details)**:
  - Mở rộng hiển thị Top 100 thư mục truyện và Top 100 file tải lên nhiều nhất.
  - Tích hợp phân trang phía client linh hoạt (25 / 50 / 100 mục mỗi trang) kèm thanh điều khiển một hàng cực kỳ tinh gọn.
  - Bổ sung sắp xếp đa cột (theo tên, số tệp/dung lượng) với chuẩn tooltip nổi cao cấp (Floating Dark Bubble) chống trễ và hiển thị rõ ràng.
  - Tối ưu thẻ "Chi tiết tải lên ngày...": tự động hiển thị ngày gần nhất ở trạng thái thu gọn, loại bỏ viền focus thừa, hỗ trợ đóng/mở mượt mà.
- 🏷️ **Sửa lỗi triệt để Bộ lọc Thẻ (Tag Filter Stability)**:
  - Khắc phục hiện tượng lặp vô hạn và nhấp nháy khi duyệt file theo tag (loại bỏ side-effect đệ quy trong IPC handler `vault:allTags` và debounce listener).
- 🧹 **Tinh gọn Giao diện Quản lý tệp trùng lặp (Duplicates Screen)**:
  - Tinh gọn thanh công cụ, đồng bộ bộ lọc trạng thái và phương thức sắp xếp bằng `SettingsSelect`.
- 🌐 **Chuẩn hóa Quốc tế hóa (i18n)**:
  - Toàn bộ tên theme, mô tả, nhãn phân trang và tooltip sắp xếp được đồng bộ song ngữ đối xứng 100% giữa Tiếng Việt và Tiếng Anh (`vi` và `en` trong `locales.js`).

---

# Release Notes - TeleVault Desktop v0.3.2

**Ngày phát hành / Release Date:** 2026-10-16  
**Phiên bản / Version:** `v0.3.2` (So sánh với `v0.3.1`)  
**Mục tiêu chính / Milestone:** Tích hợp cơ chế Tự động Cập nhật ứng dụng (GitHub Releases Auto-Update), Thử lại hàng loạt trong Hàng đợi đồng bộ Google Drive, Tối ưu hóa toàn diện giao diện & điều khiển Đồng bộ Drive, Cải tiến bố cục dọn dẹp Thùng rác.

---

## 🌟 Điểm nổi bật v0.3.2 (Release Highlights)

- 🚀 **Tự động Cập nhật ứng dụng (GitHub Releases Auto-Update)**: Tích hợp hệ thống kiểm tra và cập nhật phiên bản mới trực tiếp từ GitHub Releases, hiển thị badge thông báo trực quan và modal xem changelog/tải về.
- 🔁 **Thử lại hàng loạt trong Hàng đợi Drive (Batch Retry Sync Queue)**: Cho phép chọn và thử lại đồng loạt các tệp gặp lỗi trong hàng đợi Google Drive, giúp việc đồng bộ dữ liệu gián đoạn diễn ra thuận tiện và nhanh chóng.
- 🎯 **Ghim thanh điều khiển & Khóa hàng trên cùng Google Drive**: Ghim cố định các nút hành động (`Đồng bộ`, `Tạm dừng`, `Quét Drive`) trên Header Action Bar không bị rớt dòng khi gặp lỗi; tách thông báo lỗi thành Error Banner riêng biệt bên dưới kèm nút Reconnect nhanh.
- ⚡ **Tối ưu hóa phản hồi & Trạng thái Đồng bộ Drive**:
  - Thêm hiệu ứng loading spinner quay tròn trên nút Đồng bộ khi đang gửi tệp.
  - Tự động vô hiệu hóa Quét Drive khi đang đồng bộ để tránh nghẽn luồng và xung đột tác vụ.
  - Tự động ẩn nút Tạm dừng khi đang quét để làm rõ ranh giới chức năng giữa quét dữ liệu Drive và hàng đợi tải lên Telegram.
- 🧹 **Tinh gọn giao diện & Loại bỏ trùng lặp**:
  - Cân đối các thẻ thống kê bộ đệm (`GDriveCacheSummaryBar`), loại bỏ thanh tiến độ thừa trên thẻ "Đã lên Telegram".
  - Loại bỏ checkbox trùng lặp "Ẩn tệp bỏ qua" ở bảng bên phải, tập trung điều khiển tại cây thư mục bên trái.
  - Loại bỏ badge trạng thái dư thừa cạnh tiêu đề Google Drive ở thanh điều hướng trên.
- 🗑️ **Cải tiến giao diện Dọn dẹp Thùng rác (Trash Cleanup Layout)**: Bổ sung thanh tiến độ xoá thời gian thực và bố cục nút thao tác dọn dẹp an toàn.
- 🌐 **Chuẩn hóa Quốc tế hóa (i18n)**: Toàn bộ chuỗi giao diện, thông báo lỗi và badge mới được đồng bộ song ngữ đối xứng 100% giữa Tiếng Việt và Tiếng Anh.

---

# Release Notes - TeleVault Desktop v0.3.1

**Ngày phát hành / Release Date:** 2026-10-15  
**Phiên bản / Version:** `v0.3.1` (So sánh với `v0.3.0`)  
**Mục tiêu chính / Milestone:** Tối ưu hóa toàn diện luồng Đồng bộ Google Drive (1-Click Sync & Realtime Rescan), Tinh gọn thanh công cụ Explorer, Bổ sung tài liệu hướng dẫn tệp lớn > 2GB & ghép nối file `.bin`.

---

## 🌟 Điểm nổi bật v0.3.1 (Release Highlights)

- ⚡ **Đồng bộ 1-Click (1-Click Sync All Pending)**: Bổ sung nút `[+ Đồng bộ tất cả file chưa tải]` ngay tại Thẻ "Chưa đồng bộ", đưa toàn bộ tệp vào hàng đợi chỉ với 1 click chuột kèm trạng thái loading spinner trực quan.
- 🔄 **Tiến độ Quét lại Televault thời gian thực & Huỷ an toàn**: Card "Đã lên Telegram" hiển thị trực tiếp số lượng tin nhắn đã quét (`Đang quét Televault… {n} tin nhắn`) kèm nút huỷ tác vụ tức thời `[✕]` an toàn, tách biệt độc lập với quá trình quét Google Drive.
- 🧹 **Tinh gọn thanh công cụ Thư mục (Toolbar Streamlining)**: Loại bỏ các nút thừa (`Nhận diện file đã có`, `Thêm vào hàng đợi`) do backend đã tự động nhận diện và đối soát ngầm ở mọi sự kiện (quét Drive, quét Telegram, import link).
- 🧩 **Trợ giúp & Hướng dẫn Tệp lớn > 2GB & Ghép file `.bin`**: Bổ sung tài liệu chi tiết trong hộp thoại Trợ giúp My Vault, hướng dẫn cơ chế chunking tự động vượt giới hạn 2GB của Telegram và cách ghép nối file (`copy /b` trên Windows, `cat` trên macOS/Linux, 7-Zip).
- 🛡️ **Cải thiện Shared Vault & Định tuyến IPC**: Tối ưu hóa quản lý phiên và xử lý ngắt kết nối an toàn cho Kho chia sẻ, bổ sung unit test cho `sharedVaultManager`.
- 🌐 **Chuẩn hóa Quốc tế hóa (i18n)**: Mọi tính năng, nút bấm và nội dung trợ giúp mới được đồng bộ song ngữ đối xứng 100% giữa Tiếng Việt và Tiếng Anh.

---

# Release Notes - TeleVault Desktop v0.3.0

**Ngày phát hành / Release Date:** 2026-10-14  
**Phiên bản / Version:** `v0.3.0` (So sánh với `v0.2.0`)  
**Mục tiêu chính / Milestone:** Đồng bộ trải nghiệm Kho lưu trữ được chia sẻ (Shared Vault Parity), Quét lại lịch sử Vault có kiểm soát huỷ (Rescan Vault & Cancellation), Tối ưu hoá điều hướng & Keep-Alive DOM, Tự động hoá CI/CD GitHub Actions Matrix Build.

---

## 🌟 Điểm nổi bật v0.3.0 (Release Highlights)

- 🌐 **Đồng bộ tính năng Shared Vault (Chia sẻ với tôi)**: Bổ sung bộ lọc Thẻ (Tag Filter), duyệt Theo thư mục / Bộ truyện / Tệp lẻ (`BrowseScope`), sắp xếp đa chiều và Breadcrumb phân cấp tương tự My Vault.
- ⚡ **Tối ưu trải nghiệm chuyển Tab & Keep-Alive DOM**: Khắc phục triệt để tình trạng phải nhấn F5 để làm mới dữ liệu khi chuyển tab hoặc mở lại app; lưu bộ đệm tức thì 0ms, giữ nguyên vị trí cuộn và trạng thái cây thư mục.
- 🔄 **Quét lại lịch sử Vault có huỷ (Rescan Vault & Cancel)**: Hỗ trợ quét lại toàn bộ lịch sử tin nhắn Telegram với thanh hiển thị tiến độ thời gian thực và nút huỷ tác vụ an toàn, hỗ trợ cả My Vault và Shared Vault.
- 🤖 **CI/CD Tự động với GitHub Actions**: Thiết lập workflow Matrix Build song song cho Windows (bản cài đặt NSIS `.exe`) và macOS (`.dmg`), tự động đóng gói và xuất bản GitHub Release khi gắn thẻ phiên bản (`v*`).

---

# Release Notes - TeleVault Desktop v0.2.0

**Ngày phát hành dự kiến / Release Date:** 2026-09-25  
**Phiên bản / Version:** `v0.2.0` (So sánh với `v0.1.0`)  
**Mục tiêu chính / Milestone:** Tái cấu trúc kiến trúc toàn diện (Modular Refactor), Hệ thống Google Drive Cache Explorer, Quản lý File Multi-part Telegram, Quét trùng lặp SHA-256, Bảng điều khiển mới và Chuẩn hóa Quốc tế hóa (i18n).

---

## 🌟 Điểm nổi bật (Release Highlights)

- ⚡ **Google Drive Cache Explorer & Parallel Downloader**: Khám phá và duyệt cây thư mục Drive cực nhanh qua SQLite Cache cục bộ mà không phụ thuộc độ trễ API Google; tải song song đa luồng tối ưu băng thông.
- 🧩 **Hỗ trợ tệp lớn Multi-part trên Telegram**: Tự động phân mảnh (chunking) các file dung lượng lớn vượt giới hạn Telegram, tải lên/tải xuống đa luồng và ghép file nguyên vẹn với kiểm tra checksum SHA-256/MD5.
- 🔍 **Trình quét & xử lý tệp trùng lặp (SHA-256 Duplicate Scanner)**: Phát hiện chính xác các file trùng lặp nội dung trong kho lưu trữ, hỗ trợ giữ lại bản mới nhất/cũ nhất và dọn dẹp dung lượng an toàn.
- 🎨 **Tái thiết kế Bảng điều khiển (Dashboard Redesign)**: Biểu đồ tải lên tương tác, phân tích chi tiết dung lượng theo ngày/tháng, xếp hạng tệp tin và thống kê tốc độ thời gian thực.
- 📁 **Trải nghiệm My Drive nâng cấp**: Hỗ trợ Kéo & Thả (Drag-and-Drop) để di chuyển tệp tin/thư mục, hệ thống gắn Thẻ (Tagging), bộ nhớ đệm điều hướng thư mục tức thì.
- 🛡️ **Kiểm soát nghẽn mạng & Flood Wait thông minh**: Cơ chế tự động điều tiết tốc độ (Pacing & Circuit Breaker) khi Telegram hoặc Google Drive áp giới hạn Rate Limit / 429 Flood Wait, có huy hiệu trạng thái trực quan.
- 🌐 **Chuẩn hóa Quốc tế hóa (i18n) 100%**: Hỗ trợ song ngữ Tiếng Việt & Tiếng Anh toàn diện, đối xứng 100% các phím từ điển, không còn chuỗi văn bản cứng trong giao diện.
- 🎯 **Nhận diện thương hiệu & Icon mới**: Pipeline tự động tạo icon ứng dụng hình học hiện đại cho macOS (.icns, Retina) và Windows (.ico, đa độ phân giải).

---

## 📋 Chi tiết các thay đổi (Changelog)

### 🚀 Tính năng mới (New Features)

#### 1. Google Drive Sync & Cache Explorer
- **Local Metadata Cache**: Lưu trữ metadata cây thư mục và tệp của Google Drive vào SQLite cục bộ, giảm thiểu tối đa số lượng request tới Drive API.
- **Cache Explorer UI**:
  - Cây thư mục tương tác đa cấp (`GDriveFolderTree`) với khả năng mở rộng/thu gọn nhanh.
  - Bảng danh sách tệp đệm (`GDriveCacheTable`) hỗ trợ tìm kiếm theo tên, MIME type, kích thước và phân trang mượt mà.
  - Xem chi tiết thư mục và thống kê dung lượng (`GDriveFolderDetail`, `GDriveStatsBar`).
  - Feed theo dõi tiến trình quét tệp trực tiếp (`GDriveLiveScanFeed`).
- **Parallel Downloader & Flood Controller**:
  - Tải song song nhiều tệp từ Google Drive với kiểm soát số luồng đồng thời (`gdriveParallelDownloader`).
  - Điều tiết tốc độ thích ứng (`gdriveFloodController`) và tự động thử lại khi gặp Rate Limit.
  - Quản lý hàng đợi và giám sát tiến trình xử lý chi tiết (`GDriveQueueTab`, `GDriveProcessInspector`).

#### 2. Telegram Vault & Multi-part Storage
- **Multi-Part Splitter & Downloader**: Tự động lập kế hoạch phân tách file (`splitPlanner`), tải lên nhiều phần (`multiPartUpload`) và ráp lại khi tải xuống (`multiPartDownload`), cho phép lưu trữ file có kích thước lớn hơn giới hạn bot thông thường.
- **SHA-256 Stream Hashing**: Tính toán hash theo dạng luồng (`streamHash`) bảo vệ toàn vẹn dữ liệu, kèm Semaphore (`hashSemaphore`) giới hạn tải CPU/RAM.
- **Flood Retry Circuit Breaker**: Tự động bắt mã lỗi Telegram Flood Wait, hiển thị đếm ngược thời gian chờ trên giao diện qua `TelegramRateLimitBadge` và tự động khôi phục chuyển tải.

#### 3. Quản lý tệp trùng lặp (Duplicates Management)
- **SHA-256 Deep Scan**: Quét và nhóm các tệp trùng khớp mã băm SHA-256 (`duplicateScanner`).
- **Giao diện Duplicates Screen**:
  - Xem danh sách nhóm trùng lặp theo dạng bảng hoặc thẻ (`DuplicatesScreen`, `duplicateListView`).
  - Lựa chọn nhanh: Chọn tất cả bản sao trừ bản gốc, chọn theo thời gian tải lên.
  - Thao tác xóa mềm (vào Thùng rác) hoặc xóa vĩnh viễn (Hard delete).

#### 4. Quản lý Thẻ (Tagging System)
- Hỗ trợ tạo thẻ với bảng màu đa dạng (`CreateTagDialog`).
- Thanh chip lọc nhanh theo thẻ (`TagChipBar`).
- Menu thả xuống gán thẻ nhanh cho một hoặc nhiều tệp/thư mục được chọn (`TagSelectDropdown`, `useTagFilter`).

#### 5. Bảng điều khiển mới (Dashboard)
- Biểu đồ thống kê tải lên theo thời gian (`DashboardUploadChart`) hỗ trợ tooltip và khoảng thời gian linh hoạt.
- Chi tiết hoạt động từng ngày (`DashboardDayDetail`) với danh sách các tệp được nạp trong ngày.
- Bảng xếp hạng dung lượng và loại tệp sử dụng nhiều nhất (`DashboardRankList`).

#### 6. Thao tác tệp nâng cao trong My Drive
- **Drag & Drop Move**: Kéo thả tệp hoặc thư mục trực tiếp vào thư mục cha hoặc breadcrumb để di chuyển (`dragDropMove`).
- **Folder Navigation Cache**: Lưu vết breadcrumb và kích thước thư mục tức thời (`folderSummary`, `breadcrumb`).
- **Modular Shell**: Tách giao diện `VaultShell` nguyên khối thành các hook chuyên biệt (`useVaultActions`, `useVaultNavigation`, `useVaultSelection`).

---

### 🛠️ Cải tiến & Tối ưu hóa (Improvements & Refactoring)

- **Kiến trúc IPC & Modular Services**: Tách `vaultService.js` và IPC handlers thành các module chuyên biệt: `browseHandlers`, `duplicateHandlers`, `fileOpHandlers`, `transferHandlers`, `sharedVaultHandlers`.
- **Hiệu năng giao diện**:
  - Giảm thiểu re-render không cần thiết trên danh sách tệp lớn nhờ ảo hóa và memoization.
  - Tối ưu hóa bộ nhớ đệm cache metadata với `cacheEvictor`.
- **Hộp thoại Trợ giúp theo ngữ cảnh (HelpDialog)**: Bổ sung tài liệu hướng dẫn và phím tắt chi tiết cho từng tab chức năng.
- **Icon Pipeline tự động**: Bộ script `generate-icons.js`, `render-master-icon.js` và `verify-icons.js` giúp sinh ra đầy đủ các kích thước icon chuẩn cho macOS dmg/app và Windows exe.

---

### 🌐 Quốc tế hóa (Internationalization)

- Mọi chuỗi hiển thị đều được trích xuất vào `src/i18n/locales.js`.
- Bổ sung hơn 1.200 cụm từ đồng bộ song ngữ Việt - Anh.
- Chuẩn hóa thông báo lỗi, trạng thái kết nối, nhãn biểu đồ và các tooltip điều hướng.

---

### 🧪 Kiểm thử & Ổn định (Testing & Quality Assurance)

- Bổ sung hơn **25 bộ test tự động** (unit test & integration test) cho:
  - Phân luồng GDrive downloader, cache indexer, retry controller.
  - Phân mảnh Multi-part upload/download Telegram.
  - Trình quét trùng lặp SHA-256 và giải quyết xung đột khi khởi động (`resolveConflictsBoot`).
  - Thao tác kéo thả, breadcrumb và format thời gian chờ.

---

## 📦 Hướng dẫn cài đặt & Đóng gói (Installation & Build)

### Dành cho nhà phát triển (Developers)
```bash
# Cài đặt phụ thuộc
npm install

# Chạy môi trường phát triển Electron + Vite
npm run electron:dev

# Chạy toàn bộ test suite
npm run test:all
```

### Đóng gói ứng dụng (Production Builds)
```bash
# Đóng gói cho macOS (DMG)
npm run electron:build:mac

# Đóng gói cho Windows (NSIS Installer)
npm run electron:build:win

# Đóng gói đồng thời cả hai nền tảng
npm run electron:build:all
```

---

## 🏷️ Gợi ý lệnh gắn Git Tag (Tagging Command)

```bash
git tag -a v0.2.0 -m "Release v0.2.0: Modular Refactor, GDrive Cache Explorer & Dashboard Redesign"
git push origin v0.2.0
```
