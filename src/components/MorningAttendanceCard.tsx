import React from 'react';
import { Plus, Trash2, Users } from 'lucide-react';
import { AbsentStaffEntry } from '../types/audit';

interface MorningAttendanceCardProps {
  entries: AbsentStaffEntry[];
  readOnly?: boolean;
  onChange: (next: AbsentStaffEntry[]) => void;
}

export const MorningAttendanceCard: React.FC<MorningAttendanceCardProps> = ({
  entries,
  readOnly = false,
  onChange,
}) => {
  const handleAdd = () => {
    if (readOnly) return;
    onChange([
      ...entries,
      {
        id: `abs-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        absentName: '',
        staffId: 'SRLB',
      },
    ]);
  };

  const handleUpdate = (id: string, patch: Partial<AbsentStaffEntry>) => {
    if (readOnly) return;
    onChange(entries.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const handleRemove = (id: string) => {
    if (readOnly) return;
    onChange(entries.filter((e) => e.id !== id));
  };

  const stripPrefix = (fullId: string) => {
    const upper = (fullId || '').toUpperCase();
    return upper.startsWith('SRLB') ? upper.slice(4) : upper;
  };

  return (
    <section className="rounded-2xl border border-sky-200 bg-white p-4 sm:p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-700 shrink-0">
            <Users className="h-4 w-4" />
          </div>
          <div>
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
              Morning Staff Attendance
            </h2>
            <p className="text-xs text-slate-500">
              Add absent staff details (Absent Name &amp; Staff ID: SRLB…). Leave empty if all staff are present.
            </p>
          </div>
        </div>

        {!readOnly && (
          <button
            type="button"
            onClick={handleAdd}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 transition-colors"
          >
            <Plus className="h-4 w-4" />
            Add Absent Staff
          </button>
        )}
      </div>

      {entries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          All staff marked present (0 absent staff added). Tap <strong>Add Absent Staff</strong> above if any team member is absent today.
        </div>
      ) : (
        <div className="space-y-3">
          {entries.map((entry, idx) => (
            <div
              key={entry.id}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">
                  Absent Staff #{idx + 1}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => handleRemove(entry.id)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:underline"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Absent Name
                  </label>
                  <input
                    type="text"
                    disabled={readOnly}
                    value={entry.absentName}
                    onChange={(e) =>
                      handleUpdate(entry.id, { absentName: e.target.value })
                    }
                    placeholder="Enter absent staff full name"
                    maxLength={80}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Staff ID
                  </label>
                  <div className="flex min-h-[44px] items-stretch overflow-hidden rounded-xl border border-slate-300 bg-white focus-within:border-sky-500">
                    <span className="flex items-center bg-slate-100 border-r border-slate-300 px-3 font-mono text-sm font-bold text-slate-700 select-none">
                      SRLB
                    </span>
                    <input
                      type="text"
                      disabled={readOnly}
                      value={stripPrefix(entry.staffId)}
                      onChange={(e) => {
                        const cleaned = e.target.value
                          .toUpperCase()
                          .replace(/[^A-Z0-9-]/g, '');
                        handleUpdate(entry.id, { staffId: `SRLB${cleaned}` });
                      }}
                      placeholder="________"
                      maxLength={20}
                      className="flex-1 min-w-0 px-3 font-mono text-sm text-slate-900 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
