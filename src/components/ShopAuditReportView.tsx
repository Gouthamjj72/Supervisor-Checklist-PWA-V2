import React, { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Edit3,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  MessageCircle,
  Trash2,
  Unlock,
  Users,
} from 'lucide-react';
import { InspectionSessionRecord } from '../types/audit';
import { formatReadableDate, formatTimestamp } from '../utils/imageCompress';
import {
  buildWhatsAppSummaryText,
  exportShopAuditCsv,
  exportShopAuditPdf,
} from '../utils/reportExports';

interface ShopAuditReportViewProps {
  outletName: string;
  inspectionDate: string;
  morningSession: InspectionSessionRecord | null;
  eveningSession: InspectionSessionRecord | null;
  theme: 'blue' | 'red';
  canReopen?: boolean;
  canEdit?: boolean;
  canDelete?: boolean;
  onRequestReopen?: (session: InspectionSessionRecord) => void;
  onEditSession?: (session: InspectionSessionRecord) => void;
  onDeleteSession?: (session: InspectionSessionRecord) => void;
}

export const ShopAuditReportView: React.FC<ShopAuditReportViewProps> = ({
  outletName,
  inspectionDate,
  morningSession,
  eveningSession,
  theme,
  canReopen = false,
  canEdit = false,
  canDelete = false,
  onRequestReopen,
  onEditSession,
  onDeleteSession,
}) => {
  const [copied, setCopied] = useState(false);

  const whatsAppText = buildWhatsAppSummaryText(
    outletName,
    inspectionDate,
    morningSession,
    eveningSession
  );
  const whatsAppHref = `https://wa.me/?text=${encodeURIComponent(whatsAppText)}`;

  const handleCopySummary = async () => {
    try {
      await navigator.clipboard.writeText(whatsAppText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const primaryBtn =
    theme === 'red'
      ? 'bg-red-600 hover:bg-red-700 text-white'
      : 'bg-sky-600 hover:bg-sky-700 text-white';

  const statusBadge = (status: string) => {
    if (status === 'pass' || status === 'working') {
      return <span className="font-semibold text-emerald-700">Pass ✓</span>;
    }
    if (status === 'fail' || status === 'not_working' || status === 'maintenance') {
      return (
        <span className="font-semibold text-red-700">
          {status === 'maintenance' ? 'Maintenance ✕' : status === 'not_working' ? 'Not Working ✕' : 'Fail ✕'}
        </span>
      );
    }
    if (status === 'na' || status === 'not_available') {
      return <span className="font-medium text-slate-600">N/A —</span>;
    }
    return <span className="text-slate-400">Pending</span>;
  };

  const equipIssues = [
    ...(morningSession?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => ({ batch: 'Morning', ...a })),
    ...(eveningSession?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => ({ batch: 'Evening', ...a })),
  ];

  const violations = [
    ...(morningSession?.checklistItems || [])
      .filter((i) => i.status === 'fail')
      .map((i) => ({ source: 'Morning Checklist', title: `#${i.order} ${i.title}`, remarks: i.remarks })),
    ...(eveningSession?.checklistItems || [])
      .filter((i) => i.status === 'fail')
      .map((i) => ({ source: 'Evening Checklist', title: `#${i.order} ${i.title}`, remarks: i.remarks })),
    ...(morningSession?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ({ source: 'Morning Food Storage', title: c.name, remarks: c.remarks })),
    ...(eveningSession?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ({ source: 'Evening Food Storage', title: c.name, remarks: c.remarks })),
  ];

  const photos: { label: string; src: string; caption: string }[] = [];
  const collectPhotos = (batchName: string, session: InspectionSessionRecord | null) => {
    if (!session) return;
    if (session.selfiePhoto) {
      photos.push({
        label: `${batchName} · Supervisor Selfie`,
        src: session.selfiePhoto,
        caption: `${session.supervisorName} · ${formatTimestamp(session.selfieCapturedAt)}`,
      });
    }
    session.checklistItems.forEach((it) => {
      const evList =
        it.photoEvidences && it.photoEvidences.length > 0
          ? it.photoEvidences
          : it.photoThumbnail
          ? [{ id: 'legacy', photoUrl: it.photoThumbnail, remark: '' }]
          : [];
      evList.forEach((ev, idx) => {
        photos.push({
          label: `${batchName} · #${it.order} ${it.title}${evList.length > 1 ? ` (Photo ${idx + 1})` : ''}`,
          src: ev.photoUrl,
          caption: ev.remark
            ? `${ev.remark}${it.remarks ? ` · Item: ${it.remarks}` : ''}`
            : it.remarks || 'Checklist photo evidence',
        });
      });
    });
    session.appliances.forEach((ap) => {
      const evList =
        ap.photoEvidences && ap.photoEvidences.length > 0
          ? ap.photoEvidences
          : ap.photoThumbnail
          ? [{ id: 'legacy', photoUrl: ap.photoThumbnail, remark: '' }]
          : [];
      evList.forEach((ev, idx) => {
        photos.push({
          label: `${batchName} · ${ap.name}${evList.length > 1 ? ` (Photo ${idx + 1})` : ''}`,
          src: ev.photoUrl,
          caption: ev.remark
            ? `${ev.remark}${ap.remarks ? ` · Issue: ${ap.remarks}` : ''}`
            : ap.remarks || 'Equipment photo evidence',
        });
      });
    });
  };
  collectPhotos('Morning', morningSession);
  collectPhotos('Evening', eveningSession);

  const renderBatchTable = (
    title: string,
    session: InspectionSessionRecord | null
  ) => (
    <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3.5 sm:px-6">
        <div>
          <h3 className="font-display text-base font-bold text-slate-900">
            {title}
          </h3>
          {session ? (
            <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
              Supervisor: <strong className="text-slate-900">{session.supervisorName}</strong>
              {' · '}
              Original Locked: {formatTimestamp(session.originalSubmittedAtIso)}
              {session.editHistory && session.editHistory.length > 0 && (
                <> · Edited {session.editHistory.length}×</>
              )}
              {session.syncStatus === 'pending_sync' && ' · Queued Offline'}
            </p>
          ) : (
            <p className="mt-0.5 text-xs text-slate-500">
              No inspection submitted for this batch on this date.
            </p>
          )}
        </div>

        {session && (
          <div className="flex flex-wrap items-center gap-2 no-print">
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-700 mr-1">
              {session.status === 'locked' ? (
                <>
                  <Lock className="h-3.5 w-3.5 text-slate-500" />
                  Locked
                </>
              ) : (
                <>
                  <Unlock className="h-3.5 w-3.5 text-amber-600" />
                  Reopened
                </>
              )}
            </span>

            {canEdit && onEditSession && (
              <button
                type="button"
                onClick={() => onEditSession(session)}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  theme === 'red'
                    ? 'border-red-200 bg-white text-red-700 hover:bg-red-50'
                    : 'border-sky-200 bg-white text-sky-700 hover:bg-sky-50'
                }`}
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Report
              </button>
            )}

            {canDelete && onDeleteSession && (
              <button
                type="button"
                onClick={() => onDeleteSession(session)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100 transition-colors"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete
              </button>
            )}

            {canReopen && session.status === 'locked' && onRequestReopen && (
              <button
                type="button"
                onClick={() => onRequestReopen(session)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-semibold text-amber-800 hover:bg-amber-100"
              >
                <Unlock className="h-3.5 w-3.5" />
                Reopen
              </button>
            )}
          </div>
        )}
      </div>

      {session && (
        <>
          <div className="grid grid-cols-2 gap-3 border-b border-slate-100 px-4 py-3 sm:grid-cols-5 sm:px-6">
            <div>
              <span className="text-xs text-slate-500 block">Pass</span>
              <span className="font-display text-lg font-bold text-emerald-700 tabular-nums">
                {session.summary.passCount}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Fail</span>
              <span className="font-display text-lg font-bold text-red-700 tabular-nums">
                {session.summary.failCount}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">N/A</span>
              <span className="font-display text-lg font-bold text-slate-700 tabular-nums">
                {session.summary.naCount}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Equipment Issues</span>
              <span className="font-display text-lg font-bold text-amber-700 tabular-nums">
                {session.summary.equipmentIssuesCount}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Container Fails</span>
              <span className="font-display text-lg font-bold text-red-700 tabular-nums">
                {session.summary.containerFailsCount}
              </span>
            </div>
          </div>

          {session.batchType === 'morning' && (
            <div className="border-b border-slate-100 bg-slate-50/70 px-4 py-3 sm:px-6">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Users className="h-3.5 w-3.5 text-sky-700" />
                Morning Staff Attendance
              </div>
              {!session.absentStaff || session.absentStaff.length === 0 ? (
                <p className="mt-1 text-xs text-emerald-700 font-medium">
                  All staff present (0 absent)
                </p>
              ) : (
                <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {session.absentStaff.map((st, idx) => (
                    <div
                      key={st.id || idx}
                      className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs"
                    >
                      <span className="font-semibold text-slate-900 truncate">
                        {st.absentName}
                      </span>
                      <span className="font-mono font-bold text-amber-900 shrink-0">
                        {st.staffId}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {session.reopenHistory.length > 0 && (
            <div className="border-b border-amber-100 bg-amber-50/70 px-4 py-2.5 text-xs text-amber-900 sm:px-6 space-y-1">
              <p className="font-semibold">Audit Trail · Reopen History</p>
              {session.reopenHistory.map((rh, i) => (
                <p key={i} className="tabular-nums">
                  Reopened by <strong>{rh.reopenedBy}</strong> on {formatTimestamp(rh.reopenedAtIso)} — Reason: {rh.reason}
                </p>
              ))}
            </div>
          )}

          {session.editHistory && session.editHistory.length > 0 && (
            <div className="border-b border-sky-100 bg-sky-50/60 px-4 py-3 text-xs text-slate-800 sm:px-6 space-y-2">
              <p className="font-semibold text-slate-900 flex items-center gap-1.5">
                <History className="h-3.5 w-3.5 text-sky-700" />
                Edit History ({session.editHistory.length}{' '}
                {session.editHistory.length === 1 ? 'edit' : 'edits'})
              </p>
              <div className="space-y-2">
                {session.editHistory.map((eh, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-sky-200/80 bg-white px-3 py-2 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {eh.editedByName}{' '}
                        <span className="text-[11px] font-medium text-slate-500">
                          (
                          {eh.editedByRole === 'admin'
                            ? 'Management'
                            : eh.editedByRole === 'manager'
                            ? 'Manager'
                            : 'Supervisor'}
                          )
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-500 tabular-nums">
                        {formatTimestamp(eh.editedAtIso)}
                      </span>
                    </div>
                    <p className="text-slate-700">
                      <strong>Reason:</strong> {eh.reason}
                    </p>
                    {eh.changesSummary && eh.changesSummary.length > 0 && (
                      <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5">
                        {eh.changesSummary.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50/60 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-4 py-2.5 w-12">#</th>
                  <th className="px-4 py-2.5">Item Title</th>
                  <th className="px-4 py-2.5 w-24">Status</th>
                  <th className="px-4 py-2.5">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {session.checklistItems.map((item) => (
                  <tr key={item.order} className="hover:bg-slate-50/70">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500 tabular-nums">
                      {item.order}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-900">
                      {item.title}
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap">
                      {statusBadge(item.status)}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {item.remarks || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );

  return (
    <div className="space-y-6">
      {/* Single-Shop Scoped Header & Export Actions */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Single-Shop Audit Report
          </p>
          <h2 className="mt-1 font-display text-xl font-bold text-slate-900">
            {outletName}
          </h2>
          <p className="mt-0.5 text-sm text-slate-600 tabular-nums">
            Inspection Date: <strong className="text-slate-900">{formatReadableDate(inspectionDate)}</strong> ({inspectionDate})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 no-print">
          <button
            type="button"
            disabled={!morningSession && !eveningSession}
            onClick={() =>
              exportShopAuditPdf(outletName, inspectionDate, morningSession, eveningSession)
            }
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold shadow-sm transition-colors disabled:opacity-40 ${primaryBtn}`}
          >
            <FileText className="h-4 w-4" />
            Export PDF
          </button>

          <button
            type="button"
            disabled={!morningSession && !eveningSession}
            onClick={() =>
              exportShopAuditCsv(outletName, inspectionDate, morningSession, eveningSession)
            }
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <FileSpreadsheet className="h-4 w-4" />
            Excel / CSV
          </button>

          <a
            href={whatsAppHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
          >
            <MessageCircle className="h-4 w-4" />
            WhatsApp Share
          </a>

          <button
            type="button"
            onClick={handleCopySummary}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
      </div>

      {/* Morning Opening & Evening Closing Full Tables */}
      {renderBatchTable('Morning Opening Inspection (11:00 AM – 2:00 PM)', morningSession)}
      {renderBatchTable('Evening Closing Inspection (7:00 PM – Closing)', eveningSession)}

      {/* Equipment & Machinery Maintenance Issues */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <h3 className="font-display text-base font-bold text-slate-900">
          Equipment &amp; Machinery Maintenance Issues
        </h3>
        {equipIssues.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">
            No equipment malfunctions or maintenance issues reported for this date.
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {equipIssues.map((issue, idx) => (
              <div
                key={`${issue.batch}-${issue.id}-${idx}`}
                className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-amber-50/60 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    {issue.name}{' '}
                    <span className="text-xs font-medium text-amber-800">
                      ({issue.batch} · {issue.status === 'not_working' ? 'Not Working' : 'Maintenance Required'})
                    </span>
                  </p>
                  <p className="text-xs text-slate-700 mt-0.5">{issue.remarks}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Checklist Fails & Food Storage Violations */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <h3 className="font-display text-base font-bold text-slate-900">
          Checklist Fails &amp; Food Storage Violations
        </h3>
        {violations.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">
            Zero checklist fails or food container violations recorded.
          </p>
        ) : (
          <div className="mt-3 space-y-2.5">
            {violations.map((v, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50/60 p-3 text-sm"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
                <div>
                  <p className="font-semibold text-slate-900">
                    {v.title}{' '}
                    <span className="text-xs font-normal text-red-700">
                      · {v.source}
                    </span>
                  </p>
                  <p className="text-xs text-slate-700 mt-0.5">{v.remarks}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Photographic Evidence Gallery */}
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
        <h3 className="font-display text-base font-bold text-slate-900">
          Photographic Evidence Gallery ({photos.length})
        </h3>
        {photos.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">
            No photographic evidence attached for this date.
          </p>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.map((p, idx) => (
              <div
                key={idx}
                className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50"
              >
                <img
                  src={p.src}
                  alt={p.label}
                  className="h-44 w-full object-cover bg-white"
                />
                <div className="p-3">
                  <p className="text-xs font-semibold text-slate-900">{p.label}</p>
                  <p className="mt-0.5 text-xs text-slate-600">{p.caption}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
