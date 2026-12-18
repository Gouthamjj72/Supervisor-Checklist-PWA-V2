import React, { useEffect, useState } from 'react';
import { Calendar, CheckCircle2, UserPlus, X } from 'lucide-react';
import { FACTORY_DEPARTMENTS } from '../data/factoryChecklists';
import { createWorkAssignment } from '../services/assignmentService';
import {
  Outlet,
  WorkAssignment,
  WorkAssignmentDraftPrefill,
  WorkAssignmentPortal,
  WorkAssignmentPriority,
} from '../types/audit';
import { getTodayDateString } from '../utils/imageCompress';
import { ConfirmActionModal } from './ConfirmActionModal';

interface AssignWorkModalProps {
  outlets: Outlet[];
  prefill: WorkAssignmentDraftPrefill | null;
  assignedByName: string;
  onClose: () => void;
  onCreated: (assignment: WorkAssignment) => void;
}

export const AssignWorkModal: React.FC<AssignWorkModalProps> = ({
  outlets,
  prefill,
  assignedByName,
  onClose,
  onCreated,
}) => {
  const [targetPortal, setTargetPortal] = useState<WorkAssignmentPortal>(
    prefill?.targetPortal || 'outlet'
  );
  const [targetScopeId, setTargetScopeId] = useState<string>(
    prefill?.targetScopeId || outlets[0]?.id || 'all_outlets'
  );
  const [assignedToName, setAssignedToName] = useState('');
  const [assignedToDepartment, setAssignedToDepartment] = useState(
    prefill?.assignedToDepartment || 'Outlet Supervisor'
  );
  const [title, setTitle] = useState(prefill?.title || '');
  const [instructions, setInstructions] = useState(prefill?.instructions || '');
  const [priority, setPriority] = useState<WorkAssignmentPriority>(
    prefill?.priority || 'normal'
  );
  const [dueDate, setDueDate] = useState<string>(getTodayDateString);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [confirmSaveOpen, setConfirmSaveOpen] = useState(false);

  // Keep targetScopeId valid when switching portals
  useEffect(() => {
    if (targetPortal === 'factory') {
      const validFactory =
        targetScopeId === 'all_factory' ||
        FACTORY_DEPARTMENTS.some((d) => d.id === targetScopeId);
      if (!validFactory) {
        setTargetScopeId(FACTORY_DEPARTMENTS[0].id);
        if (!prefill?.assignedToDepartment) {
          setAssignedToDepartment(FACTORY_DEPARTMENTS[0].name);
        }
      }
    } else {
      const validOutlet =
        targetScopeId === 'all_outlets' ||
        outlets.some((o) => o.id === targetScopeId);
      if (!validOutlet) {
        setTargetScopeId(outlets[0]?.id || 'all_outlets');
      }
      if (!prefill?.assignedToDepartment) {
        setAssignedToDepartment(
          targetPortal === 'manager' ? 'Area / Maintenance Manager' : 'Field Supervisor'
        );
      }
    }
  }, [targetPortal, targetScopeId, outlets, prefill?.assignedToDepartment]);

  const resolveScopeName = (): string => {
    if (targetPortal === 'factory') {
      if (targetScopeId === 'all_factory') {
        return 'Factory Production Unit (All Depts)';
      }
      return (
        FACTORY_DEPARTMENTS.find((d) => d.id === targetScopeId)?.name ||
        targetScopeId
      );
    }
    if (targetScopeId === 'all_outlets') {
      return targetPortal === 'manager'
        ? 'All Outlets (Managers Desk)'
        : 'All Outlets';
    }
    return outlets.find((o) => o.id === targetScopeId)?.name || targetScopeId;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setConfirmSaveOpen(true);
  };

  const executeCreateAssignment = async () => {
    setError('');
    setSaving(true);
    try {
      const created = await createWorkAssignment({
        targetPortal,
        targetScopeId,
        targetScopeName: resolveScopeName(),
        assignedToName,
        assignedToDepartment,
        title,
        instructions,
        sourceContext: prefill?.sourceContext,
        priority,
        dueDate,
        assignedByName,
      });
      setConfirmSaveOpen(false);
      onCreated(created);
    } catch (err) {
      setConfirmSaveOpen(false);
      setError(
        err instanceof Error ? err.message : 'Could not assign work task.'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-red-600" />
              Assign Work to Person / Department
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Task appears immediately in the selected User Portal & Management Work Board.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {prefill?.sourceContext && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <strong>Tracked Source:</strong> {prefill.sourceContext}
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800">
            {error}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Target User Portal
            </label>
            <select
              value={targetPortal}
              onChange={(e) =>
                setTargetPortal(e.target.value as WorkAssignmentPortal)
              }
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              <option value="outlet">User App · Field Supervisor (Outlets)</option>
              <option value="factory">User App · Factory Audit</option>
              <option value="manager">User App · Managers Desk</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              {targetPortal === 'factory' ? 'Factory Department' : 'Target Shop / Outlet'}
            </label>
            <select
              value={targetScopeId}
              onChange={(e) => {
                const nextId = e.target.value;
                setTargetScopeId(nextId);
                if (targetPortal === 'factory' && nextId !== 'all_factory') {
                  const deptName = FACTORY_DEPARTMENTS.find(
                    (d) => d.id === nextId
                  )?.name;
                  if (deptName) setAssignedToDepartment(deptName);
                }
              }}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              {targetPortal === 'factory' ? (
                <>
                  <option value="all_factory">All Factory Departments</option>
                  {FACTORY_DEPARTMENTS.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code}. {d.name}
                    </option>
                  ))}
                </>
              ) : (
                <>
                  <option value="all_outlets">All Outlets</option>
                  {outlets.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Assign To Person (Name) *
            </label>
            <input
              type="text"
              required
              value={assignedToName}
              onChange={(e) => setAssignedToName(e.target.value)}
              placeholder="e.g., Ramesh / Priya"
              maxLength={80}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Department / Role *
            </label>
            <input
              type="text"
              required
              value={assignedToDepartment}
              onChange={(e) => setAssignedToDepartment(e.target.value)}
              placeholder="e.g., Lassi Dept / Technician / Supervisor"
              maxLength={80}
              className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
            />
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Priority
            </label>
            <select
              value={priority}
              onChange={(e) =>
                setPriority(e.target.value as WorkAssignmentPriority)
              }
              className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900"
            >
              <option value="normal">Normal</option>
              <option value="high">High Priority</option>
              <option value="urgent">Urgent (Immediate)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Due Date
            </label>
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 px-3 min-h-[42px]">
              <Calendar className="h-4 w-4 text-red-600 shrink-0" />
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full text-xs font-semibold text-slate-900 focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Work Title *
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Brief action summary"
            maxLength={140}
            className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Work Instructions *
          </label>
          <textarea
            rows={3}
            required
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Describe exact corrective steps, verification photos needed, or repair instructions…"
            maxLength={700}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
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
            <CheckCircle2 className="h-4 w-4" />
            {saving ? 'Assigning…' : 'Assign Work'}
          </button>
        </div>
      </form>
      <ConfirmActionModal
        open={confirmSaveOpen}
        title="Save Work Assignment to Cloud Storage?"
        description={`Assign "${title.trim()}" to ${assignedToName.trim()} (${assignedToDepartment.trim()}) for ${resolveScopeName()} (Due ${dueDate}). This creates a work assignment file in Google Cloud Storage.`}
        confirmLabel="Assign & Save to Cloud"
        tone="danger"
        busy={saving}
        onConfirm={executeCreateAssignment}
        onCancel={() => setConfirmSaveOpen(false)}
      />
    </div>
  );
};
