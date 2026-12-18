import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  KeyRound,
  LogOut,
  MessageSquareWarning,
  Plus,
  RefreshCw,
  Store,
  User as UserIcon,
  Wrench,
} from 'lucide-react';
import { PORTAL_LOGIN_CODE } from '../data/checklists';
import { useAutoSync } from '../hooks/useAutoSync';
import { fetchLatestOpenIssues, subscribeOpenIssues } from '../services/auditService';
import {
  ParsedGoogleAuthError,
  parseGoogleAuthError,
  signInWithGoogle,
  signOutGoogle,
  subscribeCloudAuth,
} from '../services/firebase';
import {
  createShopComplaint,
  drainPendingManagerSync,
  loadManagerResolutionsPage,
  loadOutletSessionsForManagerPage,
  loadShopComplaintsPage,
  resolveOutletIssueAsWorkDone,
  resolveShopComplaint,
  subscribeManagerResolutions,
  subscribeOutletSessionsForManager,
  subscribeShopComplaints,
} from '../services/managerService';
import {
  InspectionSessionRecord,
  IssueTargetKind,
  ManagerWorkResolution,
  Outlet,
  OutletOpenIssues,
  PhotoEvidence,
  ShopComplaintRecord,
} from '../types/audit';
import { formatReadableDate, formatTimestamp } from '../utils/imageCompress';
import { AssignedTasksBanner } from './AssignedTasksBanner';
import { ConfirmActionModal } from './ConfirmActionModal';
import { GoogleSignInButton } from './GoogleSignInButton';
import { MultiPhotoEvidenceEditor } from './MultiPhotoEvidenceEditor';
import { OAuthErrorNotice } from './OAuthErrorNotice';

interface ManagerPortalProps {
  firebaseUser: User | null;
  outlets: Outlet[];
  initialOutletId?: string;
  embeddedInAdmin?: boolean;
  adminActorName?: string;
  onBack?: () => void;
}

type ManagerTab = 'crosscheck' | 'complaints';

interface PendingIssueCard {
  key: string;
  kind: IssueTargetKind;
  title: string;
  details: string;
  reportedDate: string;
  sourceLabel: string;
  photos: PhotoEvidence[];
}

interface ManagerSession {
  uid: string;
  email: string;
  managerName: string;
  authenticatedAtIso: string;
}

const COMPLAINT_CATEGORIES = [
  'Equipment & Refrigeration',
  'Plumbing & Electrical',
  'Food Storage & Containers',
  'Hygiene & Pest Control',
  'Supervisor Requirement',
  'General Maintenance',
];

