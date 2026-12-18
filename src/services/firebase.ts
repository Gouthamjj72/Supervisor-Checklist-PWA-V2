import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { FirebaseStorage, getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const DEFAULT_GCS_BUCKET = firebaseConfig.storageBucket;
export const OAUTH_AUDIENCE_CONSOLE_URL = `https://console.cloud.google.com/auth/audience?project=${firebaseConfig.projectId}`;
export const FIREBASE_STORAGE_CONSOLE_URL = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/storage`;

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

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

export interface ParsedGoogleAuthError {
  message: string;
  unauthorizedDomain?: string;
  isOAuthTestingBlocked?: boolean;
  isPopupBlocked?: boolean;
}

export function parseGoogleAuthError(err: unknown): ParsedGoogleAuthError {
  const fbErr = err as { code?: string; message?: string } | null;
  const code = String(fbErr?.code || '');
  const rawMessage =
    err instanceof Error
      ? err.message
      : String(fbErr?.message || 'Google Sign-In failed.');
  const lower = rawMessage.toLowerCase();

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
