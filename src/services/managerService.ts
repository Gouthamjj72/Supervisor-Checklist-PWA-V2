import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  EditHistoryEntry,
  InspectionSessionRecord,
  IssueTargetKind,
  ManagerWorkResolution,
  OutletOpenIssues,
  PhotoEvidence,
  ShopComplaintRecord,
} from '../types/audit';
import { computeSessionSummary } from '../utils/sessionDiff';
import {
  auth,
  db,
  handleFirestoreError,
  isQuotaExceededError,
  isTransientOfflineError,
  OperationType,
  reportQuotaExceeded,
} from './firebase';
import {
  getAllLocalManagerResolutions,
  getAllLocalOpenIssues,
  getAllLocalSessionsByOutlet,
  getAllLocalShopComplaints,
  getCachedOpenIssues,
  getLocalManagerResolutionsByOutlet,
  getLocalShopComplaintsByOutlet,
  queueSessionForSync,
  saveCachedOpenIssues,
  saveLocalManagerResolution,
  saveLocalSession,
  saveLocalShopComplaint,
} from './offlineDb';

function tsToIso(val: unknown, fallback: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return fallback;
}

function getCutoffDateString(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function cleanPhotoEvidences(list?: PhotoEvidence[]): PhotoEvidence[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (ev) =>
        ev &&
        typeof ev.photoUrl === 'string' &&
        ev.photoUrl.startsWith('data:image/')
    )
    .slice(0, 6)
    .map((ev, idx) => ({
      id: String(ev.id || `mgr-ph-${idx + 1}`),
      photoUrl: ev.photoUrl,
      remark: String(ev.remark || '').slice(0, 200),
    }));
}

function mapDocToSession(id: string, data: Record<string, unknown>): InspectionSessionRecord {
  const originalIso = String(data.originalSubmittedAtIso || new Date().toISOString());
  return {
    id,
    inspectionDate: String(data.inspectionDate || ''),
    outletId: String(data.outletId || ''),
    outletName: String(data.outletName || ''),
    batchType: data.batchType === 'evening' ? 'evening' : 'morning',
    supervisorUid: String(data.supervisorUid || ''),
    supervisorName: String(data.supervisorName || ''),
    supervisorEmail: String(data.supervisorEmail || ''),
    status: data.status === 'reopened' ? 'reopened' : 'locked',
    originalSubmittedAtIso: originalIso,
    updatedAtIso: tsToIso(data.updatedAt, originalIso),
    checklistItems: Array.isArray(data.checklistItems) ? data.checklistItems : [],
    appliances: Array.isArray(data.appliances) ? data.appliances : [],
    containers: Array.isArray(data.containers) ? data.containers : [],
    absentStaff: Array.isArray(data.absentStaff) ? data.absentStaff : [],
    selfiePhoto: String(data.selfiePhoto || ''),
    selfieCapturedAt: String(data.selfieCapturedAt || ''),
    supervisorApproved: Boolean(data.supervisorApproved),
    summary: (data.summary as InspectionSessionRecord['summary']) || {
      totalItems: 0,
      passCount: 0,
      failCount: 0,
      naCount: 0,
      equipmentTotal: 0,
      equipmentIssuesCount: 0,
      containersTotal: 0,
      containerFailsCount: 0,
    },
    reopenHistory: Array.isArray(data.reopenHistory) ? data.reopenHistory : [],
    editHistory: Array.isArray(data.editHistory) ? data.editHistory : [],
    syncStatus: 'synced',
  };
}

