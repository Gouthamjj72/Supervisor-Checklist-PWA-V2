import React, { useState } from 'react';
import { signInWithPopup, signOut } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  Edit3,
  LogOut,
  Plus,
  Store,
} from 'lucide-react';
import { auth, googleProvider } from '../services/firebase';
import { addCustomOutlet } from '../services/auditService';
import { Outlet, SupervisorUser } from '../types/audit';

interface UserAuthAndGateProps {
  supervisor: SupervisorUser | null;
  outlets: Outlet[];
  onBackToRoles: () => void;
  onSelectOutletContinue: (outlet: Outlet) => void;
}

export const UserAuthAndGate: React.FC<UserAuthAndGateProps> = ({
  supervisor,
  outlets,
  onBackToRoles,
  onSelectOutletContinue,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [unauthorizedDomain, setUnauthorizedDomain] = useState('');
  const [domainCopied, setDomainCopied] = useState(false);
  const [chosenOutletId, setChosenOutletId] = useState<string>('');
  const [showAddShop, setShowAddShop] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [addingShop, setAddingShop] = useState(false);
  const [shopError, setShopError] = useState('');

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setUnauthorizedDomain('');
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed.';
      if (code === 'auth/unauthorized-domain' || msg.includes('unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : '';
        setUnauthorizedDomain(host);
        setAuthError(
          `This web app domain (${host}) is not yet authorized for Firebase Google Sign-In.`
        );
      } else if (code === 'auth/popup-closed-by-user' || msg.includes('popup-closed')) {
        setAuthError('Sign-in popup was closed. Please complete Google Sign-In to continue.');
      } else if (code === 'auth/popup-blocked' || msg.includes('popup-blocked')) {
        setAuthError('Sign-in popup was blocked by the browser. Please allow popups for this site and try again.');
      } else {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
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
        supervisor?.name || supervisor?.email || 'Supervisor',
        false
      );
      setNewShopName('');
      setShowAddShop(false);
      setChosenOutletId(created.id);
    } catch (err) {
      setShopError(err instanceof Error ? err.message : 'Failed to add shop.');
    } finally {
      setAddingShop(false);
    }
  };

  const selectedOutlet = outlets.find((o) => o.id === chosenOutletId);

  // Step 1: Mandatory Google Sign-In
  if (!supervisor) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="border-b border-sky-100 bg-white px-4 py-3.5 sm:px-8">
          <div className="mx-auto flex max-w-3xl items-center justify-between">
            <button
              type="button"
              onClick={onBackToRoles}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Portals
            </button>
            <span className="font-display text-base font-bold text-sky-700">
              Field Supervisor Portal
            </span>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
          <div className="rounded-2xl border border-sky-200 bg-white p-6 shadow-sm sm:p-8">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
              <Store className="h-6 w-6" />
            </div>
            <h1 className="mt-5 font-display text-2xl font-bold text-slate-900">
              Supervisor Sign In
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Sign in with your Google account (Gmail ID &amp; Full Name) to begin your daily outlet inspection.
            </p>

            {authError && (
              <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3.5 text-sm text-red-800 space-y-2">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{authError}</span>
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

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              className="mt-6 flex w-full min-h-[48px] items-center justify-center gap-3 rounded-xl bg-sky-600 px-5 py-3 text-sm font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-60 transition-colors"
            >
              <svg className="h-5 w-5 bg-white rounded-full p-0.5" viewBox="0 0 24 24">
                <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
                <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z" />
                <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z" />
                <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z" />
              </svg>
              {signingIn ? 'Signing in…' : 'Sign In with Google'}
            </button>
          </div>
        </main>
      </div>
    );
  }

  // Step 2: Mandatory Single-Outlet Selection (Pre-Dashboard Gate)
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-20 border-b border-sky-100 bg-white px-4 py-3 sm:px-8">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="font-display text-base font-bold text-slate-900 truncate">
              Select Your Outlet
            </p>
            <p className="text-xs text-slate-500 truncate">
              {supervisor.name} · {supervisor.email}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAddShop((v) => !v)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 text-xs font-semibold text-sky-700 hover:bg-sky-100 transition-colors"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Add Shop
            </button>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 pb-28 sm:px-8">
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-sm text-sky-900">
          Choose <strong>one outlet</strong> for this inspection session. Once you tap <strong>Continue</strong>, your workspace locks strictly to that shop.
        </div>

        {showAddShop && (
          <form
            onSubmit={handleAddShop}
            className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <label className="block text-xs font-semibold text-slate-700">
              New Outlet / Shop Name (Shop name only)
            </label>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <input
                type="text"
                value={newShopName}
                onChange={(e) => setNewShopName(e.target.value)}
                placeholder="e.g., Outlet 16 – Indiranagar"
                maxLength={90}
                className="flex-1 min-h-[48px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                disabled={addingShop}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-sky-600 px-5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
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

        <div className="mt-5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {outlets.map((outlet) => {
            const isSelected = chosenOutletId === outlet.id;
            return (
              <button
                key={outlet.id}
                type="button"
                onClick={() => setChosenOutletId(outlet.id)}
                className={`flex min-h-[56px] items-center justify-between gap-3 rounded-xl border p-3.5 text-left transition-all ${
                  isSelected
                    ? 'border-sky-600 bg-sky-50 ring-2 ring-sky-600/20'
                    : 'border-slate-200 bg-white hover:border-sky-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums ${
                      isSelected
                        ? 'bg-sky-600 text-white'
                        : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {outlet.number}
                  </span>
                  <span className="text-sm font-semibold text-slate-900 truncate">
                    {outlet.name}
                  </span>
                </div>
                {isSelected && (
                  <Check className="h-5 w-5 shrink-0 text-sky-600" />
                )}
              </button>
            );
          })}
        </div>
      </main>

      {/* Sticky Continue Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 p-4 backdrop-blur-md pb-safe">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-500">Selected Outlet</p>
            <p className="text-sm font-bold text-slate-900 truncate">
              {selectedOutlet ? selectedOutlet.name : 'Tap any outlet above'}
            </p>
          </div>
          <button
            type="button"
            disabled={!selectedOutlet}
            onClick={() => selectedOutlet && onSelectOutletContinue(selectedOutlet)}
            className="min-h-[48px] shrink-0 rounded-xl bg-sky-600 px-6 text-sm font-semibold text-white shadow-sm hover:bg-sky-700 disabled:bg-slate-300 disabled:cursor-not-allowed transition-colors"
          >
            Continue
          </button>
        </div>
      </div>
    </div>
  );
};
