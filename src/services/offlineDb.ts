import { DBSchema, IDBPDatabase, openDB } from 'idb';
import {
  ConfigListItem,
  FactoryChecklistItemEntry,
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
  InspectionDraft,
  InspectionSessionRecord,
  ManagerWorkResolution,
  Outlet,
  OutletOpenIssues,
  ShopComplaintRecord,
  WorkAssignment,
} from '../types/audit';

interface SyncQueueItem {
  id: string;
  session: InspectionSessionRecord;
  queuedAtIso: string;
}

interface ChecklistConfigCache {
  id: 'appliances' | 'containers';
  items: ConfigListItem[];
  updatedAtIso: string;
}

interface AppStateEntry {
  key: string;
  value: string;
}

export interface FactoryDepartmentDraft {
  id: string; // `${auditDate}__${departmentId}`
  auditDate: string;
  departmentId: FactoryDepartmentId;
  items: FactoryChecklistItemEntry[];
  lastEditedIso: string;
}

interface SRLBDatabase extends DBSchema {
  drafts: {
    key: string;
    value: InspectionDraft;
  };
  sessions: {
    key: string;
    value: InspectionSessionRecord;
    indexes: {
      'by-supervisor-outlet': [string, string];
      'by-date': string;
    };
  };
  sync_queue: {
    key: string;
    value: SyncQueueItem;
  };
  outlets: {
    key: string;
    value: Outlet;
  };
  configs: {
    key: 'appliances' | 'containers';
    value: ChecklistConfigCache;
  };
  open_issues: {
    key: string;
    value: OutletOpenIssues;
  };
  app_state: {
    key: string;
    value: AppStateEntry;
  };
  factory_drafts: {
    key: string;
    value: FactoryDepartmentDraft;
  };
  factory_submissions: {
    key: string;
    value: FactoryDepartmentSubmission;
    indexes: {
      'by-date': string;
    };
  };
  factory_audits: {
    key: string;
    value: FactoryFinalAuditRecord;
  };
  manager_resolutions: {
    key: string;
    value: ManagerWorkResolution;
    indexes: {
      'by-outlet': string;
    };
  };
  shop_complaints: {
    key: string;
    value: ShopComplaintRecord;
    indexes: {
      'by-outlet': string;
    };
  };
  work_assignments: {
    key: string;
    value: WorkAssignment;
    indexes: {
      'by-portal': string;
    };
  };
}

const DB_NAME = 'srlb-outlet-checklist-db';
const DB_VERSION = 3;

let dbPromise: Promise<IDBPDatabase<SRLBDatabase>> | null = null;