function mapDocToResolution(
  id: string,
  data: Record<string, unknown>
): ManagerWorkResolution {
  const resolvedIso = String(data.resolvedAtIso || new Date().toISOString());
  return {
    id,
    outletId: String(data.outletId || ''),
    outletName: String(data.outletName || ''),
    issueKind: (data.issueKind as IssueTargetKind) || 'checklist',
    issueTitle: String(data.issueTitle || ''),
    originalFailDetails: String(data.originalFailDetails || ''),
    reportedDate: String(data.reportedDate || ''),
    workDoneSummary: String(data.workDoneSummary || ''),
    managerNotes: String(data.managerNotes || ''),
    photoEvidences: Array.isArray(data.photoEvidences)
      ? (data.photoEvidences as PhotoEvidence[])
      : [],
    managerUid: String(data.managerUid || ''),
    managerName: String(data.managerName || ''),
    managerEmail: String(data.managerEmail || ''),
    resolvedAtIso: resolvedIso,
    syncStatus: 'synced',
  };
}

function mapDocToComplaint(
  id: string,
  data: Record<string, unknown>
): ShopComplaintRecord {
  const createdIso = String(data.createdAtIso || new Date().toISOString());
  return {
    id,
    outletId: String(data.outletId || ''),
    outletName: String(data.outletName || ''),
    title: String(data.title || ''),
    category: String(data.category || ''),
    remarks: String(data.remarks || ''),
    photoEvidences: Array.isArray(data.photoEvidences)
      ? (data.photoEvidences as PhotoEvidence[])
      : [],
    status: data.status === 'work_done' ? 'work_done' : 'open',
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || ''),
    createdByEmail: String(data.createdByEmail || ''),
    createdAtIso: createdIso,
    workDoneNotes: String(data.workDoneNotes || ''),
    workDonePhotos: Array.isArray(data.workDonePhotos)
      ? (data.workDonePhotos as PhotoEvidence[])
      : [],
    resolvedByName: data.resolvedByName ? String(data.resolvedByName) : undefined,
    resolvedAtIso: data.resolvedAtIso ? String(data.resolvedAtIso) : undefined,
    syncStatus: 'synced',
  };
}

export async function loadOutletSessionsForManager(
  outletId: string
): Promise<InspectionSessionRecord[]> {
  let localRows: InspectionSessionRecord[] = [];
  try {
    localRows = await getAllLocalSessionsByOutlet(outletId);
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const recentCutoff = getCutoffDateString(21);
      const q = query(
        collection(db, 'inspection_sessions'),
        where('outletId', '==', outletId),
        limit(40)
      );
      const snap = await getDocs(q);
      const remote = snap.docs
        .map((d) => mapDocToSession(d.id, d.data()))
        .filter((s) => s.inspectionDate >= recentCutoff);
      for (const s of remote) {
        await saveLocalSession(s);
      }
      const map = new Map<string, InspectionSessionRecord>();
      localRows.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => map.set(r.id, r));
      return Array.from(map.values()).sort(
        (a, b) =>
          b.inspectionDate.localeCompare(a.inspectionDate) ||
          b.batchType.localeCompare(a.batchType)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not load sessions for manager; using local cache:', error);
      }
    }
  }

  return localRows;
}

export async function loadManagerResolutions(
  outletId: string
): Promise<ManagerWorkResolution[]> {
  let localRows: ManagerWorkResolution[] = [];
  try {
    localRows = await getLocalManagerResolutionsByOutlet(outletId);
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'manager_resolutions'),
        where('outletId', '==', outletId),
        limit(40)
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToResolution(d.id, d.data()));
      for (const r of remote) {
        await saveLocalManagerResolution(r);
      }
      const map = new Map<string, ManagerWorkResolution>();
      localRows.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => map.set(r.id, r));
      return Array.from(map.values()).sort((a, b) =>
        b.resolvedAtIso.localeCompare(a.resolvedAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not fetch manager resolutions:', error);
      }
    }
  }

  return localRows;
}

