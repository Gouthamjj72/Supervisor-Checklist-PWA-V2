import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCheck,
  Edit3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ContainerEntry } from '../types/audit';

interface ContainersSubChecklistModalProps {
  isOpen: boolean;
  readOnly?: boolean;
  containers: ContainerEntry[];
  onChangeContainers: (next: ContainerEntry[]) => void;
  onAddCustomContainer: (name: string) => void;
  onRemoveContainer: (id: string) => void;
  onClose: () => void;
}

export const ContainersSubChecklistModal: React.FC<
  ContainersSubChecklistModalProps
> = ({
  isOpen,
  readOnly = false,
  containers,
  onChangeContainers,
  onAddCustomContainer,
  onRemoveContainer,
  onClose,
}) => {
  const [editMode, setEditMode] = useState(false);
  const [newName, setNewName] = useState('');

  if (!isOpen) return null;

  const passCount = containers.filter((c) => c.status === 'pass').length;
  const failCount = containers.filter((c) => c.status === 'fail').length;

  const updateContainer = (id: string, patch: Partial<ContainerEntry>) => {
    if (readOnly) return;
    onChangeContainers(
      containers.map((c) => (c.id === id ? { ...c, ...patch } : c))
    );
  };

  const handleMarkAllPass = () => {
    if (readOnly) return;
    onChangeContainers(
      containers.map((c) => ({ ...c, status: 'pass', remarks: '' }))
    );
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onAddCustomContainer(trimmed);
    setNewName('');
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 sm:bg-slate-900/50 sm:p-6 sm:backdrop-blur-sm">
      <div className="mx-auto flex h-full w-full max-w-2xl flex-col bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-slate-900 truncate sm:text-lg">
              Food Storage &amp; Containers
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {passCount} Pass · {failCount} Fail ·{' '}
              {containers.length - passCount - failCount} Pending
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {!readOnly && (
              <button
                type="button"
                onClick={() => setEditMode((v) => !v)}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                  editMode
                    ? 'border-sky-600 bg-sky-50 text-sky-700'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Edit3 className="h-3.5 w-3.5" />
                {editMode ? 'Done Editing' : 'Edit List'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
              aria-label="Close container checklist"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* One-tap Mark All Pass + Add */}
        {!readOnly && (
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6 space-y-3">
            <button
              type="button"
              onClick={handleMarkAllPass}
              className="flex w-full min-h-[44px] items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors"
            >
              <CheckCheck className="h-4 w-4" />
              Mark All Containers Pass
            </button>

            {editMode && (
              <form onSubmit={handleAddSubmit} className="flex gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Add custom container item…"
                  maxLength={70}
                  className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-sky-600 px-4 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  <Plus className="h-4 w-4" />
                  Add
                </button>
              </form>
            )}
          </div>
        )}

        {/* Containers List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {containers.map((cont, idx) => (
            <div
              key={cont.id}
              className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">
                    <span className="font-mono text-xs text-slate-400 mr-1.5">
                      {String(idx + 1).padStart(2, '0')}.
                    </span>
                    {cont.name}
                  </p>
                  {cont.carriedForwardWarning && (
                    <div className="mt-1.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                      <span>
                        Carried-forward violation: {cont.carriedForwardNote || 'Previously failed'}
                      </span>
                    </div>
                  )}
                </div>

                {editMode && !readOnly && containers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onRemoveContainer(cont.id)}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-red-600 hover:bg-red-50"
                    aria-label={`Remove ${cont.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() =>
                    updateContainer(cont.id, { status: 'pass', remarks: '' })
                  }
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors ${
                    cont.status === 'pass'
                      ? 'border-emerald-600 bg-emerald-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Check className="h-4 w-4" />
                  Pass
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => updateContainer(cont.id, { status: 'fail' })}
                  className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition-colors ${
                    cont.status === 'fail'
                      ? 'border-red-600 bg-red-600 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <X className="h-4 w-4" />
                  Fail
                </button>
              </div>

              {cont.status === 'fail' && (
                <div className="rounded-xl border border-red-100 bg-red-50/50 p-3 space-y-1.5">
                  <label className="block text-xs font-semibold text-red-800">
                    Container Violation Remarks (Required)
                  </label>
                  <textarea
                    rows={2}
                    disabled={readOnly}
                    value={cont.remarks}
                    onChange={(e) =>
                      updateContainer(cont.id, { remarks: e.target.value })
                    }
                    placeholder="Specify uncovered, unclean, or storage issue…"
                    maxLength={300}
                    className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-500 focus:outline-none"
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="border-t border-slate-200 bg-white px-4 py-3 sm:px-6 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[48px] rounded-xl bg-sky-600 text-sm font-semibold text-white hover:bg-sky-700"
          >
            Save &amp; Return to Checklist
          </button>
        </div>
      </div>
    </div>
  );
};
