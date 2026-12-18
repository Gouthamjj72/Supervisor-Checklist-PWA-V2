import {
  deleteObject,
  getBytes,
  getMetadata,
  list,
  ref,
  StorageReference,
  uploadString,
} from 'firebase/storage';
import {
  DEFAULT_GCS_BUCKET,
  FIREBASE_APP_CHECK_CONSOLE_URL,
  FIREBASE_STORAGE_CONSOLE_URL,
  getCloudStorageInstance,
  hasCloudStorageAccess,
} from './firebase';
import { getAppState, removeAppState, setAppState } from './offlineDb';

export const GCS_ROOT_PREFIX = 'srlb_cloud_storage';
const GCS_BUCKET_STATE_KEY = 'srlb_gcs_bucket_name';

export const DEFAULT_CLOUD_PAGE_SIZE = 50;
export const MAX_CLOUD_PAGE_SIZE = 50;

export interface CloudFileMeta {
  id: string; // fullPath in Google Cloud Storage
  name: string; // filename without folder prefix
  modifiedTime?: string;
}

export interface PaginatedCloudFiles {
  files: CloudFileMeta[];
  nextPageToken: string | null;
}

export class CloudStorageAuthError extends Error {
  constructor(message = 'Google Sign-In is required for Google Cloud Storage sync.') {
    super(message);
    this.name = 'CloudStorageAuthError';
  }
}

export function isCloudStorageAuthError(error: unknown): boolean {
  if (error instanceof CloudStorageAuthError) return true;
  const code = (error as { code?: string } | null)?.code || '';
  return code === 'storage/unauthenticated';
}

const fileModifiedCache = new Map<string, string>();
let activeBucketCache: string | null = null;

