import React, { useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Edit3,
  Factory,
  FileText,
  Lock,
  LogOut,
  Plus,
  Store,
  Trash2,
  Unlock,
  UserPlus,
  WifiOff,
  Wrench,
  X,
} from 'lucide-react';
import { MANAGEMENT_PIN } from '../data/checklists';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { loadAllWorkAssignments } from '../services/assignmentService';
import {
  addCustomOutlet,
  deleteSubmittedSession,
  editSubmittedSession,
  registerAdminWithPin,
  reopenLockedSession,
  subscribeAdminSessionsByDate,
} from '../services/auditService';
import { auth, googleProvider } from '../services/firebase';
import {
  AdminSession,
  InspectionSessionRecord,
  Outlet,
  WorkAssignment,
  WorkAssignmentDraftPrefill,
} from '../types/audit';
import {
  formatReadableDate,
  formatTimestamp,
  getTodayDateString,
  shiftDateString,
} from '../utils/imageCompress';
import { exportAllShopsSummaryPdf } from '../utils/reportExports';
import { AdminEditSessionModal } from './AdminEditSessionModal';
import { AdminFactoryTrackerView } from './AdminFactoryTrackerView';
import { AdminManagerTrackerView } from './AdminManagerTrackerView';
import { AssignWorkModal } from './AssignWorkModal';
import { PWAInstallButton } from './PWAInstallButton';
import { ShopAuditReportView } from './ShopAuditReportView';
import { WorkAssignmentsPanel } from './WorkAssignmentsPanel';

interface AdminPortalProps {
  outlets: Outlet[];
  onBackToRoles: () => void;
}

type AdminWorkspaceTab =
  | 'outlet_tracker'
  | 'factory_tracker'
  | 'manager_tracker'
  | 'assignments';

