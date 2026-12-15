import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  DEFAULT_APPLIANCES,
  DEFAULT_CONTAINERS,
  DEFAULT_OUTLETS,
  MANAGEMENT_PIN,
} from '../data/checklists';
import {
  AbsentStaffEntry,
  ConfigListItem,
  EditHistoryEntry,
  InspectionSessionRecord,
  Outlet,
  OutletOpenIssues,
  PhotoEvidence,
  ReopenRecord,
} from '../types/audit';
import { slugifyId } from '../utils/imageCompress';
import {
  computeEditChangesSummary,
  computeSessionSummary,
} from '../utils/sessionDiff';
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
  deleteDraft,
  deleteLocalSession,
  getAppState,
  getCachedConfig,
  getCachedOpenIssues,
  getCachedOutlets,
  getLocalSession,
  getLocalSessionsByDate,
  getQueuedSyncItems,
  getScopedSupervisorSessions,
  queueSessionForSync,
  removeQueuedSyncItem,
  saveCachedConfig,
  saveCachedOpenIssues,
  saveCachedOutlets,
  saveLocalSession,
  setAppState,
} from './offlineDb';

const CACHE_TTL_MS = 15 * 60 * 1000;

async function isCacheFresh(key: string): Promise<boolean> {
  try {
    const raw = await getAppState(key);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < CACHE_TTL_MS;
  } catch {
    return false;
  }
}

async function markCacheFresh(key: string): Promise<void> {
  try {
    await setAppState(key, String(Date.now()));
  } catch {
    // ignore cache timestamp errors
  }
}

function getCutoffDateString(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function tsToIso(val: unknown, fallback: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return fallback;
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
    absentStaff: Array.isArray(data.absentStaff)
      ? (data.absentStaff as AbsentStaffEntry[])
      : [],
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
    reopenHistory: Array.isArray(data.reopenHistory)
      ? (data.reopenHistory as ReopenRecord[])
      : [],
    editHistory: Array.isArray(data.editHistory)
      ? (data.editHistory as EditHistoryEntry[])
      : [],
    syncStatus: 'synced',
  };
}

export async function registerAdminWithPin(
  uid: string,
  email: string,
  pin: string
): Promise<void> {
  if (pin !== MANAGEMENT_PIN || !navigator.onLine) return;
  try {
    await setDoc(doc(db, 'admins', uid), {
      uid,
      email,
      createdAt: serverTimestamp(),
      authPin: MANAGEMENT_PIN,
    });
  } catch (err) {
    console.warn('Could not register admin record in Firestore:', err);
  }
}

function mergeOutlets(remoteOutlets: Outlet[]): Outlet[] {
  const map = new Map<string, Outlet>();
  for (const def of DEFAULT_OUTLETS) {
    map.set(def.id, def);
  }
  for (const r of remoteOutlets) {
    map.set(r.id, r);
  }
  return Array.from(map.values()).sort((a, b) => a.number - b.number);
}

export function subscribeOutlets(onUpdate: (outlets: Outlet[]) => void): () => void {
  let active = true;

  getCachedOutlets().then(async (cached) => {
    if (!active) return;
    onUpdate(mergeOutlets(cached));

    if (!navigator.onLine) return;
    if (cached.length > 0 && (await isCacheFresh('outlets_fetched_at'))) {
      return;
    }

    try {
      const q = query(collection(db, 'outlets'), where('number', '>=', 1), limit(50));
      const snap = await getDocs(q);
      if (!active) return;
      const remote: Outlet[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: d.id,
          number: Number(data.number || 99),
          name: String(data.name || d.id),
          shortName: String(data.shortName || data.name || d.id),
          isDefault: Boolean(data.isDefault),
          createdBy: String(data.createdBy || 'System'),
          createdAtIso: tsToIso(data.createdAt, new Date().toISOString()),
        };
      });
      const merged = mergeOutlets(remote);
      await saveCachedOutlets(merged);
      await markCacheFresh('outlets_fetched_at');
      onUpdate(merged);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not refresh outlets from cloud; using cached outlets:', error);
      }
    }
  });

  return () => {
    active = false;
  };
}