function getDb(): Promise<IDBPDatabase<SRLBDatabase>> {
  if (!dbPromise) {
    dbPromise = openDB<SRLBDatabase>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('drafts')) {
          db.createObjectStore('drafts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('sessions')) {
          const sessionStore = db.createObjectStore('sessions', { keyPath: 'id' });
          sessionStore.createIndex('by-supervisor-outlet', ['supervisorUid', 'outletId']);
          sessionStore.createIndex('by-date', 'inspectionDate');
        }
        if (!db.objectStoreNames.contains('sync_queue')) {
          db.createObjectStore('sync_queue', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('outlets')) {
          db.createObjectStore('outlets', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('configs')) {
          db.createObjectStore('configs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('open_issues')) {
          db.createObjectStore('open_issues', { keyPath: 'outletId' });
        }
        if (!db.objectStoreNames.contains('app_state')) {
          db.createObjectStore('app_state', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('factory_drafts')) {
          db.createObjectStore('factory_drafts', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('factory_submissions')) {
          const facStore = db.createObjectStore('factory_submissions', { keyPath: 'id' });
          facStore.createIndex('by-date', 'auditDate');
        }
        if (!db.objectStoreNames.contains('factory_audits')) {
          db.createObjectStore('factory_audits', { keyPath: 'auditDate' });
        }
        if (!db.objectStoreNames.contains('manager_resolutions')) {
          const mrStore = db.createObjectStore('manager_resolutions', { keyPath: 'id' });
          mrStore.createIndex('by-outlet', 'outletId');
        }
        if (!db.objectStoreNames.contains('shop_complaints')) {
          const scStore = db.createObjectStore('shop_complaints', { keyPath: 'id' });
          scStore.createIndex('by-outlet', 'outletId');
        }
        if (!db.objectStoreNames.contains('work_assignments')) {
          const waStore = db.createObjectStore('work_assignments', { keyPath: 'id' });
          waStore.createIndex('by-portal', 'targetPortal');
        }
      },
    });
  }
  return dbPromise;
}

export async function saveDraft(draft: InspectionDraft): Promise<void> {
  const db = await getDb();
  await db.put('drafts', draft);
}

export async function getDraft(id: string): Promise<InspectionDraft | undefined> {
  const db = await getDb();
  return db.get('drafts', id);
}

export async function deleteDraft(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('drafts', id);
}

export async function saveLocalSession(session: InspectionSessionRecord): Promise<void> {
  const db = await getDb();
  await db.put('sessions', session);
}

export async function getScopedSupervisorSessions(
  supervisorUid: string,
  outletId: string
): Promise<InspectionSessionRecord[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex(
    'sessions',
    'by-supervisor-outlet',
    [supervisorUid, outletId]
  );
  return rows.sort((a, b) => b.inspectionDate.localeCompare(a.inspectionDate));
}

export async function getLocalSessionsByDate(
  inspectionDate: string
): Promise<InspectionSessionRecord[]> {
  const db = await getDb();
  return db.getAllFromIndex('sessions', 'by-date', inspectionDate);
}

export async function getAllLocalSessionsByOutlet(
  outletId: string
): Promise<InspectionSessionRecord[]> {
  const db = await getDb();
  const all = await db.getAll('sessions');
  return all
    .filter((s) => s.outletId === outletId)
    .sort(
      (a, b) =>
        b.inspectionDate.localeCompare(a.inspectionDate) ||
        b.batchType.localeCompare(a.batchType)
    );
}

export async function getLocalSession(id: string): Promise<InspectionSessionRecord | undefined> {
  const db = await getDb();
  return db.get('sessions', id);
}

export async function deleteLocalSession(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('sessions', id);
}

export async function queueSessionForSync(session: InspectionSessionRecord): Promise<void> {
  const db = await getDb();
  await db.put('sync_queue', {
    id: session.id,
    session,
    queuedAtIso: new Date().toISOString(),
  });
}

export async function getQueuedSyncItems(): Promise<SyncQueueItem[]> {
  const db = await getDb();
  return db.getAll('sync_queue');
}

export async function removeQueuedSyncItem(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('sync_queue', id);
}

export async function saveCachedOutlets(outlets: Outlet[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('outlets', 'readwrite');
  for (const outlet of outlets) {
    await tx.store.put(outlet);
  }
  await tx.done;
}

export async function getCachedOutlets(): Promise<Outlet[]> {
  const db = await getDb();
  const all = await db.getAll('outlets');
  return all.sort((a, b) => a.number - b.number);
}

export async function saveCachedConfig(
  id: 'appliances' | 'containers',
  items: ConfigListItem[]
): Promise<void> {
  const db = await getDb();
  await db.put('configs', {
    id,
    items,
    updatedAtIso: new Date().toISOString(),
  });
}

export async function getCachedConfig(
  id: 'appliances' | 'containers'
): Promise<ConfigListItem[] | undefined> {
  const db = await getDb();
  const row = await db.get('configs', id);
  return row?.items;
}

export async function saveCachedOpenIssues(issues: OutletOpenIssues): Promise<void> {
  const db = await getDb();
  await db.put('open_issues', issues);
}

export async function getCachedOpenIssues(
  outletId: string
): Promise<OutletOpenIssues | undefined> {
  const db = await getDb();
  return db.get('open_issues', outletId);
}

export async function setAppState(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.put('app_state', { key, value });
}

export async function getAppState(key: string): Promise<string | undefined> {
  const db = await getDb();
  const row = await db.get('app_state', key);
  return row?.value;
}

export async function removeAppState(key: string): Promise<void> {
  const db = await getDb();
  await db.delete('app_state', key);
}

export async function isCacheFresh(key: string, ttlMs: number): Promise<boolean> {
  try {
    const raw = await getAppState(key);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < ttlMs;
  } catch {
    return false;
  }
}

export async function markCacheFresh(key: string): Promise<void> {
  try {
    await setAppState(key, String(Date.now()));
  } catch {
    // ignore cache timestamp errors
  }
}

export async function invalidateCacheKey(key: string): Promise<void> {
  try {
    await removeAppState(key);
  } catch {
    // ignore cache invalidation errors
  }
}

export async function invalidateCachePrefix(prefix: string): Promise<void> {
  try {
    const db = await getDb();
    const keys = await db.getAllKeys('app_state');
    for (const k of keys) {
      if (typeof k === 'string' && k.startsWith(prefix)) {
        await db.delete('app_state', k);
      }
    }
  } catch {
    // ignore cache invalidation errors
  }
}

// ---------- Factory Offline Store Helpers ----------

export async function saveFactoryDraft(draft: FactoryDepartmentDraft): Promise<void> {
  const db = await getDb();
  await db.put('factory_drafts', draft);
}

export async function getFactoryDraft(
  id: string
): Promise<FactoryDepartmentDraft | undefined> {
  const db = await getDb();
  return db.get('factory_drafts', id);
}

export async function deleteFactoryDraft(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('factory_drafts', id);
}

export async function saveLocalFactorySubmission(
  submission: FactoryDepartmentSubmission
): Promise<void> {
  const db = await getDb();
  await db.put('factory_submissions', submission);
}

export async function getLocalFactorySubmissionsByDate(
  auditDate: string
): Promise<FactoryDepartmentSubmission[]> {
  const db = await getDb();
  return db.getAllFromIndex('factory_submissions', 'by-date', auditDate);
}

export async function getAllLocalFactorySubmissions(): Promise<
  FactoryDepartmentSubmission[]
> {
  const db = await getDb();
  return db.getAll('factory_submissions');
}

export async function saveLocalFactoryAudit(
  audit: FactoryFinalAuditRecord
): Promise<void> {
  const db = await getDb();
  await db.put('factory_audits', audit);
}

export async function getLocalFactoryAudit(
  auditDate: string
): Promise<FactoryFinalAuditRecord | undefined> {
  const db = await getDb();
  return db.get('factory_audits', auditDate);
}

export async function getAllLocalFactoryAudits(): Promise<FactoryFinalAuditRecord[]> {
  const db = await getDb();
  const rows = await db.getAll('factory_audits');
  return rows.sort((a, b) => b.auditDate.localeCompare(a.auditDate));
}

// ---------- Managers Offline Store Helpers ----------

export async function saveLocalManagerResolution(
  resolution: ManagerWorkResolution
): Promise<void> {
  const db = await getDb();
  await db.put('manager_resolutions', resolution);
}

export async function getLocalManagerResolutionsByOutlet(
  outletId: string
): Promise<ManagerWorkResolution[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('manager_resolutions', 'by-outlet', outletId);
  return rows.sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
}

export async function saveLocalShopComplaint(
  complaint: ShopComplaintRecord
): Promise<void> {
  const db = await getDb();
  await db.put('shop_complaints', complaint);
}

export async function getLocalShopComplaintsByOutlet(
  outletId: string
): Promise<ShopComplaintRecord[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('shop_complaints', 'by-outlet', outletId);
  return rows.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

export async function getAllLocalOpenIssues(): Promise<OutletOpenIssues[]> {
  const db = await getDb();
  return db.getAll('open_issues');
}

export async function getAllLocalManagerResolutions(): Promise<ManagerWorkResolution[]> {
  const db = await getDb();
  const rows = await db.getAll('manager_resolutions');
  return rows.sort((a, b) => b.resolvedAtIso.localeCompare(a.resolvedAtIso));
}

export async function getAllLocalShopComplaints(): Promise<ShopComplaintRecord[]> {
  const db = await getDb();
  const rows = await db.getAll('shop_complaints');
  return rows.sort((a, b) => b.createdAtIso.localeCompare(a.createdAtIso));
}

// ---------- Work Assignments Offline Store Helpers ----------

export async function saveLocalWorkAssignment(
  assignment: WorkAssignment
): Promise<void> {
  const db = await getDb();
  await db.put('work_assignments', assignment);
}

export async function getAllLocalWorkAssignments(): Promise<WorkAssignment[]> {
  const db = await getDb();
  const rows = await db.getAll('work_assignments');
  return rows.sort((a, b) => b.assignedAtIso.localeCompare(a.assignedAtIso));
}

export async function deleteLocalWorkAssignment(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('work_assignments', id);
}

