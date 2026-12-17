import {
  clearDriveAccessToken,
  getDriveAccessToken,
} from './firebase';
import { getAppState, removeAppState, setAppState } from './offlineDb';

const DRIVE_FILES_API = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

export const DRIVE_ROOT_FOLDER_NAME = 'SRLB_Audit_Cloud_Storage';
const DRIVE_FOLDER_STATE_KEY = 'srlb_drive_root_folder_id';

export interface DriveFileMeta {
  id: string;
  name: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive connection required. Please tap "Connect Google Drive".') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export function isDriveAuthError(error: unknown): boolean {
  return error instanceof DriveAuthError;
}

let cachedRootFolderId: string | null = null;
let folderLookupPromise: Promise<string> | null = null;
const fileIdCache = new Map<string, string>();
const fileModifiedCache = new Map<string, string>();

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveFetch(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = getDriveAccessToken();
  if (!token) {
    throw new DriveAuthError();
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);

  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearDriveAccessToken();
    throw new DriveAuthError(
      'Google Drive session expired. Please reconnect Google Drive to continue syncing.'
    );
  }
  return res;
}

export function resetDriveFolderCache(): void {
  cachedRootFolderId = null;
  folderLookupPromise = null;
  fileIdCache.clear();
  fileModifiedCache.clear();
}

export async function getSavedCustomDriveFolderId(): Promise<string> {
  return (await getAppState(DRIVE_FOLDER_STATE_KEY)) || '';
}

export async function setCustomDriveFolderId(folderIdInput: string): Promise<string> {
  const clean = folderIdInput
    .trim()
    .replace(/^https?:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\//i, '')
    .split(/[?#]/)[0]
    .trim();
  resetDriveFolderCache();
  if (!clean) {
    await removeAppState(DRIVE_FOLDER_STATE_KEY);
    return '';
  }
  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(clean)}?fields=id,name,mimeType,trashed&supportsAllDrives=true`
  );
  if (!res.ok) {
    throw new Error('Could not access that Google Drive Folder ID. Verify sharing permissions and Folder ID.');
  }
  const meta = (await res.json()) as { id: string; mimeType?: string; trashed?: boolean };
  if (meta.trashed || meta.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('The provided ID is not an active Google Drive folder.');
  }
  await setAppState(DRIVE_FOLDER_STATE_KEY, meta.id);
  cachedRootFolderId = meta.id;
  return meta.id;
}

export async function getDriveRootFolderId(): Promise<string> {
  if (cachedRootFolderId) return cachedRootFolderId;
  if (folderLookupPromise) return folderLookupPromise;

  folderLookupPromise = (async () => {
    const savedId = await getAppState(DRIVE_FOLDER_STATE_KEY);
    if (savedId) {
      try {
        const checkRes = await driveFetch(
          `${DRIVE_FILES_API}/${encodeURIComponent(savedId)}?fields=id,trashed&supportsAllDrives=true`
        );
        if (checkRes.ok) {
          const meta = (await checkRes.json()) as { id: string; trashed?: boolean };
          if (meta.id && !meta.trashed) {
            cachedRootFolderId = meta.id;
            return meta.id;
          }
        }
      } catch (err) {
        if (isDriveAuthError(err)) throw err;
        // Fall back to searching by folder name if saved ID was unreachable
      }
    }

    const q = `name = '${escapeDriveQueryValue(
      DRIVE_ROOT_FOLDER_NAME
    )}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
    const listUrl = `${DRIVE_FILES_API}?q=${encodeURIComponent(
      q
    )}&fields=files(id,name,shared)&pageSize=10&supportsAllDrives=true&includeItemsFromAllDrives=true`;

    const listRes = await driveFetch(listUrl);
    if (!listRes.ok) {
      const txt = await listRes.text();
      throw new Error(`Google Drive folder lookup failed (${listRes.status}): ${txt}`);
    }
    const listJson = (await listRes.json()) as {
      files?: Array<{ id: string; name: string; shared?: boolean }>;
    };
    const found =
      listJson.files?.find((f) => f.shared) || listJson.files?.[0] || null;
    if (found?.id) {
      cachedRootFolderId = found.id;
      await setAppState(DRIVE_FOLDER_STATE_KEY, found.id);
      return found.id;
    }

    const createRes = await driveFetch(`${DRIVE_FILES_API}?supportsAllDrives=true`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DRIVE_ROOT_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    });
    if (!createRes.ok) {
      const txt = await createRes.text();
      throw new Error(`Could not create Google Drive storage folder (${createRes.status}): ${txt}`);
    }
    const created = (await createRes.json()) as { id: string };
    cachedRootFolderId = created.id;
    await setAppState(DRIVE_FOLDER_STATE_KEY, created.id);
    return created.id;
  })().finally(() => {
    folderLookupPromise = null;
  });

  return folderLookupPromise;
}

