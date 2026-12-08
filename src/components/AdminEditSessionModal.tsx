import React, { useState } from 'react';
import {
  Check,
  Edit3,
  Minus,
  Package,
  Save,
  Wrench,
  X,
} from 'lucide-react';
import {
  AbsentStaffEntry,
  ApplianceEntry,
  ChecklistItemEntry,
  ChecklistStatus,
  ContainerEntry,
  InspectionSessionRecord,
  PhotoEvidence,
} from '../types/audit';
import { ContainersSubChecklistModal } from './ContainersSubChecklistModal';
import { EquipmentSubChecklistModal } from './EquipmentSubChecklistModal';
import { MorningAttendanceCard } from './MorningAttendanceCard';
import { MultiPhotoEvidenceEditor } from './MultiPhotoEvidenceEditor';

interface AdminEditSessionModalProps {
  session: InspectionSessionRecord | null;
  onClose: () => void;
  onSave: (payload: {
    session: InspectionSessionRecord;
    checklistItems: ChecklistItemEntry[];
    appliances: ApplianceEntry[];
    containers: ContainerEntry[];
    absentStaff: AbsentStaffEntry[];
    reason: string;
  }) => Promise<void>;
}

function getItemEvidences(item: ChecklistItemEntry): PhotoEvidence[] {
  if (item.photoEvidences && item.photoEvidences.length > 0) {
    return item.photoEvidences;
  }
  if (item.photoThumbnail) {
    return [{ id: 'legacy-1', photoUrl: item.photoThumbnail, remark: '' }];
  }
  return [];
}

