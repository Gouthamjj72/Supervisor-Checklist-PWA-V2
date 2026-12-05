import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { InspectionSessionRecord } from '../types/audit';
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

export function buildWhatsAppSummaryText(
  outletName: string,
  inspectionDate: string,
  morning: InspectionSessionRecord | null,
  evening: InspectionSessionRecord | null
): string {
  const lines: string[] = [
    `*Sreeraj Lassi Bar — Outlet Inspection Report*`,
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
    const fails = session.checklistItems.filter((i) => i.status === 'fail');
    if (fails.length > 0) {
      lines.push(`Checklist Fails:`);
      fails.forEach((f) => {
        lines.push(`- #${f.order} ${f.title}: ${f.remarks || 'No remarks'}`);
      });
    }
    const appIssues = session.appliances.filter(
      (a) => a.status === 'not_working' || a.status === 'maintenance'
    );
    if (appIssues.length > 0) {
      lines.push(`Equipment Issues:`);
      appIssues.forEach((a) => {
        lines.push(`- ${a.name} (${statusLabel(a.status)}): ${a.remarks || 'No remarks'}`);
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
    ['SRLB Outlet Checklist — Single-Shop Audit Report'],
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
    session.checklistItems.forEach((item) => {
      rows.push([
        label,
        String(item.order),
        item.title,
        item.category,
        statusLabel(item.status),
        item.remarks || '',
        session.supervisorName,
        formatTimestamp(session.originalSubmittedAtIso),
      ]);
    });
    session.appliances
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .forEach((app) => {
        rows.push([
          `${label} (Equipment Issue)`,
          '-',
          app.name,
          'Equipment & Machinery',
          statusLabel(app.status),
          app.remarks || '',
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

  doc.setFontSize(16);
  doc.setTextColor(15, 23, 42);
  doc.text('Sreeraj Lassi Bar — Outlet Inspection Report', 14, 16);

  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(`Shop Name: ${outletName}`, 14, 23);
  doc.text(`Inspection Date: ${formatReadableDate(inspectionDate)} (${inspectionDate})`, 14, 28);

  let currentY = 34;

  const renderBatch = (title: string, session: InspectionSessionRecord | null) => {
    if (currentY > 250) {
      doc.addPage();
      currentY = 16;
    }

    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(title, 14, currentY);
    currentY += 5;

    if (!session) {
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text('No submission recorded for this batch on this date.', 14, currentY);
      currentY += 8;
      return;
    }

    doc.setFontSize(9);
    doc.setTextColor(51, 65, 85);
    doc.text(
      `Supervisor: ${session.supervisorName}  |  Status: ${session.status.toUpperCase()}  |  Original Submitted: ${formatTimestamp(session.originalSubmittedAtIso)}`,
      14,
      currentY
    );
    currentY += 4.5;
    doc.text(
      `Summary: ${session.summary.passCount} Pass, ${session.summary.failCount} Fail, ${session.summary.naCount} N/A  |  Equipment Issues: ${session.summary.equipmentIssuesCount}  |  Container Fails: ${session.summary.containerFailsCount}`,
      14,
      currentY
    );
    currentY += 4;

    autoTable(doc, {
      startY: currentY,
      head: [['#', 'Checklist Item', 'Status', 'Remarks']],
      body: session.checklistItems.map((it) => [
        String(it.order),
        it.title,
        statusLabel(it.status),
        it.remarks || '—',
      ]),
      styles: { fontSize: 8, cellPadding: 2 },
      headStyles: { fillColor: [2, 132, 199], textColor: 255 },
      columnStyles: {
        0: { cellWidth: 10 },
        1: { cellWidth: 88 },
        2: { cellWidth: 20 },
        3: { cellWidth: 64 },
      },
      margin: { left: 14, right: 14 },
    });

    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    currentY = (lastTable?.finalY ?? currentY + 20) + 8;

    if (session.editHistory && session.editHistory.length > 0) {
      if (currentY > 245) {
        doc.addPage();
        currentY = 16;
      }
      autoTable(doc, {
        startY: currentY,
        head: [['Edit Timestamp', 'Edited By', 'Reason', 'Changes']],
        body: session.editHistory.map((eh) => [
          formatTimestamp(eh.editedAtIso),
          `${eh.editedByName} (${eh.editedByRole})`,
          eh.reason,
          eh.changesSummary.join('; '),
        ]),
        styles: { fontSize: 7.5, cellPadding: 2 },
        headStyles: { fillColor: [71, 85, 105], textColor: 255 },
        margin: { left: 14, right: 14 },
      });
      currentY =
        ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ??
          currentY + 12) + 8;
    }
  };

  renderBatch('Morning Opening Inspection (11:00 AM – 2:00 PM)', morning);
  renderBatch('Evening Closing Inspection (7:00 PM – Closing)', evening);

  // Equipment & Machinery Maintenance Issues
  const equipIssues = [
    ...(morning?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => ['Morning', a.name, statusLabel(a.status), a.remarks || '—']),
    ...(evening?.appliances || [])
      .filter((a) => a.status === 'not_working' || a.status === 'maintenance')
      .map((a) => ['Evening', a.name, statusLabel(a.status), a.remarks || '—']),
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
        : [['—', 'No equipment issues reported', '—', '—']],
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [217, 119, 6], textColor: 255 },
    margin: { left: 14, right: 14 },
  });
  currentY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 15) + 8;

  // Checklist Fails & Food Storage Violations
  const violations = [
    ...(morning?.checklistItems || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Morning Checklist', `#${c.order} ${c.title}`, c.remarks || '—']),
    ...(evening?.checklistItems || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Evening Checklist', `#${c.order} ${c.title}`, c.remarks || '—']),
    ...(morning?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Morning Storage', c.name, c.remarks || '—']),
    ...(evening?.containers || [])
      .filter((c) => c.status === 'fail')
      .map((c) => ['Evening Storage', c.name, c.remarks || '—']),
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
        : [['—', 'Zero checklist fails or storage violations', '—']],
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [220, 38, 38], textColor: 255 },
    margin: { left: 14, right: 14 },
  });
  currentY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? currentY + 15) + 8;

  // Photographic Evidence Gallery (safely capped & compressed thumbnails + metadata)
  const evidenceItems: { label: string; img: string; meta: string }[] = [];
  const collectEvidence = (batchLabel: string, session: InspectionSessionRecord | null) => {
    if (!session) return;
    if (session.selfiePhoto && session.selfiePhoto.startsWith('data:image/jpeg')) {
      evidenceItems.push({
        label: `${batchLabel} — Supervisor Selfie`,
        img: session.selfiePhoto,
        meta: `Captured: ${formatTimestamp(session.selfieCapturedAt)}`,
      });
    }
    session.checklistItems.forEach((it) => {
      if (it.photoThumbnail && it.photoThumbnail.startsWith('data:image/jpeg')) {
        evidenceItems.push({
          label: `${batchLabel} — #${it.order} ${it.title}`,
          img: it.photoThumbnail,
          meta: it.remarks || 'Checklist photo evidence',
        });
      }
    });
    session.appliances.forEach((ap) => {
      if (ap.photoThumbnail && ap.photoThumbnail.startsWith('data:image/jpeg')) {
        evidenceItems.push({
          label: `${batchLabel} — ${ap.name}`,
          img: ap.photoThumbnail,
          meta: ap.remarks || 'Equipment photo evidence',
        });
      }
    });
  };
  collectEvidence('Morning', morning);
  collectEvidence('Evening', evening);

  if (evidenceItems.length > 0) {
    if (currentY > 220) {
      doc.addPage();
      currentY = 16;
    }
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`Photographic Evidence Gallery (${evidenceItems.length})`, 14, currentY);
    currentY += 6;

    // Limit embedded thumbnails to 12 to keep PDF lightweight and crash-free
    evidenceItems.slice(0, 12).forEach((ev) => {
      if (currentY > 250) {
        doc.addPage();
        currentY = 16;
      }
      try {
        if (ev.img.length <= 180000) {
          doc.addImage(ev.img, 'JPEG', 14, currentY, 26, 26);
        }
      } catch {
        // Fallback to metadata text only if an image frame cannot be decoded
      }
      doc.setFontSize(9);
      doc.setTextColor(15, 23, 42);
      doc.text(ev.label.slice(0, 85), 44, currentY + 6);
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(ev.meta.slice(0, 95), 44, currentY + 12);
      currentY += 30;
    });
  }

  const safeShop = outletName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  doc.save(`srlb-${safeShop}-${inspectionDate}.pdf`);
}
