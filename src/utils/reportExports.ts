import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  ApplianceEntry,
  ChecklistItemEntry,
  InspectionSessionRecord,
  Outlet,
  PhotoEvidence,
} from '../types/audit';
import { formatReadableDate, formatTimestamp } from './imageCompress';

function statusLabel(s: string): string {
  if (s === 'pass') return 'Pass';
  if (s === 'fail') return 'Fail';
  if (s === 'na') return 'N/A';
  if (s === 'working') return 'Working Properly';
  if (s === 'not_working') return 'Not Working';
  if (s === 'maintenance') return 'Maintenance Required';
  if (s === 'not_available') return 'Not Available';
  return 'Pending';
}

/**
 * jsPDF's built-in Helvetica font uses WinAnsi encoding and cannot render Unicode
 * characters such as em-dash, en-dash, arrows, or check/cross glyphs without corruption.
 */
function pdfSafeText(val: unknown): string {
  return String(val ?? '')
    .replace(/[\u2014\u2013\u2212]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/[\u2713\u2714]/g, 'OK')
    .replace(/[\u2715\u2716\u2717\u2718]/g, 'FAIL')
    .replace(/\u00d7/g, 'x')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u00b7/g, '|')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\n]/g, '');
}

function getEvidences(entry: ChecklistItemEntry | ApplianceEntry): PhotoEvidence[] {
  if (entry.photoEvidences && entry.photoEvidences.length > 0) {
    return entry.photoEvidences;
  }
  if (entry.photoThumbnail) {
    return [{ id: 'legacy-1', photoUrl: entry.photoThumbnail, remark: '' }];
  }
  return [];
}

function detectPdfImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export function buildWhatsAppSummaryText(
  outletName: string,
  inspectionDate: string,
  morning: InspectionSessionRecord | null,
  evening: InspectionSessionRecord | null
): string {
  const lines: string[] = [
    `*Sreeraj Lassi Bar - Outlet Inspection Report*`,
    `Shop: *${outletName}*`,
    `Date: ${formatReadableDate(inspectionDate)} (${inspectionDate})`,
    '',
  ];

  const appendBatch = (title: string, session: InspectionSessionRecord | null) => {
    if (!session) {
      lines.push(`*${title}*: Not submitted`);
      lines.push('');
      return;
    }
    lines.push(
      `*${title}* (${session.status.toUpperCase()})`,
      `Supervisor: ${session.supervisorName}`,
      `Pass: ${session.summary.passCount} | Fail: ${session.summary.failCount} | N/A: ${session.summary.naCount}`
    );

    if (session.batchType === 'morning') {
      const absent = session.absentStaff || [];
      if (absent.length === 0) {
        lines.push(`Attendance: All staff present`);
      } else {
        lines.push(`Absent Staff (${absent.length}):`);
        absent.forEach((st) => {
          lines.push(`- ${st.absentName} (${st.staffId})`);
        });
      }
    }

    const fails = session.checklistItems.filter((i) => i.status === 'fail');
    if (fails.length > 0) {
      lines.push(`Checklist Fails:`);
      fails.forEach((f) => {
        const photos = getEvidences(f);
        lines.push(`- #${f.order} ${f.title}: ${f.remarks || 'No remarks'}`);
        photos.forEach((p, idx) => {
          if (p.remark) {
            lines.push(`  Photo ${idx + 1} remark: ${p.remark}`);
          }
        });
      });
    }
    const appIssues = session.appliances.filter(
      (a) => a.status === 'not_working' || a.status === 'maintenance'
    );
    if (appIssues.length > 0) {
      lines.push(`Equipment Issues:`);
      appIssues.forEach((a) => {
        const photos = getEvidences(a);
        lines.push(`- ${a.name} (${statusLabel(a.status)}): ${a.remarks || 'No remarks'}`);
        photos.forEach((p, idx) => {
          if (p.remark) {
            lines.push(`  Photo ${idx + 1} remark: ${p.remark}`);
          }
        });
      });
    }
    const contFails = session.containers.filter((c) => c.status === 'fail');
    if (contFails.length > 0) {
      lines.push(`Food Storage Violations:`);
      contFails.forEach((c) => {
        lines.push(`- ${c.name}: ${c.remarks || 'No remarks'}`);
      });
    }
    if (session.editHistory && session.editHistory.length > 0) {
      lines.push(`Edits (${session.editHistory.length}):`);
      session.editHistory.forEach((eh) => {
        lines.push(
          `- ${eh.editedByName} (${eh.editedByRole}) at ${formatTimestamp(eh.editedAtIso)}: ${eh.reason}`
        );
      });
    }
    lines.push('');
  };

  appendBatch('Morning Opening Inspection', morning);
  appendBatch('Evening Closing Inspection', evening);

  return lines.join('\n').trim();
}

