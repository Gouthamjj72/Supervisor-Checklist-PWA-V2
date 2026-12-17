import React from 'react';
import { AlertTriangle, HardDriveUpload, Trash2, X } from 'lucide-react';

interface ConfirmActionModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'primary' | 'danger' | 'amber' | 'emerald';
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  open,
  title,
  description,
  confirmLabel = 'Confirm & Save to Drive',
  cancelLabel = 'Cancel',
  tone = 'primary',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  if (!open) return null;

  const btnClasses =
    tone === 'danger'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : tone === 'amber'
      ? 'bg-amber-700 hover:bg-amber-800 text-white'
      : tone === 'emerald'
      ? 'bg-emerald-700 hover:bg-emerald-800 text-white'
      : 'bg-sky-600 hover:bg-sky-700 text-white';

  const iconBg =
    tone === 'danger'
      ? 'bg-red-100 text-red-700'
      : tone === 'amber'
      ? 'bg-amber-100 text-amber-800'
      : tone === 'emerald'
      ? 'bg-emerald-100 text-emerald-800'
      : 'bg-sky-100 text-sky-700';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconBg}`}
            >
              {tone === 'danger' ? (
                <Trash2 className="h-5 w-5" />
              ) : tone === 'amber' ? (
                <AlertTriangle className="h-5 w-5" />
              ) : (
                <HardDriveUpload className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                {title}
              </h3>
              <p className="mt-1 text-xs text-slate-600 leading-relaxed whitespace-pre-line">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
            aria-label="Close confirmation dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-slate-100">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[42px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`min-h-[42px] rounded-xl px-4 text-xs font-semibold shadow-xs disabled:opacity-60 transition-colors ${btnClasses}`}
          >
            {busy ? 'Saving…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
