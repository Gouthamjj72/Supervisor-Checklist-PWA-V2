import React, { useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCheck,
  Edit3,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { ApplianceEntry, ApplianceStatus } from '../types/audit';
import { compressImageFile } from '../utils/imageCompress';

interface EquipmentSubChecklistModalProps {
  isOpen: boolean;
  readOnly?: boolean;
  appliances: ApplianceEntry[];
  onChangeAppliances: (next: ApplianceEntry[]) => void;
  onAddCustomAppliance: (name: string) => void;
  onRemoveAppliance: (id: string) => void;
  onClose: () => void;
}

type FilterTab = 'all' | 'unchecked' | 'issues';

export const EquipmentSubChecklistModal: React.FC<
  EquipmentSubChecklistModalProps
> = ({
  isOpen,
  readOnly = false,
  appliances,
  onChangeAppliances,
  onAddCustomAppliance,
  onRemoveAppliance,
  onClose,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [editMode, setEditMode] = useState(false);
  const [newName, setNewName] = useState('');
  const [uploadingId, setUploadingId] = useState<string | null>(null);

  if (!isOpen) return null;

  const uncheckedCount = appliances.filter((a) => a.status === 'pending').length;
  const issuesCount = appliances.filter(
    (a) => a.status === 'not_working' || a.status === 'maintenance'
  ).length;

  const filtered = appliances.filter((a) => {
    if (filter === 'unchecked') return a.status === 'pending';
    if (filter === 'issues')
      return a.status === 'not_working' || a.status === 'maintenance';
    return true;
  });

  const updateAppliance = (id: string, patch: Partial<ApplianceEntry>) => {
    if (readOnly) return;
    onChangeAppliances(
      appliances.map((a) => (a.id === id ? { ...a, ...patch } : a))
    );
  };

  const handleMarkAll = (status: ApplianceStatus) => {
    if (readOnly) return;
    onChangeAppliances(
      appliances.map((a) => ({
        ...a,
        status,
        remarks:
          status === 'working' || status === 'not_available' || status === 'pending'
            ? ''
            : a.remarks,
        photoThumbnail:
          status === 'working' || status === 'not_available' || status === 'pending'
            ? ''
            : a.photoThumbnail,
      }))
    );
  };

  const handlePhotoUpload = async (id: string, file?: File) => {
    if (!file || readOnly) return;
    setUploadingId(id);
    try {
      const compressed = await compressImageFile(file, {
        maxWidth: 420,
        quality: 0.58,
        maxBytes: 35000,
      });
      updateAppliance(id, { photoThumbnail: compressed });
    } catch (err) {
      console.error('Image compression failed:', err);
    } finally {
      setUploadingId(null);
    }
  };

  const handleAddSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    onAddCustomAppliance(trimmed);
    setNewName('');
  };

  const statusButtons: {
    value: ApplianceStatus;
    label: string;
    activeClass: string;
  }[] = [
    {
      value: 'working',
      label: 'Working Properly',
      activeClass: 'bg-emerald-600 text-white border-emerald-600',
    },
    {
      value: 'not_working',
      label: 'Not Working',
      activeClass: 'bg-red-600 text-white border-red-600',
    },
    {
      value: 'maintenance',
      label: 'Maintenance Required',
      activeClass: 'bg-amber-600 text-white border-amber-600',
    },
    {
      value: 'not_available',
      label: 'Not Available',
      activeClass: 'bg-slate-600 text-white border-slate-600',
    },
  ];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 sm:bg-slate-900/50 sm:p-6 sm:backdrop-blur-sm">
      <div className="mx-auto flex h-full w-full max-w-3xl flex-col bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-slate-900 truncate sm:text-lg">
              Home Appliances &amp; Machineries
            </h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {appliances.length - uncheckedCount}/{appliances.length} evaluated ·{' '}
              {issuesCount} {issuesCount === 1 ? 'issue' : 'issues'}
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
              aria-label="Close equipment checklist"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Filter Bar + Mark All + Add Custom Item */}
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6 space-y-3">
          <div className="flex items-center gap-1.5 rounded-xl bg-slate-200/70 p-1">
            {(
              [
                { id: 'all', label: `All (${appliances.length})` },
                { id: 'unchecked', label: `Unchecked (${uncheckedCount})` },
                { id: 'issues', label: `Issues (${issuesCount})` },
              ] as { id: FilterTab; label: string }[]
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`flex-1 min-h-[40px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleMarkAll('working')}
                className="flex-1 min-w-[180px] min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors"
              >
                <CheckCheck className="h-4 w-4 shrink-0" />
                Mark All Working Properly
              </button>
              <button
                type="button"
                onClick={() => handleMarkAll('not_available')}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Mark All N/A
              </button>
              <button
                type="button"
                onClick={() => handleMarkAll('pending')}
                className="min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            </div>
          )}

          {editMode && !readOnly && (
            <form onSubmit={handleAddSubmit} className="flex gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Add custom appliance or machinery…"
                maxLength={80}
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

        {/* Appliances List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">
              No appliances match this filter.
            </div>
          ) : (
            filtered.map((app, index) => {
              const needsRemarks =
                app.status === 'not_working' || app.status === 'maintenance';
              return (
                <div
                  key={app.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        <span className="font-mono text-xs text-slate-400 mr-1.5">
                          {String(index + 1).padStart(2, '0')}.
                        </span>
                        {app.name}
                      </p>
                      {app.carriedForwardWarning && (
                        <div className="mt-1.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-600" />
                          <span>
                            Carried-forward issue: {app.carriedForwardNote || 'Previously reported'}
                          </span>
                        </div>
                      )}
                    </div>
                    {editMode && !readOnly && appliances.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onRemoveAppliance(app.id)}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-red-600 hover:bg-red-50"
                        aria-label={`Remove ${app.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {statusButtons.map((btn) => {
                      const active = app.status === btn.value;
                      return (
                        <button
                          key={btn.value}
                          type="button"
                          disabled={readOnly}
                          onClick={() =>
                            updateAppliance(app.id, { status: btn.value })
                          }
                          className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
                            active
                              ? btn.activeClass
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {btn.label}
                        </button>
                      );
                    })}
                  </div>

                  {needsRemarks && (
                    <div className="space-y-2.5 rounded-xl bg-red-50/50 border border-red-100 p-3">
                      <label className="block text-xs font-semibold text-red-800">
                        Issue Remarks (Required)
                      </label>
                      <textarea
                        rows={2}
                        disabled={readOnly}
                        value={app.remarks}
                        onChange={(e) =>
                          updateAppliance(app.id, { remarks: e.target.value })
                        }
                        placeholder="Describe fault or maintenance needed…"
                        maxLength={400}
                        className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-red-500 focus:outline-none"
                      />

                      <div className="flex flex-wrap items-center gap-2">
                        {!readOnly && (
                          <>
                            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                              <Camera className="h-3.5 w-3.5" />
                              Camera
                              <input
                                type="file"
                                accept="image/*"
                                capture="environment"
                                className="hidden"
                                onChange={(e) =>
                                  handlePhotoUpload(app.id, e.target.files?.[0])
                                }
                              />
                            </label>
                            <label className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                              <ImageIcon className="h-3.5 w-3.5" />
                              Gallery
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) =>
                                  handlePhotoUpload(app.id, e.target.files?.[0])
                                }
                              />
                            </label>
                          </>
                        )}
                        {uploadingId === app.id && (
                          <span className="text-xs text-slate-500">
                            Compressing…
                          </span>
                        )}
                        {app.photoThumbnail && (
                          <div className="flex items-center gap-2">
                            <img
                              src={app.photoThumbnail}
                              alt={`${app.name} evidence`}
                              className="h-11 w-11 rounded-lg object-cover border border-slate-200"
                            />
                            {!readOnly && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateAppliance(app.id, { photoThumbnail: '' })
                                }
                                className="text-xs font-medium text-red-600 hover:underline"
                              >
                                Remove
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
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
