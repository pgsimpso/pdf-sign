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

export const ToastContainer: React.FC<ToastContainerProps> = ({
  toasts,
  onDismiss,
  onRevealFile,
  onOpenFile,
}) => {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-md pointer-events-none">
      {toasts.map((toast) => {
        const Icon =
          toast.tone === 'success'
            ? CheckCircle2
            : toast.tone === 'error'
              ? AlertCircle
              : Info;
        const iconColor =
          toast.tone === 'success'
            ? 'text-emerald-500'
            : toast.tone === 'error'
              ? 'text-rose-500'
              : 'text-amber-500';

        return (
          <div
            key={toast.id}
            className="pointer-events-auto flex items-start gap-3 rounded-xl bg-slate-900/95 text-white px-4 py-3.5 shadow-floating border border-slate-700/80 backdrop-blur"
          >
            <Icon className={`w-5 h-5 mt-0.5 shrink-0 ${iconColor}`} />
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold leading-snug">{toast.title}</div>
              {toast.description && (
                <div className="text-xs text-slate-300 mt-0.5 break-words">{toast.description}</div>
              )}
              {toast.filePath && (onRevealFile || onOpenFile) && (
                <div className="flex items-center gap-2 mt-2">
                  {onOpenFile && (
                    <button
                      type="button"
                      onClick={() => onOpenFile(toast.filePath!)}
                      className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md bg-amber-400 text-slate-950 hover:bg-amber-300 transition"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open PDF
                    </button>
                  )}
                  {onRevealFile && (
                    <button
                      type="button"
                      onClick={() => onRevealFile(toast.filePath!)}
                      className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-md bg-slate-700 text-slate-100 hover:bg-slate-600 transition"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Show in Folder
                    </button>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-slate-400 hover:text-white p-0.5 rounded transition"
              aria-label="Dismiss notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
