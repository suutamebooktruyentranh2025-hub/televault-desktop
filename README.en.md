<p align="center">
  <img src="public/icon.png" alt="TeleVault Logo" width="100" height="100" style="border-radius: 20px;" />
</p>

<h1 align="center">TeleVault Desktop</h1>

<p align="center">
  <b>Transform your Telegram account into an unlimited cloud storage drive — manage files, sync Google Drive, detect duplicates, and run multi-threaded transfers on desktop.</b>
</p>

<p align="center">
  <a href="README.md"><b>Tiếng Việt</b></a> • <a href="README.en.md"><b>English</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-0.6.0-blue.svg" alt="Version 0.6.0" />
  <img src="https://img.shields.io/badge/Electron-34+-47848F?logo=electron&logoColor=white" alt="Electron" />
  <img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" />
  <img src="https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/TailwindCSS-v4-38B2AC?logo=tailwind-css&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-lightgrey.svg" alt="Platform" />
  <img src="https://img.shields.io/badge/license-MIT-green.svg" alt="MIT License" />
</p>

---

## 📖 Overview

**TeleVault Desktop** is a cross-platform desktop application built with Electron, React 19, and Telegram TDLib. It turns your private or shared Telegram channels into a Google Drive-inspired cloud file manager — supporting automatic splitting for files larger than 2 GB, blazing-fast local SQLite indexing, one-way Google Drive sync, and real-time analytics.

---

## ✨ Key Features

### 1. ☁️ Unlimited Storage Vaults (Personal & Shared)
* **Private & Shared Vaults**: Upload, organize folders, and download files seamlessly across your personal Telegram Vault channel or shared channels.
* **Automatic >2 GB File Splitting**: Automatically splits files exceeding Telegram's limit into SHA-256 verified parts and reassembles them transparently on download.
* **Virtual File System & Tags**: Nested folders, drag-and-drop moves, renaming, color-coded folder tags, instant search, and a Trash bin with restore & permanent delete.
* **Fast Local Indexing**: Metadata and folder trees are indexed locally with `better-sqlite3` for near-instant navigation across tens of thousands of files.

### 2. 🔄 One-Way Google Drive Sync (Drive → TeleVault)
* **Clean Workspace + Activity Drawer**: Separates the Drive folder explorer, unified activity view (`Queue · Errors · History`), and slide-over Settings drawer.
* **MD5 / SHA-256 Deduplication**: Automatically skips files already present in the target Personal or Shared Vault.
* **Adaptive Throttling & Recovery**: Supports scheduled polling, pause/resume, automatic Telegram Flood Wait handling, and batch retry for failed items.

### 3. 📊 Dashboard & Duplicate Scanner
* **Bento Dashboard**: Real-time totals for files and storage, compact 7/30-day upload trend chart (by file count or bytes), per-day drilldown, and Top Folders / Top Files leaderboards.
* **Duplicate Scanner**: Detects exact-path duplicates, conflict-named copies, and identical SHA-256 content across folders to help reclaim wasted storage.

### 4. ⚡ Multi-Threaded Transfers & Local Folder Sync
* **Unified Transfers Workspace**: Real-time upload/download tracking with speed (`MB/s`), ETA, pause/resume, and quick folder navigation.
* **Local Folder Sync**: Watches local directories via `chokidar` with support for upload-only and two-way sync modes.

### 5. 🎨 Multi-Account, Backups & 12 Color Themes
* **Multi-Account Telegram**: Sign in and switch smoothly between multiple Telegram accounts.
* **Backup & Restore**: Export/import `.televault-backup.zip` archives containing `index.db` and sync progress to migrate machines without re-scanning.
* **12 Curated Themes & Bilingual UI**: Full Light/Dark mode support, 12 preset themes, symmetric Vietnamese/English localization, and built-in GitHub Releases auto-updater.

---

## 🖥️ System Requirements

| Platform | Architecture | Minimum OS Version |
|---|---|---|
| **Windows** | x64 | Windows 10 (1809 or later) or Windows 11 |
| **macOS** | Apple Silicon (`arm64`) | macOS 12 Monterey or later |
| **macOS** | Intel (`x64`) | macOS 11 Big Sur or later |

---

## 🛠️ Tech Stack

