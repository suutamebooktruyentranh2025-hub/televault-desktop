<p align="center">
  <img src="public/icon.png" alt="TeleVault Logo" width="100" height="100" style="border-radius: 20px;" />
</p>

<h1 align="center">TeleVault Desktop</h1>

<p align="center">
  <b>Biến tài khoản Telegram thành ổ đĩa lưu trữ đám mây không giới hạn — quản lý file, đồng bộ Google Drive, chống trùng lặp và truyền tải đa luồng ngay trên máy tính.</b>
</p>

<p align="center">
  <a href="README.md"><b>Tiếng Việt</b></a> • <a href="README.en.md"><b>English</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/phiên%20bản-0.6.0-blue.svg" alt="Phiên bản 0.6.0" />
  <img src="https://img.shields.io/badge/Electron-34+-47848F?logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/TailwindCSS-v4-38B2AC?logo=tailwind-css&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/nền%20tảng-macOS%20%7C%20Windows-lightgrey.svg" alt="Nền tảng" />
  <img src="https://img.shields.io/badge/giấy%20phép-MIT-green.svg" alt="Giấy phép MIT" />
</p>

---

## 📖 Giới Thiệu Tổng Quan

**TeleVault Desktop** là ứng dụng máy tính đa nền tảng được xây dựng trên Electron, React 19 và TDLib của Telegram. Ứng dụng biến kênh Telegram cá nhân hoặc kênh chia sẻ thành một kho lưu trữ tệp tin trực quan lấy cảm hứng từ Google Drive — hỗ trợ chia nhỏ tệp lớn hơn 2 GB, đánh chỉ mục siêu tốc bằng SQLite, đồng bộ một chiều từ Google Drive và theo dõi thống kê theo thời gian thực.

---

## ✨ Các Tính Năng Nổi Bật

### 1. ☁️ Kho Lưu Trữ Không Giới Hạn (Vault & Shared Vaults)
* **Private Vault & Shared Vaults**: Upload, tổ chức thư mục và tải xuống trực tiếp trên kênh Telegram Vault cá nhân hoặc các kênh chia sẻ được cấp quyền.
* **Tự Động Chia Nhỏ File Lớn (> 2 GB)**: Tự động tách tệp vượt ngưỡng Telegram thành các phần có mã kiểm tra SHA-256 và ghép lại nguyên vẹn khi tải về.
* **Hệ Thống File Ảo & Gắn Thẻ (Tags)**: Hỗ trợ tạo thư mục lồng nhau, kéo-thả di chuyển, đổi tên, gắn thẻ màu sắc, tìm kiếm tức thì và quản lý Thùng rác (khôi phục hoặc dọn sạch).
* **Chỉ Mục Cục Bộ Siêu Nhanh**: Siêu dữ liệu và cây thư mục được lưu cục bộ bằng `better-sqlite3` giúp duyệt kho hàng chục nghìn tệp gần như tức thì.

### 2. 🔄 Đồng Bộ Google Drive Một Chiều (Drive → TeleVault)
* **Không Gian Làm Việc Gọn Gàng (Workspace + Activity Drawer)**: Tách biệt cây thư mục Drive, bảng hoạt động (`Hàng đợi · Lỗi · Lịch sử`) và ngăn Cấu hình trượt ngang.
* **Chống Trùng Lặp Bằng MD5 / SHA-256**: Tự động bỏ qua tệp đã tồn tại trong Vault đích (hỗ trợ cả Personal Vault và Shared Vault).
* **Kiểm Soát Tốc Độ & Tự Phục Hồi**: Hỗ trợ quét định kỳ, tạm dừng/tiếp tục, tự động giãn nhịp khi gặp Telegram Flood Wait và thử lại hàng loạt các mục lỗi.

### 3. 📊 Bảng Điều Khiển & Quét Tệp Trùng Lặp
* **Bento Dashboard Trực Quan**: Thống kê tổng số tệp, tổng dung lượng, biểu đồ xu hướng upload 7/30 ngày (theo số file hoặc dung lượng), xem chi tiết từng ngày và bảng xếp hạng Top thư mục / Top file.
* **Quét & Dọn Tệp Trùng Lặp**: Phát hiện chính xác tệp trùng đường dẫn, xung đột tên hoặc trùng nội dung SHA-256 để giữ lại bản chuẩn và dọn bớt dung lượng thừa.