export function exportShopAuditCsv(
  outletName: string,
  inspectionDate: string,
  morning: InspectionSessionRecord | null,
  evening: InspectionSessionRecord | null
): void {
  const escape = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };

  const rows: string[][] = [
    ['SRLB Outlet Checklist - Single-Shop Audit Report'],
    ['Shop Name', outletName],
    ['Inspection Date', inspectionDate],
    [],
    ['Batch', 'Order #', 'Section / Item Title', 'Category', 'Status', 'Remarks', 'Supervisor', 'Submitted Timestamp'],
  ];

  const pushSession = (label: string, session: InspectionSessionRecord | null) => {
    if (!session) {
      rows.push([label, '-', 'No inspection submitted for this batch', '-', 'Pending', '-', '-', '-']);
      return;
    }

    if (session.batchType === 'morning') {
      const absent = session.absentStaff || [];
      if (absent.length === 0) {
        rows.push([
          `${label} (Attendance)`,
          '-',
          'Morning Staff Attendance',
          'Attendance',
          'All Present',
          '0 absent staff',
          session.supervisorName,
          formatTimestamp(session.originalSubmittedAtIso),
        ]);
      } else {
        absent.forEach((st, idx) => {
          rows.push([
            `${label} (Absent #${idx + 1})`,
            '-',
            st.absentName,
            'Attendance',
            'Absent',
            `Staff ID: ${st.staffId}`,
            session.supervisorName,
            formatTimestamp(session.originalSubmittedAtIso),
          ]);
        });
      }
    }

    session.checklistItems.forEach((item) => {
      const photos = getEvidences(item);
      const photoNotes = photos
        .map((p, idx) => (p.remark ? `[Photo ${idx + 1}: ${p.remark}]` : `[Photo ${idx + 1}]`))
        .join(' ');
      const combinedRemarks = [item.remarks || '', photoNotes].filter(Boolean).join(' ');
      rows.push([
        label,
        String(item.order),
        item.title,
        item.category,
        statusLabel(item.status),
        combinedRemarks,
        session.supervisorName,
        formatTimestamp(session.originalSubmittedAtIso),
      ]);
    });

    session.appliances
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .forEach((app) => {
        const photos = getEvidences(app);
        const photoNotes = photos
          .map((p, idx) => (p.remark ? `[Photo ${idx + 1}: ${p.remark}]` : `[Photo ${idx + 1}]`))
          .join(' ');
        const combinedRemarks = [app.remarks || '', photoNotes].filter(Boolean).join(' ');
        rows.push([
          `${label} (Equipment Issue)`,
          '-',
          app.name,
          'Equipment & Machinery',
          statusLabel(app.status),
          combinedRemarks,
          session.supervisorName,
          formatTimestamp(session.originalSubmittedAtIso),
        ]);
      });

    session.containers
      .filter((c) => c.status === 'fail')
      .forEach((cont) => {
        rows.push([
          `${label} (Storage Violation)`,
          '-',
          cont.name,
          'Food Storage & Containers',
          'Fail',
          cont.remarks || '',
          session.supervisorName,
          formatTimestamp(session.originalSubmittedAtIso),
        ]);
      });

    (session.editHistory || []).forEach((eh, idx) => {
      rows.push([
        `${label} (Edit #${idx + 1})`,
        '-',
        `${eh.editedByName} (${eh.editedByRole})`,
        'Edit History',
        eh.reason,
        eh.changesSummary.join(' | '),
        eh.editedByName,
        formatTimestamp(eh.editedAtIso),
      ]);
    });
  };

  pushSession('Morning Opening', morning);
  pushSession('Evening Closing', evening);

  const csvContent = '\uFEFF' + rows.map((r) => r.map(escape).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const safeShop = outletName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  link.href = url;
  link.download = `srlb-${safeShop}-${inspectionDate}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportShopAuditPdf(
  outletName: string,
  inspectionDate: string,
  morning: InspectionSessionRecord | null,
  evening: InspectionSessionRecord | null
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(185, 28, 28);
  doc.rect(0, 0, 210, 26, 'F');
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text(pdfSafeText('Sreeraj Lassi Bar - Outlet Inspection Report'), 14, 12);

  doc.setFontSize(9.5);
  doc.setTextColor(254, 226, 226);
  doc.text(pdfSafeText(`Shop Name: ${outletName}`), 14, 18.5);
  doc.text(
    pdfSafeText(`Inspection Date: ${formatReadableDate(inspectionDate)} (${inspectionDate})`),
    14,
    23.5
  );

  let currentY = 34;

  const getLastY = (fallback: number) => {
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    return lastTable?.finalY ?? fallback;
  };

  const renderBatch = (title: string, session: InspectionSessionRecord | null) => {
    if (currentY > 245) {
      doc.addPage();
      currentY = 16;
    }

    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(pdfSafeText(title), 14, currentY);
    currentY += 5;

    if (!session) {
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text('No submission recorded for this batch on this date.', 14, currentY);
      currentY += 9;
      return;
    }

    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    doc.text(
      pdfSafeText(
        `Supervisor: ${session.supervisorName}  |  Status: ${session.status.toUpperCase()}  |  Submitted: ${formatTimestamp(session.originalSubmittedAtIso)}`
      ),
      14,
      currentY
    );
    currentY += 4.5;
    doc.text(
      pdfSafeText(
        `Summary: ${session.summary.passCount} Pass, ${session.summary.failCount} Fail, ${session.summary.naCount} N/A  |  Equipment Issues: ${session.summary.equipmentIssuesCount}  |  Container Fails: ${session.summary.containerFailsCount}`
      ),
      14,
      currentY
    );
    currentY += 5;

    if (session.batchType === 'morning') {
      const absent = session.absentStaff || [];
      autoTable(doc, {
        startY: currentY,
        head: [['Morning Staff Attendance - Absent Name', 'Staff ID']],
        body:
          absent.length > 0
            ? absent.map((st) => [pdfSafeText(st.absentName), pdfSafeText(st.staffId)])
            : [['All staff present (0 absent)', 'N/A']],
        styles: { fontSize: 8, cellPadding: 2 },
        headStyles: { fillColor: [3, 105, 161], textColor: 255 },
        columnStyles: {
          0: { cellWidth: 122 },
          1: { cellWidth: 60 },
        },
        margin: { left: 14, right: 14 },
      });
      currentY = getLastY(currentY + 12) + 5;
    }

    autoTable(doc, {
      startY: currentY,
      head: [['#', 'Checklist Item', 'Status', 'Remarks / Photos']],
      body: session.checklistItems.map((it) => {
        const photos = getEvidences(it);
        const photoTag = photos.length > 0 ? ` [${photos.length} photo(s)]` : '';
        return [
          String(it.order),
          pdfSafeText(it.title),
          pdfSafeText(statusLabel(it.status)),
          pdfSafeText((it.remarks || '-') + photoTag),
        ];
      }),
      styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [2, 132, 199], textColor: 255 },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 86 },
        2: { cellWidth: 20 },
        3: { cellWidth: 66 },
      },
      margin: { left: 14, right: 14 },
    });

    currentY = getLastY(currentY + 20) + 7;

    if (session.editHistory && session.editHistory.length > 0) {
      if (currentY > 245) {
        doc.addPage();
        currentY = 16;
      }
      autoTable(doc, {
        startY: currentY,
        head: [['Edit Timestamp', 'Edited By', 'Reason', 'Changes']],
        body: session.editHistory.map((eh) => [
          pdfSafeText(formatTimestamp(eh.editedAtIso)),
          pdfSafeText(`${eh.editedByName} (${eh.editedByRole})`),
          pdfSafeText(eh.reason),
          pdfSafeText(eh.changesSummary.join('; ')),
        ]),
        styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
        headStyles: { fillColor: [71, 85, 105], textColor: 255 },
        margin: { left: 14, right: 14 },
      });
      currentY = getLastY(currentY + 12) + 8;
    }
  };

  renderBatch('Morning Opening Inspection (11:00 AM - 2:00 PM)', morning);
  renderBatch('Evening Closing Inspection (7:00 PM - Closing)', evening);

  // Equipment & Machinery Maintenance Issues
  const equipIssues = [
    ...(morning?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => [
        'Morning',
        pdfSafeText(a.name),
        pdfSafeText(statusLabel(a.status)),
        pdfSafeText(a.remarks || '-'),
      ]),
    ...(evening?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => [
        'Evening',
        pdfSafeText(a.name),
        pdfSafeText(statusLabel(a.status)),
        pdfSafeText(a.remarks || '-'),
      ]),
  ];

  if (currentY > 245) {
    doc.addPage();
    currentY = 16;
  }
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Equipment & Machinery Maintenance Issues', 14, currentY);
  currentY += 4;

  autoTable(doc, {
    startY: currentY,
    head: [['Batch', 'Appliance', 'Condition', 'Remarks']],
    body:
      equipIssues.length > 0
        ? equipIssues
        : [['-', 'No equipment issues reported', '-', '-']],
    styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
    headStyles: { fillColor: [217, 119, 6], textColor: 255 },
    margin: { left: 14, right: 14 },
  });
  currentY = getLastY(currentY + 15) + 8;

  // Checklist Fails & Food Storage Violations
  const violations = [
    ...(morning?.checklistItems || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Morning Checklist', pdfSafeText(`#${c.order} ${c.title}`), pdfSafeText(c.remarks || '-')]),
    ...(evening?.checklistItems || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Evening Checklist', pdfSafeText(`#${c.order} ${c.title}`), pdfSafeText(c.remarks || '-')]),
    ...(morning?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Morning Storage', pdfSafeText(c.name), pdfSafeText(c.remarks || '-')]),
    ...(evening?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Evening Storage', pdfSafeText(c.name), pdfSafeText(c.remarks || '-')]),
  ];

  if (currentY > 245) {
    doc.addPage();
    currentY = 16;
  }
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('Checklist Fails & Food Storage Violations', 14, currentY);
  currentY += 4;

  autoTable(doc, {
    startY: currentY,
    head: [['Source', 'Item / Container', 'Remarks']],
    body:
      violations.length > 0
        ? violations
        : [['-', 'Zero checklist fails or storage violations', '-']],
    styles: { fontSize: 8, cellPadding: 2, overflow: 'linebreak' },
    headStyles: { fillColor: [220, 38, 38], textColor: 255 },
    margin: { left: 14, right: 14 },
  });
  currentY = getLastY(currentY + 15) + 8;

  // Photographic Evidence Gallery (including all multi-photo fail attachments + per-photo remarks)
  const evidenceItems: { label: string; img: string; meta: string }[] = [];
  const collectEvidence = (batchLabel: string, session: InspectionSessionRecord | null) => {
    if (!session) return;
    if (session.selfiePhoto && session.selfiePhoto.startsWith('data:image/')) {
      evidenceItems.push({
        label: `${batchLabel} - Supervisor Selfie (${session.supervisorName})`,
        img: session.selfiePhoto,
        meta: `Captured: ${formatTimestamp(session.selfieCapturedAt)}`,
      });
    }
    session.checklistItems.forEach((it) => {
      const evs = getEvidences(it);
      evs.forEach((ev, idx) => {
        if (ev.photoUrl.startsWith('data:image/')) {
          evidenceItems.push({
            label: `${batchLabel} - #${it.order} ${it.title}${evs.length > 1 ? ` (Photo ${idx + 1})` : ''}`,
            img: ev.photoUrl,
            meta: ev.remark
              ? `Photo Remark: ${ev.remark}${it.remarks ? ` | Item: ${it.remarks}` : ''}`
              : it.remarks || 'Checklist photo evidence',
          });
        }
      });
    });
    session.appliances.forEach((ap) => {
      const evs = getEvidences(ap);
      evs.forEach((ev, idx) => {
        if (ev.photoUrl.startsWith('data:image/')) {
          evidenceItems.push({
            label: `${batchLabel} - ${ap.name}${evs.length > 1 ? ` (Photo ${idx + 1})` : ''}`,
            img: ev.photoUrl,
            meta: ev.remark
              ? `Photo Remark: ${ev.remark}${ap.remarks ? ` | Issue: ${ap.remarks}` : ''}`
              : ap.remarks || 'Equipment photo evidence',
          });
        }
      });
    });
  };
  collectEvidence('Morning', morning);
  collectEvidence('Evening', evening);

  if (evidenceItems.length > 0) {
    if (currentY > 235) {
      doc.addPage();
      currentY = 16;
    }
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(pdfSafeText(`Photographic Evidence Gallery (${evidenceItems.length})`), 14, currentY);
    currentY += 6;

    evidenceItems.slice(0, 36).forEach((ev) => {
      const titleLines = doc.splitTextToSize(pdfSafeText(ev.label), 142) as string[];
      const metaLines = doc.splitTextToSize(pdfSafeText(ev.meta), 142) as string[];
      const boxHeight = Math.max(30, 8 + titleLines.length * 4.5 + metaLines.length * 4);

      if (currentY + boxHeight > 282) {
        doc.addPage();
        currentY = 16;
      }

      doc.setDrawColor(226, 232, 240);
      doc.setFillColor(248, 250, 252);
      doc.roundedRect(14, currentY, 182, boxHeight, 2, 2, 'FD');

      try {
        if (ev.img.length <= 250000) {
          const fmt = detectPdfImageFormat(ev.img);
          doc.addImage(ev.img, fmt, 16, currentY + 2, 26, 26);
        }
      } catch {
        // Skip unreadable image frame cleanly
      }

      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(titleLines, 46, currentY + 7);
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      doc.text(metaLines, 46, currentY + 7 + titleLines.length * 4.5);

      currentY += boxHeight + 4;
    });
  }

  const safeShop = outletName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`srlb-${safeShop}-${inspectionDate}.pdf`);
}

export function exportAllShopsSummaryPdf(
  inspectionDate: string,
  outlets: Outlet[],
  sessions: InspectionSessionRecord[]
): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

  const sessionMap = new Map<
    string,
    { morning: InspectionSessionRecord | null; evening: InspectionSessionRecord | null }
  >();
  for (const s of sessions) {
    const pair = sessionMap.get(s.outletId) || { morning: null, evening: null };
    if (s.batchType === 'morning') pair.morning = s;
    else pair.evening = s;
    sessionMap.set(s.outletId, pair);
  }

  const totalMorning = sessions.filter((s) => s.batchType === 'morning').length;
  const totalEvening = sessions.filter((s) => s.batchType === 'evening').length;
  const totalAbsent = sessions
    .filter((s) => s.batchType === 'morning')
    .reduce((sum, s) => sum + (s.absentStaff?.length || 0), 0);
  const totalFlags = sessions.reduce(
    (sum, s) =>
      sum +
      (s.summary?.failCount || 0) +
      (s.summary?.equipmentIssuesCount || 0) +
      (s.summary?.containerFailsCount || 0),
    0
  );

  doc.setFillColor(185, 28, 28);
  doc.rect(0, 0, 297, 25, 'F');
  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text('Sreeraj Lassi Bar - Consolidated All-Outlets Daily Inspection Report', 14, 11);
  doc.setFontSize(9.5);
  doc.setTextColor(254, 226, 226);
  doc.text(
    pdfSafeText(
      `Date: ${formatReadableDate(inspectionDate)} (${inspectionDate})  |  Outlets: ${outlets.length}  |  Morning: ${totalMorning}/${outlets.length}  |  Evening: ${totalEvening}/${outlets.length}  |  Absent Staff: ${totalAbsent}  |  Total Flags: ${totalFlags}`
    ),
    14,
    19
  );

  const summaryRows = outlets.map((outlet) => {
    const pair = sessionMap.get(outlet.id) || { morning: null, evening: null };
    const formatBatch = (s: InspectionSessionRecord | null) => {
      if (!s) return 'Pending';
      return `${s.supervisorName} (${s.summary.passCount}P / ${s.summary.failCount}F)`;
    };
    const absentText = pair.morning
      ? (pair.morning.absentStaff || []).length > 0
        ? (pair.morning.absentStaff || [])
            .map((st) => `${st.absentName} (${st.staffId})`)
            .join(', ')
        : 'All Present'
      : '-';

    const flags =
      (pair.morning?.summary?.failCount || 0) +
      (pair.morning?.summary?.equipmentIssuesCount || 0) +
      (pair.morning?.summary?.containerFailsCount || 0) +
      (pair.evening?.summary?.failCount || 0) +
      (pair.evening?.summary?.equipmentIssuesCount || 0) +
      (pair.evening?.summary?.containerFailsCount || 0);

    const keyFails: string[] = [];
    const pushFails = (tag: string, s: InspectionSessionRecord | null) => {
      if (!s) return;
      s.checklistItems
        .filter((it) => it.status === 'fail')
        .forEach((it) => keyFails.push(`[${tag}] #${it.order}: ${it.remarks || it.title}`));
      s.appliances
        .filter((ap) => ap.status === 'not_working' || ap.status === 'maintenance')
        .forEach((ap) => keyFails.push(`[${tag}] ${ap.name}: ${ap.remarks || statusLabel(ap.status)}`));
      s.containers
        .filter((cn) => cn.status === 'fail')
        .forEach((cn) => keyFails.push(`[${tag}] ${cn.name}: ${cn.remarks || 'Fail'}`));
    };
    pushFails('AM', pair.morning);
    pushFails('PM', pair.evening);

    return [
      String(outlet.number),
      pdfSafeText(outlet.name),
      pdfSafeText(formatBatch(pair.morning)),
      pdfSafeText(absentText),
      pdfSafeText(formatBatch(pair.evening)),
      String(flags),
      pdfSafeText(keyFails.length > 0 ? keyFails.slice(0, 4).join('; ') : 'None'),
    ];
  });

  autoTable(doc, {
    startY: 31,
    head: [['#', 'Outlet Name', 'Morning Opening', 'Morning Absent Staff', 'Evening Closing', 'Flags', 'Key Fails / Issues']],
    body: summaryRows,
    styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
    headStyles: { fillColor: [185, 28, 28], textColor: 255 },
    columnStyles: {
      0: { cellWidth: 10 },
      1: { cellWidth: 46 },
      2: { cellWidth: 44 },
      3: { cellWidth: 44 },
      4: { cellWidth: 44 },
      5: { cellWidth: 14 },
      6: { cellWidth: 67 },
    },
    margin: { left: 14, right: 14 },
  });

  const lastY =
    ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 8;

  // Detailed Fails / Issues across all outlets
  const detailRows: string[][] = [];
  outlets.forEach((outlet) => {
    const pair = sessionMap.get(outlet.id);
    if (!pair) return;
    (['morning', 'evening'] as const).forEach((batchKey) => {
      const s = pair[batchKey];
      if (!s) return;
      const batchName = batchKey === 'morning' ? 'Morning' : 'Evening';
      s.checklistItems
        .filter((it) => it.status === 'fail')
        .forEach((it) => {
          const evs = getEvidences(it);
          const photoNotes = evs
            .map((e, i) => (e.remark ? `P${i + 1}: ${e.remark}` : `P${i + 1}`))
            .join(' | ');
          detailRows.push([
            pdfSafeText(outlet.name),
            batchName,
            'Checklist Fail',
            pdfSafeText(`#${it.order} ${it.title}`),
            pdfSafeText([it.remarks || '-', photoNotes].filter(Boolean).join(' ')),
          ]);
        });
      s.appliances
        .filter((ap) => ap.status === 'not_working' || ap.status === 'maintenance')
        .forEach((ap) => {
          const evs = getEvidences(ap);
          const photoNotes = evs
            .map((e, i) => (e.remark ? `P${i + 1}: ${e.remark}` : `P${i + 1}`))
            .join(' | ');
          detailRows.push([
            pdfSafeText(outlet.name),
            batchName,
            pdfSafeText(statusLabel(ap.status)),
            pdfSafeText(ap.name),
            pdfSafeText([ap.remarks || '-', photoNotes].filter(Boolean).join(' ')),
          ]);
        });
      s.containers
        .filter((cn) => cn.status === 'fail')
        .forEach((cn) => {
          detailRows.push([
            pdfSafeText(outlet.name),
            batchName,
            'Container Fail',
            pdfSafeText(cn.name),
            pdfSafeText(cn.remarks || '-'),
          ]);
        });
    });
  });

  if (detailRows.length > 0) {
    let startY = lastY;
    if (startY > 170) {
      doc.addPage();
      startY = 16;
    }
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text('Detailed Issues & Multi-Photo Remarks Across All Outlets', 14, startY);
    autoTable(doc, {
      startY: startY + 4,
      head: [['Outlet', 'Batch', 'Type', 'Item / Appliance', 'Remarks & Photo Notes']],
      body: detailRows,
      styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [51, 65, 85], textColor: 255 },
      margin: { left: 14, right: 14 },
    });
  }

  doc.save(`srlb-all-outlets-report-${inspectionDate}.pdf`);
}
