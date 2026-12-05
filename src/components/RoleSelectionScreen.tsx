import React from 'react';
import { ArrowRight, ClipboardCheck, ShieldCheck, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { PWAInstallButton } from './PWAInstallButton';

interface RoleSelectionScreenProps {
  onSelectUser: () => void;
  onSelectAdmin: () => void;
}

export const RoleSelectionScreen: React.FC<RoleSelectionScreenProps> = ({
  onSelectUser,
  onSelectAdmin,
}) => {
  const isOnline = useOnlineStatus();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-8">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
              alt="SRLB Supervisors Outlet Checklist Logo"
              className="h-10 w-10 rounded-xl object-contain shrink-0"
            />
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              SRLB Outlet Checklist
            </span>
          </div>
          <div className="flex items-center gap-3">
            {!isOnline && (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
                <WifiOff className="h-3.5 w-3.5" />
                Offline
              </span>
            )}
            <PWAInstallButton variant="blue" />
          </div>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center px-4 py-10 sm:px-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          <img
            src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
            alt="SRLB Supervisors Outlet Checklist"
            className="h-24 w-24 rounded-2xl object-contain shrink-0 shadow-sm border border-slate-200 bg-white p-1"
          />
          <div className="max-w-2xl">
            <p className="text-xs font-semibold tracking-wide text-sky-700">
              Sreeraj Lassi Bar · Daily Operations &amp; Quality Audit
            </p>
            <h1 className="mt-1.5 font-display text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl text-balance">
              Choose your workspace portal
            </h1>
            <p className="mt-2.5 text-base text-slate-600 leading-relaxed">
              Field supervisors complete Morning Opening and Evening Closing inspections for their assigned outlet. Management tracks live compliance across all outlets.
            </p>
          </div>
        </div>

        <div className="mt-8 grid gap-6 md:grid-cols-2">
          {/* User App (Field Supervisor Portal) — Arctic Blue & White */}
          <button
            type="button"
            onClick={onSelectUser}
            className="group flex flex-col justify-between rounded-2xl border border-sky-200 bg-white p-6 text-left shadow-sm transition-all hover:border-sky-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 min-h-[220px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
                <ClipboardCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-5 font-display text-xl font-bold text-slate-900">
                User App · Field Supervisor
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Sign in with Google, lock into your outlet, and complete Morning Opening (22 items) or Evening Closing (17 items) inspections—even offline.
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-sky-700">
                Google Sign-In · Single-Outlet Lock
              </span>
              <span className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white group-hover:bg-sky-700 transition-colors">
                Open User App
                <ArrowRight className="h-4 w-4" />
              </span>
            </div>
          </button>

          {/* Admin App (Management Tracking Portal) — Brand Red & White */}
          <button
            type="button"
            onClick={onSelectAdmin}
            className="group flex flex-col justify-between rounded-2xl border border-red-200 bg-white p-6 text-left shadow-sm transition-all hover:border-red-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 min-h-[220px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-5 font-display text-xl font-bold text-slate-900">
                Admin App · Management Portal
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Sign in with Google and enter your Management PIN for real-time cross-device tracking across all outlets, report editing, and PDF/Excel exports.
              </p>
            </div>
            <div className="mt-6 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-red-700">
                Google Sign-In · Management PIN
              </span>
              <span className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white group-hover:bg-red-700 transition-colors">
                Open Admin App
                <ArrowRight className="h-4 w-4" />
              </span>
            </div>
          </button>
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 py-4 text-center text-xs text-slate-500">
        Sreeraj Lassi Bar · Offline-Ready Progressive Web App
      </footer>
    </div>
  );
};
