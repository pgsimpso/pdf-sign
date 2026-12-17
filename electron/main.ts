import { app, BrowserWindow, dialog, ipcMain, Menu, shell } from 'electron';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

interface SignatureRecord {
  id: string;
  name: string;
  width: number;
  height: number;
  createdAt: string;
  sourceType: 'image' | 'drawn';
  inkColor: 'original' | 'black' | 'blue' | 'navy';
  fileName: string;
}

interface SignaturePayload {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
  sourceType: 'image' | 'drawn';
  inkColor: 'original' | 'black' | 'blue' | 'navy';
}

interface AppSettings {
  defaultDateFormat: 'MM/DD/YYYY' | 'YYYY-MM-DD' | 'MMM D, YYYY' | 'DD/MM/YYYY';
  visionProvider: 'local-ml' | 'gemini' | 'openai' | 'anthropic' | 'ollama';
  visionApiKey: string;
  visionModel: string;
  ollamaBaseUrl: string;
  autoDetectOnLoad: boolean;
  enableOcrFallback: boolean;
  detectionThreshold: number;
  activeSignatureId: string | null;
}

interface DiskMeta {
  signatures: SignatureRecord[];
  settings: AppSettings;
}

const DEFAULT_SETTINGS: AppSettings = {
  defaultDateFormat: 'MM/DD/YYYY',
  visionProvider: 'local-ml',
  visionApiKey: '',
  visionModel: '',
  ollamaBaseUrl: 'http://localhost:11434',
  autoDetectOnLoad: true,
  enableOcrFallback: true,
  detectionThreshold: 0.52,
  activeSignatureId: null,
};

let mainWindow: BrowserWindow | null = null;

function getStoreDir(): string {
  return path.join(app.getPath('userData'), 'signflow-vault');
}

function getSignaturesDir(): string {
  return path.join(getStoreDir(), 'signatures');
}

function getMetaPath(): string {
  return path.join(getStoreDir(), 'store.json');
}

async function ensureStoreDirs(): Promise<void> {
  await fs.mkdir(getSignaturesDir(), { recursive: true });
}

