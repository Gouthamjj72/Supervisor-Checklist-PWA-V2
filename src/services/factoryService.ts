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
import { FACTORY_DEPARTMENTS } from '../data/factoryChecklists';
import {
  FactoryAuditTrailEntry,
  FactoryChecklistItemEntry,
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
  FactoryFinalAuditResult,
  FactoryUserRole,
  PhotoEvidence,
} from '../types/audit';
import { notifyCloudSync } from '../utils/syncEvents';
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
  deleteFactoryDraft,
  getAllLocalFactoryAudits,
  getAllLocalFactorySubmissions,
  getAppState,
  getLocalFactoryAudit,
  getLocalFactorySubmissionsByDate,
  invalidateCacheKey,
  invalidateCachePrefix,
  isCacheFresh,
  markCacheFresh,
  saveLocalFactoryAudit,
  saveLocalFactorySubmission,
  setAppState,
} from './offlineDb';

const FACTORY_DAY_TTL_MS = 5 * 1000;
const FACTORY_HISTORY_TTL_MS = 15 * 1000;

export function factorySubCloudFileName(id: string): string {
  return `factory_sub__${id}.json`;
}

export function factoryAuditCloudFileName(auditDate: string): string {
  return `factory_audit__${auditDate}.json`;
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

function cleanPhotoEvidences(list?: PhotoEvidence[]): PhotoEvidence[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (ev) =>
        ev &&
        typeof ev.photoUrl === 'string' &&
        ev.photoUrl.startsWith('data:image/')
    )
    .slice(0, 4)
    .map((ev, idx) => ({
      id: String(ev.id || `fac-ph-${idx + 1}`),
      photoUrl: ev.photoUrl,
      remark: String(ev.remark || '').slice(0, 200),
    }));
}

export function buildEmptyDepartmentItems(
  departmentId: FactoryDepartmentId,
  actorUid: string,
  actorName: string
): FactoryChecklistItemEntry[] {
  const tpl = FACTORY_DEPARTMENTS.find((d) => d.id === departmentId);
  if (!tpl) return [];
  const nowIso = new Date().toISOString();
  return tpl.items.map((item) => ({
    itemId: item.id,
    order: item.order,
    departmentId: item.departmentId,
    title: item.title,
    isCriticalFoodSafety: item.isCriticalFoodSafety,
    status: 'pending',
    remarks: '',
    correctiveAction: '',
    correctiveVerified: false,
    photoEvidences: [],
    checkedAtIso: nowIso,
    checkedByUid: actorUid,
    checkedByName: actorName,
  }));
}

function cleanDepartmentItems(
  items: FactoryChecklistItemEntry[]
): FactoryChecklistItemEntry[] {
  return items.slice(0, 5).map((item) => ({
    itemId: String(item.itemId),
    order: Number(item.order),
    departmentId: item.departmentId,
    title: String(item.title),
    isCriticalFoodSafety: Boolean(item.isCriticalFoodSafety),
    status: item.status,
    remarks: String(item.remarks || '').slice(0, 400),
    correctiveAction: String(item.correctiveAction || '').slice(0, 400),
    correctiveVerified: Boolean(item.correctiveVerified),
    ...(item.correctiveVerifiedBy
      ? { correctiveVerifiedBy: String(item.correctiveVerifiedBy).slice(0, 100) }
      : {}),
    ...(item.correctiveVerifiedAtIso
      ? { correctiveVerifiedAtIso: String(item.correctiveVerifiedAtIso).slice(0, 40) }
      : {}),
    photoEvidences: cleanPhotoEvidences(item.photoEvidences),
    checkedAtIso: String(item.checkedAtIso || new Date().toISOString()),
    checkedByUid: String(item.checkedByUid || ''),
    checkedByName: String(item.checkedByName || 'Staff').slice(0, 100),
  }));
}

