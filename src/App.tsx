import React, { useCallback, useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import type {
  AppSettings,
  DetectedField,
  PdfPageInfo,
  PlacedStamp,
  SignatureAsset,
} from './types';
import { DEFAULT_SETTINGS, getDesktopApi } from './hooks/useDesktopApi';
import { loadPdfDocument, renderPageForAnalysis } from './lib/pdfLoader';
import { analyzePageWithVisionML, buildFieldsFromVlmBoxes } from './lib/visionEngine';
import { runLocalOcrOnCanvas } from './lib/ocrEngine';
import { exportSignedPdf } from './lib/pdfExporter';
import { generateSampleContractPdf } from './lib/samplePdfGenerator';
import { getTodayFormatted } from './lib/dateUtils';
import { TopBar } from './components/TopBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PdfWorkspace } from './components/PdfWorkspace';
import { SignatureStudioModal } from './components/SignatureStudioModal';
import { SettingsModal } from './components/SettingsModal';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import type { PlacementTool } from './components/PageOverlay';

interface HistorySnapshot {
  fields: DetectedField[];
  stamps: PlacedStamp[];
}

export function App() {
  const api = getDesktopApi();

  // Persistent user state
  const [signatures, setSignatures] = useState<SignatureAsset[]>([]);
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });

  // Active PDF document state
  const [fileName, setFileName] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageInfo[]>([]);
  const [zoom, setZoom] = useState(() => {
    if (typeof window === 'undefined') return 1.05;
    const avail = window.innerWidth - 330;
    return Number(Math.max(0.75, Math.min(1.15, avail / 612)).toFixed(2));
  });

  // Signing session state
  const [fields, setFields] = useState<DetectedField[]>([]);
  const [stamps, setStamps] = useState<PlacedStamp[]>([]);
  const [history, setHistory] = useState<HistorySnapshot[]>([]);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [tool, setTool] = useState<PlacementTool>('auto');

  // Pending hotspot waiting for user to create their first signature
  const [pendingFieldAfterSig, setPendingFieldAfterSig] = useState<DetectedField | null>(null);

  // Modals & async statuses
  const [showSigStudio, setShowSigStudio] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgressText, setScanProgressText] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scanTokenRef = useRef(0);

  const activeSignature =
    signatures.find((s) => s.id === settings.activeSignatureId) ?? signatures[0] ?? null;

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 6500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Load persisted signature vault & settings on startup
  useEffect(() => {
    let mounted = true;
    api
      .loadStore()
      .then((store) => {
        if (!mounted) return;
        setSignatures(store.signatures);
        const mergedSettings = { ...DEFAULT_SETTINGS, ...store.settings };
        if (!mergedSettings.activeSignatureId && store.signatures.length > 0) {
          mergedSettings.activeSignatureId = store.signatures[0].id;
        }
        setSettings(mergedSettings);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [api]);

  const pushHistory = useCallback((curFields: DetectedField[], curStamps: PlacedStamp[]) => {
    setHistory((prev) => [
      ...prev.slice(-24),
      {
        fields: curFields.map((f) => ({ ...f })),
        stamps: curStamps.map((s) => ({ ...s, rect: { ...s.rect } })),
      },
    ]);
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setFields(last.fields);
      setStamps(last.stamps);
      return prev.slice(0, -1);
    });
  }, []);

  // Run Vision / ML field detection across all pages of the loaded PDF
  const runFieldDetection = useCallback(
    async (doc: pdfjsLib.PDFDocumentProxy, numPages: number, currentSettings: AppSettings) => {
      const token = ++scanTokenRef.current;
      setIsScanning(true);
      setScanProgressText(`Scanning page 1 of ${numPages}...`);

      const allDetected: DetectedField[] = [];
      let vlmFallbackNotified = false;

      try {
        for (let i = 0; i < numPages; i++) {
          if (scanTokenRef.current !== token) return;
          setScanProgressText(`Vision/ML scanning page ${i + 1} of ${numPages}...`);

          const rendered = await renderPageForAnalysis(doc, i);
          if (scanTokenRef.current !== token) return;

          let pageFields: DetectedField[] | null = null;

          // Optional Vision LLM path when configured in Settings
          if (
            currentSettings.visionProvider !== 'local-ml' &&
            (currentSettings.visionProvider === 'ollama' || currentSettings.visionApiKey.trim())
          ) {
            const pageDataUrl = rendered.canvas.toDataURL('image/png');
            const vlmRes = await api.detectWithVlm({
              provider: currentSettings.visionProvider,
              apiKey: currentSettings.visionApiKey,
              model: currentSettings.visionModel,
              ollamaBaseUrl: currentSettings.ollamaBaseUrl,
              pageImageDataUrl: pageDataUrl,
              pageIndex: i,
            });

            if (vlmRes.ok && vlmRes.boxes) {
              pageFields = buildFieldsFromVlmBoxes(
                i,
                vlmRes.boxes,
                rendered.rgba,
                rendered.width,
                rendered.height
              );
            } else if (!vlmFallbackNotified) {
              vlmFallbackNotified = true;
              pushToast({
                tone: 'info',
                title: 'Switched to Built-in Local Vision + ML',
                description: vlmRes.error || 'Vision LLM was unreachable; local detection ran instead.',
              });
            }
          }

          // Built-in Local Vision + ML (+ automatic OCR fallback on scanned pages)
          if (!pageFields) {
            let tokens = rendered.textTokens;
            if (tokens.length < 6 && currentSettings.enableOcrFallback) {
              setScanProgressText(`Running neural OCR on scanned page ${i + 1}...`);
              const ocrTokens = await runLocalOcrOnCanvas(rendered.canvas);
              if (ocrTokens.length > 0) {
                tokens = [...tokens, ...ocrTokens];
              }
            }

            pageFields = analyzePageWithVisionML({
              pageIndex: i,
              rgba: rendered.rgba,
              width: rendered.width,
              height: rendered.height,
              textTokens: tokens,
              acroFormFields: rendered.acroFormFields,
              detectionThreshold: currentSettings.detectionThreshold,
            });
          }

          allDetected.push(...pageFields);
        }

        if (scanTokenRef.current !== token) return;

        setFields(allDetected);
        const sigCount = allDetected.filter((f) => f.kind === 'signature').length;
        const dateCount = allDetected.filter((f) => f.kind === 'date').length;
        const firstSig = allDetected.find((f) => f.kind === 'signature');
        setActiveFieldId(firstSig?.id ?? null);

        if (sigCount > 0) {
          pushToast({
            tone: 'info',
            title: `Found ${sigCount} signature ${sigCount === 1 ? 'blank' : 'blanks'}${
              dateCount > 0 ? ` & ${dateCount} paired ${dateCount === 1 ? 'date' : 'dates'}` : ''
            }`,
            description: 'Click any golden "Sign" hotspot to stamp your signature and editable date.',
          });
        } else {
          pushToast({
            tone: 'info',
            title: 'No signature blanks auto-detected',
            description: 'Use "+ Sign" or "+ Date" in the toolbar to place stamps anywhere.',
          });
        }
      } catch (err) {
        if (scanTokenRef.current === token) {
          pushToast({
            tone: 'error',
            title: 'Field scan encountered an issue',
            description: err instanceof Error ? err.message : String(err),
          });
        }
      } finally {
        if (scanTokenRef.current === token) {
          setIsScanning(false);
          setScanProgressText('');
        }
      }
    },
    [api, pushToast]
  );

  // Load any PDF byte buffer into the workspace
  const openPdfBytes = useCallback(
    async (name: string, bytes: Uint8Array) => {
      try {
        const loaded = await loadPdfDocument(bytes);
        setFileName(name);
        setPdfBytes(bytes);
        setPdfDoc(loaded.doc);
        setPages(loaded.pages);
        setFields([]);
        setStamps([]);
        setHistory([]);
        setSelectedStampId(null);
        setActiveFieldId(null);
        setTool('auto');

        if (settings.autoDetectOnLoad) {
          void runFieldDetection(loaded.doc, loaded.numPages, settings);
        }
      } catch (err) {
        pushToast({
          tone: 'error',
          title: 'Unable to open PDF',
          description: err instanceof Error ? err.message : 'The file may be corrupted or unsupported.',
        });
      }
    },
    [pushToast, runFieldDetection, settings]
  );

  const handleOpenPdfDialog = useCallback(async () => {
    const res = await api.openPdfDialog();
    if (!res) return;
    await openPdfBytes(res.fileName, res.bytes);
  }, [api, openPdfBytes]);

  const handleDropPdfFile = useCallback(
    async (file: File) => {
      if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
        pushToast({
          tone: 'error',
          title: 'Please drop a PDF file',
          description: `"${file.name}" is not a PDF document.`,
        });
        return;
      }
      const buf = await file.arrayBuffer();
      await openPdfBytes(file.name, new Uint8Array(buf));
    },
    [openPdfBytes, pushToast]
  );

  const handleTrySampleContract = useCallback(async () => {
    const sampleBytes = await generateSampleContractPdf();
    await openPdfBytes('Sample_Consulting_Agreement.pdf', sampleBytes);
  }, [openPdfBytes]);

  // One-click signing of a hotspot (signature + paired editable today's date!)
  const stampHotspot = useCallback(
    (field: DetectedField, sigToUse: SignatureAsset | null) => {
      if (field.kind === 'signature' && !sigToUse) {
        setPendingFieldAfterSig(field);
        setShowSigStudio(true);
        pushToast({
          tone: 'info',
          title: 'Set up your signature once',
          description: 'Upload a signature image to auto-extract a transparent PNG, then SignFlow will stamp this field.',
        });
        return;
      }

      pushHistory(fields, stamps);

      const newStamps: PlacedStamp[] = [];
      const signedFieldIds = new Set<string>([field.id]);

      if (field.kind === 'signature' && sigToUse) {
        const sigStampId = `stamp-sig-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
        let pairedDateStampId: string | undefined;

        // Check if this signature blank has a paired pending date field
        const pairedDateField = field.pairedFieldId
          ? fields.find((f) => f.id === field.pairedFieldId && f.status === 'pending')
          : undefined;

        if (pairedDateField) {
          pairedDateStampId = `stamp-date-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
          signedFieldIds.add(pairedDateField.id);

          const dateFmt = pairedDateField.dateFormatHint ?? settings.defaultDateFormat;
          newStamps.push({
            id: pairedDateStampId,
            pageIndex: pairedDateField.pageIndex,
            kind: 'date',
            rect: { ...pairedDateField.rect },
            fieldId: pairedDateField.id,
            pairedStampId: sigStampId,
            text: getTodayFormatted(dateFmt),
            fontSizeRatio: 0.0145,
            fontColor: '#172542',
          });
        }

        // Fit signature cleanly onto the signature blank baseline
        newStamps.push({
          id: sigStampId,
          pageIndex: field.pageIndex,
          kind: 'signature',
          rect: {
            x: field.rect.x,
            y: Math.max(0.005, field.baselineY - Math.max(field.rect.height, 0.048) * 0.94),
            width: field.rect.width,
            height: Math.max(field.rect.height, 0.048),
          },
          fieldId: field.id,
          pairedStampId: pairedDateStampId,
          signatureId: sigToUse.id,
          signatureDataUrl: sigToUse.dataUrl,
        });
      } else if (field.kind === 'date') {
        const dateFmt = field.dateFormatHint ?? settings.defaultDateFormat;
        newStamps.push({
          id: `stamp-date-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          pageIndex: field.pageIndex,
          kind: 'date',
          rect: { ...field.rect },
          fieldId: field.id,
          text: getTodayFormatted(dateFmt),
          fontSizeRatio: 0.0145,
          fontColor: '#172542',
        });
      }

      const nextFields = fields.map((f) =>
        signedFieldIds.has(f.id) ? { ...f, status: 'signed' as const } : f
      );
      setFields(nextFields);
      setStamps((prev) => [...prev, ...newStamps]);

      // Advance focus to next remaining unsigned signature blank
      const nextPending = nextFields.find((f) => f.kind === 'signature' && f.status === 'pending');
      setActiveFieldId(nextPending?.id ?? null);
    },
    [fields, pushHistory, pushToast, settings.defaultDateFormat, stamps]
  );

  const handleClickHotspot = useCallback(
    (field: DetectedField) => {
      stampHotspot(field, activeSignature);
    },
    [activeSignature, stampHotspot]
  );

  const handleDismissHotspot = useCallback(
    (fieldId: string) => {
      pushHistory(fields, stamps);
      setFields((prev) =>
        prev.map((f) => (f.id === fieldId ? { ...f, status: 'dismissed' } : f))
      );
    },
    [fields, pushHistory, stamps]
  );

  const handleUpdateStamp = useCallback((stampId: string, patch: Partial<PlacedStamp>) => {
    setStamps((prev) => prev.map((s) => (s.id === stampId ? { ...s, ...patch } : s)));
  }, []);

  const handleDeleteStamp = useCallback(
    (stampId: string) => {
      const target = stamps.find((s) => s.id === stampId);
      if (!target) return;
      pushHistory(fields, stamps);

      setStamps((prev) => prev.filter((s) => s.id !== stampId));
      // Restore the underlying hotspot back to pending so user can re-sign if desired
      if (target.fieldId) {
        setFields((prev) =>
          prev.map((f) => (f.id === target.fieldId ? { ...f, status: 'pending' } : f))
        );
      }
      if (selectedStampId === stampId) setSelectedStampId(null);
    },
    [fields, pushHistory, selectedStampId, stamps]
  );

  const handleManualPlace = useCallback(
    (pageIndex: number, normX: number, normY: number) => {
      if (tool === 'signature' && !activeSignature) {
        setShowSigStudio(true);
        return;
      }

      pushHistory(fields, stamps);
      const id = `stamp-manual-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

      if (tool === 'signature' && activeSignature) {
        const w = 0.24;
        const h = 0.055;
        setStamps((prev) => [
          ...prev,
          {
            id,
            pageIndex,
            kind: 'signature',
            rect: {
              x: Math.max(0.01, Math.min(1 - w, normX - w / 2)),
              y: Math.max(0.01, Math.min(1 - h, normY - h / 2)),
              width: w,
              height: h,
            },
            signatureId: activeSignature.id,
            signatureDataUrl: activeSignature.dataUrl,
          },
        ]);
      } else if (tool === 'date') {
        const w = 0.16;
        const h = 0.032;
        setStamps((prev) => [
          ...prev,
          {
            id,
            pageIndex,
            kind: 'date',
            rect: {
              x: Math.max(0.01, Math.min(1 - w, normX - w / 2)),
              y: Math.max(0.01, Math.min(1 - h, normY - h / 2)),
              width: w,
              height: h,
            },
            text: getTodayFormatted(settings.defaultDateFormat),
            fontSizeRatio: 0.0145,
            fontColor: '#172542',
          },
        ]);
      } else if (tool === 'text') {
        const w = 0.22;
        const h = 0.032;
        setStamps((prev) => [
          ...prev,
          {
            id,
            pageIndex,
            kind: 'text',
            rect: {
              x: Math.max(0.01, Math.min(1 - w, normX - w / 2)),
              y: Math.max(0.01, Math.min(1 - h, normY - h / 2)),
              width: w,
              height: h,
            },
            text: 'Click to edit text',
            fontSizeRatio: 0.0145,
            fontColor: '#172542',
          },
        ]);
      }

      setSelectedStampId(id);
      setTool('auto');
    },
    [activeSignature, fields, pushHistory, settings.defaultDateFormat, stamps, tool]
  );

  // Smooth guided navigation to any hotspot (DocuSign Start/Next UX)
  const jumpToField = useCallback((field: DetectedField) => {
    setActiveFieldId(field.id);
    const el = scrollContainerRef.current?.querySelector(`[data-field-id="${field.id}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      const pageEl = scrollContainerRef.current?.querySelector(
        `[data-page-index="${field.pageIndex}"]`
      );
      pageEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  const handleJumpNext = useCallback(() => {
    const pending = fields.filter((f) => f.kind === 'signature' && f.status === 'pending');
    if (pending.length === 0) return;
    const currentIdx = pending.findIndex((f) => f.id === activeFieldId);
    const target = pending[(currentIdx + 1) % pending.length] ?? pending[0];
    jumpToField(target);
  }, [activeFieldId, fields, jumpToField]);

  // Persist signature changes to native disk vault
  const handleSaveSignature = useCallback(
    async (newSig: SignatureAsset) => {
      const nextSigs = [newSig, ...signatures];
      const nextSettings = { ...settings, activeSignatureId: newSig.id };
      setSignatures(nextSigs);
      setSettings(nextSettings);
      await api.saveSignatures(nextSigs, newSig.id);

      pushToast({
        tone: 'success',
        title: `Saved "${newSig.name}"`,
        description: 'Transparent signature saved to your local vault.',
      });

      // If user clicked a hotspot before setting up a signature, auto-stamp it right away!
      if (pendingFieldAfterSig) {
        const targetField = pendingFieldAfterSig;
        setPendingFieldAfterSig(null);
        window.setTimeout(() => stampHotspot(targetField, newSig), 80);
      }
    },
    [api, pendingFieldAfterSig, pushToast, settings, signatures, stampHotspot]
  );

  const handleSelectSignature = useCallback(
    async (id: string) => {
      const nextSettings = { ...settings, activeSignatureId: id };
      setSettings(nextSettings);
      await api.saveSignatures(signatures, id);
    },
    [api, settings, signatures]
  );

  const handleDeleteSignature = useCallback(
    async (id: string) => {
      const nextSigs = signatures.filter((s) => s.id !== id);
      const nextActive =
        settings.activeSignatureId === id ? (nextSigs[0]?.id ?? null) : settings.activeSignatureId;
      setSignatures(nextSigs);
      setSettings((prev) => ({ ...prev, activeSignatureId: nextActive }));
      await api.saveSignatures(nextSigs, nextActive);
    },
    [api, settings.activeSignatureId, signatures]
  );

  const handleSaveSettings = useCallback(
    async (next: AppSettings) => {
      setSettings(next);
      await api.saveSettings(next);
      pushToast({
        tone: 'success',
        title: 'Preferences saved',
        description:
          next.visionProvider === 'local-ml'
            ? 'Using Built-in Local Vision + ML detection.'
            : `Vision engine set to ${next.visionProvider.toUpperCase()}.`,
      });
      if (pdfDoc) {
        void runFieldDetection(pdfDoc, pages.length, next);
      }
    },
    [api, pages.length, pdfDoc, pushToast, runFieldDetection]
  );

  // Lossless PDF export & native Save dialog
  const handleSavePdf = useCallback(async () => {
    if (!pdfBytes || !fileName) return;
    setIsSaving(true);
    try {
      const signedBytes = await exportSignedPdf(pdfBytes, stamps);
      const defaultOutName = fileName.replace(/\.pdf$/i, '') + '_signed.pdf';
      const result = await api.savePdfDialog(defaultOutName, signedBytes);
      if (result.saved) {
        pushToast({
          tone: 'success',
          title: 'Signed PDF saved successfully',
          description: result.filePath || defaultOutName,
          filePath: api.isElectron ? result.filePath : undefined,
        });
      } else if (result.error) {
        pushToast({
          tone: 'error',
          title: 'Failed to save PDF',
          description: result.error,
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'PDF export failed',
        description: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setIsSaving(false);
    }
  }, [api, fileName, pdfBytes, pushToast, stamps]);

  // Global keyboard shortcuts (Ctrl/Cmd+S to save, Ctrl/Cmd+Z to undo, Delete to remove selected stamp)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (pdfBytes) {
          e.preventDefault();
          void handleSavePdf();
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
        e.preventDefault();
        handleUndo();
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedStampId && !inInput) {
        e.preventDefault();
        handleDeleteStamp(selectedStampId);
      } else if (e.key === 'Escape') {
        setTool('auto');
        setSelectedStampId(null);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDeleteStamp, handleSavePdf, handleUndo, pdfBytes, selectedStampId]);

  // Global PDF drag-and-drop onto app window
  const handleWindowDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleWindowDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (showSigStudio) return;
    const file = e.dataTransfer.files?.[0];
    if (file && (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf')) {
      void handleDropPdfFile(file);
    }
  };

  const visibleSigFields = fields.filter((f) => f.kind === 'signature' && f.status !== 'dismissed');
  const signedSigCount = visibleSigFields.filter((f) => f.status === 'signed').length;

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-slate-100"
      onDragOver={handleWindowDragOver}
      onDrop={handleWindowDrop}
    >
      <TopBar
        fileName={fileName}
        hasDocument={Boolean(pdfDoc)}
        isScanning={isScanning}
        scanProgressText={scanProgressText}
        totalSigFields={visibleSigFields.length}
        signedSigFields={signedSigCount}
        totalStamps={stamps.length}
        activeSignature={activeSignature}
        tool={tool}
        zoom={zoom}
        canUndo={history.length > 0}
        isSaving={isSaving}
        onOpenPdf={() => void handleOpenPdfDialog()}
        onSavePdf={() => void handleSavePdf()}
        onOpenSignatureStudio={() => setShowSigStudio(true)}
        onOpenSettings={() => setShowSettings(true)}
        onRescan={() => {
          if (pdfDoc) void runFieldDetection(pdfDoc, pages.length, settings);
        }}
        onSetTool={setTool}
        onZoomChange={setZoom}
        onUndo={handleUndo}
        onJumpNext={handleJumpNext}
      />

      {pdfDoc ? (
        <PdfWorkspace
          doc={pdfDoc}
          pages={pages}
          zoom={zoom}
          fields={fields}
          stamps={stamps}
          activeFieldId={activeFieldId}
          selectedStampId={selectedStampId}
          tool={tool}
          defaultDateFormat={settings.defaultDateFormat}
          isScanning={isScanning}
          onClickHotspot={handleClickHotspot}
          onDismissHotspot={handleDismissHotspot}
          onSelectStamp={setSelectedStampId}
          onUpdateStamp={handleUpdateStamp}
          onDeleteStamp={handleDeleteStamp}
          onManualPlace={handleManualPlace}
          onJumpToField={jumpToField}
          onJumpNext={handleJumpNext}
          onSavePdf={() => void handleSavePdf()}
          onRescan={() => void runFieldDetection(pdfDoc, pages.length, settings)}
          scrollContainerRef={scrollContainerRef}
        />
      ) : (
        <WelcomeScreen
          activeSignature={activeSignature}
          onOpenPdf={() => void handleOpenPdfDialog()}
          onDropPdfFile={(file) => void handleDropPdfFile(file)}
          onTrySampleContract={() => void handleTrySampleContract()}
          onOpenSignatureStudio={() => setShowSigStudio(true)}
        />
      )}

      {showSigStudio && (
        <SignatureStudioModal
          signatures={signatures}
          activeSignatureId={activeSignature?.id ?? null}
          onSelectSignature={(id) => void handleSelectSignature(id)}
          onSaveSignature={(sig) => void handleSaveSignature(sig)}
          onDeleteSignature={(id) => void handleDeleteSignature(id)}
          onClose={() => {
            setShowSigStudio(false);
            setPendingFieldAfterSig(null);
          }}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          onSave={(next) => void handleSaveSettings(next)}
          onClose={() => setShowSettings(false)}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={dismissToast}
        onRevealFile={api.isElectron ? (p) => void api.revealInFolder(p) : undefined}
        onOpenFile={api.isElectron ? (p) => void api.openPath(p) : undefined}
      />
    </div>
  );
}

export default App;
