# Yellowtab Feature Map

Shared user-facing vocabulary for Yellowtab's screens, controls, workflows, keyboard shortcuts, and architectural boundaries.

## 1. Surfaces & Components

| Surface | Component | When Visible | Primary User Actions |
| --- | --- | --- | --- |
| **Top Bar** | `src/components/TopBar.tsx` | Always | Hamburger menu, Home brand button, Open PDF, open filename badge, Sign/Initial/Date/Text tools + Text Style popover, Zoom controls, Undo/Redo, Signature/Initials vault buttons, Settings button, Save button |
| **Update Banner** | `src/components/UpdateBanner.tsx` | Electron when an update is available, downloading, or ready | Download/Open update, Restart & Update, Dismiss |
| **Welcome Screen** | `src/components/WelcomeScreen.tsx` | No PDF loaded | Drag-and-drop PDF dropzone, Open PDF button, Recent drafts list (Resume, Remove draft, Clear with two-step confirm) |
| **PDF Workspace** | `src/components/PdfWorkspace.tsx` | PDF loaded | Collapsible left sidebar (Placed Items list + Pages jump list + Draft/Export status footer), floating placement mode pill, virtualized scrollable PDF page stack |
| **Page Overlay** | `src/components/PageOverlay.tsx` | Per rendered PDF page | Click-to-place active tool, drag-to-move, bottom-right handle drag-to-resize, top handle drag-to-rotate (`Shift` snaps 15°, double-click resets `0°`), inline text/date editing, date picker + deduplicated today presets, floating object style/rotation bar |
| **Signature Studio Modal** | `src/components/SignatureStudioModal.tsx` | Clicking Signature/Initials in Top Bar or choosing Sign/Initial without an active asset | Switch Signature vs Initials vault, select/delete saved assets, create via **Image** (upload/drop/paste + sensitivity/weight/ink controls), **Draw** (velocity-weighted ink canvas), or **Type** (initials font styles + ink swatches) |
| **Settings Modal** | `src/components/SettingsModal.tsx` | Clicking Settings gear or Menu → Settings | Default date format, default text style (`Match PDF` auto vs fixed pt, font, bold/italic, color), Privacy toggles (Auto-save drafts, Clear after export, Flatten PDF, Clear drafts), Updates (Stable vs Beta track, Check on launch, Check/Download/Restart) |
| **Toast Container** | `src/components/ToastContainer.tsx` | Transient notifications (`aria-live="polite"`) | Status/error feedback; post-export `Open` and `Show` file actions in Electron |
| **Error Boundary** | `src/components/ErrorBoundary.tsx` | Unhandled renderer error | Recovery screen with Reload action |

## 2. Core User Flows & State Transitions

1. **Open / Resume Document**
   - `WelcomeScreen` (Open button, drag-drop `.pdf`, or click Recent draft) → flushes any previous active draft → loads PDF via `pdfjs-dist` (`loadPdfDocument`) and estimates document baseline text size → enters `PdfWorkspace`.
   - Switching or closing a PDF calls `pdfDoc.destroy()` to release PDF.js worker memory.
2. **Place & Edit Stamps**
   - Select tool (`Sign`, `Initial`, `Date`, `Text`) → cursor turns crosshair + floating `Place <Tool>` pill appears → click on any page to place stamp → tool resets to `select`.
   - Missing signature/initials opens `SignatureStudioModal` and resumes the pending placement tool after saving/selecting an asset.
   - Dragging/resizing/rotating uses pointer capture + local overlay preview (no full-app re-render per pointer frame), committing a single undo snapshot on `pointerup`.
   - Clicking a text/date stamp enters inline editing; clearing an empty text stamp on blur removes it automatically.
3. **Draft Auto-Save & Export**
   - Edits bump a monotonic revision counter and debounce auto-save to the encrypted local vault (`userData/yellowtab-vault/sessions/`).
   - Export supports lossless vector overlay (`exportSignedPdf` via `pdf-lib`) or flattened raster PDF (`exportFlattenedPdf`, strips metadata and works on owner-password-locked PDFs).
   - Optional `Clear after export` deletes the local draft immediately upon successful save.

## 3. Keyboard Shortcuts

| Shortcut | Context | Action |
| --- | --- | --- |
| `Ctrl/⌘ + O` | No modal open | Open PDF dialog |
| `Ctrl/⌘ + S` | PDF open, no modal | Export / Save signed PDF |
| `Ctrl/⌘ + Z` | PDF open, outside input, no modal | Undo |
| `Ctrl + Y` or `Ctrl/⌘ + Shift + Z` | PDF open, outside input, no modal | Redo |
| `Ctrl/⌘ + +` / `-` / `0` | PDF open, no modal | Zoom in / Zoom out / Reset 100% |
| `S` / `I` / `D` / `T` | PDF open, outside input, no modal | Toggle Sign / Initial / Date / Text tool |
| `Arrow keys` (`+ Shift` for larger step) | Stamp selected, outside input, no modal | Nudge stamp position |
| `[` / `]` or `Alt + Left/Right` (`+ Shift` for 5°) | Stamp selected, outside input, no modal | Rotate selected stamp |
| `Delete` / `Backspace` | Stamp selected, outside input, no modal | Delete selected stamp |
| `Escape` | Modal open / Editing / Tool active / Selected | Closes open modal first; otherwise exits edit mode, cancels tool, and deselects |
| `F11` (`⌃⌘F` on macOS) | Desktop window | Toggle fullscreen |

## 4. Process Boundaries & Guardrails

- **`shared/`**: Runtime-agnostic contracts (`types.ts`, `settings.ts`, `csp.ts`) shared by renderer, preload, main, and Vite config. Zero React, Electron, or Node imports.
- **`src/` (Renderer)**: Strictly sandboxed (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`). ESLint blocks importing `electron/` or Node built-ins; `src/components/` blocks raw `useEffect` and raw timers (`setTimeout`/`setInterval`/`requestAnimationFrame`).
- **`electron/` (Main & Preload)**: ESLint blocks importing `src/` or React. All IPC handlers enforce `assertTrustedSender`, `webRequest` allowlists renderer URLs, and vault files use OS `safeStorage` + AES-256-GCM.
- **Verification commands**:
  - `npm run verify`: ESLint guardrails + strict TypeScript (`src`, `shared`, `electron`, `tests`) + Vitest unit/AST/property tests + Vite & Electron build.
  - `npm run verify:e2e`: Launches the real compiled Electron desktop app via Playwright CDP, exercises Welcome → Drop PDF → Draw Signature → Place Stamps → Undo/Redo → Settings → Export, and saves visual screenshots.
