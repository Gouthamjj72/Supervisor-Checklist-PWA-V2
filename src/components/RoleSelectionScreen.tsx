import React from 'react';
import {
  ArrowRight,
  ClipboardCheck,
  Factory,
  ShieldCheck,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { PWAInstallButton } from './PWAInstallButton';

interface RoleSelectionScreenProps {
  onSelectUser: () => void;
  onSelectFactory: () => void;
  onSelectManager: () => void;
  onSelectAdmin: () => void;
}

export const RoleSelectionScreen: React.FC<RoleSelectionScreenProps> = ({
  onSelectUser,
  onSelectFactory,
  onSelectManager,
  onSelectAdmin,
}) => {
  const isOnline = useOnlineStatus();

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <header className="border-b border-slate-200 bg-white px-4 py-3.5 sm:px-8">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4">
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

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center px-4 py-10 sm:px-8">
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
              Select Outlet Supervisor, Factory Audit, Managers Desk, or Management Admin Portal below.
            </p>
          </div>
        </div>

        <div className="mt-8 grid gap-5 md:grid-cols-2">
          {/* 1. User App · Field Supervisor */}
          <button
            type="button"
            onClick={onSelectUser}
            className="group flex flex-col justify-between rounded-2xl border border-sky-200 bg-white p-6 text-left shadow-sm transition-all hover:border-sky-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 min-h-[210px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-sky-600 border border-sky-100">
                <ClipboardCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-slate-900">
                User App · Field Supervisor
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Sign in with Google, lock into your outlet, and complete Morning Opening (22 items) or Evening Closing (17 items) inspections.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-sky-700">
                Google Sign-In · Single-Outlet Lock
              </span>
              <span className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-semibold text-white group-hover:bg-sky-700 transition-colors">
                Open User App
                <ArrowRight className="h-4 w-4" />
              </span>
            </div>
          </button>

          {/* 2. User App · Factory */}
          <button
            type="button"
            onClick={onSelectFactory}
            className="group flex flex-col justify-between rounded-2xl border border-amber-200 bg-white p-6 text-left shadow-sm transition-all hover:border-amber-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 min-h-[210px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-100">
                <Factory className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-slate-900">
                User App · Factory
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Audit Manager login for the 7-department (35-point) daily production checklist with mandatory Fail photos and live selfie verification.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-amber-800">
                Audit Manager Login · 35 Checkpoints
              </span>
              <span className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-amber-700 px-4 py-2 text-sm font-semibold text-white group-hover:bg-amber-800 transition-colors">
                Open Factory App
                <ArrowRight className="h-4 w-4" />
              </span>
            </div>
          </button>

          {/* 3. User App · Managers */}
          <button
            type="button"
            onClick={onSelectManager}
            className="group flex flex-col justify-between rounded-2xl border border-emerald-200 bg-white p-6 text-left shadow-sm transition-all hover:border-emerald-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 min-h-[210px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100">
                <Wrench className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-slate-900">
                User App · Managers
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Select shop and log in as Manager to cross-check Supervisor Fail details, mark repairs as Work Done &amp; Pass, and manage Shop Complaints.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-emerald-700">
                Manager Login · Work Done &amp; Complaints
              </span>
              <span className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white group-hover:bg-emerald-800 transition-colors">
                Open Managers App
                <ArrowRight className="h-4 w-4" />
              </span>
            </div>
          </button>

          {/* 4. Admin App · Management Portal */}
          <button
            type="button"
            onClick={onSelectAdmin}
            className="group flex flex-col justify-between rounded-2xl border border-red-200 bg-white p-6 text-left shadow-sm transition-all hover:border-red-400 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 min-h-[210px]"
          >
            <div>
              <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100">
                <ShieldCheck className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-xl font-bold text-slate-900">
                Admin App · Management Portal
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                Sign in with Google and Management PIN for real-time tracking across Outlets, Factory Audit, and Managers Desk, plus assigning works to staff and departments.
              </p>
            </div>
            <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
              <span className="text-xs font-medium text-red-700">
                Track All 3 Portals + Assign Work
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
