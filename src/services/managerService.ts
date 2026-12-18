import {
  collection,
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
  EditHistoryEntry,
  InspectionSessionRecord,
  IssueTargetKind,
  ManagerWorkResolution,
  OutletOpenIssues,
  PhotoEvidence,
  ShopComplaintRecord,
} from '../types/audit';
import { computeSessionSummary } from '../utils/sessionDiff';
import { notifyCloudSync } from '../utils/syncEvents';
import { openIssuesCloudFileName, sessionCloudFileName } from './auditService';
import {
  CloudFileMeta,
  DEFAULT_CLOUD_PAGE_SIZE,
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
  getAllLocalManagerResolutions,
  getAllLocalOpenIssues,
  getAllLocalSessionsByOutlet,
  getAllLocalShopComplaints,
  getAppState,
  getCachedOpenIssues,
  getLocalManagerResolutionsByOutlet,
  getLocalShopComplaintsByOutlet,
  invalidateCacheKey,
  invalidateCachePrefix,
  isCacheFresh,
  markCacheFresh,
  queueSessionForSync,
  saveCachedOpenIssues,
  saveLocalManagerResolution,
  saveLocalSession,
  saveLocalShopComplaint,
  setAppState,
} from './offlineDb';

const MANAGER_CACHE_TTL_MS = 5 * 1000;

export function resolutionCloudFileName(outletId: string, id: string): string {
  return `mgr_res__${outletId}__${id}.json`;
}