function normalizeDeptSubmission(
  data: Partial<FactoryDepartmentSubmission> & { updatedAt?: unknown },
  fallbackId = ''
): FactoryDepartmentSubmission {
  const submittedIso = String(data.submittedAtIso || new Date().toISOString());
  return {
    id: String(data.id || fallbackId),
    auditDate: String(data.auditDate || ''),
    departmentId: (data.departmentId as FactoryDepartmentId) || 'lassi',
    departmentName: String(data.departmentName || ''),
    status: data.status === 'submitted' ? 'submitted' : 'pending',
    employeeUid: String(data.employeeUid || ''),
    employeeName: String(data.employeeName || ''),
    employeeEmail: String(data.employeeEmail || ''),
    employeeRole: (data.employeeRole as FactoryUserRole) || 'department_staff',
    submittedAtIso: submittedIso,
    updatedAtIso: tsToIso(data.updatedAt, String(data.updatedAtIso || submittedIso)),
    items: Array.isArray(data.items)
      ? (data.items as FactoryChecklistItemEntry[])
      : [],
    auditTrail: Array.isArray(data.auditTrail)
      ? (data.auditTrail as FactoryAuditTrailEntry[])
      : [],
    syncStatus: 'synced',
  };
}

function normalizeFinalAudit(
  data: Partial<FactoryFinalAuditRecord> & { updatedAt?: unknown },
  fallbackDate = ''
): FactoryFinalAuditRecord {
  const verifiedIso = tsToIso(
    data.updatedAt,
    String(data.finalVerifiedAtIso || new Date().toISOString())
  );
  return {
    id: String(data.id || data.auditDate || fallbackDate),
    auditDate: String(data.auditDate || data.id || fallbackDate),
    finalSubmitted: Boolean(data.finalSubmitted),
    auditResult: (data.auditResult as FactoryFinalAuditResult) || 'PENDING',
    finalAuditRemarks: String(data.finalAuditRemarks || ''),
    physicalVerificationConfirmed: Boolean(data.physicalVerificationConfirmed),
    correctiveActionsVerified: Boolean(data.correctiveActionsVerified),
    criticalSafetyEscalated: Boolean(data.criticalSafetyEscalated),
    auditManagerUid: String(data.auditManagerUid || ''),
    auditManagerName: String(data.auditManagerName || ''),
    auditManagerEmail: String(data.auditManagerEmail || ''),
    selfiePhoto: String(data.selfiePhoto || ''),
    selfieCapturedAtIso: String(data.selfieCapturedAtIso || ''),
    finalVerifiedAtIso: String(data.finalVerifiedAtIso || verifiedIso),
    auditTrail: Array.isArray(data.auditTrail)
      ? (data.auditTrail as FactoryAuditTrailEntry[])
      : [],
    syncStatus: 'synced',
  };
}

export function validateDepartmentChecklist(
  items: FactoryChecklistItemEntry[]
): string[] {
  const errors: string[] = [];
  if (items.length !== 5) {
    errors.push('Department checklist must contain exactly 5 inspection points.');
    return errors;
  }

  for (const item of items) {
    if (item.status === 'pending') {
      errors.push(`#${item.order} "${item.title}" is still pending selection.`);
      continue;
    }
    if (item.status === 'na') {
      if (!item.remarks.trim()) {
        errors.push(`#${item.order} (Not Applicable) requires a mandatory reason in Remarks.`);
      }
      continue;
    }
    if (item.status === 'fail') {
      if (!item.photoEvidences || item.photoEvidences.length === 0) {
        errors.push(`#${item.order} (FAIL) requires at least 1 photographic evidence attachment.`);
      }
      if (!item.remarks.trim()) {
        errors.push(`#${item.order} (FAIL) requires mandatory failure remarks.`);
      }
      if (!item.correctiveAction.trim()) {
        errors.push(`#${item.order} (FAIL) requires a mandatory corrective action plan.`);
      }
    }
  }
  return errors;
}