### 4. ⚡ Truyền Tải Đa Luồng & Đồng Bộ Thư Mục Cục Bộ
* **Hàng Đợi Truyền Tải Hợp Nhất**: Theo dõi tiến độ upload/download thời gian thực kèm tốc độ (`MB/s`), thời gian ước tính (`ETA`), tạm dừng/tiếp tục và mở nhanh thư mục đích.
* **Đồng Bộ Thư Mục Máy Tính (Local Folder Sync)**: Theo dõi thay đổi tệp trên máy bằng `chokidar` với tùy chọn một chiều hoặc hai chiều.

### 5. 🎨 Đa Tài Khoản, Sao Lưu & 12 Chủ Đề Màu
* **Đa Tài Khoản Telegram**: Đăng nhập và chuyển đổi mượt mà giữa nhiều tài khoản Telegram trên cùng một ứng dụng.
* **Sao Lưu & Khôi Phục (Backup/Restore)**: Xuất/nhập tệp `.televault-backup.zip` chứa `index.db` và tiến trình đồng bộ để chuyển máy không cần quét lại từ đầu.
* **12 Chủ Đề Màu & Song Ngữ Vi/En**: Hỗ trợ đầy đủ Light/Dark mode, 12 bảng màu thiết kế sẵn, tiếng Việt & tiếng Anh, cùng trình kiểm tra & cài đặt cập nhật tự động qua GitHub Releases.

---

## 🖥️ Yêu Cầu Hệ Thống

| Nền tảng | Kiến trúc chip | Phiên bản hệ điều hành tối thiểu |
|---|---|---|
| **Windows** | x64 | Windows 10 (bản 1809 trở lên) hoặc Windows 11 |
| **macOS** | Apple Silicon (`arm64`) | macOS 12 Monterey trở lên |
| **macOS** | Intel (`x64`) | macOS 11 Big Sur trở lên |

---

## 🛠️ Công Nghệ Nền Tảng