export function complaintCloudFileName(outletId: string, id: string): string {
  return `complaint__${outletId}__${id}.json`;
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

function getCutoffDateString(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

export interface PaginatedListResult<T> {
  items: T[];
  nextPageToken: string | null;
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

function normalizeSession(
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
    updatedAtIso: tsToIso(data.updatedAt, String(data.updatedAtIso || originalIso)),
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

function normalizeResolution(
  data: Partial<ManagerWorkResolution> & { createdAt?: unknown },
  fallbackId = ''
): ManagerWorkResolution {
  const resolvedIso = String(
    data.resolvedAtIso || tsToIso(data.createdAt, new Date().toISOString())
  );
  return {
    id: String(data.id || fallbackId),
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

function normalizeComplaint(
  data: Partial<ShopComplaintRecord> & { updatedAt?: unknown },
  fallbackId = ''
): ShopComplaintRecord {
  const createdIso = String(data.createdAtIso || new Date().toISOString());
  return {
    id: String(data.id || fallbackId),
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

export async function loadOutletSessionsForManagerPage(params: {
  outletId: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<InspectionSessionRecord>> {
  const {
    outletId,
    dateFilter,
    pageSize = DEFAULT_CLOUD_PAGE_SIZE,
    pageToken = null,
    forceRefresh = false,
  } = params;
  const cleanDate = dateFilter?.trim() || '';

  let localRows: InspectionSessionRecord[] = [];
  try {
    localRows = await getAllLocalSessionsByOutlet(outletId);
    if (cleanDate) {
      localRows = localRows.filter((r) => r.inspectionDate === cleanDate);
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `mgr_sessions_${outletId}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const recentCutoff = getCutoffDateString(7);
      const map = new Map<string, InspectionSessionRecord>();
      localRows.forEach((r) => map.set(r.id, r));

      if (cleanDate) {
        const expectedIds = [
          `${cleanDate}__${outletId}__morning`,
          `${cleanDate}__${outletId}__evening`,
        ];
        const results = await Promise.all(
          expectedIds.map(async (id) => {
            const existing = map.get(id);
            if (existing?.syncStatus === 'pending_sync') return null;
            return readCloudJsonByName<Partial<InspectionSessionRecord>>(
              sessionCloudFileName(id)
            );
          })
        );
        for (let i = 0; i < results.length; i++) {
          const remote = results[i];
          if (!remote) continue;
          const norm = normalizeSession(remote.data, expectedIds[i]);
          await saveLocalSession(norm);
          await rememberCloudFileModified(remote.file);
          map.set(norm.id, norm);
        }
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
        const items = Array.from(map.values())
          .filter((r) => r.inspectionDate === cleanDate)
          .sort(
            (a, b) =>
              b.inspectionDate.localeCompare(a.inspectionDate) ||
              b.batchType.localeCompare(a.batchType)
          );
        return { items, nextPageToken: null };
      }

      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/sessions_by_outlet/${outletId}`,
        pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, pageSize),
        pageToken,
      });

      for (const file of files) {
        const expectedId = file.name.replace(/^session__/, '').replace(/\.json$/, '');
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<InspectionSessionRecord>>(file.id);
          const norm = normalizeSession(remote, expectedId);
          if (norm.inspectionDate >= recentCutoff) {
            await saveLocalSession(norm);
            await rememberCloudFileModified(file);
            map.set(norm.id, norm);
          }
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values()).sort(
        (a, b) =>
          b.inspectionDate.localeCompare(a.inspectionDate) ||
          b.batchType.localeCompare(a.batchType)
      );
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not load sessions for manager from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadOutletSessionsForManager(
  outletId: string,
  options?: { forceRefresh?: boolean; dateFilter?: string }
): Promise<InspectionSessionRecord[]> {
  const { items } = await loadOutletSessionsForManagerPage({
    outletId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export function subscribeOutletSessionsForManager(
  outletId: string,
  onUpdate: (sessions: InspectionSessionRecord[]) => void,
  dateFilter?: string
): () => void {
  let active = true;
  const cleanDate = dateFilter?.trim() || '';
  const map = new Map<string, InspectionSessionRecord>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter((s) => s.outletId === outletId && (!cleanDate || s.inspectionDate === cleanDate))
      .sort(
        (a, b) =>
          b.inspectionDate.localeCompare(a.inspectionDate) ||
          b.batchType.localeCompare(a.batchType)
      );
    onUpdate(rows);
  };

  loadOutletSessionsForManagerPage({
    outletId,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((s) => {
      const curr = map.get(s.id);
      if (!curr || curr.updatedAtIso <= s.updatedAtIso) {
        map.set(s.id, s);
      }
    });
    emit();
  });

  const unsubs: Array<() => void> = [];
  if (auth.currentUser) {
    if (cleanDate) {
      for (const batch of ['morning', 'evening'] as const) {
        const docId = `${cleanDate}__${outletId}__${batch}`;
        unsubs.push(
          onSnapshot(
            doc(db, 'inspection_sessions', docId),
            (snap) => {
              if (!active || !snap.exists()) return;
              const norm = normalizeSession(
                snap.data() as Partial<InspectionSessionRecord> & {
                  updatedAt?: unknown;
                  submittedAt?: unknown;
                },
                docId
              );
              if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
                map.set(norm.id, norm);
                void saveLocalSession(norm);
                emit();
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
    } else {
      const q = query(
        collection(db, 'inspection_sessions'),
        where('outletId', '==', outletId),
        limit(50)
      );
      unsubs.push(
        onSnapshot(
          q,
          (snapshot) => {
            if (!active) return;
            for (const change of snapshot.docChanges()) {
              const norm = normalizeSession(
                change.doc.data() as Partial<InspectionSessionRecord> & {
                  updatedAt?: unknown;
                  submittedAt?: unknown;
                },
                change.doc.id
              );
              if (change.type === 'removed') {
                if (map.get(norm.id)?.syncStatus === 'synced') {
                  map.delete(norm.id);
                }
              } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
                map.set(norm.id, norm);
                void saveLocalSession(norm);
              }
            }
            emit();
          },
          (err) => {
            reportFirestoreListenerError(err, OperationType.LIST, 'inspection_sessions');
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

export async function loadManagerResolutionsPage(params: {
  outletId: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<ManagerWorkResolution>> {
  const {
    outletId,
    dateFilter,
    pageSize = DEFAULT_CLOUD_PAGE_SIZE,
    pageToken = null,
    forceRefresh = false,
  } = params;
  const cleanDate = dateFilter?.trim() || '';

  let localRows: ManagerWorkResolution[] = [];
  try {
    localRows = await getLocalManagerResolutionsByOutlet(outletId);
    if (cleanDate) {
      localRows = localRows.filter(
        (r) => r.resolvedAtIso.slice(0, 10) === cleanDate || r.reportedDate === cleanDate
      );
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `mgr_res_${outletId}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/manager_resolutions_by_outlet/${outletId}`,
        pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, pageSize),
        pageToken,
      });

      const map = new Map<string, ManagerWorkResolution>();
      localRows.forEach((r) => map.set(r.id, r));

      for (const file of files) {
        const parts = file.name.replace(/\.json$/, '').split('__');
        const expectedId = parts.slice(2).join('__');
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<ManagerWorkResolution>>(file.id);
          const norm = normalizeResolution(remote, expectedId);
          await saveLocalManagerResolution(norm);
          await rememberCloudFileModified(file);
          map.set(norm.id, norm);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values())
        .filter(
          (r) =>
            !cleanDate ||
            r.resolvedAtIso.slice(0, 10) === cleanDate ||
            r.reportedDate === cleanDate
        )
        .sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not fetch manager resolutions from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadManagerResolutions(
  outletId: string,
  options?: { forceRefresh?: boolean; dateFilter?: string }
): Promise<ManagerWorkResolution[]> {
  const { items } = await loadManagerResolutionsPage({
    outletId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export function subscribeManagerResolutions(
  outletId: string,
  onUpdate: (items: ManagerWorkResolution[]) => void,
  dateFilter?: string
): () => void {
  let active = true;
  const cleanDate = dateFilter?.trim() || '';
  const map = new Map<string, ManagerWorkResolution>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter(
        (r) =>
          r.outletId === outletId &&
          (!cleanDate ||
            r.resolvedAtIso.slice(0, 10) === cleanDate ||
            r.reportedDate === cleanDate)
      )
      .sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
    onUpdate(rows);
  };

  loadManagerResolutionsPage({
    outletId,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((r) => {
      if (!map.has(r.id)) map.set(r.id, r);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = query(
      collection(db, 'manager_resolutions'),
      where('outletId', '==', outletId),
      limit(50)
    );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeResolution(
            change.doc.data() as Partial<ManagerWorkResolution> & {
              createdAt?: unknown;
            },
            change.doc.id
          );
          if (change.type === 'removed') {
            if (map.get(norm.id)?.syncStatus === 'synced') {
              map.delete(norm.id);
            }
          } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
            map.set(norm.id, norm);
            void saveLocalManagerResolution(norm);
          }
        }
        emit();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'manager_resolutions');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

export async function loadShopComplaintsPage(params: {
  outletId: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<ShopComplaintRecord>> {
  const {
    outletId,
    dateFilter,
    pageSize = DEFAULT_CLOUD_PAGE_SIZE,
    pageToken = null,
    forceRefresh = false,
  } = params;
  const cleanDate = dateFilter?.trim() || '';

  let localRows: ShopComplaintRecord[] = [];
  try {
    localRows = await getLocalShopComplaintsByOutlet(outletId);
    if (cleanDate) {
      localRows = localRows.filter((c) => c.createdAtIso.slice(0, 10) === cleanDate);
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `mgr_cmp_${outletId}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/complaints_by_outlet/${outletId}`,
        pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, pageSize),
        pageToken,
      });

      const map = new Map<string, ShopComplaintRecord>();
      localRows.forEach((c) => map.set(c.id, c));

      for (const file of files) {
        const parts = file.name.replace(/\.json$/, '').split('__');
        const expectedId = parts.slice(2).join('__');
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<ShopComplaintRecord>>(file.id);
          const norm = normalizeComplaint(remote, expectedId);
          await saveLocalShopComplaint(norm);
          await rememberCloudFileModified(file);
          map.set(norm.id, norm);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values())
        .filter((c) => !cleanDate || c.createdAtIso.slice(0, 10) === cleanDate)
        .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not fetch shop complaints from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadShopComplaints(
  outletId: string,
  options?: { forceRefresh?: boolean; dateFilter?: string }
): Promise<ShopComplaintRecord[]> {
  const { items } = await loadShopComplaintsPage({
    outletId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export function subscribeShopComplaints(
  outletId: string,
  onUpdate: (items: ShopComplaintRecord[]) => void,
  dateFilter?: string
): () => void {
  let active = true;
  const cleanDate = dateFilter?.trim() || '';
  const map = new Map<string, ShopComplaintRecord>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter(
        (c) =>
          c.outletId === outletId &&
          (!cleanDate || c.createdAtIso.slice(0, 10) === cleanDate)
      )
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    onUpdate(rows);
  };

  loadShopComplaintsPage({
    outletId,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = query(
      collection(db, 'shop_complaints'),
      where('outletId', '==', outletId),
      limit(50)
    );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeComplaint(
            change.doc.data() as Partial<ShopComplaintRecord> & {
              updatedAt?: unknown;
            },
            change.doc.id
          );
          if (change.type === 'removed') {
            if (map.get(norm.id)?.syncStatus === 'synced') {
              map.delete(norm.id);
            }
          } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
            map.set(norm.id, norm);
            void saveLocalShopComplaint(norm);
          }
        }
        emit();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'shop_complaints');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

async function persistResolutionToFirestore(res: ManagerWorkResolution): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    await setDoc(
      doc(db, 'manager_resolutions', res.id),
      stripUndefined({
        id: res.id,
        outletId: res.outletId,
        outletName: res.outletName,
        issueKind: res.issueKind,
        issueTitle: res.issueTitle,
        originalFailDetails: res.originalFailDetails,
        reportedDate: res.reportedDate,
        workDoneSummary: res.workDoneSummary,
        managerNotes: res.managerNotes,
        photoEvidences: res.photoEvidences,
        managerUid: auth.currentUser.uid,
        managerName: res.managerName,
        managerEmail: res.managerEmail,
        resolvedAtIso: res.resolvedAtIso,
        createdAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Firestore manager_resolutions write failed; GCS backup continues:', err);
  }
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

  const resolvedUid = auth.currentUser?.uid || 'offline_manager_staff';
  const resolvedEmail = managerEmail || auth.currentUser?.email || 'offline-staff@local';

  const cleanDetails = (originalFailDetails || issueTitle).trim().slice(0, 320);
  const workDoneSummary = `Work done of (${cleanDetails})`;
  const workDoneNotesSuffix = managerNotes.trim()
    ? `${workDoneSummary} - ${managerNotes.trim()}`
    : workDoneSummary;
  const nowIso = new Date().toISOString();
  const cleanPhotos = cleanPhotoEvidences(photoEvidences);
  const resId = `res-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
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
    managerUid: resolvedUid,
    managerName: managerName.trim() || 'Manager',
    managerEmail: resolvedEmail,
    resolvedAtIso: nowIso,
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalManagerResolution(resolution);
  await invalidateCachePrefix(`mgr_res_${outletId}_`);
  await invalidateCachePrefix('admin_mgr_res_');

  // 1) Save permanent manager resolution log to Firestore + Google Cloud Storage
  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistResolutionToFirestore(resolution),
        upsertCloudJsonFile(
          resolutionCloudFileName(outletId, resId),
          { ...resolution, syncStatus: 'synced' },
          {
            kind: 'manager_resolution',
            outletId,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
    } catch {
      await saveLocalManagerResolution({ ...resolution, syncStatus: 'pending_sync' });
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
      syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
    };

    await saveLocalSession(updatedSession);
    await invalidateCachePrefix(`admin_date_${updatedSession.inspectionDate}_`);
    updatedSessions.push(updatedSession);

    if (canSyncCloud) {
      try {
        const docRef = doc(db, 'inspection_sessions', session.id);
        const firestoreUpdate = getDoc(docRef)
          .then((snap) => {
            if (!snap.exists()) return;
            const existing = snap.data() as {
              status?: string;
              editHistory?: EditHistoryEntry[];
            };
            if (existing.status !== 'locked') return;
            const existingHist = Array.isArray(existing.editHistory)
              ? existing.editHistory
              : [];
            const mergedHist = [...existingHist, historyEntry].slice(-40);
            return updateDoc(
              docRef,
              stripUndefined({
                updatedAt: serverTimestamp(),
                checklistItems: nextChecklist,
                appliances: nextAppliances,
                containers: nextContainers,
                summary: nextSummary,
                editHistory: mergedHist,
              })
            );
          })
          .catch((err) => {
            console.warn(
              'Firestore Action 5 session update failed; GCS backup continues:',
              err
            );
          });

        const [, file] = await Promise.all([
          firestoreUpdate,
          upsertCloudJsonFile(
            sessionCloudFileName(session.id),
            { ...updatedSession, syncStatus: 'synced' },
            {
              kind: 'inspection_session',
              inspectionDate: updatedSession.inspectionDate,
              outletId: updatedSession.outletId,
              supervisorUid: updatedSession.supervisorUid,
            }
          ),
        ]);
        await rememberCloudFileModified(file);
      } catch {
        const pendingCopy: InspectionSessionRecord = {
          ...updatedSession,
          syncStatus: 'pending_sync',
        };
        await saveLocalSession(pendingCopy);
        await queueSessionForSync(pendingCopy);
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

  // 3) Clear resolved item from open_issues so it does NOT carry forward tomorrow
  const cachedOpen = await getCachedOpenIssues(outletId);
  let remoteOpen: OutletOpenIssues | null = null;
  if (canSyncCloud) {
    try {
      const found = await readCloudJsonByName<OutletOpenIssues>(
        openIssuesCloudFileName(outletId)
      );
      if (found) {
        remoteOpen = {
          outletId,
          updatedAtIso: String(found.data.updatedAtIso || nowIso),
          openChecklistItems: Array.isArray(found.data.openChecklistItems)
            ? found.data.openChecklistItems
            : [],
          openAppliances: Array.isArray(found.data.openAppliances)
            ? found.data.openAppliances
            : [],
          openContainers: Array.isArray(found.data.openContainers)
            ? found.data.openContainers
            : [],
        };
      }
    } catch {
      // ignore remote open_issues fetch failure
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
  await invalidateCacheKey(`open_issues_${outletId}_at`);
  await invalidateCachePrefix(`mgr_sessions_${outletId}_`);
  await invalidateCacheKey('admin_open_issues_at');

  if (canSyncCloud) {
    try {
      await Promise.all([
        setDoc(
          doc(db, 'outlet_open_issues', outletId),
          stripUndefined({
            outletId,
            updatedAt: serverTimestamp(),
            openChecklistItems: nextOpen.openChecklistItems.slice(0, 30),
            openAppliances: nextOpen.openAppliances.slice(0, 30),
            openContainers: nextOpen.openContainers.slice(0, 20),
          })
        ).catch((err) => {
          console.warn('Firestore open_issues update failed; GCS backup continues:', err);
        }),
        upsertCloudJsonFile(openIssuesCloudFileName(outletId), nextOpen, {
          kind: 'open_issues',
          outletId,
        }),
      ]);
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not update open_issues on Google Cloud Storage after resolution:', error);
      }
    }
    notifyCloudSync(['manager', 'open_issues', 'sessions']);
  }

  return { resolution, updatedSessions };
}

async function persistComplaintToFirestore(
  complaint: ShopComplaintRecord,
  isResolveUpdate = false
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    const docRef = doc(db, 'shop_complaints', complaint.id);
    if (isResolveUpdate) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        await updateDoc(
          docRef,
          stripUndefined({
            status: complaint.status,
            workDoneNotes: complaint.workDoneNotes,
            workDonePhotos: complaint.workDonePhotos,
            resolvedByName: complaint.resolvedByName,
            resolvedAtIso: complaint.resolvedAtIso,
            updatedAt: serverTimestamp(),
          })
        );
        return;
      }
    }
    await setDoc(
      docRef,
      stripUndefined({
        id: complaint.id,
        outletId: complaint.outletId,
        outletName: complaint.outletName,
        title: complaint.title,
        category: complaint.category,
        remarks: complaint.remarks,
        photoEvidences: complaint.photoEvidences,
        status: complaint.status,
        createdByUid: auth.currentUser.uid,
        createdByName: complaint.createdByName,
        createdByEmail: complaint.createdByEmail,
        createdAtIso: complaint.createdAtIso,
        workDoneNotes: complaint.workDoneNotes,
        workDonePhotos: complaint.workDonePhotos,
        resolvedByName: complaint.resolvedByName,
        resolvedAtIso: complaint.resolvedAtIso,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Firestore shop_complaints write failed; GCS backup continues:', err);
  }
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
  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();

  const complaint: ShopComplaintRecord = {
    id,
    outletId: params.outletId,
    outletName: params.outletName,
    title: cleanTitle.slice(0, 160),
    category: (params.category || 'Maintenance & Repair').slice(0, 80),
    remarks: cleanRemarks.slice(0, 600),
    photoEvidences: cleanPhotoEvidences(params.photoEvidences),
    status: 'open',
    createdByUid: auth.currentUser?.uid || 'offline_manager_staff',
    createdByName: params.createdByName.trim() || 'Manager',
    createdByEmail: params.createdByEmail || auth.currentUser?.email || 'offline-staff@local',
    createdAtIso: nowIso,
    workDoneNotes: '',
    workDonePhotos: [],
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalShopComplaint(complaint);
  await invalidateCachePrefix(`mgr_cmp_${params.outletId}_`);
  await invalidateCachePrefix('admin_shop_cmp_');

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistComplaintToFirestore(complaint, false),
        upsertCloudJsonFile(
          complaintCloudFileName(complaint.outletId, complaint.id),
          { ...complaint, syncStatus: 'synced' },
          {
            kind: 'shop_complaint',
            outletId: complaint.outletId,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync('manager');
    } catch {
      const pending = { ...complaint, syncStatus: 'pending_sync' as const };
      await saveLocalShopComplaint(pending);
      return pending;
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
  const cleanNotes = params.workDoneNotes.trim();
  if (!cleanNotes) {
    throw new Error('Please enter Work Done notes before closing the complaint.');
  }

  const nowIso = new Date().toISOString();
  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
  const updated: ShopComplaintRecord = {
    ...params.complaint,
    status: 'work_done',
    workDoneNotes: cleanNotes.slice(0, 600),
    workDonePhotos: cleanPhotoEvidences(params.workDonePhotos),
    resolvedByName: params.resolvedByName.trim().slice(0, 100) || 'Manager',
    resolvedAtIso: nowIso,
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalShopComplaint(updated);
  await invalidateCachePrefix(`mgr_cmp_${updated.outletId}_`);
  await invalidateCachePrefix('admin_shop_cmp_');

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistComplaintToFirestore(updated, true),
        upsertCloudJsonFile(
          complaintCloudFileName(updated.outletId, updated.id),
          { ...updated, syncStatus: 'synced' },
          {
            kind: 'shop_complaint',
            outletId: updated.outletId,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync('manager');
    } catch {
      const pending = { ...updated, syncStatus: 'pending_sync' as const };
      await saveLocalShopComplaint(pending);
      return pending;
    }
  }

  return updated;
}

// ---------- Admin Cross-Outlet Read-Only Tracking Loaders ----------

export async function loadAllOpenIssuesForAdminPage(options?: {
  outletId?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<OutletOpenIssues>> {
  const outletId = options?.outletId && options.outletId !== 'all' ? options.outletId : '';
  const pageSize = Math.min(MAX_CLOUD_PAGE_SIZE, options?.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE);
  const pageToken = options?.pageToken ?? null;
  const forceRefresh = Boolean(options?.forceRefresh);

  let localRows: OutletOpenIssues[] = [];
  try {
    if (outletId) {
      const one = await getCachedOpenIssues(outletId);
      localRows = one ? [one] : [];
    } else {
      localRows = await getAllLocalOpenIssues();
    }
  } catch {
    localRows = [];
  }

  const cacheKey = outletId ? `open_issues_${outletId}_at` : 'admin_open_issues_at';
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      if (outletId) {
        const remote = await readCloudJsonByName<Partial<OutletOpenIssues>>(
          openIssuesCloudFileName(outletId)
        );
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
        if (!remote) {
          return { items: localRows, nextPageToken: null };
        }
        const parsed: OutletOpenIssues = {
          outletId: String(remote.data.outletId || outletId),
          updatedAtIso: String(remote.data.updatedAtIso || new Date().toISOString()),
          openChecklistItems: Array.isArray(remote.data.openChecklistItems)
            ? remote.data.openChecklistItems
            : [],
          openAppliances: Array.isArray(remote.data.openAppliances)
            ? remote.data.openAppliances
            : [],
          openContainers: Array.isArray(remote.data.openContainers)
            ? remote.data.openContainers
            : [],
        };
        await saveCachedOpenIssues(parsed);
        await rememberCloudFileModified(remote.file);
        return { items: [parsed], nextPageToken: null };
      }

      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/open_issues`,
        pageSize,
        pageToken,
      });

      const map = new Map<string, OutletOpenIssues>();
      localRows.forEach((r) => map.set(r.outletId, r));

      for (const file of files) {
        const expectedOutletId = file.name
          .replace(/^open_issues__/, '')
          .replace(/\.json$/, '');
        const existing = map.get(expectedOutletId);
        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const data = await readCloudJsonFile<Partial<OutletOpenIssues>>(file.id);
          const parsed: OutletOpenIssues = {
            outletId: String(data.outletId || expectedOutletId),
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
          await rememberCloudFileModified(file);
          map.set(parsed.outletId, parsed);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      return { items: Array.from(map.values()), nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not load all outlet open issues from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadAllOpenIssuesForAdmin(options?: {
  forceRefresh?: boolean;
  outletId?: string;
}): Promise<OutletOpenIssues[]> {
  const { items } = await loadAllOpenIssuesForAdminPage({
    outletId: options?.outletId,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export async function loadAllManagerResolutionsForAdminPage(options?: {
  outletId?: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<ManagerWorkResolution>> {
  const outletId = options?.outletId && options.outletId !== 'all' ? options.outletId : '';
  const cleanDate = options?.dateFilter?.trim() || '';
  const pageSize = Math.min(MAX_CLOUD_PAGE_SIZE, options?.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE);
  const pageToken = options?.pageToken ?? null;
  const forceRefresh = Boolean(options?.forceRefresh);

  let localRows: ManagerWorkResolution[] = [];
  try {
    localRows = outletId
      ? await getLocalManagerResolutionsByOutlet(outletId)
      : await getAllLocalManagerResolutions();
    if (cleanDate) {
      localRows = localRows.filter(
        (r) => r.resolvedAtIso.slice(0, 10) === cleanDate || r.reportedDate === cleanDate
      );
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `admin_mgr_res_${outletId || 'all'}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const folderPath = outletId
        ? `${GCS_ROOT_PREFIX}/manager_resolutions_by_outlet/${outletId}`
        : `${GCS_ROOT_PREFIX}/manager_resolutions_all`;
      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath,
        pageSize,
        pageToken,
      });

      const map = new Map<string, ManagerWorkResolution>();
      localRows.forEach((r) => map.set(r.id, r));

      for (const file of files) {
        const parts = file.name.replace(/\.json$/, '').split('__');
        const expectedId = parts.slice(2).join('__');
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<ManagerWorkResolution>>(file.id);
          const norm = normalizeResolution(remote, expectedId);
          await saveLocalManagerResolution(norm);
          await rememberCloudFileModified(file);
          map.set(norm.id, norm);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values())
        .filter(
          (r) =>
            (!outletId || r.outletId === outletId) &&
            (!cleanDate ||
              r.resolvedAtIso.slice(0, 10) === cleanDate ||
              r.reportedDate === cleanDate)
        )
        .sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not load all manager resolutions from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadAllManagerResolutionsForAdmin(options?: {
  forceRefresh?: boolean;
  outletId?: string;
  dateFilter?: string;
}): Promise<ManagerWorkResolution[]> {
  const { items } = await loadAllManagerResolutionsForAdminPage({
    outletId: options?.outletId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export async function loadAllShopComplaintsForAdminPage(options?: {
  outletId?: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedListResult<ShopComplaintRecord>> {
  const outletId = options?.outletId && options.outletId !== 'all' ? options.outletId : '';
  const cleanDate = options?.dateFilter?.trim() || '';
  const pageSize = Math.min(MAX_CLOUD_PAGE_SIZE, options?.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE);
  const pageToken = options?.pageToken ?? null;
  const forceRefresh = Boolean(options?.forceRefresh);

  let localRows: ShopComplaintRecord[] = [];
  try {
    localRows = outletId
      ? await getLocalShopComplaintsByOutlet(outletId)
      : await getAllLocalShopComplaints();
    if (cleanDate) {
      localRows = localRows.filter((c) => c.createdAtIso.slice(0, 10) === cleanDate);
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `admin_shop_cmp_${outletId || 'all'}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, MANAGER_CACHE_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const folderPath = outletId
        ? `${GCS_ROOT_PREFIX}/complaints_by_outlet/${outletId}`
        : `${GCS_ROOT_PREFIX}/complaints_all`;
      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath,
        pageSize,
        pageToken,
      });

      const map = new Map<string, ShopComplaintRecord>();
      localRows.forEach((c) => map.set(c.id, c));

      for (const file of files) {
        const parts = file.name.replace(/\.json$/, '').split('__');
        const expectedId = parts.slice(2).join('__');
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<ShopComplaintRecord>>(file.id);
          const norm = normalizeComplaint(remote, expectedId);
          await saveLocalShopComplaint(norm);
          await rememberCloudFileModified(file);
          map.set(norm.id, norm);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values())
        .filter(
          (c) =>
            (!outletId || c.outletId === outletId) &&
            (!cleanDate || c.createdAtIso.slice(0, 10) === cleanDate)
        )
        .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not load all shop complaints from Google Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadAllShopComplaintsForAdmin(options?: {
  forceRefresh?: boolean;
  outletId?: string;
  dateFilter?: string;
}): Promise<ShopComplaintRecord[]> {
  const { items } = await loadAllShopComplaintsForAdminPage({
    outletId: options?.outletId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export function subscribeAllOpenIssuesForAdmin(
  onUpdate: (items: OutletOpenIssues[]) => void,
  outletId?: string
): () => void {
  let active = true;
  const cleanOutlet = outletId && outletId !== 'all' ? outletId : '';
  const map = new Map<string, OutletOpenIssues>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values()).filter(
      (i) => !cleanOutlet || i.outletId === cleanOutlet
    );
    onUpdate(rows);
  };

  loadAllOpenIssuesForAdminPage({
    outletId: cleanOutlet || undefined,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((it) => {
      if (!map.has(it.outletId)) map.set(it.outletId, it);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    if (cleanOutlet) {
      unsubFirestore = onSnapshot(
        doc(db, 'outlet_open_issues', cleanOutlet),
        (snap) => {
          if (!active || !snap.exists()) return;
          const raw = snap.data() as Partial<OutletOpenIssues> & { updatedAt?: unknown };
          const parsed: OutletOpenIssues = {
            outletId: String(raw.outletId || cleanOutlet),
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
          map.set(parsed.outletId, parsed);
          void saveCachedOpenIssues(parsed);
          emit();
        },
        (err) => {
          reportFirestoreListenerError(
            err,
            OperationType.GET,
            `outlet_open_issues/${cleanOutlet}`
          );
        }
      );
    } else {
      const q = query(
        collection(db, 'outlet_open_issues'),
        where('outletId', '!=', ''),
        limit(50)
      );
      unsubFirestore = onSnapshot(
        q,
        (snapshot) => {
          if (!active) return;
          for (const change of snapshot.docChanges()) {
            const raw = change.doc.data() as Partial<OutletOpenIssues> & {
              updatedAt?: unknown;
            };
            const parsed: OutletOpenIssues = {
              outletId: String(raw.outletId || change.doc.id),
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
            if (change.type === 'removed') {
              map.delete(parsed.outletId);
            } else {
              map.set(parsed.outletId, parsed);
              void saveCachedOpenIssues(parsed);
            }
          }
          emit();
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.LIST, 'outlet_open_issues');
        }
      );
    }
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

export function subscribeAllManagerResolutionsForAdmin(
  onUpdate: (items: ManagerWorkResolution[]) => void,
  options?: { outletId?: string; dateFilter?: string }
): () => void {
  let active = true;
  const cleanOutlet =
    options?.outletId && options.outletId !== 'all' ? options.outletId : '';
  const cleanDate = options?.dateFilter?.trim() || '';
  const map = new Map<string, ManagerWorkResolution>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter(
        (r) =>
          (!cleanOutlet || r.outletId === cleanOutlet) &&
          (!cleanDate ||
            r.resolvedAtIso.slice(0, 10) === cleanDate ||
            r.reportedDate === cleanDate)
      )
      .sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
    onUpdate(rows);
  };

  loadAllManagerResolutionsForAdminPage({
    outletId: cleanOutlet || undefined,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((r) => {
      if (!map.has(r.id)) map.set(r.id, r);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = cleanOutlet
      ? query(
          collection(db, 'manager_resolutions'),
          where('outletId', '==', cleanOutlet),
          limit(50)
        )
      : query(
          collection(db, 'manager_resolutions'),
          orderBy('resolvedAtIso', 'desc'),
          limit(50)
        );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeResolution(
            change.doc.data() as Partial<ManagerWorkResolution> & {
              createdAt?: unknown;
            },
            change.doc.id
          );
          if (change.type === 'removed') {
            if (map.get(norm.id)?.syncStatus === 'synced') map.delete(norm.id);
          } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
            map.set(norm.id, norm);
            void saveLocalManagerResolution(norm);
          }
        }
        emit();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'manager_resolutions');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

export function subscribeAllShopComplaintsForAdmin(
  onUpdate: (items: ShopComplaintRecord[]) => void,
  options?: { outletId?: string; dateFilter?: string }
): () => void {
  let active = true;
  const cleanOutlet =
    options?.outletId && options.outletId !== 'all' ? options.outletId : '';
  const cleanDate = options?.dateFilter?.trim() || '';
  const map = new Map<string, ShopComplaintRecord>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter(
        (c) =>
          (!cleanOutlet || c.outletId === cleanOutlet) &&
          (!cleanDate || c.createdAtIso.slice(0, 10) === cleanDate)
      )
      .sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
    onUpdate(rows);
  };

  loadAllShopComplaintsForAdminPage({
    outletId: cleanOutlet || undefined,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = cleanOutlet
      ? query(
          collection(db, 'shop_complaints'),
          where('outletId', '==', cleanOutlet),
          limit(50)
        )
      : query(
          collection(db, 'shop_complaints'),
          orderBy('createdAtIso', 'desc'),
          limit(50)
        );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeComplaint(
            change.doc.data() as Partial<ShopComplaintRecord> & {
              updatedAt?: unknown;
            },
            change.doc.id
          );
          if (change.type === 'removed') {
            if (map.get(norm.id)?.syncStatus === 'synced') map.delete(norm.id);
          } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
            map.set(norm.id, norm);
            void saveLocalShopComplaint(norm);
          }
        }
        emit();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'shop_complaints');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

export async function drainPendingManagerSync(): Promise<number> {
  if (!navigator.onLine || !hasCloudStorageAccess()) return 0;
  let synced = 0;

  try {
    const resList = await getAllLocalManagerResolutions();
    for (const res of resList) {
      if (res.syncStatus !== 'pending_sync') continue;
      try {
        const clean: ManagerWorkResolution = { ...res, syncStatus: 'synced' };
        const [, file] = await Promise.all([
          persistResolutionToFirestore(clean),
          upsertCloudJsonFile(
            resolutionCloudFileName(res.outletId, res.id),
            clean,
            { kind: 'manager_resolution', outletId: res.outletId }
          ),
        ]);
        await rememberCloudFileModified(file);
        await saveLocalManagerResolution(clean);
        await invalidateCachePrefix(`mgr_res_${res.outletId}_`);
        await invalidateCachePrefix('admin_mgr_res_');
        synced++;
      } catch (err) {
        if (isCloudStorageAuthError(err)) return synced;
      }
    }

    const cmpList = await getAllLocalShopComplaints();
    for (const cmp of cmpList) {
      if (cmp.syncStatus !== 'pending_sync') continue;
      try {
        const clean: ShopComplaintRecord = { ...cmp, syncStatus: 'synced' };
        const [, file] = await Promise.all([
          persistComplaintToFirestore(clean, clean.status === 'work_done'),
          upsertCloudJsonFile(
            complaintCloudFileName(cmp.outletId, cmp.id),
            clean,
            { kind: 'shop_complaint', outletId: cmp.outletId }
          ),
        ]);
        await rememberCloudFileModified(file);
        await saveLocalShopComplaint(clean);
        await invalidateCachePrefix(`mgr_cmp_${cmp.outletId}_`);
        await invalidateCachePrefix('admin_shop_cmp_');
        synced++;
      } catch (err) {
        if (isCloudStorageAuthError(err)) return synced;
      }
    }
  } catch {
    // Ignore IDB read failure
  }

  if (synced > 0) {
    notifyCloudSync('manager');
  }
  return synced;
}
