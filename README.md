# SignFlow — Cross-Platform Click-to-Sign PDF Desktop App

SignFlow brings DocuSign's guided click-to-sign experience to **any arbitrary PDF** — contracts, NDAs, leases, forms, and scanned PDFs — with local auto-extracted transparent signatures and Vision/ML hotspot detection.

## Key Features

- **Auto-Extract & Persist Transparent Signatures**:
  - Upload any photo, scan, or screenshot of your signature on paper (or dark-mode screen).
  - Adaptive 2-pass local illumination removal strips uneven lighting and shadows, preserves smooth anti-aliased ink with zero white halo, despeckles noise, and tightly auto-crops to transparent PNG.
  - Fine-tune ink finish (`Original Ink`, `Ink Black`, `Classic Blue`, `Executive Navy`), background sensitivity, and stroke weight — or draw directly on a velocity-weighted signature pad.
  - Persists your signature vault locally in the OS application data directory (`userData/signflow-vault`) across launches.
- **Vision/ML Signature & Paired Date Detection on Load**:
  - **Built-in Offline Local Vision + ML Engine (default)**: Combines pixel-level horizontal rule & whitespace analysis, PDF text & native AcroForm inspection, automatic local neural OCR fallback (`Tesseract.js`) for scanned/image-only PDFs, a 16-feature Multi-Layer Perceptron (`MLP`) classifier, and bipartite spatial pairing to match each signature blank to its paired date blank (supporting side-by-side rows, stacked vertical blocks, and multi-party columns while ignoring distractors like *Printed Name*, *Title*, or already-filled dates).
  - **Optional Vision LLM Upgrade**: Switch to **Google Gemini Vision**, **OpenAI Vision**, **Anthropic Claude Vision**, or **Local Ollama Vision** in Settings; returned bounding boxes automatically snap to detected visual baselines, with automatic fallback to Local Vision + ML.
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
npm run package
```