export async function loadFactoryDayData(
  auditDate: string,
  options?: { forceRefresh?: boolean }
): Promise<{
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>;
  finalAudit: FactoryFinalAuditRecord | null;
}> {
  const map: Partial<Record<FactoryDepartmentId, FactoryDepartmentSubmission>> = {};
  let finalAudit: FactoryFinalAuditRecord | null = null;

  try {
    const localSubs = await getLocalFactorySubmissionsByDate(auditDate);
    for (const sub of localSubs) {
      map[sub.departmentId] = sub;
    }
    const localFinal = await getLocalFactoryAudit(auditDate);
    if (localFinal) {
      finalAudit = localFinal;
    }
  } catch {
    // Ignore local read failure
  }

  const cacheKey = `factory_day_${auditDate}_at`;
  const hasCached = Object.keys(map).length > 0 || Boolean(finalAudit);
  const skipCloud =
    !options?.forceRefresh && hasCached && (await isCacheFresh(cacheKey, FACTORY_DAY_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const { files } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/factory_submissions/${auditDate}`,
        pageSize: MAX_CLOUD_PAGE_SIZE,
      });

      for (const file of files) {
        const expectedId = file.name.replace(/^factory_sub__/, '').replace(/\.json$/, '');
        const deptId = expectedId.split('__')[1] as FactoryDepartmentId | undefined;
        const existing = deptId ? map[deptId] : undefined;
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), Boolean(options?.forceRefresh))) {
          const remote = await readCloudJsonFile<Partial<FactoryDepartmentSubmission>>(file.id);
          const parsed = normalizeDeptSubmission(remote, expectedId);
          map[parsed.departmentId] = parsed;
          await saveLocalFactorySubmission(parsed);
          await rememberCloudFileModified(file);
        }
      }

      if (finalAudit?.syncStatus !== 'pending_sync') {
        const finalRemote = await readCloudJsonByName<Partial<FactoryFinalAuditRecord>>(
          factoryAuditCloudFileName(auditDate)
        );
        if (finalRemote) {
          finalAudit = normalizeFinalAudit(finalRemote.data, auditDate);
          await saveLocalFactoryAudit(finalAudit);
          await rememberCloudFileModified(finalRemote.file);
        }
      }

      await markCacheFresh(cacheKey);
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not refresh factory day data from Google Cloud Storage:', error);
      }
    }
  }

  return {
    submissions: map as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
    finalAudit,
  };
}

export function subscribeFactoryDayData(
  auditDate: string,
  onUpdate: (data: {
    submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>;
    finalAudit: FactoryFinalAuditRecord | null;
  }) => void
): () => void {
  let active = true;
  let currentSubs: Partial<Record<FactoryDepartmentId, FactoryDepartmentSubmission>> = {};
  let currentFinal: FactoryFinalAuditRecord | null = null;

  const emit = () => {
    if (!active) return;
    onUpdate({
      submissions: { ...currentSubs } as Record<
        FactoryDepartmentId,
        FactoryDepartmentSubmission | undefined
      >,
      finalAudit: currentFinal,
    });
  };

  loadFactoryDayData(auditDate, { forceRefresh: false }).then((initial) => {
    if (!active) return;
    currentSubs = { ...currentSubs, ...initial.submissions };
    if (!currentFinal && initial.finalAudit) {
      currentFinal = initial.finalAudit;
    }
    emit();
  });

  const unsubs: Array<() => void> = [];
  if (auth.currentUser) {
    const subsQ = query(
      collection(db, 'factory_department_submissions'),
      where('auditDate', '==', auditDate),
      limit(50)
    );
    unsubs.push(
      onSnapshot(
        subsQ,
        (snapshot) => {
          if (!active) return;
          for (const change of snapshot.docChanges()) {
            const parsed = normalizeDeptSubmission(
              change.doc.data() as Partial<FactoryDepartmentSubmission> & {
                updatedAt?: unknown;
              },
              change.doc.id
            );
            if (change.type === 'removed') {
              if (currentSubs[parsed.departmentId]?.syncStatus === 'synced') {
                delete currentSubs[parsed.departmentId];
              }
            } else {
              const existing = currentSubs[parsed.departmentId];
              if (existing?.syncStatus !== 'pending_sync') {
                currentSubs[parsed.departmentId] = parsed;
                void saveLocalFactorySubmission(parsed);
              }
            }
          }
          emit();
        },
        (err) => {
          reportFirestoreListenerError(
            err,
            OperationType.LIST,
            'factory_department_submissions'
          );
        }
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'factory_audits', auditDate),
        (snap) => {
          if (!active || !snap.exists()) return;
          if (currentFinal?.syncStatus === 'pending_sync') return;
          const parsed = normalizeFinalAudit(
            snap.data() as Partial<FactoryFinalAuditRecord> & { updatedAt?: unknown },
            auditDate
          );
          currentFinal = parsed;
          void saveLocalFactoryAudit(parsed);
          emit();
        },
        (err) => {
          reportFirestoreListenerError(
            err,
            OperationType.GET,
            `factory_audits/${auditDate}`
          );
        }
      )
    );
  }

  return () => {
    active = false;
    unsubs.forEach((u) => u());
  };
}

export interface PaginatedFactoryHistoryResult {
  items: FactoryFinalAuditRecord[];
  nextPageToken: string | null;
}

export async function listFactoryAuditHistoryPage(options?: {
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedFactoryHistoryResult> {
  const cleanDate = options?.dateFilter?.trim() || '';
  const pageSize = Math.min(
    MAX_CLOUD_PAGE_SIZE,
    Math.max(1, options?.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE)
  );
  const pageToken = options?.pageToken ?? null;
  const forceRefresh = Boolean(options?.forceRefresh);

  let localRows: FactoryFinalAuditRecord[] = [];
  try {
    localRows = await getAllLocalFactoryAudits();
    if (cleanDate) {
      localRows = localRows.filter((r) => r.auditDate === cleanDate);
    }
  } catch {
    localRows = [];
  }

  const cacheKey = `factory_history_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, FACTORY_HISTORY_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const mergedMap = new Map<string, FactoryFinalAuditRecord>();
      localRows.forEach((r) => mergedMap.set(r.auditDate, r));

      if (cleanDate) {
        const existing = mergedMap.get(cleanDate);
        if (existing?.syncStatus !== 'pending_sync') {
          const remote = await readCloudJsonByName<Partial<FactoryFinalAuditRecord>>(
            factoryAuditCloudFileName(cleanDate)
          );
          if (remote) {
            const norm = normalizeFinalAudit(remote.data, cleanDate);
            await saveLocalFactoryAudit(norm);
            await rememberCloudFileModified(remote.file);
            mergedMap.set(norm.auditDate, norm);
          }
        }
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
        return {
          items: Array.from(mergedMap.values()).filter((r) => r.auditDate === cleanDate),
          nextPageToken: null,
        };
      }

      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath: `${GCS_ROOT_PREFIX}/factory_audits`,
        pageSize,
        pageToken,
      });

      for (const file of files) {
        const datePart = file.name.replace(/^factory_audit__/, '').replace(/\.json$/, '');
        const existing = mergedMap.get(datePart);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<FactoryFinalAuditRecord>>(file.id);
          const norm = normalizeFinalAudit(remote, datePart);
          await saveLocalFactoryAudit(norm);
          await rememberCloudFileModified(file);
          mergedMap.set(norm.auditDate, norm);
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(mergedMap.values())
        .sort((a, b) => b.auditDate.localeCompare(a.auditDate));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not list factory audit history from Google Cloud Storage:', error);
      }
    }
  }

  return {
    items: localRows.sort((a, b) => b.auditDate.localeCompare(a.auditDate)),
    nextPageToken: null,
  };
}

