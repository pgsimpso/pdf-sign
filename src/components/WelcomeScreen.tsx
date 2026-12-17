import React, { useState } from 'react';
import { FileUp, PenTool, CheckCircle2, ArrowRight, FileText } from 'lucide-react';
import type { SignatureAsset } from '../types';

interface WelcomeScreenProps {
  activeSignature: SignatureAsset | null;
  onOpenPdf: () => void;
  onDropPdfFile: (file: File) => void;
  onTrySampleContract: () => void;
  onOpenSignatureStudio: () => void;
}

const STEPS = [
  ['01', 'Save once.', 'Store transparent signatures and initials locally.'],
  ['02', 'Fill anywhere.', 'Place signatures, initials, dates, or custom text on any page.'],
  ['03', 'Export cleanly.', 'Save a sharp PDF with original text and vectors intact.'],
];

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  activeSignature,
  onOpenPdf,
  onDropPdfFile,
  onTrySampleContract,
  onOpenSignatureStudio,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <div className="flex-1 overflow-y-auto bg-[#fafaf9] flex items-center justify-center px-8 py-12">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-14 lg:gap-20 items-start">
        <div className="lg:col-span-7 space-y-8">
          <div className="space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-amber-700">Yellowtab</div>
            <h1 className="text-4xl font-semibold text-slate-950 tracking-[-0.025em] leading-[1.1]">Fill &amp; Sign PDFs</h1>
            <p className="text-[15px] text-slate-500 leading-relaxed max-w-md pt-0.5">
              Drop in any PDF to place your signature, initials, date, or custom text right where you need it.
            </p>
          </div>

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
            className={`rounded-lg px-8 py-12 text-center transition-all space-y-4 ${isDragOver ? 'bg-amber-50 ring-2 ring-amber-400' : 'bg-slate-200/55'}`}
          >
            <FileUp className="w-7 h-7 mx-auto text-slate-700 stroke-[1.75]" />
            <p className="text-[15px] font-semibold text-slate-900">Drop any PDF here.</p>
            <button type="button" onClick={onOpenPdf} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-bold shadow-sm transition">
              Open PDF
            </button>
          </div>

          <div className="flex items-center gap-4 pt-1">
            <button type="button" onClick={onTrySampleContract} className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 transition">
              <FileText className="w-3.5 h-3.5 text-amber-600" />
              <span>Try Sample</span>
              <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
            </button>
            <span className="text-xs text-slate-400">2-page sample agreement to fill and sign</span>
          </div>
        </div>

        <div className="lg:col-span-5 space-y-12 lg:pt-2">
          <section className="space-y-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">Saved Signature</h2>
              {activeSignature && (
                <button type="button" onClick={onOpenSignatureStudio} className="text-xs font-medium text-amber-700 hover:text-amber-900 transition">Change</button>
              )}
            </div>

            {activeSignature ? (
              <div className="space-y-3">
                <div onClick={onOpenSignatureStudio} className="h-24 rounded-lg checkerboard-bg flex items-center justify-center p-4 cursor-pointer hover:opacity-90 transition">
                  <img src={activeSignature.dataUrl} alt={activeSignature.name} className="max-h-full max-w-full object-contain" />
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-slate-900">{activeSignature.name}</span>
                  <span className="text-slate-400">· Ready</span>
                </div>
              </div>
            ) : (
              <div data-empty-state="signature-vault" className="space-y-3.5">
                <p className="text-[13px] text-slate-500">No saved signature yet.</p>
                <button type="button" onClick={onOpenSignatureStudio} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-sign-navy hover:bg-slate-800 text-white text-xs font-semibold transition">
                  <PenTool className="w-3.5 h-3.5 text-amber-400" />
                  Add Signature
                </button>
              </div>
            )}
          </section>

          <section className="space-y-4">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">How It Works</h2>
            <ol className="space-y-4">
              {STEPS.map(([num, title, desc]) => (
                <li key={num} className="flex items-baseline gap-4">
                  <span className="font-mono text-[11px] font-semibold text-amber-700 shrink-0">{num}</span>
                  <div className="text-[13px] text-slate-500 leading-relaxed">
                    <span className="font-semibold text-slate-900">{title}</span> {desc}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
};
