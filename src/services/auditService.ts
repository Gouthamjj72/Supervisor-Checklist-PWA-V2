import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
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
import { getTodayDateString, slugifyId } from '../utils/imageCompress';
import {
  computeEditChangesSummary,
  computeSessionSummary,
} from '../utils/sessionDiff';
import { notifyCloudSync } from '../utils/syncEvents';
import {
  CloudFileMeta,
  DEFAULT_CLOUD_PAGE_SIZE,
  deleteCloudFileByName,
  GCS_ROOT_PREFIX,
  isCloudStorageAuthError,
  listCloudObjectsPaginated,
  MAX_CLOUD_PAGE_SIZE,
  readCloudJsonByName,
  readCloudJsonFile,
  upsertCloudJsonFile,
} from './cloudStorageService';
import {
  auth,
  db,
  hasCloudStorageAccess,
  isTransientOfflineError,
  OperationType,
  reportFirestoreListenerError,
  stripUndefined,
  tsToIso,
} from './firebase';
import {
  deleteDraft,
  deleteLocalSession,
  getAllLocalSessionsByOutlet,
  getAppState,
  getCachedConfig,
  getCachedOpenIssues,
  getCachedOutlets,
  getLocalSession,
  getLocalSessionsByDate,
  getQueuedSyncItems,
  getScopedSupervisorSessions,
  invalidateCacheKey,
  invalidateCachePrefix,
  isCacheFresh,
  markCacheFresh,
  queueSessionForSync,
  removeQueuedSyncItem,
  saveCachedConfig,
  saveCachedOpenIssues,
  saveCachedOutlets,
  saveLocalSession,
  setAppState,
} from './offlineDb';

const CONFIG_CACHE_TTL_MS = 60 * 1000;
const OPERATIONAL_CACHE_TTL_MS = 5 * 1000;
const ADMIN_PAST_DATE_TTL_MS = 30 * 1000;

export function sessionCloudFileName(sessionId: string): string {
  return `session__${sessionId}.json`;
}

export function openIssuesCloudFileName(outletId: string): string {
  return `open_issues__${outletId}.json`;
}

