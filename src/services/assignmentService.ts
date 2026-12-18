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
import { MANAGEMENT_PIN } from '../data/checklists';
import {
  WorkAssignment,
  WorkAssignmentPortal,
  WorkAssignmentPriority,
  WorkAssignmentStatus,
} from '../types/audit';
import { notifyCloudSync } from '../utils/syncEvents';
import {
  CloudFileMeta,
  DEFAULT_CLOUD_PAGE_SIZE,
  deleteCloudFileByName,
  GCS_ROOT_PREFIX,
  isCloudStorageAuthError,
  listCloudObjectsPaginated,
  MAX_CLOUD_PAGE_SIZE,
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
  deleteLocalWorkAssignment,
  getAllLocalWorkAssignments,
  getAppState,
  invalidateCachePrefix,
  isCacheFresh,
  markCacheFresh,
  saveLocalWorkAssignment,
  setAppState,
} from './offlineDb';

const ASSIGNMENTS_TTL_MS = 5 * 1000;

export function assignmentCloudFileName(
  portal: WorkAssignmentPortal,
  id: string
): string {
  return `assignment__${portal}__${id}.json`;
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

function normalizeWorkAssignment(
  data: Partial<WorkAssignment> & { updatedAt?: unknown },
  fallbackId = ''
): WorkAssignment {
  const assignedIso = String(data.assignedAtIso || new Date().toISOString());
  return {
    id: String(data.id || fallbackId),
    targetPortal:
      data.targetPortal === 'factory' || data.targetPortal === 'manager'
        ? data.targetPortal
        : 'outlet',
    targetScopeId: String(data.targetScopeId || ''),
    targetScopeName: String(data.targetScopeName || ''),
    assignedToName: String(data.assignedToName || ''),
    assignedToDepartment: String(data.assignedToDepartment || ''),
    title: String(data.title || ''),
    instructions: String(data.instructions || ''),
    sourceContext: data.sourceContext ? String(data.sourceContext) : undefined,
    priority:
      data.priority === 'high' || data.priority === 'urgent'
        ? data.priority
        : 'normal',
    status:
      data.status === 'in_progress' || data.status === 'completed'
        ? data.status
        : 'assigned',
    dueDate: String(data.dueDate || ''),
    assignedByUid: String(data.assignedByUid || ''),
    assignedByName: String(data.assignedByName || 'Management'),
    assignedAtIso: assignedIso,
    completionNotes: data.completionNotes ? String(data.completionNotes) : undefined,
    completedByName: data.completedByName ? String(data.completedByName) : undefined,
    completedAtIso: data.completedAtIso ? String(data.completedAtIso) : undefined,
    updatedAtIso: tsToIso(data.updatedAt, String(data.updatedAtIso || assignedIso)),
    syncStatus: 'synced',
  };
}

export interface PaginatedAssignmentsResult {
  items: WorkAssignment[];
  nextPageToken: string | null;
}

export async function loadWorkAssignmentsPage(options?: {
  portal?: 'all' | WorkAssignmentPortal;
  scopeId?: string;
  dateFilter?: string;
  pageSize?: number;
  pageToken?: string | null;
  forceRefresh?: boolean;
}): Promise<PaginatedAssignmentsResult> {
  const portal = options?.portal && options.portal !== 'all' ? options.portal : undefined;
  const scopeId = options?.scopeId && options.scopeId !== 'all' ? options.scopeId : undefined;
  const cleanDate = options?.dateFilter?.trim() || '';
  const pageSize = Math.min(
    MAX_CLOUD_PAGE_SIZE,
    Math.max(1, options?.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE)
  );
  const pageToken = options?.pageToken ?? null;
  const forceRefresh = Boolean(options?.forceRefresh);

  const matchesFilter = (a: WorkAssignment): boolean => {
    if (portal && a.targetPortal !== portal) return false;
    if (
      scopeId &&
      a.targetScopeId !== scopeId &&
      a.targetScopeId !== 'all_outlets' &&
      a.targetScopeId !== 'all_factory'
    ) {
      return false;
    }
    if (
      cleanDate &&
      a.dueDate !== cleanDate &&
      a.assignedAtIso.slice(0, 10) !== cleanDate
    ) {
      return false;
    }
    return true;
  };

  let localRows: WorkAssignment[] = [];
  try {
    localRows = (await getAllLocalWorkAssignments()).filter(matchesFilter);
  } catch {
    localRows = [];
  }

  const cacheKey = `wa_${portal || 'all'}_${scopeId || 'all'}_${cleanDate || 'all'}_at`;
  const hasSyncedBefore = (await getAppState(`${cacheKey}_synced`)) === '1';
  const skipCloud =
    !forceRefresh &&
    !pageToken &&
    (localRows.length > 0 || hasSyncedBefore) &&
    (await isCacheFresh(cacheKey, ASSIGNMENTS_TTL_MS));

  if (navigator.onLine && hasCloudStorageAccess() && !skipCloud) {
    try {
      const folderPath = portal
        ? `${GCS_ROOT_PREFIX}/assignments_by_portal/${portal}`
        : `${GCS_ROOT_PREFIX}/assignments_all`;

      const { files, nextPageToken } = await listCloudObjectsPaginated({
        folderPath,
        pageSize,
        pageToken,
      });

      const map = new Map<string, WorkAssignment>();
      localRows.forEach((r) => map.set(r.id, r));

      const remoteIds = new Set<string>();
      for (const file of files) {
        const parts = file.name.replace(/\.json$/, '').split('__');
        const expectedId = parts.slice(2).join('__');
        remoteIds.add(expectedId);
        const existing = map.get(expectedId);
        if (existing?.syncStatus === 'pending_sync') continue;

        if (await shouldDownloadCloudFile(file, Boolean(existing), forceRefresh)) {
          const remote = await readCloudJsonFile<Partial<WorkAssignment>>(file.id);
          const norm = normalizeWorkAssignment(remote, expectedId);
          await saveLocalWorkAssignment(norm);
          await rememberCloudFileModified(file);
          if (matchesFilter(norm)) {
            map.set(norm.id, norm);
          }
        }
      }

      if (!pageToken && !nextPageToken && !scopeId && !cleanDate) {
        for (const [localId, localRec] of Array.from(map.entries())) {
          if (localRec.syncStatus === 'synced' && !remoteIds.has(localId)) {
            await deleteLocalWorkAssignment(localId);
            map.delete(localId);
          }
        }
      }

      if (!pageToken) {
        await markCacheFresh(cacheKey);
        await setAppState(`${cacheKey}_synced`, '1');
      }
      const items = Array.from(map.values())
        .filter(matchesFilter)
        .sort((a, b) => b.assignedAtIso.localeCompare(a.assignedAtIso));
      return { items, nextPageToken };
    } catch (error) {
      if (!isCloudStorageAuthError(error) && !isTransientOfflineError(error)) {
        console.warn('Could not load work assignments from Cloud Storage:', error);
      }
    }
  }

  return { items: localRows, nextPageToken: null };
}

export async function loadAllWorkAssignments(options?: {
  forceRefresh?: boolean;
  portal?: 'all' | WorkAssignmentPortal;
  scopeId?: string;
  dateFilter?: string;
}): Promise<WorkAssignment[]> {
  const { items } = await loadWorkAssignmentsPage({
    portal: options?.portal,
    scopeId: options?.scopeId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export async function loadPortalWorkAssignments(
  portal: WorkAssignmentPortal,
  scopeId?: string,
  options?: { forceRefresh?: boolean; dateFilter?: string }
): Promise<WorkAssignment[]> {
  const { items } = await loadWorkAssignmentsPage({
    portal,
    scopeId,
    dateFilter: options?.dateFilter,
    forceRefresh: options?.forceRefresh,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
  });
  return items;
}

export function subscribeWorkAssignments(
  options: {
    portal?: 'all' | WorkAssignmentPortal;
    scopeId?: string;
    dateFilter?: string;
  },
  onUpdate: (items: WorkAssignment[]) => void
): () => void {
  let active = true;
  const portal = options.portal && options.portal !== 'all' ? options.portal : undefined;
  const scopeId = options.scopeId && options.scopeId !== 'all' ? options.scopeId : undefined;
  const cleanDate = options.dateFilter?.trim() || '';
  const map = new Map<string, WorkAssignment>();

  const matchesFilter = (a: WorkAssignment): boolean => {
    if (portal && a.targetPortal !== portal) return false;
    if (
      scopeId &&
      a.targetScopeId !== scopeId &&
      a.targetScopeId !== 'all_outlets' &&
      a.targetScopeId !== 'all_factory'
    ) {
      return false;
    }
    if (
      cleanDate &&
      a.dueDate !== cleanDate &&
      a.assignedAtIso.slice(0, 10) !== cleanDate
    ) {
      return false;
    }
    return true;
  };

  const emit = () => {
    if (!active) return;
    const rows = Array.from(map.values())
      .filter(matchesFilter)
      .sort((a, b) => b.assignedAtIso.localeCompare(a.assignedAtIso));
    onUpdate(rows);
  };

  loadWorkAssignmentsPage({
    portal: portal || 'all',
    scopeId,
    dateFilter: cleanDate,
    pageSize: DEFAULT_CLOUD_PAGE_SIZE,
    forceRefresh: false,
  }).then(({ items }) => {
    if (!active) return;
    items.forEach((a) => {
      if (!map.has(a.id)) map.set(a.id, a);
    });
    emit();
  });

  let unsubFirestore: () => void = () => {};
  if (auth.currentUser) {
    const q = portal
      ? query(
          collection(db, 'work_assignments'),
          where('targetPortal', '==', portal),
          limit(50)
        )
      : query(
          collection(db, 'work_assignments'),
          orderBy('assignedAtIso', 'desc'),
          limit(50)
        );
    unsubFirestore = onSnapshot(
      q,
      (snapshot) => {
        if (!active) return;
        for (const change of snapshot.docChanges()) {
          const norm = normalizeWorkAssignment(
            change.doc.data() as Partial<WorkAssignment> & { updatedAt?: unknown },
            change.doc.id
          );
          if (change.type === 'removed') {
            if (map.get(norm.id)?.syncStatus === 'synced') {
              map.delete(norm.id);
              void deleteLocalWorkAssignment(norm.id);
            }
          } else if (map.get(norm.id)?.syncStatus !== 'pending_sync') {
            map.set(norm.id, norm);
            void saveLocalWorkAssignment(norm);
          }
        }
        emit();
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.LIST, 'work_assignments');
      }
    );
  }

  return () => {
    active = false;
    unsubFirestore();
  };
}

async function persistAssignmentToFirestore(
  record: WorkAssignment,
  isStatusUpdate = false
): Promise<void> {
  if (!navigator.onLine || !auth.currentUser) return;
  try {
    const docRef = doc(db, 'work_assignments', record.id);
    if (isStatusUpdate) {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        await updateDoc(
          docRef,
          stripUndefined({
            status: record.status,
            completionNotes: record.completionNotes,
            completedByName: record.completedByName,
            completedAtIso: record.completedAtIso,
            updatedAt: serverTimestamp(),
          })
        );
        return;
      }
      if (record.assignedByUid !== auth.currentUser.uid) {
        return;
      }
    }

    await setDoc(
      docRef,
      stripUndefined({
        id: record.id,
        targetPortal: record.targetPortal,
        targetScopeId: record.targetScopeId,
        targetScopeName: record.targetScopeName,
        assignedToName: record.assignedToName,
        assignedToDepartment: record.assignedToDepartment,
        title: record.title,
        instructions: record.instructions,
        sourceContext: record.sourceContext,
        priority: record.priority,
        status: record.status,
        dueDate: record.dueDate,
        assignedByUid: auth.currentUser.uid,
        assignedByName: record.assignedByName,
        assignedAtIso: record.assignedAtIso,
        completionNotes: record.completionNotes,
        completedByName: record.completedByName,
        completedAtIso: record.completedAtIso,
        updatedAt: serverTimestamp(),
        authPin: MANAGEMENT_PIN,
      })
    );
  } catch (err) {
    console.warn('Firestore work_assignments write failed; GCS backup continues:', err);
  }
}

export async function createWorkAssignment(params: {
  targetPortal: WorkAssignmentPortal;
  targetScopeId: string;
  targetScopeName: string;
  assignedToName: string;
  assignedToDepartment: string;
  title: string;
  instructions: string;
  sourceContext?: string;
  priority: WorkAssignmentPriority;
  dueDate: string;
  assignedByName: string;
}): Promise<WorkAssignment> {
  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to assign work.');
  }

  const cleanPerson = params.assignedToName.trim();
  const cleanDept = params.assignedToDepartment.trim();
  const cleanTitle = params.title.trim();
  const cleanInstructions = params.instructions.trim();

  if (cleanPerson.length < 2) {
    throw new Error('Please enter the assigned person name (min 2 characters).');
  }
  if (cleanDept.length < 2) {
    throw new Error('Please specify the department or role (min 2 characters).');
  }
  if (cleanTitle.length < 2) {
    throw new Error('Please enter a work title (min 2 characters).');
  }
  if (cleanInstructions.length < 2) {
    throw new Error('Please enter clear work instructions.');
  }

  const nowIso = new Date().toISOString();
  const id = `wa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();

  const record: WorkAssignment = {
    id,
    targetPortal: params.targetPortal,
    targetScopeId: params.targetScopeId.slice(0, 128),
    targetScopeName: params.targetScopeName.trim().slice(0, 120),
    assignedToName: cleanPerson.slice(0, 100),
    assignedToDepartment: cleanDept.slice(0, 100),
    title: cleanTitle.slice(0, 160),
    instructions: cleanInstructions.slice(0, 800),
    ...(params.sourceContext?.trim()
      ? { sourceContext: params.sourceContext.trim().slice(0, 240) }
      : {}),
    priority: params.priority,
    status: 'assigned',
    dueDate: params.dueDate,
    assignedByUid: auth.currentUser.uid,
    assignedByName: params.assignedByName.trim().slice(0, 100) || 'Management',
    assignedAtIso: nowIso,
    updatedAtIso: nowIso,
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalWorkAssignment(record);
  await invalidateCachePrefix('wa_');

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistAssignmentToFirestore(record, false),
        upsertCloudJsonFile(
          assignmentCloudFileName(record.targetPortal, record.id),
          { ...record, syncStatus: 'synced' },
          {
            kind: 'work_assignment',
            targetPortal: record.targetPortal,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync('assignments');
    } catch {
      const pending = { ...record, syncStatus: 'pending_sync' as const };
      await saveLocalWorkAssignment(pending);
      return pending;
    }
  }

  return record;
}

export async function updateWorkAssignmentStatus(params: {
  assignment: WorkAssignment;
  status: WorkAssignmentStatus;
  actorName: string;
  completionNotes?: string;
}): Promise<WorkAssignment> {
  const nowIso = new Date().toISOString();
  const cleanNotes = params.completionNotes?.trim().slice(0, 600) || '';
  const canSyncCloud = navigator.onLine && hasCloudStorageAccess();

  const updated: WorkAssignment = {
    ...params.assignment,
    status: params.status,
    ...(cleanNotes ? { completionNotes: cleanNotes } : {}),
    ...(params.status === 'completed'
      ? {
          completedByName: params.actorName.trim().slice(0, 100) || 'Staff',
          completedAtIso: nowIso,
        }
      : {}),
    updatedAtIso: nowIso,
    syncStatus: canSyncCloud ? 'synced' : 'pending_sync',
  };

  await saveLocalWorkAssignment(updated);
  await invalidateCachePrefix('wa_');

  if (canSyncCloud) {
    try {
      const [, file] = await Promise.all([
        persistAssignmentToFirestore(updated, true),
        upsertCloudJsonFile(
          assignmentCloudFileName(updated.targetPortal, updated.id),
          { ...updated, syncStatus: 'synced' },
          {
            kind: 'work_assignment',
            targetPortal: updated.targetPortal,
          }
        ),
      ]);
      await rememberCloudFileModified(file);
      notifyCloudSync('assignments');
    } catch {
      const pending = { ...updated, syncStatus: 'pending_sync' as const };
      await saveLocalWorkAssignment(pending);
      return pending;
    }
  }

  return updated;
}

export async function deleteWorkAssignment(assignmentId: string): Promise<void> {
  const allLocal = await getAllLocalWorkAssignments();
  const target = allLocal.find((a) => a.id === assignmentId);

  await deleteLocalWorkAssignment(assignmentId);
  await invalidateCachePrefix('wa_');

  if (navigator.onLine && hasCloudStorageAccess()) {
    const deleteFirestore = deleteDoc(doc(db, 'work_assignments', assignmentId)).catch(
      (err) => {
        console.warn('Firestore work_assignments delete failed; GCS backup continues:', err);
      }
    );

    if (target) {
      await Promise.all([
        deleteFirestore,
        deleteCloudFileByName(assignmentCloudFileName(target.targetPortal, assignmentId)),
      ]);
    } else {
      await Promise.all([
        deleteFirestore,
        ...(['outlet', 'factory', 'manager'] as const).map((portal) =>
          deleteCloudFileByName(assignmentCloudFileName(portal, assignmentId))
        ),
      ]);
    }
    notifyCloudSync('assignments');
  }
}

export async function drainPendingAssignmentSync(): Promise<number> {
  if (!navigator.onLine || !hasCloudStorageAccess()) return 0;
  let synced = 0;

  try {
    const all = await getAllLocalWorkAssignments();
    for (const item of all) {
      if (item.syncStatus !== 'pending_sync') continue;
      try {
        const clean: WorkAssignment = { ...item, syncStatus: 'synced' };
        const [, file] = await Promise.all([
          persistAssignmentToFirestore(clean, item.status !== 'assigned'),
          upsertCloudJsonFile(
            assignmentCloudFileName(item.targetPortal, item.id),
            clean,
            { kind: 'work_assignment', targetPortal: item.targetPortal }
          ),
        ]);
        await rememberCloudFileModified(file);
        await saveLocalWorkAssignment(clean);
        await invalidateCachePrefix('wa_');
        synced++;
      } catch (err) {
        if (isCloudStorageAuthError(err)) return synced;
      }
    }
  } catch {
    // Ignore IDB read failure
  }

  if (synced > 0) {
    notifyCloudSync('assignments');
  }
  return synced;
}