function normalizeBucketInput(input: string): string {
  return input
    .trim()
    .replace(/^gs:\/\//i, '')
    .replace(/^https?:\/\/storage\.googleapis\.com\//i, '')
    .replace(/^https?:\/\/console\.cloud\.google\.com\/storage\/browser\//i, '')
    .split(/[?#/]/)[0]
    .trim();
}

export async function getSavedCustomGcsBucket(): Promise<string> {
  if (activeBucketCache !== null) return activeBucketCache;
  const saved = (await getAppState(GCS_BUCKET_STATE_KEY)) || '';
  activeBucketCache = saved;
  return saved;
}

export async function getEffectiveGcsBucketName(): Promise<string> {
  const custom = await getSavedCustomGcsBucket();
  return custom || DEFAULT_GCS_BUCKET;
}

export async function getGcsBucketConsoleUrl(): Promise<string> {
  const bucket = await getEffectiveGcsBucketName();
  return `https://console.cloud.google.com/storage/browser/${encodeURIComponent(
    bucket
  )}/${GCS_ROOT_PREFIX}`;
}

export async function setCustomGcsBucket(bucketInput: string): Promise<string> {
  const clean = normalizeBucketInput(bucketInput);
  activeBucketCache = clean;
  fileModifiedCache.clear();

  if (!clean) {
    await removeAppState(GCS_BUCKET_STATE_KEY);
    return '';
  }

  await setAppState(GCS_BUCKET_STATE_KEY, clean);
  return clean;
}

async function getStorageInstance() {
  if (!hasCloudStorageAccess()) {
    throw new CloudStorageAuthError();
  }
  const custom = await getSavedCustomGcsBucket();
  return getCloudStorageInstance(custom || undefined);
}

function getStorageErrorCode(err: unknown): string {
  return String((err as { code?: string } | null)?.code || '');
}

function formatStorageError(err: unknown, actionLabel: string): Error {
  const code = getStorageErrorCode(err);
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (
    lower.includes('app check') ||
    lower.includes('app-check') ||
    code.includes('app-check')
  ) {
    return new Error(
      `Firebase App Check is enforced on Cloud Storage without a configured key. Unenforce Cloud Storage in Firebase Console → App Check → APIs (${FIREBASE_APP_CHECK_CONSOLE_URL}).`
    );
  }
  if (code === 'storage/unauthenticated') {
    return new CloudStorageAuthError();
  }
  if (code === 'storage/unauthorized') {
    return new Error(
      `Google Cloud Storage permission denied during ${actionLabel}. Please ensure Firebase Storage rules allow authenticated staff access (${FIREBASE_STORAGE_CONSOLE_URL}).`
    );
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/project-not-found') {
    return new Error(
      `Google Cloud Storage bucket not initialized yet. Open Firebase Console → Storage (${FIREBASE_STORAGE_CONSOLE_URL}) and click Get Started, or link your GCS bucket in Cloud Storage Settings.`
    );
  }
  if (msg.includes('404') || lower.includes('not found')) {
    return new Error(
      `Google Cloud Storage bucket not found yet. Open Firebase Console → Storage (${FIREBASE_STORAGE_CONSOLE_URL}) and click Get Started.`
    );
  }
  return err instanceof Error ? err : new Error(msg || `Cloud Storage ${actionLabel} failed.`);
}

/**
 * Resolves a logical document name to one or more exact Google Cloud Storage object paths
 * so list(prefixRef, { maxResults: 50, pageToken }) scopes strictly by folder prefix.
 */
export function resolveCloudObjectPaths(logicalFileName: string): string[] {
  if (
    logicalFileName === 'outlets.json' ||
    logicalFileName.startsWith('config__')
  ) {
    return [`${GCS_ROOT_PREFIX}/config/${logicalFileName}`];
  }

  if (logicalFileName.startsWith('open_issues__')) {
    return [`${GCS_ROOT_PREFIX}/open_issues/${logicalFileName}`];
  }

  if (logicalFileName.startsWith('session__')) {
    const base = logicalFileName.replace(/^session__/, '').replace(/\.json$/, '');
    const parts = base.split('__');
    const inspectionDate = parts[0] || 'unknown';
    const outletId = parts.slice(1, -1).join('__') || 'unknown';
    return [
      `${GCS_ROOT_PREFIX}/sessions_by_date/${inspectionDate}/${logicalFileName}`,
      `${GCS_ROOT_PREFIX}/sessions_by_outlet/${outletId}/${logicalFileName}`,
    ];
  }

  if (logicalFileName.startsWith('factory_sub__')) {
    const base = logicalFileName.replace(/^factory_sub__/, '').replace(/\.json$/, '');
    const auditDate = base.split('__')[0] || 'unknown';
    return [`${GCS_ROOT_PREFIX}/factory_submissions/${auditDate}/${logicalFileName}`];
  }

  if (logicalFileName.startsWith('factory_audit__')) {
    return [`${GCS_ROOT_PREFIX}/factory_audits/${logicalFileName}`];
  }

  if (logicalFileName.startsWith('mgr_res__')) {
    const base = logicalFileName.replace(/^mgr_res__/, '').replace(/\.json$/, '');
    const outletId = base.split('__')[0] || 'unknown';
    return [
      `${GCS_ROOT_PREFIX}/manager_resolutions_by_outlet/${outletId}/${logicalFileName}`,
      `${GCS_ROOT_PREFIX}/manager_resolutions_all/${logicalFileName}`,
    ];
  }

  if (logicalFileName.startsWith('complaint__')) {
    const base = logicalFileName.replace(/^complaint__/, '').replace(/\.json$/, '');
    const outletId = base.split('__')[0] || 'unknown';
    return [
      `${GCS_ROOT_PREFIX}/complaints_by_outlet/${outletId}/${logicalFileName}`,
      `${GCS_ROOT_PREFIX}/complaints_all/${logicalFileName}`,
    ];
  }

  if (logicalFileName.startsWith('assignment__')) {
    const base = logicalFileName.replace(/^assignment__/, '').replace(/\.json$/, '');
    const portal = base.split('__')[0] || 'outlet';
    return [
      `${GCS_ROOT_PREFIX}/assignments_by_portal/${portal}/${logicalFileName}`,
      `${GCS_ROOT_PREFIX}/assignments_all/${logicalFileName}`,
    ];
  }

  return [`${GCS_ROOT_PREFIX}/misc/${logicalFileName}`];
}

export async function listCloudObjectsPaginated(params: {
  folderPath: string;
  pageSize?: number;
  pageToken?: string | null;
}): Promise<PaginatedCloudFiles> {
  const storage = await getStorageInstance();
  const pageSize = Math.min(
    MAX_CLOUD_PAGE_SIZE,
    Math.max(1, params.pageSize ?? DEFAULT_CLOUD_PAGE_SIZE)
  );
  const folderRef = ref(storage, params.folderPath);

  try {
    const res = await list(folderRef, {
      maxResults: pageSize,
      ...(params.pageToken ? { pageToken: params.pageToken } : {}),
    });

    const files: CloudFileMeta[] = await Promise.all(
      res.items.map(async (itemRef: StorageReference) => {
        let modifiedTime: string | undefined;
        try {
          const meta = await getMetadata(itemRef);
          modifiedTime = meta.updated || meta.timeCreated;
          if (modifiedTime) {
            fileModifiedCache.set(itemRef.fullPath, modifiedTime);
          }
        } catch {
          // Ignore per-item metadata error; reader can still fetch payload
        }
        return {
          id: itemRef.fullPath,
          name: itemRef.name,
          modifiedTime,
        };
      })
    );

    return {
      files,
      nextPageToken: res.nextPageToken || null,
    };
  } catch (err) {
    const code = getStorageErrorCode(err);
    if (code === 'storage/object-not-found') {
      return { files: [], nextPageToken: null };
    }
    throw formatStorageError(err, 'list');
  }
}

export async function readCloudJsonAtPath<T>(
  fullPath: string
): Promise<{ file: CloudFileMeta; data: T } | null> {
  const storage = await getStorageInstance();
  const objRef = ref(storage, fullPath);

  try {
    const [bytes, meta] = await Promise.all([
      getBytes(objRef),
      getMetadata(objRef).catch(() => null),
    ]);
    const text = new TextDecoder().decode(new Uint8Array(bytes));
    const data = JSON.parse(text) as T;
    const modifiedTime = meta?.updated || meta?.timeCreated;
    if (modifiedTime) {
      fileModifiedCache.set(fullPath, modifiedTime);
    }
    return {
      file: {
        id: fullPath,
        name: objRef.name,
        modifiedTime,
      },
      data,
    };
  } catch (err) {
    const code = getStorageErrorCode(err);
    if (code === 'storage/object-not-found') {
      return null;
    }
    throw formatStorageError(err, 'read');
  }
}

export async function readCloudJsonByName<T>(
  logicalFileName: string
): Promise<{ file: CloudFileMeta; data: T } | null> {
  const paths = resolveCloudObjectPaths(logicalFileName);
  return readCloudJsonAtPath<T>(paths[0]);
}

export async function readCloudJsonFile<T>(objectPath: string): Promise<T> {
  const res = await readCloudJsonAtPath<T>(objectPath);
  if (!res) {
    throw new Error(`Google Cloud Storage object not found: ${objectPath}`);
  }
  return res.data;
}

export async function upsertCloudJsonFile<T>(
  logicalFileName: string,
  data: T,
  customMetadata?: Record<string, string>
): Promise<CloudFileMeta> {
  const storage = await getStorageInstance();
  const paths = resolveCloudObjectPaths(logicalFileName);
  const payload = JSON.stringify(data);

  try {
    const results = await Promise.all(
      paths.map((objectPath) =>
        uploadString(ref(storage, objectPath), payload, 'raw', {
          contentType: 'application/json; charset=utf-8',
          ...(customMetadata ? { customMetadata } : {}),
        })
      )
    );

    const primary = results[0];
    const modifiedTime = primary.metadata.updated || primary.metadata.timeCreated;
    const primaryPath = paths[0];
    if (modifiedTime) {
      fileModifiedCache.set(primaryPath, modifiedTime);
    }
    return {
      id: primaryPath,
      name: primary.ref.name,
      modifiedTime,
    };
  } catch (err) {
    throw formatStorageError(err, 'upload');
  }
}

export async function deleteCloudFileByName(
  logicalFileName: string
): Promise<boolean> {
  const storage = await getStorageInstance();
  const paths = resolveCloudObjectPaths(logicalFileName);
  let deletedAny = false;

  for (const objectPath of paths) {
    try {
      await deleteObject(ref(storage, objectPath));
      fileModifiedCache.delete(objectPath);
      deletedAny = true;
    } catch (err) {
      const code = getStorageErrorCode(err);
      if (code !== 'storage/object-not-found') {
        throw formatStorageError(err, 'delete');
      }
    }
  }

  return deletedAny;
}

export async function testCloudStorageConnection(): Promise<{
  bucket: string;
  ok: boolean;
  message: string;
}> {
  const bucket = await getEffectiveGcsBucketName();
  const storage = await getStorageInstance();
  const probeRef = ref(storage, `${GCS_ROOT_PREFIX}/config/_healthcheck.json`);

  try {
    await uploadString(
      probeRef,
      JSON.stringify({ checkedAtIso: new Date().toISOString() }),
      'raw',
      { contentType: 'application/json; charset=utf-8' }
    );
    await getBytes(probeRef);
    return {
      bucket,
      ok: true,
      message: `Connected cleanly to Google Cloud Storage bucket "${bucket}".`,
    };
  } catch (err) {
    const formatted = formatStorageError(err, 'connection test');
    return {
      bucket,
      ok: false,
      message: formatted.message,
    };
  }
}

export function getCachedCloudFileModified(objectPath: string): string | undefined {
  return fileModifiedCache.get(objectPath);
}