export const AdminPortal: React.FC<AdminPortalProps> = ({
  outlets,
  onBackToRoles,
}) => {
  const isOnline = useOnlineStatus();

  // Google Auth state for Admin
  const [firebaseUser, setFirebaseUser] = useState<User | null>(auth.currentUser);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [googleAuthError, setGoogleAuthError] = useState('');
  const [unauthorizedDomain, setUnauthorizedDomain] = useState('');
  const [domainCopied, setDomainCopied] = useState(false);

  // Admin session state (Google Sign-In + Manager Name + Management PIN — never show default PIN text)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);
  const [managerNameInput, setManagerNameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [loginError, setLoginError] = useState('');

  // Admin workspace mode (Tracker + all 3 User Apps accessible inside Management Portal)
  const [adminWorkspace, setAdminWorkspace] =
    useState<AdminWorkspaceTab>('outlet_tracker');

  // Dashboard filters & All-Shops Main Appearance Deck
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString);
  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    () => outlets[0]?.id || ''
  );
  const [sessionsForDate, setSessionsForDate] = useState<
    InspectionSessionRecord[]
  >([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const reportPanelRef = useRef<HTMLDivElement | null>(null);

  // Add Shop state (Admin-only)
  const [showAddShop, setShowAddShop] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [addingShop, setAddingShop] = useState(false);
  const [shopError, setShopError] = useState('');
  const [shopSuccess, setShopSuccess] = useState('');

  // Management Reopen, Edit, and Delete modal states
  const [reopenTarget, setReopenTarget] =
    useState<InspectionSessionRecord | null>(null);
  const [reopenManager, setReopenManager] = useState('');
  const [reopenPin, setReopenPin] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState('');
  const [reopening, setReopening] = useState(false);

  const [editTarget, setEditTarget] =
    useState<InspectionSessionRecord | null>(null);
  const [deleteTarget, setDeleteTarget] =
    useState<InspectionSessionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionBanner, setActionBanner] = useState('');

  // Cross-Portal Work Assignments state
  const [assignments, setAssignments] = useState<WorkAssignment[]>([]);
  const [loadingAssignments, setLoadingAssignments] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignPrefill, setAssignPrefill] =
    useState<WorkAssignmentDraftPrefill | null>(null);

  // Keep Google Auth state synced
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      if (user) {
        setManagerNameInput((prev) =>
          prev.trim() ? prev : user.displayName || user.email?.split('@')[0] || ''
        );
      } else {
        setAdminSession(null);
      }
    });
    return () => unsub();
  }, []);

  // Ensure selectedOutletId always points to a valid outlet
  useEffect(() => {
    if (outlets.length === 0) return;
    if (!selectedOutletId || !outlets.some((o) => o.id === selectedOutletId)) {
      setSelectedOutletId(outlets[0].id);
    }
  }, [outlets, selectedOutletId]);

  // Real-time Firestore listener for all sessions on selectedDate
  useEffect(() => {
    if (!adminSession) return;
    setLoadingSessions(true);
    const unsub = subscribeAdminSessionsByDate(selectedDate, (list) => {
      setSessionsForDate(list);
      setLoadingSessions(false);
    });
    return () => unsub();
  }, [adminSession, selectedDate]);

  const refreshAssignments = async () => {
    if (!adminSession) return;
    setLoadingAssignments(true);
    try {
      const list = await loadAllWorkAssignments();
      setAssignments(list);
    } finally {
      setLoadingAssignments(false);
    }
  };

  useEffect(() => {
    if (!adminSession) return;
    refreshAssignments();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adminSession]);

  const openAssignWorkModal = (prefill: WorkAssignmentDraftPrefill | null) => {
    setAssignPrefill(prefill);
    setAssignModalOpen(true);
  };

  const outletSessionsMap = useMemo(() => {
    const map = new Map<
      string,
      {
        morning: InspectionSessionRecord | null;
        evening: InspectionSessionRecord | null;
      }
    >();
    for (const s of sessionsForDate) {
      const curr = map.get(s.outletId) || { morning: null, evening: null };
      if (s.batchType === 'morning') curr.morning = s;
      else curr.evening = s;
      map.set(s.outletId, curr);
    }
    return map;
  }, [sessionsForDate]);

  const handleGoogleSignIn = async () => {
    setGoogleAuthError('');
    setUnauthorizedDomain('');
    setSigningInGoogle(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedDomain(host);
        setGoogleAuthError(
          `This web app domain (${host}) is not yet authorized for Firebase Google Sign-In.`
        );
      } else if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed')) {
        setGoogleAuthError('Sign-in popup was closed. Please complete Google Sign-In to continue.');
      } else if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        setGoogleAuthError('Sign-in popup was blocked by the browser. Please allow popups and try again.');
      } else {
        setGoogleAuthError(msg);
      }
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleCopyDomain = async () => {
    if (!unauthorizedDomain) return;
    try {
      await navigator.clipboard.writeText(unauthorizedDomain);
      setDomainCopied(true);
      setTimeout(() => setDomainCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleAdminUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    if (!firebaseUser) {
      setLoginError('Please sign in with Google first.');
      return;
    }
    const name = managerNameInput.trim();
    if (name.length < 2) {
      setLoginError('Please enter your Manager Name.');
      return;
    }
    if (pinInput.trim() !== MANAGEMENT_PIN) {
      setLoginError(
        'Incorrect Management PIN. Access denied. Please enter the valid Management PIN.'
      );
      return;
    }

    await registerAdminWithPin(
      firebaseUser.uid,
      firebaseUser.email || '',
      pinInput.trim()
    );

    setAdminSession({
      uid: firebaseUser.uid,
      email: firebaseUser.email || '',
      managerName: name,
      authenticatedAtIso: new Date().toISOString(),
    });
    setReopenManager(name);
    setPinInput('');
  };

  const handleAddShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setShopError('');
    setShopSuccess('');
    const trimmed = newShopName.trim();
    if (trimmed.length < 2) {
      setShopError('Enter a valid shop name (at least 2 characters).');
      return;
    }
    setAddingShop(true);
    try {
      const created = await addCustomOutlet(
        trimmed,
        outlets,
        adminSession?.managerName || 'Management',
        true
      );
      setNewShopName('');
      setShowAddShop(false);
      setSelectedOutletId(created.id);
      setShopSuccess(`Added "${created.name}" to the outlets directory.`);
    } catch (err) {
      setShopError(err instanceof Error ? err.message : 'Failed to add shop.');
    } finally {
      setAddingShop(false);
    }
  };

  const handleConfirmReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reopenTarget) return;
    setReopenError('');

    if (!reopenManager.trim()) {
      setReopenError('Manager Name is required.');
      return;
    }
    if (reopenPin.trim() !== MANAGEMENT_PIN) {
      setReopenError(
        'Invalid Management PIN. Please enter the authorized Management PIN.'
      );
      return;
    }
    if (reopenReason.trim().length < 3) {
      setReopenError('Please enter a clear reason for reopening this session.');
      return;
    }

    setReopening(true);
    try {
      await reopenLockedSession(
        reopenTarget,
        reopenManager.trim(),
        reopenReason.trim(),
        reopenPin.trim()
      );
      setReopenTarget(null);
      setReopenPin('');
      setReopenReason('');
    } catch (err) {
      setReopenError(
        err instanceof Error ? err.message : 'Failed to reopen session.'
      );
    } finally {
      setReopening(false);
    }
  };

  const handleSaveAdminEdit: React.ComponentProps<
    typeof AdminEditSessionModal
  >['onSave'] = async ({
    session,
    checklistItems,
    appliances,
    containers,
    absentStaff,
    reason,
  }) => {
    const res = await editSubmittedSession({
      previousSession: session,
      nextChecklistItems: checklistItems,
      nextAppliances: appliances,
      nextContainers: containers,
      nextAbsentStaff: absentStaff,
      editedByName: adminSession?.managerName || 'Management',
      editedByEmail: adminSession?.email || '',
      editedByRole: 'admin',
      reason,
    });
    setSessionsForDate((prev) =>
      prev.map((s) => (s.id === res.session.id ? res.session : s))
    );
    setEditTarget(null);
    setActionBanner(
      `Updated ${session.outletName} (${
        session.batchType === 'morning' ? 'Morning' : 'Evening'
      }) and recorded entry in Edit History.`
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteSubmittedSession(deleteTarget);
      setSessionsForDate((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      setActionBanner(
        `Deleted ${deleteTarget.outletName} (${
          deleteTarget.batchType === 'morning' ? 'Morning' : 'Evening'
        }) report for ${deleteTarget.inspectionDate}.`
      );
      setDeleteTarget(null);
    } catch (err) {
      setActionBanner(
        err instanceof Error ? err.message : 'Failed to delete report.'
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const selectedOutlet =
    outlets.find((o) => o.id === selectedOutletId) || outlets[0] || null;

  const selectedShopSessions = selectedOutlet
    ? outletSessionsMap.get(selectedOutlet.id) || {
        morning: null,
        evening: null,
      }
    : { morning: null, evening: null };

  const totalMorningDone = sessionsForDate.filter(
    (s) => s.batchType === 'morning' && s.status === 'locked'
  ).length;
  const totalEveningDone = sessionsForDate.filter(
    (s) => s.batchType === 'evening' && s.status === 'locked'
  ).length;
  const totalIssuesToday = sessionsForDate.reduce(
    (sum, s) =>
      sum +
      (s.summary?.failCount || 0) +
      (s.summary?.equipmentIssuesCount || 0) +
      (s.summary?.containerFailsCount || 0),
    0
  );

  // Admin Login Gate (Google Sign-In + Manager Name + Management PIN — NO default PIN text shown)
  if (!adminSession) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="border-b border-red-100 bg-white px-4 py-3.5 sm:px-8">
          <div className="mx-auto flex max-w-3xl items-center justify-between">
            <button
              type="button"
              onClick={onBackToRoles}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Portals
            </button>
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
                alt="SRLB Logo"
                className="h-8 w-8 rounded-lg object-contain"
              />
              <span className="font-display text-base font-bold text-red-700">
                Management Portal
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
          <div className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm sm:p-8 space-y-5">
            <div>
              <img
                src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
                alt="SRLB Supervisors Outlet Checklist"
                className="h-16 w-16 rounded-2xl object-contain border border-red-100 bg-white p-1"
              />
              <h1 className="mt-5 font-display text-2xl font-bold text-slate-900">
                Management Sign In
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                Sign in with Google and enter your Management PIN to view all outlets and audit reports in real time.
              </p>
            </div>

            {googleAuthError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 space-y-2">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{googleAuthError}</span>
                </div>
                {unauthorizedDomain && (
                  <div className="pl-6 space-y-2 text-xs text-red-700">
                    <p>
                      Add this domain in <strong>Firebase Console → Authentication → Settings → Authorized domains</strong>:
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="flex-1 rounded-lg bg-white border border-red-200 px-2.5 py-1.5 font-mono text-[11px] text-slate-900 truncate">
                        {unauthorizedDomain}
                      </code>
                      <button
                        type="button"
                        onClick={handleCopyDomain}
                        className="shrink-0 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-red-700"
                      >
                        {domainCopied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {!firebaseUser ? (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={signingInGoogle}
                className="flex w-full min-h-[48px] items-center justify-center gap-3 rounded-xl bg-red-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-60 transition-colors"
              >
                <svg className="h-5 w-5 bg-white rounded-full p-0.5" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
                  <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
                  <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
                </svg>
                {signingInGoogle ? 'Signing in…' : 'Sign In with Google'}
              </button>
            ) : (
              <form onSubmit={handleAdminUnlock} className="space-y-4">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-emerald-900 truncate">
                      {firebaseUser.displayName || 'Google Account'}
                    </p>
                    <p className="text-[11px] text-emerald-700 truncate">
                      {firebaseUser.email}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => signOut(auth)}
                    className="shrink-0 text-xs font-semibold text-red-700 hover:underline"
                  >
                    Switch
                  </button>
                </div>

                {loginError && (
                  <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{loginError}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Manager Name
                  </label>
                  <input
                    type="text"
                    required
                    value={managerNameInput}
                    onChange={(e) => setManagerNameInput(e.target.value)}
                    placeholder="Enter your full name"
                    maxLength={80}
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-red-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Management PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    required
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="Enter Management PIN"
                    maxLength={8}
                    className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono tracking-widest text-slate-900 focus:border-red-500 focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[48px] rounded-xl bg-red-600 text-sm font-semibold text-white shadow-sm hover:bg-red-700 transition-colors"
                >
                  Unlock Management Portal
                </button>
              </form>
            )}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Brand Red & White Management Header */}
      <header className="sticky top-0 z-30 border-b border-red-100 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
              alt="SRLB Logo"
              className="h-9 w-9 rounded-lg object-contain shrink-0"
            />
            <div className="min-w-0">
              <span className="font-display text-base font-bold text-red-700 block truncate">
                SRLB Management Tracker
              </span>
              <span className="text-xs text-slate-500 block truncate">
                Manager: {adminSession.managerName} ({adminSession.email}) · Live Sync
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                <WifiOff className="h-3.5 w-3.5" />
                Offline
              </span>
            )}
            <PWAInstallButton variant="red" />
            <button
              type="button"
              onClick={() => {
                setShowAddShop((v) => !v);
                setShopSuccess('');
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Add Shop
            </button>
            <button
              type="button"
              onClick={async () => {
                setAdminSession(null);
                await signOut(auth);
                onBackToRoles();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Exit
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-8 space-y-6">
        {/* Management Tracking & Work Assignment Workspace Switcher */}
        <section className="rounded-2xl border border-slate-200 bg-white p-2 flex flex-wrap gap-2 shadow-xs">
          <button
            type="button"
            onClick={() => setAdminWorkspace('outlet_tracker')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors ${
              adminWorkspace === 'outlet_tracker'
                ? 'bg-red-600 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Store className="h-4 w-4" />
            1. Outlets Tracker
          </button>

          <button
            type="button"
            onClick={() => setAdminWorkspace('factory_tracker')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors ${
              adminWorkspace === 'factory_tracker'
                ? 'bg-amber-700 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Factory className="h-4 w-4" />
            2. Factory Audit Tracker
          </button>

          <button
            type="button"
            onClick={() => setAdminWorkspace('manager_tracker')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors ${
              adminWorkspace === 'manager_tracker'
                ? 'bg-emerald-700 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Wrench className="h-4 w-4" />
            3. Managers & Complaints Tracker
          </button>

          <button
            type="button"
            onClick={() => setAdminWorkspace('assignments')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors ${
              adminWorkspace === 'assignments'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            Work Assignments ({assignments.filter((a) => a.status !== 'completed').length} Open)
          </button>
        </section>

        {adminWorkspace === 'factory_tracker' && (
          <AdminFactoryTrackerView
            assignments={assignments}
            onAssignWork={openAssignWorkModal}
          />
        )}

        {adminWorkspace === 'manager_tracker' && (
          <AdminManagerTrackerView
            outlets={outlets}
            assignments={assignments}
            onAssignWork={openAssignWorkModal}
          />
        )}

        {adminWorkspace === 'assignments' && (
          <WorkAssignmentsPanel
            assignments={assignments}
            adminActorName={adminSession.managerName}
            loading={loadingAssignments}
            onRefresh={refreshAssignments}
            onOpenAssignModal={openAssignWorkModal}
            onAssignmentUpdated={(updated) =>
              setAssignments((prev) =>
                prev.map((a) => (a.id === updated.id ? updated : a))
              )
            }
            onAssignmentDeleted={(id) =>
              setAssignments((prev) => prev.filter((a) => a.id !== id))
            }
          />
        )}

        {adminWorkspace === 'outlet_tracker' && (
          <>
            {/* Date Filter Bar & KPI Strip */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDateString(d, -1))}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Previous day"
            >
              <ChevronLeft className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 min-h-[44px]">
              <Calendar className="h-4 w-4 text-red-600 shrink-0" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="text-sm font-semibold text-slate-900 tabular-nums focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => setSelectedDate((d) => shiftDateString(d, 1))}
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              aria-label="Next day"
            >
              <ChevronRight className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(getTodayDateString())}
              className="min-h-[44px] rounded-xl border border-slate-200 px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Today
            </button>
            <button
              type="button"
              disabled={sessionsForDate.length === 0}
              onClick={() =>
                exportAllShopsSummaryPdf(selectedDate, outlets, sessionsForDate)
              }
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white shadow-sm hover:bg-red-700 disabled:opacity-40 transition-colors"
            >
              <FileText className="h-4 w-4" />
              All Shops PDF
            </button>
          </div>

          <div className="grid grid-cols-3 gap-4 sm:gap-8 border-t border-slate-100 pt-3 lg:border-t-0 lg:pt-0">
            <div>
              <span className="text-xs text-slate-500 block">Morning Locked</span>
              <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
                {totalMorningDone}/{outlets.length}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Evening Locked</span>
              <span className="font-display text-lg font-bold text-slate-900 tabular-nums">
                {totalEveningDone}/{outlets.length}
              </span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Total Flags</span>
              <span className="font-display text-lg font-bold text-red-700 tabular-nums">
                {totalIssuesToday}
              </span>
            </div>
          </div>
        </section>

        {/* Admin-Only Add Shop Form */}
        {showAddShop && (
          <form
            onSubmit={handleAddShop}
            className="rounded-2xl border border-red-200 bg-white p-4 shadow-sm"
          >
            <label className="block text-xs font-semibold text-slate-700">
              Add New Shop / Outlet (Admin Only · Shop name only)
            </label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={newShopName}
                onChange={(e) => setNewShopName(e.target.value)}
                placeholder="e.g., Outlet 16 – Indiranagar"
                maxLength={90}
                className="flex-1 min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-red-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={addingShop}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {addingShop ? 'Adding…' : 'Save Shop'}
              </button>
            </div>
            {shopError && (
              <p className="mt-2 text-xs font-medium text-red-600">{shopError}</p>
            )}
          </form>
        )}

        {shopSuccess && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
            {shopSuccess}
          </div>
        )}

        {actionBanner && (
          <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm font-medium text-sky-900 flex items-center justify-between gap-2">
            <span>{actionBanner}</span>
            <button
              type="button"
              onClick={() => setActionBanner('')}
              className="text-xs font-semibold text-sky-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* All Shops Main Appearance Deck */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Store className="h-4 w-4 text-red-600" />
              <h2 className="font-display text-base font-bold text-slate-900">
                All Outlets ({outlets.length})
              </h2>
            </div>
            <p className="text-xs text-slate-500 tabular-nums">
              {loadingSessions
                ? 'Syncing live submissions…'
                : `${formatReadableDate(selectedDate)} · Tap any shop to view, edit, or export its report`}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {outlets.map((outlet) => {
              const pair = outletSessionsMap.get(outlet.id) || {
                morning: null,
                evening: null,
              };
              const isSelected = selectedOutlet?.id === outlet.id;
              const flags =
                (pair.morning?.summary?.failCount || 0) +
                (pair.morning?.summary?.equipmentIssuesCount || 0) +
                (pair.morning?.summary?.containerFailsCount || 0) +
                (pair.evening?.summary?.failCount || 0) +
                (pair.evening?.summary?.equipmentIssuesCount || 0) +
                (pair.evening?.summary?.containerFailsCount || 0);

              const renderBatchLine = (
                label: string,
                session: InspectionSessionRecord | null
              ) => {
                if (!session) {
                  return (
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span>{label}</span>
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Clock className="h-3 w-3" />
                        Pending
                      </span>
                    </div>
                  );
                }
                return (
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-700 font-medium truncate">
                      {label}: {session.supervisorName}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold shrink-0 ${
                        session.status === 'reopened'
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {session.status === 'reopened'
                        ? 'Reopened'
                        : session.editHistory?.length > 0
                        ? `Edited (${session.editHistory.length})`
                        : formatTimestamp(session.originalSubmittedAtIso).split(',')[1]?.trim() || 'Submitted'}
                    </span>
                  </div>
                );
              };

              return (
                <button
                  key={outlet.id}
                  type="button"
                  onClick={() => {
                    setSelectedOutletId(outlet.id);
                    reportPanelRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                  }}
                  className={`flex flex-col justify-between rounded-2xl border bg-white p-4 text-left transition-all ${
                    isSelected
                      ? 'border-red-600 ring-2 ring-red-600/20 shadow-sm'
                      : 'border-slate-200 hover:border-red-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[11px] font-mono font-semibold text-red-700">
                        #{String(outlet.number).padStart(2, '0')}
                      </span>
                      <h3 className="font-display text-sm font-bold text-slate-900 truncate">
                        {outlet.name}
                      </h3>
                    </div>
                    {flags > 0 && (
                      <span className="shrink-0 rounded-lg bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-bold text-red-700 tabular-nums">
                        {flags} {flags === 1 ? 'Flag' : 'Flags'}
                      </span>
                    )}
                  </div>

                  <div className="mt-3 space-y-1.5 border-t border-slate-100 pt-2.5">
                    {renderBatchLine('Morning', pair.morning)}
                    {renderBatchLine('Evening', pair.evening)}
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Selected Outlet Quick Action & Full Audit Report */}
        {selectedOutlet && (
          <div ref={reportPanelRef} className="scroll-mt-20 space-y-4">
            <div className="rounded-2xl border border-red-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900">
                  {selectedOutlet.name} · Quick Management Action
                </h3>
                <p className="text-xs text-slate-500">
                  Delegate corrective actions or operational tasks directly to this shop&apos;s supervisor or department.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const selectedShopFlags =
                    (selectedShopSessions.morning?.summary?.failCount || 0) +
                    (selectedShopSessions.morning?.summary?.equipmentIssuesCount || 0) +
                    (selectedShopSessions.morning?.summary?.containerFailsCount || 0) +
                    (selectedShopSessions.evening?.summary?.failCount || 0) +
                    (selectedShopSessions.evening?.summary?.equipmentIssuesCount || 0) +
                    (selectedShopSessions.evening?.summary?.containerFailsCount || 0);
                  openAssignWorkModal({
                    targetPortal: 'outlet',
                    targetScopeId: selectedOutlet.id,
                    targetScopeName: selectedOutlet.name,
                    assignedToDepartment: 'Field Supervisor',
                    title:
                      selectedShopFlags > 0
                        ? `Action on ${selectedOutlet.shortName} (${selectedDate})`
                        : `Follow-up task at ${selectedOutlet.shortName}`,
                    sourceContext: `Outlets Tracker · ${selectedOutlet.name} (${selectedDate})`,
                    priority: selectedShopFlags > 0 ? 'high' : 'normal',
                  });
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700"
              >
                <UserPlus className="h-4 w-4" />
                Assign Work for {selectedOutlet.shortName}
              </button>
            </div>

            <ShopAuditReportView
              outletName={selectedOutlet.name}
              inspectionDate={selectedDate}
              morningSession={selectedShopSessions.morning}
              eveningSession={selectedShopSessions.evening}
              theme="red"
              canReopen
              canEdit
              canDelete
              onRequestReopen={(session) => {
                setReopenTarget(session);
                setReopenError('');
                setReopenPin('');
                setReopenReason('');
              }}
              onEditSession={(session) => setEditTarget(session)}
              onDeleteSession={(session) => setDeleteTarget(session)}
            />
          </div>
        )}
          </>
        )}
      </main>

      {/* Cross-Portal Assign Work Modal */}
      {assignModalOpen && (
        <AssignWorkModal
          outlets={outlets}
          prefill={assignPrefill}
          assignedByName={adminSession.managerName}
          onClose={() => setAssignModalOpen(false)}
          onCreated={(created) => {
            setAssignments((prev) => [created, ...prev]);
            setAssignModalOpen(false);
            setActionBanner(
              `Assigned "${created.title}" to ${created.assignedToName} (${created.assignedToDepartment}) on ${created.targetScopeName}.`
            );
          }}
        />
      )}

      {/* Management Edit Modal */}
      {editTarget && (
        <AdminEditSessionModal
          session={editTarget}
          onClose={() => setEditTarget(null)}
          onSave={handleSaveAdminEdit}
        />
      )}

      {/* Delete Report Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Delete Submitted Report?
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {deleteTarget.outletName} ·{' '}
                  {deleteTarget.batchType === 'morning'
                    ? 'Morning Opening'
                    : 'Evening Closing'}{' '}
                  ({deleteTarget.inspectionDate})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-sm text-slate-600">
              This will permanently delete the submitted checklist report from Cloud Sync and Management Tracker.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Management Reopen Authorization Modal */}
      {reopenTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmReopen}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Unlock className="h-5 w-5 text-red-600" />
                  Reopen Locked Session
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  {reopenTarget.outletName} ·{' '}
                  {reopenTarget.batchType === 'morning'
                    ? 'Morning Opening'
                    : 'Evening Closing'}{' '}
                  ({reopenTarget.inspectionDate})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReopenTarget(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Original submission timestamp is permanently preserved in the audit trail.
            </div>

            {reopenError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-800">
                {reopenError}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Manager Name
                </label>
                <input
                  type="text"
                  required
                  value={reopenManager}
                  onChange={(e) => setReopenManager(e.target.value)}
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Management PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  value={reopenPin}
                  onChange={(e) => setReopenPin(e.target.value)}
                  placeholder="Enter Management PIN"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono tracking-widest text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Mandatory Reopen Reason
                </label>
                <textarea
                  rows={2}
                  required
                  value={reopenReason}
                  onChange={(e) => setReopenReason(e.target.value)}
                  placeholder="Why does this inspection need correction?"
                  maxLength={300}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReopenTarget(null)}
                className="min-h-[44px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reopening}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                <Lock className="h-3.5 w-3.5" />
                {reopening ? 'Reopening…' : 'Authorize Reopen'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
