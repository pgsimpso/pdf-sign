import React, { useState } from 'react';
import { FileUp, FileText, History, Trash2, Loader2 } from 'lucide-react';
import type { SessionSummary } from '../types';
import { formatSessionMeta } from '../lib/sessionUtils';
import { handleKeyboardActivate } from '../lib/platform';
import { useMinuteClock } from '../hooks/useMinuteClock';

interface WelcomeScreenProps {
  sessions: SessionSummary[];
  resumingSessionId: string | null;
  onOpenPdf: () => void;
  onDropPdfFile: (file: File) => void;
  onResumeSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onClearSessions: () => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  sessions,
  resumingSessionId,
  onOpenPdf,
  onDropPdfFile,
  onResumeSession,
  onDeleteSession,
  onClearSessions,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const nowMs = useMinuteClock(sessions.length > 0);

  const hasSessions = sessions.length > 0;

  return (
    <div className="flex-1 overflow-y-auto bg-[#fafaf9] flex items-center justify-center px-8 py-10">
      <div className="w-full max-w-xl space-y-7">
        <h1 className="text-4xl font-semibold text-slate-950 tracking-[-0.025em] leading-[1.1]">Fill &amp; Sign</h1>

        <div
          data-empty-state="pdf-dropzone"
          onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
          onDragLeave={() => setIsDragOver(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragOver(false);
            const file = e.dataTransfer.files?.[0];
            if (file) onDropPdfFile(file);
          }}
          className={`rounded-lg px-8 ${hasSessions ? 'py-9' : 'py-12'} text-center transition-all space-y-4 ${isDragOver ? 'bg-amber-50 ring-2 ring-amber-400' : 'bg-slate-200/55'}`}
        >
          <FileUp className="w-7 h-7 mx-auto text-slate-700 stroke-[1.75]" />
          <p className="text-[15px] font-semibold text-slate-900">Drop a PDF</p>
          <button type="button" onClick={onOpenPdf} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-bold shadow-sm transition">
            Open PDF
          </button>
        </div>

        {hasSessions && (
          <section className="space-y-3 pt-1">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-3.5 h-3.5 text-slate-400" />
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Recent</h2>
              </div>
              {sessions.length > 1 && (
                confirmClear ? (
                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      className="text-xs font-medium text-slate-400 hover:text-slate-700 transition"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmClear(false);
                        onClearSessions();
                      }}
                      className="text-xs font-semibold text-rose-600 hover:text-rose-700 transition"
                    >
                      Confirm
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className="text-xs font-medium text-slate-400 hover:text-slate-700 transition"
                  >
                    Clear
                  </button>
                )
              )}
            </div>

            <ul role="list" className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
              {sessions.map((session, index) => {
                const isLatest = index === 0;
                const isResuming = resumingSessionId === session.id;
                const isExportedClean = !session.hasUnsavedChanges && Boolean(session.lastExportedAt);

                return (
                  <li
                    key={session.id}
                    tabIndex={0}
                    onClick={() => { if (!resumingSessionId) onResumeSession(session.id); }}
                    onKeyDown={(e) => handleKeyboardActivate(e, () => { if (!resumingSessionId) onResumeSession(session.id); })}
                    className={`group flex items-center gap-3 rounded-lg px-3.5 py-2.5 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition ${
                      isLatest
                        ? 'bg-white ring-1 ring-slate-200/90 shadow-sm hover:ring-amber-300'
                        : 'bg-slate-200/40 hover:bg-white hover:ring-1 hover:ring-slate-200/80'
                    }`}
                  >
                    <div className={`w-8 h-8 rounded-md flex items-center justify-center shrink-0 ${
                      isLatest ? 'bg-amber-50 text-amber-700' : 'bg-slate-200/70 text-slate-500'
                    }`}>
                      <FileText className="w-4 h-4" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[13px] font-semibold text-slate-900 truncate" title={session.fileName}>
                          {session.fileName}
                        </span>
                        <span
                          className={`text-[10px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded shrink-0 ${
                            isExportedClean
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {isExportedClean ? 'Exported' : 'Draft'}
                        </span>
                      </div>
                      <div className="text-[11.5px] text-slate-500 truncate mt-0.5">
                        {formatSessionMeta(session, nowMs)}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={Boolean(resumingSessionId)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onResumeSession(session.id);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition disabled:opacity-50 ${
                          isLatest
                            ? 'bg-sign-navy hover:bg-slate-800 text-white'
                            : 'bg-white hover:bg-slate-100 text-slate-700 ring-1 ring-slate-200/90'
                        }`}
                      >
                        {isResuming && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>{isResuming ? 'Opening…' : 'Resume'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                        title="Remove draft"
                        aria-label="Remove draft"
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
};
