import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FACTORY_DEPARTMENTS } from '../data/factoryChecklists';
import {
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
} from '../types/audit';
import { formatReadableDate, formatTimestamp } from './imageCompress';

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

function statusDisplay(status: string): string {
  if (status === 'pass') return 'GREEN - Passed';
  if (status === 'fail') return 'RED - Failed';
  if (status === 'na') return 'GREY - Not Applicable';
  return 'YELLOW - Pending';
}

export function exportFactoryAuditCsv(
  auditDate: string,
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
  finalAudit: FactoryFinalAuditRecord | null
): void {
  const escape = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };

  const rows: string[][] = [
    ['Sreeraj Lassi Bar - Factory Daily Inspection & Audit Report'],
    ['Audit Date', auditDate],
    ['Final Audit Status', finalAudit?.auditResult || 'PENDING'],
    ['Audit Manager', finalAudit?.auditManagerName || 'Pending Verification'],
    ['Selfie Verified', finalAudit?.selfiePhoto ? 'YES' : 'NO'],
    ['Final Remarks', finalAudit?.finalAuditRemarks || '-'],
    [],
    [
      'Dept Code',
      'Department',
      'Point #',
      'Inspection Checkpoint',
      'Critical Food Safety',
      'Status',
      'Photos Count',
      'Remarks',
      'Corrective Action',
      'Corrective Verified',
      'Checked By',
      'Timestamp',
    ],
  ];

  FACTORY_DEPARTMENTS.forEach((dept) => {
    const sub = submissions[dept.id];
    if (!sub) {
      dept.items.forEach((tpl) => {
        rows.push([
          dept.code,
          dept.name,
          String(tpl.order),
          tpl.title,
          tpl.isCriticalFoodSafety ? 'YES' : 'NO',
          'YELLOW - Pending',
          '0',
          '-',
          '-',
          'NO',
          '-',
          '-',
        ]);
      });
      return;
    }

    sub.items.forEach((it) => {
      rows.push([
        dept.code,
        dept.name,
        String(it.order),
        it.title,
        it.isCriticalFoodSafety ? 'YES' : 'NO',
        statusDisplay(it.status),
        String(it.photoEvidences?.length || 0),
        it.remarks || '-',
        it.correctiveAction || '-',
        it.correctiveVerified ? 'YES' : 'NO',
        it.checkedByName || sub.employeeName,
        formatTimestamp(it.checkedAtIso || sub.submittedAtIso),
      ]);
    });
  });

  const csvContent = '\uFEFF' + rows.map((r) => r.map(escape).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `srlb-factory-audit-${auditDate}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportFactoryAuditPdf(
  auditDate: string,
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
  finalAudit: FactoryFinalAuditRecord | null
): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  doc.setFillColor(185, 28, 28);
  doc.rect(0, 0, 210, 27, 'F');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text('Sreeraj Lassi Bar - Factory Inspection & Audit Report', 14, 11);

  doc.setFontSize(9);
  doc.setTextColor(254, 226, 226);
  doc.text(
    pdfSafeText(
      `Audit Date: ${formatReadableDate(auditDate)} (${auditDate})  |  Final Status: ${
        finalAudit?.auditResult || 'PENDING'
      }`
    ),
    14,
    18
  );
  doc.text(
    pdfSafeText(
      `Audit Manager: ${finalAudit?.auditManagerName || 'Pending'}  |  Live Selfie: ${
        finalAudit?.selfiePhoto ? 'Verified' : 'Pending'
      }`
    ),
    14,
    23.5
  );

  let currentY = 34;

  const getLastY = (fallback: number) => {
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    return lastTable?.finalY ?? fallback;
  };

  if (finalAudit) {
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(
      pdfSafeText(
        `Final Audit Remarks: ${finalAudit.finalAuditRemarks}`
      ),
      14,
      currentY
    );
    currentY += 6;
  }

  FACTORY_DEPARTMENTS.forEach((dept) => {
    const sub = submissions[dept.id];
    if (currentY > 235) {
      doc.addPage();
      currentY = 16;
    }

    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(
      pdfSafeText(
        `${dept.code}. ${dept.name} (${
          sub ? `Submitted by ${sub.employeeName}` : 'Pending Submission'
        })`
      ),
      14,
      currentY
    );
    currentY += 4;

    const body = sub
      ? sub.items.map((it) => [
          String(it.order),
          pdfSafeText(it.title + (it.isCriticalFoodSafety ? ' [CRITICAL]' : '')),
          pdfSafeText(statusDisplay(it.status)),
          String(it.photoEvidences?.length || 0),
          pdfSafeText(
            [
              it.remarks ? `Remarks: ${it.remarks}` : '',
              it.correctiveAction ? `Action: ${it.correctiveAction}` : '',
              it.status === 'fail'
                ? it.correctiveVerified
                  ? '[Verified OK]'
                  : '[Pending Action]'
                : '',
            ]
              .filter(Boolean)
              .join(' | ') || '-'
          ),
        ])
      : dept.items.map((tpl) => [
          String(tpl.order),
          pdfSafeText(tpl.title),
          'YELLOW - Pending',
          '0',
          '-',
        ]);

    autoTable(doc, {
      startY: currentY,
      head: [['#', 'Checkpoint', 'Status', 'Photos', 'Remarks & Corrective Action']],
      body,
      styles: { fontSize: 7.5, cellPadding: 2, overflow: 'linebreak' },
      headStyles: { fillColor: [30, 41, 59], textColor: 255 },
      columnStyles: {
        0: { cellWidth: 8 },
        1: { cellWidth: 68 },
        2: { cellWidth: 32 },
        3: { cellWidth: 14 },
        4: { cellWidth: 60 },
      },
      margin: { left: 14, right: 14 },
    });

    currentY = getLastY(currentY + 20) + 7;
  });

  if (finalAudit?.selfiePhoto && finalAudit.selfiePhoto.startsWith('data:image/')) {
    if (currentY > 235) {
      doc.addPage();
      currentY = 16;
    }
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(
      pdfSafeText(
        `Audit Manager Live Selfie (${finalAudit.auditManagerName} - ${formatTimestamp(
          finalAudit.selfieCapturedAtIso
        )})`
      ),
      14,
      currentY
    );
    try {
      doc.addImage(finalAudit.selfiePhoto, 'JPEG', 14, currentY + 3, 32, 32);
    } catch {
      // ignore invalid frame
    }
  }

  doc.save(`srlb-factory-audit-${auditDate}.pdf`);
}
