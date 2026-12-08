import {
  AbsentStaffEntry,
  ApplianceEntry,
  ChecklistItemEntry,
  ContainerEntry,
  InspectionSessionRecord,
  SessionSummary,
} from '../types/audit';

export function computeSessionSummary(
  checklistItems: ChecklistItemEntry[],
  appliances: ApplianceEntry[],
  containers: ContainerEntry[]
): SessionSummary {
  return {
    totalItems: checklistItems.length,
    passCount: checklistItems.filter((i) => i.status === 'pass').length,
    failCount: checklistItems.filter((i) => i.status === 'fail').length,
    naCount: checklistItems.filter((i) => i.status === 'na').length,
    equipmentTotal: appliances.length,
    equipmentIssuesCount: appliances.filter(
      (a) => a.status === 'not_working' || a.status === 'maintenance'
    ).length,
    containersTotal: containers.length,
    containerFailsCount: containers.filter((c) => c.status === 'fail').length,
  };
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'pass':
      return 'Pass';
    case 'fail':
      return 'Fail';
    case 'na':
      return 'N/A';
    case 'working':
      return 'Working';
    case 'not_working':
      return 'Not Working';
    case 'maintenance':
      return 'Maintenance';
    case 'not_available':
      return 'Not Available';
    default:
      return status;
  }
}

export function computeEditChangesSummary(
  prevSession: InspectionSessionRecord,
  nextChecklist: ChecklistItemEntry[],
  nextAppliances: ApplianceEntry[],
  nextContainers: ContainerEntry[],
  nextSelfiePhoto?: string,
  nextAbsentStaff?: AbsentStaffEntry[]
): string[] {
  const changes: string[] = [];

  for (const nextItem of nextChecklist) {
    const prevItem = prevSession.checklistItems.find(
      (i) => i.order === nextItem.order
    );
    if (!prevItem) continue;
    const statusChanged = prevItem.status !== nextItem.status;
    const remarksChanged =
      (prevItem.remarks || '').trim() !== (nextItem.remarks || '').trim();
    const prevPhotos = prevItem.photoEvidences?.length || (prevItem.photoThumbnail ? 1 : 0);
    const nextPhotos = nextItem.photoEvidences?.length || (nextItem.photoThumbnail ? 1 : 0);
    const photoChanged =
      prevPhotos !== nextPhotos ||
      JSON.stringify(prevItem.photoEvidences || []) !==
        JSON.stringify(nextItem.photoEvidences || []) ||
      (prevItem.photoThumbnail || '') !== (nextItem.photoThumbnail || '');

    if (statusChanged || remarksChanged || photoChanged) {
      const parts: string[] = [];
      if (statusChanged) {
        parts.push(
          `${formatStatusLabel(prevItem.status)} -> ${formatStatusLabel(nextItem.status)}`
        );
      }
      if (remarksChanged && nextItem.remarks.trim()) {
        parts.push(`Remarks: "${nextItem.remarks.trim().slice(0, 70)}"`);
      } else if (remarksChanged && !nextItem.remarks.trim()) {
        parts.push('Remarks cleared');
      }
      if (photoChanged) {
        parts.push(`Fail photos updated (${nextPhotos})`);
      }
      changes.push(`#${nextItem.order} ${nextItem.title}: ${parts.join(' · ')}`);
    }
  }

  for (const nextApp of nextAppliances) {
    const prevApp = prevSession.appliances.find((a) => a.id === nextApp.id);
    if (!prevApp) {
      changes.push(`Appliance added: ${nextApp.name} (${formatStatusLabel(nextApp.status)})`);
      continue;
    }
    const statusChanged = prevApp.status !== nextApp.status;
    const remarksChanged =
      (prevApp.remarks || '').trim() !== (nextApp.remarks || '').trim();
    const photosChanged =
      JSON.stringify(prevApp.photoEvidences || []) !==
        JSON.stringify(nextApp.photoEvidences || []) ||
      (prevApp.photoThumbnail || '') !== (nextApp.photoThumbnail || '');
    if (statusChanged || remarksChanged || photosChanged) {
      const detail = statusChanged
        ? `${formatStatusLabel(prevApp.status)} -> ${formatStatusLabel(nextApp.status)}`
        : photosChanged
        ? 'Equipment photos updated'
        : 'Remarks updated';
      changes.push(`Appliance ${nextApp.name}: ${detail}`);
    }
  }

  for (const nextCont of nextContainers) {
    const prevCont = prevSession.containers.find((c) => c.id === nextCont.id);
    if (!prevCont) {
      changes.push(`Container added: ${nextCont.name} (${formatStatusLabel(nextCont.status)})`);
      continue;
    }
    const statusChanged = prevCont.status !== nextCont.status;
    const remarksChanged =
      (prevCont.remarks || '').trim() !== (nextCont.remarks || '').trim();
    if (statusChanged || remarksChanged) {
      const detail = statusChanged
        ? `${formatStatusLabel(prevCont.status)} -> ${formatStatusLabel(nextCont.status)}`
        : 'Remarks updated';
      changes.push(`Container ${nextCont.name}: ${detail}`);
    }
  }

  if (nextAbsentStaff !== undefined) {
    const prevList = prevSession.absentStaff || [];
    if (JSON.stringify(prevList) !== JSON.stringify(nextAbsentStaff)) {
      changes.push(
        `Morning absent staff updated (${prevList.length} -> ${nextAbsentStaff.length})`
      );
    }
  }

  if (nextSelfiePhoto && nextSelfiePhoto !== prevSession.selfiePhoto) {
    changes.push('Supervisor selfie updated');
  }

  if (changes.length === 0) {
    changes.push('Report reviewed and re-saved');
  }

  return changes.slice(0, 40);
}
