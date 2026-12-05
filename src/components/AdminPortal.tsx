import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Lock,
  LogOut,
  Plus,
  ShieldCheck,
  Store,
  Unlock,
  WifiOff,
  X,
} from 'lucide-react';
import { MANAGEMENT_PIN } from '../data/checklists';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  addCustomOutlet,
  reopenLockedSession,
  subscribeAdminSessionsByDate,
} from '../services/auditService';
import {
  AdminSession,
  InspectionSessionRecord,
  Outlet,
} from '../types/audit';
import {
  formatReadableDate,
  getTodayDateString,
  shiftDateString,
} from '../utils/imageCompress';
import { PWAInstallButton } from './PWAInstallButton';
import { ShopAuditReportView } from './ShopAuditReportView';

interface AdminPortalProps {
  outlets: Outlet[];
  onBackToRoles: () => void;
}

export const AdminPortal: React.FC<AdminPortalProps> = ({
  outlets,
  onBackToRoles,
}) => {
  const isOnline = useOnlineStatus();

  // Admin authentication state (Manager Name + fixed PIN 3560 only — NO Gmail login)
  const [adminSession, setAdminSession] = useState<AdminSession | null>(null);
  const [managerNameInput, setManagerNameInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [loginError, setLoginError] = useState('');

  // Dashboard filters
  const [selectedDate, setSelectedDate] = useState<string>(getTodayDateString);
  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    () => outlets[0]?.id || 'outlet-1'
  );
  const [sessionsForDate, setSessionsForDate] = useState<
    InspectionSessionRecord[]
  >([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Add Shop state
  const [showAddShop, setShowAddShop] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [addingShop, setAddingShop] = useState(false);
  const [shopError, setShopError] = useState('');

  // Management Reopen Modal state
  const [reopenTarget, setReopenTarget] =
    useState<InspectionSessionRecord | null>(null);
  const [reopenManager, setReopenManager] = useState('');
  const [reopenPin, setReopenPin] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [reopenError, setReopenError] = useState('');
  const [reopening, setReopening] = useState(false);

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

  useEffect(() => {
    if (!outlets.some((o) => o.id === selectedOutletId) && outlets[0]) {
      setSelectedOutletId(outlets[0].id);
    }
  }, [outlets, selectedOutletId]);

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    setLoginError('');
    const name = managerNameInput.trim();
    if (name.length < 2) {
      setLoginError('Please enter your Manager Name.');
      return;
    }
    if (pinInput.trim() !== MANAGEMENT_PIN) {
      setLoginError(
        'Incorrect Management PIN. Access denied. Please enter the valid 4-digit Management PIN.'
      );
      return;
    }
    setAdminSession({
      managerName: name,
      authenticatedAtIso: new Date().toISOString(),
    });
    setReopenManager(name);
    setPinInput('');
  };

  const handleAddShop = async (e: React.FormEvent) => {
    e.preventDefault();
    setShopError('');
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
      setReopenError('Invalid Management PIN. Enter 3560 to authorize reopen.');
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

  const selectedOutlet =
    outlets.find((o) => o.id === selectedOutletId) || outlets[0];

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

  const selectedShopSessions = outletSessionsMap.get(selectedOutlet?.id || '') || {
    morning: null,
    evening: null,
  };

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

  // Admin Login Gate (Manager Name + PIN 3560 only)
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
            <span className="font-display text-base font-bold text-red-700">
              Management Portal
            </span>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
          <form
            onSubmit={handleAdminLogin}
            className="rounded-2xl border border-red-200 bg-white p-6 shadow-sm sm:p-8 space-y-5"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h1 className="mt-5 font-display text-2xl font-bold text-slate-900">
                Management Access
              </h1>
              <p className="mt-1.5 text-sm text-slate-600">
                Enter your Manager Name and Management PIN to track all outlets in real time.
              </p>
            </div>

            {loginError && (
              <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                <span>{loginError}</span>
              </div>
            )}

            <div className="space-y-4">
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
                  placeholder="Enter 4-digit PIN"
                  maxLength={8}
                  className="w-full min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono tracking-widest text-slate-900 focus:border-red-500 focus:outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-red-600 text-sm font-semibold text-white shadow-sm hover:bg-red-700 transition-colors"
            >
              Sign In to Admin Portal
            </button>
          </form>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Brand Red & White Management Header */}
      <header className="sticky top-0 z-30 border-b border-red-100 bg-white/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-8">
          <div className="min-w-0">
            <span className="font-display text-base font-bold text-red-700 block truncate">
              SRLB Management Tracker
            </span>
            <span className="text-xs text-slate-500 block truncate">
              Manager: {adminSession.managerName} · Real-Time Cross-Device Sync
            </span>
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
              onClick={() => setShowAddShop((v) => !v)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-700 hover:bg-red-100"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Add Shop
            </button>
            <button
              type="button"
              onClick={() => {
                setAdminSession(null);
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

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-8 space-y-6">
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

        {showAddShop && (
          <form
            onSubmit={handleAddShop}
            className="rounded-2xl border border-red-200 bg-white p-4 shadow-sm"
          >
            <label className="block text-xs font-semibold text-slate-700">
              Add New Shop / Outlet (Shop name only)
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

        {/* Two-Column Desktop Split: Shop Directory (left) + Selected Single-Shop Report (right) */}
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          {/* Shop Selector Sidebar / Grid */}
          <aside className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Store className="h-4 w-4 text-red-600" />
                <h2 className="font-display text-sm font-bold text-slate-900">
                  All Outlets ({outlets.length})
                </h2>
              </div>
              <span className="text-xs text-slate-500 tabular-nums">
                {loadingSessions ? 'Syncing…' : formatReadableDate(selectedDate)}
              </span>
            </div>

            <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto">
              {outlets.map((outlet) => {
                const pair = outletSessionsMap.get(outlet.id);
                const isSelected = outlet.id === selectedOutlet?.id;
                const morningDone = pair?.morning?.status === 'locked';
                const eveningDone = pair?.evening?.status === 'locked';
                const morningReopened = pair?.morning?.status === 'reopened';
                const eveningReopened = pair?.evening?.status === 'reopened';

                return (
                  <button
                    key={outlet.id}
                    type="button"
                    onClick={() => setSelectedOutletId(outlet.id)}
                    className={`w-full flex items-center justify-between gap-3 px-4 py-3 text-left transition-colors min-h-[56px] ${
                      isSelected
                        ? 'bg-red-50/90 text-red-950'
                        : 'hover:bg-slate-50 text-slate-900'
                    }`}
                  >
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-semibold truncate ${
                          isSelected ? 'text-red-800' : 'text-slate-900'
                        }`}
                      >
                        {outlet.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                        AM:{' '}
                        <span
                          className={
                            morningDone
                              ? 'text-emerald-700 font-semibold'
                              : morningReopened
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          {morningDone
                            ? 'Done'
                            : morningReopened
                            ? 'Reopened'
                            : '—'}
                        </span>
                        {' · '}
                        PM:{' '}
                        <span
                          className={
                            eveningDone
                              ? 'text-emerald-700 font-semibold'
                              : eveningReopened
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          {eveningDone
                            ? 'Done'
                            : eveningReopened
                            ? 'Reopened'
                            : '—'}
                        </span>
                      </p>
                    </div>

                    {morningDone && eveningDone ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    ) : (
                      <ChevronRight
                        className={`h-4 w-4 shrink-0 ${
                          isSelected ? 'text-red-600' : 'text-slate-400'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Single-Shop Scoped Detailed Report */}
          <div className="lg:col-span-8">
            {selectedOutlet && (
              <ShopAuditReportView
                outletName={selectedOutlet.name}
                inspectionDate={selectedDate}
                morningSession={selectedShopSessions.morning}
                eveningSession={selectedShopSessions.evening}
                theme="red"
                canReopen
                onRequestReopen={(session) => {
                  setReopenTarget(session);
                  setReopenError('');
                  setReopenPin('');
                  setReopenReason('');
                }}
              />
            )}
          </div>
        </div>
      </main>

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
                  placeholder="Enter 3560"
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