export async function addCustomOutlet(
  shortNameInput: string,
  existingOutlets: Outlet[],
  createdBy: string,
  useManagementPin: boolean
): Promise<Outlet> {
  const trimmed = shortNameInput.trim().replace(/\s+/g, ' ');
  const nextNumber =
    existingOutlets.reduce((max, o) => Math.max(max, o.number), 15) + 1;
  const formattedName = trimmed.toLowerCase().startsWith('outlet ')
    ? trimmed
    : `Outlet ${nextNumber} – ${trimmed}`;
  const cleanShort = trimmed.replace(/^outlet\s+\d+\s*[–-]\s*/i, '').trim() || trimmed;
  const id = `outlet-${nextNumber}-${slugifyId(cleanShort) || Date.now()}`;

  const outlet: Outlet = {
    id,
    number: nextNumber,
    name: formattedName,
    shortName: cleanShort,
    isDefault: false,
    createdBy: createdBy || 'Staff',
    createdAtIso: new Date().toISOString(),
  };

  // Cache locally immediately
  await saveCachedOutlets([...existingOutlets, outlet]);
  await markCacheFresh('outlets_fetched_at');

  if (navigator.onLine) {
    const path = `outlets/${id}`;
    try {
      const payload: Record<string, unknown> = {
        id: outlet.id,
        number: outlet.number,
        name: outlet.name,
        shortName: outlet.shortName,
        isDefault: false,
        createdBy: outlet.createdBy,
        createdAt: serverTimestamp(),
      };
      if (useManagementPin || !auth.currentUser) {
        payload.authPin = MANAGEMENT_PIN;
      }
      await setDoc(doc(db, 'outlets', id), payload);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return outlet;
      }
      if (isTransientOfflineError(error)) return outlet;
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  return outlet;
}

export function subscribeChecklistConfig(
  configId: 'appliances' | 'containers',
  onUpdate: (items: ConfigListItem[]) => void
): () => void {
  let active = true;
  const defaults =
    configId === 'appliances' ? DEFAULT_APPLIANCES : DEFAULT_CONTAINERS;

  getCachedConfig(configId).then(async (cached) => {
    if (!active) return;
    onUpdate(cached && cached.length > 0 ? cached : defaults);

    if (!navigator.onLine) return;
    if (cached && cached.length > 0 && (await isCacheFresh(`config_${configId}_at`))) {
      return;
    }

    try {
      const snap = await getDoc(doc(db, 'checklist_configs', configId));
      if (!active) return;
      if (snap.exists()) {
        const data = snap.data();
        const items = Array.isArray(data.items)
          ? (data.items as ConfigListItem[])
          : defaults;
        if (items.length > 0) {
          await saveCachedConfig(configId, items);
          await markCacheFresh(`config_${configId}_at`);
          onUpdate(items);
          return;
        }
      }
      await markCacheFresh(`config_${configId}_at`);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn(`Could not refresh ${configId} config; using cached list:`, error);
      }
    }
  });

  return () => {
    active = false;
  };
}

