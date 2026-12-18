# Yellowtab — Cross-Platform Fill & Sign PDF Desktop App

Yellowtab makes it fast and simple to fill out and sign **any PDF** — contracts, NDAs, leases, forms, and scanned PDFs — with locally saved transparent signatures, initials, dates, and custom text.

![Yellowtab demo — draw and save a signature, drag and drop a PDF, place signature, date, and text, and export](docs/demo.gif)

## Key Features

- **Auto-Extract & Persist Transparent Signatures & Initials**:
  - Upload any photo, scan, or screenshot of your signature on paper (or dark-mode screen).
  - Adaptive 2-pass local illumination removal strips uneven lighting and shadows, preserves smooth anti-aliased ink with zero white halo, despeckles noise, and tightly auto-crops to transparent PNG.
  - Fine-tune ink finish (`Original Ink`, `Ink Black`, `Classic Blue`, `Executive Navy`), background sensitivity, and stroke weight — or draw directly on a velocity-weighted pad, or type styled initials.
  - Persists your vault locally in the OS application data directory (`userData/yellowtab-vault`) across launches.
- **Simple Form Filling & Lossless Save**:
  - Four focused tools right in the toolbar (with single-key shortcuts): **Sign** (`S`), **Initial** (`I`), **Date** (`D`), and **Text** (`T`).
  - Click anywhere on any page to place an item; custom text opens immediately for inline typing, and dates include a quick picker and format presets.
  - Drag to reposition, corner-drag to resize, rotate to match tilted scans, adjust text size (`A−` / `A+`), undo (`Ctrl/Cmd+Z`), and export a lossless PDF (`pdf-lib`, `Ctrl/Cmd+S`) that preserves original vectors and selectable text.

## Scripts

```bash
# Install dependencies
npm install

# Run desktop app in development mode (Vite + Electron)
npm run dev

# Build production renderer + Electron main process and launch
npm start

# Run TypeScript typecheck and unit/integration tests
npm run typecheck
npm test

# Package cross-platform desktop installers (Windows NSIS/Portable, macOS DMG/ZIP, Linux AppImage/DEB)
npm run package:win     # Windows installer (.exe) + portable (.exe) + latest.yml
npm run package:mac     # macOS DMG + ZIP + latest-mac.yml (run on macOS)
npm run package:linux   # Linux AppImage + DEB + latest-linux.yml (run on Linux)
```

## Installers & Auto-Updates

Yellowtab uses `electron-builder` and `electron-updater` to distribute native installers for **Windows** (NSIS wizard `.exe` + Portable `.exe`), **macOS** (`.dmg` + `.zip`), and **Linux** (`.AppImage` + `.deb`), with automatic update checks backed by **GitHub Releases**.

- **Release Tracks (Stable & Beta)**:
  - **Stable (default)**: Every launch silently checks GitHub Releases for the latest official stable release. Beta pre-releases are ignored unless opted in.
  - **Beta (opt-in)**: Open **Settings → Updates** and choose **Beta** under **Release track** to receive automatic preview builds published on every push to `master` (`vX.Y.Z-beta.N`) as well as newer stable releases. Only the **3 most recent** beta releases are retained on GitHub Releases (older beta releases and their tags are automatically pruned when a new beta is published). You can switch back to **Stable** at any time (if you are currently on a beta build, Yellowtab will offer switching back to the latest stable release).
- **Opt Out / Manual Check**: Open **Settings → Updates** to toggle **Check on launch** off or click **Check Now** anytime.
- **Publishing Releases**:
  1. Set your GitHub `owner` and `repo` in `electron-builder.yml` (under `publish:`) and update `repository` / `homepage` in `package.json`.
  2. [`.github/workflows/release.yml`](.github/workflows/release.yml) builds Windows, macOS, and Linux installers and publishes them (along with `latest*.yml` or `beta*.yml` and `.blockmap` delta files) to GitHub Releases:
     ```bash
     # Beta release — automatic on every push to master
     # Publishes v<next-patch>-beta.<run_number> as a GitHub Pre-release and keeps the 3 most recent betas
     git push origin master

     # Stable release (published as a full GitHub Release on the stable track)
     npm version patch    # or minor / major (e.g. 1.2.3)
     git push origin master --follow-tags
     ```
  3. *(Optional)* To enable code signing and notarization in CI, configure the relevant GitHub Actions repository secrets:
     - **Windows**: `WIN_CSC_LINK`, `WIN_CSC_KEY_PASSWORD`, and `WIN_PUBLISHER_NAME` (full Distinguished Name for `electron-updater` Authenticode verification).
     - **macOS**: `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, and `APPLE_TEAM_ID` (enables Developer ID signing and notarization with `build/entitlements.mac.plist`).
  4. *(Optional)* To point the app at a custom static HTTP server (S3, Cloudflare R2, etc.) instead of GitHub Releases, set `YELLOWTAB_UPDATE_URL=https://your-host/updates/` in development or change `publish` in `electron-builder.yml` to `provider: generic`.