async function readDiskMeta(): Promise<DiskMeta> {
  await ensureStoreDirs();
  try {
    const raw = await fs.readFile(getMetaPath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<DiskMeta>;
    return {
      signatures: Array.isArray(parsed.signatures) ? parsed.signatures : [],
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
    };
  } catch {
    return {
      signatures: [],
      settings: { ...DEFAULT_SETTINGS },
    };
  }
}

async function writeDiskMeta(meta: DiskMeta): Promise<void> {
  await ensureStoreDirs();
  await fs.writeFile(getMetaPath(), JSON.stringify(meta, null, 2), 'utf-8');
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 960,
    minHeight: 640,
    title: 'SignFlow — Click-to-Sign PDF',
    backgroundColor: '#f1f5f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:5173';
  const distIndex = path.join(__dirname, '..', 'dist', 'index.html');

  if (!app.isPackaged && process.env.NODE_ENV !== 'production') {
    mainWindow.loadURL(devUrl).catch(() => {
      mainWindow?.loadFile(distIndex);
    });
  } else {
    mainWindow.loadFile(distIndex);
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupMenu(): void {
  const isMac = process.platform === 'darwin';
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' as const },
              { type: 'separator' as const },
              { role: 'services' as const },
              { type: 'separator' as const },
              { role: 'hide' as const },
              { role: 'hideOthers' as const },
              { role: 'unhide' as const },
              { type: 'separator' as const },
              { role: 'quit' as const },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [
        isMac ? { role: 'close' as const } : { role: 'quit' as const },
      ],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' as const },
        { role: 'redo' as const },
        { type: 'separator' as const },
        { role: 'cut' as const },
        { role: 'copy' as const },
        { role: 'paste' as const },
        { role: 'selectAll' as const },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' as const },
        { role: 'toggleDevTools' as const },
        { type: 'separator' as const },
        { role: 'resetZoom' as const },
        { role: 'zoomIn' as const },
        { role: 'zoomOut' as const },
        { type: 'separator' as const },
        { role: 'togglefullscreen' as const },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

const VLM_PROMPT = `You are a document layout vision analyzer for a PDF e-signature tool.
Inspect this rendered PDF page image and locate every BLANK signature field and BLANK date field intended for a signer to fill in.
Ignore already-printed dates in headers/paragraphs, and ignore labels that do not have a blank line/box for writing.

Return STRICT JSON ONLY (no markdown, no explanation) with this exact schema:
{
  "fields": [
    {
      "kind": "signature" | "date",
      "x": 0.12,
      "y": 0.74,
      "width": 0.30,
      "height": 0.045,
      "baselineY": 0.78,
      "label": "Signature",
      "pairGroup": 1,
      "confidence": 0.94
    }
  ]
}

Rules:
- Coordinates x, y, width, height, baselineY MUST be normalized floats in [0, 1] relative to page width and height, with origin (0,0) at top-left.
- The box should cover the WRITABLE BLANK area (above the underline or inside the signature/date box), NOT just the printed label underneath.
- Assign the same integer pairGroup to a signature blank and its corresponding paired date blank (e.g., Party A signature + Party A date = pairGroup 1; Party B signature + Party B date = pairGroup 2).
- If no signature or date blanks exist on this page, return {"fields": []}.`;

function extractJsonObject(text: string): { fields?: unknown[] } | null {
  const cleaned = text.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as { fields?: unknown[] };
  } catch {
    return null;
  }
}

async function runVlmDetection(req: {
  provider: 'gemini' | 'openai' | 'anthropic' | 'ollama';
  apiKey: string;
  model: string;
  ollamaBaseUrl: string;
  pageImageDataUrl: string;
}): Promise<{ ok: boolean; boxes?: unknown[]; error?: string }> {
  const base64Match = req.pageImageDataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  if (!base64Match) {
    return { ok: false, error: 'Invalid page image data URL.' };
  }
  const mimeType = base64Match[1];
  const base64Data = base64Match[2];

  try {
    let rawText = '';

    if (req.provider === 'gemini') {
      const model = req.model.trim() || 'gemini-2.5-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(req.apiKey)}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: VLM_PROMPT },
                { inline_data: { mime_type: mimeType, data: base64Data } },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.1,
            responseMimeType: 'application/json',
          },
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Gemini API error (${res.status}): ${await res.text()}` };
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      rawText = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    } else if (req.provider === 'openai') {
      const model = req.model.trim() || 'gpt-4o-mini';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${req.apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: VLM_PROMPT },
                { type: 'image_url', image_url: { url: req.pageImageDataUrl, detail: 'high' } },
              ],
            },
          ],
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `OpenAI API error (${res.status}): ${await res.text()}` };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      rawText = data.choices?.[0]?.message?.content ?? '';
    } else if (req.provider === 'anthropic') {
      const model = req.model.trim() || 'claude-3-5-sonnet-latest';
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': req.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          temperature: 0.1,
          messages: [
            {
              role: 'user',
              content: [
                {
                  type: 'image',
                  source: { type: 'base64', media_type: mimeType, data: base64Data },
                },
                { type: 'text', text: VLM_PROMPT },
              ],
            },
          ],
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Anthropic API error (${res.status}): ${await res.text()}` };
      }
      const data = (await res.json()) as {
        content?: Array<{ type: string; text?: string }>;
      };
      rawText = data.content?.find((c) => c.type === 'text')?.text ?? '';
    } else if (req.provider === 'ollama') {
      const base = (req.ollamaBaseUrl.trim() || 'http://localhost:11434').replace(/\/$/, '');
      const model = req.model.trim() || 'qwen2.5vl';
      const res = await fetch(`${base}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          prompt: VLM_PROMPT,
          images: [base64Data],
          stream: false,
          format: 'json',
        }),
      });
      if (!res.ok) {
        return { ok: false, error: `Ollama error (${res.status}): ${await res.text()}` };
      }
      const data = (await res.json()) as { response?: string };
      rawText = data.response ?? '';
    }

    const parsed = extractJsonObject(rawText);
    if (!parsed || !Array.isArray(parsed.fields)) {
      return { ok: false, error: 'Vision model did not return valid fields JSON.' };
    }
    return { ok: true, boxes: parsed.fields };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function registerIpcHandlers(): void {
  ipcMain.handle('pdf:open-dialog', async () => {
    const res = await dialog.showOpenDialog({
      title: 'Open PDF Document',
      properties: ['openFile'],
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const filePath = res.filePaths[0];
    const buf = await fs.readFile(filePath);
    return {
      filePath,
      fileName: path.basename(filePath),
      bytes: new Uint8Array(buf),
    };
  });

  ipcMain.handle('pdf:read-path', async (_event, filePath: string) => {
    if (!filePath || !filePath.toLowerCase().endsWith('.pdf')) return null;
    try {
      const buf = await fs.readFile(filePath);
      return {
        filePath,
        fileName: path.basename(filePath),
        bytes: new Uint8Array(buf),
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle(
    'pdf:save-dialog',
    async (_event, payload: { defaultName: string; bytes: number[] }) => {
      const res = await dialog.showSaveDialog({
        title: 'Save Signed PDF',
        defaultPath: payload.defaultName,
        filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
      });
      if (res.canceled || !res.filePath) {
        return { saved: false };
      }
      try {
        await fs.writeFile(res.filePath, Buffer.from(payload.bytes));
        return { saved: true, filePath: res.filePath };
      } catch (err) {
        return {
          saved: false,
          error: err instanceof Error ? err.message : 'Failed to write PDF file.',
        };
      }
    }
  );

  ipcMain.handle('shell:reveal', async (_event, filePath: string) => {
    if (filePath) shell.showItemInFolder(filePath);
  });

  ipcMain.handle('shell:open', async (_event, filePath: string) => {
    if (filePath) await shell.openPath(filePath);
  });

  ipcMain.handle('store:load', async () => {
    const meta = await readDiskMeta();
    const signatures: SignaturePayload[] = [];

    for (const rec of meta.signatures) {
      const imgPath = path.join(getSignaturesDir(), rec.fileName);
      try {
        const pngBuf = await fs.readFile(imgPath);
        signatures.push({
          id: rec.id,
          name: rec.name,
          width: rec.width,
          height: rec.height,
          createdAt: rec.createdAt,
          sourceType: rec.sourceType,
          inkColor: rec.inkColor,
          dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
        });
      } catch {
        // Skip orphaned signature metadata if PNG file was manually deleted
      }
    }

    return {
      signatures,
      settings: meta.settings,
    };
  });

  ipcMain.handle(
    'store:save-signatures',
    async (
      _event,
      payload: { signatures: SignaturePayload[]; activeSignatureId: string | null }
    ) => {
      const meta = await readDiskMeta();
      await ensureStoreDirs();

      const keptFiles = new Set<string>();
      const records: SignatureRecord[] = [];

      for (const sig of payload.signatures) {
        const safeId = sig.id.replace(/[^a-zA-Z0-9_-]/g, '');
        const fileName = `${safeId}.png`;
        keptFiles.add(fileName);

        const base64 = sig.dataUrl.replace(/^data:image\/png;base64,/, '');
        await fs.writeFile(
          path.join(getSignaturesDir(), fileName),
          Buffer.from(base64, 'base64')
        );

        records.push({
          id: sig.id,
          name: sig.name,
          width: sig.width,
          height: sig.height,
          createdAt: sig.createdAt,
          sourceType: sig.sourceType,
          inkColor: sig.inkColor,
          fileName,
        });
      }

      // Clean up deleted signature PNGs
      try {
        const existingFiles = await fs.readdir(getSignaturesDir());
        for (const f of existingFiles) {
          if (f.endsWith('.png') && !keptFiles.has(f)) {
            await fs.unlink(path.join(getSignaturesDir(), f)).catch(() => {});
          }
        }
      } catch {
        // Ignore cleanup errors
      }

      meta.signatures = records;
      meta.settings.activeSignatureId = payload.activeSignatureId;
      await writeDiskMeta(meta);
    }
  );

  ipcMain.handle('store:save-settings', async (_event, settings: AppSettings) => {
    const meta = await readDiskMeta();
    meta.settings = { ...DEFAULT_SETTINGS, ...settings };
    await writeDiskMeta(meta);
  });

  ipcMain.handle('vision:vlm-detect', async (_event, req) => {
    return runVlmDetection(req);
  });
}

app.whenReady().then(() => {
  setupMenu();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
