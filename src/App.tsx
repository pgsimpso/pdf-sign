import React, { useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import type { AppSettings, AssetKind, PdfPageInfo, PlacedStamp, SignatureAsset, UpdateState } from './types';
import { DEFAULT_SETTINGS, getDesktopApi } from './hooks/useDesktopApi';
import { loadPdfDocument } from './lib/pdfLoader';
import { exportSignedPdf } from './lib/pdfExporter';
import { getTodayFormatted } from './lib/dateUtils';
import { clamp } from './lib/mathUtils';
import { TopBar, type ActivePlacementTool } from './components/TopBar';
import { WelcomeScreen } from './components/WelcomeScreen';
import { PdfWorkspace } from './components/PdfWorkspace';
import { SignatureStudioModal } from './components/SignatureStudioModal';
import { SettingsModal } from './components/SettingsModal';
import { UpdateBanner } from './components/UpdateBanner';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import type { PlacementTool } from './components/PageOverlay';

const uid = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
const isPdf = (f: File) => f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf';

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

  const [stamps, setStamps] = useState<PlacedStamp[]>([]);
  const [history, setHistory] = useState<PlacedStamp[][]>([]);
  const [selectedStampId, setSelectedStampId] = useState<string | null>(null);
  const [editingStampId, setEditingStampId] = useState<string | null>(null);
  const [tool, setTool] = useState<PlacementTool>('select');
  const [pendingToolAfterAsset, setPendingToolAfterAsset] = useState<AssetKind | null>(null);
  const [showSigStudio, setShowSigStudio] = useState(false);
  const [studioMode, setStudioMode] = useState<AssetKind>('signature');
  const [showSettings, setShowSettings] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [updateState, setUpdateState] = useState<UpdateState | null>(null);
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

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
      stamps.map((s) => ({ ...s, rect: { ...s.rect } })),
    ]);

  const handleUndo = () =>
    setHistory((prev) => {
      if (!prev.length) return prev;
      const last = prev[prev.length - 1];
      setStamps(last);
      setEditingStampId(null);
      return prev.slice(0, -1);
    });

  const openStudio = (mode: AssetKind = 'signature') => {
    setStudioMode(mode);
    setShowSigStudio(true);
  };

  const openPdfBytes = async (name: string, bytes: Uint8Array) => {
    try {
      const loaded = await loadPdfDocument(bytes);
      setFileName(name);
      setPdfBytes(bytes);
      setPdfDoc(loaded.doc);
      setPages(loaded.pages);
      setStamps([]);
      setHistory([]);
      setSelectedStampId(null);
      setEditingStampId(null);
      setTool('select');
    } catch (err) {
      pushToast({ tone: 'error', title: 'Unable to open PDF', description: err instanceof Error ? err.message : 'The file may be corrupted or unsupported.' });
    }
  };

  const handleOpenPdfDialog = async () => {
    const res = await api.openPdfDialog();
    if (res) await openPdfBytes(res.fileName, res.bytes);
  };

  const handleDropPdfFile = async (file: File) =>
    isPdf(file)
      ? openPdfBytes(file.name, new Uint8Array(await file.arrayBuffer()))
      : pushToast({ tone: 'error', title: 'Please drop a PDF file', description: `"${file.name}" is not a PDF document.` });

  const handleEditStamp = (nextId: string | null) => {
    if (editingStampId && editingStampId !== nextId) {
      const prev = stamps.find((s) => s.id === editingStampId);
      if (prev && prev.kind === 'text' && !prev.text?.trim()) {
        setStamps((list) => list.filter((s) => s.id !== editingStampId));
        if (selectedStampId === editingStampId) setSelectedStampId(null);
      }
    }
    setEditingStampId(nextId);
  };

  const handleSelectTool = (nextTool: ActivePlacementTool) => {
    if (tool === nextTool) {
      setTool('select');
      return;
    }
    if (nextTool === 'signature' && !activeSignature) {
      setPendingToolAfterAsset('signature');
      openStudio('signature');
      pushToast({ tone: 'info', title: 'Set up your signature once', description: 'Upload or draw a signature, then click anywhere on the PDF to place it.' });
      return;
    }
    if (nextTool === 'initials' && !activeInitials) {
      setPendingToolAfterAsset('initials');
      openStudio('initials');
      pushToast({ tone: 'info', title: 'Set up your initials once', description: 'Type, draw, or upload your initials, then click anywhere on the PDF to place them.' });
      return;
    }
    handleEditStamp(null);
    setSelectedStampId(null);
    setTool(nextTool);
  };

  const handleDeleteStamp = (stampId: string) => {
    const target = stamps.find((s) => s.id === stampId);
    if (!target) return;
    pushHistory();
    setStamps((p) => p.filter((s) => s.id !== stampId));
    if (selectedStampId === stampId) setSelectedStampId(null);
    if (editingStampId === stampId) setEditingStampId(null);
  };

  const handleManualPlace = (pageIndex: number, normX: number, normY: number) => {
    if (tool === 'select') return;
    if (tool === 'signature' && !activeSignature) {
      setPendingToolAfterAsset('signature');
      openStudio('signature');
      return;
    }
    if (tool === 'initials' && !activeInitials) {
      setPendingToolAfterAsset('initials');
      openStudio('initials');
      return;
    }
    pushHistory();
    const id = uid('stamp');
    const pageInfo = pages[pageIndex];
    const pageAspect = pageInfo ? pageInfo.width / Math.max(1, pageInfo.height) : 612 / 792;

    let w = 0.22;
    let h = 0.032;
    if (tool === 'signature' && activeSignature) {
      w = 0.24;
      const assetRatio = activeSignature.height / Math.max(1, activeSignature.width);
      h = clamp(w * assetRatio * pageAspect, 0.038, 0.085);
    } else if (tool === 'initials' && activeInitials) {
      w = 0.075;
      const assetRatio = activeInitials.height / Math.max(1, activeInitials.width);
      h = clamp(w * assetRatio * pageAspect, 0.024, 0.055);
    } else if (tool === 'date') {
      w = 0.16;
      h = 0.032;
    }

    const rect = {
      x: clamp(normX - w / 2, 0.01, 1 - w),
      y: clamp(normY - h / 2, 0.01, 1 - h),
      width: w,
      height: h,
    };

    const nextStamp: PlacedStamp =
      tool === 'signature' && activeSignature
        ? { id, pageIndex, kind: 'signature', rect, rotation: 0, signatureId: activeSignature.id, signatureDataUrl: activeSignature.dataUrl }
        : tool === 'initials' && activeInitials
          ? { id, pageIndex, kind: 'initials', rect, rotation: 0, signatureId: activeInitials.id, signatureDataUrl: activeInitials.dataUrl }
          : {
              id,
              pageIndex,
              kind: tool as 'date' | 'text',
              rect,
              rotation: 0,
              text: tool === 'date' ? getTodayFormatted(settings.defaultDateFormat) : '',
              fontSizeRatio: 0.0145,
              fontColor: '#172542',
            };

    setStamps((p) => [...p, nextStamp]);
    setSelectedStampId(id);
    if (tool === 'text') setEditingStampId(id);
    setTool('select');
  };

  const handleJumpToStamp = (stamp: PlacedStamp) => {
    setSelectedStampId(stamp.id);
    const root = scrollContainerRef.current;
    (root?.querySelector(`[data-stamp-id="${stamp.id}"]`) ?? root?.querySelector(`[data-page-index="${stamp.pageIndex}"]`))
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSavePdf = async () => {
    if (!pdfBytes || !fileName) return;
    handleEditStamp(null);
    setIsSaving(true);
    try {
      const outName = fileName.replace(/\.pdf$/i, '') + '_signed.pdf';
      const nonEmptyStamps = stamps.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim()));
      const res = await api.savePdfDialog(outName, await exportSignedPdf(pdfBytes, nonEmptyStamps));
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
    const hasModal = showSigStudio || showSettings;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o' && !hasModal) {
      e.preventDefault();
      void handleOpenPdfDialog();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && pdfBytes) {
      e.preventDefault();
      void handleSavePdf();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
      e.preventDefault();
      handleUndo();
    } else if ((e.ctrlKey || e.metaKey) && pdfDoc && !hasModal && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))));
    } else if ((e.ctrlKey || e.metaKey) && pdfDoc && !hasModal && e.key === '-') {
      e.preventDefault();
      setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))));
    } else if ((e.ctrlKey || e.metaKey) && pdfDoc && !hasModal && e.key === '0') {
      e.preventDefault();
      setZoom(1);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedStampId && !inInput && !hasModal) {
      e.preventDefault();
      handleDeleteStamp(selectedStampId);
    } else if (selectedStampId && !inInput && !hasModal && (e.key === '[' || e.key === ']' || (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')))) {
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
    } else if (pdfDoc && !inInput && !hasModal && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLowerCase();
      if (k === 's') { e.preventDefault(); handleSelectTool('signature'); }
      else if (k === 'i') { e.preventDefault(); handleSelectTool('initials'); }
      else if (k === 'd') { e.preventDefault(); handleSelectTool('date'); }
      else if (k === 't') { e.preventDefault(); handleSelectTool('text'); }
      else if (e.key === 'Escape') { handleEditStamp(null); setTool('select'); setSelectedStampId(null); }
    } else if (e.key === 'Escape') {
      handleEditStamp(null);
      setTool('select');
      setSelectedStampId(null);
    }
  };

  useEffect(() => {
    const listener = (e: KeyboardEvent) => keyHandlerRef.current(e);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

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
        fileName={fileName}
        hasDocument={Boolean(pdfDoc)}
        isDesktop={api.isElectron}
        isBetaBuild={Boolean(updateState?.currentIsPrerelease)}
        totalStamps={stamps.length}
        activeSignature={activeSignature}
        activeInitials={activeInitials}
        tool={tool}
        zoom={zoom}
        canUndo={history.length > 0}
        isSaving={isSaving}
        onOpenPdf={() => void handleOpenPdfDialog()}
        onSavePdf={() => void handleSavePdf()}
        onOpenSignatureStudio={(mode) => openStudio(mode ?? 'signature')}
        onOpenSettings={() => setShowSettings(true)}
        onCheckUpdates={api.isElectron ? () => {
          setDismissedUpdateVersion(null);
          void api.checkForUpdates?.().then((st) => {
            if (!st) return;
            setUpdateState(st);
            if (st.phase === 'not-available') {
              const trackName = st.channel === 'beta' ? 'beta' : 'stable';
              pushToast({ tone: 'info', title: 'You are up to date', description: `Yellowtab v${st.currentVersion} is the latest ${trackName} version.` });
            } else if (st.phase === 'unsupported') {
              pushToast({ tone: 'info', title: 'Updates unavailable', description: st.error || 'Auto-updates run in packaged builds.' });
            } else if (st.phase === 'error') {
              pushToast({ tone: 'error', title: 'Update check failed', description: st.error || 'Could not reach update server.' });
            }
          });
        } : undefined}
        onToggleFullscreen={api.isElectron ? () => { void api.toggleFullscreen?.(); } : undefined}
        onQuitApp={api.isElectron ? () => { void api.quitApp?.(); } : undefined}
        onSelectTool={handleSelectTool}
        onZoomChange={setZoom}
        onUndo={handleUndo}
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
          doc={pdfDoc}
          pages={pages}
          zoom={zoom}
          stamps={stamps}
          selectedStampId={selectedStampId}
          editingStampId={editingStampId}
          tool={tool}
          defaultDateFormat={settings.defaultDateFormat}
          onSelectStamp={(id) => {
            if (editingStampId && editingStampId !== id) handleEditStamp(null);
            setSelectedStampId(id);
          }}
          onEditStamp={handleEditStamp}
          onUpdateStamp={(id, patch) => setStamps((p) => p.map((s) => (s.id === id ? { ...s, ...patch } : s)))}
          onBeginTransform={pushHistory}
          onDeleteStamp={handleDeleteStamp}
          onManualPlace={handleManualPlace}
          onJumpToStamp={handleJumpToStamp}
          onCancelTool={() => setTool('select')}
          scrollContainerRef={scrollContainerRef}
        />
      ) : (
        <WelcomeScreen
          activeSignature={activeSignature}
          onOpenPdf={() => void handleOpenPdfDialog()}
          onDropPdfFile={(f) => void handleDropPdfFile(f)}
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
            if (pendingToolAfterAsset === kind) {
              setPendingToolAfterAsset(null);
              setTool(kind);
            }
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
            if (pendingToolAfterAsset === kind) {
              setPendingToolAfterAsset(null);
              setTool(kind);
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
          onClose={() => { setShowSigStudio(false); setPendingToolAfterAsset(null); }}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          isDesktop={api.isElectron}
          updateState={updateState}
          onSave={async (next) => {
            const trackChanged = next.updateChannel !== settings.updateChannel;
            setSettings(next);
            await api.saveSettings(next);
            pushToast({
              tone: 'success',
              title: 'Preferences saved',
              description: trackChanged
                ? `Switched to the ${next.updateChannel === 'beta' ? 'Beta' : 'Stable'} release track.`
                : 'Your preferences have been updated.',
            });
            if (trackChanged && api.isElectron) {
              setDismissedUpdateVersion(null);
              void api.checkForUpdates?.(true);
            }
          }}
          onCheckUpdates={async (channel) => {
            setDismissedUpdateVersion(null);
            if (channel && channel !== settings.updateChannel) {
              const next = { ...settings, updateChannel: channel };
              setSettings(next);
              await api.saveSettings(next);
            }
            const st = await api.checkForUpdates?.(false);
            if (st) setUpdateState(st);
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