export async function listFactoryAuditHistory(
  maxDays = DEFAULT_CLOUD_PAGE_SIZE,
  options?: { forceRefresh?: boolean; dateFilter?: string }
): Promise<FactoryFinalAuditRecord[]> {
  const { items } = await listFactoryAuditHistoryPage({
    dateFilter: options?.dateFilter,
    pageSize: Math.min(MAX_CLOUD_PAGE_SIZE, maxDays),
    forceRefresh: options?.forceRefresh,
  });
  return items;
}

export function subscribeFactoryAuditHistory(
  onUpdate: (items: FactoryFinalAuditRecord[]) => void,
  dateFilter?: string
): () => void {
  let active = true;
  const cleanDate = dateFilter?.trim() || '';
  const historyMap = new Map<string, FactoryFinalAuditRecord>();

  const emit = () => {
    if (!active) return;
    const rows = Array.from(historyMap.values())
      .filter((r) => !cleanDate || r.auditDate === cleanDate)
      .sort((a, b) => b.auditDate.localeCompare(a.auditDate));
    onUpdate(rows);
  };

  listFactoryAuditHistoryPage({
    dateFilter: cleanDate,
    pageSize: 30,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((r) => {
      if (!historyMap.has(r.auditDate)) {
        historyMap.set(r.auditDate, r);
      }
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    if (cleanDate) {
      unsubFirestore = onSnapshot(
        doc(db, 'factory_audits', cleanDate),
        (snap) => {
          if (!active || !snap.exists()) return;
          const norm = normalizeFinalAudit(
            snap.data() as Partial<FactoryFinalAuditRecord> & { updatedAt?: unknown },
            cleanDate
          );
          if (historyMap.get(norm.auditDate)?.syncStatus !== 'pending_sync') {
            historyMap.set(norm.auditDate, norm);
            void saveLocalFactoryAudit(norm);
            emit();
          }
        },
        (err) => {
          reportFirestoreListenerError(
            err,
            OperationType.GET,
            `factory_audits/${cleanDate}`
          );
        }
      );
    } else {
      const histQ = query(
        collection(db, 'factory_audits'),
        orderBy('auditDate', 'desc'),
        limit(30)
      );
      unsubFirestore = onSnapshot(
        histQ,
        (snapshot) => {
          if (!active) return;
          for (const change of snapshot.docChanges()) {
            const norm = normalizeFinalAudit(
              change.doc.data() as Partial<FactoryFinalAuditRecord> & {
                updatedAt?: unknown;
              },
              change.doc.id
            );
            if (change.type === 'removed') {
              if (historyMap.get(norm.auditDate)?.syncStatus === 'synced') {
                historyMap.delete(norm.auditDate);
              }
            } else if (historyMap.get(norm.auditDate)?.syncStatus !== 'pending_sync') {
              historyMap.set(norm.auditDate, norm);
              void saveLocalFactoryAudit(norm);
            }
          }
          emit();
        },
        (err) => {
          reportFirestoreListenerError(err, OperationType.LIST, 'factory_audits');
        }
      );
    }
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

async function persistFactoryDeptToFirestore(
  sub: FactoryDepartmentSubmission,
  latestTrailEntry: FactoryAuditTrailEntry
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    const docRef = doc(db, 'factory_department_submissions', sub.id);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(
        docRef,
        stripUndefined({
          id: sub.id,
          auditDate: sub.auditDate,
          departmentId: sub.departmentId,
          departmentName: sub.departmentName,
          status: 'submitted',
          employeeUid: auth.currentUser.uid,
          employeeName: sub.employeeName,
          employeeEmail: sub.employeeEmail,
          employeeRole: sub.employeeRole,
          submittedAtIso: sub.submittedAtIso,
          updatedAt: serverTimestamp(),
          items: sub.items,
          auditTrail: sub.auditTrail.slice(-60),
        })
      );
      return;
    }

    const existingTrail = (snap.data() as { auditTrail?: FactoryAuditTrailEntry[] })
      .auditTrail;
    const baseTrail = Array.isArray(existingTrail) ? existingTrail : [];
    const nextTrail = [...baseTrail, latestTrailEntry].slice(-60);
    await updateDoc(
      docRef,
      stripUndefined({
        items: sub.items,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Firestore factory_department_submissions write failed; GCS backup continues:', err);
  }
}

export async function submitFactoryDepartment(params: {
  auditDate: string;
  departmentId: FactoryDepartmentId;
  departmentName: string;
  items: FactoryChecklistItemEntry[];
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeRole: FactoryUserRole;
  existingSubmission?: FactoryDepartmentSubmission;
}): Promise<FactoryDepartmentSubmission> {
  const {
    auditDate,
    departmentId,
    departmentName,
    items,
    employeeUid,
    employeeName,
    employeeEmail,
    employeeRole,
    existingSubmission,
  } = params;

  const validationErrors = validateDepartmentChecklist(items);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0]);
  }

  const resolvedUid = auth.currentUser?.uid || employeeUid || 'offline_factory_staff';
  const resolvedEmail = employeeEmail || auth.currentUser?.email || 'offline-staff@local';

  const docId = `${auditDate}__${departmentId}`;
  const nowIso = new Date().toISOString();
  const cleanItems = cleanDepartmentItems(items);

  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid: resolvedUid,
    actorName: employeeName.trim() || 'Factory Staff',
    actorEmail: resolvedEmail,
    actorRole: employeeRole,
    action: existingSubmission
      ? 'Department Checklist Updated (Immutable Audit Trail)'
      : 'Department Checklist Submitted',
    details: `${cleanItems.filter((i) => i.status === 'pass').length} Pass, ${
      cleanItems.filter((i) => i.status === 'fail').length
    } Fail, ${cleanItems.filter((i) => i.status === 'na').length} N/A`,
  };

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
  const nextSubmission: FactoryDepartmentSubmission = {
    id: docId,
    auditDate,
    departmentId,
    departmentName,
    status: 'submitted',
    employeeUid: existingSubmission?.employeeUid || resolvedUid,
    employeeName: existingSubmission?.employeeName || employeeName.trim() || 'Factory Staff',
    employeeEmail: existingSubmission?.employeeEmail || resolvedEmail,
    employeeRole: existingSubmission?.employeeRole || employeeRole,
    submittedAtIso: existingSubmission?.submittedAtIso || nowIso,
    updatedAtIso: nowIso,
    items: cleanItems,
    auditTrail: [...(existingSubmission?.auditTrail || []), trailEntry].slice(-60),
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalFactorySubmission(nextSubmission);
  await deleteFactoryDraft(docId);
  await invalidateCacheKey(`factory_day_${auditDate}_at`);

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistFactoryDeptToFirestore(nextSubmission, trailEntry),
        upsertCloudJsonFile(
          factorySubCloudFileName(docId),
          { ...nextSubmission, syncStatus: 'synced' },
          {
            kind: 'factory_department_submission',
            auditDate,
            departmentId,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      await saveLocalFactorySubmission({ ...nextSubmission, syncStatus: 'synced' });
      notifyCloudSync('factory');
    } catch {
      const pending = { ...nextSubmission, syncStatus: 'pending_sync' as const };
      await saveLocalFactorySubmission(pending);
      return pending;
    }
  }

  return nextSubmission;
}

export async function verifyDepartmentCorrectiveAction(params: {
  submission: FactoryDepartmentSubmission;
  itemId: string;
  verified: boolean;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: FactoryUserRole;
}): Promise<FactoryDepartmentSubmission> {
  const { submission, itemId, verified, actorUid, actorName, actorEmail, actorRole } =
    params;

  const nowIso = new Date().toISOString();
  const targetItem = submission.items.find((i) => i.itemId === itemId);
  const nextItems = submission.items.map((item) =>
    item.itemId === itemId
      ? {
          ...item,
          correctiveVerified: verified,
          correctiveVerifiedBy: verified ? actorName : undefined,
          correctiveVerifiedAtIso: verified ? nowIso : undefined,
        }
      : item
  );

  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid: actorUid || auth.currentUser?.uid || 'offline_factory_staff',
    actorName,
    actorEmail: actorEmail || auth.currentUser?.email || 'offline-staff@local',
    actorRole,
    action: verified
      ? 'Corrective Action Verified by Audit Manager'
      : 'Corrective Action Verification Reopened',
    details: targetItem
      ? `${submission.departmentName} #${targetItem.order}: ${targetItem.title}`
      : itemId,
  };

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
  const updated: FactoryDepartmentSubmission = {
    ...submission,
    items: cleanDepartmentItems(nextItems),
    updatedAtIso: nowIso,
    auditTrail: [...(submission.auditTrail || []), trailEntry].slice(-60),
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalFactorySubmission(updated);
  await invalidateCacheKey(`factory_day_${submission.auditDate}_at`);

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistFactoryDeptToFirestore(updated, trailEntry),
        upsertCloudJsonFile(
          factorySubCloudFileName(submission.id),
          { ...updated, syncStatus: 'synced' },
          {
            kind: 'factory_department_submission',
            auditDate: updated.auditDate,
            departmentId: updated.departmentId,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync('factory');
    } catch {
      const pending = { ...updated, syncStatus: 'pending_sync' as const };
      await saveLocalFactorySubmission(pending);
      return pending;
    }
  }

  return updated;
}

export function evaluateCriticalFailures(
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>
): {
  totalSubmittedDepts: number;
  criticalFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }>;
  unverifiedFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }>;
} {
  let totalSubmittedDepts = 0;
  const criticalFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }> = [];
  const unverifiedFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }> = [];

  for (const dept of FACTORY_DEPARTMENTS) {
    const sub = submissions[dept.id];
    if (!sub || sub.status !== 'submitted') continue;
    totalSubmittedDepts++;
    for (const item of sub.items) {
      if (item.status === 'fail') {
        if (!item.correctiveVerified) {
          unverifiedFailedItems.push({
            departmentId: dept.id,
            departmentName: dept.name,
            item,
          });
        }
        if (item.isCriticalFoodSafety && !item.correctiveVerified) {
          criticalFailedItems.push({
            departmentId: dept.id,
            departmentName: dept.name,
            item,
          });
        }
      }
    }
  }

  return {
    totalSubmittedDepts,
    criticalFailedItems,
    unverifiedFailedItems,
  };
}