export async function getDriveFolderShareUrl(): Promise<string | null> {
  if (!getDriveAccessToken()) {
    const savedId = await getAppState(DRIVE_FOLDER_STATE_KEY);
    return savedId ? `https://drive.google.com/drive/folders/${savedId}` : null;
  }
  const id = await getDriveRootFolderId();
  return `https://drive.google.com/drive/folders/${id}`;
}

export const DEFAULT_DRIVE_PAGE_SIZE = 50;
export const MAX_DRIVE_PAGE_SIZE = 50;

export interface PaginatedDriveFiles {
  files: DriveFileMeta[];
  nextPageToken: string | null;
}

export async function listDriveFilesPaginated(params: {
  namePrefix?: string;
  nameContains?: string;
  nameContainsList?: string[];
  modifiedAfterIso?: string;
  modifiedBeforeIso?: string;
  pageSize?: number;
  pageToken?: string | null;
}): Promise<PaginatedDriveFiles> {
  const rootId = await getDriveRootFolderId();
  const clauses = [`'${escapeDriveQueryValue(rootId)}' in parents`, 'trashed = false'];
  if (params.namePrefix) {
    clauses.push(`name contains '${escapeDriveQueryValue(params.namePrefix)}'`);
  }
  if (params.nameContains) {
    clauses.push(`name contains '${escapeDriveQueryValue(params.nameContains)}'`);
  }
  if (params.nameContainsList) {
    for (const part of params.nameContainsList) {
      if (part) {
        clauses.push(`name contains '${escapeDriveQueryValue(part)}'`);
      }
    }
  }
  if (params.modifiedAfterIso) {
    clauses.push(`modifiedTime >= '${escapeDriveQueryValue(params.modifiedAfterIso)}'`);
  }
  if (params.modifiedBeforeIso) {
    clauses.push(`modifiedTime <= '${escapeDriveQueryValue(params.modifiedBeforeIso)}'`);
  }

  const q = clauses.join(' and ');
  const pageSize = Math.min(
    MAX_DRIVE_PAGE_SIZE,
    Math.max(1, params.pageSize ?? DEFAULT_DRIVE_PAGE_SIZE)
  );
  const pageTokenParam = params.pageToken
    ? `&pageToken=${encodeURIComponent(params.pageToken)}`
    : '';
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(
    q
  )}&fields=nextPageToken,files(id,name,modifiedTime,appProperties)&orderBy=modifiedTime desc&pageSize=${pageSize}${pageTokenParam}&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const res = await driveFetch(url);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google Drive list failed (${res.status}): ${txt}`);
  }
  const json = (await res.json()) as {
    files?: DriveFileMeta[];
    nextPageToken?: string;
  };
  const files = json.files || [];
  for (const f of files) {
    fileIdCache.set(f.name, f.id);
    if (f.modifiedTime) {
      fileModifiedCache.set(f.id, f.modifiedTime);
    }
  }
  return {
    files,
    nextPageToken: json.nextPageToken || null,
  };
}

export async function listDriveFiles(params: {
  namePrefix?: string;
  nameContains?: string;
  nameContainsList?: string[];
  modifiedAfterIso?: string;
  modifiedBeforeIso?: string;
  pageSize?: number;
  pageToken?: string | null;
}): Promise<DriveFileMeta[]> {
  const { files } = await listDriveFilesPaginated(params);
  return files;
}

export async function findDriveFileByName(
  fileName: string
): Promise<DriveFileMeta | null> {
  const rootId = await getDriveRootFolderId();
  const q = `'${escapeDriveQueryValue(rootId)}' in parents and name = '${escapeDriveQueryValue(
    fileName
  )}' and trashed = false`;
  const url = `${DRIVE_FILES_API}?q=${encodeURIComponent(
    q
  )}&fields=files(id,name,modifiedTime,appProperties)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;

  const res = await driveFetch(url);
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google Drive file search failed (${res.status}): ${txt}`);
  }
  const json = (await res.json()) as { files?: DriveFileMeta[] };
  const file = json.files?.[0] || null;
  if (file) {
    fileIdCache.set(file.name, file.id);
    if (file.modifiedTime) fileModifiedCache.set(file.id, file.modifiedTime);
  }
  return file;
}

