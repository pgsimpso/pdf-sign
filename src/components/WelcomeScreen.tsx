import React, { useState } from 'react';
import {
  FileUp,
  PenTool,
  Sparkles,
  MousePointerClick,
  CheckCircle2,
  FileText,
  ArrowRight,
} from 'lucide-react';
import type { SignatureAsset } from '../types';

interface WelcomeScreenProps {
  activeSignature: SignatureAsset | null;
  onOpenPdf: () => void;
  onDropPdfFile: (file: File) => void;
  onTrySampleContract: () => void;
  onOpenSignatureStudio: () => void;
}

export const WelcomeScreen: React.FC<WelcomeScreenProps> = ({
  activeSignature,
  onOpenPdf,
  onDropPdfFile,
  onTrySampleContract,
  onOpenSignatureStudio,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <div className="flex-1 overflow-y-auto bg-gradient-to-b from-slate-100 to-slate-200/70 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl space-y-6">
        {/* Hero Card */}
        <div className="rounded-3xl bg-white shadow-floating border border-slate-200/90 overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-5">
            {/* Left Dropzone */}
            <div className="lg:col-span-3 p-8 lg:p-10 flex flex-col justify-between">
              <div>
                <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold mb-4">
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                  DocuSign Click-to-Sign UX for Any PDF
                </div>
                <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight leading-tight">
                  Drop any PDF. Click to sign &amp; date. Save.
                </h1>
                <p className="text-sm text-slate-600 mt-2.5 leading-relaxed">
                  SignFlow uses Vision &amp; ML to locate signature blanks and paired date fields
                  automatically on load—even on scanned or non-fillable PDFs.
                </p>
              </div>

              {/* PDF Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragOver(true);
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragOver(false);
                  const file = e.dataTransfer.files?.[0];
                  if (file) onDropPdfFile(file);
                }}
                onClick={onOpenPdf}
                className={`mt-6 rounded-2xl border-2 border-dashed p-7 text-center cursor-pointer transition ${
                  isDragOver
                    ? 'border-amber-500 bg-amber-50/80 scale-[1.01]'
                    : 'border-slate-300 bg-slate-50 hover:border-sign-navy hover:bg-slate-100/70'
                }`}
              >
                <div className="w-12 h-12 mx-auto rounded-2xl bg-sign-navy text-amber-400 flex items-center justify-center shadow-sm mb-3">
                  <FileUp className="w-6 h-6" />
                </div>
                <div className="text-sm font-bold text-slate-900">
                  Drop a PDF here, or click to browse
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  Contracts, NDAs, leases, tax forms, permission slips &amp; scanned PDFs
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onTrySampleContract}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-bold shadow-sm transition"
                >
                  <FileText className="w-4 h-4" />
                  Try Sample 2-Page Contract
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <span className="text-xs text-slate-400">
                  Tests auto-detection, paired dates &amp; one-click signing instantly
                </span>
              </div>
            </div>

            {/* Right Column: Signature Vault Status + 3-Step Overview */}
            <div className="lg:col-span-2 bg-sign-navy text-white p-8 flex flex-col justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-amber-400 mb-3">
                  Your Persistent Signature
                </div>

                {activeSignature ? (
                  <div className="rounded-2xl bg-white/10 border border-white/15 p-4 space-y-3">
                    <div className="h-24 rounded-xl checkerboard-bg flex items-center justify-center p-3">
                      <img
                        src={activeSignature.dataUrl}
                        alt={activeSignature.name}
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-semibold text-white flex items-center gap-1.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                          {activeSignature.name}
                        </div>
                        <div className="text-[11px] text-slate-300">
                          Transparent PNG ready for one-click signing
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenSignatureStudio}
                        className="text-xs font-semibold text-amber-300 hover:text-amber-200 underline"
                      >
                        Change
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="rounded-2xl bg-white/10 border border-dashed border-amber-400/50 p-5 space-y-3">
                    <p className="text-xs text-slate-200 leading-relaxed">
                      Upload any photo or scan of your signature on paper. SignFlow automatically
                      removes the background and saves a crisp transparent PNG for future sessions.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenSignatureStudio}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sign-gold hover:bg-sign-goldHover text-slate-950 text-xs font-bold shadow-sm transition"
                    >
                      <PenTool className="w-4 h-4" />
                      Extract Signature from Image
                    </button>
                  </div>
                )}
              </div>

              <div className="mt-8 space-y-3.5 pt-6 border-t border-white/10">
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center text-xs font-bold shrink-0">
                    1
                  </div>
                  <div className="text-xs text-slate-200">
                    <strong className="text-white">Auto-extract once:</strong> Transparent ink extracted from any photo and persisted locally.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center text-xs font-bold shrink-0">
                    2
                  </div>
                  <div className="text-xs text-slate-200">
                    <strong className="text-white">Vision/ML hotspots:</strong> Signature blanks &amp; paired date lines highlight on load.
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="w-6 h-6 rounded-full bg-amber-400/20 text-amber-300 flex items-center justify-center text-xs font-bold shrink-0">
                    3
                  </div>
                  <div className="text-xs text-slate-200">
                    <strong className="text-white">One-click stamp &amp; save:</strong> Stamps signature + editable today&apos;s date into a crisp lossless PDF.
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Footer capability strip */}
        <div className="flex flex-wrap items-center justify-center gap-6 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <MousePointerClick className="w-3.5 h-3.5 text-amber-600" />
            100% Local &amp; Private by Default
          </span>
          <span>•</span>
          <span>Offline Local Vision + ML + OCR</span>
          <span>•</span>
          <span>Optional Gemini / OpenAI / Claude / Ollama Vision</span>
        </div>
      </div>
    </div>
  );
};