* **Nhân Ứng Dụng**: [Electron](https://www.electronjs.org/) (v34+) chạy trên Node.js
* **Giao Diện Frontend**: [React 19](https://react.dev/), [Vite 8](https://vitejs.dev/)
* **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
* **Cơ Sở Dữ Liệu Cục Bộ**: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3)
* **Giao Tiếp Telegram**: [tdl](https://github.com/Bannerets/tdl) + [prebuilt-tdlib](https://github.com/nicola17/prebuilt-tdlib)
* **Theo Dõi Hệ Thống Tệp**: [chokidar](https://github.com/paulmillr/chokidar)

---

## 🚀 Hướng Dẫn Dành Cho Lập Trình Viên

### Yêu Cầu Cài Đặt
* [Node.js](https://nodejs.org/) phiên bản `>= 20.0.0`
* [npm](https://www.npmjs.com/) phiên bản `>= 10.0.0`
* [Git](https://git-scm.com/)

### Cài Đặt Môi Trường

1. **Clone repository về máy**:
   ```bash
   git clone https://github.com/suutamebooktruyentranh2025-hub/televault-desktop.git
   cd televault-desktop
   ```

2. **Cài đặt các gói phụ thuộc**:
   ```bash
   npm install
   ```
   > **Lưu ý về Native Modules:** `npm install` sẽ tự động chạy `electron-rebuild` để biên dịch `better-sqlite3` khớp ABI của Electron. Nếu gặp lỗi `NODE_MODULE_VERSION` sau khi đổi phiên bản Node/Electron, hãy chạy lại:
   ```bash
   npm run postinstall
   ```

### Chạy Môi Trường Phát Triển (Dev Mode)

Khởi chạy Vite dev server cùng ứng dụng desktop Electron:

```bash
npm run electron:dev
```

### Chạy Kiểm Thử & Kiểm Tra Build

```bash
# Chạy unit test của @televault/core
npm test

# Chạy toàn bộ test suite (core + electron + src qua Electron Node runtime)
npm run test:all

# Build frontend production bundle (Vite)
npm run build
```

### Đóng Gói Ứng Dụng (Build & Release)

```bash
# Đóng gói cho macOS (.dmg)
npm run electron:build:mac

# Đóng gói cho Windows (.exe NSIS)
npm run electron:build:win

# Đóng gói cho cả hai nền tảng (chạy trên macOS)
npm run electron:build:all
```

---

## 📂 Cấu Trúc Thư Mục Dự Án

```text
├── build/                  # Biểu tượng (.icns, .ico, .png) cho macOS & Windows
├── docs/                   # Tài liệu thiết kế và kế hoạch triển khai
├── electron/               # Main Process của Electron
│   ├── assets/             # Tài nguyên ứng dụng Electron
│   ├── lib/
│   │   ├── auth/           # Quản lý tài khoản & thông tin đăng nhập Telegram API
│   │   ├── backup/         # Đóng gói & khôi phục bản sao lưu ZIP
│   │   ├── db/             # SQLite indexDb & truy vấn cục bộ
│   │   ├── gdrive/         # Quét, cache delta, tải/đồng bộ Google Drive
│   │   ├── ipc/            # Các IPC handlers giao tiếp giữa Main & Renderer
│   │   ├── protocol/       # Xử lý giao thức tv-local:// an toàn
│   │   ├── sync/           # Đồng bộ thư mục cục bộ (chokidar + syncEngine)
│   │   ├── telegram/       # TDLib bootstrap, authService, channelService, coordinator
│   │   ├── transfer/       # Hàng đợi truyền tải & đo lường tốc độ
│   │   ├── updater/        # Kiểm tra & tải cập nhật từ GitHub Releases
│   │   └── vault/          # Nghiệp vụ Vault, chia nhỏ/ghép file >2GB, Shared Vault
│   ├── main.js             # Điểm khởi động chính của Electron
│   └── preload.js          # Cầu nối Context Bridge bảo mật
├── packages/
│   └── televault-core/     # Thư viện lõi (captionCodec, vaultTree, duplicateScanner, dashboard)
├── public/                 # Tài nguyên tĩnh & avatar ứng dụng (icon.png)
├── scripts/                # Script chuẩn bị native libs, icon, release notes & test runner
├── src/                    # Giao diện người dùng React 19 (Renderer Process)
│   ├── components/         # Các component dùng chung (BrowserScreen, Dashboard, Dialogs...)
│   ├── context/            # I18nContext, ThemeContext, DialogContext, ToastContext
│   ├── hooks/              # Custom hooks đồng bộ state qua IPC
│   ├── i18n/               # Từ điển đa ngôn ngữ đối xứng (vi / en)
│   ├── screens/            # Các màn hình chính (Dashboard, GDrive, Transfers, Settings...)
│   ├── theme/              # Bộ áp dụng 12 chủ đề màu
│   └── utils/              # Các helper thuần & unit test
└── vite.config.js          # Cấu hình đóng gói Vite
```

---

## 🤝 Đóng Góp Phát Triển

Mọi đóng góp, báo cáo lỗi (issue) và pull request đều được hoan nghênh!
1. Fork dự án về tài khoản của bạn.
2. Tạo nhánh tính năng mới (`git checkout -b feature/TinhNangMoi`).
3. Commit thay đổi (`git commit -m 'feat: them TinhNangMoi'`).
4. Đẩy lên nhánh của bạn (`git push origin feature/TinhNangMoi`).
5. Tạo Pull Request trên GitHub.

---

## 💬 Hỗ Trợ & Liên Hệ

TeleVault Desktop được phát triển và bảo trì bởi admin của **Sưu tầm Ebook truyện tranh**.
* **Email**: suutamebooktruyentranh@gmail.com
* **Telegram (Admin)**: [@alexdandan](https://t.me/alexdandan)
* **Telegram Channel**: [Sưu tầm Ebook truyện tranh](https://t.me/suutamebooktruyentranh)

---

## 📜 Giấy Phép & Tuyên Bố Miễn Trừ Trách Nhiệm

* Dự án được phát hành dưới giấy phép nguồn mở **[MIT License](LICENSE)**.
* **Tuyên bố**: Phần mềm được xây dựng phục vụ mục đích lưu trữ cá nhân và sao lưu dữ liệu hợp pháp. Vui lòng tuân thủ điều khoản dịch vụ của Telegram, Google Drive và tôn trọng bản quyền nội dung số.
