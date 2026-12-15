import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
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
  deleteLocalWorkAssignment,
  getAllLocalWorkAssignments,
  saveLocalWorkAssignment,
} from './offlineDb';

function tsToIso(val: unknown, fallback: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return fallback;
}

function mapDocToWorkAssignment(
  id: string,
  data: Record<string, unknown>
): WorkAssignment {
  const assignedIso = String(data.assignedAtIso || new Date().toISOString());
  return {
    id,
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
    updatedAtIso: tsToIso(data.updatedAt, assignedIso),
    syncStatus: 'synced',
  };
}

export async function loadAllWorkAssignments(): Promise<WorkAssignment[]> {
  let localRows: WorkAssignment[] = [];
  try {
    localRows = await getAllLocalWorkAssignments();
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'work_assignments'),
        where('targetPortal', 'in', ['outlet', 'factory', 'manager']),
        limit(60)
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToWorkAssignment(d.id, d.data()));
      for (const row of remote) {
        await saveLocalWorkAssignment(row);
      }
      const map = new Map<string, WorkAssignment>();
      localRows.forEach((r) => map.set(r.id, r));
      remote.forEach((r) => map.set(r.id, r));
      return Array.from(map.values()).sort((a, b) =>
        b.assignedAtIso.localeCompare(a.assignedAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not load work assignments:', error);
      }
    }
  }

  return localRows;
}

export async function loadPortalWorkAssignments(
  portal: WorkAssignmentPortal,
  scopeId?: string
): Promise<WorkAssignment[]> {
  let localRows: WorkAssignment[] = [];
  try {
    const allLocal = await getAllLocalWorkAssignments();
    localRows = allLocal.filter(
      (a) =>
        a.targetPortal === portal &&
        (!scopeId ||
          a.targetScopeId === scopeId ||
          a.targetScopeId === 'all_outlets' ||
          a.targetScopeId === 'all_factory')
    );
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'work_assignments'),
        where('targetPortal', '==', portal),
        limit(50)
      );
      const snap = await getDocs(q);
      const remoteAll = snap.docs.map((d) => mapDocToWorkAssignment(d.id, d.data()));
      for (const row of remoteAll) {
        await saveLocalWorkAssignment(row);
      }
      const remoteFiltered = remoteAll.filter(
        (a) =>
          !scopeId ||
          a.targetScopeId === scopeId ||
          a.targetScopeId === 'all_outlets' ||
          a.targetScopeId === 'all_factory'
      );
      const map = new Map<string, WorkAssignment>();
      localRows.forEach((r) => map.set(r.id, r));
      remoteFiltered.forEach((r) => map.set(r.id, r));
      return Array.from(map.values()).sort((a, b) =>
        b.assignedAtIso.localeCompare(a.assignedAtIso)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not fetch portal work assignments:', error);
      }
    }
  }

  return localRows;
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
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalWorkAssignment(record);

  if (navigator.onLine) {
    const path = `work_assignments/${id}`;
    try {
      await setDoc(doc(db, 'work_assignments', id), {
        id: record.id,
        targetPortal: record.targetPortal,
        targetScopeId: record.targetScopeId,
        targetScopeName: record.targetScopeName,
        assignedToName: record.assignedToName,
        assignedToDepartment: record.assignedToDepartment,
        title: record.title,
        instructions: record.instructions,
        ...(record.sourceContext ? { sourceContext: record.sourceContext } : {}),
        priority: record.priority,
        status: record.status,
        dueDate: record.dueDate,
        assignedByUid: record.assignedByUid,
        assignedByName: record.assignedByName,
        assignedAtIso: record.assignedAtIso,
        updatedAt: serverTimestamp(),
        authPin: MANAGEMENT_PIN,
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...record, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...record, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.CREATE, path);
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
  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to update task status.');
  }

  const nowIso = new Date().toISOString();
  const cleanNotes = params.completionNotes?.trim().slice(0, 600) || '';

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
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalWorkAssignment(updated);

  if (navigator.onLine) {
    const path = `work_assignments/${updated.id}`;
    const patch: Record<string, unknown> = {
      status: updated.status,
      updatedAt: serverTimestamp(),
    };
    if (updated.completionNotes !== undefined) {
      patch.completionNotes = updated.completionNotes;
    }
    if (updated.completedByName !== undefined) {
      patch.completedByName = updated.completedByName;
    }
    if (updated.completedAtIso !== undefined) {
      patch.completedAtIso = updated.completedAtIso;
    }
    try {
      await updateDoc(doc(db, 'work_assignments', updated.id), patch);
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

export async function deleteWorkAssignment(assignmentId: string): Promise<void> {
  await deleteLocalWorkAssignment(assignmentId);
  if (navigator.onLine && auth.currentUser) {
    const path = `work_assignments/${assignmentId}`;
    try {
      await deleteDoc(doc(db, 'work_assignments', assignmentId));
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return;
      }
      if (!isTransientOfflineError(error)) {
        handleFirestoreError(error, OperationType.DELETE, path);
      }
    }
  }
}
