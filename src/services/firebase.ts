import { initializeApp } from 'firebase/app';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { FirebaseStorage, getStorage } from 'firebase/storage';
import {
  doc,
  getDocFromServer,
  getFirestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

const configuredAppCheckSiteKey =
  (typeof import.meta !== 'undefined' &&
    (import.meta as { env?: Record<string, string | undefined> }).env
      ?.VITE_FIREBASE_APPCHECK_SITE_KEY) ||
  (firebaseConfig as { recaptchaSiteKey?: string }).recaptchaSiteKey ||
  '';

if (typeof window !== 'undefined' && configuredAppCheckSiteKey.trim()) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(configuredAppCheckSiteKey.trim()),
      isTokenAutoRefreshEnabled: true,
    });
  } catch (err) {
    console.warn('Firebase App Check initialization skipped:', err);
  }
}

export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const DEFAULT_GCS_BUCKET = firebaseConfig.storageBucket;
export const OAUTH_AUDIENCE_CONSOLE_URL = `https://console.cloud.google.com/auth/audience?project=${firebaseConfig.projectId}`;
export const FIREBASE_STORAGE_CONSOLE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/storage`;
export const FIREBASE_APP_CHECK_CONSOLE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/appcheck/apis`;
export const FIREBASE_AUTH_PROVIDERS_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/providers`;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function reportFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
}

export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

export function tsToIso(val: unknown, fallback = ''): string {
  if (val && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return fallback;
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export function getCloudStorageInstance(customBucketInput?: string): FirebaseStorage {
  const clean = customBucketInput?.trim();
  if (!clean) {
    return getStorage(app);
  }
  const normalizedUrl = clean.startsWith('gs://') ? clean : `gs://${clean}`;
  return getStorage(app, normalizedUrl);
}

export function hasCloudStorageAccess(): boolean {
  return Boolean(auth.currentUser);
}

export function subscribeCloudAuth(cb: (connected: boolean) => void): () => void {
  cb(Boolean(auth.currentUser));
  return onAuthStateChanged(auth, (user) => {
    cb(Boolean(user));
  });
}

async function detectAppCheckAuthEnforcement(): Promise<boolean> {
  if (typeof fetch === 'undefined' || !firebaseConfig.apiKey) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key=${encodeURIComponent(
        firebaseConfig.apiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          continueUri:
            typeof window !== 'undefined'
              ? window.location.origin
              : `https://${firebaseConfig.authDomain}`,
          providerId: 'google.com',
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timer);
    if (res.status === 401) {
      const payload = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      const msg = payload?.error?.message?.toLowerCase() || '';
      if (msg.includes('app check')) {
        return true;
      }
    }
  } catch {
    // Ignore diagnostic probe errors
  }
  return false;
}

export async function signInWithGoogle(): Promise<User> {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (err) {
    const fbErr = err as { code?: string; message?: string; appCheckBlocked?: boolean } | null;
    const code = String(fbErr?.code || '');
    const msg = String(fbErr?.message || '').toLowerCase();
    if (code === 'auth/internal-error' || msg.includes('internal-error')) {
      const appCheckBlocked = await detectAppCheckAuthEnforcement();
      if (appCheckBlocked && err && typeof err === 'object') {
        (err as { appCheckBlocked?: boolean }).appCheckBlocked = true;
      }
    }
    throw err;
  }
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

export interface ParsedGoogleAuthError {
  message: string;
  unauthorizedDomain?: string;
  isOAuthTestingBlocked?: boolean;
  isPopupBlocked?: boolean;
  isAppCheckBlocked?: boolean;
  isInternalError?: boolean;
}

export function parseGoogleAuthError(err: unknown): ParsedGoogleAuthError {
  const fbErr = err as {
    code?: string;
    message?: string;
    appCheckBlocked?: boolean;
  } | null;
  const code = String(fbErr?.code || '');
  const rawMessage =
    err instanceof Error
      ? err.message
      : String(fbErr?.message || 'Google Sign-In failed.');
  const lower = rawMessage.toLowerCase();

  if (
    fbErr?.appCheckBlocked ||
    lower.includes('app check') ||
    lower.includes('app-check')
  ) {
    return {
      message:
        'Google Sign-In is blocked because Firebase App Check is enforced on Authentication without a configured App Check key.',
      isAppCheckBlocked: true,
    };
  }

  if (
    code === 'auth/unauthorized-domain' ||
    lower.includes('unauthorized-domain')
  ) {
    const host =
      typeof window !== 'undefined' ? window.location.hostname : '';
    return {
      message: `This web app domain (${host}) is not yet authorized for Firebase Google Sign-In.`,
      unauthorizedDomain: host,
    };
  }

  if (code === 'auth/popup-blocked' || lower.includes('popup-blocked')) {
    return {
      message:
        'Sign-in popup was blocked by the browser. Please allow pop-ups for this site and try again.',
      isPopupBlocked: true,
    };
  }

  if (code === 'auth/internal-error' || lower.includes('internal-error')) {
    return {
      message:
        'Firebase Auth returned an internal error (auth/internal-error) during Google Sign-In. Check App Check enforcement, Google provider status, or browser third-party cookies.',
      isInternalError: true,
    };
  }

  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    lower.includes('popup-closed') ||
    lower.includes('access_denied') ||
    lower.includes('verification process') ||
    lower.includes('403')
  ) {
    return {
      message:
        'Google Sign-In did not complete. If Google showed "Error 403: access_denied (has not completed the Google verification process)", publish your OAuth Consent Screen or add this Gmail under Test Users in Google Cloud Console.',
      isOAuthTestingBlocked: true,
    };
  }

  return {
    message: rawMessage || 'Google Sign-In failed. Please try again.',
  };
}

export function isTransientOfflineError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('storage/retry-limit-exceeded') ||
    lower.includes('the client is offline') ||
    lower.includes('unavailable')
  );
}