* **Application Shell**: [Electron](https://www.electronjs.org/) (v34+) on Node.js
* **Frontend**: [React 19](https://react.dev/), [Vite 8](https://vitejs.dev/)
* **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
* **Local Database**: [better-sqlite3](https://github.com/WiseLibs/better-sqlite3)
* **Telegram Client**: [tdl](https://github.com/Bannerets/tdl) + [prebuilt-tdlib](https://github.com/nicola17/prebuilt-tdlib)
* **File System Watcher**: [chokidar](https://github.com/paulmillr/chokidar)

---

## 🚀 Developer Guide

### Prerequisites
* [Node.js](https://nodejs.org/) `>= 20.0.0`
* [npm](https://www.npmjs.com/) `>= 10.0.0`
* [Git](https://git-scm.com/)

### Environment Setup

1. **Clone the repository**:
   ```bash
   git clone https://github.com/suutamebooktruyentranh2025-hub/televault-desktop.git
   cd televault-desktop
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```
   > **Note on Native Modules:** `npm install` automatically runs `electron-rebuild` so `better-sqlite3` matches Electron's ABI. If you encounter a `NODE_MODULE_VERSION` mismatch after switching Node/Electron versions, run:
   ```bash
   npm run postinstall
   ```

### Running in Development Mode

Launch the Vite dev server together with the Electron desktop app:

```bash
npm run electron:dev
```

### Running Tests & Verification

```bash
# Run @televault/core unit tests
npm test

# Run the full test suite (core + electron + src via Electron Node runtime)
npm run test:all

# Build production frontend bundle (Vite)
npm run build
```

### Packaging for Release

```bash
# Build macOS installer (.dmg)
npm run electron:build:mac

# Build Windows installer (.exe NSIS)
npm run electron:build:win

# Build for all platforms (requires macOS)
npm run electron:build:all
```

---

## 📂 Project Structure

```text
├── build/                  # App icons (.icns, .ico, .png) for macOS & Windows
├── docs/                   # Design specs and implementation plans
├── electron/               # Electron Main Process
│   ├── assets/             # Electron app assets
│   ├── lib/
│   │   ├── auth/           # Account manager & Telegram API credential store
│   │   ├── backup/         # ZIP backup export & restore
│   │   ├── db/             # SQLite indexDb & local queries
│   │   ├── gdrive/         # Google Drive scanner, cache delta, downloader & sync
│   │   ├── ipc/            # Main <-> Renderer IPC handlers
│   │   ├── protocol/       # Secure tv-local:// protocol handler
│   │   ├── sync/           # Local folder watcher (chokidar) & sync engine
│   │   ├── telegram/       # TDLib bootstrap, authService, channelService, coordinator
│   │   ├── transfer/       # Transfer queue & throughput metrics
│   │   ├── updater/        # GitHub Releases update checker & installer
│   │   └── vault/          # Vault operations, >2GB split/merge, Shared Vaults
│   ├── main.js             # Electron entry point
│   └── preload.js          # Secure Context Bridge preload script
├── packages/
│   └── televault-core/     # Core library (captionCodec, vaultTree, duplicateScanner, dashboard)
├── public/                 # Static assets & app avatar (icon.png)
├── scripts/                # Native prep, icon generation, release notes & test runner
├── src/                    # React 19 UI (Renderer Process)
│   ├── components/         # Shared UI components (BrowserScreen, Dashboard, Dialogs...)
│   ├── context/            # I18nContext, ThemeContext, DialogContext, ToastContext
│   ├── hooks/              # Custom IPC state hooks
│   ├── i18n/               # Symmetric Vietnamese & English dictionaries
│   ├── screens/            # Main screens (Dashboard, GDrive, Transfers, Settings...)
│   ├── theme/              # 12-theme preset engine
│   └── utils/              # Pure helpers & unit tests
└── vite.config.js          # Vite bundler config
```

---

## 🤝 Contributing

Contributions, bug reports, and pull requests are warmly welcomed!
1. Fork the repository.
2. Create a feature branch (`git checkout -b feature/AmazingFeature`).
3. Commit your changes (`git commit -m 'feat: add AmazingFeature'`).
4. Push to your branch (`git push origin feature/AmazingFeature`).
5. Open a Pull Request on GitHub.

---

## 💬 Support & Contact

TeleVault Desktop is maintained by the admin of **Sưu tầm Ebook truyện tranh**.
* **Email**: suutamebooktruyentranh@gmail.com
* **Telegram (Admin)**: [@alexdandan](https://t.me/alexdandan)
* **Telegram Channel**: [Sưu tầm Ebook truyện tranh](https://t.me/suutamebooktruyentranh)

---

## 📜 License & Disclaimer

* Distributed under the open-source **[MIT License](LICENSE)**.
* **Disclaimer**: This software is intended for personal storage and legitimate data backup. Please comply with Telegram and Google Drive terms of service and respect digital content copyrights.
