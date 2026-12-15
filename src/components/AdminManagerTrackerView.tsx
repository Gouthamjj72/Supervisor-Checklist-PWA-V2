import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  MessageSquareWarning,
  RefreshCw,
  Store,
  UserPlus,
  Wrench,
} from 'lucide-react';
import {
  loadAllManagerResolutionsForAdmin,
  loadAllOpenIssuesForAdmin,
  loadAllShopComplaintsForAdmin,
} from '../services/managerService';
import {
  IssueTargetKind,
  ManagerWorkResolution,
  Outlet,
  OutletOpenIssues,
  PhotoEvidence,
  ShopComplaintRecord,
  WorkAssignment,
  WorkAssignmentDraftPrefill,
} from '../types/audit';
import { formatTimestamp } from '../utils/imageCompress';

interface AdminManagerTrackerViewProps {
  outlets: Outlet[];
  assignments: WorkAssignment[];
  onAssignWork: (prefill: WorkAssignmentDraftPrefill) => void;
}

type TrackerSubTab = 'open_issues' | 'complaints' | 'resolutions';

interface FlatOpenIssueRow {
  key: string;
  outletId: string;
  outletName: string;
  kind: IssueTargetKind;
  title: string;
  details: string;
  reportedDate: string;
  photos: PhotoEvidence[];
}