async function persistFinalAuditToFirestore(
  record: FactoryFinalAuditRecord,
  latestTrailEntry: FactoryAuditTrailEntry
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    const docRef = doc(db, 'factory_audits', record.auditDate);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      await setDoc(
        docRef,
        stripUndefined({
          id: record.id,
          auditDate: record.auditDate,
          finalSubmitted: true,
          auditResult: record.auditResult,
          finalAuditRemarks: record.finalAuditRemarks,
          physicalVerificationConfirmed: true,
          correctiveActionsVerified: record.correctiveActionsVerified,
          criticalSafetyEscalated: record.criticalSafetyEscalated,
          auditManagerUid: auth.currentUser.uid,
          auditManagerName: record.auditManagerName,
          auditManagerEmail: record.auditManagerEmail,
          selfiePhoto: record.selfiePhoto,
          selfieCapturedAtIso: record.selfieCapturedAtIso,
          finalVerifiedAtIso: record.finalVerifiedAtIso,
          updatedAt: serverTimestamp(),
          auditTrail: record.auditTrail.slice(-40),
        })
      );
      return;
    }

    const existingTrail = (snap.data() as { auditTrail?: FactoryAuditTrailEntry[] })
      .auditTrail;
    const baseTrail = Array.isArray(existingTrail) ? existingTrail : [];
    const nextTrail = [...baseTrail, latestTrailEntry].slice(-40);
    await updateDoc(
      docRef,
      stripUndefined({
        auditResult: record.auditResult,
        finalAuditRemarks: record.finalAuditRemarks,
        correctiveActionsVerified: record.correctiveActionsVerified,
        criticalSafetyEscalated: record.criticalSafetyEscalated,
        auditTrail: nextTrail,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (err) {
    console.warn('Firestore factory_audits write failed; GCS backup continues:', err);
  }
}

export async function submitFactoryFinalAudit(params: {
  auditDate: string;
  auditResult: Exclude<FactoryFinalAuditResult, 'PENDING'>;
  finalAuditRemarks: string;
  physicalVerificationConfirmed: boolean;
  selfiePhoto: string;
  selfieCapturedAtIso: string;
  auditManagerName: string;
  auditManagerEmail: string;
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>;
  existingFinalAudit?: FactoryFinalAuditRecord | null;
}): Promise<FactoryFinalAuditRecord> {
  const {
    auditDate,
    auditResult,
    finalAuditRemarks,
    physicalVerificationConfirmed,
    selfiePhoto,
    selfieCapturedAtIso,
    auditManagerName,
    auditManagerEmail,
    submissions,
    existingFinalAudit,
  } = params;

  const resolvedUid =
    auth.currentUser?.uid || existingFinalAudit?.auditManagerUid || 'offline_factory_staff';
  const resolvedEmail =
    auditManagerEmail || auth.currentUser?.email || 'offline-staff@local';

  const { totalSubmittedDepts, criticalFailedItems, unverifiedFailedItems } =
    evaluateCriticalFailures(submissions);

  if (totalSubmittedDepts < FACTORY_DEPARTMENTS.length) {
    throw new Error(
      `All 7 departments must be submitted before final Audit Manager verification (${totalSubmittedDepts}/7 completed).`
    );
  }
  if (!physicalVerificationConfirmed) {
    throw new Error('Confirm physical verification of the factory before submitting.');
  }
  if (!selfiePhoto || !selfiePhoto.startsWith('data:image/')) {
    throw new Error('Mandatory live camera selfie verification is required before submission.');
  }
  if (!finalAuditRemarks.trim()) {
    throw new Error('Final Audit Manager remarks are mandatory.');
  }

  const hasUnverifiedCritical = criticalFailedItems.length > 0;
  if (hasUnverifiedCritical && auditResult === 'APPROVED') {
    throw new Error(
      `Critical food safety failure(s) (${criticalFailedItems.length}) remain unverified and escalated. Select REJECTED or REINSPECTION REQUIRED, or verify corrective actions first.`
    );
  }

  const nowIso = new Date().toISOString();
  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid: resolvedUid,
    actorName: auditManagerName.trim() || 'Audit Manager',
    actorEmail: resolvedEmail,
    actorRole: 'audit_manager',
    action: existingFinalAudit
      ? `Final Audit Updated -> ${auditResult}`
      : `Final Audit Submitted -> ${auditResult}`,
    details: finalAuditRemarks.trim().slice(0, 200),
  };

  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();
  const record: FactoryFinalAuditRecord = {
    id: auditDate,
    auditDate,
    finalSubmitted: true,
    auditResult,
    finalAuditRemarks: finalAuditRemarks.trim().slice(0, 1000),
    physicalVerificationConfirmed: true,
    correctiveActionsVerified: unverifiedFailedItems.length === 0,
    criticalSafetyEscalated: hasUnverifiedCritical,
    auditManagerUid: existingFinalAudit?.auditManagerUid || resolvedUid,
    auditManagerName: auditManagerName.trim() || 'Audit Manager',
    auditManagerEmail: resolvedEmail,
    selfiePhoto: existingFinalAudit?.selfiePhoto || selfiePhoto,
    selfieCapturedAtIso: existingFinalAudit?.selfieCapturedAtIso || selfieCapturedAtIso || nowIso,
    finalVerifiedAtIso: nowIso,
    auditTrail: [...(existingFinalAudit?.auditTrail || []), trailEntry].slice(-40),
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalFactoryAudit(record);
  await invalidateCacheKey(`factory_day_${auditDate}_at`);
  await invalidateCachePrefix('factory_history_');

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistFinalAuditToFirestore(record, trailEntry),
        upsertCloudJsonFile(
          factoryAuditCloudFileName(auditDate),
          { ...record, syncStatus: 'synced' },
          {
            kind: 'factory_final_audit',
            auditDate,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      await saveLocalFactoryAudit({ ...record, syncStatus: 'synced' });
      notifyCloudSync('factory');
    } catch {
      const pending = { ...record, syncStatus: 'pending_sync' as const };
      await saveLocalFactoryAudit(pending);
      return pending;
    }
  }

  return record;
}

export async function drainPendingFactorySync(): Promise<number> {
  if (!navigator.onLine || !hasCloudStorageAccess()) return 0;
  let synced = 0;

  try {
    const subs = await getAllLocalFactorySubmissions();
    for (const sub of subs) {
      if (sub.syncStatus !== 'pending_sync') continue;
      try {
        const clean: FactoryDepartmentSubmission = { ...sub, syncStatus: 'synced' };
        const lastTrail =
          clean.auditTrail[clean.auditTrail.length - 1] || {
            timestampIso: clean.updatedAtIso,
            actorUid: clean.employeeUid,
            actorName: clean.employeeName,
            actorEmail: clean.employeeEmail,
            actorRole: clean.employeeRole,
            action: 'Department Checklist Synced',
            details: clean.departmentName,
          };
        const [, file] = await Promise.all([
          persistFactoryDeptToFirestore(clean, lastTrail),
          upsertCloudJsonFile(factorySubCloudFileName(sub.id), clean, {
            kind: 'factory_department_submission',
            auditDate: sub.auditDate,
            departmentId: sub.departmentId,
          }),
        ]);
        await rememberCloudFileModified(file);
        await saveLocalFactorySubmission(clean);
        await invalidateCacheKey(`factory_day_${sub.auditDate}_at`);
        synced++;
      } catch (err) {
        if (isCloudStorageAuthError(err)) return synced;
      }
    }

    const audits = await getAllLocalFactoryAudits();
    for (const audit of audits) {
      if (audit.syncStatus !== 'pending_sync') continue;
      try {
        const clean: FactoryFinalAuditRecord = { ...audit, syncStatus: 'synced' };
        const lastTrail =
          clean.auditTrail[clean.auditTrail.length - 1] || {
            timestampIso: clean.finalVerifiedAtIso,
            actorUid: clean.auditManagerUid,
            actorName: clean.auditManagerName,
            actorEmail: clean.auditManagerEmail,
            actorRole: 'audit_manager',
            action: `Final Audit Synced -> ${clean.auditResult}`,
            details: clean.finalAuditRemarks.slice(0, 120),
          };
        const [, file] = await Promise.all([
          persistFinalAuditToFirestore(clean, lastTrail),
          upsertCloudJsonFile(factoryAuditCloudFileName(audit.auditDate), clean, {
            kind: 'factory_final_audit',
            auditDate: audit.auditDate,
          }),
        ]);
        await rememberCloudFileModified(file);
        await saveLocalFactoryAudit(clean);
        await invalidateCacheKey(`factory_day_${audit.auditDate}_at`);
        await invalidateCachePrefix('factory_history_');
        synced++;
      } catch (err) {
        if (isCloudStorageAuthError(err)) return synced;
      }
    }
  } catch {
    // Ignore IDB read failure
  }

  if (synced > 0) {
    notifyCloudSync('factory');
  }
  return synced;
}
