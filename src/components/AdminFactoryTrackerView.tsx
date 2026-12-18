import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Factory,
  FileText,
  History,
  Minus,
  RefreshCw,
  ShieldAlert,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import {
  FACTORY_DEPARTMENTS,
  TOTAL_FACTORY_DEPARTMENTS,
  TOTAL_FACTORY_POINTS,
} from '../data/factoryChecklists';
import { useAutoSync } from '../hooks/useAutoSync';
import {
  evaluateCriticalFailures,
  listFactoryAuditHistoryPage,
  loadFactoryDayData,
  subscribeFactoryAuditHistory,
  subscribeFactoryDayData,
} from '../services/factoryService';
import { subscribeCloudAuth } from '../services/firebase';
import {
  ChecklistStatus,
  FactoryChecklistItemEntry,
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
  PhotoEvidence,
  WorkAssignment,
  WorkAssignmentDraftPrefill,
} from '../types/audit';
import { exportFactoryAuditCsv, exportFactoryAuditPdf } from '../utils/factoryExports';
import {
  formatReadableDate,
  formatTimestamp,
  getTodayDateString,
  shiftDateString,
} from '../utils/imageCompress';

interface AdminFactoryTrackerViewProps {
  assignments: WorkAssignment[];
  isActive?: boolean;
  onAssignWork: (prefill: WorkAssignmentDraftPrefill) => void;
}

type StatusFilter = 'ALL' | 'PASS' | 'FAIL' | 'PENDING' | 'NA' | 'UNVERIFIED_FAIL';

function statusBadge(status: ChecklistStatus): {
  label: string;
  classes: string;
} {
  if (status === 'pass') {
    return {
      label: 'Pass',
      classes: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    };
  }
  if (status === 'fail') {
    return {
      label: 'Fail',
      classes: 'bg-red-50 text-red-700 border-red-200',
    };
  }
  if (status === 'na') {
    return {
      label: 'N/A',
      classes: 'bg-slate-100 text-slate-600 border-slate-200',
    };
  }
  return {
    label: 'Pending',
    classes: 'bg-amber-50 text-amber-700 border-amber-200',
  };
}

