import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  LogOut,
} from 'lucide-react';
import {
  ParsedGoogleAuthError,
  parseGoogleAuthError,
  signInWithGoogle,
  signOutGoogle,
} from '../services/firebase';
import { Outlet, SupervisorUser } from '../types/audit';
import { GoogleSignInButton } from './GoogleSignInButton';
import { OAuthErrorNotice } from './OAuthErrorNotice';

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
  const [authError, setAuthError] = useState<ParsedGoogleAuthError | null>(null);
  const [chosenOutletId, setChosenOutletId] = useState<string>('');

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(parseGoogleAuthError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const selectedOutlet = outlets.find((o) => o.id === chosenOutletId);

  // Step 1: Mandatory Google Sign-In for Google Cloud Storage sync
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
            <div className="flex items-center gap-2.5">
              <img
                src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
                alt="SRLB Logo"
                className="h-8 w-8 rounded-lg object-contain"
              />
              <span className="font-display text-base font-bold text-sky-700">
                Field Supervisor Portal
              </span>
            </div>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
          <div className="rounded-2xl border border-sky-200 bg-white p-6 shadow-sm sm:p-8">
            <img
              src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
              alt="SRLB Supervisors Outlet Checklist"
              className="h-16 w-16 rounded-2xl object-contain border border-sky-100 bg-white p-1"
            />
            <h1 className="mt-5 font-display text-2xl font-bold text-slate-900">
              Supervisor Sign In
            </h1>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              Sign in with your Google account to sync daily outlet inspections securely to Google Cloud Storage.
            </p>

            {authError && (
              <div className="mt-4">
                <OAuthErrorNotice error={authError} />
              </div>
            )}

            <GoogleSignInButton
              onClick={handleGoogleSignIn}
              disabled={signingIn}
              label={signingIn ? 'Signing in…' : 'Sign in with Google'}
              className="mt-6 w-full"
            />
          </div>
        </main>
      </div>
    );
  }

  // Step 2: Mandatory Single-Outlet Selection (Pre-Dashboard Gate — no Add Shop for users)
  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="sticky top-0 z-20 border-b border-sky-100 bg-white px-4 py-3 sm:px-8">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
              alt="SRLB Logo"
              className="h-9 w-9 rounded-lg object-contain shrink-0"
            />
            <div className="min-w-0">
              <p className="font-display text-base font-bold text-slate-900 truncate">
                Select Your Outlet
              </p>
              <p className="text-xs text-slate-500 truncate">
                {supervisor.name} · {supervisor.email}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void signOutGoogle()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-6 pb-28 sm:px-8 space-y-4">
        <div className="rounded-2xl border border-sky-200 bg-sky-50/70 p-4 text-sm text-sky-900">
          Choose <strong>one outlet</strong> for this inspection session. Once you tap <strong>Continue</strong>, your workspace locks strictly to that shop.
        </div>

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