export async function loadShopComplaints(
  outletId: string
): Promise<ShopComplaintRecord[]> {
  let localRows: ShopComplaintRecord[] = [];
  try {
    localRows = await getLocalShopComplaintsByOutlet(outletId);
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'shop_complaints'),
        where('outletId', '==', outletId),
        limit(40)
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToComplaint(d.id, d.data()));
      for (const c of remote) {
        await saveLocalShopComplaint(c);
      }
      const map = new Map<string, ShopComplaintRecord>();
      localRows.forEach((c) => map.set(c.id, c));
      remote.forEach((c) => map.set(c.id, c));
      return Array.from(map.values()).sort((a, b) =>
        b.createdAtIso.localeCompare(a.createdAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not fetch shop complaints:', error);
      }
    }
  }

  return localRows;
}

export async function resolveOutletIssueAsWorkDone(params: {
  outletId: string;
  outletName: string;
  issueKind: IssueTargetKind;
  issueTitle: string;
  originalFailDetails: string;
  reportedDate: string;
  managerNotes: string;
  photoEvidences: PhotoEvidence[];
  managerName: string;
  managerEmail: string;
  matchingSessions: InspectionSessionRecord[];
}): Promise<{
  resolution: ManagerWorkResolution;
  updatedSessions: InspectionSessionRecord[];
}> {
  const {
    outletId,
    outletName,
    issueKind,
    issueTitle,
    originalFailDetails,
    reportedDate,
    managerNotes,
    photoEvidences,
    managerName,
    managerEmail,
    matchingSessions,
  } = params;

  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to mark issues as Work Done.');
  }

  const cleanDetails = (originalFailDetails || issueTitle).trim().slice(0, 320);
  const workDoneSummary = `Work done of (${cleanDetails})`;
  const workDoneNotesSuffix = managerNotes.trim()
    ? `${workDoneSummary} - ${managerNotes.trim()}`
    : workDoneSummary;
  const nowIso = new Date().toISOString();
  const cleanPhotos = cleanPhotoEvidences(photoEvidences);
  const resId = `res-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const resolution: ManagerWorkResolution = {
    id: resId,
    outletId,
    outletName,
    issueKind,
    issueTitle: issueTitle.slice(0, 200),
    originalFailDetails: cleanDetails,
    reportedDate: reportedDate.slice(0, 20),
    workDoneSummary: workDoneSummary.slice(0, 700),
    managerNotes: managerNotes.trim().slice(0, 600),
    photoEvidences: cleanPhotos,
    managerUid: auth.currentUser.uid,
    managerName: managerName.trim() || 'Manager',
    managerEmail: managerEmail || auth.currentUser.email || '',
    resolvedAtIso: nowIso,
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalManagerResolution(resolution);

  // 1) Write permanent manager resolution log
  if (navigator.onLine) {
    const resPath = `manager_resolutions/${resId}`;
    try {
      await setDoc(doc(db, 'manager_resolutions', resId), {
        id: resolution.id,
        outletId: resolution.outletId,
        outletName: resolution.outletName,
        issueKind: resolution.issueKind,
        issueTitle: resolution.issueTitle,
        originalFailDetails: resolution.originalFailDetails,
        reportedDate: resolution.reportedDate,
        workDoneSummary: resolution.workDoneSummary,
        managerNotes: resolution.managerNotes,
        photoEvidences: resolution.photoEvidences,
        managerUid: resolution.managerUid,
        managerName: resolution.managerName,
        managerEmail: resolution.managerEmail,
        resolvedAtIso: resolution.resolvedAtIso,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        handleFirestoreError(error, OperationType.CREATE, resPath);
      }
    }
  }

  // 2) Replicate Work Done -> Pass on matching locked inspection_sessions
  const updatedSessions: InspectionSessionRecord[] = [];
  for (const session of matchingSessions) {
    if (session.outletId !== outletId || session.status !== 'locked') continue;
    let touched = false;

    const nextChecklist = session.checklistItems.map((it) => {
      if (issueKind === 'checklist' && it.title === issueTitle && it.status === 'fail') {
        touched = true;
        return {
          ...it,
          status: 'pass' as const,
          remarks: workDoneNotesSuffix.slice(0, 400),
          photoEvidences: [
            ...(it.photoEvidences || []),
            ...cleanPhotos,
          ].slice(0, 5),
        };
      }
      return it;
    });

    const nextAppliances = session.appliances.map((ap) => {
      if (
        issueKind === 'appliance' &&
        ap.name === issueTitle &&
        (ap.status === 'not_working' || ap.status === 'maintenance')
      ) {
        touched = true;
        return {
          ...ap,
          status: 'working' as const,
          remarks: workDoneNotesSuffix.slice(0, 400),
          photoEvidences: [
            ...(ap.photoEvidences || []),
            ...cleanPhotos,
          ].slice(0, 5),
        };
      }
      return ap;
    });

    const nextContainers = session.containers.map((cn) => {
      if (issueKind === 'container' && cn.name === issueTitle && cn.status === 'fail') {
        touched = true;
        return {
          ...cn,
          status: 'pass' as const,
          remarks: workDoneNotesSuffix.slice(0, 400),
        };
      }
      return cn;
    });

    if (!touched) continue;

    const historyEntry: EditHistoryEntry = {
      editedAtIso: nowIso,
      editedByName: resolution.managerName,
      editedByEmail: resolution.managerEmail,
      editedByRole: 'manager',
      reason: workDoneSummary,
      changesSummary: [
        `${issueTitle}: Resolved by Manager -> Pass (${workDoneNotesSuffix.slice(0, 120)})`,
      ],
    };

    const nextEditHistory = [...(session.editHistory || []), historyEntry].slice(-40);
    const nextSummary = computeSessionSummary(
      nextChecklist,
      nextAppliances,
      nextContainers
    );

    const updatedSession: InspectionSessionRecord = {
      ...session,
      updatedAtIso: nowIso,
      checklistItems: nextChecklist,
      appliances: nextAppliances,
      containers: nextContainers,
      summary: nextSummary,
      editHistory: nextEditHistory,
    };

    await saveLocalSession(updatedSession);
    updatedSessions.push(updatedSession);

    if (navigator.onLine) {
      const sPath = `inspection_sessions/${session.id}`;
      try {
        await updateDoc(doc(db, 'inspection_sessions', session.id), {
          updatedAt: serverTimestamp(),
          checklistItems: nextChecklist,
          appliances: nextAppliances,
          containers: nextContainers,
          summary: nextSummary,
          editHistory: nextEditHistory,
        });
      } catch (error) {
        const pendingCopy: InspectionSessionRecord = {
          ...updatedSession,
          syncStatus: 'pending_sync',
        };
        await saveLocalSession(pendingCopy);
        await queueSessionForSync(pendingCopy);
        if (isQuotaExceededError(error)) {
          reportQuotaExceeded(true);
        } else if (!isTransientOfflineError(error)) {
          console.warn(`Could not replicate work-done onto session ${sPath}:`, error);
        }
      }
    } else {
      const pendingCopy: InspectionSessionRecord = {
        ...updatedSession,
        syncStatus: 'pending_sync',
      };
      await saveLocalSession(pendingCopy);
      await queueSessionForSync(pendingCopy);
    }
  }

  // 3) Clear resolved item from outlet_open_issues so it does NOT carry forward tomorrow
  const cachedOpen = await getCachedOpenIssues(outletId);
  let remoteOpen: OutletOpenIssues | null = null;
  if (navigator.onLine) {
    try {
      const snap = await getDoc(doc(db, 'outlet_open_issues', outletId));
      if (snap.exists()) {
        const d = snap.data();
        remoteOpen = {
          outletId,
          updatedAtIso: tsToIso(d.updatedAt, nowIso),
          openChecklistItems: Array.isArray(d.openChecklistItems)
            ? d.openChecklistItems
            : [],
          openAppliances: Array.isArray(d.openAppliances) ? d.openAppliances : [],
          openContainers: Array.isArray(d.openContainers) ? d.openContainers : [],
        };
      }
    } catch (error) {
      if (isQuotaExceededError(error)) reportQuotaExceeded(true);
    }
  }

  const baseOpen: OutletOpenIssues = remoteOpen ||
    cachedOpen || {
      outletId,
      updatedAtIso: nowIso,
      openChecklistItems: [],
      openAppliances: [],
      openContainers: [],
    };

  const nextOpen: OutletOpenIssues = {
    outletId,
    updatedAtIso: nowIso,
    openChecklistItems:
      issueKind === 'checklist'
        ? baseOpen.openChecklistItems.filter((c) => c.title !== issueTitle)
        : baseOpen.openChecklistItems,
    openAppliances:
      issueKind === 'appliance'
        ? baseOpen.openAppliances.filter((a) => a.name !== issueTitle)
        : baseOpen.openAppliances,
    openContainers:
      issueKind === 'container'
        ? baseOpen.openContainers.filter((c) => c.name !== issueTitle)
        : baseOpen.openContainers,
  };

  await saveCachedOpenIssues(nextOpen);

  if (navigator.onLine) {
    try {
      await setDoc(doc(db, 'outlet_open_issues', outletId), {
        outletId,
        updatedAt: serverTimestamp(),
        openChecklistItems: nextOpen.openChecklistItems,
        openAppliances: nextOpen.openAppliances,
        openContainers: nextOpen.openContainers,
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not update outlet_open_issues after resolution:', error);
      }
    }
  }

  return { resolution, updatedSessions };
}

export async function createShopComplaint(params: {
  outletId: string;
  outletName: string;
  title: string;
  category: string;
  remarks: string;
  photoEvidences: PhotoEvidence[];
  createdByName: string;
  createdByEmail: string;
}): Promise<ShopComplaintRecord> {
  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to log a shop complaint.');
  }
  const cleanTitle = params.title.trim();
  const cleanRemarks = params.remarks.trim();
  if (cleanTitle.length < 2) {
    throw new Error('Complaint or requirement title must be at least 2 characters.');
  }
  if (!cleanRemarks) {
    throw new Error('Complaint details / remarks are mandatory.');
  }

  const nowIso = new Date().toISOString();
  const id = `cmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const complaint: ShopComplaintRecord = {
    id,
    outletId: params.outletId,
    outletName: params.outletName,
    title: cleanTitle.slice(0, 160),
    category: (params.category || 'Maintenance & Repair').slice(0, 80),
    remarks: cleanRemarks.slice(0, 600),
    photoEvidences: cleanPhotoEvidences(params.photoEvidences),
    status: 'open',
    createdByUid: auth.currentUser.uid,
    createdByName: params.createdByName.trim() || 'Manager',
    createdByEmail: params.createdByEmail || auth.currentUser.email || '',
    createdAtIso: nowIso,
    workDoneNotes: '',
    workDonePhotos: [],
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalShopComplaint(complaint);

  if (navigator.onLine) {
    const path = `shop_complaints/${id}`;
    try {
      await setDoc(doc(db, 'shop_complaints', id), {
        id: complaint.id,
        outletId: complaint.outletId,
        outletName: complaint.outletName,
        title: complaint.title,
        category: complaint.category,
        remarks: complaint.remarks,
        photoEvidences: complaint.photoEvidences,
        status: 'open',
        createdByUid: complaint.createdByUid,
        createdByName: complaint.createdByName,
        createdByEmail: complaint.createdByEmail,
        createdAtIso: complaint.createdAtIso,
        workDoneNotes: '',
        workDonePhotos: [],
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...complaint, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...complaint, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return complaint;
}

export async function resolveShopComplaint(params: {
  complaint: ShopComplaintRecord;
  workDoneNotes: string;
  workDonePhotos: PhotoEvidence[];
  resolvedByName: string;
}): Promise<ShopComplaintRecord> {
  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to mark complaints as Work Done.');
  }
  const cleanNotes = params.workDoneNotes.trim();
  if (!cleanNotes) {
    throw new Error('Please enter Work Done notes before closing the complaint.');
  }

  const nowIso = new Date().toISOString();
  const updated: ShopComplaintRecord = {
    ...params.complaint,
    status: 'work_done',
    workDoneNotes: cleanNotes.slice(0, 600),
    workDonePhotos: cleanPhotoEvidences(params.workDonePhotos),
    resolvedByName: params.resolvedByName.trim().slice(0, 100) || 'Manager',
    resolvedAtIso: nowIso,
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalShopComplaint(updated);

  if (navigator.onLine) {
    const path = `shop_complaints/${updated.id}`;
    try {
      await updateDoc(doc(db, 'shop_complaints', updated.id), {
        status: 'work_done',
        workDoneNotes: updated.workDoneNotes,
        workDonePhotos: updated.workDonePhotos,
        resolvedByName: updated.resolvedByName,
        resolvedAtIso: updated.resolvedAtIso,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...updated, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...updated, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return updated;
}

// ---------- Admin Cross-Outlet Read-Only Tracking Loaders ----------

export async function loadAllOpenIssuesForAdmin(): Promise<OutletOpenIssues[]> {
  let localRows: OutletOpenIssues[] = [];
  try {
    localRows = await getAllLocalOpenIssues();
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'outlet_open_issues'),
        where('outletId', '!=', ''),
        limit(50)
      );
      const snap = await getDocs(q);
      const remote: OutletOpenIssues[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          outletId: String(data.outletId || d.id),
          updatedAtIso: tsToIso(data.updatedAt, new Date().toISOString()),
          openChecklistItems: Array.isArray(data.openChecklistItems)
            ? data.openChecklistItems
            : [],
          openAppliances: Array.isArray(data.openAppliances)
            ? data.openAppliances
            : [],
          openContainers: Array.isArray(data.openContainers)
            ? data.openContainers
            : [],
        };
      });
      for (const row of remote) {
        await saveCachedOpenIssues(row);
      }
      const map = new Map<string, OutletOpenIssues>();
      localRows.forEach((r) => map.set(r.outletId, r));
      remote.forEach((r) => map.set(r.outletId, r));
      return Array.from(map.values());
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not load all outlet open issues for admin:', error);
      }
    }
  }

  return localRows;
}

export async function loadAllManagerResolutionsForAdmin(): Promise<
  ManagerWorkResolution[]
> {
  let localRows: ManagerWorkResolution[] = [];
  try {
    localRows = await getAllLocalManagerResolutions();
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'manager_resolutions'),
        where('outletId', '!=', ''),
        limit(50)
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToResolution(d.id, d.data()));
      for (const r of remote) {
        await saveLocalManagerResolution(r);
      }
      const map = new Map<string, ManagerWorkResolution>();
      localRows.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => map.set(r.id, r));
      return Array.from(map.values()).sort((a, b) =>
        b.resolvedAtIso.localeCompare(a.resolvedAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not load all manager resolutions for admin:', error);
      }
    }
  }

  return localRows;
}

export async function loadAllShopComplaintsForAdmin(): Promise<
  ShopComplaintRecord[]
> {
  let localRows: ShopComplaintRecord[] = [];
  try {
    localRows = await getAllLocalShopComplaints();
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'shop_complaints'),
        where('outletId', '!=', ''),
        limit(50)
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToComplaint(d.id, d.data()));
      for (const c of remote) {
        await saveLocalShopComplaint(c);
      }
      const map = new Map<string, ShopComplaintRecord>();
      localRows.forEach((c) => map.set(c.id, c));
      remote.forEach((c) => map.set(c.id, c));
      return Array.from(map.values()).sort((a, b) =>
        b.createdAtIso.localeCompare(a.createdAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not load all shop complaints for admin:', error);
      }
    }
  }

  return localRows;
}

