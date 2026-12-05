import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Wrench,
  X,
} from 'lucide-react';

interface GuideTourModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const STEPS = [
  {
    title: '1. Choose Daily Batch',
    icon: ClipboardList,
    body: 'Switch between Morning Opening (11:00 AM – 2:00 PM · 22 items) and Evening Closing (7:00 PM – Closing · 17 items) for your locked outlet.',
  },
  {
    title: '2. Mark Pass, Fail, or N/A',
    icon: CheckCircle2,
    body: 'Tap Pass ✓, Fail ✕, or N/A — on every item. Fail requires mandatory remarks (and supports photo evidence); N/A requires a mandatory reason.',
  },
  {
    title: '3. Equipment & Containers',
    icon: Wrench,
    body: 'Inspect all Home Appliances (#19 / #15) and Food Storage Containers (#21 / #16). Any appliance issue or failed container automatically flags its parent item as Fail.',
  },
  {
    title: '4. Live Selfie & Approval',
    icon: Camera,
    body: 'Capture your live supervisor selfie on the final item (#22 / #17), then tick the Final Supervisor Approval checkbox to unlock submission.',
  },
  {
    title: '5. Submit & Review Reminders',
    icon: AlertTriangle,
    body: 'Tap Submit & Lock to sync to Management in real time (or auto-save offline). Unresolved issues appear as amber reminders on the next inspection.',
  },
];

export const GuideTourModal: React.FC<GuideTourModalProps> = ({
  isOpen,
  onClose,
}) => {
  const [stepIdx, setStepIdx] = useState(0);

  if (!isOpen) return null;

  const current = STEPS[stepIdx];
  const Icon = current.icon;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-sky-700 tabular-nums">
            Quick Guide · Step {stepIdx + 1} of {STEPS.length}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close guide"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
            <Icon className="h-6 w-6" />
          </div>
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900">
              {current.title}
            </h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {current.body}
            </p>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-1.5">
          {STEPS.map((s, idx) => (
            <button
              key={s.title}
              type="button"
              onClick={() => setStepIdx(idx)}
              aria-label={`Go to step ${idx + 1}`}
              className={`h-2 flex-1 rounded-full transition-colors ${
                idx === stepIdx ? 'bg-sky-600' : 'bg-slate-200'
              }`}
            />
          ))}
        </div>

        <div className="mt-6 flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={stepIdx === 0}
            onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-4 w-4" />
            Back
          </button>
          {stepIdx < STEPS.length - 1 ? (
            <button
              type="button"
              onClick={() => setStepIdx((i) => Math.min(STEPS.length - 1, i + 1))}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-600 px-5 text-sm font-semibold text-white hover:bg-sky-700"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-sky-600 px-5 text-sm font-semibold text-white hover:bg-sky-700"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