function getCutoffDateString(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

async function shouldDownloadCloudFile(
  file: CloudFileMeta,
  hasLocalRecord: boolean,
  forceRefresh = false
): Promise<boolean> {
  if (forceRefresh || !hasLocalRecord) return true;
  if (!file.modifiedTime) return true;
  const knownMod = await getAppState(`gcs_mod_${file.name}`);
  return knownMod !== file.modifiedTime;
}

async function rememberCloudFileModified(file: CloudFileMeta): Promise<void> {
  if (file.modifiedTime) {
    await setAppState(`gcs_mod_${file.name}`, file.modifiedTime);
  }
}

function normalizeSessionRecord(
  data: Partial<InspectionSessionRecord> & {
    updatedAt?: unknown;
    submittedAt?: unknown;
  },
  fallbackId = ''
): InspectionSessionRecord {
  const fallbackNow = new Date().toISOString();
  const originalIso = String(
    data.originalSubmittedAtIso || tsToIso(data.submittedAt, fallbackNow)
  );
  const resolvedUpdatedIso = tsToIso(
    data.updatedAt,
    String(data.updatedAtIso || originalIso)
  );
  return {
    id: String(data.id || fallbackId),
    inspectionDate: String(data.inspectionDate || ''),
    outletId: String(data.outletId || ''),
    outletName: String(data.outletName || ''),
    batchType: data.batchType === 'evening' ? 'evening' : 'morning',
    supervisorUid: String(data.supervisorUid || ''),
    supervisorName: String(data.supervisorName || ''),
    supervisorEmail: String(data.supervisorEmail || ''),
    status: data.status === 'reopened' ? 'reopened' : 'locked',
    originalSubmittedAtIso: originalIso,
    updatedAtIso: resolvedUpdatedIso,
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
  if (
    !navigator.onLine ||
    !auth.currentUser ||
    auth.currentUser.uid !== uid ||
    !auth.currentUser.emailVerified ||
    pin !== MANAGEMENT_PIN
  ) {
    return;
  }
  try {
    await setDoc(doc(db, 'admins', uid), {
      uid,
      email: auth.currentUser.email || email,
      createdAt: serverTimestamp(),
      authPin: pin,
    });
  } catch (err) {
    if (!isTransientOfflineError(err)) {
      console.warn('Could not register admin UID in Firestore:', err);
    }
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

export async function fetchLatestOutlets(forceRefresh = false): Promise<Outlet[]> {
  const cached = await getCachedOutlets();
  const fallback = mergeOutlets(cached);

  if (!navigator.onLine || !hasCloudStorageAccess()) {
    return fallback;
  }
  if (
    !forceRefresh &&
    cached.length > 0 &&
    (await isCacheFresh('outlets_fetched_at', CONFIG_CACHE_TTL_MS))
  ) {
    return fallback;
  }

  try {
    const remote = await readCloudJsonByName<{ outlets?: Outlet[] }>('outlets.json');
    const merged = mergeOutlets(remote?.data?.outlets || []);
    await saveCachedOutlets(merged);
    await markCacheFresh('outlets_fetched_at');
    return merged;
  } catch (error) {
    if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
      console.warn('Could not refresh outlets from Cloud Storage; using cached outlets:', error);
    }
    return fallback;
  }
}

export function subscribeOutlets(onUpdate: (outlets: Outlet[]) => void): () => void {
  let active = true;
  let cachedOrGcsOutlets: Outlet[] = [];
  let firestoreOutlets: Outlet[] = [];

  const emit = () => {
    if (!active) return;
    const merged = mergeOutlets([...cachedOrGcsOutlets, ...firestoreOutlets]);
    void saveCachedOutlets(merged);
    onUpdate(merged);
  };

  getCachedOutlets().then(async (cached) => {
    if (!active) return;
    cachedOrGcsOutlets = cached;
    emit();

    const latest = await fetchLatestOutlets(false);
    if (active) {
      cachedOrGcsOutlets = latest;
      emit();
    }
  });

  const outletsQuery = query(
    collection(db, 'outlets'),
    where('number', '>=', 1),
    orderBy('number', 'asc'),
    limit(50)
  );
  const unsubFirestore = onSnapshot(
    outletsQuery,
    (snapshot) => {
      if (!active) return;
      firestoreOutlets = snapshot.docs.map((d) => {
        const raw = d.data() as Partial<Outlet> & { createdAt?: unknown };
        return {
          id: String(raw.id || d.id),
          number: Number(raw.number || 1),
          name: String(raw.name || ''),
          shortName: String(raw.shortName || ''),
          isDefault: Boolean(raw.isDefault),
          createdBy: String(raw.createdBy || 'Staff'),
          createdAtIso: tsToIso(raw.createdAt, raw.createdAtIso),
        };
      });
      emit();
    },
    (err) => {
      reportFirestoreListenerError(err, OperationType.LIST, 'outlets');
    }
  );

  return () => {
    active = false;
    unsubFirestore();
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

  const merged = mergeOutlets([...existingOutlets, outlet]);
  await saveCachedOutlets(merged);
  await markCacheFresh('outlets_fetched_at');

  if (navigator.onLine && hasCloudStorageAccess()) {
    const firestoreWrite = setDoc(
      doc(db, 'outlets', outlet.id),
      stripUndefined({
        id: outlet.id,
        number: outlet.number,
        name: outlet.name,
        shortName: outlet.shortName,
        isDefault: false,
        createdBy: outlet.createdBy,
        createdAt: serverTimestamp(),
        ...(useManagementPin ? { authPin: MANAGEMENT_PIN } : {}),
      })
    ).catch((err) => {
      console.warn('Firestore outlet write failed; GCS backup continues:', err);
    });

    await Promise.all([
      firestoreWrite,
      upsertCloudJsonFile('outlets.json', {
        updatedAtIso: new Date().toISOString(),
        outlets: merged,
      }),
    ]);
    notifyCloudSync('outlets');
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

    if (!navigator.onLine || !hasCloudStorageAccess()) return;
    if (
      cached &&
      cached.length > 0 &&
      (await isCacheFresh(`config_${configId}_at`, CONFIG_CACHE_TTL_MS))
    ) {
      return;
    }

    try {
      const remote = await readCloudJsonByName<{ items?: ConfigListItem[] }>(
        `config__${configId}.json`
      );
      if (!active) return;
      if (remote?.data?.items && Array.isArray(remote.data.items) && remote.data.items.length > 0) {
        await saveCachedConfig(configId, remote.data.items);
        await markCacheFresh(`config_${configId}_at`);
        onUpdate(remote.data.items);
        return;
      }
      await markCacheFresh(`config_${configId}_at`);
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn(`Could not refresh ${configId} config from Cloud Storage:`, error);
      }
    }
  });

  const unsubFirestore = onSnapshot(
    doc(db, 'checklist_configs', configId),
    (snapshot) => {
      if (!active || !snapshot.exists()) return;
      const raw = snapshot.data() as { items?: ConfigListItem[] };
      if (Array.isArray(raw.items) && raw.items.length > 0) {
        void saveCachedConfig(configId, raw.items);
        void markCacheFresh(`config_${configId}_at`);
        onUpdate(raw.items);
      }
    },
    (err) => {
      reportFirestoreListenerError(
        err,
        OperationType.GET,
        `checklist_configs/${configId}`
      );
    }
  );

  return () => {
    active = false;
    unsubFirestore();
  };
}

export async function saveChecklistConfig(
  configId: 'appliances' | 'containers',
  items: ConfigListItem[],
  updatedBy: string,
  useManagementPin: boolean
): Promise<void> {
  const cleanItems = items.map((it) => ({
    id: it.id,
    name: it.name,
    isDefault: Boolean(it.isDefault),
  }));
  await saveCachedConfig(configId, cleanItems);
  await markCacheFresh(`config_${configId}_at`);

  if (!navigator.onLine || !hasCloudStorageAccess()) return;

  const firestoreWrite = setDoc(
    doc(db, 'checklist_configs', configId),
    stripUndefined({
      id: configId,
      items: cleanItems,
      updatedBy: updatedBy || 'Supervisor',
      updatedAt: serverTimestamp(),
      ...(useManagementPin ? { authPin: MANAGEMENT_PIN } : {}),
    })
  ).catch((err) => {
    console.warn(`Firestore ${configId} config write failed; GCS backup continues:`, err);
  });

  await Promise.all([
    firestoreWrite,
    upsertCloudJsonFile(`config__${configId}.json`, {
      id: configId,
      items: cleanItems,
      updatedBy: updatedBy || 'Supervisor',
      updatedAtIso: new Date().toISOString(),
    }),
  ]);
  notifyCloudSync('config');
}

export async function fetchLatestOpenIssues(
  outletId: string,
  forceRefresh = false
): Promise<OutletOpenIssues | null> {
  const cached = await getCachedOpenIssues(outletId);
  if (!navigator.onLine || !hasCloudStorageAccess()) {
    return cached || null;
  }
  const cacheKey = `open_issues_${outletId}_at`;
  if (!forceRefresh && (await isCacheFresh(cacheKey, OPERATIONAL_CACHE_TTL_MS))) {
    return cached || null;
  }

  try {
    const remote = await readCloudJsonByName<OutletOpenIssues>(
      openIssuesCloudFileName(outletId)
    );
    await markCacheFresh(cacheKey);
    if (!remote) {
      return cached || null;
    }
    const data = remote.data;
    const parsed: OutletOpenIssues = {
      outletId,
      updatedAtIso: String(data.updatedAtIso || new Date().toISOString()),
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
    return parsed;
  } catch (error) {
    if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
      console.warn('Could not fetch outlet open issues from Cloud Storage:', error);
    }
    return cached || null;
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

    const latest = await fetchLatestOpenIssues(outletId, false);
    if (active && latest) {
      onUpdate(latest);
    }
  });

  const unsubFirestore = onSnapshot(
    doc(db, 'outlet_open_issues', outletId),
    (snapshot) => {
      if (!active || !snapshot.exists()) return;
      const raw = snapshot.data() as Partial<OutletOpenIssues> & {
        updatedAt?: unknown;
      };
      const parsed: OutletOpenIssues = {
        outletId: String(raw.outletId || outletId),
        updatedAtIso: tsToIso(raw.updatedAt, new Date().toISOString()),
        openChecklistItems: Array.isArray(raw.openChecklistItems)
          ? raw.openChecklistItems
          : [],
        openAppliances: Array.isArray(raw.openAppliances)
          ? raw.openAppliances
          : [],
        openContainers: Array.isArray(raw.openContainers)
          ? raw.openContainers
          : [],
      };
      void saveCachedOpenIssues(parsed);
      void markCacheFresh(`open_issues_${outletId}_at`);
      onUpdate(parsed);
    },
    (err) => {
      reportFirestoreListenerError(
        err,
        OperationType.GET,
        `outlet_open_issues/${outletId}`
      );
    }
  );

  return () => {
    active = false;
    unsubFirestore();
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

async function persistOpenIssuesToFirestore(nextIssues: OutletOpenIssues): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    await setDoc(
      doc(db, 'outlet_open_issues', nextIssues.outletId),
      stripUndefined({
        outletId: nextIssues.outletId,
        updatedAt: serverTimestamp(),
        openChecklistItems: nextIssues.openChecklistItems.slice(0, 30),
        openAppliances: nextIssues.openAppliances.slice(0, 30),
        openContainers: nextIssues.openContainers.slice(0, 20),
      })
    );
  } catch (err) {
    if (!isTransientOfflineError(err)) {
      console.warn('Could not sync outlet open issues to Firestore:', err);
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
  await markCacheFresh(`open_issues_${session.outletId}_at`);
  await invalidateCacheKey('admin_open_issues_at');

  if (navigator.onLine && hasCloudStorageAccess()) {
    try {
      await Promise.all([
        persistOpenIssuesToFirestore(nextIssues),
        upsertCloudJsonFile(openIssuesCloudFileName(session.outletId), nextIssues, {
          kind: 'open_issues',
          outletId: session.outletId,
        }),
      ]);
      notifyCloudSync('open_issues');
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not sync outlet open issues to Cloud Storage:', error);
      }
    }
  }
}

async function recomputeOutletOpenIssues(outletId: string): Promise<void> {
  const checklistMap = new Map<string, OutletOpenIssues['openChecklistItems'][number]>();
  const appMap = new Map<string, OutletOpenIssues['openAppliances'][number]>();
  const contMap = new Map<string, OutletOpenIssues['openContainers'][number]>();

  const recentCutoff = getCutoffDateString(8);
  let outletSessions: InspectionSessionRecord[] = (
    await getAllLocalSessionsByOutlet(outletId)
  ).filter((s) => s.inspectionDate >= recentCutoff);

  if (navigator.onLine && hasCloudStorageAccess()) {
    try {
      const { files } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/sessions_by_outlet/${outletId}`,
        pageSize: 16,
      });
      const localMap = new Map(outletSessions.map((s) => [s.id, s]));
      for (const file of files) {
        const expectedId = file.name.replace(/^session__/, '').replace(/\.json$/, '');
        const hasLocal = localMap.has(expectedId);
        if (await shouldDownloadCloudFile(file, hasLocal)) {
          const remote = await readCloudJsonFile<Partial<InspectionSessionRecord>>(file.id);
          const norm = normalizeSessionRecord(remote, expectedId);
          await saveLocalSession(norm);
          await rememberCloudFileModified(file);
          localMap.set(norm.id, norm);
        }
      }
      outletSessions = Array.from(localMap.values()).filter(
        (s) => s.inspectionDate >= recentCutoff
      );
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not refresh outlet sessions while recomputing issues:', error);
      }
    }
  }

  outletSessions.sort(
    (a, b) =>
      a.inspectionDate.localeCompare(b.inspectionDate) ||
      (a.batchType === 'morning' ? 0 : 1) - (b.batchType === 'morning' ? 0 : 1)
  );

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
  await markCacheFresh(`open_issues_${outletId}_at`);
  await invalidateCacheKey('admin_open_issues_at');

  if (navigator.onLine && hasCloudStorageAccess()) {
    try {
      await Promise.all([
        persistOpenIssuesToFirestore(nextIssues),
        upsertCloudJsonFile(openIssuesCloudFileName(outletId), nextIssues, {
          kind: 'open_issues',
          outletId,
        }),
      ]);
      notifyCloudSync('open_issues');
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not update recomputed open issues on Cloud Storage:', error);
      }
    }
  }
}

export async function checkExistingSessionStatus(
  sessionId: string
): Promise<'none' | 'locked' | 'reopened'> {
  if (navigator.onLine && auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, 'inspection_sessions', sessionId));
      if (snap.exists()) {
        const norm = normalizeSessionRecord(
          snap.data() as Partial<InspectionSessionRecord> & {
            updatedAt?: unknown;
            submittedAt?: unknown;
          },
          sessionId
        );
        await saveLocalSession(norm);
        return norm.status;
      }
    } catch {
      // Fall back to local/GCS check
    }
  }
  const local = await getLocalSession(sessionId);
  if (local) {
    return local.status;
  }
  if (!navigator.onLine || !hasCloudStorageAccess()) return 'none';
  const cacheKey = `session_check_${sessionId}_at`;
  if (await isCacheFresh(cacheKey, OPERATIONAL_CACHE_TTL_MS)) {
    return 'none';
  }
  try {
    const remote = await readCloudJsonByName<Partial<InspectionSessionRecord>>(
      sessionCloudFileName(sessionId)
    );
    await markCacheFresh(cacheKey);
    if (!remote) return 'none';
    const session = normalizeSessionRecord(remote.data, sessionId);
    await saveLocalSession(session);
    await rememberCloudFileModified(remote.file);
    return session.status;
  } catch {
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

function cleanSessionPayload(session: InspectionSessionRecord): InspectionSessionRecord {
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
    ...session,
    status: 'locked',
    supervisorApproved: true,
    checklistItems: cleanChecklist,
    appliances: cleanAppliances,
    containers: cleanContainers,
    absentStaff: cleanAbsentStaff,
    editHistory: cleanEditHistory,
    reopenHistory: session.reopenHistory || [],
    syncStatus: 'synced',
  };
}

function buildFirestoreSessionBase(payload: InspectionSessionRecord) {
  return stripUndefined({
    id: payload.id,
    inspectionDate: payload.inspectionDate,
    outletId: payload.outletId,
    outletName: payload.outletName,
    batchType: payload.batchType,
    supervisorUid: payload.supervisorUid,
    supervisorName: payload.supervisorName,
    supervisorEmail: payload.supervisorEmail,
    status: payload.status,
    originalSubmittedAtIso: payload.originalSubmittedAtIso,
    checklistItems: payload.checklistItems,
    appliances: payload.appliances,
    containers: payload.containers,
    absentStaff: payload.absentStaff || [],
    selfiePhoto: payload.selfiePhoto,
    selfieCapturedAt: payload.selfieCapturedAt,
    supervisorApproved: payload.supervisorApproved,
    summary: payload.summary,
    reopenHistory: payload.reopenHistory || [],
    editHistory: payload.editHistory || [],
  });
}

async function writeSessionToFirestore(
  payload: InspectionSessionRecord,
  options?: {
    mode?: 'submit' | 'supervisor_edit' | 'admin_edit';
  }
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  const mode = options?.mode || 'submit';
  const docRef = doc(db, 'inspection_sessions', payload.id);
  const base = buildFirestoreSessionBase(payload);

  try {
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      if (payload.supervisorUid === auth.currentUser.uid && payload.status === 'locked') {
        await setDoc(docRef, {
          ...base,
          submittedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      return;
    }

    const existing = snap.data() as { status?: string; supervisorUid?: string };
    if (mode === 'admin_edit') {
      await updateDoc(docRef, {
        status: 'locked',
        updatedAt: serverTimestamp(),
        checklistItems: base.checklistItems,
        appliances: base.appliances,
        containers: base.containers,
        absentStaff: base.absentStaff,
        summary: base.summary,
        editHistory: base.editHistory,
        editPin: MANAGEMENT_PIN,
      });
      return;
    }

    if (mode === 'supervisor_edit' || (existing.status === 'locked' && base.editHistory.length >= 1)) {
      await updateDoc(docRef, {
        updatedAt: serverTimestamp(),
        checklistItems: base.checklistItems,
        appliances: base.appliances,
        containers: base.containers,
        absentStaff: base.absentStaff,
        selfiePhoto: base.selfiePhoto,
        selfieCapturedAt: base.selfieCapturedAt,
        supervisorApproved: base.supervisorApproved,
        summary: base.summary,
        supervisorName: base.supervisorName,
        supervisorEmail: base.supervisorEmail,
        editHistory: base.editHistory,
      });
      return;
    }

    if (existing.status === 'reopened') {
      await updateDoc(docRef, {
        status: 'locked',
        updatedAt: serverTimestamp(),
        checklistItems: base.checklistItems,
        appliances: base.appliances,
        containers: base.containers,
        absentStaff: base.absentStaff,
        selfiePhoto: base.selfiePhoto,
        selfieCapturedAt: base.selfieCapturedAt,
        supervisorApproved: base.supervisorApproved,
        summary: base.summary,
        supervisorName: base.supervisorName,
        supervisorEmail: base.supervisorEmail,
        editHistory: base.editHistory,
      });
    }
  } catch (err) {
    console.warn('Firestore inspection_sessions write failed; GCS backup continues:', err);
  }
}

async function writeSessionToCloud(
  session: InspectionSessionRecord,
  options?: { mode?: 'submit' | 'supervisor_edit' | 'admin_edit' }
): Promise<void> {
  const payload = cleanSessionPayload(session);
  const [, file] = await Promise.all([
    writeSessionToFirestore(payload, options),
    upsertCloudJsonFile(sessionCloudFileName(session.id), payload, {
      kind: 'inspection_session',
      inspectionDate: payload.inspectionDate,
      outletId: payload.outletId,
      supervisorUid: payload.supervisorUid,
    }),
  ]);
  await rememberCloudFileModified(file);
}

export async function submitInspectionSession(
  session: InspectionSessionRecord
): Promise<{ synced: boolean; errorMessage?: string }> {
  if (!session.selfiePhoto || !session.selfiePhoto.startsWith('data:image/')) {
    throw new Error('Supervisor selfie image is mandatory before submitting the report.');
  }

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
  const lockedRecord: InspectionSessionRecord = {
    ...session,
    status: 'locked',
    absentStaff: session.absentStaff || [],
    editHistory: session.editHistory || [],
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalSession(lockedRecord);
  await deleteDraft(session.id);
  await invalidateCachePrefix(`admin_date_${lockedRecord.inspectionDate}_`);
  await invalidateCachePrefix(`sup_sessions_${lockedRecord.supervisorUid}_${lockedRecord.outletId}_`);
  await invalidateCachePrefix(`mgr_sessions_${lockedRecord.outletId}_`);
  await invalidateCacheKey(`session_check_${lockedRecord.id}_at`);

  if (canSyncCloud) {
    try {
      await writeSessionToCloud(lockedRecord, { mode: 'submit' });
      await syncOutletOpenIssues(lockedRecord);
      await saveLocalSession({ ...lockedRecord, syncStatus: 'synced' });
      await removeQueuedSyncItem(lockedRecord.id);
      notifyCloudSync(['sessions', 'open_issues', 'manager']);
      return { synced: true };
    } catch (err) {
      console.warn('Failed to upload inspection session to Cloud Storage; queued offline:', err);
      await queueSessionForSync({ ...lockedRecord, syncStatus: 'pending_sync' });
      await saveLocalSession({ ...lockedRecord, syncStatus: 'pending_sync' });
      return {
        synced: false,
        errorMessage: err instanceof Error ? err.message : 'Cloud Storage upload failed.',
      };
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
}): Promise<{ session: InspectionSessionRecord; synced: boolean; errorMessage?: string }> {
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

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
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
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalSession(updatedSession);
  await deleteDraft(updatedSession.id);
  await invalidateCachePrefix(`admin_date_${updatedSession.inspectionDate}_`);
  await invalidateCachePrefix(`sup_sessions_${updatedSession.supervisorUid}_${updatedSession.outletId}_`);
  await invalidateCachePrefix(`mgr_sessions_${updatedSession.outletId}_`);
  await invalidateCacheKey(`session_check_${updatedSession.id}_at`);

  if (canSyncCloud) {
    try {
      await writeSessionToCloud(updatedSession, {
        mode: editedByRole === 'admin' ? 'admin_edit' : 'supervisor_edit',
      });
      await recomputeOutletOpenIssues(updatedSession.outletId);
      await saveLocalSession({ ...updatedSession, syncStatus: 'synced' });
      await removeQueuedSyncItem(updatedSession.id);
      notifyCloudSync(['sessions', 'open_issues', 'manager']);
      return { session: { ...updatedSession, syncStatus: 'synced' }, synced: true };
    } catch (err) {
      console.warn('Failed to upload edited session to Cloud Storage; queued offline:', err);
      await queueSessionForSync({ ...updatedSession, syncStatus: 'pending_sync' });
      await saveLocalSession({ ...updatedSession, syncStatus: 'pending_sync' });
      return {
        session: { ...updatedSession, syncStatus: 'pending_sync' },
        synced: false,
        errorMessage: err instanceof Error ? err.message : 'Cloud Storage upload failed.',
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
  await deleteLocalSession(session.id);
  await deleteDraft(session.id);
  await removeQueuedSyncItem(session.id);
  await invalidateCachePrefix(`admin_date_${session.inspectionDate}_`);
  await invalidateCachePrefix(`sup_sessions_${session.supervisorUid}_${session.outletId}_`);
  await invalidateCachePrefix(`mgr_sessions_${session.outletId}_`);
  await invalidateCacheKey(`session_check_${session.id}_at`);

  if (navigator.onLine && hasCloudStorageAccess()) {
    await Promise.all([
      deleteDoc(doc(db, 'inspection_sessions', session.id)).catch((err) => {
        console.warn('Could not delete session from Firestore:', err);
      }),
      deleteCloudFileByName(sessionCloudFileName(session.id)),
    ]);
    await recomputeOutletOpenIssues(session.outletId);
    notifyCloudSync(['sessions', 'open_issues', 'manager']);
  }
}

export async function drainPendingSyncQueue(): Promise<number> {
  if (!navigator.onLine || !auth.currentUser || !hasCloudStorageAccess()) return 0;
  const queued = await getQueuedSyncItems();
  let syncedCount = 0;
  for (const item of queued) {
    if (!hasCloudStorageAccess()) break;
    if (item.session.supervisorUid !== auth.currentUser.uid) continue;
    try {
      await writeSessionToCloud(item.session, { mode: 'submit' });
      await syncOutletOpenIssues(item.session);
      await saveLocalSession({ ...item.session, syncStatus: 'synced' });
      await removeQueuedSyncItem(item.id);
      await invalidateCachePrefix(`admin_date_${item.session.inspectionDate}_`);
      await invalidateCachePrefix(`sup_sessions_${item.session.supervisorUid}_${item.session.outletId}_`);
      await invalidateCachePrefix(`mgr_sessions_${item.session.outletId}_`);
      syncedCount++;
    } catch (err) {
      if (isCloudStorageAuthError(err)) break;
      console.error('Failed to drain sync item to Cloud Storage:', item.id, err);
    }
  }
  if (syncedCount > 0) {
    notifyCloudSync(['sessions', 'open_issues', 'manager']);
  }
  return syncedCount;
}

export interface PaginatedSessionsResult {
  items: InspectionSessionRecord[];
  nextPageToken: string | null;
}

export async function loadSupervisorOutletSessionsPage(params: {
  supervisorUid: string;
  outletId: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedSessionsResult> {
  const {
    supervisorUid,
    outletId,
    dateFilter,
    pageSize = DEFAULT_CLOUD_PAGE_SIZE,
    pageToken = null,
    forceRefresh = false,
  } = params;

  const cleanDate = dateFilter?.trim() || '';
  let localRows = await getScopedSupervisorSessions(supervisorUid, outletId);
  if (cleanDate) {
    localRows = localRows.filter((s) => s.inspectionDate === cleanDate);
  }

  if (!navigator.onLine || !hasCloudStorageAccess()) {
    return { items: localRows, nextPageToken: null };
  }

  const cacheKey = `sup_sessions_${supervisorUid}_${outletId}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  if (
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, OPERATIONAL_CACHE_TTL_MS))
  ) {
    return { items: localRows, nextPageToken: null };
  }

  try {
    const merged = new Map<string, InspectionSessionRecord>();
    for (const s of localRows) {
      merged.set(s.id, s);
    }

    let nextPageToken: string | null = null;
    if (cleanDate) {
      for (const batch of ['morning', 'evening'] as const) {
        const expectedId = `${cleanDate}__${outletId}__${batch}`;
        const existing = merged.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;
        const remote = await readCloudJsonByName<Partial<InspectionSessionRecord>>(
          sessionCloudFileName(expectedId)
        );
        if (remote) {
          const norm = normalizeSessionRecord(remote.data, expectedId);
          await saveLocalSession(norm);
          await rememberCloudFileModified(remote.file);
          merged.set(norm.id, norm);
        } else if (existing?.syncStatus === 'synced') {
          await deleteLocalSession(expectedId);
          merged.delete(expectedId);
        }
      }
    } else {
      const listed = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/sessions_by_outlet/${outletId}`,
        pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, pageSize),
        pageToken,
      });
      nextPageToken = listed.nextPageToken;

      const remoteIds = new Set<string>();
      for (const file of listed.files) {
        const expectedId = file.name.replace(/^session__/, '').replace(/\.json$/, '');
        remoteIds.add(expectedId);
        const existing = merged.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<InspectionSessionRecord>>(file.id);
          const norm = normalizeSessionRecord(remote, expectedId);
          await saveLocalSession(norm);
          await rememberCloudFileModified(file);
          merged.set(norm.id, norm);
        }
      }

      if (!pageToken && !nextPageToken) {
        for (const [localId, localRec] of Array.from(merged.entries())) {
          if (localRec.syncStatus === 'synced' && !remoteIds.has(localId)) {
            await deleteLocalSession(localId);
            merged.delete(localId);
          }
        }
      }
    }

    if (!pageToken) {
      await markCacheFresh(cacheKey);
      await setAppState(`${cacheKey}_synced`, '1');
    }

    const filtered = Array.from(merged.values())
      .filter(
        (s) =>
          s.outletId === outletId &&
          s.supervisorUid === supervisorUid &&
          (!cleanDate || s.inspectionDate === cleanDate)
      )
      .sort(
        (a, b) =>
          b.inspectionDate.localeCompare(a.inspectionDate) ||
          b.batchType.localeCompare(a.batchType)
      );

    return { items: filtered, nextPageToken };
  } catch (error) {
    if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
      console.warn('Supervisor session sync from Cloud Storage fell back to local cache:', error);
    }
    return { items: localRows, nextPageToken: null };
  }
}

export function subscribeSupervisorOutletSessions(
  supervisorUid: string,
  outletId: string,
  onUpdate: (sessions: InspectionSessionRecord[]) => void,
  options?: { activeSessionId?: string; reportDate?: string }
): () => void {
  let active = true;
  const sessionMap = new Map<string, InspectionSessionRecord>();

  const emitSorted = () => {
    if (!active) return;
    const rows = Array.from(sessionMap.values())
      .filter((s) => s.outletId === outletId)
      .sort(
        (a, b) =>
          b.inspectionDate.localeCompare(a.inspectionDate) ||
          b.batchType.localeCompare(a.batchType)
      );
    onUpdate(rows);
  };

  const loadInitial = async () => {
    const localRows = await getScopedSupervisorSessions(supervisorUid, outletId);
    if (!active) return;
    localRows.forEach((r) => sessionMap.set(r.id, r));
    emitSorted();

    const { items } = await loadSupervisorOutletSessionsPage({
      supervisorUid,
      outletId,
      pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    });
    if (!active) return;
    items.forEach((r) => {
      const curr = sessionMap.get(r.id);
      if (!curr || curr.updatedAtIso <= r.updatedAtIso) {
        sessionMap.set(r.id, r);
      }
    });
    emitSorted();
  };

  void loadInitial();

  const unsubs: Array<() => void> = [];
  if (auth.currentUser) {
    const supQuery = query(
      collection(db, 'inspection_sessions'),
      where('supervisorUid', '==', supervisorUid),
      limit(50)
    );
    unsubs.push(
      onSnapshot(
        supQuery,
        (snapshot) => {
          if (!active) return;
          for (const change of snapshot.docChanges()) {
            const raw = change.doc.data() as Partial<InspectionSessionRecord> & {
              updatedAt?: unknown;
              submittedAt?: unknown;
            };
            const norm = normalizeSessionRecord(raw, change.doc.id);
            if (norm.outletId !== outletId) continue;
            if (change.type === 'removed') {
              sessionMap.delete(norm.id);
              void deleteLocalSession(norm.id);
            } else {
              const curr = sessionMap.get(norm.id);
              if (curr?.syncStatus !== 'pending_sync') {
                sessionMap.set(norm.id, norm);
                void saveLocalSession(norm);
              }
            }
          }
          emitSorted();
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.LIST, 'inspection_sessions');
        }
      )
    );

    const watchedDocIds = new Set<string>();
    if (options?.activeSessionId) {
      watchedDocIds.add(options.activeSessionId);
    }
    if (options?.reportDate) {
      watchedDocIds.add(`${options.reportDate}__${outletId}__morning`);
      watchedDocIds.add(`${options.reportDate}__${outletId}__evening`);
    }

    for (const docId of watchedDocIds) {
      unsubs.push(
        onSnapshot(
          doc(db, 'inspection_sessions', docId),
          (snap) => {
            if (!active) return;
            if (!snap.exists()) {
              const curr = sessionMap.get(docId);
              if (curr && curr.syncStatus === 'synced') {
                sessionMap.delete(docId);
                void deleteLocalSession(docId);
                emitSorted();
              }
              return;
            }
            const norm = normalizeSessionRecord(
              snap.data() as Partial<InspectionSessionRecord> & {
                updatedAt?: unknown;
                submittedAt?: unknown;
              },
              docId
            );
            if (norm.outletId !== outletId) return;
            const curr = sessionMap.get(norm.id);
            if (curr?.syncStatus !== 'pending_sync') {
              sessionMap.set(norm.id, norm);
              void saveLocalSession(norm);
              emitSorted();
            }
          },
          (err) => {
            reportFirestoreListenerError(
              err,
              OperationType.GET,
              `inspection_sessions/${docId}`
            );
          }
        )
      );
    }
  }

  return () => {
    active = false;
    unsubs.forEach((u) => u());
  };
}

export async function loadAdminSessionsPage(params: {
  inspectionDate: string;
  outletId?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedSessionsResult> {
  const {
    inspectionDate,
    outletId,
    pageSize = DEFAULT_CLOUD_PAGE_SIZE,
    pageToken = null,
    forceRefresh = false,
  } = params;

  const cleanOutlet = outletId && outletId !== 'all' ? outletId : '';
  let localRows = await getLocalSessionsByDate(inspectionDate);
  if (cleanOutlet) {
    localRows = localRows.filter((s) => s.outletId === cleanOutlet);
  }

  if (!navigator.onLine || !hasCloudStorageAccess()) {
    return { items: localRows, nextPageToken: null };
  }

  const today = getTodayDateString();
  const ttl =
    inspectionDate < today ? ADMIN_PAST_DATE_TTL_MS : OPERATIONAL_CACHE_TTL_MS;
  const cacheKey = `admin_date_${inspectionDate}_${cleanOutlet || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';

  if (
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, ttl))
  ) {
    return { items: localRows, nextPageToken: null };
  }

  try {
    const merged = new Map<string, InspectionSessionRecord>();
    for (const row of localRows) {
      merged.set(row.id, row);
    }

    let nextPageToken: string | null = null;
    if (cleanOutlet) {
      for (const batch of ['morning', 'evening'] as const) {
        const expectedId = `${inspectionDate}__${cleanOutlet}__${batch}`;
        const existing = merged.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;
        const remote = await readCloudJsonByName<Partial<InspectionSessionRecord>>(
          sessionCloudFileName(expectedId)
        );
        if (remote) {
          const norm = normalizeSessionRecord(remote.data, expectedId);
          await saveLocalSession(norm);
          await rememberCloudFileModified(remote.file);
          merged.set(norm.id, norm);
        } else if (existing?.syncStatus === 'synced') {
          await deleteLocalSession(expectedId);
          merged.delete(expectedId);
        }
      }
    } else {
      const listed = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/sessions_by_date/${inspectionDate}`,
        pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, pageSize),
        pageToken,
      });
      nextPageToken = listed.nextPageToken;

      const remoteIds = new Set<string>();
      for (const file of listed.files) {
        const expectedId = file.name.replace(/^session__/, '').replace(/\.json$/, '');
        remoteIds.add(expectedId);
        const existing = merged.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<InspectionSessionRecord>>(file.id);
          const norm = normalizeSessionRecord(remote, expectedId);
          await saveLocalSession(norm);
          await rememberCloudFileModified(file);
          merged.set(norm.id, norm);
        }
      }

      // If complete folder fit in page 1, reconcile any remote deletions
      if (!pageToken && !nextPageToken) {
        for (const [localId, localRec] of Array.from(merged.entries())) {
          if (localRec.syncStatus === 'synced' && !remoteIds.has(localId)) {
            await deleteLocalSession(localId);
            merged.delete(localId);
          }
        }
      }
    }

    if (!pageToken) {
      await markCacheFresh(cacheKey);
      await setAppState(`${cacheKey}_synced`, '1');
    }

    const filtered = Array.from(merged.values()).filter(
      (s) =>
        s.inspectionDate === inspectionDate &&
        (!cleanOutlet || s.outletId === cleanOutlet)
    );
    return { items: filtered, nextPageToken };
  } catch (error) {
    if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
      console.warn('Admin sessions Cloud Storage fetch fell back to local cache:', error);
    }
    return { items: localRows, nextPageToken: null };
  }
}

export async function refreshAdminSessionsByDate(
  inspectionDate: string,
  forceRefresh = false,
  outletId?: string
): Promise<InspectionSessionRecord[]> {
  const { items } = await loadAdminSessionsPage({
    inspectionDate,
    outletId,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh,
  });
  return items;
}

export function subscribeAdminSessionsByDate(
  inspectionDate: string,
  onUpdate: (sessions: InspectionSessionRecord[]) => void,
  outletId?: string
): () => void {
  let active = true;
  const cleanOutlet = outletId && outletId !== 'all' ? outletId : '';
  const sessionMap = new Map<string, InspectionSessionRecord>();

  const emitFiltered = () => {
    if (!active) return;
    const rows = Array.from(sessionMap.values()).filter(
      (s) =>
        s.inspectionDate === inspectionDate &&
        (!cleanOutlet || s.outletId === cleanOutlet)
    );
    onUpdate(rows);
  };

  getLocalSessionsByDate(inspectionDate).then(async (cached) => {
    if (!active) return;
    cached.forEach((s) => sessionMap.set(s.id, s));
    emitFiltered();

    if (!navigator.onLine || !hasCloudStorageAccess()) return;
    const updated = await refreshAdminSessionsByDate(
      inspectionDate,
      false,
      cleanOutlet || undefined
    );
    if (!active) return;
    updated.forEach((s) => {
      const curr = sessionMap.get(s.id);
      if (!curr || curr.updatedAtIso <= s.updatedAtIso) {
        sessionMap.set(s.id, s);
      }
    });
    emitFiltered();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = query(
      collection(db, 'inspection_sessions'),
      where('inspectionDate', '==', inspectionDate),
      limit(60)
    );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeSessionRecord(
            change.doc.data() as Partial<InspectionSessionRecord> & {
              updatedAt?: unknown;
              submittedAt?: unknown;
            },
            change.doc.id
          );
          if (change.type === 'removed') {
            sessionMap.delete(norm.id);
            void deleteLocalSession(norm.id);
          } else {
            const curr = sessionMap.get(norm.id);
            if (curr?.syncStatus !== 'pending_sync') {
              sessionMap.set(norm.id, norm);
              void saveLocalSession(norm);
            }
          }
        }
        emitFiltered();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'inspection_sessions');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

export async function reopenLockedSession(
  session: InspectionSessionRecord,
  managerName: string,
  reason: string,
  pin: string
): Promise<InspectionSessionRecord> {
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

  let baseHistory = session.reopenHistory || [];
  if (navigator.onLine && auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, 'inspection_sessions', session.id));
      if (snap.exists()) {
        const remoteHistory = (snap.data() as { reopenHistory?: ReopenRecord[] })
          .reopenHistory;
        if (Array.isArray(remoteHistory)) {
          baseHistory = remoteHistory;
        }
      }
    } catch {
      // keep session.reopenHistory
    }
  }

  const nextHistory = [...baseHistory, reopenEntry];
  const updated: InspectionSessionRecord = {
    ...session,
    status: 'reopened',
    reopenHistory: nextHistory,
    updatedAtIso: reopenEntry.reopenedAtIso,
    syncStatus: navigator.onLine && hasCloudStorageAccess() ? 'synced' : 'pending_sync',
  };

  await invalidateCachePrefix(`admin_date_${session.inspectionDate}_`);
  await invalidateCachePrefix(`sup_sessions_${session.supervisorUid}_${session.outletId}_`);
  await invalidateCachePrefix(`mgr_sessions_${session.outletId}_`);
  await invalidateCacheKey(`session_check_${session.id}_at`);
  await saveLocalSession(updated);

  if (navigator.onLine && hasCloudStorageAccess()) {
    try {
      const docRef = doc(db, 'inspection_sessions', session.id);
      const firestoreReopen = getDoc(docRef)
        .then((snap) => {
          if (!snap.exists()) return;
          return updateDoc(
            docRef,
            stripUndefined({
              status: 'reopened',
              reopenHistory: nextHistory,
              updatedAt: serverTimestamp(),
              reopenPin: pin,
            })
          );
        })
        .catch((err) => {
          console.warn('Firestore reopen update failed; GCS backup continues:', err);
        });

      const [, file] = await Promise.all([
        firestoreReopen,
        upsertCloudJsonFile(sessionCloudFileName(session.id), updated, {
          kind: 'inspection_session',
          inspectionDate: updated.inspectionDate,
          outletId: updated.outletId,
          supervisorUid: updated.supervisorUid,
        }),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync(['sessions', 'manager']);
      return updated;
    } catch {
      const pending = { ...updated, syncStatus: 'pending_sync' as const };
      await saveLocalSession(pending);
      await queueSessionForSync(pending);
      return pending;
    }
  } else {
    const pending = { ...updated, syncStatus: 'pending_sync' as const };
    await saveLocalSession(pending);
    await queueSessionForSync(pending);
    return pending;
  }
}