export const AdminManagerTrackerView: React.FC<AdminManagerTrackerViewProps> = ({
  outlets,
  assignments,
  onAssignWork,
}) => {
  const [subTab, setSubTab] = useState<TrackerSubTab>('open_issues');
  const [outletFilter, setOutletFilter] = useState<string>('all');
  const [complaintStatusFilter, setComplaintStatusFilter] = useState<
    'all' | 'open' | 'work_done'
  >('all');

  const [openIssuesList, setOpenIssuesList] = useState<OutletOpenIssues[]>([]);
  const [complaints, setComplaints] = useState<ShopComplaintRecord[]>([]);
  const [resolutions, setResolutions] = useState<ManagerWorkResolution[]>([]);
  const [loading, setLoading] = useState(false);

  const outletNameMap = useMemo(() => {
    const m = new Map<string, string>();
    outlets.forEach((o) => m.set(o.id, o.name));
    return m;
  }, [outlets]);

  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      const [issues, cmps, res] = await Promise.all([
        loadAllOpenIssuesForAdmin(),
        loadAllShopComplaintsForAdmin(),
        loadAllManagerResolutionsForAdmin(),
      ]);
      setOpenIssuesList(issues);
      setComplaints(cmps);
      setResolutions(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  const flattenedOpenIssues = useMemo<FlatOpenIssueRow[]>(() => {
    const rows: FlatOpenIssueRow[] = [];
    for (const rec of openIssuesList) {
      if (outletFilter !== 'all' && rec.outletId !== outletFilter) continue;
      const outletName = outletNameMap.get(rec.outletId) || rec.outletId;

      for (const ch of rec.openChecklistItems || []) {
        rows.push({
          key: `${rec.outletId}-chk-${ch.title}`,
          outletId: rec.outletId,
          outletName,
          kind: 'checklist',
          title: ch.title,
          details: ch.remarks || 'Failed inspection checkpoint',
          reportedDate: ch.reportedDate,
          photos: [],
        });
      }
      for (const ap of rec.openAppliances || []) {
        rows.push({
          key: `${rec.outletId}-app-${ap.name}`,
          outletId: rec.outletId,
          outletName,
          kind: 'appliance',
          title: ap.name,
          details: ap.remarks || `Equipment status: ${ap.status}`,
          reportedDate: ap.reportedDate,
          photos: [],
        });
      }
      for (const cn of rec.openContainers || []) {
        rows.push({
          key: `${rec.outletId}-con-${cn.name}`,
          outletId: rec.outletId,
          outletName,
          kind: 'container',
          title: cn.name,
          details: cn.remarks || 'Container quality/availability fail',
          reportedDate: cn.reportedDate,
          photos: [],
        });
      }
    }
    return rows.sort((a, b) => b.reportedDate.localeCompare(a.reportedDate));
  }, [openIssuesList, outletFilter, outletNameMap]);

  const filteredComplaints = useMemo(() => {
    return complaints.filter((c) => {
      if (outletFilter !== 'all' && c.outletId !== outletFilter) return false;
      if (complaintStatusFilter !== 'all' && c.status !== complaintStatusFilter) {
        return false;
      }
      return true;
    });
  }, [complaints, outletFilter, complaintStatusFilter]);

  const filteredResolutions = useMemo(() => {
    return resolutions.filter(
      (r) => outletFilter === 'all' || r.outletId === outletFilter
    );
  }, [resolutions, outletFilter]);

  const totalOpenComplaints = complaints.filter((c) => c.status === 'open').length;
  const managerTasksOpen = assignments.filter(
    (a) => a.targetPortal === 'manager' && a.status !== 'completed'
  ).length;

  return (
    <div className="space-y-6">
      {/* Header & Filter Bar */}
      <section className="rounded-2xl border border-emerald-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Wrench className="h-5 w-5 text-emerald-700" />
              <h2 className="font-display text-lg font-bold text-slate-900">
                Managers Desk & Complaints Tracker (Read-Only Monitoring)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Monitor carried-forward fails across all shops, shop complaints/requirements, and Manager Work Done resolutions. Assign work directly to respective managers or maintenance staff.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 min-h-[40px]">
              <Store className="h-4 w-4 text-emerald-700 shrink-0" />
              <select
                value={outletFilter}
                onChange={(e) => setOutletFilter(e.target.value)}
                className="text-xs font-semibold text-slate-900 bg-transparent focus:outline-none"
                aria-label="Filter manager tracker by shop"
              >
                <option value="all">All Outlets ({outlets.length})</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={refreshData}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            <button
              type="button"
              onClick={() => {
                const targetOutlet =
                  outletFilter !== 'all'
                    ? outlets.find((o) => o.id === outletFilter)
                    : undefined;
                onAssignWork({
                  targetPortal: 'manager',
                  targetScopeId: targetOutlet?.id || 'all_outlets',
                  targetScopeName: targetOutlet?.name || 'All Outlets (Managers Desk)',
                  assignedToDepartment: 'Maintenance & Operations Manager',
                  title: targetOutlet
                    ? `Manager Follow-up: ${targetOutlet.shortName}`
                    : 'Cross-Outlet Manager Follow-up',
                  sourceContext: 'Managers Desk Live Tracking',
                });
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Assign Manager Work
            </button>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 border-t border-slate-100 pt-4">
          <div className="rounded-xl border border-red-200 bg-red-50 p-3">
            <span className="text-[11px] font-medium text-red-700 block">
              Active Open Fails
            </span>
            <span className="font-display text-lg font-bold text-red-800 tabular-nums">
              {flattenedOpenIssues.length}
            </span>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="text-[11px] font-medium text-amber-800 block">
              Open Shop Complaints
            </span>
            <span className="font-display text-lg font-bold text-amber-900 tabular-nums">
              {totalOpenComplaints}
            </span>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <span className="text-[11px] font-medium text-emerald-700 block">
              Work Done Resolutions
            </span>
            <span className="font-display text-lg font-bold text-emerald-800 tabular-nums">
              {filteredResolutions.length}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-medium text-slate-600 block">
              Open Manager Tasks
            </span>
            <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
              {managerTasksOpen}
            </span>
          </div>
        </div>
      </section>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setSubTab('open_issues')}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold transition-colors ${
            subTab === 'open_issues'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <AlertCircle className="h-3.5 w-3.5" />
          Carried-Forward Open Fails ({flattenedOpenIssues.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('complaints')}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold transition-colors ${
            subTab === 'complaints'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <MessageSquareWarning className="h-3.5 w-3.5" />
          Shop Complaints & Requirements ({filteredComplaints.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('resolutions')}
          className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold transition-colors ${
            subTab === 'resolutions'
              ? 'bg-emerald-700 text-white'
              : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <ClipboardCheck className="h-3.5 w-3.5" />
          Manager Work Done Log ({filteredResolutions.length})
        </button>
      </div>

      {/* Sub-Tab 1: Carried-Forward Open Fails */}
      {subTab === 'open_issues' && (
        <section className="space-y-3">
          {flattenedOpenIssues.length === 0 ? (
            <div className="rounded-2xl border border-emerald-200 bg-white p-8 text-center text-sm text-slate-500">
              No unresolved open fails pending across the selected outlet(s).
            </div>
          ) : (
            flattenedOpenIssues.map((row) => (
              <div
                key={row.key}
                className="rounded-2xl border border-red-200 bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-bold text-red-700">
                      {row.outletName}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 uppercase">
                      {row.kind}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Reported: {row.reportedDate}
                    </span>
                  </div>
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    {row.title}
                  </h4>
                  <p className="text-xs text-slate-600">{row.details}</p>

                  {row.photos.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {row.photos.map((p) => (
                        <img
                          key={p.id}
                          src={p.photoUrl}
                          alt={p.remark || row.title}
                          className="h-16 w-16 rounded-lg object-cover border border-slate-200"
                        />
                      ))}
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() =>
                    onAssignWork({
                      targetPortal: 'manager',
                      targetScopeId: row.outletId,
                      targetScopeName: row.outletName,
                      assignedToDepartment:
                        row.kind === 'appliance'
                          ? 'Equipment & Maintenance'
                          : 'Area / Outlet Manager',
                      title: `Resolve ${row.kind}: ${row.title}`,
                      instructions: `Reported on ${row.reportedDate}: ${row.details}`,
                      sourceContext: `${row.outletName} · Open ${row.kind} fail`,
                      priority: 'high',
                    })
                  }
                  className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Assign Work
                </button>
              </div>
            ))
          )}
        </section>
      )}

      {/* Sub-Tab 2: Shop Complaints & Requirements */}
      {subTab === 'complaints' && (
        <section className="space-y-3">
          <div className="flex items-center justify-end gap-2">
            <select
              value={complaintStatusFilter}
              onChange={(e) =>
                setComplaintStatusFilter(
                  e.target.value as 'all' | 'open' | 'work_done'
                )
              }
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800"
            >
              <option value="all">All Complaints</option>
              <option value="open">Open Only</option>
              <option value="work_done">Work Done Only</option>
            </select>
          </div>

          {filteredComplaints.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No shop complaints match the current filter.
            </div>
          ) : (
            filteredComplaints.map((c) => (
              <div
                key={c.id}
                className={`rounded-2xl border bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between ${
                  c.status === 'open' ? 'border-amber-300' : 'border-emerald-200'
                }`}
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-800">
                      {c.outletName}
                    </span>
                    <span className="rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px] font-semibold text-sky-700">
                      {c.category}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${
                        c.status === 'work_done'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}
                    >
                      {c.status === 'work_done' ? 'Work Done' : 'Open'}
                    </span>
                  </div>
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    {c.title}
                  </h4>
                  <p className="text-xs text-slate-600">{c.remarks}</p>
                  <p className="text-[11px] text-slate-500">
                    Logged by {c.createdByName} · {formatTimestamp(c.createdAtIso)}
                  </p>

                  {c.photoEvidences.length > 0 && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {c.photoEvidences.map((p) => (
                        <img
                          key={p.id}
                          src={p.photoUrl}
                          alt={p.remark || c.title}
                          className="h-16 w-16 rounded-lg object-cover border border-slate-200"
                        />
                      ))}
                    </div>
                  )}

                  {c.status === 'work_done' && c.workDoneNotes && (
                    <div className="mt-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5 text-xs text-emerald-900">
                      <strong>Resolution ({c.resolvedByName || 'Manager'}):</strong>{' '}
                      {c.workDoneNotes}
                    </div>
                  )}
                </div>

                {c.status === 'open' && (
                  <button
                    type="button"
                    onClick={() =>
                      onAssignWork({
                        targetPortal: 'manager',
                        targetScopeId: c.outletId,
                        targetScopeName: c.outletName,
                        assignedToDepartment: c.category || 'Maintenance Manager',
                        title: `Complaint: ${c.title}`,
                        instructions: c.remarks,
                        sourceContext: `${c.outletName} · ${c.category} complaint`,
                        priority: 'high',
                      })
                    }
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-100"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Assign Work
                  </button>
                )}
              </div>
            ))
          )}
        </section>
      )}

      {/* Sub-Tab 3: Manager Work Done Log */}
      {subTab === 'resolutions' && (
        <section className="space-y-3">
          {filteredResolutions.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              No Manager Work Done resolutions recorded yet.
            </div>
          ) : (
            filteredResolutions.map((r) => (
              <div
                key={r.id}
                className="rounded-2xl border border-emerald-200 bg-white p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-800">
                      <CheckCircle2 className="h-3 w-3" />
                      {r.outletName}
                    </span>
                    <span className="text-[11px] font-semibold uppercase text-slate-500">
                      {r.issueKind}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {r.managerName} · {formatTimestamp(r.resolvedAtIso)}
                  </span>
                </div>
                <p className="text-sm font-bold text-slate-900">
                  {r.workDoneSummary}
                </p>
                {r.managerNotes && (
                  <p className="text-xs text-slate-600">{r.managerNotes}</p>
                )}
                {r.photoEvidences.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {r.photoEvidences.map((p) => (
                      <img
                        key={p.id}
                        src={p.photoUrl}
                        alt={p.remark || r.issueTitle}
                        className="h-16 w-16 rounded-lg object-cover border border-slate-200"
                      />
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </section>
      )}
    </div>
  );
};
