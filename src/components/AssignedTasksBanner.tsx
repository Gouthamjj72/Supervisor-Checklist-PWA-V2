import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  Play,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { useAutoSync } from '../hooks/useAutoSync';
import {
  loadPortalWorkAssignments,
  subscribeWorkAssignments,
  updateWorkAssignmentStatus,
} from '../services/assignmentService';
import { subscribeCloudAuth } from '../services/firebase';
import {
  WorkAssignment,
  WorkAssignmentPortal,
  WorkAssignmentStatus,
} from '../types/audit';
import { formatTimestamp } from '../utils/imageCompress';
import { ConfirmActionModal } from './ConfirmActionModal';

interface AssignedTasksBannerProps {
  portal: WorkAssignmentPortal;
  scopeId?: string;
  actorName: string;
  accent?: 'sky' | 'amber' | 'emerald';
}

export const AssignedTasksBanner: React.FC<AssignedTasksBannerProps> = ({
  portal,
  scopeId,
  actorName,
  accent = 'sky',
}) => {
  const [tasks, setTasks] = useState<WorkAssignment[]>([]);
  const [loading, setLoading] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [notesInput, setNotesInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [pendingConfirm, setPendingConfirm] = useState<{
    task: WorkAssignment;
    status: WorkAssignmentStatus;
    notes?: string;
  } | null>(null);

  const [cloudConnected, setCloudConnected] = useState(false);

  useEffect(() => {
    return subscribeCloudAuth(setCloudConnected);
  }, []);

  const refreshTasks = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent) setLoading(true);
      if (!silent) setErrorMsg('');
      try {
        const list = await loadPortalWorkAssignments(portal, scopeId, { forceRefresh });
        setTasks(list);
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Could not load assigned tasks.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [portal, scopeId]
  );

  useEffect(() => {
    setLoading(true);
    let firstEmit = true;
    const unsub = subscribeWorkAssignments({ portal, scopeId }, (rows) => {
      setTasks(rows);
      if (firstEmit) {
        firstEmit = false;
        setLoading(false);
      }
    });
    return () => {
      unsub();
    };
  }, [portal, scopeId, cloudConnected]);

  useAutoSync({
    enabled: cloudConnected,
    topics: ['assignments'],
    intervalMs: 45000,
    onSync: () => refreshTasks(false, true),
  });

  const openTasks = useMemo(
    () => tasks.filter((t) => t.status !== 'completed'),
    [tasks]
  );

  if (tasks.length === 0) {
    return null;
  }

  const borderTheme =
    accent === 'amber'
      ? 'border-amber-200 bg-amber-50/40'
      : accent === 'emerald'
      ? 'border-emerald-200 bg-emerald-50/40'
      : 'border-sky-200 bg-sky-50/40';

  const handleUpdateStatus = async (
    task: WorkAssignment,
    status: WorkAssignmentStatus,
    notes?: string
  ) => {
    setBusyId(task.id);
    setErrorMsg('');
    try {
      const updated = await updateWorkAssignmentStatus({
        assignment: task,
        status,
        actorName,
        completionNotes: notes,
      });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setCompletingId(null);
      setNotesInput('');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not update task status.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className={`rounded-2xl border p-4 space-y-3 ${borderTheme}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardList className="h-4 w-4 text-red-600 shrink-0" />
          <h3 className="font-display text-sm font-bold text-slate-900">
            Management Assigned Works ({openTasks.length} Open · {tasks.length} Total)
          </h3>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => refreshTasks(true)}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
            Sync
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expanded ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 flex items-center justify-between gap-2">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="font-semibold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {expanded && (
        <div className="space-y-2.5">
          {tasks.slice(0, 8).map((task) => (
            <div
              key={task.id}
              className={`rounded-xl border bg-white p-3.5 space-y-2 ${
                task.status === 'completed'
                  ? 'border-emerald-200 opacity-80'
                  : task.priority === 'urgent'
                  ? 'border-red-300'
                  : 'border-slate-200'
              }`}
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      {task.targetScopeName}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        task.priority === 'urgent'
                          ? 'bg-red-100 text-red-700'
                          : task.priority === 'high'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-slate-100 text-slate-600'
                      }`}
                    >
                      {task.priority}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-bold ${
                        task.status === 'completed'
                          ? 'bg-emerald-100 text-emerald-800'
                          : task.status === 'in_progress'
                          ? 'bg-amber-100 text-amber-800'
                          : 'bg-sky-100 text-sky-800'
                      }`}
                    >
                      {task.status === 'completed' ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <Clock className="h-3 w-3" />
                      )}
                      {task.status === 'completed'
                        ? 'Completed'
                        : task.status === 'in_progress'
                        ? 'In Progress'
                        : 'Assigned'}
                    </span>
                  </div>

                  <p className="text-sm font-bold text-slate-900">{task.title}</p>
                  <p className="text-xs text-slate-600">{task.instructions}</p>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                      <UserCheck className="h-3 w-3 text-red-600" />
                      For: {task.assignedToName} ({task.assignedToDepartment})
                    </span>
                    <span>Due: {task.dueDate}</span>
                    <span>Assigned by {task.assignedByName}</span>
                  </div>

                  {task.status === 'completed' && task.completionNotes && (
                    <p className="text-[11px] text-emerald-800 font-medium">
                      Completed ({formatTimestamp(task.completedAtIso || task.updatedAtIso)}):{' '}
                      {task.completionNotes}
                    </p>
                  )}
                </div>

                {task.status !== 'completed' && (
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {task.status === 'assigned' && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() =>
                          setPendingConfirm({ task, status: 'in_progress' })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        <Play className="h-3 w-3" />
                        Start
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() => {
                        setCompletingId(
                          completingId === task.id ? null : task.id
                        );
                        setNotesInput('');
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 className="h-3 w-3" />
                      Mark Completed
                    </button>
                  </div>
                )}
              </div>

              {completingId === task.id && (
                <div className="border-t border-slate-100 pt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    type="text"
                    value={notesInput}
                    onChange={(e) => setNotesInput(e.target.value)}
                    placeholder="Completion remarks (optional)…"
                    maxLength={400}
                    className="flex-1 min-h-[38px] rounded-lg border border-slate-300 px-3 text-xs text-slate-900"
                  />
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === task.id}
                      onClick={() =>
                        setPendingConfirm({
                          task,
                          status: 'completed',
                          notes:
                            notesInput.trim() || `Completed by ${actorName}`,
                        })
                      }
                      className="min-h-[38px] rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      Confirm Done
                    </button>
                    <button
                      type="button"
                      onClick={() => setCompletingId(null)}
                      className="min-h-[38px] rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <ConfirmActionModal
        open={Boolean(pendingConfirm)}
        title={
          pendingConfirm?.status === 'completed'
            ? 'Mark Task Completed in Cloud Storage?'
            : 'Start Assigned Task in Cloud Storage?'
        }
        description={
          pendingConfirm
            ? `This will update "${pendingConfirm.task.title}" (${pendingConfirm.task.targetScopeName}) to "${
                pendingConfirm.status === 'completed' ? 'Completed' : 'In Progress'
              }" and sync the update to Google Cloud Storage.`
            : ''
        }
        confirmLabel={
          pendingConfirm?.status === 'completed'
            ? 'Save Completed Status'
            : 'Confirm & Update Cloud'
        }
        tone={pendingConfirm?.status === 'completed' ? 'emerald' : 'amber'}
        busy={Boolean(pendingConfirm && busyId === pendingConfirm.task.id)}
        onConfirm={async () => {
          if (!pendingConfirm) return;
          const req = pendingConfirm;
          await handleUpdateStatus(req.task, req.status, req.notes);
          setPendingConfirm(null);
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    </section>
  );
};
