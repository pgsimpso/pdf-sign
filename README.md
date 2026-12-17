# Yellowtab — Cross-Platform Click-to-Sign PDF Desktop App

Yellowtab brings DocuSign's guided click-to-sign experience to **any arbitrary PDF** — contracts, NDAs, leases, forms, and scanned PDFs — with local auto-extracted transparent signatures and Vision/ML hotspot detection.

## Key Features

- **Auto-Extract & Persist Transparent Signatures**:
  - Upload any photo, scan, or screenshot of your signature on paper (or dark-mode screen).
  - Adaptive 2-pass local illumination removal strips uneven lighting and shadows, preserves smooth anti-aliased ink with zero white halo, despeckles noise, and tightly auto-crops to transparent PNG.
  - Fine-tune ink finish (`Original Ink`, `Ink Black`, `Classic Blue`, `Executive Navy`), background sensitivity, and stroke weight — or draw directly on a velocity-weighted signature pad.
  - Persists your signature vault locally in the OS application data directory (`userData/yellowtab-vault`) across launches.
- **100% Local Offline Vision/ML Signature & Paired Date Detection on Load**:
  - **Built-in Offline Local Vision + ML Engine**: Runs strictly locally on standard laptop CPUs with zero cloud calls or API keys. Combines pixel-level horizontal rule & whitespace analysis, PDF text & native AcroForm inspection, automatic local neural OCR fallback (`Tesseract.js`) for scanned/image-only PDFs, a 16-feature Multi-Layer Perceptron (`MLP`) classifier, and bipartite spatial pairing to match each signature blank to its paired date blank (supporting side-by-side rows, stacked vertical blocks, and multi-party columns while ignoring distractors like *Printed Name*, *Title*, or already-filled dates).
- **DocuSign Click-to-Sign UX & Lossless Save**:
  - Guided floating yellow **Start / Next** flag jumps directly to each unsigned signature blank.
  - Hovering a golden **Sign** hotspot highlights its paired **Date** blank with a visual link.
  - **One click** stamps your transparent signature cleanly onto the baseline AND inserts an inline-editable today's date (click the date to edit text, pick a date, or switch formats).
  - Drag to reposition, corner-drag to resize, undo (`Ctrl/Cmd+Z`), manual placement (`+ Sign`, `+ Date`, `+ Text`), and lossless PDF export (`pdf-lib`, `Ctrl/Cmd+S`) that preserves original vectors and selectable text.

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

- **Default Behavior**: Every launch silently checks GitHub Releases for a newer version. When an update is available, Yellowtab displays a top banner with a **Download** button, shows download progress, and prompts **Restart Now** (or installs automatically on next quit).
- **Opt Out / Manual Check**: Open **Settings → Updates** to toggle **Check on launch** off or click **Check Now** anytime.
- **Configuring Your Hosting Repo**:
  1. Set your GitHub `owner` and `repo` in `electron-builder.yml` (under `publish:`) and update `repository` / `homepage` in `package.json`.
  2. Push a version tag to trigger [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds Windows, macOS, and Linux installers and publishes them (along with `latest*.yml` and `.blockmap` delta files) to GitHub Releases:
     ```bash
     npm version patch
     git push origin master --follow-tags
     ```
  3. *(Optional)* To point the app at a custom static HTTP server (S3, Cloudflare R2, etc.) instead of GitHub Releases, set `YELLOWTAB_UPDATE_URL=https://your-host/updates/` at runtime or change `publish` in `electron-builder.yml` to `provider: generic`.
