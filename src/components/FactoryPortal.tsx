import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Download,
  Factory,
  FileText,
  KeyRound,
  LogOut,
  Minus,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { PORTAL_LOGIN_CODE } from '../data/checklists';
import {
  FACTORY_DEPARTMENTS,
  TOTAL_FACTORY_DEPARTMENTS,
  TOTAL_FACTORY_POINTS,
} from '../data/factoryChecklists';
import { useAutoSync } from '../hooks/useAutoSync';
import {
  buildEmptyDepartmentItems,
  drainPendingFactorySync,
  evaluateCriticalFailures,
  loadFactoryDayData,
  submitFactoryDepartment,
  submitFactoryFinalAudit,
  subscribeFactoryDayData,
  validateDepartmentChecklist,
  verifyDepartmentCorrectiveAction,
} from '../services/factoryService';
import {
  ParsedGoogleAuthError,
  parseGoogleAuthError,
  signInWithGoogle,
  signOutGoogle,
  subscribeCloudAuth,
} from '../services/firebase';
import { getFactoryDraft, saveFactoryDraft } from '../services/offlineDb';
import {
  ChecklistStatus,
  FactoryChecklistItemEntry,
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
  FactoryFinalAuditResult,
  FactoryUserRole,
  PhotoEvidence,
} from '../types/audit';
import { exportFactoryAuditCsv, exportFactoryAuditPdf } from '../utils/factoryExports';
import {
  formatReadableDate,
  formatTimestamp,
  getTodayDateString,
} from '../utils/imageCompress';
import { AssignedTasksBanner } from './AssignedTasksBanner';
import { ConfirmActionModal } from './ConfirmActionModal';
import { FactoryLiveSelfieCard } from './FactoryLiveSelfieCard';
import { GoogleSignInButton } from './GoogleSignInButton';
import { MultiPhotoEvidenceEditor } from './MultiPhotoEvidenceEditor';
import { OAuthErrorNotice } from './OAuthErrorNotice';

interface FactoryPortalProps {
  firebaseUser: User | null;
  embeddedInAdmin?: boolean;
  adminActorName?: string;
  onBack?: () => void;
}

type FactoryViewTab = 'checklists' | 'verification';

interface FactorySession {
  uid: string;
  email: string;
  auditManagerName: string;
  authenticatedAtIso: string;
}

