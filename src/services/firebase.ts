import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive'];

GOOGLE_DRIVE_SCOPES.forEach((scope) => {
  googleProvider.addScope(scope);
});

googleProvider.setCustomParameters({
  prompt: 'select_account',
});

// Strict in-memory Google Drive OAuth access token (never stored in localStorage/sessionStorage)
let cachedDriveAccessToken: string | null = null;
let isSigningIn = false;
const driveTokenListeners = new Set<(connected: boolean) => void>();

function notifyDriveTokenListeners(): void {
  const connected = Boolean(cachedDriveAccessToken);
  driveTokenListeners.forEach((cb) => cb(connected));
}

onAuthStateChanged(auth, (user) => {
  if (!user && !isSigningIn) {
    if (cachedDriveAccessToken !== null) {
      cachedDriveAccessToken = null;
      notifyDriveTokenListeners();
    }
  }
});

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function hasDriveAccess(): boolean {
  return Boolean(cachedDriveAccessToken);
}

export function clearDriveAccessToken(): void {
  if (cachedDriveAccessToken !== null) {
    cachedDriveAccessToken = null;
    notifyDriveTokenListeners();
  }
}

export function subscribeDriveToken(
  cb: (connected: boolean) => void
): () => void {
  driveTokenListeners.add(cb);
  cb(Boolean(cachedDriveAccessToken));
  return () => {
    driveTokenListeners.delete(cb);
  };
}

export async function signInWithGoogleAndDrive(): Promise<{
  user: User;
  accessToken: string;
}> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, googleProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error(
        'Google Drive access permission was not granted. Please sign in again and allow Google Drive access.'
      );
    }
    cachedDriveAccessToken = credential.accessToken;
    notifyDriveTokenListeners();
    return {
      user: result.user,
      accessToken: credential.accessToken,
    };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutGoogle(): Promise<void> {
  cachedDriveAccessToken = null;
  notifyDriveTokenListeners();
  await signOut(auth);
}

export function isTransientOfflineError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('the client is offline') ||
    lower.includes('unavailable')
  );
}
