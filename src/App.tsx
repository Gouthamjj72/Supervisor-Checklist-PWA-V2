import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { DEFAULT_OUTLETS } from './data/checklists';
import { AdminPortal } from './components/AdminPortal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RoleSelectionScreen } from './components/RoleSelectionScreen';
import { UserAuthAndGate } from './components/UserAuthAndGate';
import { UserPortal } from './components/UserPortal';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  drainPendingSyncQueue,
  subscribeOutlets,
} from './services/auditService';
import { auth } from './services/firebase';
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
  const [supervisor, setSupervisor] = useState<SupervisorUser | null>(null);
  const [outlets, setOutlets] = useState<Outlet[]>(DEFAULT_OUTLETS);
  const [lockedOutlet, setLockedOutlet] = useState<Outlet | null>(null);

  // Sync theme-color meta tag with active portal theme
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute(
        'content',
        portalMode === 'admin' ? '#DC2626' : '#0284C7'
      );
    }
  }, [portalMode]);

  // Listen to Firebase Google Auth state once
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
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

  // Subscribe to shared outlets list (15 defaults + custom additions)
  useEffect(() => {
    const unsub = subscribeOutlets((merged) => {
      setOutlets(merged);
    });
    return () => unsub();
  }, []);

  // Auto-drain offline sync queue whenever connectivity returns
  useEffect(() => {
    if (isOnline && supervisor) {
      drainPendingSyncQueue().catch(console.error);
    }
  }, [isOnline, supervisor]);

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

  return (
    <ErrorBoundary>
      {portalMode === 'role_select' && (
        <RoleSelectionScreen
          onSelectUser={() => setPortalMode('user')}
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

      {portalMode === 'admin' && (
        <AdminPortal
          outlets={outlets}
          onBackToRoles={() => setPortalMode('role_select')}
        />
      )}
    </ErrorBoundary>
  );
}