export async function readDriveJsonFile<T>(fileId: string): Promise<T> {
  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`
  );
  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google Drive read failed (${res.status}): ${txt}`);
  }
  return (await res.json()) as T;
}

export async function readDriveJsonByName<T>(
  fileName: string
): Promise<{ file: DriveFileMeta; data: T } | null> {
  const file = await findDriveFileByName(fileName);
  if (!file) return null;
  const data = await readDriveJsonFile<T>(file.id);
  return { file, data };
}

function buildMultipartBody(
  metadata: Record<string, unknown>,
  jsonContent: string,
  boundary: string
): string {
  return [
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    JSON.stringify(metadata),
    `--${boundary}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    jsonContent,
    `--${boundary}--`,
  ].join('\r\n');
}

export async function upsertDriveJsonFile<T>(
  fileName: string,
  data: T,
  appProperties?: Record<string, string>
): Promise<DriveFileMeta> {
  let existingId = fileIdCache.get(fileName);
  if (!existingId) {
    const found = await findDriveFileByName(fileName);
    existingId = found?.id;
  }

  const boundary = `srlb_boundary_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const jsonContent = JSON.stringify(data);

  const doUpload = async (targetFileId?: string): Promise<Response> => {
    const rootId = targetFileId ? undefined : await getDriveRootFolderId();
    const metadata: Record<string, unknown> = {
      name: fileName,
      mimeType: 'application/json',
      ...(rootId ? { parents: [rootId] } : {}),
      ...(appProperties ? { appProperties } : {}),
    };
    const body = buildMultipartBody(metadata, jsonContent, boundary);
    const url = targetFileId
      ? `${DRIVE_UPLOAD_API}/${encodeURIComponent(
          targetFileId
        )}?uploadType=multipart&fields=id,name,modifiedTime,appProperties&supportsAllDrives=true`
      : `${DRIVE_UPLOAD_API}?uploadType=multipart&fields=id,name,modifiedTime,appProperties&supportsAllDrives=true`;

    return driveFetch(url, {
      method: targetFileId ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body,
    });
  };

  let res = await doUpload(existingId);
  if (res.status === 404 && existingId) {
    fileIdCache.delete(fileName);
    res = await doUpload(undefined);
  }

  if (!res.ok) {
    const txt = await res.text();
    throw new Error(`Google Drive save failed (${res.status}): ${txt}`);
  }

  const saved = (await res.json()) as DriveFileMeta;
  fileIdCache.set(saved.name, saved.id);
  if (saved.modifiedTime) fileModifiedCache.set(saved.id, saved.modifiedTime);
  return saved;
}

export async function deleteDriveFileByName(fileName: string): Promise<boolean> {
  let existingId = fileIdCache.get(fileName);
  if (!existingId) {
    const found = await findDriveFileByName(fileName);
    existingId = found?.id;
  }
  if (!existingId) return false;

  const res = await driveFetch(
    `${DRIVE_FILES_API}/${encodeURIComponent(existingId)}?supportsAllDrives=true`,
    { method: 'DELETE' }
  );
  fileIdCache.delete(fileName);
  fileModifiedCache.delete(existingId);

  if (res.status === 404) return false;
  if (!res.ok && res.status !== 204) {
    const txt = await res.text();
    throw new Error(`Google Drive delete failed (${res.status}): ${txt}`);
  }
  return true;
}

export function getCachedDriveFileModified(fileId: string): string | undefined {
  return fileModifiedCache.get(fileId);
}
