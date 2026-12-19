import React, { useCallback, useEffect, useRef, useState } from 'react';
import type * as pdfjsLib from 'pdfjs-dist';
import type {
  AppSettings,
  AssetKind,
  PdfPageInfo,
  PlacedStamp,
  SessionSaveRequest,
  SessionSaveStatus,
  SessionSummary,
  SignatureAsset,
  UpdateState,
} from './types';
import { DEFAULT_SETTINGS, getDesktopApi } from './hooks/useDesktopApi';
import { loadPdfDocument } from './lib/pdfLoader';
import { exportFlattenedPdf, exportSignedPdf, inspectPdfSecurity } from './lib/pdfExporter';
import { getTodayFormatted } from './lib/dateUtils';
import { clamp } from './lib/mathUtils';
import { filterRestorableStamps, upsertSessionSummary } from './lib/sessionUtils';
import {
  FALLBACK_TEXT_SIZE_PT,
  buildResizedTextStampPatch,
  computeInitialTextStampBox,
  ptToFontSizeRatio,
  type TextStyleDefaults,
} from './lib/textStyleUtils';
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
const AUTOSAVE_DEBOUNCE_MS = 350;

export function App() {
  const api = getDesktopApi();
  const [signatures, setSignatures] = useState<SignatureAsset[]>([]);
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [resumingSessionId, setResumingSessionId] = useState<string | null>(null);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pages, setPages] = useState<PdfPageInfo[]>([]);
  const [docBaselineTextSizePt, setDocBaselineTextSizePt] = useState<number>(FALLBACK_TEXT_SIZE_PT);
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

  const [lastExportedAt, setLastExportedAt] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saveStatus, setSaveStatus] = useState<SessionSaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const sessionPersistedRef = useRef(false);
  const dirtyForSaveRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const lastLoadedStampsRef = useRef<PlacedStamp[]>(stamps);
  const lastLoadedZoomRef = useRef<number>(zoom);
  const pendingScrollRestoreRef = useRef<number | null>(null);
  const savedScrollTopRef = useRef<number>(0);
  const saveSessionsRef = useRef<boolean>(settings.saveSessions);
  saveSessionsRef.current = settings.saveSessions;

  const fullSignatures = signatures.filter((s) => (s.assetKind ?? 'signature') === 'signature');
  const initialAssets = signatures.filter((s) => s.assetKind === 'initials');
  const activeSignature = fullSignatures.find((s) => s.id === settings.activeSignatureId) ?? fullSignatures[0] ?? null;
  const activeInitials = initialAssets.find((s) => s.id === settings.activeInitialsId) ?? initialAssets[0] ?? null;

  const textDefaults: TextStyleDefaults = {
    sizeMode: settings.defaultTextSizeMode,
    sizePt: settings.defaultTextSizePt,
    font: settings.defaultTextFont,
    color: settings.defaultTextColor,
    bold: settings.defaultTextBold,
    italic: settings.defaultTextItalic,
  };
  const effectiveTextSizePt =
    settings.defaultTextSizeMode === 'auto' ? docBaselineTextSizePt : settings.defaultTextSizePt;
  const textStampCount = stamps.filter((s) => s.kind === 'text' || s.kind === 'date').length;

  const handleChangeTextDefaults = useCallback(
    (patch: Partial<TextStyleDefaults>) => {
      setSettings((prev) => {
        const next: AppSettings = {
          ...prev,
          ...(patch.sizeMode !== undefined ? { defaultTextSizeMode: patch.sizeMode } : {}),
          ...(patch.sizePt !== undefined ? { defaultTextSizePt: patch.sizePt } : {}),
          ...(patch.font !== undefined ? { defaultTextFont: patch.font } : {}),
          ...(patch.color !== undefined ? { defaultTextColor: patch.color } : {}),
          ...(patch.bold !== undefined ? { defaultTextBold: patch.bold } : {}),
          ...(patch.italic !== undefined ? { defaultTextItalic: patch.italic } : {}),
        };
        void api.saveSettings(next);
        return next;
      });
    },
    [api]
  );

  const handleApplyTextDefaultsToAll = () => {
    if (textStampCount === 0) return;
    pushHistory();
    setStamps((prev) =>
      prev.map((s) => {
        if (s.kind !== 'text' && s.kind !== 'date') return s;
        const sizePatch = buildResizedTextStampPatch(s, effectiveTextSizePt, pages[s.pageIndex]);
        return {
          ...s,
          ...sizePatch,
          fontColor: settings.defaultTextColor,
          fontFamily: settings.defaultTextFont,
          fontBold: settings.defaultTextBold,
          fontItalic: settings.defaultTextItalic,
        };
      })
    );
  };

  const pushToast = useCallback((toast: Omit<ToastItem, 'id'>) => {
    const id = uid('toast');
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), 6500);
  }, []);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await api.listSessions();
      setSessions(list);
    } catch {
      // Non-fatal
    }
  }, [api]);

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
    api.listSessions().then((list) => {
      if (mounted) setSessions(list);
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

  const buildSessionSnapshotRef = useRef<
    (overrides?: Partial<Pick<SessionSaveRequest, 'hasUnsavedChanges' | 'lastExportedAt' | 'stamps'>>) => SessionSaveRequest | null
  >(() => null);

  buildSessionSnapshotRef.current = (overrides) => {
    if (!activeSessionId || !fileName || !pdfBytes) return null;
    const nextStamps = overrides?.stamps ?? stamps;
    const scrollTop = Math.max(0, Math.round(scrollContainerRef.current?.scrollTop ?? 0));
    const req: SessionSaveRequest = {
      id: activeSessionId,
      fileName,
      pageCount: pages.length,
      stamps: nextStamps,
      zoom,
      scrollTop,
      lastExportedAt: overrides?.lastExportedAt !== undefined ? overrides.lastExportedAt : lastExportedAt,
      hasUnsavedChanges: overrides?.hasUnsavedChanges !== undefined ? overrides.hasUnsavedChanges : hasUnsavedChanges,
    };
    if (!sessionPersistedRef.current) {
      req.pdfBytes = pdfBytes;
    }
    return req;
  };

  const clearPendingSaveTimer = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
  }, []);

  const persistSnapshot = useCallback(
    async (
      overrides?: Partial<Pick<SessionSaveRequest, 'hasUnsavedChanges' | 'lastExportedAt' | 'stamps'>>
    ): Promise<void> => {
      clearPendingSaveTimer();
      if (!saveSessionsRef.current) return;
      const snapshot = buildSessionSnapshotRef.current(overrides);
      if (!snapshot) return;
      const savingId = snapshot.id;
      setSaveStatus('saving');
      try {
        const summary = await api.saveSession(snapshot);
        if (buildSessionSnapshotRef.current()?.id === savingId) {
          sessionPersistedRef.current = true;
          dirtyForSaveRef.current = false;
          savedScrollTopRef.current = snapshot.scrollTop ?? 0;
          setSaveStatus('saved');
          setLastSavedAt(summary.updatedAt);
        }
        setSessions((prev) => upsertSessionSummary(prev, summary));
      } catch {
        if (buildSessionSnapshotRef.current()?.id === savingId) {
          setSaveStatus('error');
        }
      }
    },
    [api, clearPendingSaveTimer]
  );

  const flushActiveSessionAsync = useCallback(async () => {
    clearPendingSaveTimer();
    if (!saveSessionsRef.current) return;
    const snapshot = buildSessionSnapshotRef.current();
    if (!snapshot) return;
    const scrollChanged =
      sessionPersistedRef.current &&
      Math.abs((snapshot.scrollTop ?? 0) - savedScrollTopRef.current) > 24;
    if (!dirtyForSaveRef.current && !scrollChanged) return;
    if (!sessionPersistedRef.current && snapshot.stamps.length === 0) return;
    await persistSnapshot();
  }, [clearPendingSaveTimer, persistSnapshot]);

  const flushActiveSessionOnUnload = useCallback(() => {
    clearPendingSaveTimer();
    if (!saveSessionsRef.current) return;
    const snapshot = buildSessionSnapshotRef.current();
    if (!snapshot) return;
    const scrollChanged =
      sessionPersistedRef.current &&
      Math.abs((snapshot.scrollTop ?? 0) - savedScrollTopRef.current) > 24;
    if (!dirtyForSaveRef.current && !scrollChanged) return;
    if (!sessionPersistedRef.current && snapshot.stamps.length === 0) return;
    if (api.flushSessionSync) {
      const ok = api.flushSessionSync(snapshot);
      if (ok) {
        sessionPersistedRef.current = true;
        dirtyForSaveRef.current = false;
        savedScrollTopRef.current = snapshot.scrollTop ?? 0;
      }
    } else {
      void api.saveSession(snapshot);
    }
  }, [api, clearPendingSaveTimer]);

  // Auto-save whenever stamps are modified by the user
  useEffect(() => {
    if (!activeSessionId || !pdfBytes) return;
    if (stamps === lastLoadedStampsRef.current) return;
    if (!sessionPersistedRef.current && stamps.length === 0) return;

    setHasUnsavedChanges(true);
    clearPendingSaveTimer();
    if (!settings.saveSessions) {
      dirtyForSaveRef.current = false;
      setSaveStatus('idle');
      return;
    }
    dirtyForSaveRef.current = true;

    // Persist immediately on the very first stamp so source.pdf is cached right away
    const delay = sessionPersistedRef.current ? AUTOSAVE_DEBOUNCE_MS : 0;
    if (delay === 0) {
      void persistSnapshot({ hasUnsavedChanges: true });
      return;
    }
    setSaveStatus('saving');
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistSnapshot({ hasUnsavedChanges: true });
    }, delay);
  }, [stamps, activeSessionId, pdfBytes, settings.saveSessions, clearPendingSaveTimer, persistSnapshot]);

  // Persist zoom changes for already-tracked sessions without altering hasUnsavedChanges
  useEffect(() => {
    if (!activeSessionId || !pdfBytes || !sessionPersistedRef.current || !settings.saveSessions) return;
    if (zoom === lastLoadedZoomRef.current) return;
    lastLoadedZoomRef.current = zoom;
    dirtyForSaveRef.current = true;
    clearPendingSaveTimer();
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void persistSnapshot();
    }, 500);
  }, [zoom, activeSessionId, pdfBytes, settings.saveSessions, clearPendingSaveTimer, persistSnapshot]);

  // Restore scroll position after resuming a session
  useEffect(() => {
    if (!pdfDoc || pendingScrollRestoreRef.current === null) return;
    const targetTop = pendingScrollRestoreRef.current;
    pendingScrollRestoreRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = targetTop;
        savedScrollTopRef.current = targetTop;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [pdfDoc, pages.length]);

  // Flush unsaved edits on window close / page hide / tab hidden
  useEffect(() => {
    const onBeforeUnload = () => flushActiveSessionOnUnload();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void flushActiveSessionAsync();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onBeforeUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.removeEventListener('pagehide', onBeforeUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [flushActiveSessionOnUnload, flushActiveSessionAsync]);

  useEffect(() => () => clearPendingSaveTimer(), [clearPendingSaveTimer]);

  const pushHistory = () =>
    setHistory((prev) => [
      ...prev.slice(-29),
      stamps.map((s) => ({ ...s, rect: { ...s.rect } })),
    ]);

  const handleUndo = () => {
    if (!history.length) return;
    const last = history[history.length - 1];
    setHistory((prev) => prev.slice(0, -1));
    setStamps(last);
    setEditingStampId(null);
  };

  const openStudio = (mode: AssetKind = 'signature') => {
    setStudioMode(mode);
    setShowSigStudio(true);
  };

  const openPdfBytes = async (name: string, bytes: Uint8Array) => {
    try {
      await flushActiveSessionAsync();
      const loaded = await loadPdfDocument(bytes);
      const freshStamps: PlacedStamp[] = [];
      lastLoadedStampsRef.current = freshStamps;
      lastLoadedZoomRef.current = zoom;
      sessionPersistedRef.current = false;
      dirtyForSaveRef.current = false;
      savedScrollTopRef.current = 0;
      pendingScrollRestoreRef.current = null;

      setActiveSessionId(uid('sess'));
      setFileName(name);
      setPdfBytes(bytes);
      setPdfDoc(loaded.doc);
      setPages(loaded.pages);
      setDocBaselineTextSizePt(loaded.baselineTextSizePt);
      setStamps(freshStamps);
      setHistory([]);
      setSelectedStampId(null);
      setEditingStampId(null);
      setTool('select');
      setLastExportedAt(null);
      setHasUnsavedChanges(false);
      setSaveStatus('idle');
      setLastSavedAt(null);

      try {
        const sec = await inspectPdfSecurity(bytes);
        if (sec.isEncrypted) {
          pushToast({
            tone: 'error',
            title: 'Encrypted PDF',
            description: 'Decrypt before saving.',
          });
        } else if (sec.hasDigitalSignatures) {
          pushToast({
            tone: 'info',
            title: 'Digitally signed',
            description: 'Saving invalidates signatures.',
          });
        }
      } catch {
        // Non-fatal inspection error
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Can’t open PDF', description: err instanceof Error ? err.message : 'Unsupported file.' });
    }
  };

  const handleResumeSession = async (sessionId: string) => {
    if (sessionId === activeSessionId && pdfDoc) return;
    setResumingSessionId(sessionId);
    try {
      await flushActiveSessionAsync();
      const loadedSession = await api.loadSession(sessionId);
      if (!loadedSession) {
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        pushToast({
          tone: 'error',
          title: 'Draft unavailable',
        });
        return;
      }
      const loadedDoc = await loadPdfDocument(loadedSession.pdfBytes);
      const restoredStamps = filterRestorableStamps(loadedSession.stamps);
      const nextZoom =
        typeof loadedSession.zoom === 'number' && Number.isFinite(loadedSession.zoom)
          ? clamp(loadedSession.zoom, 0.6, 2.2)
          : zoom;

      lastLoadedStampsRef.current = restoredStamps;
      lastLoadedZoomRef.current = nextZoom;
      sessionPersistedRef.current = true;
      dirtyForSaveRef.current = false;
      pendingScrollRestoreRef.current =
        typeof loadedSession.scrollTop === 'number' && loadedSession.scrollTop > 0
          ? loadedSession.scrollTop
          : 0;
      savedScrollTopRef.current = pendingScrollRestoreRef.current;

      setActiveSessionId(loadedSession.summary.id);
      setFileName(loadedSession.summary.fileName);
      setPdfBytes(loadedSession.pdfBytes);
      setPdfDoc(loadedDoc.doc);
      setPages(loadedDoc.pages);
      setDocBaselineTextSizePt(loadedDoc.baselineTextSizePt);
      setZoom(nextZoom);
      setStamps(restoredStamps);
      setHistory([]);
      setSelectedStampId(null);
      setEditingStampId(null);
      setTool('select');
      setLastExportedAt(loadedSession.summary.lastExportedAt ?? null);
      setHasUnsavedChanges(loadedSession.summary.hasUnsavedChanges);
      setSaveStatus('saved');
      setLastSavedAt(loadedSession.summary.updatedAt);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: 'Can’t open draft',
        description: err instanceof Error ? err.message : 'Corrupted draft.',
      });
    } finally {
      setResumingSessionId(null);
    }
  };

  const handleCloseDocument = async () => {
    await flushActiveSessionAsync();
    clearPendingSaveTimer();
    const empty: PlacedStamp[] = [];
    lastLoadedStampsRef.current = empty;
    sessionPersistedRef.current = false;
    dirtyForSaveRef.current = false;
    pendingScrollRestoreRef.current = null;
    savedScrollTopRef.current = 0;

    setActiveSessionId(null);
    setFileName(null);
    setPdfBytes(null);
    setPdfDoc(null);
    setPages([]);
    setDocBaselineTextSizePt(FALLBACK_TEXT_SIZE_PT);
    setStamps(empty);
    setHistory([]);
    setSelectedStampId(null);
    setEditingStampId(null);
    setTool('select');
    setLastExportedAt(null);
    setHasUnsavedChanges(false);
    setSaveStatus('idle');
    setLastSavedAt(null);
    await refreshSessions();
  };

  const handleDeleteSession = async (sessionId: string) => {
    await api.deleteSession(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    if (sessionId === activeSessionId) {
      clearPendingSaveTimer();
      sessionPersistedRef.current = false;
      dirtyForSaveRef.current = false;
      setSaveStatus('idle');
      setLastSavedAt(null);
    }
  };

  const handleClearSessions = async () => {
    await api.clearSessions();
    setSessions([]);
    if (activeSessionId) {
      clearPendingSaveTimer();
      sessionPersistedRef.current = false;
      dirtyForSaveRef.current = false;
      setSaveStatus('idle');
      setLastSavedAt(null);
    }
  };

  const handleOpenPdfDialog = async () => {
    const res = await api.openPdfDialog();
    if (res) await openPdfBytes(res.fileName, res.bytes);
  };

  const handleDropPdfFile = async (file: File) =>
    isPdf(file)
      ? openPdfBytes(file.name, new Uint8Array(await file.arrayBuffer()))
      : pushToast({ tone: 'error', title: 'PDFs only', description: file.name });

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
      return;
    }
    if (nextTool === 'initials' && !activeInitials) {
      setPendingToolAfterAsset('initials');
      openStudio('initials');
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

    const textFontSizeRatio = ptToFontSizeRatio(effectiveTextSizePt, pageInfo);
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
    } else if (tool === 'date' || tool === 'text') {
      const box = computeInitialTextStampBox(tool, textFontSizeRatio, pageAspect);
      w = box.width;
      h = box.height;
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
              fontSizeRatio: textFontSizeRatio,
              fontColor: settings.defaultTextColor,
              fontFamily: settings.defaultTextFont,
              fontBold: settings.defaultTextBold,
              fontItalic: settings.defaultTextItalic,
            };

    setStamps((p) => [...p, nextStamp]);
    setSelectedStampId(id);
    if (tool === 'text') setEditingStampId(id);
    setTool('select');
  };

  const handleJumpToStamp = (stamp: PlacedStamp) => {
    setSelectedStampId(stamp.id);
    const root = scrollContainerRef.current;
    const escapedId =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(stamp.id)
        : stamp.id.replace(/["\\]/g, '\\$&');
    (root?.querySelector(`[data-stamp-id="${escapedId}"]`) ?? root?.querySelector(`[data-page-index="${stamp.pageIndex}"]`))
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  const handleSavePdf = async () => {
    if (!pdfBytes || !fileName) return;
    handleEditStamp(null);
    setIsSaving(true);
    try {
      const outName = fileName.replace(/\.pdf$/i, '') + '_signed.pdf';
      const nonEmptyStamps = stamps.filter((s) => s.kind !== 'text' || Boolean(s.text?.trim()));
      const exportedBytes =
        settings.flattenOnExport && pdfDoc
          ? await exportFlattenedPdf(pdfDoc, pages, nonEmptyStamps)
          : await exportSignedPdf(pdfBytes, nonEmptyStamps);
      const res = await api.savePdfDialog(outName, exportedBytes);
      if (res.saved) {
        const exportedAt = new Date().toISOString();
        setLastExportedAt(exportedAt);
        setHasUnsavedChanges(false);
        if (settings.clearSessionOnExport && activeSessionId) {
          clearPendingSaveTimer();
          sessionPersistedRef.current = false;
          dirtyForSaveRef.current = false;
          setSaveStatus('idle');
          setLastSavedAt(null);
          await api.deleteSession(activeSessionId);
          setSessions((prev) => prev.filter((s) => s.id !== activeSessionId));
        } else if (settings.saveSessions && (sessionPersistedRef.current || nonEmptyStamps.length > 0)) {
          void persistSnapshot({
            stamps: nonEmptyStamps,
            lastExportedAt: exportedAt,
            hasUnsavedChanges: false,
          });
        }
        pushToast({ tone: 'success', title: 'Saved', description: res.filePath || outName, filePath: api.isElectron ? res.filePath : undefined });
      } else if (res.error) {
        pushToast({ tone: 'error', title: 'Save failed', description: res.error });
      }
    } catch (err) {
      pushToast({ tone: 'error', title: 'Export failed', description: err instanceof Error ? err.message : String(err) });
    } finally { setIsSaving(false); }
  };

  const keyHandlerRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (e) => {
    const t = e.target as HTMLElement | null;
    const inInput = Boolean(
      t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    );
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
        sessions={sessions}
        activeSessionId={activeSessionId}
        onOpenPdf={() => void handleOpenPdfDialog()}
        onSavePdf={() => void handleSavePdf()}
        onCloseDocument={() => void handleCloseDocument()}
        onResumeSession={(id) => void handleResumeSession(id)}
        onOpenSignatureStudio={(mode) => openStudio(mode ?? 'signature')}
        onOpenSettings={() => setShowSettings(true)}
        onCheckUpdates={api.isElectron ? () => {
          setDismissedUpdateVersion(null);
          void api.checkForUpdates?.().then((st) => {
            if (!st) return;
            setUpdateState(st);
            if (st.phase === 'not-available') {
              pushToast({ tone: 'info', title: 'Up to date', description: `v${st.currentVersion}` });
            } else if (st.phase === 'unsupported') {
              pushToast({ tone: 'info', title: 'Updates unavailable', description: st.error || 'Installer builds only.' });
            } else if (st.phase === 'error') {
              pushToast({ tone: 'error', title: 'Update failed', description: st.error || 'Server unreachable.' });
            }
          });
        } : undefined}
        onToggleFullscreen={api.isElectron ? () => { void api.toggleFullscreen?.(); } : undefined}
        onQuitApp={api.isElectron ? () => { flushActiveSessionOnUnload(); void api.quitApp?.(); } : undefined}
        onSelectTool={handleSelectTool}
        onZoomChange={setZoom}
        onUndo={handleUndo}
        textDefaults={textDefaults}
        docBaselineTextSizePt={docBaselineTextSizePt}
        textStampCount={textStampCount}
        onChangeTextDefaults={handleChangeTextDefaults}
        onApplyTextDefaultsToAll={handleApplyTextDefaultsToAll}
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
          saveStatus={saveStatus}
          lastSavedAt={lastSavedAt}
          lastExportedAt={lastExportedAt}
          hasUnsavedChanges={hasUnsavedChanges}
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
          sessions={sessions}
          resumingSessionId={resumingSessionId}
          onOpenPdf={() => void handleOpenPdfDialog()}
          onDropPdfFile={(f) => void handleDropPdfFile(f)}
          onResumeSession={(id) => void handleResumeSession(id)}
          onDeleteSession={(id) => void handleDeleteSession(id)}
          onClearSessions={() => void handleClearSessions()}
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
          sessionCount={sessions.length}
          onClearSessions={() => void handleClearSessions()}
          onSave={async (next) => {
            const trackChanged = next.updateChannel !== settings.updateChannel;
            setSettings(next);
            await api.saveSettings(next);
            pushToast({
              tone: 'success',
              title: 'Saved',
              description: trackChanged
                ? `${next.updateChannel === 'beta' ? 'Beta' : 'Stable'} channel`
                : undefined,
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
