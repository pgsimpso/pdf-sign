import React from 'react';
import { CheckCircle2, AlertCircle, Info, FolderOpen, ExternalLink, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  tone: 'success' | 'error' | 'info';
  title: string;
  description?: string;
  filePath?: string;
}

interface ToastContainerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onRevealFile?: (filePath: string) => void;
  onOpenFile?: (filePath: string) => void;
}

const TONE_UI = {
  success: { Icon: CheckCircle2, color: 'text-emerald-400' },
  error: { Icon: AlertCircle, color: 'text-rose-400' },
  info: { Icon: Info, color: 'text-amber-400' },
};

export const ToastContainer: React.FC<ToastContainerProps> = ({ toasts, onDismiss, onRevealFile, onOpenFile }) => {
  if (!toasts.length) return null;
  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-md pointer-events-none"
    >
      {toasts.map((toast) => {
        const { Icon, color } = TONE_UI[toast.tone];
        return (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex items-start gap-3 rounded-lg bg-slate-900/95 text-white px-4 py-3.5 shadow-floating backdrop-blur"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${color}`} />
            <div className="flex-1 min-w-0">
              <div className="text-xs font-semibold leading-snug">{toast.title}</div>
              {toast.description && <div className="text-xs text-slate-400 mt-0.5 break-words">{toast.description}</div>}
              {toast.filePath && (onRevealFile || onOpenFile) && (
                <div className="flex items-center gap-2 mt-2.5">
                  {onOpenFile && (
                    <button type="button" onClick={() => onOpenFile(toast.filePath!)} className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded bg-amber-400 text-slate-950 hover:bg-amber-300 transition">
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open
                    </button>
                  )}
                  {onRevealFile && (
                    <button type="button" onClick={() => onRevealFile(toast.filePath!)} className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded bg-white/10 text-slate-100 hover:bg-white/20 transition">
                      <FolderOpen className="w-3.5 h-3.5" />
                      Show
                    </button>
                  )}
                </div>
              )}
            </div>
            <button type="button" onClick={() => onDismiss(toast.id)} className="text-slate-500 hover:text-white p-0.5 rounded transition" aria-label="Dismiss">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