export async function saveChecklistConfig(
  configId: 'appliances' | 'containers',
  items: ConfigListItem[],
  updatedBy: string,
  useManagementPin: boolean
): Promise<void> {
  await saveCachedConfig(configId, items);
  await markCacheFresh(`config_${configId}_at`);
  if (!navigator.onLine) return;

  const path = `checklist_configs/${configId}`;
  try {
    const payload: Record<string, unknown> = {
      id: configId,
      items: items.map((it) => ({
        id: it.id,
        name: it.name,
        isDefault: Boolean(it.isDefault),
      })),
      updatedBy: updatedBy || 'Supervisor',
      updatedAt: serverTimestamp(),
    };
    if (useManagementPin || !auth.currentUser) {
      payload.authPin = MANAGEMENT_PIN;
    }
    await setDoc(doc(db, 'checklist_configs', configId), payload);
  } catch (error) {
    if (isQuotaExceededError(error)) {
      reportQuotaExceeded(true);
      return;
    }
    if (isTransientOfflineError(error)) return;
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeOpenIssues(
  outletId: string,
  onUpdate: (issues: OutletOpenIssues | null) => void
): () => void {
  let active = true;

  getCachedOpenIssues(outletId).then(async (cached) => {
    if (!active) return;
    if (cached) onUpdate(cached);

    if (!navigator.onLine) return;
    try {
      const snap = await getDoc(doc(db, 'outlet_open_issues', outletId));
      if (!active) return;
      if (!snap.exists()) {
        if (!cached) onUpdate(null);
        return;
      }
      const data = snap.data();
      const parsed: OutletOpenIssues = {
        outletId,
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
      await saveCachedOpenIssues(parsed);
      onUpdate(parsed);
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not fetch outlet open issues; using cached reminders:', error);
      }
    }
  });

  return () => {
    active = false;
  };
}

function applySessionToIssueMaps(
  session: InspectionSessionRecord,
  checklistMap: Map<string, OutletOpenIssues['openChecklistItems'][number]>,
  appMap: Map<string, OutletOpenIssues['openAppliances'][number]>,
  contMap: Map<string, OutletOpenIssues['openContainers'][number]>
) {
  for (const item of session.checklistItems) {
    if (item.status === 'fail') {
      checklistMap.set(item.title, {
        title: item.title,
        batchType: session.batchType,
        remarks: item.remarks,
        reportedDate: session.inspectionDate,
      });
    } else if (item.status === 'pass') {
      checklistMap.delete(item.title);
    }
  }

  for (const app of session.appliances) {
    if (app.status === 'not_working' || app.status === 'maintenance') {
      appMap.set(app.name, {
        name: app.name,
        status: app.status,
        remarks: app.remarks,
        reportedDate: session.inspectionDate,
      });
    } else if (app.status === 'working' || app.status === 'not_available') {
      appMap.delete(app.name);
    }
  }

  for (const cont of session.containers) {
    if (cont.status === 'fail') {
      contMap.set(cont.name, {
        name: cont.name,
        remarks: cont.remarks,
        reportedDate: session.inspectionDate,
      });
    } else if (cont.status === 'pass') {
      contMap.delete(cont.name);
    }
  }
}

async function syncOutletOpenIssues(session: InspectionSessionRecord): Promise<void> {
  const existing = (await getCachedOpenIssues(session.outletId)) || {
    outletId: session.outletId,
    updatedAtIso: new Date().toISOString(),
    openChecklistItems: [],
    openAppliances: [],
    openContainers: [],
  };

  const checklistMap = new Map(
    existing.openChecklistItems.map((i) => [i.title, i])
  );
  const appMap = new Map(existing.openAppliances.map((a) => [a.name, a]));
  const contMap = new Map(existing.openContainers.map((c) => [c.name, c]));

  applySessionToIssueMaps(session, checklistMap, appMap, contMap);

  const nextIssues: OutletOpenIssues = {
    outletId: session.outletId,
    updatedAtIso: new Date().toISOString(),
    openChecklistItems: Array.from(checklistMap.values()).slice(0, 30),
    openAppliances: Array.from(appMap.values()).slice(0, 30),
    openContainers: Array.from(contMap.values()).slice(0, 20),
  };

  await saveCachedOpenIssues(nextIssues);

  if (navigator.onLine && auth.currentUser) {
    try {
      await setDoc(doc(db, 'outlet_open_issues', session.outletId), {
        outletId: nextIssues.outletId,
        updatedAt: serverTimestamp(),
        openChecklistItems: nextIssues.openChecklistItems,
        openAppliances: nextIssues.openAppliances,
        openContainers: nextIssues.openContainers,
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not sync outlet open issues to Firestore:', error);
      }
    }
  }
}

async function recomputeOutletOpenIssues(outletId: string): Promise<void> {
  const checklistMap = new Map<string, OutletOpenIssues['openChecklistItems'][number]>();
  const appMap = new Map<string, OutletOpenIssues['openAppliances'][number]>();
  const contMap = new Map<string, OutletOpenIssues['openContainers'][number]>();

  let outletSessions: InspectionSessionRecord[] = [];
  if (navigator.onLine && auth.currentUser) {
    try {
      const recentCutoff = getCutoffDateString(14);
      const snap = await getDocs(
        query(
          collection(db, 'inspection_sessions'),
          where('outletId', '==', outletId),
          limit(40)
        )
      );
      outletSessions = snap.docs
        .map((d) => mapDocToSession(d.id, d.data()))
        .filter((s) => s.inspectionDate >= recentCutoff)
        .sort(
          (a, b) =>
            a.inspectionDate.localeCompare(b.inspectionDate) ||
            (a.batchType === 'morning' ? 0 : 1) - (b.batchType === 'morning' ? 0 : 1)
        );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      }
    }
  }

  for (const s of outletSessions) {
    applySessionToIssueMaps(s, checklistMap, appMap, contMap);
  }

  const nextIssues: OutletOpenIssues = {
    outletId,
    updatedAtIso: new Date().toISOString(),
    openChecklistItems: Array.from(checklistMap.values()).slice(0, 30),
    openAppliances: Array.from(appMap.values()).slice(0, 30),
    openContainers: Array.from(contMap.values()).slice(0, 20),
  };

  await saveCachedOpenIssues(nextIssues);

  if (navigator.onLine && auth.currentUser) {
    try {
      await setDoc(doc(db, 'outlet_open_issues', outletId), {
        outletId: nextIssues.outletId,
        updatedAt: serverTimestamp(),
        openChecklistItems: nextIssues.openChecklistItems,
        openAppliances: nextIssues.openAppliances,
        openContainers: nextIssues.openContainers,
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not update recomputed open issues:', error);
      }
    }
  }
}

export async function checkExistingSessionStatus(
  sessionId: string
): Promise<'none' | 'locked' | 'reopened'> {
  const local = await getLocalSession(sessionId);
  if (local) {
    return local.status;
  }
  if (!navigator.onLine) return 'none';
  try {
    const snap = await getDoc(doc(db, 'inspection_sessions', sessionId));
    if (!snap.exists()) return 'none';
    const data = snap.data();
    return data.status === 'reopened' ? 'reopened' : 'locked';
  } catch (error) {
    if (isQuotaExceededError(error)) {
      reportQuotaExceeded(true);
      return 'none';
    }
    if (isTransientOfflineError(error)) {
      return 'none';
    }
    return 'none';
  }
}

function cleanPhotoEvidences(list?: PhotoEvidence[], legacyThumb?: string): PhotoEvidence[] {
  const arr: PhotoEvidence[] = Array.isArray(list)
    ? list
        .filter((ev) => ev && typeof ev.photoUrl === 'string' && ev.photoUrl.startsWith('data:image/'))
        .slice(0, 5)
        .map((ev, idx) => ({
          id: String(ev.id || `ev-${idx}`),
          photoUrl: ev.photoUrl,
          remark: String(ev.remark || '').slice(0, 200),
        }))
    : [];
  if (arr.length === 0 && legacyThumb && legacyThumb.startsWith('data:image/')) {
    arr.push({ id: 'legacy-1', photoUrl: legacyThumb, remark: '' });
  }
  return arr;
}

function cleanSessionArrays(session: InspectionSessionRecord) {
  const cleanChecklist = session.checklistItems.map((it) => {
    const evidences = cleanPhotoEvidences(it.photoEvidences, it.photoThumbnail);
    return {
      order: it.order,
      title: it.title,
      category: it.category,
      status: it.status,
      remarks: it.remarks || '',
      photoThumbnail: evidences[0]?.photoUrl || it.photoThumbnail || '',
      photoEvidences: evidences,
      carriedForwardWarning: Boolean(it.carriedForwardWarning),
    };
  });

  const cleanAppliances = session.appliances.map((ap) => {
    const evidences = cleanPhotoEvidences(ap.photoEvidences, ap.photoThumbnail);
    return {
      id: ap.id,
      name: ap.name,
      isDefault: Boolean(ap.isDefault),
      status: ap.status,
      remarks: ap.remarks || '',
      photoThumbnail: evidences[0]?.photoUrl || ap.photoThumbnail || '',
      photoEvidences: evidences,
    };
  });

  const cleanContainers = session.containers.map((cn) => ({
    id: cn.id,
    name: cn.name,
    isDefault: Boolean(cn.isDefault),
    status: cn.status,
    remarks: cn.remarks || '',
  }));

  const cleanAbsentStaff = (session.absentStaff || [])
    .filter((st) => st && st.absentName && st.absentName.trim())
    .slice(0, 40)
    .map((st, idx) => {
      const rawId = String(st.staffId || '').trim().toUpperCase();
      const formattedId = rawId.startsWith('SRLB') ? rawId : `SRLB${rawId}`;
      return {
        id: String(st.id || `abs-${idx + 1}`),
        absentName: st.absentName.trim().slice(0, 80),
        staffId: formattedId.slice(0, 32),
      };
    });

  const cleanEditHistory = (session.editHistory || []).slice(-40).map((eh) => ({
    editedAtIso: eh.editedAtIso,
    editedByName: eh.editedByName,
    editedByEmail: eh.editedByEmail,
    editedByRole: eh.editedByRole,
    reason: eh.reason,
    changesSummary: eh.changesSummary.slice(0, 40),
  }));

  return {
    cleanChecklist,
    cleanAppliances,
    cleanContainers,
    cleanAbsentStaff,
    cleanEditHistory,
  };
}

async function writeSessionToFirestore(
  session: InspectionSessionRecord,
  options?: { asAdminEdit?: boolean }
): Promise<void> {
  const path = `inspection_sessions/${session.id}`;
  const docRef = doc(db, 'inspection_sessions', session.id);
  const {
    cleanChecklist,
    cleanAppliances,
    cleanContainers,
    cleanAbsentStaff,
    cleanEditHistory,
  } = cleanSessionArrays(session);

  try {
    const existingSnap = await getDoc(docRef);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data();
      if (options?.asAdminEdit) {
        await updateDoc(docRef, {
          status: 'locked',
          updatedAt: serverTimestamp(),
          checklistItems: cleanChecklist,
          appliances: cleanAppliances,
          containers: cleanContainers,
          absentStaff: cleanAbsentStaff,
          summary: session.summary,
          editHistory: cleanEditHistory,
          editPin: MANAGEMENT_PIN,
        });
      } else if (existingData.status === 'reopened') {
        await updateDoc(docRef, {
          status: 'locked',
          updatedAt: serverTimestamp(),
          checklistItems: cleanChecklist,
          appliances: cleanAppliances,
          containers: cleanContainers,
          absentStaff: cleanAbsentStaff,
          selfiePhoto: session.selfiePhoto,
          selfieCapturedAt: session.selfieCapturedAt,
          supervisorApproved: true,
          summary: session.summary,
          supervisorName: session.supervisorName,
          supervisorEmail: session.supervisorEmail,
          editHistory: cleanEditHistory,
          reopenPin: deleteField(),
        });
      } else {
        // Supervisor edit of their own locked report
        await updateDoc(docRef, {
          updatedAt: serverTimestamp(),
          checklistItems: cleanChecklist,
          appliances: cleanAppliances,
          containers: cleanContainers,
          absentStaff: cleanAbsentStaff,
          selfiePhoto: session.selfiePhoto,
          selfieCapturedAt: session.selfieCapturedAt,
          supervisorApproved: true,
          summary: session.summary,
          supervisorName: session.supervisorName,
          supervisorEmail: session.supervisorEmail,
          editHistory: cleanEditHistory,
        });
      }
    } else {
      await setDoc(docRef, {
        id: session.id,
        inspectionDate: session.inspectionDate,
        outletId: session.outletId,
        outletName: session.outletName,
        batchType: session.batchType,
        supervisorUid: session.supervisorUid,
        supervisorName: session.supervisorName,
        supervisorEmail: session.supervisorEmail,
        status: 'locked',
        submittedAt: serverTimestamp(),
        originalSubmittedAtIso: session.originalSubmittedAtIso,
        updatedAt: serverTimestamp(),
        checklistItems: cleanChecklist,
        appliances: cleanAppliances,
        containers: cleanContainers,
        absentStaff: cleanAbsentStaff,
        selfiePhoto: session.selfiePhoto,
        selfieCapturedAt: session.selfieCapturedAt,
        supervisorApproved: true,
        summary: session.summary,
        reopenHistory: session.reopenHistory || [],
        editHistory: cleanEditHistory,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function submitInspectionSession(
  session: InspectionSessionRecord
): Promise<{ synced: boolean }> {
  if (!session.selfiePhoto || !session.selfiePhoto.startsWith('data:image/')) {
    throw new Error('Supervisor selfie image is mandatory before submitting the report.');
  }

  const lockedRecord: InspectionSessionRecord = {
    ...session,
    status: 'locked',
    absentStaff: session.absentStaff || [],
    editHistory: session.editHistory || [],
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalSession(lockedRecord);
  await deleteDraft(session.id);

  if (navigator.onLine && auth.currentUser) {
    try {
      await writeSessionToFirestore(lockedRecord);
      await syncOutletOpenIssues(lockedRecord);
      await saveLocalSession({ ...lockedRecord, syncStatus: 'synced' });
      await removeQueuedSyncItem(lockedRecord.id);
      return { synced: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Missing or insufficient permissions')) {
        throw err;
      }
      await queueSessionForSync({ ...lockedRecord, syncStatus: 'pending_sync' });
      await saveLocalSession({ ...lockedRecord, syncStatus: 'pending_sync' });
      return { synced: false };
    }
  } else {
    await queueSessionForSync({ ...lockedRecord, syncStatus: 'pending_sync' });
    await syncOutletOpenIssues(lockedRecord);
    return { synced: false };
  }
}

export async function editSubmittedSession(params: {
  previousSession: InspectionSessionRecord;
  nextChecklistItems: InspectionSessionRecord['checklistItems'];
  nextAppliances: InspectionSessionRecord['appliances'];
  nextContainers: InspectionSessionRecord['containers'];
  nextAbsentStaff?: AbsentStaffEntry[];
  nextSelfiePhoto?: string;
  nextSelfieCapturedAt?: string;
  editedByName: string;
  editedByEmail: string;
  editedByRole: 'supervisor' | 'admin';
  reason: string;
}): Promise<{ session: InspectionSessionRecord; synced: boolean }> {
  const {
    previousSession,
    nextChecklistItems,
    nextAppliances,
    nextContainers,
    nextAbsentStaff,
    nextSelfiePhoto,
    nextSelfieCapturedAt,
    editedByName,
    editedByEmail,
    editedByRole,
    reason,
  } = params;

  const effectiveSelfie = nextSelfiePhoto ?? previousSession.selfiePhoto;
  if (!effectiveSelfie || !effectiveSelfie.startsWith('data:image/')) {
    throw new Error('Supervisor selfie image is mandatory for submitted reports.');
  }

  const nowIso = new Date().toISOString();
  const changesSummary = computeEditChangesSummary(
    previousSession,
    nextChecklistItems,
    nextAppliances,
    nextContainers,
    nextSelfiePhoto,
    nextAbsentStaff
  );

  const historyEntry: EditHistoryEntry = {
    editedAtIso: nowIso,
    editedByName: editedByName.trim() || 'Staff',
    editedByEmail: editedByEmail || '',
    editedByRole,
    reason: reason.trim() || 'Report updated after submission',
    changesSummary,
  };

  const updatedSession: InspectionSessionRecord = {
    ...previousSession,
    status: 'locked',
    updatedAtIso: nowIso,
    checklistItems: nextChecklistItems,
    appliances: nextAppliances,
    containers: nextContainers,
    absentStaff: nextAbsentStaff ?? previousSession.absentStaff ?? [],
    selfiePhoto: effectiveSelfie,
    selfieCapturedAt: nextSelfieCapturedAt ?? previousSession.selfieCapturedAt,
    supervisorApproved: true,
    summary: computeSessionSummary(
      nextChecklistItems,
      nextAppliances,
      nextContainers
    ),
    editHistory: [...(previousSession.editHistory || []), historyEntry],
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalSession(updatedSession);
  await deleteDraft(updatedSession.id);

  if (navigator.onLine && auth.currentUser) {
    try {
      await writeSessionToFirestore(updatedSession, {
        asAdminEdit: editedByRole === 'admin',
      });
      await recomputeOutletOpenIssues(updatedSession.outletId);
      await saveLocalSession({ ...updatedSession, syncStatus: 'synced' });
      await removeQueuedSyncItem(updatedSession.id);
      return { session: { ...updatedSession, syncStatus: 'synced' }, synced: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Missing or insufficient permissions')) {
        throw err;
      }
      await queueSessionForSync({ ...updatedSession, syncStatus: 'pending_sync' });
      await saveLocalSession({ ...updatedSession, syncStatus: 'pending_sync' });
      return {
        session: { ...updatedSession, syncStatus: 'pending_sync' },
        synced: false,
      };
    }
  } else {
    await queueSessionForSync({ ...updatedSession, syncStatus: 'pending_sync' });
    await syncOutletOpenIssues(updatedSession);
    return { session: updatedSession, synced: false };
  }
}

export async function deleteSubmittedSession(
  session: InspectionSessionRecord
): Promise<void> {
  const path = `inspection_sessions/${session.id}`;
  await deleteLocalSession(session.id);
  await deleteDraft(session.id);
  await removeQueuedSyncItem(session.id);

  if (navigator.onLine && auth.currentUser) {
    try {
      await deleteDoc(doc(db, 'inspection_sessions', session.id));
      await recomputeOutletOpenIssues(session.outletId);
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }
}

export async function drainPendingSyncQueue(): Promise<number> {
  if (!navigator.onLine || !auth.currentUser) return 0;
  const queued = await getQueuedSyncItems();
  let syncedCount = 0;
  for (const item of queued) {
    if (item.session.supervisorUid !== auth.currentUser.uid) continue;
    try {
      await writeSessionToFirestore(item.session);
      await syncOutletOpenIssues(item.session);
      await saveLocalSession({ ...item.session, syncStatus: 'synced' });
      await removeQueuedSyncItem(item.id);
      syncedCount++;
    } catch (err) {
      console.error('Failed to drain sync item:', item.id, err);
    }
  }
  return syncedCount;
}

export function subscribeSupervisorOutletSessions(
  supervisorUid: string,
  outletId: string,
  onUpdate: (sessions: InspectionSessionRecord[]) => void
): () => void {
  let localCache: InspectionSessionRecord[] = [];
  let remoteCache: InspectionSessionRecord[] = [];
  let hasRemoteSnapshot = false;

  const emitMerged = () => {
    const map = new Map<string, InspectionSessionRecord>();
    for (const s of localCache) {
      if (s.supervisorUid === supervisorUid && s.outletId === outletId) {
        if (!hasRemoteSnapshot || s.syncStatus === 'pending_sync') {
          map.set(s.id, s);
        }
      }
    }
    for (const s of remoteCache) {
      const prev = map.get(s.id);
      if (prev && prev.syncStatus === 'pending_sync') continue;
      map.set(s.id, s);
    }
    const sorted = Array.from(map.values()).sort((a, b) =>
      b.inspectionDate.localeCompare(a.inspectionDate) ||
      b.batchType.localeCompare(a.batchType)
    );
    onUpdate(sorted);
  };

  getScopedSupervisorSessions(supervisorUid, outletId).then((rows) => {
    localCache = rows;
    emitMerged();
  });

  const q = query(
    collection(db, 'inspection_sessions'),
    where('supervisorUid', '==', supervisorUid),
    limit(14)
  );

  return onSnapshot(
    q,
    (snap) => {
      hasRemoteSnapshot = true;
      const allSupSessions = snap.docs.map((d) => mapDocToSession(d.id, d.data()));
      remoteCache = allSupSessions.filter((s) => s.outletId === outletId);
      for (const s of remoteCache) {
        saveLocalSession(s);
      }
      emitMerged();
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        emitMerged();
        return;
      }
      if (isTransientOfflineError(error)) {
        emitMerged();
        return;
      }
      console.warn('Supervisor session listener fell back to local cache:', error);
      emitMerged();
    }
  );
}

export function subscribeAdminSessionsByDate(
  inspectionDate: string,
  onUpdate: (sessions: InspectionSessionRecord[]) => void
): () => void {
  let hasRemoteSnapshot = false;

  getLocalSessionsByDate(inspectionDate).then((cached) => {
    if (!hasRemoteSnapshot && cached.length > 0) {
      onUpdate(cached);
    }
  });

  const q = query(
    collection(db, 'inspection_sessions'),
    where('inspectionDate', '==', inspectionDate),
    limit(100)
  );

  return onSnapshot(
    q,
    (snap) => {
      hasRemoteSnapshot = true;
      const list = snap.docs.map((d) => mapDocToSession(d.id, d.data()));
      for (const s of list) {
        saveLocalSession(s);
      }
      onUpdate(list);
    },
    (error) => {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        getLocalSessionsByDate(inspectionDate).then(onUpdate);
        return;
      }
      if (isTransientOfflineError(error)) {
        getLocalSessionsByDate(inspectionDate).then(onUpdate);
        return;
      }
      console.warn('Admin sessions listener fell back to local cache:', error);
      getLocalSessionsByDate(inspectionDate).then(onUpdate);
    }
  );
}

export async function reopenLockedSession(
  session: InspectionSessionRecord,
  managerName: string,
  reason: string,
  pin: string
): Promise<void> {
  if (pin !== MANAGEMENT_PIN) {
    throw new Error('Invalid Management PIN. Authorization denied.');
  }
  const cleanReason = reason.trim();
  if (!cleanReason) {
    throw new Error('Reopen reason is mandatory.');
  }

  const reopenEntry: ReopenRecord = {
    reopenedBy: managerName.trim(),
    reason: cleanReason,
    reopenedAtIso: new Date().toISOString(),
    previousSubmittedAtIso: session.updatedAtIso || session.originalSubmittedAtIso,
  };

  const nextHistory = [...(session.reopenHistory || []), reopenEntry];
  const path = `inspection_sessions/${session.id}`;

  try {
    await updateDoc(doc(db, 'inspection_sessions', session.id), {
      status: 'reopened',
      reopenHistory: nextHistory,
      updatedAt: serverTimestamp(),
      reopenPin: MANAGEMENT_PIN,
    });
    await saveLocalSession({
      ...session,
      status: 'reopened',
      reopenHistory: nextHistory,
      updatedAtIso: reopenEntry.reopenedAtIso,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