export const AdminFactoryTrackerView: React.FC<AdminFactoryTrackerViewProps> = ({
  assignments,
  isActive = true,
  onAssignWork,
}) => {
  const [cloudConnected, setCloudConnected] = useState(false);
  const [auditDate, setAuditDate] = useState<string>(getTodayDateString);
  const [submissions, setSubmissions] = useState<
    Partial<Record<FactoryDepartmentId, FactoryDepartmentSubmission>>
  >({});
  const [finalAudit, setFinalAudit] = useState<FactoryFinalAuditRecord | null>(null);
  const [history, setHistory] = useState<FactoryFinalAuditRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const [deptFilter, setDeptFilter] = useState<FactoryDepartmentId | 'all'>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [historyDateFilter, setHistoryDateFilter] = useState<string>('');
  const [historyNextToken, setHistoryNextToken] = useState<string | null>(null);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState(false);

  useEffect(() => {
    return subscribeCloudAuth(setCloudConnected);
  }, []);

  const refreshData = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [dayData, histPage] = await Promise.all([
          loadFactoryDayData(auditDate, { forceRefresh }),
          listFactoryAuditHistoryPage({
            dateFilter: historyDateFilter,
            pageSize: 50,
            forceRefresh,
          }),
        ]);
        setSubmissions(dayData.submissions);
        setFinalAudit(dayData.finalAudit);
        setHistory(histPage.items);
        setHistoryNextToken(histPage.nextPageToken);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [auditDate, historyDateFilter]
  );

  useEffect(() => {
    if (!isActive) return;
    setLoading(true);
    let pending = 2;
    const finishOne = () => {
      pending = Math.max(0, pending - 1);
      if (pending === 0) setLoading(false);
    };
    let dayInit = false;
    let histInit = false;

    const unsubDay = subscribeFactoryDayData(auditDate, ({ submissions: s, finalAudit: fa }) => {
      setSubmissions(s);
      setFinalAudit(fa);
      if (!dayInit) {
        dayInit = true;
        finishOne();
      }
    });
    const unsubHist = subscribeFactoryAuditHistory((rows) => {
      setHistory(rows);
      if (!histInit) {
        histInit = true;
        finishOne();
      }
    }, historyDateFilter);

    return () => {
      unsubDay();
      unsubHist();
    };
  }, [isActive, auditDate, historyDateFilter, cloudConnected]);

  useAutoSync({
    enabled: isActive && cloudConnected,
    topics: ['factory'],
    intervalMs: 45000,
    onSync: () => refreshData(false, true),
  });

  const handleLoadMoreHistory = async () => {
    if (!historyNextToken || loadingMoreHistory) return;
    setLoadingMoreHistory(true);
    try {
      const next = await listFactoryAuditHistoryPage({
        dateFilter: historyDateFilter,
        pageSize: 50,
        pageToken: historyNextToken,
      });
      setHistory((prev) => {
        const map = new Map(prev.map((h) => [h.auditDate, h]));
        next.items.forEach((h) => map.set(h.auditDate, h));
        return Array.from(map.values()).sort((a, b) =>
          b.auditDate.localeCompare(a.auditDate)
        );
      });
      setHistoryNextToken(next.nextPageToken);
    } finally {
      setLoadingMoreHistory(false);
    }
  };

  const kpis = useMemo(() => {
    let submittedDepts = 0;
    let passed = 0;
    let failed = 0;
    let na = 0;
    let pending = 0;
    let criticalFailed = 0;
    let totalPhotos = 0;

    for (const dept of FACTORY_DEPARTMENTS) {
      const sub = submissions[dept.id];
      if (sub?.status === 'submitted') {
        submittedDepts++;
        for (const item of sub.items) {
          totalPhotos += item.photoEvidences?.length || 0;
          if (item.status === 'pass') passed++;
          else if (item.status === 'fail') {
            failed++;
            if (item.isCriticalFoodSafety) criticalFailed++;
          } else if (item.status === 'na') na++;
          else pending++;
        }
      } else {
        pending += dept.items.length;
      }
    }

    const { unverifiedFailedItems } = evaluateCriticalFailures(
      submissions as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>
    );

    return {
      submittedDepts,
      pendingDepts: TOTAL_FACTORY_DEPARTMENTS - submittedDepts,
      passed,
      failed,
      na,
      pending,
      criticalFailed,
      unverifiedFails: unverifiedFailedItems.length,
      totalPhotos,
    };
  }, [submissions]);

  const filteredCheckpoints = useMemo(() => {
    const rows: Array<{
      deptCode: string;
      deptId: FactoryDepartmentId;
      deptName: string;
      submitted: boolean;
      employeeName: string;
      item: FactoryChecklistItemEntry;
    }> = [];

    for (const dept of FACTORY_DEPARTMENTS) {
      if (deptFilter !== 'all' && dept.id !== deptFilter) continue;
      const sub = submissions[dept.id];
      const items: FactoryChecklistItemEntry[] = sub?.items
        ? sub.items
        : dept.items.map((tpl) => ({
            itemId: tpl.id,
            order: tpl.order,
            departmentId: tpl.departmentId,
            title: tpl.title,
            isCriticalFoodSafety: tpl.isCriticalFoodSafety,
            status: 'pending',
            remarks: '',
            correctiveAction: '',
            correctiveVerified: false,
            photoEvidences: [],
            checkedAtIso: '',
            checkedByUid: '',
            checkedByName: '',
          }));

      for (const item of items) {
        if (statusFilter === 'PASS' && item.status !== 'pass') continue;
        if (statusFilter === 'FAIL' && item.status !== 'fail') continue;
        if (statusFilter === 'PENDING' && item.status !== 'pending') continue;
        if (statusFilter === 'NA' && item.status !== 'na') continue;
        if (
          statusFilter === 'UNVERIFIED_FAIL' &&
          !(item.status === 'fail' && !item.correctiveVerified)
        ) {
          continue;
        }
        rows.push({
          deptCode: dept.code,
          deptId: dept.id,
          deptName: dept.name,
          submitted: sub?.status === 'submitted',
          employeeName: sub?.employeeName || '-',
          item,
        });
      }
    }
    return rows;
  }, [deptFilter, statusFilter, submissions]);

  const galleryPhotos = useMemo(() => {
    const list: Array<{
      deptName: string;
      order: number;
      title: string;
      status: ChecklistStatus;
      ev: PhotoEvidence;
    }> = [];
    for (const dept of FACTORY_DEPARTMENTS) {
      const sub = submissions[dept.id];
      if (!sub) continue;
      for (const item of sub.items) {
        for (const ev of item.photoEvidences || []) {
          list.push({
            deptName: dept.name,
            order: item.order,
            title: item.title,
            status: item.status,
            ev,
          });
        }
      }
    }
    return list;
  }, [submissions]);

  const factoryAssignments = useMemo(
    () => assignments.filter((a) => a.targetPortal === 'factory'),
    [assignments]
  );

  return (
    <div className="space-y-6">
      {/* Read-Only Factory Tracker Header & Date Bar */}
      <section className="rounded-2xl border border-amber-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Factory className="h-5 w-5 text-amber-700" />
              <h2 className="font-display text-lg font-bold text-slate-900">
                Factory Audit Live Tracker (Read-Only Monitoring)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Track all 7 departments, 35 critical points, Audit Manager live selfie, and assign follow-up work to department staff.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAuditDate((d) => shiftDateString(d, -1))}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Previous day"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 min-h-[40px]">
              <Calendar className="h-4 w-4 text-amber-700 shrink-0" />
              <input
                type="date"
                value={auditDate}
                onChange={(e) => setAuditDate(e.target.value)}
                className="text-xs font-semibold text-slate-900 tabular-nums focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setAuditDate((d) => shiftDateString(d, 1))}
              className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Next day"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => refreshData(true)}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              onClick={() =>
                exportFactoryAuditPdf(
                  auditDate,
                  submissions as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
                  finalAudit
                )
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800"
            >
              <FileText className="h-3.5 w-3.5" />
              PDF
            </button>
            <button
              type="button"
              onClick={() =>
                exportFactoryAuditCsv(
                  auditDate,
                  submissions as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
                  finalAudit
                )
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                onAssignWork({
                  targetPortal: 'factory',
                  targetScopeId: 'all_factory',
                  targetScopeName: 'Factory Production Unit (All Depts)',
                  assignedToDepartment: 'Factory Audit / Production Team',
                  title: `Factory Audit Follow-up (${auditDate})`,
                  sourceContext: `Factory Audit · ${formatReadableDate(auditDate)}`,
                })
              }
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3.5 text-xs font-semibold text-white hover:bg-red-700"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Assign Factory Work
            </button>
          </div>
        </div>

        {/* KPI Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 border-t border-slate-100 pt-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-medium text-slate-500 block">
              Depts Submitted
            </span>
            <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
              {kpis.submittedDepts}/{TOTAL_FACTORY_DEPARTMENTS}
            </span>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <span className="text-[11px] font-medium text-emerald-700 block">
              Points Passed
            </span>
            <span className="font-display text-lg font-bold text-emerald-800 tabular-nums">
              {kpis.passed}/{TOTAL_FACTORY_POINTS}
            </span>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50 p-3">
            <span className="text-[11px] font-medium text-red-700 block">
              Points Failed
            </span>
            <span className="font-display text-lg font-bold text-red-800 tabular-nums">
              {kpis.failed}
            </span>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <span className="text-[11px] font-medium text-amber-800 block">
              Unverified Fails
            </span>
            <span className="font-display text-lg font-bold text-amber-900 tabular-nums">
              {kpis.unverifiedFails}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-medium text-slate-500 block">
              Evidence Photos
            </span>
            <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
              {kpis.totalPhotos}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <span className="text-[11px] font-medium text-slate-500 block">
              Final Audit Status
            </span>
            <span
              className={`font-display text-sm font-bold block mt-0.5 ${
                finalAudit?.auditResult === 'APPROVED'
                  ? 'text-emerald-700'
                  : finalAudit?.auditResult === 'REJECTED'
                  ? 'text-red-700'
                  : 'text-amber-700'
              }`}
            >
              {finalAudit?.auditResult || 'PENDING'}
            </span>
          </div>
        </div>
      </section>

      {/* Final Audit Manager Verification Read-Only Summary */}
      {finalAudit ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-bold ${
                  finalAudit.auditResult === 'APPROVED'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : finalAudit.auditResult === 'REJECTED'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-amber-200 bg-amber-50 text-amber-800'
                }`}
              >
                <UserCheck className="h-3.5 w-3.5" />
                {finalAudit.auditResult}
              </span>
              <span className="text-xs font-semibold text-slate-700">
                Verified by {finalAudit.auditManagerName} ·{' '}
                {formatTimestamp(finalAudit.finalVerifiedAtIso)}
              </span>
            </div>
            <p className="text-sm text-slate-700">
              <strong className="text-slate-900">Final Audit Remarks:</strong>{' '}
              {finalAudit.finalAuditRemarks}
            </p>
            {finalAudit.criticalSafetyEscalated && (
              <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-700">
                <ShieldAlert className="h-3.5 w-3.5" />
                Critical food safety items were escalated during this audit.
              </p>
            )}
          </div>

          {finalAudit.selfiePhoto && (
            <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 shrink-0">
              <img
                src={finalAudit.selfiePhoto}
                alt="Audit Manager Live Selfie"
                className="h-16 w-16 rounded-xl object-cover border border-slate-200"
              />
              <div className="text-[11px] text-slate-600">
                <p className="font-bold text-slate-900">Live Camera Selfie</p>
                <p>{formatTimestamp(finalAudit.selfieCapturedAtIso)}</p>
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="rounded-2xl border border-dashed border-amber-300 bg-amber-50/50 p-4 text-xs text-amber-900 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-amber-700 shrink-0" />
            <span>
              Final Audit Manager verification is still <strong>PENDING</strong> for{' '}
              {formatReadableDate(auditDate)}.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              onAssignWork({
                targetPortal: 'factory',
                targetScopeId: 'all_factory',
                targetScopeName: 'Factory Production Unit (All Depts)',
                assignedToDepartment: 'Factory Audit Manager',
                title: `Complete Final Factory Audit (${auditDate})`,
                sourceContext: `Pending Final Factory Verification · ${auditDate}`,
                priority: 'high',
              })
            }
            className="shrink-0 inline-flex items-center gap-1 rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-800"
          >
            <UserPlus className="h-3 w-3" />
            Assign Reminder
          </button>
        </section>
      )}

      {/* 7 Department Status Cards with Direct Assign Work */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-bold text-slate-900">
            Department-Wise Status (7 Departments · Click Assign Work to delegate)
          </h3>
          <span className="text-xs text-slate-500">
            {factoryAssignments.filter((a) => a.status !== 'completed').length} open factory tasks
          </span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {FACTORY_DEPARTMENTS.map((dept) => {
            const sub = submissions[dept.id];
            const passCount =
              sub?.items.filter((i) => i.status === 'pass').length || 0;
            const failCount =
              sub?.items.filter((i) => i.status === 'fail').length || 0;
            const naCount =
              sub?.items.filter((i) => i.status === 'na').length || 0;
            const openTasks = factoryAssignments.filter(
              (a) => a.targetScopeId === dept.id && a.status !== 'completed'
            ).length;

            return (
              <div
                key={dept.id}
                className={`rounded-2xl border bg-white p-4 flex flex-col justify-between gap-3 ${
                  failCount > 0
                    ? 'border-red-300'
                    : sub
                    ? 'border-emerald-200'
                    : 'border-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono font-bold text-amber-700">
                        SECTION {dept.code}
                      </span>
                      <h4 className="font-display text-sm font-bold text-slate-900">
                        {dept.name}
                      </h4>
                    </div>
                    {sub ? (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" />
                        Done
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                        <Clock className="h-3 w-3" />
                        Pending
                      </span>
                    )}
                  </div>

                  {sub ? (
                    <div className="mt-2 space-y-1 text-xs text-slate-600">
                      <p className="truncate">
                        By <strong>{sub.employeeName}</strong>
                      </p>
                      <div className="flex items-center gap-2 font-semibold tabular-nums">
                        <span className="text-emerald-700">{passCount} Pass</span>
                        <span className="text-red-700">{failCount} Fail</span>
                        <span className="text-slate-500">{naCount} N/A</span>
                      </div>
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-400">
                      Not submitted yet for {auditDate}.
                    </p>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
                  <button
                    type="button"
                    onClick={() => setDeptFilter(dept.id)}
                    className="text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                  >
                    Filter 5 pts {openTasks > 0 ? `(${openTasks} task)` : ''}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAssignWork({
                        targetPortal: 'factory',
                        targetScopeId: dept.id,
                        targetScopeName: dept.name,
                        assignedToDepartment: dept.name,
                        title: sub
                          ? failCount > 0
                            ? `Resolve ${failCount} fail(s) in ${dept.name}`
                            : `Follow-up in ${dept.name}`
                          : `Complete daily checklist for ${dept.name}`,
                        sourceContext: `Factory ${dept.code}. ${dept.name} (${auditDate})`,
                        priority: failCount > 0 ? 'high' : 'normal',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100"
                  >
                    <UserPlus className="h-3 w-3" />
                    Assign Work
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Filterable 35-Point Drill-Down Inspection Table */}
      <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-display text-sm font-bold text-slate-900">
            All 35 Mandatory Inspection Points ({filteredCheckpoints.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={deptFilter}
              onChange={(e) =>
                setDeptFilter(e.target.value as FactoryDepartmentId | 'all')
              }
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
              aria-label="Filter by department"
            >
              <option value="all">All 7 Departments</option>
              {FACTORY_DEPARTMENTS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code}. {d.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              className="min-h-[36px] rounded-xl border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
              aria-label="Filter by checkpoint status"
            >
              <option value="ALL">All Statuses</option>
              <option value="FAIL">Fails Only</option>
              <option value="UNVERIFIED_FAIL">Unverified Fails</option>
              <option value="PENDING">Pending</option>
              <option value="PASS">Pass</option>
              <option value="NA">N/A</option>
            </select>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {filteredCheckpoints.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No inspection points match the selected filters.
            </div>
          ) : (
            filteredCheckpoints.map(({ deptCode, deptId, deptName, item }) => {
              const badge = statusBadge(item.status);
              return (
                <div
                  key={`${deptId}-${item.itemId}`}
                  className="p-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between"
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono font-bold text-slate-500">
                        {deptCode}#{item.order} · {deptName}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold ${badge.classes}`}
                      >
                        {item.status === 'na' && <Minus className="h-3 w-3" />}
                        {badge.label}
                      </span>
                      {item.isCriticalFoodSafety && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700">
                          <AlertTriangle className="h-3 w-3" />
                          Critical
                        </span>
                      )}
                      {item.status === 'fail' && (
                        <span
                          className={`text-[11px] font-semibold ${
                            item.correctiveVerified
                              ? 'text-emerald-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {item.correctiveVerified
                            ? `Verified OK (${item.correctiveVerifiedBy || 'Audit Mgr'})`
                            : 'Awaiting Corrective Verification'}
                        </span>
                      )}
                    </div>

                    <p className="text-sm font-medium text-slate-900">
                      {item.title}
                    </p>

                    {(item.remarks || item.correctiveAction) && (
                      <div className="text-xs text-slate-600 space-y-0.5">
                        {item.remarks && (
                          <p>
                            <strong className="text-slate-700">Remarks:</strong>{' '}
                            {item.remarks}
                          </p>
                        )}
                        {item.correctiveAction && (
                          <p>
                            <strong className="text-slate-700">Corrective Plan:</strong>{' '}
                            {item.correctiveAction}
                          </p>
                        )}
                      </div>
                    )}

                    {item.photoEvidences && item.photoEvidences.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {item.photoEvidences.map((ev) => (
                          <div
                            key={ev.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-1 w-24"
                          >
                            <img
                              src={ev.photoUrl}
                              alt={ev.remark || item.title}
                              className="h-16 w-full rounded object-cover"
                            />
                            {ev.remark && (
                              <p className="mt-1 text-[10px] text-slate-600 truncate">
                                {ev.remark}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onAssignWork({
                        targetPortal: 'factory',
                        targetScopeId: deptId,
                        targetScopeName: deptName,
                        assignedToDepartment: deptName,
                        title: `Action on ${deptCode}#${item.order}: ${item.title.slice(0, 70)}`,
                        instructions: item.correctiveAction || item.remarks || '',
                        sourceContext: `${deptName} · #${item.order} (${item.status.toUpperCase()}) on ${auditDate}`,
                        priority:
                          item.status === 'fail' && item.isCriticalFoodSafety
                            ? 'urgent'
                            : item.status === 'fail'
                            ? 'high'
                            : 'normal',
                      })
                    }
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Assign Work
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Photo Gallery & Past Audit History */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Camera className="h-4 w-4 text-amber-700" />
            <h3 className="font-display text-sm font-bold text-slate-900">
              Factory Photographic Evidence ({galleryPhotos.length})
            </h3>
          </div>
          {galleryPhotos.length === 0 ? (
            <p className="text-xs text-slate-500">
              No photographic evidence uploaded for {auditDate}.
            </p>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-80 overflow-y-auto pr-1">
              {galleryPhotos.map((p) => (
                <div
                  key={p.ev.id}
                  className="rounded-xl border border-slate-200 bg-slate-50 overflow-hidden"
                >
                  <img
                    src={p.ev.photoUrl}
                    alt={p.ev.remark || p.title}
                    className="h-24 w-full object-cover"
                  />
                  <div className="p-2 text-[10px]">
                    <p className="font-bold text-slate-800 truncate">
                      {p.deptName} #{p.order}
                    </p>
                    <p className="text-slate-600 truncate">
                      {p.ev.remark || p.title}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-amber-700" />
              <h3 className="font-display text-sm font-bold text-slate-900">
                Recent Factory Audit History ({history.length})
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={historyDateFilter}
                onChange={(e) => setHistoryDateFilter(e.target.value)}
                aria-label="Filter factory history by date"
                className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 text-xs font-medium text-slate-800"
              />
              {historyDateFilter && (
                <button
                  type="button"
                  onClick={() => setHistoryDateFilter('')}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                >
                  All
                </button>
              )}
            </div>
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-slate-500">No finalized factory audits recorded yet.</p>
          ) : (
            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {history.map((h) => (
                <button
                  key={h.auditDate}
                  type="button"
                  onClick={() => setAuditDate(h.auditDate)}
                  className={`w-full rounded-xl border p-3 text-left transition-colors flex items-center justify-between gap-3 ${
                    h.auditDate === auditDate
                      ? 'border-amber-600 bg-amber-50'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900">
                      {formatReadableDate(h.auditDate)} ({h.auditDate})
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      Audit Manager: {h.auditManagerName}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-lg px-2 py-0.5 text-[11px] font-bold ${
                      h.auditResult === 'APPROVED'
                        ? 'bg-emerald-100 text-emerald-800'
                        : h.auditResult === 'REJECTED'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-amber-100 text-amber-800'
                    }`}
                  >
                    {h.auditResult}
                  </span>
                </button>
              ))}
              {historyNextToken && (
                <button
                  type="button"
                  disabled={loadingMoreHistory}
                  onClick={() => void handleLoadMoreHistory()}
                  className="w-full min-h-[38px] rounded-xl border border-amber-200 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  {loadingMoreHistory ? 'Loading next 50…' : 'Load More History (next 50)'}
                </button>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
