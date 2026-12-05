import { DBSchema, IDBPDatabase, openDB } from 'idb';
import {
  ConfigListItem,
  InspectionDraft,
  InspectionSessionRecord,
  Outlet,
  OutletOpenIssues,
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
}

const DB_NAME = 'srlb-outlet-checklist-db';
const DB_VERSION = 1;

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