export const AdminEditSessionModal: React.FC<AdminEditSessionModalProps> = ({
  session,
  onClose,
  onSave,
}) => {
  const [checklistItems, setChecklistItems] = useState<ChecklistItemEntry[]>(
    () => (session ? session.checklistItems.map((i) => ({ ...i })) : [])
  );
  const [appliances, setAppliances] = useState<ApplianceEntry[]>(() =>
    session ? session.appliances.map((a) => ({ ...a })) : []
  );
  const [containers, setContainers] = useState<ContainerEntry[]>(() =>
    session ? session.containers.map((c) => ({ ...c })) : []
  );
  const [absentStaff, setAbsentStaff] = useState<AbsentStaffEntry[]>(() =>
    session ? (session.absentStaff || []).map((st) => ({ ...st })) : []
  );
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [equipOpen, setEquipOpen] = useState(false);
  const [contOpen, setContOpen] = useState(false);

  if (!session) return null;

  const updateItem = (order: number, patch: Partial<ChecklistItemEntry>) => {
    setChecklistItems((prev) =>
      prev.map((it) => (it.order === order ? { ...it, ...patch } : it))
    );
  };

  const syncEquipParent = (nextApps: ApplianceEntry[]) => {
    const equipOrder = session.batchType === 'morning' ? 19 : 15;
    const issues = nextApps.filter(
      (a) => a.status === 'not_working' || a.status === 'maintenance'
    );
    const hasPending = nextApps.some((a) => a.status === 'pending');
    setChecklistItems((prev) =>
      prev.map((it) => {
        if (it.order !== equipOrder) return it;
        if (issues.length > 0) {
          return {
            ...it,
            status: 'fail',
            remarks:
              it.remarks ||
              issues
                .map((i) => `${i.name}: ${i.remarks || i.status}`)
                .join('; ')
                .slice(0, 380),
          };
        }
        if (!hasPending) {
          return { ...it, status: 'pass', remarks: '' };
        }
        return it;
      })
    );
  };

  const syncContParent = (nextConts: ContainerEntry[]) => {
    const contOrder = session.batchType === 'morning' ? 21 : 16;
    const fails = nextConts.filter((c) => c.status === 'fail');
    const hasPending = nextConts.some((c) => c.status === 'pending');
    setChecklistItems((prev) =>
      prev.map((it) => {
        if (it.order !== contOrder) return it;
        if (fails.length > 0) {
          return {
            ...it,
            status: 'fail',
            remarks:
              it.remarks ||
              fails
                .map((f) => `${f.name}: ${f.remarks || 'Container violation'}`)
                .join('; ')
                .slice(0, 380),
          };
        }
        if (!hasPending) {
          return { ...it, status: 'pass', remarks: '' };
        }
        return it;
      })
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (reason.trim().length < 3) {
      setError('Please enter an Edit Reason (minimum 3 characters) for the Edit History log.');
      return;
    }

    const failMissingRemarks = checklistItems.filter(
      (i) => (i.status === 'fail' || i.status === 'na') && !i.remarks.trim()
    );
    if (failMissingRemarks.length > 0) {
      setError(
        `Remarks / reason required for item(s): #${failMissingRemarks
          .map((i) => i.order)
          .join(', #')}.`
      );
      return;
    }

    const appMissingRemarks = appliances.filter(
      (a) =>
        (a.status === 'not_working' || a.status === 'maintenance') &&
        !a.remarks.trim()
    );
    if (appMissingRemarks.length > 0) {
      setError(
        `Appliance remarks required for: ${appMissingRemarks
          .map((a) => a.name)
          .join(', ')}.`
      );
      return;
    }

    const contMissingRemarks = containers.filter(
      (c) => c.status === 'fail' && !c.remarks.trim()
    );
    if (contMissingRemarks.length > 0) {
      setError(
        `Container violation remarks required for: ${contMissingRemarks
          .map((c) => c.name)
          .join(', ')}.`
      );
      return;
    }

    if (session.batchType === 'morning') {
      const incompleteAbsent = absentStaff.filter((st) => {
        const hasName = st.absentName.trim().length > 0;
        const idSuffix = st.staffId.replace(/^SRLB/i, '').trim();
        const hasId = idSuffix.length > 0;
        return (hasName && !hasId) || (!hasName && hasId) || (!hasName && !hasId);
      });
      if (incompleteAbsent.length > 0) {
        setError(
          'Each Absent Staff row must include both Absent Name and Staff ID (SRLB...) — or remove empty rows.'
        );
        return;
      }
    }

    const normalizedAbsentStaff: AbsentStaffEntry[] =
      session.batchType === 'morning'
        ? absentStaff
            .filter((st) => st.absentName.trim())
            .map((st) => {
              const upperId = st.staffId.trim().toUpperCase();
              return {
                id: st.id,
                absentName: st.absentName.trim(),
                staffId: upperId.startsWith('SRLB') ? upperId : `SRLB${upperId}`,
              };
            })
        : [];

    setSaving(true);
    try {
      await onSave({
        session,
        checklistItems,
        appliances,
        containers,
        absentStaff: normalizedAbsentStaff,
        reason: reason.trim(),
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to save edited report.'
      );
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 sm:bg-slate-900/50 sm:p-6 sm:backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="mx-auto flex h-full w-full max-w-4xl flex-col bg-white sm:rounded-2xl sm:border sm:border-slate-200 sm:shadow-xl overflow-hidden"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2 truncate sm:text-lg">
              <Edit3 className="h-4 w-4 text-red-600 shrink-0" />
              Edit Report · {session.outletName}
            </h2>
            <p className="text-xs text-slate-500">
              {session.batchType === 'morning'
                ? 'Morning Opening'
                : 'Evening Closing'}{' '}
              ({session.inspectionDate}) · Every edit is permanently logged in Edit History
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            aria-label="Close edit modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 sm:px-6 space-y-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Mandatory Edit Reason (Recorded in Edit History)
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain what is being corrected in this report…"
              maxLength={200}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-red-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setEquipOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Wrench className="h-3.5 w-3.5 text-red-600" />
              Edit Home Appliances ({appliances.length})
            </button>
            <button
              type="button"
              onClick={() => setContOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
            >
              <Package className="h-3.5 w-3.5 text-red-600" />
              Edit Food Containers ({containers.length})
            </button>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800">
              {error}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-3">
          {session.batchType === 'morning' && (
            <MorningAttendanceCard
              entries={absentStaff}
              onChange={setAbsentStaff}
            />
          )}

          {checklistItems.map((item) => (
            <div
              key={item.order}
              className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
            >
              <p className="text-sm font-semibold text-slate-900">
                <span className="font-mono text-xs text-red-700 mr-1.5">
                  #{String(item.order).padStart(2, '0')}
                </span>
                {item.title}
              </p>

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      status: 'pass',
                      label: 'Pass',
                      icon: Check,
                      active: 'border-emerald-600 bg-emerald-600 text-white',
                    },
                    {
                      status: 'fail',
                      label: 'Fail',
                      icon: X,
                      active: 'border-red-600 bg-red-600 text-white',
                    },
                    {
                      status: 'na',
                      label: 'N/A',
                      icon: Minus,
                      active: 'border-slate-600 bg-slate-600 text-white',
                    },
                  ] as {
                    status: ChecklistStatus;
                    label: string;
                    icon: React.FC<{ className?: string }>;
                    active: string;
                  }[]
                ).map((btn) => {
                  const Icon = btn.icon;
                  const isActive = item.status === btn.status;
                  return (
                    <button
                      key={btn.status}
                      type="button"
                      onClick={() =>
                        updateItem(item.order, {
                          status: btn.status,
                          remarks: btn.status === 'pass' ? '' : item.remarks,
                        })
                      }
                      className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                        isActive
                          ? btn.active
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      {btn.label}
                    </button>
                  );
                })}
              </div>

              {(item.status === 'fail' || item.status === 'na') && (
                <div className="space-y-2.5">
                  <textarea
                    rows={2}
                    value={item.remarks}
                    onChange={(e) =>
                      updateItem(item.order, { remarks: e.target.value })
                    }
                    placeholder={
                      item.status === 'fail'
                        ? 'Mandatory failure remarks…'
                        : 'Mandatory N/A reason…'
                    }
                    maxLength={400}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-red-500 focus:outline-none"
                  />
                  {item.status === 'fail' && (
                    <MultiPhotoEvidenceEditor
                      evidences={getItemEvidences(item)}
                      labelPrefix={`Item #${item.order}`}
                      onChange={(nextEvidences) =>
                        updateItem(item.order, {
                          photoEvidences: nextEvidences,
                          photoThumbnail: nextEvidences[0]?.photoUrl || '',
                        })
                      }
                    />
                  )}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-200 bg-white px-4 py-3 sm:px-6 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            {saving ? 'Saving Edits…' : 'Save Edited Report'}
          </button>
        </div>
      </form>

      <EquipmentSubChecklistModal
        isOpen={equipOpen}
        appliances={appliances}
        onChangeAppliances={(next) => {
          setAppliances(next);
          syncEquipParent(next);
        }}
        onAddCustomAppliance={() => {}}
        onRemoveAppliance={() => {}}
        onClose={() => setEquipOpen(false)}
      />

      <ContainersSubChecklistModal
        isOpen={contOpen}
        containers={containers}
        onChangeContainers={(next) => {
          setContainers(next);
          syncContParent(next);
        }}
        onAddCustomContainer={() => {}}
        onRemoveContainer={() => {}}
        onClose={() => setContOpen(false)}
      />
    </div>
  );
};
