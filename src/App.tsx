import React, { useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import type { AppSettings, AssetKind, DetectedField, PdfPageInfo, PlacedStamp, SignatureAsset, UpdateState } from './types';
import { DEFAULT_SETTINGS, getDesktopApi } from './hooks/useDesktopApi';
import { loadPdfDocument, renderPageForAnalysis } from './lib/pdfLoader';
import { analyzePageWithVisionML } from './lib/visionEngine';
import { runLocalOcrOnCanvas } from './lib/ocrEngine';
import { exportSignedPdf } from './lib/pdfExporter';
import { generateSampleContractPdf } from './lib/samplePdfGenerator';
import { getTodayFormatted } from './lib/dateUtils';
import { clamp } from './lib/scanPreprocessor';
import { TopBar } from './components/TopBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PdfWorkspace } from './components/PdfWorkspace';
import { SignatureStudioModal } from './components/SignatureStudioModal';
import { SettingsModal } from './components/SettingsModal';
import { UpdateBanner } from './components/UpdateBanner';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import type { PlacementTool } from './components/PageOverlay';

const uid = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
const isPdf = (f: File) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf';
const isActionField = (f: DetectedField) => f.kind === 'signature' || f.kind === 'initials';

export function App() {
  const api = getDesktopApi();
  const [signatures, setSignatures] = useState<SignatureAsset[]>([]);
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });
  const [fileName, setFileName] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageInfo[]>([]);
  const [zoom, setZoom] = useState(() =>
    typeof window === 'undefined' ? 1.05 : Number(clamp((window.innerWidth - 330) / 612, 0.75, 1.15).toFixed(2))
  );

  const [fields, setFields] = useState<DetectedField[]>([]);
  const [stamps, setStamps] = useState<PlacedStamp[]>([]);
  const [history, setHistory] = useState<Array<{ fields: DetectedField[]; stamps: PlacedStamp[] }>>([]);
  const [activeFieldId, setActiveFieldId] = useState<string | null>(null);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [tool, setTool] = useState<PlacementTool>('auto');
  const [pendingFieldAfterAsset, setPendingFieldAfterAsset] = useState<DetectedField | null>(null);
  const [showSigStudio, setShowSigStudio] = useState(false);
  const [studioMode, setStudioMode] = useState<AssetKind>('signature');
  const [showSettings, setShowSettings] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgressText, setScanProgressText] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const scanTokenRef = useRef(0);

  const fullSignatures = signatures.filter((s) => (s.assetKind ?? 'signature') === 'signature');
  const initialAssets = signatures.filter((s) => s.assetKind === 'initials');
  const activeSignature = fullSignatures.find((s) => s.id === settings.activeSignatureId) ?? fullSignatures[0] ?? null;
  const activeInitials = initialAssets.find((s) => s.id === settings.activeInitialsId) ?? initialAssets[0] ?? null;

  const pushToast = (toast: Omit<ToastItem, 'id'>) => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6500);
  };

  useEffect(() => {
    let mounted = true;
    api.loadStore().then((s) => {
      if (!mounted) return;
      const sigList = s.signatures.filter((item) => (item.assetKind ?? 'signature') === 'signature');
      const initList = s.signatures.filter((item) => item.assetKind === 'initials');
      setSignatures(s.signatures);
      setSettings({
        ...DEFAULT_SETTINGS,
        ...s.settings,
        activeSignatureId: s.settings.activeSignatureId || sigList[0]?.id || null,
        activeInitialsId: s.settings.activeInitialsId || initList[0]?.id || null,
      });
    }).catch(() => {});
    return () => { mounted = false; };
  }, [api]);

  useEffect(() => {
    if (!api.isElectron) return;
    let mounted = true;
    api.getUpdateState?.().then((st) => {
      if (mounted && st) setUpdateState(st);
    }).catch(() => {});
    const unsubscribe = api.onUpdateStateChange?.((st) => {
      if (!mounted) return;
      setUpdateState(st);
      if (st.phase === 'downloaded') {
        setDismissedUpdateVersion(null);
      }
    });
    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, [api]);

  const pushHistory = () =>
    setHistory((prev) => [
      ...prev.slice(-29),
      {
        fields: fields.map((f) => ({ ...f, rect: { ...f.rect } })),
        stamps: stamps.map((s) => ({ ...s, rect: { ...s.rect } })),
      },
    ]);

  const handleUndo = () =>
    setHistory((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      setFields(last.fields); setStamps(last.stamps);
      return prev.slice(0, -1);
    });

  const openStudio = (mode: AssetKind = 'signature') => {
    setStudioMode(mode);
    setShowSigStudio(true);
  };

  const runFieldDetection = async (doc: pdfjsLib.PDFDocumentProxy, numPages: number, cfg: AppSettings) => {
    const token = ++scanTokenRef.current;
    setIsScanning(true);
    setScanProgressText(`Scanning page 1 of ${numPages}...`);
    const all: DetectedField[] = [];
    let firstActionId: string | null = null;
    try {
      for (let i = 0; i < numPages; i++) {
        if (scanTokenRef.current !== token) return;
        setScanProgressText(`Scanning page ${i + 1} of ${numPages}...`);
        const r = await renderPageForAnalysis(doc, i);
        if (scanTokenRef.current !== token) {
          r.canvas.width = 0;
          r.canvas.height = 0;
          return;
        }
        let tokens = r.textTokens;
        if (tokens.length < 6 && cfg.enableOcrFallback) {
          setScanProgressText(`OCR page ${i + 1} of ${numPages}...`);
          tokens = [...tokens, ...(await runLocalOcrOnCanvas(r.canvas))];
        }
        const pageFields = analyzePageWithVisionML({
          pageIndex: i, rgba: r.rgba, width: r.width, height: r.height,
          textTokens: tokens, acroFormFields: r.acroFormFields, detectionThreshold: cfg.detectionThreshold,
        });
        // Release offscreen canvas immediately so long 12-20+ page scans stay lean in RAM
        r.canvas.width = 0;
        r.canvas.height = 0;

        if (scanTokenRef.current !== token) return;
        if (pageFields.length) {
          all.push(...pageFields);
          // Stream newly detected fields into state progressively while preserving user actions on earlier pages
          setFields((prev) => {
            const byId = new Map(prev.map((f) => [f.id, f]));
            const merged = [...prev];
            for (const f of pageFields) {
              if (!byId.has(f.id)) merged.push(f);
            }
            return merged;
          });
          if (!firstActionId) {
            firstActionId = pageFields.find(isActionField)?.id ?? null;
            if (firstActionId) setActiveFieldId(firstActionId);
          }
        }
      }
      if (scanTokenRef.current !== token) return;
      const sigs = all.filter((f) => f.kind === 'signature').length;
      const inits = all.filter((f) => f.kind === 'initials').length;
      const dates = all.filter((f) => f.kind === 'date').length;
      const parts: string[] = [];
      if (sigs) parts.push(`${sigs} ${sigs === 1 ? 'signature' : 'signatures'}`);
      if (inits) parts.push(`${inits} ${inits === 1 ? 'initial' : 'initials'}`);
      if (dates) parts.push(`${dates} ${dates === 1 ? 'date' : 'dates'}`);
      pushToast(parts.length
        ? { tone: 'info', title: `Found ${parts.join(', ')}`, description: 'Click any golden "Sign" or violet "Initial" hotspot to stamp.' }
        : { tone: 'info', title: 'No fields auto-detected', description: 'Use "+ Sign", "+ Initial", or "+ Date" in the toolbar to place stamps anywhere.' });
    } catch (err) {
      if (scanTokenRef.current === token) pushToast({ tone: 'error', title: 'Field scan encountered an issue', description: err instanceof Error ? err.message : String(err) });
    } finally {
      if (scanTokenRef.current === token) { setIsScanning(false); setScanProgressText(''); }
    }
  };

  const openPdfBytes = async (name: string, bytes: Uint8Array) => {
    try {
      const loaded = await loadPdfDocument(bytes);
      setFileName(name); setPdfBytes(bytes); setPdfDoc(loaded.doc); setPages(loaded.pages);
      setFields([]); setStamps([]); setHistory([]); setSelectedStampId(null); setActiveFieldId(null); setTool('auto');
      if (settings.autoDetectOnLoad) void runFieldDetection(loaded.doc, loaded.numPages, settings);
    } catch (err) {
      pushToast({ tone: 'error', title: 'Unable to open PDF', description: err instanceof Error ? err.message : 'The file may be corrupted or unsupported.' });
    }
  };

  const handleOpenPdfDialog = async () => { const res = await api.openPdfDialog(); if (res) await openPdfBytes(res.fileName, res.bytes); };
  const handleDropPdfFile = async (file: File) =>
    isPdf(file) ? openPdfBytes(file.name, new Uint8Array(await file.arrayBuffer())) : pushToast({ tone: 'error', title: 'Please drop a PDF file', description: `"${file.name}" is not a PDF document.` });

  const alignAssetRectToBaseline = (field: DetectedField, targetH: number, baselineFrac = 0.94) => {
    const rot = field.rotation ?? 0;
    const h = Math.max(field.rect.height, targetH);
    let rect = { x: field.rect.x, y: Math.max(0.005, field.baselineY - h * baselineFrac), width: field.rect.width, height: h };
    if (Math.abs(rot) >= 0.05) {
      const pageInfo = pages[field.pageIndex];
      const aspect = pageInfo ? pageInfo.width / Math.max(1, pageInfo.height) : 612 / 792;
      const rad = (rot * Math.PI) / 180;
      const cx0 = field.rect.x + field.rect.width * 0.5;
      const cy0 = field.rect.y + field.rect.height * 0.5;
      const bx = cx0 * aspect - 0.4 * field.rect.height * Math.sin(rad);
      const by = cy0 + 0.4 * field.rect.height * Math.cos(rad);
      const cx1 = (bx + (baselineFrac - 0.5) * h * Math.sin(rad)) / aspect;
      const cy1 = by - (baselineFrac - 0.5) * h * Math.cos(rad);
      rect = {
        x: clamp(cx1 - field.rect.width * 0.5, 0.005, Math.max(0.005, 1 - field.rect.width)),
        y: clamp(cy1 - h * 0.5, 0.005, Math.max(0.005, 1 - h)),
        width: field.rect.width,
        height: h,
      };
    }
    return { rect, rot };
  };

  const stampHotspot = (field: DetectedField, sigToUse: SignatureAsset | null, initToUse: SignatureAsset | null) => {
    if (field.kind === 'signature' && !sigToUse) {
      setPendingFieldAfterAsset(field);
      openStudio('signature');
      return pushToast({ tone: 'info', title: 'Set up your signature once', description: 'Upload or draw a signature, then Yellowtab will stamp this field.' });
    }
    if (field.kind === 'initials' && !initToUse) {
      setPendingFieldAfterAsset(field);
      openStudio('initials');
      return pushToast({ tone: 'info', title: 'Set up your initials once', description: 'Type, draw, or upload your initials to click-to-initial anywhere.' });
    }

    pushHistory();
    const added: PlacedStamp[] = [], signedIds = new Set<string>([field.id]);
    const mkDate = (f: DetectedField, id: string, pairedStampId?: string): PlacedStamp => ({
      id, pageIndex: f.pageIndex, kind: 'date', rect: { ...f.rect }, rotation: f.rotation ?? 0, fieldId: f.id, pairedStampId,
      text: getTodayFormatted(f.dateFormatHint ?? settings.defaultDateFormat), fontSizeRatio: 0.0145, fontColor: '#172542',
    });

    if (field.kind === 'signature' && sigToUse) {
      const sigId = uid('stamp-sig');
      const paired = field.pairedFieldId ? fields.find((f) => f.id === field.pairedFieldId && f.status === 'pending') : undefined;
      const pairedDateId = paired ? uid('stamp-date') : undefined;
      if (paired && pairedDateId) { signedIds.add(paired.id); added.push(mkDate(paired, pairedDateId, sigId)); }
      const { rect, rot } = alignAssetRectToBaseline(field, 0.048, 0.94);
      added.push({
        id: sigId, pageIndex: field.pageIndex, kind: 'signature',
        rect, rotation: rot, fieldId: field.id, pairedStampId: pairedDateId,
        signatureId: sigToUse.id, signatureDataUrl: sigToUse.dataUrl,
      });
    } else if (field.kind === 'initials' && initToUse) {
      const { rect, rot } = alignAssetRectToBaseline(field, 0.026, 0.92);
      added.push({
        id: uid('stamp-init'), pageIndex: field.pageIndex, kind: 'initials',
        rect, rotation: rot, fieldId: field.id,
        signatureId: initToUse.id, signatureDataUrl: initToUse.dataUrl,
      });
    } else if (field.kind === 'date') {
      added.push(mkDate(field, uid('stamp-date')));
    }

    const nextFields = fields.map((f) => (signedIds.has(f.id) ? { ...f, status: 'signed' as const } : f));
    setFields(nextFields);
    setStamps((p) => [...p, ...added]);
    const nextPending = nextFields.find((f) => isActionField(f) && f.status === 'pending');
    setActiveFieldId(nextPending?.id ?? null);
  };

  const handleDeleteStamp = (stampId: string) => {
    const target = stamps.find((s) => s.id === stampId);
    if (!target) return;
    pushHistory();
    setStamps((p) => p.filter((s) => s.id !== stampId));
    if (target.fieldId) setFields((p) => p.map((f) => (f.id === target.fieldId ? { ...f, status: 'pending' } : f)));
    if (selectedStampId === stampId) setSelectedStampId(null);
  };

  const handleManualPlace = (pageIndex: number, normX: number, normY: number) => {
    if (tool === 'signature' && !activeSignature) return openStudio('signature');
    if (tool === 'initials' && !activeInitials) return openStudio('initials');
    if (tool === 'auto') return;
    pushHistory();
    const id = uid('stamp-manual');
    const pageRots = fields
      .filter((f) => f.pageIndex === pageIndex && f.status !== 'dismissed' && typeof f.rotation === 'number')
      .map((f) => f.rotation ?? 0)
      .sort((a, b) => a - b);
    const defaultRot = pageRots.length ? pageRots[Math.floor(pageRots.length / 2)] : 0;
    const [w, h] =
      tool === 'signature' ? [0.24, 0.055] : tool === 'initials' ? [0.075, 0.032] : tool === 'date' ? [0.16, 0.032] : [0.22, 0.032];
    const rect = { x: clamp(normX - w / 2, 0.01, 1 - w), y: clamp(normY - h / 2, 0.01, 1 - h), width: w, height: h };
    setStamps((p) => [
      ...p,
      tool === 'signature' && activeSignature
        ? { id, pageIndex, kind: 'signature', rect, rotation: defaultRot, signatureId: activeSignature.id, signatureDataUrl: activeSignature.dataUrl }
        : tool === 'initials' && activeInitials
          ? { id, pageIndex, kind: 'initials', rect, rotation: defaultRot, signatureId: activeInitials.id, signatureDataUrl: activeInitials.dataUrl }
          : { id, pageIndex, kind: tool as 'date' | 'text', rect, rotation: defaultRot, text: tool === 'date' ? getTodayFormatted(settings.defaultDateFormat) : 'Click to edit text', fontSizeRatio: 0.0145, fontColor: '#172542' },
    ]);
    setSelectedStampId(id); setTool('auto');
  };

  const jumpToField = (field: DetectedField) => {
    setActiveFieldId(field.id);
    const root = scrollContainerRef.current;
    (root?.querySelector(`[data-field-id="${field.id}"]`) ?? root?.querySelector(`[data-page-index="${field.pageIndex}"]`))
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleJumpNext = () => {
    const pending = fields
      .filter((f) => isActionField(f) && f.status === 'pending')
      .sort((a, b) => (a.pageIndex !== b.pageIndex ? a.pageIndex - b.pageIndex : a.baselineY - b.baselineY));
    if (pending.length) jumpToField(pending[(pending.findIndex((f) => f.id === activeFieldId) + 1) % pending.length] ?? pending[0]);
  };

  const handleSavePdf = async () => {
    if (!pdfBytes || !fileName) return;
    setIsSaving(true);
    try {
      const outName = fileName.replace(/\.pdf$/i, '') + '_signed.pdf';
      const res = await api.savePdfDialog(outName, await exportSignedPdf(pdfBytes, stamps));
      if (res.saved) pushToast({ tone: 'success', title: 'Signed PDF saved successfully', description: res.filePath || outName, filePath: api.isElectron ? res.filePath : undefined });
      else if (res.error) pushToast({ tone: 'error', title: 'Failed to save PDF', description: res.error });
    } catch (err) {
      pushToast({ tone: 'error', title: 'PDF export failed', description: err instanceof Error ? err.message : String(err) });
    } finally { setIsSaving(false); }
  };

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e) => {
    const t = e.target as HTMLElement | null;
    const inInput = Boolean(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable));
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && pdfBytes) { e.preventDefault(); void handleSavePdf(); }
    else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) { e.preventDefault(); handleUndo(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedStampId && !inInput) { e.preventDefault(); handleDeleteStamp(selectedStampId); }
    else if (selectedStampId && !inInput && (e.key === '[' || e.key === ']' || (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')))) {
      e.preventDefault();
      const delta = (e.key === '[' || e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 5 : 0.5);
      pushHistory();
      setStamps((prev) =>
        prev.map((s) => {
          if (s.id !== selectedStampId) return s;
          let next = (((((s.rotation ?? 0) + delta) + 180) % 360) + 360) % 360 - 180;
          if (next === -180) next = 180;
          return { ...s, rotation: Math.abs(next) < 0.05 ? 0 : Number(next.toFixed(1)) };
        })
      );
    }
    else if (e.key === 'Escape') { setTool('auto'); setSelectedStampId(null); }
  };
  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const visibleActionable = fields.filter((f) => isActionField(f) && f.status !== 'dismissed');

  return (
    <div
      className="h-screen w-screen flex flex-col overflow-hidden bg-slate-100"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = !showSigStudio ? e.dataTransfer.files?.[0] : undefined;
        if (f && isPdf(f)) void handleDropPdfFile(f);
      }}
    >
      <TopBar
        fileName={fileName} hasDocument={Boolean(pdfDoc)} isScanning={isScanning} scanProgressText={scanProgressText}
        totalSigFields={visibleActionable.length} signedSigFields={visibleActionable.filter((f) => f.status === 'signed').length}
        totalStamps={stamps.length} activeSignature={activeSignature} activeInitials={activeInitials} tool={tool} zoom={zoom}
        canUndo={history.length > 0} isSaving={isSaving}
        onOpenPdf={() => void handleOpenPdfDialog()} onSavePdf={() => void handleSavePdf()}
        onOpenSignatureStudio={(mode) => openStudio(mode ?? 'signature')} onOpenSettings={() => setShowSettings(true)}
        onRescan={() => { if (pdfDoc) { setFields([]); void runFieldDetection(pdfDoc, pages.length, settings); } }}
        onSetTool={setTool} onZoomChange={setZoom} onUndo={handleUndo} onJumpNext={handleJumpNext}
      />

      <UpdateBanner
        updateState={updateState}
        dismissedVersion={dismissedUpdateVersion}
        onDownload={() => { void api.downloadUpdate?.(); }}
        onInstall={() => { void api.installUpdate?.(); }}
        onDismiss={setDismissedUpdateVersion}
      />

      {pdfDoc ? (
        <PdfWorkspace
          doc={pdfDoc} pages={pages} zoom={zoom} fields={fields} stamps={stamps}
          activeFieldId={activeFieldId} selectedStampId={selectedStampId} tool={tool}
          defaultDateFormat={settings.defaultDateFormat} isScanning={isScanning}
          onClickHotspot={(f) => stampHotspot(f, activeSignature, activeInitials)}
          onDismissHotspot={(id) => { pushHistory(); setFields((p) => p.map((f) => (f.id === id ? { ...f, status: 'dismissed' } : f))); }}
          onUpdateField={(id, patch) => setFields((p) => p.map((f) => (f.id === id ? { ...f, ...patch } : f)))}
          onSelectStamp={setSelectedStampId}
          onUpdateStamp={(id, patch) => setStamps((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)))}
          onBeginTransform={pushHistory}
          onDeleteStamp={handleDeleteStamp} onManualPlace={handleManualPlace}
          onJumpToField={jumpToField} onJumpNext={handleJumpNext} onSavePdf={() => void handleSavePdf()}
          onRescan={() => { setFields([]); void runFieldDetection(pdfDoc, pages.length, settings); }}
          scrollContainerRef={scrollContainerRef}
        />
      ) : (
        <WelcomeScreen
          activeSignature={activeSignature}
          onOpenPdf={() => void handleOpenPdfDialog()}
          onDropPdfFile={(f) => void handleDropPdfFile(f)}
          onTrySampleContract={async () => openPdfBytes('Sample_Consulting_Agreement.pdf', await generateSampleContractPdf())}
          onOpenSignatureStudio={() => openStudio('signature')}
        />
      )}

      {showSigStudio && (
        <SignatureStudioModal
          signatures={signatures}
          activeSignatureId={activeSignature?.id ?? null}
          activeInitialsId={activeInitials?.id ?? null}
          initialMode={studioMode}
          onSelectSignature={async (id, kind) => {
            const nextSigId = kind === 'signature' ? id : (settings.activeSignatureId ?? activeSignature?.id ?? null);
            const nextInitId = kind === 'initials' ? id : (settings.activeInitialsId ?? activeInitials?.id ?? null);
            setSettings((p) => ({ ...p, activeSignatureId: nextSigId, activeInitialsId: nextInitId }));
            await api.saveSignatures(signatures, nextSigId, nextInitId);
          }}
          onSaveSignature={async (newAsset) => {
            const kind: AssetKind = newAsset.assetKind ?? 'signature';
            const next = [newAsset, ...signatures];
            const nextSigId = kind === 'signature' ? newAsset.id : (settings.activeSignatureId ?? activeSignature?.id ?? null);
            const nextInitId = kind === 'initials' ? newAsset.id : (settings.activeInitialsId ?? activeInitials?.id ?? null);
            setSignatures(next);
            setSettings((p) => ({ ...p, activeSignatureId: nextSigId, activeInitialsId: nextInitId }));
            await api.saveSignatures(next, nextSigId, nextInitId);
            pushToast({
              tone: 'success',
              title: `Saved "${newAsset.name}"`,
              description: kind === 'initials' ? 'Transparent initials saved to your local vault.' : 'Transparent signature saved to your local vault.',
            });
            if (pendingFieldAfterAsset) {
              const t = pendingFieldAfterAsset;
              setPendingFieldAfterAsset(null);
              const sigArg = kind === 'signature' ? newAsset : activeSignature;
              const initArg = kind === 'initials' ? newAsset : activeInitials;
              window.setTimeout(() => stampHotspot(t, sigArg, initArg), 80);
            }
          }}
          onDeleteSignature={async (id) => {
            const next = signatures.filter((s) => s.id !== id);
            const remSigs = next.filter((s) => (s.assetKind ?? 'signature') === 'signature');
            const remInits = next.filter((s) => s.assetKind === 'initials');
            const nextSigId = settings.activeSignatureId === id ? (remSigs[0]?.id ?? null) : settings.activeSignatureId;
            const nextInitId = settings.activeInitialsId === id ? (remInits[0]?.id ?? null) : (settings.activeInitialsId ?? null);
            setSignatures(next);
            setSettings((p) => ({ ...p, activeSignatureId: nextSigId, activeInitialsId: nextInitId }));
            await api.saveSignatures(next, nextSigId, nextInitId);
          }}
          onClose={() => { setShowSigStudio(false); setPendingFieldAfterAsset(null); }}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          isDesktop={api.isElectron}
          updateState={updateState}
          onSave={async (next) => {
            const detectionChanged =
              next.autoDetectOnLoad !== settings.autoDetectOnLoad ||
              next.enableOcrFallback !== settings.enableOcrFallback ||
              next.detectionThreshold !== settings.detectionThreshold;
            setSettings(next); await api.saveSettings(next);
            pushToast({ tone: 'success', title: 'Preferences saved', description: 'Your preferences have been updated.' });
            if (pdfDoc && detectionChanged) { setFields([]); void runFieldDetection(pdfDoc, pages.length, next); }
          }}
          onCheckUpdates={() => {
            setDismissedUpdateVersion(null);
            void api.checkForUpdates?.().then((st) => { if (st) setUpdateState(st); });
          }}
          onDownloadUpdate={() => { void api.downloadUpdate?.(); }}
          onInstallUpdate={() => { void api.installUpdate?.(); }}
          onClose={() => setShowSettings(false)}
        />
      )}

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        onRevealFile={api.isElectron ? (p) => void api.revealInFolder(p) : undefined}
        onOpenFile={api.isElectron ? (p) => void api.openPath(p) : undefined}
      />
    </div>
  );
}

export default App;
