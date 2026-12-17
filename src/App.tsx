import { useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { HardDrive, X } from 'lucide-react';
import { DEFAULT_OUTLETS } from './data/checklists';
import { AdminPortal } from './components/AdminPortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FactoryPortal } from './components/FactoryPortal';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { ManagerPortal } from './components/ManagerPortal';
import { RoleSelectionScreen } from './components/RoleSelectionScreen';
import { UserAuthAndGate } from './components/UserAuthAndGate';
import { UserPortal } from './components/UserPortal';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  drainPendingSyncQueue,
  subscribeOutlets,
} from './services/auditService';
import {
  auth,
  signInWithGoogleAndDrive,
  subscribeDriveToken,
} from './services/firebase';
import {
  getAppState,
  removeAppState,
  setAppState,
} from './services/offlineDb';
import { AppPortalMode, Outlet, SupervisorUser } from './types/audit';

export default function App() {
  const isOnline = useOnlineStatus();
  const [portalMode, setPortalMode] = useState<AppPortalMode>('role_select');
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [supervisor, setSupervisor] = useState<SupervisorUser | null>(null);
  const [outlets, setOutlets] = useState<Outlet[]>(DEFAULT_OUTLETS);
  const [lockedOutlet, setLockedOutlet] = useState<Outlet | null>(null);
  const [driveConnected, setDriveConnected] = useState(false);
  const [drivePromptDismissed, setDrivePromptDismissed] = useState(false);
  const [connectingDrive, setConnectingDrive] = useState(false);
  const [driveError, setDriveError] = useState('');

  useEffect(() => {
    return subscribeDriveToken((connected) => {
      setDriveConnected(connected);
      if (connected) {
        setDrivePromptDismissed(false);
        setDriveError('');
      }
    });
  }, []);

  // Sync theme-color meta tag with active portal theme
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        portalMode === 'admin' || portalMode === 'factory'
          ? '#DC2626'
          : portalMode === 'manager'
          ? '#047857'
          : '#0284C7'
      );
    }
  }, [portalMode]);

  // Listen to Firebase Google Auth state once
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user) {
        const sup: SupervisorUser = {
          uid: user.uid,
          name: user.displayName || user.email?.split('@')[0] || 'Supervisor',
          email: user.email || '',
          photoURL: user.photoURL || undefined,
        };
        setSupervisor(sup);
      } else {
        setSupervisor(null);
        setLockedOutlet(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Restore locked outlet for the signed-in supervisor if previously chosen
  useEffect(() => {
    if (!supervisor) return;
    let active = true;
    getAppState(`locked_outlet_${supervisor.uid}`).then((savedOutletId) => {
      if (!active || !savedOutletId) return;
      const found = outlets.find((o) => o.id === savedOutletId);
      if (found) setLockedOutlet(found);
    });
    return () => {
      active = false;
    };
  }, [supervisor?.uid, outlets]);

  // Subscribe to shared outlets list (15 defaults + custom additions) and refresh once Drive connects
  useEffect(() => {
    const unsub = subscribeOutlets((merged) => {
      setOutlets(merged);
    });
    return () => unsub();
  }, [driveConnected]);

  // Auto-drain offline sync queue whenever online & Google Drive is connected
  useEffect(() => {
    if (isOnline && driveConnected && firebaseUser) {
      drainPendingSyncQueue().catch(console.error);
    }
  }, [isOnline, driveConnected, firebaseUser]);

  const handleSelectOutletContinue = async (outlet: Outlet) => {
    if (supervisor) {
      await setAppState(`locked_outlet_${supervisor.uid}`, outlet.id);
    }
    setLockedOutlet(outlet);
  };

  const handleSignedOut = async () => {
    if (supervisor) {
      await removeAppState(`locked_outlet_${supervisor.uid}`);
    }
    setLockedOutlet(null);
    setPortalMode('role_select');
  };

  const handleReconnectDrive = async () => {
    setConnectingDrive(true);
    setDriveError('');
    try {
      await signInWithGoogleAndDrive();
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Could not connect Google Drive.'
      );
    } finally {
      setConnectingDrive(false);
    }
  };

  return (
    <ErrorBoundary>
      {firebaseUser && !driveConnected && isOnline && !drivePromptDismissed && (
        <div className="border-b border-sky-200 bg-sky-50 px-4 py-2.5 text-xs text-sky-950">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <HardDrive className="h-4 w-4 shrink-0 text-sky-700" />
              <span>
                {driveError ? (
                  <span className="font-semibold text-red-700">{driveError}</span>
                ) : (
                  'Google Drive cloud sync paused after page reload. Connect Google Drive to sync reports across devices.'
                )}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <GoogleSignInButton
                onClick={handleReconnectDrive}
                disabled={connectingDrive}
                label={connectingDrive ? 'Connecting…' : 'Connect Google Drive'}
                className="!min-h-[34px] !px-3 !py-1 !text-[11px]"
              />
              <button
                type="button"
                onClick={() => setDrivePromptDismissed(true)}
                className="rounded p-1 text-sky-800 hover:bg-sky-200/60"
                aria-label="Dismiss Drive sync notice"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {portalMode === 'role_select' && (
        <RoleSelectionScreen
          onSelectUser={() => setPortalMode('user')}
          onSelectFactory={() => setPortalMode('factory')}
          onSelectManager={() => setPortalMode('manager')}
          onSelectAdmin={() => setPortalMode('admin')}
        />
      )}

      {portalMode === 'user' && (
        <>
          {!authReady ? (
            <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
              Loading Supervisor Portal…
            </div>
          ) : !supervisor || !lockedOutlet ? (
            <UserAuthAndGate
              supervisor={supervisor}
              outlets={outlets}
              onBackToRoles={() => setPortalMode('role_select')}
              onSelectOutletContinue={handleSelectOutletContinue}
            />
          ) : (
            <UserPortal
              supervisor={supervisor}
              lockedOutlet={lockedOutlet}
              onSignedOut={handleSignedOut}
            />
          )}
        </>
      )}

      {portalMode === 'factory' && (
        <>
          {!authReady ? (
            <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
              Loading Factory Audit Portal…
            </div>
          ) : (
            <FactoryPortal
              firebaseUser={firebaseUser}
              onBack={() => setPortalMode('role_select')}
            />
          )}
        </>
      )}

      {portalMode === 'manager' && (
        <>
          {!authReady ? (
            <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-600">
              Loading Managers Desk…
            </div>
          ) : (
            <ManagerPortal
              firebaseUser={firebaseUser}
              outlets={outlets}
              onBack={() => setPortalMode('role_select')}
            />
          )}
        </>
      )}

      {portalMode === 'admin' && (
        <AdminPortal
          outlets={outlets}
          onBackToRoles={() => setPortalMode('role_select')}
        />
      )}
    </ErrorBoundary>
  );
}
