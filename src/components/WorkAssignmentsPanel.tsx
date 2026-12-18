import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
} from 'lucide-react';
import {
  deleteWorkAssignment,
  updateWorkAssignmentStatus,
} from '../services/assignmentService';
import {
  Outlet,
  WorkAssignment,
  WorkAssignmentDraftPrefill,
  WorkAssignmentPortal,
  WorkAssignmentStatus,
} from '../types/audit';
import { formatTimestamp } from '../utils/imageCompress';
import { ConfirmActionModal } from './ConfirmActionModal';

interface WorkAssignmentsPanelProps {
  assignments: WorkAssignment[];
  outlets?: Outlet[];
  adminActorName: string;
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  onRefresh: () => void;
  onOpenAssignModal: (prefill: WorkAssignmentDraftPrefill | null) => void;
  onAssignmentUpdated: (updated: WorkAssignment) => void;
  onAssignmentDeleted: (id: string) => void;
}

const PORTAL_LABELS: Record<WorkAssignmentPortal, string> = {
  outlet: 'Outlet Supervisor',
  factory: 'Factory Audit',
  manager: 'Managers Desk',
};

export const WorkAssignmentsPanel: React.FC<WorkAssignmentsPanelProps> = ({
  assignments,
  outlets = [],
  adminActorName,
  loading,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  onRefresh,
  onOpenAssignModal,
  onAssignmentUpdated,
  onAssignmentDeleted,
}) => {
  const [portalFilter, setPortalFilter] = useState<'all' | WorkAssignmentPortal>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | WorkAssignmentStatus>('all');
  const [outletFilter, setOutletFilter] = useState<string>('all');
  const [dateFilter, setDateFilter] = useState<string>('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    assignment: WorkAssignment;
    nextStatus: WorkAssignmentStatus;
  } | null>(null);

  const filtered = useMemo(() => {
    return assignments.filter((a) => {
      if (portalFilter !== 'all' && a.targetPortal !== portalFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (
        outletFilter !== 'all' &&
        a.targetScopeId !== outletFilter &&
        a.targetScopeId !== 'all_outlets'
      ) {
        return false;
      }
      if (
        dateFilter &&
        a.dueDate !== dateFilter &&
        a.assignedAtIso.slice(0, 10) !== dateFilter
      ) {
        return false;
      }
      return true;
    });
  }, [assignments, portalFilter, statusFilter, outletFilter, dateFilter]);

  const counts = useMemo(() => {
    return {
      total: assignments.length,
      open: assignments.filter((a) => a.status !== 'completed').length,
      completed: assignments.filter((a) => a.status === 'completed').length,
      urgent: assignments.filter(
        (a) => a.priority === 'urgent' && a.status !== 'completed'
      ).length,
    };
  }, [assignments]);

  const handleStatusChange = async (
    assignment: WorkAssignment,
    nextStatus: WorkAssignmentStatus
  ) => {
    setBusyId(assignment.id);
    setErrorMsg('');
    try {
      const updated = await updateWorkAssignmentStatus({
        assignment,
        status: nextStatus,
        actorName: adminActorName,
        completionNotes:
          nextStatus === 'completed'
            ? assignment.completionNotes || `Marked completed by ${adminActorName}`
            : assignment.completionNotes,
      });
      onAssignmentUpdated(updated);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not update assignment status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setErrorMsg('');
    try {
      await deleteWorkAssignment(id);
      onAssignmentDeleted(id);
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not delete assignment.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-red-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <ClipboardList className="h-5 w-5 text-red-600" />
              <h2 className="font-display text-lg font-bold text-slate-900">
                Cross-Portal Work Assignments Board
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Track every task assigned by Management across Outlets, Factory Departments, and Managers Desk.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={portalFilter}
              onChange={(e) =>
                setPortalFilter(e.target.value as 'all' | WorkAssignmentPortal)
              }
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
            >
              <option value="all">All 3 Portals</option>
              <option value="outlet">Outlet Supervisor</option>
              <option value="factory">Factory Audit</option>
              <option value="manager">Managers Desk</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | WorkAssignmentStatus)
              }
              className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
            >
              <option value="all">All Statuses</option>
              <option value="assigned">Assigned</option>
              <option value="in_progress">In Progress</option>
              <option value="completed">Completed</option>
            </select>

            {outlets.length > 0 && (
              <select
                value={outletFilter}
                onChange={(e) => setOutletFilter(e.target.value)}
                aria-label="Filter assignments by outlet"
                className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
              >
                <option value="all">All Outlets</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.shortName}
                  </option>
                ))}
              </select>
            )}

            <div className="flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 min-h-[40px]">
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter assignments by date"
                className="text-xs font-semibold text-slate-800 bg-transparent focus:outline-none"
              />
              {dateFilter && (
                <button
                  type="button"
                  onClick={() => setDateFilter('')}
                  className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                >
                  All
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => onOpenAssignModal(null)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700"
            >
              <Plus className="h-4 w-4" />
              New Work Assignment
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 border-t border-slate-100 pt-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-medium text-slate-500 block">
              Total Assigned
            </span>
            <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
              {counts.total}
            </span>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="text-[11px] font-medium text-amber-800 block">
              Open / Active
            </span>
            <span className="font-display text-lg font-bold text-amber-900 tabular-nums">
              {counts.open}
            </span>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50 p-3">
            <span className="text-[11px] font-medium text-red-700 block">
              Urgent Open
            </span>
            <span className="font-display text-lg font-bold text-red-800 tabular-nums">
              {counts.urgent}
            </span>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <span className="text-[11px] font-medium text-emerald-700 block">
              Completed
            </span>
            <span className="font-display text-lg font-bold text-emerald-800 tabular-nums">
              {counts.completed}
            </span>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      <section className="space-y-3">
        {filtered.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No work assignments found for the selected filter. Click <strong>New Work Assignment</strong> or use any <strong>Assign Work</strong> button while tracking portals.
          </div>
        ) : (
          filtered.map((a) => (
            <div
              key={a.id}
              className={`rounded-2xl border bg-white p-4 space-y-3 ${
                a.status === 'completed'
                  ? 'border-emerald-200'
                  : a.priority === 'urgent'
                  ? 'border-red-300'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                      {PORTAL_LABELS[a.targetPortal]}
                    </span>
                    <span className="rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                      {a.targetScopeName}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${
                        a.priority === 'urgent'
                          ? 'border-red-200 bg-red-50 text-red-700'
                          : a.priority === 'high'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      {a.priority}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                        a.status === 'completed'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : a.status === 'in_progress'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {a.status === 'completed' ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <Clock className="h-3 w-3" />
                      )}
                      {a.status === 'completed'
                        ? 'Completed'
                        : a.status === 'in_progress'
                        ? 'In Progress'
                        : 'Assigned'}
                    </span>
                  </div>

                  <h3 className="font-display text-sm font-bold text-slate-900">
                    {a.title}
                  </h3>
                  <p className="text-xs text-slate-600 whitespace-pre-line">
                    {a.instructions}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500 pt-1">
                    <span className="inline-flex items-center gap-1 text-slate-800 font-semibold">
                      <UserCheck className="h-3.5 w-3.5 text-red-600" />
                      Assigned to: {a.assignedToName} ({a.assignedToDepartment})
                    </span>
                    <span>Due: {a.dueDate}</span>
                    <span>
                      By {a.assignedByName} · {formatTimestamp(a.assignedAtIso)}
                    </span>
                  </div>

                  {a.sourceContext && (
                    <p className="text-[11px] text-amber-800">
                      Source: {a.sourceContext}
                    </p>
                  )}

                  {a.status === 'completed' && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900">
                      <strong>
                        Completed by {a.completedByName || a.assignedToName}
                        {a.completedAtIso ? ` (${formatTimestamp(a.completedAtIso)})` : ''}:
                      </strong>{' '}
                      {a.completionNotes || 'Marked completed.'}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {a.status !== 'completed' ? (
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() =>
                        setPendingStatusChange({ assignment: a, nextStatus: 'completed' })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Done
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === a.id}
                      onClick={() =>
                        setPendingStatusChange({ assignment: a, nextStatus: 'assigned' })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Reopen
                    </button>
                  )}

                  {confirmDeleteId === a.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyId === a.id}
                        onClick={() => handleDelete(a.id)}
                        className="rounded-xl bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        Delete from Cloud
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(a.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-white px-2.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                      aria-label="Delete assignment"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
        {hasMore && onLoadMore && (
          <button
            type="button"
            disabled={loadingMore}
            onClick={onLoadMore}
            className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            {loadingMore ? 'Loading next 50…' : 'Load More Assignments (next 50)'}
          </button>
        )}
      </section>
      <ConfirmActionModal
        open={Boolean(pendingStatusChange)}
        title={
          pendingStatusChange?.nextStatus === 'completed'
            ? 'Mark Work Assignment Completed?'
            : 'Reopen Work Assignment?'
        }
        description={
          pendingStatusChange
            ? `This will update "${pendingStatusChange.assignment.title}" (${pendingStatusChange.assignment.targetScopeName}) to "${
                pendingStatusChange.nextStatus === 'completed' ? 'Completed' : 'Assigned'
              }" in Google Cloud Storage.`
            : ''
        }
        confirmLabel={
          pendingStatusChange?.nextStatus === 'completed'
            ? 'Confirm & Save to Cloud'
            : 'Reopen & Save to Cloud'
        }
        tone={pendingStatusChange?.nextStatus === 'completed' ? 'emerald' : 'amber'}
        busy={Boolean(
          pendingStatusChange && busyId === pendingStatusChange.assignment.id
        )}
        onConfirm={async () => {
          if (!pendingStatusChange) return;
          const target = pendingStatusChange;
          await handleStatusChange(target.assignment, target.nextStatus);
          setPendingStatusChange(null);
        }}
        onCancel={() => setPendingStatusChange(null)}
      />
    </div>
  );
};