export const ManagerPortal: React.FC<ManagerPortalProps> = ({
  firebaseUser,
  outlets,
  initialOutletId,
  embeddedInAdmin = false,
  adminActorName,
  onBack,
}) => {
  const [selectedOutletId, setSelectedOutletId] = useState<string>(
    () =>
      initialOutletId ||
      sessionStorage.getItem('srlb_manager_outlet_id') ||
      outlets[0]?.id ||
      ''
  );
  const [activeTab, setActiveTab] = useState<ManagerTab>('crosscheck');

  const [managerSession, setManagerSession] = useState<ManagerSession | null>(null);
  const [managerNameInput, setManagerNameInput] = useState('');
  const [loginCodeInput, setLoginCodeInput] = useState('');
  const [parsedAuthError, setParsedAuthError] =
    useState<ParsedGoogleAuthError | null>(null);
  const [offlineStaffMode, setOfflineStaffMode] = useState(false);

  const [openIssues, setOpenIssues] = useState<OutletOpenIssues | null>(null);
  const [dateFilter, setDateFilter] = useState<string>('');
  const [sessions, setSessions] = useState<InspectionSessionRecord[]>([]);
  const [resolutions, setResolutions] = useState<ManagerWorkResolution[]>([]);
  const [complaints, setComplaints] = useState<ShopComplaintRecord[]>([]);
  const [resolutionsNextToken, setResolutionsNextToken] = useState<string | null>(null);
  const [complaintsNextToken, setComplaintsNextToken] = useState<string | null>(null);
  const [loadingMoreResolutions, setLoadingMoreResolutions] = useState(false);
  const [loadingMoreComplaints, setLoadingMoreComplaints] = useState(false);

  // Active inline "Mark Work Done" editor for a failed issue
  const [resolvingKey, setResolvingKey] = useState<string | null>(null);
  const [workDoneNotes, setWorkDoneNotes] = useState('');
  const [workDonePhotos, setWorkDonePhotos] = useState<PhotoEvidence[]>([]);

  // New Shop Complaint form
  const [showNewComplaint, setShowNewComplaint] = useState(false);
  const [cmpTitle, setCmpTitle] = useState('');
  const [cmpCategory, setCmpCategory] = useState(COMPLAINT_CATEGORIES[0]);
  const [cmpRemarks, setCmpRemarks] = useState('');
  const [cmpPhotos, setCmpPhotos] = useState<PhotoEvidence[]>([]);

  // Resolving an open complaint
  const [closingComplaintId, setClosingComplaintId] = useState<string | null>(null);
  const [cmpCloseNotes, setCmpCloseNotes] = useState('');
  const [cmpClosePhotos, setCmpClosePhotos] = useState<PhotoEvidence[]>([]);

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

  useEffect(() => {
    return subscribeCloudAuth(setCloudConnected);
  }, []);

  useEffect(() => {
    if (firebaseUser) {
      setOfflineStaffMode(false);
      setParsedAuthError(null);
      if (managerSession && managerSession.uid !== firebaseUser.uid) {
        setManagerSession(null);
        setLoginCodeInput('');
      }
      if (!managerNameInput.trim()) {
        setManagerNameInput(
          firebaseUser.displayName || firebaseUser.email?.split('@')[0] || ''
        );
      }
      return;
    }
    if (!offlineStaffMode && managerSession) {
      setManagerSession(null);
      setLoginCodeInput('');
    }
  }, [firebaseUser, offlineStaffMode, managerSession, managerNameInput]);

  useEffect(() => {
    if (!selectedOutletId && outlets.length > 0) {
      setSelectedOutletId(outlets[0].id);
    }
  }, [outlets, selectedOutletId]);

  useEffect(() => {
    if (selectedOutletId) {
      sessionStorage.setItem('srlb_manager_outlet_id', selectedOutletId);
    }
  }, [selectedOutletId]);

  const selectedOutlet = useMemo(
    () => outlets.find((o) => o.id === selectedOutletId) || outlets[0],
    [outlets, selectedOutletId]
  );

  const actorName =
    adminActorName ||
    managerSession?.managerName ||
    firebaseUser?.displayName ||
    firebaseUser?.email ||
    'Manager';
  const actorEmail = firebaseUser?.email || managerSession?.email || '';

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3500);
  };

  // Subscribe to carried-forward open issues for selected outlet
  useEffect(() => {
    if (!selectedOutlet?.id || (!embeddedInAdmin && !managerSession)) {
      return;
    }
    return subscribeOpenIssues(selectedOutlet.id, setOpenIssues);
  }, [selectedOutlet?.id, embeddedInAdmin, managerSession, cloudConnected]);

  const refreshOutletWorkspace = useCallback(
    async (forceRefresh = false, silent = false) => {
      if (!selectedOutlet?.id || (!embeddedInAdmin && !managerSession)) {
        return;
      }
      if (!silent) setLoading(true);
      if (!silent) setErrorMsg('');
      try {
        const [sessionsPage, resolutionsPage, complaintsPage, latestIssues] = await Promise.all([
          loadOutletSessionsForManagerPage({
            outletId: selectedOutlet.id,
            dateFilter,
            pageSize: 50,
            forceRefresh,
          }),
          loadManagerResolutionsPage({
            outletId: selectedOutlet.id,
            dateFilter,
            pageSize: 50,
            forceRefresh,
          }),
          loadShopComplaintsPage({
            outletId: selectedOutlet.id,
            dateFilter,
            pageSize: 50,
            forceRefresh,
          }),
          fetchLatestOpenIssues(selectedOutlet.id, forceRefresh),
        ]);
        setSessions(sessionsPage.items);
        setResolutions(resolutionsPage.items);
        setResolutionsNextToken(resolutionsPage.nextPageToken);
        setComplaints(complaintsPage.items);
        setComplaintsNextToken(complaintsPage.nextPageToken);
        setOpenIssues(latestIssues);
      } catch (err) {
        if (!silent) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Could not load outlet maintenance records.'
          );
        }
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [selectedOutlet?.id, dateFilter, embeddedInAdmin, managerSession]
  );

  // Subscribe in real time to outlet sessions, resolutions, and shop complaints
  useEffect(() => {
    if (!selectedOutlet?.id || (!embeddedInAdmin && !managerSession)) {
      return;
    }
    setLoading(true);
    let pendingInitial = 3;
    const doneOne = () => {
      pendingInitial = Math.max(0, pendingInitial - 1);
      if (pendingInitial === 0) setLoading(false);
    };
    let sInit = false;
    let rInit = false;
    let cInit = false;

    const unsubSessions = subscribeOutletSessionsForManager(
      selectedOutlet.id,
      (rows) => {
        setSessions(rows);
        if (!sInit) {
          sInit = true;
          doneOne();
        }
      },
      dateFilter
    );
    const unsubRes = subscribeManagerResolutions(
      selectedOutlet.id,
      (rows) => {
        setResolutions(rows);
        if (!rInit) {
          rInit = true;
          doneOne();
        }
      },
      dateFilter
    );
    const unsubCmp = subscribeShopComplaints(
      selectedOutlet.id,
      (rows) => {
        setComplaints(rows);
        if (!cInit) {
          cInit = true;
          doneOne();
        }
      },
      dateFilter
    );

    return () => {
      unsubSessions();
      unsubRes();
      unsubCmp();
    };
  }, [selectedOutlet?.id, dateFilter, embeddedInAdmin, managerSession, cloudConnected]);

  useAutoSync({
    enabled: Boolean(
      selectedOutlet?.id && (embeddedInAdmin || managerSession) && cloudConnected
    ),
    topics: ['manager', 'open_issues', 'sessions'],
    intervalMs: 45000,
    onSync: async () => {
      await drainPendingManagerSync();
      await refreshOutletWorkspace(false, true);
    },
  });

  const handleLoadMoreResolutions = async () => {
    if (!selectedOutlet?.id || !resolutionsNextToken || loadingMoreResolutions) return;
    setLoadingMoreResolutions(true);
    try {
      const next = await loadManagerResolutionsPage({
        outletId: selectedOutlet.id,
        dateFilter,
        pageSize: 50,
        pageToken: resolutionsNextToken,
      });
      setResolutions((prev) => {
        const map = new Map(prev.map((r) => [r.id, r]));
        next.items.forEach((r) => map.set(r.id, r));
        return Array.from(map.values()).sort((a, b) =>
          b.resolvedAtIso.localeCompare(a.resolvedAtIso)
        );
      });
      setResolutionsNextToken(next.nextPageToken);
    } finally {
      setLoadingMoreResolutions(false);
    }
  };

  const handleLoadMoreComplaints = async () => {
    if (!selectedOutlet?.id || !complaintsNextToken || loadingMoreComplaints) return;
    setLoadingMoreComplaints(true);
    try {
      const next = await loadShopComplaintsPage({
        outletId: selectedOutlet.id,
        dateFilter,
        pageSize: 50,
        pageToken: complaintsNextToken,
      });
      setComplaints((prev) => {
        const map = new Map(prev.map((c) => [c.id, c]));
        next.items.forEach((c) => map.set(c.id, c));
        return Array.from(map.values()).sort((a, b) =>
          b.createdAtIso.localeCompare(a.createdAtIso)
        );
      });
      setComplaintsNextToken(next.nextPageToken);
    } finally {
      setLoadingMoreComplaints(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!selectedOutletId) {
      setErrorMsg('Please select a shop before signing in.');
      return;
    }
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

  const handleUnlockManager = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOutletId) {
      setErrorMsg('Please select a shop before auditing.');
      return;
    }
    if (!firebaseUser && !offlineStaffMode) {
      setErrorMsg('Please sign in with Google or continue with Offline Staff Code.');
      return;
    }
    if (!managerNameInput.trim()) {
      setErrorMsg('Please enter the Manager Name.');
      return;
    }
    if (loginCodeInput.trim() !== PORTAL_LOGIN_CODE) {
      setErrorMsg('Incorrect Manager Login Code. Please verify and try again.');
      return;
    }
    setErrorMsg('');
    setManagerSession({
      uid: firebaseUser?.uid || `local_mgr_${Date.now()}`,
      email: firebaseUser?.email || 'offline-staff@local',
      managerName: managerNameInput.trim(),
      authenticatedAtIso: new Date().toISOString(),
    });
  };

  // Consolidate active unresolved issues by replaying outlet sessions chronologically
  // and merging with carried-forward outlet_open_issues, filtering out any already-resolved fails
  const pendingIssues = useMemo<PendingIssueCard[]>(() => {
    const map = new Map<string, PendingIssueCard>();

    const latestResIsoByKey = new Map<string, string>();
    for (const res of resolutions) {
      if (selectedOutlet?.id && res.outletId !== selectedOutlet.id) continue;
      const k = `${res.issueKind}::${res.issueTitle}`;
      const prev = latestResIsoByKey.get(k);
      if (!prev || res.resolvedAtIso > prev) {
        latestResIsoByKey.set(k, res.resolvedAtIso);
      }
    }

    const collectSessionPhotos = (
      kind: IssueTargetKind,
      title: string
    ): PhotoEvidence[] => {
      for (const s of sessions) {
        if (selectedOutlet?.id && s.outletId !== selectedOutlet.id) continue;
        if (kind === 'checklist') {
          const hit = s.checklistItems.find(
            (i) => i.title === title && i.status === 'fail'
          );
          if (hit) {
            if (hit.photoEvidences && hit.photoEvidences.length > 0) {
              return hit.photoEvidences;
            }
            if (hit.photoThumbnail) {
              return [{ id: 'thumb-1', photoUrl: hit.photoThumbnail, remark: '' }];
            }
          }
        } else if (kind === 'appliance') {
          const hit = s.appliances.find(
            (a) =>
              a.name === title &&
              (a.status === 'not_working' || a.status === 'maintenance')
          );
          if (hit) {
            if (hit.photoEvidences && hit.photoEvidences.length > 0) {
              return hit.photoEvidences;
            }
            if (hit.photoThumbnail) {
              return [{ id: 'thumb-1', photoUrl: hit.photoThumbnail, remark: '' }];
            }
          }
        }
      }
      return [];
    };

    const isSupersededByResolution = (
      key: string,
      reportedDate: string,
      sessionTimestampIso?: string
    ): boolean => {
      const resolvedIso = latestResIsoByKey.get(key);
      if (!resolvedIso) return false;
      if (sessionTimestampIso) {
        return resolvedIso >= sessionTimestampIso;
      }
      return resolvedIso.slice(0, 10) >= reportedDate;
    };

    // Chronological replay (oldest -> newest) so newer passes clear older fails
    const chronologicalSessions = sessions
      .filter((s) => !selectedOutlet?.id || s.outletId === selectedOutlet.id)
      .slice()
      .sort(
        (a, b) =>
          a.inspectionDate.localeCompare(b.inspectionDate) ||
          (a.batchType === 'morning' ? 0 : 1) - (b.batchType === 'morning' ? 0 : 1)
      );

    for (const s of chronologicalSessions) {
      const sessionTs = s.originalSubmittedAtIso || `${s.inspectionDate}T00:00:00Z`;
      s.checklistItems.forEach((i) => {
        const key = `checklist::${i.title}`;
        if (i.status === 'fail') {
          if (!isSupersededByResolution(key, s.inspectionDate, sessionTs)) {
            map.set(key, {
              key,
              kind: 'checklist',
              title: i.title,
              details: i.remarks || `Checklist Fail #${i.order}`,
              reportedDate: s.inspectionDate,
              sourceLabel: `Checklist Fail · ${s.batchType === 'morning' ? 'Morning' : 'Evening'}`,
              photos: collectSessionPhotos('checklist', i.title),
            });
          }
        } else if (i.status === 'pass' || i.status === 'na') {
          map.delete(key);
        }
      });

      s.appliances.forEach((a) => {
        const key = `appliance::${a.name}`;
        if (a.status === 'not_working' || a.status === 'maintenance') {
          if (!isSupersededByResolution(key, s.inspectionDate, sessionTs)) {
            map.set(key, {
              key,
              kind: 'appliance',
              title: a.name,
              details: a.remarks || a.status.replace('_', ' '),
              reportedDate: s.inspectionDate,
              sourceLabel:
                a.status === 'not_working'
                  ? 'Equipment Not Working'
                  : 'Equipment Maintenance',
              photos: collectSessionPhotos('appliance', a.name),
            });
          }
        } else if (a.status === 'working') {
          map.delete(key);
        }
      });

      s.containers.forEach((c) => {
        const key = `container::${c.name}`;
        if (c.status === 'fail') {
          if (!isSupersededByResolution(key, s.inspectionDate, sessionTs)) {
            map.set(key, {
              key,
              kind: 'container',
              title: c.name,
              details: c.remarks || 'Container Fail',
              reportedDate: s.inspectionDate,
              sourceLabel: 'Food Storage Violation',
              photos: [],
            });
          }
        } else if (c.status === 'pass') {
          map.delete(key);
        }
      });
    }

    if (openIssues && (!selectedOutlet?.id || openIssues.outletId === selectedOutlet.id)) {
      openIssues.openChecklistItems.forEach((it) => {
        const key = `checklist::${it.title}`;
        if (!isSupersededByResolution(key, it.reportedDate)) {
          map.set(key, {
            key,
            kind: 'checklist',
            title: it.title,
            details: it.remarks || `Checklist Fail (${it.batchType})`,
            reportedDate: it.reportedDate,
            sourceLabel: `Checklist Fail · ${it.batchType === 'morning' ? 'Morning' : 'Evening'}`,
            photos: collectSessionPhotos('checklist', it.title),
          });
        }
      });

      openIssues.openAppliances.forEach((ap) => {
        const key = `appliance::${ap.name}`;
        if (!isSupersededByResolution(key, ap.reportedDate)) {
          map.set(key, {
            key,
            kind: 'appliance',
            title: ap.name,
            details:
              ap.remarks ||
              (ap.status === 'not_working' ? 'Not Working' : 'Maintenance Required'),
            reportedDate: ap.reportedDate,
            sourceLabel:
              ap.status === 'not_working'
                ? 'Equipment Not Working'
                : 'Equipment Maintenance',
            photos: collectSessionPhotos('appliance', ap.name),
          });
        }
      });

      openIssues.openContainers.forEach((cn) => {
        const key = `container::${cn.name}`;
        if (!isSupersededByResolution(key, cn.reportedDate)) {
          map.set(key, {
            key,
            kind: 'container',
            title: cn.name,
            details: cn.remarks || 'Container / Storage Violation',
            reportedDate: cn.reportedDate,
            sourceLabel: 'Food Storage Violation',
            photos: [],
          });
        }
      });
    }

    return Array.from(map.values()).sort((a, b) =>
      b.reportedDate.localeCompare(a.reportedDate)
    );
  }, [openIssues, sessions, resolutions, selectedOutlet?.id]);

  const executeConfirmWorkDone = async (issue: PendingIssueCard) => {
    if (!selectedOutlet) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const { resolution, updatedSessions } = await resolveOutletIssueAsWorkDone({
        outletId: selectedOutlet.id,
        outletName: selectedOutlet.name,
        issueKind: issue.kind,
        issueTitle: issue.title,
        originalFailDetails: `${issue.title}: ${issue.details}`,
        reportedDate: issue.reportedDate,
        managerNotes: workDoneNotes,
        photoEvidences: workDonePhotos,
        managerName: actorName,
        managerEmail: actorEmail,
        matchingSessions: sessions,
      });

      setResolutions((prev) => [resolution, ...prev]);
      if (updatedSessions.length > 0) {
        setSessions((prev) =>
          prev.map((s) => updatedSessions.find((u) => u.id === s.id) || s)
        );
      }
      // Immediately reflect cleared open issue locally
      setOpenIssues((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          openChecklistItems:
            issue.kind === 'checklist'
              ? prev.openChecklistItems.filter((c) => c.title !== issue.title)
              : prev.openChecklistItems,
          openAppliances:
            issue.kind === 'appliance'
              ? prev.openAppliances.filter((a) => a.name !== issue.title)
              : prev.openAppliances,
          openContainers:
            issue.kind === 'container'
              ? prev.openContainers.filter((c) => c.name !== issue.title)
              : prev.openContainers,
        };
      });
      setResolvingKey(null);
      setWorkDoneNotes('');
      setWorkDonePhotos([]);
      showToast(
        resolution.syncStatus === 'synced'
          ? `Saved to Google Cloud Storage · Work Done -> Pass: ${resolution.workDoneSummary}`
          : `Saved locally on device · Work Done -> Pass: ${resolution.workDoneSummary}`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save Work Done resolution.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmWorkDone = (issue: PendingIssueCard) => {
    if (!selectedOutlet) return;
    setConfirmAction({
      title: 'Confirm Work Done & Update Cloud Storage?',
      description: `Mark "${issue.title}" at ${selectedOutlet.name} as Work Done -> PASS. This saves a resolution record and updates the outlet's open issues and matching inspection sessions in Google Cloud Storage.`,
      confirmLabel: 'Confirm & Save to Cloud',
      tone: 'emerald',
      run: () => executeConfirmWorkDone(issue),
    });
  };

  const executeCreateComplaint = async () => {
    if (!selectedOutlet) return;
    setSaving(true);
    setErrorMsg('');
    try {
      const created = await createShopComplaint({
        outletId: selectedOutlet.id,
        outletName: selectedOutlet.name,
        title: cmpTitle,
        category: cmpCategory,
        remarks: cmpRemarks,
        photoEvidences: cmpPhotos,
        createdByName: actorName,
        createdByEmail: actorEmail,
      });
      setComplaints((prev) => [created, ...prev]);
      setCmpTitle('');
      setCmpRemarks('');
      setCmpPhotos([]);
      setShowNewComplaint(false);
      showToast(
        created.syncStatus === 'synced'
          ? 'Shop complaint saved to Google Cloud Storage.'
          : 'Shop complaint saved locally on device.'
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not log shop complaint.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleCreateComplaint = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOutlet) return;
    setConfirmAction({
      title: 'Save Shop Complaint to Cloud Storage?',
      description: `Log "${cmpTitle.trim()}" (${cmpCategory}) for ${selectedOutlet.name} with ${cmpPhotos.length} attached photo(s) in Google Cloud Storage.`,
      confirmLabel: 'Save Complaint to Cloud',
      tone: 'primary',
      run: executeCreateComplaint,
    });
  };

  const executeResolveComplaint = async (complaint: ShopComplaintRecord) => {
    setSaving(true);
    setErrorMsg('');
    try {
      const updated = await resolveShopComplaint({
        complaint,
        workDoneNotes: cmpCloseNotes,
        workDonePhotos: cmpClosePhotos,
        resolvedByName: actorName,
      });
      setComplaints((prev) =>
        prev.map((c) => (c.id === updated.id ? updated : c))
      );
      setClosingComplaintId(null);
      setCmpCloseNotes('');
      setCmpClosePhotos([]);
      showToast(
        updated.syncStatus === 'synced'
          ? `Complaint "${updated.title}" marked Work Done in Google Cloud Storage.`
          : `Complaint "${updated.title}" marked Work Done locally on device.`
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not close shop complaint.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleResolveComplaint = (complaint: ShopComplaintRecord) => {
    setConfirmAction({
      title: 'Close Complaint as Work Done in Cloud Storage?',
      description: `Update "${complaint.title}" at ${selectedOutlet?.name || complaint.outletName} to WORK DONE and update its complaint record in Google Cloud Storage.`,
      confirmLabel: 'Update & Save to Cloud',
      tone: 'emerald',
      run: () => executeResolveComplaint(complaint),
    });
  };

  // Pre-audit Login Gate (Select Shop + Google Sign-In/Offline Mode + Manager Name + Login Code)
  if (!embeddedInAdmin && !managerSession) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] flex flex-col justify-center px-4 py-10">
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
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100">
              <Wrench className="h-6 w-6" />
            </div>
            <h1 className="font-display text-2xl font-bold text-slate-900">
              Managers Desk Login
            </h1>
            <p className="text-sm text-slate-600">
              Select the outlet you are auditing, verify with your Manager Name and Login Code to cross-check Supervisor Fails and update Shop Complaints.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
              Step 1 · Select Shop Before Auditing
            </label>
            <select
              value={selectedOutletId}
              onChange={(e) => setSelectedOutletId(e.target.value)}
              className="w-full min-h-[48px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-semibold text-slate-900 focus:border-emerald-600 focus:outline-none"
            >
              {outlets.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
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
                disabled={authLoading || !selectedOutletId}
                label={authLoading ? 'Signing in…' : 'Step 2 · Sign in with Google'}
                className="w-full"
              />
              <button
                type="button"
                disabled={!selectedOutletId}
                onClick={() => {
                  setOfflineStaffMode(true);
                  setErrorMsg('');
                }}
                className="w-full min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 transition-colors"
              >
                Continue Offline with Staff Code (Saves on Device)
              </button>
            </div>
          ) : (
            <form onSubmit={handleUnlockManager} className="space-y-4">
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
                      setManagerSession(null);
                      setLoginCodeInput('');
                      setOfflineStaffMode(false);
                      void signOutGoogle();
                    }}
                    className="shrink-0 font-semibold text-emerald-700 hover:underline"
                  >
                    Switch
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950">
                  <div className="min-w-0">
                    <span className="font-semibold block">Offline Staff Mode</span>
                    <span className="text-[11px] text-emerald-800 block">
                      Saves locally on this device; syncs when signed in with Google.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setOfflineStaffMode(false);
                      setErrorMsg('');
                    }}
                    className="shrink-0 font-semibold text-emerald-800 hover:underline"
                  >
                    Use Google
                  </button>
                </div>
              )}

              <div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mb-1.5">
                  <UserIcon className="h-3.5 w-3.5 text-slate-400" />
                  Manager Name *
                </label>
                <input
                  type="text"
                  required
                  value={managerNameInput}
                  onChange={(e) => setManagerNameInput(e.target.value)}
                  placeholder="Enter Manager full name"
                  maxLength={80}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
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
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm tracking-widest text-slate-900 focus:border-emerald-600 focus:outline-none"
                />
              </div>

              {errorMsg && (
                <p className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700">
                  {errorMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={!selectedOutletId}
                className="w-full min-h-[48px] rounded-xl bg-emerald-700 px-4 text-sm font-semibold text-white hover:bg-emerald-800 transition-colors disabled:opacity-60"
              >
                Enter Managers Desk
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const openComplaintsCount = complaints.filter((c) => c.status === 'open').length;

  return (
    <div className={embeddedInAdmin ? 'space-y-5' : 'min-h-screen bg-[#FAF9F6] pb-14'}>
      <header
        className={
          embeddedInAdmin
            ? 'rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3'
            : 'sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur'
        }
      >
        <div
          className={
            embeddedInAdmin
              ? 'flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'
              : 'mx-auto max-w-6xl px-4 py-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between'
          }
        >
          <div className="flex items-center gap-3 min-w-0">
            {onBack && !embeddedInAdmin && (
              <button
                type="button"
                onClick={onBack}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                aria-label="Back"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-700 text-white">
              <Wrench className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-slate-900 truncate">
                Sreeraj Lassi Bar · Managers Desk
              </h1>
              <p className="text-xs text-slate-500 truncate">
                Manager: <strong className="text-slate-700">{actorName}</strong> · Auditing{' '}
                <strong className="text-slate-800">{selectedOutlet?.name}</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Switch Shop Selector */}
            <label className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
              <Store className="h-3.5 w-3.5 text-slate-500" />
              <select
                value={selectedOutletId}
                onChange={(e) => setSelectedOutletId(e.target.value)}
                className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none max-w-[200px]"
                aria-label="Select shop"
              >
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>

            {/* Date Filter */}
            <div className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
              <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0" />
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter manager desk by date"
                className="bg-transparent text-xs font-semibold text-slate-900 focus:outline-none"
              />
              {dateFilter && (
                <button
                  type="button"
                  onClick={() => setDateFilter('')}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline"
                >
                  All
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => refreshOutletWorkspace(true)}
              disabled={loading}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {!embeddedInAdmin && (
              <button
                type="button"
                onClick={() => {
                  setManagerSession(null);
                  setLoginCodeInput('');
                  setOfflineStaffMode(false);
                  setParsedAuthError(null);
                  if (firebaseUser) {
                    void signOutGoogle();
                  }
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </header>

      <main className={embeddedInAdmin ? 'space-y-5' : 'mx-auto max-w-6xl px-4 pt-5 space-y-5'}>
        {errorMsg && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-800 flex items-center justify-between gap-3">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              className="text-red-700 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {toastMsg && (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800">
            {toastMsg}
          </div>
        )}

        {/* Management Assigned Works for Managers */}
        <AssignedTasksBanner
          portal="manager"
          scopeId={selectedOutlet?.id}
          actorName={actorName}
          accent="emerald"
        />

        {/* KPI Strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-2xl border border-red-200 bg-red-50/50 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-red-800">
              Pending Supervisor Fails
            </span>
            <div className="mt-1 text-2xl font-bold text-red-800 tabular-nums">
              {pendingIssues.length}
            </div>
            <span className="text-xs text-red-700">
              Carried forward until marked Work Done
            </span>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
              Work Done & Passed
            </span>
            <div className="mt-1 text-2xl font-bold text-emerald-800 tabular-nums">
              {resolutions.length}
            </div>
            <span className="text-xs text-emerald-700">
              Replicated to outlet records
            </span>
          </div>

          <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
              Open Shop Complaints
            </span>
            <div className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
              {openComplaintsCount}
            </div>
            <span className="text-xs text-amber-800">
              {complaints.length} total logged for this shop
            </span>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('crosscheck')}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors ${
              activeTab === 'crosscheck'
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            Cross-Check Fails & Work Done ({pendingIssues.length})
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('complaints')}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors ${
              activeTab === 'complaints'
                ? 'bg-slate-900 text-white'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <MessageSquareWarning className="h-4 w-4" />
            Shop Complaints & Requirements ({openComplaintsCount} Open)
          </button>
        </div>

        {/* TAB 1: CROSS-CHECK SUPERVISOR FAILS -> WORK DONE */}
        {activeTab === 'crosscheck' && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Active Supervisor Fail Items ({selectedOutlet?.name})
                </h2>
                <p className="text-xs text-slate-500">
                  Verify repairs or corrections physically at the shop and mark items as{' '}
                  <strong>Work Done & Pass</strong>. Completed items clear next-day fail reminders automatically.
                </p>
              </div>

              {pendingIssues.length === 0 ? (
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="h-5 w-5 shrink-0" />
                  All supervisor fails and maintenance issues for {selectedOutlet?.name} are resolved.
                </div>
              ) : (
                <div className="space-y-3">
                  {pendingIssues.map((issue) => {
                    const isEditing = resolvingKey === issue.key;
                    return (
                      <div
                        key={issue.key}
                        className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3"
                      >
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="rounded bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-800">
                                {issue.sourceLabel}
                              </span>
                              <span className="text-[11px] text-slate-500 tabular-nums">
                                Reported: {formatReadableDate(issue.reportedDate)}
                              </span>
                            </div>
                            <h3 className="text-sm font-bold text-slate-900">
                              {issue.title}
                            </h3>
                            <p className="text-xs text-slate-700">
                              <strong>Fail Details:</strong> {issue.details}
                            </p>
                          </div>

                          {!isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setResolvingKey(issue.key);
                                setWorkDoneNotes('');
                                setWorkDonePhotos([]);
                              }}
                              className="min-h-[42px] shrink-0 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800"
                            >
                              Mark Work Done & Pass
                            </button>
                          )}
                        </div>

                        {issue.photos.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {issue.photos.map((ph) => (
                              <div
                                key={ph.id}
                                className="rounded-lg border border-red-200 bg-white p-1.5 text-[10px] text-slate-600 max-w-[110px]"
                              >
                                <img
                                  src={ph.photoUrl}
                                  alt={issue.title}
                                  className="h-16 w-24 rounded object-cover"
                                />
                                {ph.remark && (
                                  <span className="mt-1 block truncate">{ph.remark}</span>
                                )}
                              </div>
                            ))}
                          </div>
                        )}

                        {isEditing && (
                          <div className="rounded-xl border border-emerald-200 bg-white p-4 space-y-3">
                            <div className="rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900">
                              Status update will display as:{' '}
                              <span className="underline">
                                Work done of ({issue.title}: {issue.details})
                              </span>{' '}
                              → PASS
                            </div>

                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Work Done Notes / Completion Remarks
                              </label>
                              <textarea
                                rows={2}
                                value={workDoneNotes}
                                onChange={(e) => setWorkDoneNotes(e.target.value)}
                                placeholder="Describe work completed, parts replaced, or manager verification notes…"
                                className="w-full rounded-xl border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="block text-xs font-semibold text-slate-700 mb-1">
                                Completion Proof Photos (Optional)
                              </label>
                              <MultiPhotoEvidenceEditor
                                evidences={workDonePhotos}
                                maxPhotos={4}
                                labelPrefix="Work Done Photo"
                                onChange={setWorkDonePhotos}
                              />
                            </div>

                            <div className="flex flex-wrap justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setResolvingKey(null)}
                                className="min-h-[40px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleConfirmWorkDone(issue)}
                                className="min-h-[40px] rounded-xl bg-emerald-700 px-5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                              >
                                {saving ? 'Updating…' : 'Confirm Work Done & Mark Pass'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Completed Work Done History */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-base font-bold text-slate-900">
                Completed Work Done Log ({resolutions.length})
              </h2>
              {resolutions.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No Work Done resolutions recorded yet for {selectedOutlet?.name}.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {resolutions.map((res) => (
                    <div
                      key={res.id}
                      className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-bold text-emerald-900">
                          <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                          {res.workDoneSummary} · PASS
                        </span>
                        <span className="text-[11px] text-slate-500 tabular-nums">
                          {formatTimestamp(res.resolvedAtIso)}
                        </span>
                      </div>
                      {res.managerNotes && (
                        <p className="text-slate-700">
                          <strong>Manager Notes:</strong> {res.managerNotes}
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500">
                        Verified by {res.managerName} · Original Report:{' '}
                        {res.reportedDate || 'Recent'}
                      </p>
                      {res.photoEvidences.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {res.photoEvidences.map((ph) => (
                            <img
                              key={ph.id}
                              src={ph.photoUrl}
                              alt={res.issueTitle}
                              className="h-14 w-14 rounded-lg border border-emerald-200 object-cover"
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                  {resolutionsNextToken && (
                    <button
                      type="button"
                      disabled={loadingMoreResolutions}
                      onClick={() => void handleLoadMoreResolutions()}
                      className="w-full min-h-[40px] rounded-xl border border-emerald-200 bg-white text-xs font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-50"
                    >
                      {loadingMoreResolutions
                        ? 'Loading next 50…'
                        : 'Load More Work Done History (next 50)'}
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: SHOP COMPLAINTS & REQUIREMENTS */}
        {activeTab === 'complaints' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  Shop Complaints & Requirements ({selectedOutlet?.name})
                </h2>
                <p className="text-xs text-slate-500">
                  Log shop issues or supervisor requirements with photos, and mark them Work Done when completed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowNewComplaint((v) => !v)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-sky-700 px-4 text-xs font-bold text-white hover:bg-sky-800"
              >
                <Plus className="h-4 w-4" />
                {showNewComplaint ? 'Hide Form' : 'Log New Complaint'}
              </button>
            </div>

            {showNewComplaint && (
              <form
                onSubmit={handleCreateComplaint}
                className="rounded-2xl border border-sky-200 bg-white p-4 sm:p-5 space-y-4"
              >
                <h3 className="text-sm font-bold text-slate-900">
                  New Shop Complaint / Supervisor Requirement
                </h3>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Complaint / Requirement Title *
                    </label>
                    <input
                      type="text"
                      required
                      value={cmpTitle}
                      onChange={(e) => setCmpTitle(e.target.value)}
                      placeholder="e.g. Deep freezer door gasket damaged"
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Category
                    </label>
                    <select
                      value={cmpCategory}
                      onChange={(e) => setCmpCategory(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                    >
                      {COMPLAINT_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Remarks / Requirement Details *
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={cmpRemarks}
                    onChange={(e) => setCmpRemarks(e.target.value)}
                    placeholder="Describe the shop issue, urgency, or supervisor requirement…"
                    className="w-full rounded-xl border border-slate-300 p-3 text-xs text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Attach Photos with Remarks
                  </label>
                  <MultiPhotoEvidenceEditor
                    evidences={cmpPhotos}
                    maxPhotos={5}
                    labelPrefix="Complaint Photo"
                    onChange={setCmpPhotos}
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowNewComplaint(false)}
                    className="min-h-[42px] rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="min-h-[42px] rounded-xl bg-sky-700 px-5 text-xs font-bold text-white hover:bg-sky-800 disabled:opacity-50"
                  >
                    {saving ? 'Saving…' : 'Submit Complaint'}
                  </button>
                </div>
              </form>
            )}

            {complaints.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
                No complaints or pending requirements logged for {selectedOutlet?.name}.
              </div>
            ) : (
              <div className="space-y-3">
                {complaints.map((cmp) => {
                  const isOpen = cmp.status === 'open';
                  const isClosing = closingComplaintId === cmp.id;
                  return (
                    <div
                      key={cmp.id}
                      className={`rounded-2xl border p-4 sm:p-5 space-y-3 ${
                        isOpen
                          ? 'border-amber-200 bg-white'
                          : 'border-emerald-200 bg-emerald-50/40'
                      }`}
                    >
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold ${
                                isOpen
                                  ? 'bg-amber-100 text-amber-900'
                                  : 'bg-emerald-100 text-emerald-800'
                              }`}
                            >
                              {isOpen ? (
                                <AlertCircle className="h-3 w-3" />
                              ) : (
                                <CheckCircle2 className="h-3 w-3" />
                              )}
                              {isOpen ? 'OPEN' : 'WORK DONE'}
                            </span>
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {cmp.category}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums">
                              {formatTimestamp(cmp.createdAtIso)}
                            </span>
                          </div>
                          <h3 className="text-sm sm:text-base font-bold text-slate-900">
                            {cmp.title}
                          </h3>
                          <p className="text-xs text-slate-700">{cmp.remarks}</p>
                          <p className="text-[11px] text-slate-500">
                            Logged by {cmp.createdByName}
                          </p>
                        </div>

                        {isOpen && !isClosing && (
                          <button
                            type="button"
                            onClick={() => {
                              setClosingComplaintId(cmp.id);
                              setCmpCloseNotes('');
                              setCmpClosePhotos([]);
                            }}
                            className="min-h-[40px] shrink-0 rounded-xl bg-emerald-700 px-4 text-xs font-bold text-white hover:bg-emerald-800"
                          >
                            Update to Work Done
                          </button>
                        )}
                      </div>

                      {cmp.photoEvidences.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {cmp.photoEvidences.map((ph) => (
                            <div
                              key={ph.id}
                              className="rounded-lg border border-slate-200 bg-slate-50 p-1.5 text-[10px] text-slate-600 max-w-[110px]"
                            >
                              <img
                                src={ph.photoUrl}
                                alt={cmp.title}
                                className="h-16 w-24 rounded object-cover"
                              />
                              {ph.remark && (
                                <span className="mt-1 block truncate">{ph.remark}</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}

                      {cmp.status === 'work_done' && (
                        <div className="rounded-xl border border-emerald-200 bg-white p-3 text-xs space-y-2">
                          <p className="font-semibold text-emerald-900">
                            Work Done Resolution: {cmp.workDoneNotes}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Closed by {cmp.resolvedByName} at{' '}
                            {formatTimestamp(cmp.resolvedAtIso || '')}
                          </p>
                          {cmp.workDonePhotos.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                              {cmp.workDonePhotos.map((ph) => (
                                <img
                                  key={ph.id}
                                  src={ph.photoUrl}
                                  alt="Work done proof"
                                  className="h-14 w-14 rounded-lg border border-emerald-200 object-cover"
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {isClosing && (
                        <div className="rounded-xl border border-emerald-200 bg-slate-50 p-4 space-y-3">
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Work Done Details (Mandatory) *
                            </label>
                            <textarea
                              rows={2}
                              value={cmpCloseNotes}
                              onChange={(e) => setCmpCloseNotes(e.target.value)}
                              placeholder="Describe work completed to resolve this complaint…"
                              className="w-full rounded-xl border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-emerald-500 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-slate-700 mb-1">
                              Completion Proof Photos
                            </label>
                            <MultiPhotoEvidenceEditor
                              evidences={cmpClosePhotos}
                              maxPhotos={4}
                              labelPrefix="Resolution Photo"
                              onChange={setCmpClosePhotos}
                            />
                          </div>
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setClosingComplaintId(null)}
                              className="min-h-[38px] rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleResolveComplaint(cmp)}
                              className="min-h-[38px] rounded-xl bg-emerald-700 px-5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {saving ? 'Saving…' : 'Mark Work Done'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {complaintsNextToken && (
                  <button
                    type="button"
                    disabled={loadingMoreComplaints}
                    onClick={() => void handleLoadMoreComplaints()}
                    className="w-full min-h-[42px] rounded-xl border border-sky-200 bg-white text-xs font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50"
                  >
                    {loadingMoreComplaints
                      ? 'Loading next 50…'
                      : 'Load More Shop Complaints (next 50)'}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </main>
      <ConfirmActionModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm & Save to Cloud'}
        tone={confirmAction?.tone || 'emerald'}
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