export const FactoryPortal: React.FC<FactoryPortalProps> = ({
  firebaseUser,
  embeddedInAdmin = false,
  adminActorName,
  onBack,
}) => {
  const [auditDate, setAuditDate] = useState(getTodayDateString());
  const [activeTab, setActiveTab] = useState<FactoryViewTab>('checklists');
  const userRole: FactoryUserRole = 'audit_manager';

  const [factorySession, setFactorySession] = useState<FactorySession | null>(null);
  const [managerNameInput, setManagerNameInput] = useState('');
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [parsedAuthError, setParsedAuthError] =
    useState<ParsedGoogleAuthError | null>(null);
  const [offlineStaffMode, setOfflineStaffMode] = useState(false);

  const [submissions, setSubmissions] = useState<
    Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>
  >({} as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>);
  const [draftItemsByDept, setDraftItemsByDept] = useState<
    Partial<Record<FactoryDepartmentId, FactoryChecklistItemEntry[]>>
  >({});
  const [finalAudit, setFinalAudit] = useState<FactoryFinalAuditRecord | null>(null);
  const [expandedPassNotes, setExpandedPassNotes] = useState<Record<string, boolean>>({});

  // Final verification form state
  const [finalResult, setFinalResult] =
    useState<Exclude<FactoryFinalAuditResult, 'PENDING'>>('APPROVED');
  const [finalRemarks, setFinalRemarks] = useState('');
  const [physicalConfirmed, setPhysicalConfirmed] = useState(false);
  const [selfiePhoto, setSelfiePhoto] = useState('');
  const [selfieCapturedAtIso, setSelfieCapturedAtIso] = useState('');

  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [toastMsg, setToastMsg] = useState('');
  const [cloudConnected, setCloudConnected] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    tone?: 'primary' | 'danger' | 'amber' | 'emerald';
    run: () => Promise<void>;
  } | null>(null);
  const dirtyDeptsRef = useRef<Set<FactoryDepartmentId>>(new Set());
  const finalFormDirtyRef = useRef(false);

  useEffect(() => {
    return subscribeCloudAuth(setCloudConnected);
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      setOfflineStaffMode(false);
      setParsedAuthError(null);
      if (factorySession && factorySession.uid !== firebaseUser.uid) {
        setFactorySession(null);
        setLoginCodeInput('');
      }
      if (!managerNameInput.trim()) {
        setManagerNameInput(
          firebaseUser.displayName || firebaseUser.email?.split('@')[0] || ''
        );
      }
      return;
    }
    if (!offlineStaffMode && factorySession) {
      setFactorySession(null);
      setLoginCodeInput('');
    }
  }, [firebaseUser, offlineStaffMode, factorySession, managerNameInput]);

  const actorUid = firebaseUser?.uid || factorySession?.uid || '';
  const actorName =
    adminActorName ||
    factorySession?.auditManagerName ||
    firebaseUser?.displayName ||
    firebaseUser?.email ||
    'Audit Manager';
  const actorEmail = firebaseUser?.email || factorySession?.email || '';

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  const applyDayData = useCallback(
    async (
      loadedSubs: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
      loadedFinal: FactoryFinalAuditRecord | null
    ) => {
      setSubmissions(loadedSubs);
      setFinalAudit(loadedFinal);

      if (loadedFinal?.finalSubmitted || !finalFormDirtyRef.current) {
        if (loadedFinal) {
          setFinalResult(
            loadedFinal.auditResult === 'PENDING'
              ? 'REINSPECTION REQUIRED'
              : loadedFinal.auditResult
          );
          setFinalRemarks(loadedFinal.finalAuditRemarks);
          setPhysicalConfirmed(loadedFinal.physicalVerificationConfirmed);
          setSelfiePhoto(loadedFinal.selfiePhoto);
          setSelfieCapturedAtIso(loadedFinal.selfieCapturedAtIso);
        } else {
          setFinalResult('APPROVED');
          setFinalRemarks('');
          setPhysicalConfirmed(false);
          setSelfiePhoto('');
          setSelfieCapturedAtIso('');
        }
      }

      const hydratedDepts: Partial<Record<FactoryDepartmentId, FactoryChecklistItemEntry[]>> = {};
      for (const dept of FACTORY_DEPARTMENTS) {
        if (dirtyDeptsRef.current.has(dept.id)) continue;
        const sub = loadedSubs[dept.id];
        if (sub) {
          hydratedDepts[dept.id] = sub.items;
        } else {
          const savedDraft = await getFactoryDraft(`${auditDate}__${dept.id}`);
          hydratedDepts[dept.id] =
            savedDraft?.items ||
            buildEmptyDepartmentItems(dept.id, actorUid, actorName);
        }
      }
      setDraftItemsByDept((prev) => ({ ...prev, ...hydratedDepts }));
    },
    [auditDate, actorUid, actorName]
  );

  const refreshData = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!embeddedInAdmin && !factorySession) return;
      if (!silent) setLoading(true);
      if (!silent) setErrorMsg('');
      try {
        const { submissions: loadedSubs, finalAudit: loadedFinal } =
          await loadFactoryDayData(auditDate, { forceRefresh });
        await applyDayData(loadedSubs, loadedFinal);
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Could not load factory inspection records.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [auditDate, embeddedInAdmin, factorySession, applyDayData]
  );

  // Reset unsaved edit guards when switching audit date
  useEffect(() => {
    dirtyDeptsRef.current.clear();
    finalFormDirtyRef.current = false;
  }, [auditDate]);

  // Real-time subscription for selected auditDate (+ local/GCS initial sync)
  useEffect(() => {
    if (!embeddedInAdmin && !factorySession) return;
    let active = true;
    let firstEmit = true;
    setLoading(true);
    setErrorMsg('');
    const unsub = subscribeFactoryDayData(auditDate, ({ submissions: s, finalAudit: fa }) => {
      if (!active) return;
      void applyDayData(s, fa).finally(() => {
        if (active && firstEmit) {
          firstEmit = false;
          setLoading(false);
        }
      });
    });
    return () => {
      active = false;
      unsub();
    };
  }, [auditDate, embeddedInAdmin, factorySession, cloudConnected, applyDayData]);

  useAutoSync({
    enabled: Boolean((embeddedInAdmin || factorySession) && cloudConnected),
    topics: ['factory'],
    intervalMs: 45000,
    onSync: async () => {
      await drainPendingFactorySync();
      await refreshData(false, true);
    },
  });

  const metrics = useMemo(() => {
    let completedDepts = 0;
    let evaluatedPoints = 0;
    let failedPoints = 0;

    for (const dept of FACTORY_DEPARTMENTS) {
      const sub = submissions[dept.id];
      const items = draftItemsByDept[dept.id] || sub?.items || [];
      if (sub?.status === 'submitted') completedDepts++;

      for (const item of items) {
        if (item.status !== 'pending') evaluatedPoints++;
        if (item.status === 'fail') failedPoints++;
      }
    }

    const criticalCheck = evaluateCriticalFailures(submissions);

    return {
      totalDepts: TOTAL_FACTORY_DEPARTMENTS,
      totalPoints: TOTAL_FACTORY_POINTS,
      completedDepts,
      evaluatedPoints,
      failedPoints,
      criticalFailedItems: criticalCheck.criticalFailedItems,
      unverifiedFailedItems: criticalCheck.unverifiedFailedItems,
    };
  }, [submissions, draftItemsByDept]);

  // Ready-to-submit departments that aren't submitted yet
  const readyUnsubmittedDepts = useMemo(() => {
    return FACTORY_DEPARTMENTS.filter((dept) => {
      if (submissions[dept.id]?.status === 'submitted') return false;
      const items = draftItemsByDept[dept.id] || [];
      return validateDepartmentChecklist(items).length === 0;
    });
  }, [submissions, draftItemsByDept]);

  // Keep final result safe when unverified critical food safety failures exist
  useEffect(() => {
    if (
      !finalAudit &&
      metrics.criticalFailedItems.length > 0 &&
      finalResult === 'APPROVED'
    ) {
      setFinalResult('REINSPECTION REQUIRED');
    }
  }, [metrics.criticalFailedItems.length, finalAudit, finalResult]);

  // Gather all photos across all 7 departments for Audit Manager verification gallery
  const allDepartmentPhotos = useMemo(() => {
    const photos: Array<{
      deptName: string;
      order: number;
      title: string;
      status: ChecklistStatus;
      ev: PhotoEvidence;
    }> = [];
    for (const dept of FACTORY_DEPARTMENTS) {
      const sub = submissions[dept.id];
      if (!sub) continue;
      for (const item of sub.items) {
        for (const ev of item.photoEvidences || []) {
          photos.push({
            deptName: dept.name,
            order: item.order,
            title: item.title,
            status: item.status,
            ev,
          });
        }
      }
    }
    return photos;
  }, [submissions]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setErrorMsg('');
    setParsedAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      setParsedAuthError(parseGoogleAuthError(err));
    } finally {
      setAuthLoading(false);
    }
  };

  const handleUnlockFactory = (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser && !offlineStaffMode) {
      setErrorMsg('Please sign in with Google or continue with Offline Staff Code.');
      return;
    }
    if (!managerNameInput.trim()) {
      setErrorMsg('Please enter the Audit Manager Name.');
      return;
    }
    if (loginCodeInput.trim() !== PORTAL_LOGIN_CODE) {
      setErrorMsg('Incorrect Factory Login Code. Please verify and try again.');
      return;
    }
    setErrorMsg('');
    setFactorySession({
      uid: firebaseUser?.uid || `local_factory_${Date.now()}`,
      email: firebaseUser?.email || 'offline-staff@local',
      auditManagerName: managerNameInput.trim(),
      authenticatedAtIso: new Date().toISOString(),
    });
  };

  const handleDepartmentItemChange = (
    deptId: FactoryDepartmentId,
    itemId: string,
    patch: Partial<FactoryChecklistItemEntry>
  ) => {
    dirtyDeptsRef.current.add(deptId);
    setDraftItemsByDept((prev) => {
      const current =
        prev[deptId] || buildEmptyDepartmentItems(deptId, actorUid, actorName);
      const nowIso = new Date().toISOString();
      const next = current.map((item) =>
        item.itemId === itemId
          ? {
              ...item,
              ...patch,
              checkedAtIso: nowIso,
              checkedByUid: actorUid,
              checkedByName: actorName,
            }
          : item
      );

      if (!submissions[deptId]) {
        saveFactoryDraft({
          id: `${auditDate}__${deptId}`,
          auditDate,
          departmentId: deptId,
          items: next,
          lastEditedIso: nowIso,
        }).catch(() => {});
      }

      return { ...prev, [deptId]: next };
    });
  };

  const executeSubmitDepartment = async (deptId: FactoryDepartmentId) => {
    const tpl = FACTORY_DEPARTMENTS.find((d) => d.id === deptId);
    if (!tpl) return;
    const items = draftItemsByDept[deptId] || [];

    setSaving(true);
    setErrorMsg('');
    try {
      const saved = await submitFactoryDepartment({
        auditDate,
        departmentId: deptId,
        departmentName: tpl.name,
        items,
        employeeUid: actorUid,
        employeeName: actorName,
        employeeEmail: actorEmail,
        employeeRole: userRole,
        existingSubmission: submissions[deptId],
      });
      dirtyDeptsRef.current.delete(deptId);
      setSubmissions((prev) => ({ ...prev, [deptId]: saved }));
      setDraftItemsByDept((prev) => ({ ...prev, [deptId]: saved.items }));
      showToast(
        saved.syncStatus === 'synced'
          ? `${tpl.name} saved to Google Cloud Storage.`
          : `${tpl.name} saved locally on device (pending cloud sync).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not submit department checklist.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitDepartment = (deptId: FactoryDepartmentId) => {
    const tpl = FACTORY_DEPARTMENTS.find((d) => d.id === deptId);
    if (!tpl) return;
    const items = draftItemsByDept[deptId] || [];
    const errors = validateDepartmentChecklist(items);
    if (errors.length > 0) {
      setErrorMsg(`${tpl.name}: ${errors[0]}`);
      return;
    }
    const isUpdate = Boolean(submissions[deptId]);
    setConfirmAction({
      title: isUpdate
        ? `Update ${tpl.name} in Cloud Storage?`
        : `Submit ${tpl.name} to Cloud Storage?`,
      description: `This will ${
        isUpdate ? 'overwrite' : 'save'
      } the ${tpl.name} inspection (${auditDate}) as JSON with attached photo evidence in Google Cloud Storage.`,
      confirmLabel: isUpdate ? 'Update in Cloud' : 'Submit to Cloud',
      tone: 'amber',
      run: () => executeSubmitDepartment(deptId),
    });
  };

  const executeSubmitAllReady = async () => {
    if (readyUnsubmittedDepts.length === 0) return;
    setSaving(true);
    setErrorMsg('');
    let count = 0;
    let syncedCount = 0;
    try {
      for (const tpl of readyUnsubmittedDepts) {
        const items = draftItemsByDept[tpl.id] || [];
        const saved = await submitFactoryDepartment({
          auditDate,
          departmentId: tpl.id,
          departmentName: tpl.name,
          items,
          employeeUid: actorUid,
          employeeName: actorName,
          employeeEmail: actorEmail,
          employeeRole: userRole,
          existingSubmission: submissions[tpl.id],
        });
        dirtyDeptsRef.current.delete(tpl.id);
        setSubmissions((prev) => ({ ...prev, [tpl.id]: saved }));
        setDraftItemsByDept((prev) => ({ ...prev, [tpl.id]: saved.items }));
        if (saved.syncStatus === 'synced') syncedCount++;
        count++;
      }
      showToast(
        syncedCount === count
          ? `Submitted ${count} department checklist(s) to Google Cloud Storage.`
          : `Saved ${count} department checklist(s) locally on device.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not submit ready departments.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitAllReady = () => {
    if (readyUnsubmittedDepts.length === 0) return;
    setConfirmAction({
      title: `Submit ${readyUnsubmittedDepts.length} Ready Department(s) to Cloud Storage?`,
      description: `Departments: ${readyUnsubmittedDepts
        .map((d) => d.name)
        .join(', ')}. Each checklist (${auditDate}) will be saved to Google Cloud Storage.`,
      confirmLabel: `Save ${readyUnsubmittedDepts.length} to Cloud`,
      tone: 'amber',
      run: executeSubmitAllReady,
    });
  };

  const executeToggleCorrectiveVerified = async (
    deptId: FactoryDepartmentId,
    itemId: string,
    verified: boolean
  ) => {
    const sub = submissions[deptId];
    if (!sub) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const updated = await verifyDepartmentCorrectiveAction({
        submission: sub,
        itemId,
        verified,
        actorUid,
        actorName,
        actorEmail,
        actorRole: 'audit_manager',
      });
      setSubmissions((prev) => ({ ...prev, [deptId]: updated }));
      const updatedTarget = updated.items.find((i) => i.itemId === itemId);
      setDraftItemsByDept((prev) => {
        const existingDraft = prev[deptId];
        if (!existingDraft) return { ...prev, [deptId]: updated.items };
        return {
          ...prev,
          [deptId]: existingDraft.map((item) =>
            item.itemId === itemId && updatedTarget
              ? {
                  ...item,
                  correctiveVerified: updatedTarget.correctiveVerified,
                  correctiveVerifiedBy: updatedTarget.correctiveVerifiedBy,
                  correctiveVerifiedAtIso: updatedTarget.correctiveVerifiedAtIso,
                }
              : item
          ),
        };
      });
      showToast(
        verified ? 'Corrective action marked verified.' : 'Verification reopened.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not update verification status.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggleCorrectiveVerified = (
    deptId: FactoryDepartmentId,
    itemId: string,
    verified: boolean
  ) => {
    const sub = submissions[deptId];
    if (!sub) return;
    const targetItem = sub.items.find((i) => i.itemId === itemId);
    setConfirmAction({
      title: verified
        ? 'Verify Corrective Action in Cloud Storage?'
        : 'Reopen Corrective Action in Cloud Storage?',
      description: `This updates "${targetItem?.title || 'Checkpoint'}" in ${sub.departmentName} (${auditDate}) in Google Cloud Storage.`,
      confirmLabel: verified ? 'Verify & Save to Cloud' : 'Reopen & Save to Cloud',
      tone: verified ? 'emerald' : 'amber',
      run: () => executeToggleCorrectiveVerified(deptId, itemId, verified),
    });
  };

  const executeSubmitFinalAudit = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      const record = await submitFactoryFinalAudit({
        auditDate,
        auditResult: finalResult,
        finalAuditRemarks: finalRemarks,
        physicalVerificationConfirmed: physicalConfirmed,
        selfiePhoto,
        selfieCapturedAtIso,
        auditManagerName: actorName,
        auditManagerEmail: actorEmail,
        submissions,
        existingFinalAudit: finalAudit,
      });
      finalFormDirtyRef.current = false;
      setFinalAudit(record);
      showToast(
        record.syncStatus === 'synced'
          ? `Final Factory Audit submitted to Google Cloud Storage (${record.auditResult}).`
          : `Final Factory Audit saved locally on device (${record.auditResult}).`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not submit Final Factory Audit.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmitFinalAudit = () => {
    setConfirmAction({
      title: 'Submit Final Factory Audit to Cloud Storage?',
      description: `Finalize ${auditDate} factory audit with decision "${finalResult}", live selfie, and manager verification. This saves the locked final audit record to Google Cloud Storage.`,
      confirmLabel: 'Finalize & Save to Cloud',
      tone: finalResult === 'APPROVED' ? 'emerald' : 'amber',
      run: executeSubmitFinalAudit,
    });
  };

  // Audit Manager Login Gate when accessed standalone
  if (!embeddedInAdmin && !factorySession) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-center px-4 py-10">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm space-y-6">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
            >
              <ArrowLeft className="h-4 w-4" />
              Back to Portals
            </button>
          )}
          <div className="space-y-2 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-amber-50 text-amber-700 border border-amber-100">
              <Factory className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Factory Audit Login
            </h1>
            <p className="text-sm text-slate-600">
              Audit Manager sign-in for the 7-department (35-point) daily factory inspection portal.
            </p>
          </div>

          {!firebaseUser && !offlineStaffMode ? (
            <div className="space-y-4">
              {parsedAuthError && <OAuthErrorNotice error={parsedAuthError} />}
              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {errorMsg}
                </p>
              )}
              <GoogleSignInButton
                onClick={handleGoogleSignIn}
                disabled={authLoading}
                label={authLoading ? 'Signing in…' : 'Sign in with Google'}
                className="w-full"
              />
              <button
                type="button"
                onClick={() => {
                  setOfflineStaffMode(true);
                  setErrorMsg('');
                }}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors"
              >
                Continue Offline with Staff Code (Saves on Device)
              </button>
            </div>
          ) : (
            <form onSubmit={handleUnlockFactory} className="space-y-4">
              {firebaseUser ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="text-slate-500 block">Signed in account</span>
                    <span className="font-semibold text-slate-900 truncate block">
                      {firebaseUser.email || firebaseUser.displayName}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFactorySession(null);
                      setLoginCodeInput('');
                      setOfflineStaffMode(false);
                      void signOutGoogle();
                    }}
                    className="shrink-0 font-semibold text-amber-700 hover:underline"
                  >
                    Switch
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
                  <div className="min-w-0">
                    <span className="font-semibold block">Offline Staff Mode</span>
                    <span className="text-[11px] text-amber-800 block">
                      Saves locally on this device; syncs when signed in with Google.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOfflineStaffMode(false);
                      setErrorMsg('');
                    }}
                    className="shrink-0 font-semibold text-amber-800 hover:underline"
                  >
                    Use Google
                  </button>
                </div>
              )}

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                  Audit Manager Name *
                </label>
                <input
                  type="text"
                  required
                  value={managerNameInput}
                  onChange={(e) => setManagerNameInput(e.target.value)}
                  placeholder="Enter Audit Manager full name"
                  maxLength={80}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <KeyRound className="h-3.5 w-3.5 text-slate-400" />
                  Login Code *
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  required
                  autoComplete="off"
                  value={loginCodeInput}
                  onChange={(e) => setLoginCodeInput(e.target.value)}
                  placeholder="Enter Login Code"
                  maxLength={12}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm tracking-widest text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] rounded-xl bg-amber-700 px-4 text-sm font-semibold text-white hover:bg-amber-800 transition-colors"
              >
                Unlock Factory Portal
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={embeddedInAdmin ? 'space-y-5' : 'min-h-screen bg-slate-50 pb-28'}>
      {/* Clean Header matching Supervisor Portal */}
      <header
        className={
          embeddedInAdmin
            ? 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm'
            : 'sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-md'
        }
      >
        <div
          className={
            embeddedInAdmin
              ? 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'
              : 'mx-auto max-w-5xl px-4 py-3 sm:px-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between'
          }
        >
          <div className="flex items-center gap-3 min-w-0">
            {onBack && !embeddedInAdmin && (
              <button
                type="button"
                onClick={onBack}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                aria-label="Back to Portals"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-700 text-white">
              <Factory className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <span className="font-display text-sm sm:text-base font-bold text-slate-900 block truncate">
                Factory Audit · 7 Departments (35 Points)
              </span>
              <span className="text-xs text-slate-500 block truncate">
                Audit Manager: <strong className="text-slate-700">{actorName}</strong>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => exportFactoryAuditPdf(auditDate, submissions, finalAudit)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800"
            >
              <FileText className="h-3.5 w-3.5" />
              PDF
            </button>

            <button
              type="button"
              onClick={() => exportFactoryAuditCsv(auditDate, submissions, finalAudit)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>

            {!embeddedInAdmin && (
              <button
                type="button"
                onClick={() => {
                  setFactorySession(null);
                  setLoginCodeInput('');
                  setOfflineStaffMode(false);
                  setParsedAuthError(null);
                  if (firebaseUser) {
                    void signOutGoogle();
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main
        className={
          embeddedInAdmin
            ? 'w-full space-y-5'
            : 'mx-auto w-full max-w-5xl px-4 py-5 sm:px-8 space-y-5'
        }
      >
        {/* Segmented Navigation Tabs (same pattern as Supervisor Checklist) */}
        <div className="flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setActiveTab('checklists')}
            className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === 'checklists'
                ? 'bg-amber-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            Department Checklists ({metrics.completedDepts}/7)
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('verification')}
            className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-xs sm:text-sm font-semibold transition-colors ${
              activeTab === 'verification'
                ? 'bg-amber-700 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="h-4 w-4" />
            Final Verification
            {finalAudit?.finalSubmitted ? ` (${finalAudit.auditResult})` : ''}
          </button>
        </div>

        {/* Management Assigned Factory Works */}
        <AssignedTasksBanner
          portal="factory"
          actorName={actorName}
          accent="amber"
        />

        {/* Critical Food Safety Escalation Banner */}
        {metrics.criticalFailedItems.length > 0 && (
          <div className="rounded-2xl border border-red-300 bg-red-50 p-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <ShieldAlert className="h-5 w-5 shrink-0 text-red-700 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-red-900">
                  Critical Food Safety Escalation ({metrics.criticalFailedItems.length} Unresolved)
                </h3>
                <p className="text-xs text-red-800">
                  Verify corrective actions before submitting the Final Audit.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('verification')}
              className="min-h-[40px] shrink-0 rounded-xl bg-red-700 px-4 text-xs font-semibold text-white hover:bg-red-800"
            >
              Review Critical Fails
            </button>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              className="text-red-700 hover:underline shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {toastMsg && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
            {toastMsg}
          </div>
        )}

        {/* TAB 1: ALL 7 DEPARTMENT CHECKLISTS DOWNWARDS (SUPERVISOR PATTERN) */}
        {activeTab === 'checklists' && (
          <div className="space-y-6">
            {/* Date & Progress Controls Card */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h1 className="font-display text-lg font-bold text-slate-900">
                  Factory Department Checklists
                </h1>
                <p className="text-xs text-slate-500 tabular-nums">
                  {formatReadableDate(auditDate)} · {metrics.evaluatedPoints}/{metrics.totalPoints} points checked · {metrics.completedDepts}/{metrics.totalDepts} departments submitted
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-slate-500 shrink-0" />
                <input
                  type="date"
                  value={auditDate}
                  onChange={(e) => setAuditDate(e.target.value || getTodayDateString())}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 tabular-nums focus:border-amber-600 focus:outline-none"
                />
              </div>
            </section>

            {loading ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                Loading factory department checklists…
              </div>
            ) : (
              /* 7 Departments stacked simply one after another downwards */
              FACTORY_DEPARTMENTS.map((dept) => {
                const sub = submissions[dept.id];
                const items =
                  draftItemsByDept[dept.id] ||
                  buildEmptyDepartmentItems(dept.id, actorUid, actorName);
                const validationErrors = validateDepartmentChecklist(items);
                const checkedCount = items.filter((i) => i.status !== 'pending').length;
                const failCount = items.filter((i) => i.status === 'fail').length;
                const isSubmitted = sub?.status === 'submitted';

                return (
                  <section key={dept.id} className="space-y-3">
                    {/* Clean Section Divider Header */}
                    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200 pb-2 px-1">
                      <div>
                        <h2 className="font-display text-base font-bold text-slate-900">
                          {dept.code}. {dept.name}
                        </h2>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {checkedCount}/5 points checked
                          {failCount > 0 ? ` · ${failCount} failed` : ''}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          isSubmitted ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {isSubmitted
                          ? `Submitted · ${formatTimestamp(sub.submittedAtIso)}`
                          : 'Pending submission'}
                      </span>
                    </div>

                    {/* 5 Checklist Cards in Supervisor Checklist Style */}
                    <div className="space-y-3">
                      {items.map((item) => {
                        const needsReasonOrFailure =
                          item.status === 'fail' || item.status === 'na';
                        const showPassNote = Boolean(
                          expandedPassNotes[item.itemId] || item.remarks
                        );

                        return (
                          <div
                            key={item.itemId}
                            className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5"
                          >
                            {/* Clean Unboxed Kicker + Title */}
                            <div>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                <span className="font-mono font-semibold text-amber-700 tabular-nums">
                                  #{dept.code}.{item.order}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{dept.name}</span>
                                {item.isCriticalFoodSafety && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-semibold text-red-700">
                                      Critical Food Safety
                                    </span>
                                  </>
                                )}
                              </div>
                              <h3 className="mt-1 text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                                {item.title}
                              </h3>
                            </div>

                            {/* 3 Large Easy-to-Tap Buttons: Pass / Fail / N/A */}
                            <div className="grid grid-cols-3 gap-2.5">
                              {(
                                [
                                  {
                                    status: 'pass',
                                    label: 'Pass',
                                    icon: Check,
                                    active:
                                      'border-emerald-600 bg-emerald-600 text-white shadow-xs',
                                    idle: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-emerald-50 hover:border-emerald-200',
                                  },
                                  {
                                    status: 'fail',
                                    label: 'Fail',
                                    icon: X,
                                    active:
                                      'border-red-600 bg-red-600 text-white shadow-xs',
                                    idle: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-red-50 hover:border-red-200',
                                  },
                                  {
                                    status: 'na',
                                    label: 'N/A',
                                    icon: Minus,
                                    active:
                                      'border-slate-600 bg-slate-600 text-white shadow-xs',
                                    idle: 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100',
                                  },
                                ] as {
                                  status: ChecklistStatus;
                                  label: string;
                                  icon: React.FC<{ className?: string }>;
                                  active: string;
                                  idle: string;
                                }[]
                              ).map((btn) => {
                                const Icon = btn.icon;
                                const isActive = item.status === btn.status;
                                return (
                                  <button
                                    key={btn.status}
                                    type="button"
                                    onClick={() =>
                                      handleDepartmentItemChange(dept.id, item.itemId, {
                                        status: btn.status,
                                      })
                                    }
                                    className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold transition-colors ${
                                      isActive ? btn.active : btn.idle
                                    }`}
                                  >
                                    <Icon className="h-4 w-4" />
                                    {btn.label}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Contextual Photo Upload for Pass */}
                            {item.status === 'pass' && (
                              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-slate-700">
                                    Photo Evidence (Optional) · {item.photoEvidences.length} attached
                                  </span>
                                  {!showPassNote && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedPassNotes((prev) => ({
                                          ...prev,
                                          [item.itemId]: true,
                                        }))
                                      }
                                      className="font-semibold text-slate-600 hover:text-slate-900"
                                    >
                                      + Add Note
                                    </button>
                                  )}
                                </div>

                                <MultiPhotoEvidenceEditor
                                  evidences={item.photoEvidences}
                                  maxPhotos={4}
                                  labelPrefix={`${dept.code}.${item.order} Photo`}
                                  compressionOptions={{
                                    maxWidth: 320,
                                    quality: 0.5,
                                    maxBytes: 14000,
                                  }}
                                  onChange={(next) =>
                                    handleDepartmentItemChange(dept.id, item.itemId, {
                                      photoEvidences: next,
                                    })
                                  }
                                />

                                {showPassNote && (
                                  <textarea
                                    rows={2}
                                    value={item.remarks}
                                    onChange={(e) =>
                                      handleDepartmentItemChange(dept.id, item.itemId, {
                                        remarks: e.target.value,
                                      })
                                    }
                                    placeholder="Optional inspection note…"
                                    maxLength={400}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-amber-600 focus:outline-none"
                                  />
                                )}
                              </div>
                            )}

                            {/* Contextual Mandatory Fields for Fail or N/A (matching Supervisor pattern) */}
                            {needsReasonOrFailure && (
                              <div
                                className={`rounded-xl border p-3 space-y-3 ${
                                  item.status === 'fail'
                                    ? 'border-red-200 bg-red-50/50'
                                    : 'border-slate-200 bg-slate-50'
                                }`}
                              >
                                <div>
                                  <label
                                    className={`block text-xs font-semibold mb-1 ${
                                      item.status === 'fail'
                                        ? 'text-red-800'
                                        : 'text-slate-700'
                                    }`}
                                  >
                                    {item.status === 'fail'
                                      ? 'Failure Remarks (Mandatory)'
                                      : 'N/A Reason (Mandatory)'}
                                  </label>
                                  <textarea
                                    rows={2}
                                    value={item.remarks}
                                    onChange={(e) =>
                                      handleDepartmentItemChange(dept.id, item.itemId, {
                                        remarks: e.target.value,
                                      })
                                    }
                                    placeholder={
                                      item.status === 'fail'
                                        ? 'Explain the issue observed…'
                                        : 'State why this checkpoint is Not Applicable…'
                                    }
                                    maxLength={400}
                                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                                  />
                                </div>

                                {item.status === 'fail' && (
                                  <>
                                    <div>
                                      <label className="block text-xs font-semibold text-red-800 mb-1">
                                        Corrective Action Taken / Planned (Mandatory)
                                      </label>
                                      <textarea
                                        rows={2}
                                        value={item.correctiveAction}
                                        onChange={(e) =>
                                          handleDepartmentItemChange(dept.id, item.itemId, {
                                            correctiveAction: e.target.value,
                                          })
                                        }
                                        placeholder="Describe immediate corrective action…"
                                        maxLength={400}
                                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                                      />
                                    </div>

                                    <div className="space-y-1.5">
                                      <span className="block text-xs font-semibold text-red-800">
                                        Photo Evidence (Mandatory for Fail) * · {item.photoEvidences.length} attached
                                      </span>
                                      <MultiPhotoEvidenceEditor
                                        evidences={item.photoEvidences}
                                        maxPhotos={4}
                                        labelPrefix={`${dept.code}.${item.order} Fail Photo`}
                                      compressionOptions={{
                                        maxWidth: 320,
                                        quality: 0.5,
                                        maxBytes: 14000,
                                      }}
                                      onChange={(next) =>
                                        handleDepartmentItemChange(dept.id, item.itemId, {
                                          photoEvidences: next,
                                        })
                                      }
                                    />
                                    </div>

                                    {sub && (
                                      <div className="flex justify-end pt-1">
                                        <button
                                          type="button"
                                          disabled={saving}
                                          onClick={() =>
                                            handleToggleCorrectiveVerified(
                                              dept.id,
                                              item.itemId,
                                              !item.correctiveVerified
                                            )
                                          }
                                          className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors ${
                                            item.correctiveVerified
                                              ? 'bg-emerald-600 text-white'
                                              : 'bg-amber-100 text-amber-900 hover:bg-amber-200'
                                          }`}
                                        >
                                          {item.correctiveVerified
                                            ? `Verified OK (${item.correctiveVerifiedBy || 'Audit Manager'})`
                                            : 'Verify Corrective Action'}
                                        </button>
                                      </div>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>

                    {/* Clean Department Save Row */}
                    <div className="rounded-2xl border border-slate-200 bg-white p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <p
                        className={`text-xs font-medium ${
                          validationErrors.length === 0
                            ? 'text-emerald-700'
                            : 'text-slate-600'
                        }`}
                      >
                        {validationErrors.length === 0
                          ? `All 5 points in ${dept.name} are ready.`
                          : validationErrors[0]}
                      </p>
                      <button
                        type="button"
                        disabled={saving || validationErrors.length > 0}
                        onClick={() => handleSubmitDepartment(dept.id)}
                        className={`min-h-[44px] shrink-0 rounded-xl px-5 text-xs font-semibold text-white transition-colors disabled:opacity-45 ${
                          isSubmitted
                            ? 'bg-emerald-600 hover:bg-emerald-700'
                            : 'bg-amber-700 hover:bg-amber-800'
                        }`}
                      >
                        {saving
                          ? 'Saving…'
                          : isSubmitted
                          ? `Update ${dept.name}`
                          : `Submit ${dept.name}`}
                      </button>
                    </div>
                  </section>
                );
              })
            )}
          </div>
        )}

        {/* TAB 2: AUDIT MANAGER FINAL VERIFICATION */}
        {activeTab === 'verification' && (
          <div className="space-y-5">
            {/* Step 1: 7-Department Completion Check */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-slate-900">
                  1. All 7 Department Checklists ({metrics.completedDepts}/7 Submitted)
                </h2>
                <span
                  className={`text-xs font-semibold ${
                    metrics.completedDepts === 7 ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {metrics.completedDepts === 7
                    ? 'Ready for Final Verification'
                    : `${7 - metrics.completedDepts} Department(s) Pending`}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {FACTORY_DEPARTMENTS.map((dept) => {
                  const sub = submissions[dept.id];
                  const fails = sub?.items.filter((i) => i.status === 'fail').length || 0;
                  return (
                    <div
                      key={dept.id}
                      className={`rounded-xl border p-3 text-xs ${
                        sub
                          ? fails > 0
                            ? 'border-red-200 bg-red-50/40'
                            : 'border-emerald-200 bg-emerald-50/40'
                          : 'border-amber-200 bg-amber-50/40'
                      }`}
                    >
                      <div className="font-bold text-slate-900">
                        {dept.code}. {dept.name}
                      </div>
                      <div className="mt-1 text-slate-600">
                        {sub
                          ? `Submitted · ${5 - fails}/5 non-fail · ${fails} fail`
                          : 'Pending department submission'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step 2: Failed Checkpoints & Corrective Action Verification */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">
                2. Failed Checkpoints &amp; Corrective Actions
              </h2>
              {metrics.unverifiedFailedItems.length === 0 && metrics.failedPoints === 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="h-4 w-4" />
                  Zero failed inspection checkpoints recorded across all submitted departments.
                </div>
              ) : (
                <div className="space-y-3">
                  {FACTORY_DEPARTMENTS.flatMap((dept) => {
                    const sub = submissions[dept.id];
                    if (!sub) return [];
                    return sub.items
                      .filter((it) => it.status === 'fail')
                      .map((it) => (
                        <div
                          key={it.itemId}
                          className={`rounded-xl border p-4 space-y-2 ${
                            it.correctiveVerified
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : 'border-red-300 bg-red-50/50'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-semibold text-slate-600">
                                {dept.name} · #{it.order}
                                {it.isCriticalFoodSafety && (
                                  <span className="ml-2 text-red-700 font-bold">
                                    · Critical Food Safety
                                  </span>
                                )}
                              </p>
                              <h4 className="text-sm font-bold text-slate-900 mt-0.5">
                                {it.title}
                              </h4>
                            </div>

                            <button
                              type="button"
                              disabled={saving}
                              onClick={() =>
                                handleToggleCorrectiveVerified(
                                  dept.id,
                                  it.itemId,
                                  !it.correctiveVerified
                                )
                              }
                              className={`min-h-[38px] rounded-xl px-3 text-xs font-semibold transition-colors disabled:opacity-50 ${
                                it.correctiveVerified
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-red-700 text-white hover:bg-red-800'
                              }`}
                            >
                              {it.correctiveVerified
                                ? 'Verified OK (Reopen)'
                                : 'Verify Corrective Action'}
                            </button>
                          </div>
                          <p className="text-xs text-slate-700">
                            <strong>Failure Remarks:</strong> {it.remarks || '—'}
                          </p>
                          <p className="text-xs text-slate-700">
                            <strong>Corrective Action:</strong> {it.correctiveAction || '—'}
                          </p>
                          {it.correctiveVerified && (
                            <p className="text-[11px] font-semibold text-emerald-700">
                              Verified by {it.correctiveVerifiedBy} at{' '}
                              {formatTimestamp(it.correctiveVerifiedAtIso || '')}
                            </p>
                          )}
                        </div>
                      ));
                  })}
                </div>
              )}
            </div>

            {/* Step 3: Attached Department Photos Gallery */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">
                3. Attached Photographic Evidence ({allDepartmentPhotos.length})
              </h2>
              {allDepartmentPhotos.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No department inspection photos submitted for this date yet.
                </p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                  {allDepartmentPhotos.map(({ deptName, order, title, status, ev }) => (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-slate-200 bg-slate-50 p-2 space-y-1.5"
                    >
                      <img
                        src={ev.photoUrl}
                        alt={title}
                        className="h-28 w-full rounded-lg object-cover border border-slate-200"
                      />
                      <div className="text-[11px] font-bold text-slate-800 truncate">
                        {deptName} #{order}
                      </div>
                      <div className="text-[10px] text-slate-600 line-clamp-2">
                        {ev.remark || title}
                      </div>
                      <span
                        className={`text-[10px] font-bold ${
                          status === 'fail' ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {status.toUpperCase()}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Step 4: Physical Verification, Mandatory Live Selfie & Final Audit Decision */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <h2 className="font-display text-base font-bold text-slate-900">
                4. Physical Verification, Live Selfie &amp; Final Audit Submission
              </h2>

              <FactoryLiveSelfieCard
                auditManagerName={actorName}
                auditManagerEmail={actorEmail}
                auditDate={auditDate}
                selfiePhoto={selfiePhoto}
                selfieCapturedAtIso={selfieCapturedAtIso}
                readOnly={Boolean(finalAudit?.finalSubmitted)}
                onCaptureSelfie={(dataUrl, iso) => {
                  finalFormDirtyRef.current = true;
                  setSelfiePhoto(dataUrl);
                  setSelfieCapturedAtIso(iso);
                }}
              />

              <label className="flex min-h-[50px] items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={Boolean(finalAudit?.finalSubmitted)}
                  checked={physicalConfirmed}
                  onChange={(e) => {
                    finalFormDirtyRef.current = true;
                    setPhysicalConfirmed(e.target.checked);
                  }}
                  className="h-5 w-5 rounded border-slate-300 text-amber-700 focus:ring-amber-600"
                />
                <span className="text-xs sm:text-sm font-semibold text-slate-900">
                  I confirm that I have physically inspected all 7 factory departments, reviewed all photographic evidence, and verified corrective actions.
                </span>
              </label>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Final Audit Manager Remarks (Mandatory) *
                </label>
                <textarea
                  rows={3}
                  disabled={Boolean(finalAudit?.finalSubmitted)}
                  value={finalRemarks}
                  onChange={(e) => {
                    finalFormDirtyRef.current = true;
                    setFinalRemarks(e.target.value);
                  }}
                  placeholder="Enter final factory audit summary, food safety observations, and verification notes…"
                  className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 focus:border-amber-600 focus:outline-none disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-slate-700">
                  Final Audit Decision
                </span>
                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    disabled={
                      Boolean(finalAudit?.finalSubmitted) ||
                      metrics.criticalFailedItems.length > 0
                    }
                    onClick={() => {
                      finalFormDirtyRef.current = true;
                      setFinalResult('APPROVED');
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      finalResult === 'APPROVED'
                        ? 'bg-emerald-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-emerald-50'
                    }`}
                  >
                    <ShieldCheck className="h-4 w-4" />
                    APPROVED
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(finalAudit?.finalSubmitted)}
                    onClick={() => {
                      finalFormDirtyRef.current = true;
                      setFinalResult('REINSPECTION REQUIRED');
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      finalResult === 'REINSPECTION REQUIRED'
                        ? 'bg-amber-600 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-amber-50'
                    }`}
                  >
                    <AlertTriangle className="h-4 w-4" />
                    REINSPECTION REQUIRED
                  </button>

                  <button
                    type="button"
                    disabled={Boolean(finalAudit?.finalSubmitted)}
                    onClick={() => {
                      finalFormDirtyRef.current = true;
                      setFinalResult('REJECTED');
                    }}
                    className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      finalResult === 'REJECTED'
                        ? 'bg-red-700 text-white'
                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-red-50'
                    }`}
                  >
                    <XCircle className="h-4 w-4" />
                    REJECTED
                  </button>
                </div>
                {metrics.criticalFailedItems.length > 0 && (
                  <p className="text-xs font-semibold text-red-700">
                    APPROVED is locked because {metrics.criticalFailedItems.length} critical food safety failure(s) remain unverified.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-500">
                  {finalAudit?.finalSubmitted
                    ? `Finalized on ${formatTimestamp(finalAudit.finalVerifiedAtIso)} by ${finalAudit.auditManagerName}`
                    : 'Requires 7/7 submitted departments, physical confirmation, remarks, and live selfie.'}
                </div>

                {!finalAudit?.finalSubmitted && (
                  <button
                    type="button"
                    disabled={
                      saving ||
                      metrics.completedDepts < 7 ||
                      !physicalConfirmed ||
                      !selfiePhoto ||
                      !finalRemarks.trim()
                    }
                    onClick={handleSubmitFinalAudit}
                    className="min-h-[48px] rounded-xl bg-slate-900 px-6 text-sm font-bold text-white hover:bg-slate-800 transition-colors disabled:opacity-50"
                  >
                    {saving ? 'Submitting…' : 'Submit Final Factory Audit'}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Sticky Bottom Bar matching Supervisor Checklist Pattern */}
      {activeTab === 'checklists' && !embeddedInAdmin && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 p-3.5 backdrop-blur-md pb-safe">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 tabular-nums">
                {metrics.evaluatedPoints}/35 points · {metrics.completedDepts}/7 departments submitted
              </p>
              <p className="text-xs font-semibold text-slate-900 truncate">
                Audit Manager: {actorName}
              </p>
            </div>
            {readyUnsubmittedDepts.length > 0 ? (
              <button
                type="button"
                disabled={saving}
                onClick={handleSubmitAllReady}
                className="min-h-[46px] shrink-0 rounded-xl bg-amber-700 px-5 text-xs sm:text-sm font-semibold text-white shadow-sm hover:bg-amber-800 disabled:opacity-60 transition-colors"
              >
                {saving
                  ? 'Saving…'
                  : `Submit Ready (${readyUnsubmittedDepts.length})`}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('verification');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className="min-h-[46px] shrink-0 rounded-xl bg-slate-900 px-5 text-xs sm:text-sm font-semibold text-white shadow-sm hover:bg-slate-800 transition-colors"
              >
                Final Verification →
              </button>
            )}
          </div>
        </div>
      )}
      <ConfirmActionModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm & Save to Cloud'}
        tone={confirmAction?.tone || 'amber'}
        busy={saving}
        onConfirm={async () => {
          if (!confirmAction) return;
          const fn = confirmAction.run;
          setConfirmAction(null);
          await fn();
        }}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
};
