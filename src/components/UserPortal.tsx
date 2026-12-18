import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  ChevronRight,
  ClipboardList,
  Edit3,
  FileBarChart2,
  Lock,
  LogOut,
  Minus,
  RefreshCw,
  Trash2,
  Unlock,
  WifiOff,
  Wrench,
  Package,
  X,
} from 'lucide-react';
import {
  DEFAULT_APPLIANCES,
  DEFAULT_CONTAINERS,
  EVENING_CHECKLIST_ITEMS,
  MORNING_CHECKLIST_ITEMS,
} from '../data/checklists';
import { useAutoSync } from '../hooks/useAutoSync';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  checkExistingSessionStatus,
  deleteSubmittedSession,
  drainPendingSyncQueue,
  editSubmittedSession,
  fetchLatestOpenIssues,
  loadSupervisorOutletSessionsPage,
  saveChecklistConfig,
  submitInspectionSession,
  subscribeChecklistConfig,
  subscribeOpenIssues,
  subscribeSupervisorOutletSessions,
} from '../services/auditService';
import {
  signOutGoogle,
  subscribeCloudAuth,
} from '../services/firebase';
import { getDraft, saveDraft } from '../services/offlineDb';
import {
  AbsentStaffEntry,
  ApplianceEntry,
  BatchType,
  ChecklistItemEntry,
  ChecklistStatus,
  ConfigListItem,
  ContainerEntry,
  InspectionDraft,
  InspectionSessionRecord,
  Outlet,
  OutletOpenIssues,
  PhotoEvidence,
  SessionSummary,
  SupervisorUser,
} from '../types/audit';
import {
  formatReadableDate,
  getTodayDateString,
  slugifyId,
} from '../utils/imageCompress';
import { AssignedTasksBanner } from './AssignedTasksBanner';
import { ConfirmActionModal } from './ConfirmActionModal';
import { ContainersSubChecklistModal } from './ContainersSubChecklistModal';
import { EquipmentSubChecklistModal } from './EquipmentSubChecklistModal';
import { GuideTourModal } from './GuideTourModal';
import { MorningAttendanceCard } from './MorningAttendanceCard';
import { MultiPhotoEvidenceEditor } from './MultiPhotoEvidenceEditor';
import { PWAInstallButton } from './PWAInstallButton';
import { SelfieVerificationCard } from './SelfieVerificationCard';
import { ShopAuditReportView } from './ShopAuditReportView';

interface UserPortalProps {
  supervisor: SupervisorUser;
  lockedOutlet: Outlet;
  onSignedOut: () => void;
  embeddedInAdmin?: boolean;
}

type UserTab = 'checklist' | 'reports';

export const UserPortal: React.FC<UserPortalProps> = ({
  supervisor,
  lockedOutlet,
  onSignedOut,
  embeddedInAdmin = false,
}) => {
  const isOnline = useOnlineStatus();
  const [activeTab, setActiveTab] = useState<UserTab>('checklist');
  const [inspectionDate, setInspectionDate] = useState<string>(getTodayDateString);
  const [batchType, setBatchType] = useState<BatchType>(() =>
    new Date().getHours() >= 15 ? 'evening' : 'morning'
  );
  const [guideOpen, setGuideOpen] = useState(false);

  // Shared config lists (appliances, containers)
  const [applianceTemplates, setApplianceTemplates] =
    useState<ConfigListItem[]>(DEFAULT_APPLIANCES);
  const [containerTemplates, setContainerTemplates] =
    useState<ConfigListItem[]>(DEFAULT_CONTAINERS);

  // Carried-forward open issues for this locked outlet
  const [openIssues, setOpenIssues] = useState<OutletOpenIssues | null>(null);

  // Scoped submitted sessions (strictly supervisorUid + lockedOutlet.id)
  const [mySessions, setMySessions] = useState<InspectionSessionRecord[]>([]);
  const [sessionsNextToken, setSessionsNextToken] = useState<string | null>(null);
  const [loadingReports, setLoadingReports] = useState(false);
  const [loadingMoreReports, setLoadingMoreReports] = useState(false);
  const [reportDate, setReportDate] = useState<string>(getTodayDateString);

  // Active inspection form state
  const [checklistItems, setChecklistItems] = useState<ChecklistItemEntry[]>([]);
  const [appliances, setAppliances] = useState<ApplianceEntry[]>([]);
  const [containers, setContainers] = useState<ContainerEntry[]>([]);
  const [absentStaff, setAbsentStaff] = useState<AbsentStaffEntry[]>([]);
  const [selfiePhoto, setSelfiePhoto] = useState('');
  const [selfieCapturedAt, setSelfieCapturedAt] = useState('');
  const [supervisorApproved, setSupervisorApproved] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);

  // Modals & submission feedback
  const [equipModalOpen, setEquipModalOpen] = useState(false);
  const [contModalOpen, setContModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitBanner, setSubmitBanner] = useState<{
    type: 'success' | 'offline' | 'error';
    text: string;
  } | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const [duplicateStatus, setDuplicateStatus] = useState<'none' | 'locked' | 'reopened'>('none');

  // Edit / Delete submitted report state
  const [editingSession, setEditingSession] = useState<InspectionSessionRecord | null>(null);
  const [editReason, setEditReason] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<InspectionSessionRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [cloudConnected, setCloudConnected] = useState(false);
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    tone?: 'primary' | 'danger' | 'amber' | 'emerald';
    run: () => Promise<void>;
  } | null>(null);
  const draftDirtyRef = useRef(false);
  const lastSlotKeyRef = useRef('');
  const validationRef = useRef<HTMLDivElement | null>(null);

  const sessionId = `${inspectionDate}__${lockedOutlet.id}__${batchType}`;

  useEffect(() => {
    return subscribeCloudAuth(setCloudConnected);
  }, []);

  const syncUserSessionsAndIssues = useCallback(
    async (forceRefresh = false) => {
      if (navigator.onLine && cloudConnected) {
        await drainPendingSyncQueue().catch(() => 0);
      }
      const [res, latestIssues] = await Promise.all([
        loadSupervisorOutletSessionsPage({
          supervisorUid: supervisor.uid,
          outletId: lockedOutlet.id,
          pageSize: 50,
          forceRefresh,
        }),
        fetchLatestOpenIssues(lockedOutlet.id, forceRefresh),
      ]);
      setMySessions(res.items);
      setSessionsNextToken(res.nextPageToken);
      setOpenIssues(latestIssues);
    },
    [supervisor.uid, lockedOutlet.id, cloudConnected]
  );

  // Subscribe configs, open issues, and supervisor's scoped outlet sessions in real time
  useEffect(() => {
    let active = true;
    const unsubApp = subscribeChecklistConfig('appliances', setApplianceTemplates);
    const unsubCont = subscribeChecklistConfig('containers', setContainerTemplates);
    const unsubIssues = subscribeOpenIssues(lockedOutlet.id, setOpenIssues);
    const unsubSessions = subscribeSupervisorOutletSessions(
      supervisor.uid,
      lockedOutlet.id,
      (rows) => {
        if (active) setMySessions(rows);
      },
      { activeSessionId: sessionId, reportDate }
    );
    return () => {
      active = false;
      unsubApp();
      unsubCont();
      unsubIssues();
      unsubSessions();
    };
  }, [supervisor.uid, lockedOutlet.id, cloudConnected, sessionId, reportDate]);

  // Backup sync for User Portal alongside live Firestore listeners
  useAutoSync({
    enabled: isOnline && cloudConnected,
    topics: ['sessions', 'open_issues', 'manager', 'config'],
    intervalMs: 45000,
    onSync: () => syncUserSessionsAndIssues(false),
  });

  const handleSyncReportDate = async () => {
    setLoadingReports(true);
    try {
      if (navigator.onLine && cloudConnected) {
        await drainPendingSyncQueue().catch(() => 0);
      }
      const res = await loadSupervisorOutletSessionsPage({
        supervisorUid: supervisor.uid,
        outletId: lockedOutlet.id,
        dateFilter: reportDate,
        pageSize: 50,
        forceRefresh: true,
      });
      setMySessions((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        res.items.forEach((s) => map.set(s.id, s));
        return Array.from(map.values()).sort(
          (a, b) =>
            b.inspectionDate.localeCompare(a.inspectionDate) ||
            b.batchType.localeCompare(a.batchType)
        );
      });
    } finally {
      setLoadingReports(false);
    }
  };

  const handleLoadMoreReports = async () => {
    if (!sessionsNextToken || loadingMoreReports) return;
    setLoadingMoreReports(true);
    try {
      const res = await loadSupervisorOutletSessionsPage({
        supervisorUid: supervisor.uid,
        outletId: lockedOutlet.id,
        pageSize: 50,
        pageToken: sessionsNextToken,
      });
      setMySessions((prev) => {
        const map = new Map(prev.map((s) => [s.id, s]));
        res.items.forEach((s) => map.set(s.id, s));
        return Array.from(map.values()).sort(
          (a, b) =>
            b.inspectionDate.localeCompare(a.inspectionDate) ||
            b.batchType.localeCompare(a.batchType)
        );
      });
      setSessionsNextToken(res.nextPageToken);
    } finally {
      setLoadingMoreReports(false);
    }
  };

  // Drain offline sync queue automatically when online & Google Cloud Storage auth active
  useEffect(() => {
    if (isOnline && cloudConnected) {
      drainPendingSyncQueue().catch(console.error);
    }
  }, [isOnline, cloudConnected]);

  // Check if current date + outlet + batch already exists
  const existingSessionForSlot = useMemo(
    () => mySessions.find((s) => s.id === sessionId) || null,
    [mySessions, sessionId]
  );

  useEffect(() => {
    let cancelled = false;
    const check = async () => {
      if (existingSessionForSlot) {
        setDuplicateStatus(existingSessionForSlot.status);
        return;
      }
      const status = await checkExistingSessionStatus(sessionId);
      if (!cancelled) setDuplicateStatus(status);
    };
    check();
    return () => {
      cancelled = true;
    };
  }, [sessionId, existingSessionForSlot]);

  // Initialize / restore draft or reopened / editing session
  useEffect(() => {
    if (editingSession && editingSession.id === sessionId) {
      return;
    }

    const slotKey = `${sessionId}::${existingSessionForSlot?.status || 'none'}`;
    if (lastSlotKeyRef.current === slotKey && draftDirtyRef.current) {
      return;
    }
    lastSlotKeyRef.current = slotKey;

    let active = true;
    setDraftLoaded(false);
    draftDirtyRef.current = false;
    setValidationErrors([]);
    setSubmitBanner(null);

    const templates =
      batchType === 'morning' ? MORNING_CHECKLIST_ITEMS : EVENING_CHECKLIST_ITEMS;

    const load = async () => {
      const draft = await getDraft(sessionId);

      if (!active) return;

      if (draft) {
        draftDirtyRef.current = true;
        setChecklistItems(draft.checklistItems);
        setAppliances(draft.appliances);
        setContainers(draft.containers);
        setAbsentStaff(draft.absentStaff || []);
        setSelfiePhoto(draft.selfiePhoto);
        setSelfieCapturedAt(draft.selfieCapturedAt);
        setSupervisorApproved(draft.supervisorApproved);
        setDraftLoaded(true);
        return;
      }

      if (existingSessionForSlot && existingSessionForSlot.status === 'reopened') {
        setChecklistItems(existingSessionForSlot.checklistItems);
        setAppliances(existingSessionForSlot.appliances);
        setContainers(existingSessionForSlot.containers);
        setAbsentStaff(existingSessionForSlot.absentStaff || []);
        setSelfiePhoto(existingSessionForSlot.selfiePhoto);
        setSelfieCapturedAt(existingSessionForSlot.selfieCapturedAt);
        setSupervisorApproved(existingSessionForSlot.supervisorApproved);
        setDraftLoaded(true);
        return;
      }

      const initialItems: ChecklistItemEntry[] = templates.map((t) => {
        const match = openIssues?.openChecklistItems.find((o) => o.title === t.title);
        return {
          order: t.order,
          title: t.title,
          category: t.category,
          status: 'pending',
          remarks: '',
          photoThumbnail: '',
          photoEvidences: [],
          carriedForwardWarning: Boolean(match),
          carriedForwardNote: match
            ? `${match.reportedDate}: ${match.remarks || 'Failed in previous inspection'}`
            : undefined,
        };
      });

      const initialApps: ApplianceEntry[] = applianceTemplates.map((a) => {
        const match = openIssues?.openAppliances.find((o) => o.name === a.name);
        return {
          id: a.id,
          name: a.name,
          isDefault: a.isDefault,
          status: 'pending',
          remarks: '',
          photoThumbnail: '',
          photoEvidences: [],
          carriedForwardWarning: Boolean(match),
          carriedForwardNote: match
            ? `${match.reportedDate}: ${match.remarks || 'Issue reported previously'}`
            : undefined,
        };
      });

      const initialConts: ContainerEntry[] = containerTemplates.map((c) => {
        const match = openIssues?.openContainers.find((o) => o.name === c.name);
        return {
          id: c.id,
          name: c.name,
          isDefault: c.isDefault,
          status: 'pending',
          remarks: '',
          carriedForwardWarning: Boolean(match),
          carriedForwardNote: match
            ? `${match.reportedDate}: ${match.remarks || 'Failed in previous inspection'}`
            : undefined,
        };
      });

      setChecklistItems(initialItems);
      setAppliances(initialApps);
      setContainers(initialConts);
      setAbsentStaff([]);
      setSelfiePhoto('');
      setSelfieCapturedAt('');
      setSupervisorApproved(false);
      setDraftLoaded(true);
    };

    load();
    return () => {
      active = false;
    };
  }, [
    sessionId,
    batchType,
    existingSessionForSlot?.id,
    existingSessionForSlot?.status,
    applianceTemplates,
    containerTemplates,
    editingSession?.id,
  ]);

  // Dynamically hydrate carried-forward fail warnings whenever openIssues loads/updates
  useEffect(() => {
    if (!openIssues) return;
    setChecklistItems((prev) =>
      prev.map((it) => {
        const match = openIssues.openChecklistItems.find((o) => o.title === it.title);
        if (!match) return it;
        return {
          ...it,
          carriedForwardWarning: true,
          carriedForwardNote: `${match.reportedDate}: ${match.remarks || 'Failed in previous inspection'}`,
        };
      })
    );
    setAppliances((prev) =>
      prev.map((ap) => {
        const match = openIssues.openAppliances.find((o) => o.name === ap.name);
        if (!match) return ap;
        return {
          ...ap,
          carriedForwardWarning: true,
          carriedForwardNote: `${match.reportedDate}: ${match.remarks || 'Issue reported previously'}`,
        };
      })
    );
    setContainers((prev) =>
      prev.map((cn) => {
        const match = openIssues.openContainers.find((o) => o.name === cn.name);
        if (!match) return cn;
        return {
          ...cn,
          carriedForwardWarning: true,
          carriedForwardNote: `${match.reportedDate}: ${match.remarks || 'Failed in previous inspection'}`,
        };
      })
    );
  }, [openIssues]);

  // Persist draft to IndexedDB only after user actually interacts (prevents blank drafts masking openIssues)
  useEffect(() => {
    if (!draftLoaded || duplicateStatus === 'locked' || editingSession) return;
    const hasInteraction =
      draftDirtyRef.current ||
      Boolean(selfiePhoto) ||
      supervisorApproved ||
      absentStaff.length > 0 ||
      checklistItems.some((i) => i.status !== 'pending' || i.remarks.trim() !== '') ||
      appliances.some((a) => a.status !== 'pending' || a.remarks.trim() !== '') ||
      containers.some((c) => c.status !== 'pending' || c.remarks.trim() !== '');
    if (!hasInteraction) return;
    draftDirtyRef.current = true;

    const draft: InspectionDraft = {
      id: sessionId,
      inspectionDate,
      outletId: lockedOutlet.id,
      outletName: lockedOutlet.name,
      batchType,
      supervisorUid: supervisor.uid,
      supervisorName: supervisor.name,
      supervisorEmail: supervisor.email,
      checklistItems,
      appliances,
      containers,
      absentStaff,
      selfiePhoto,
      selfieCapturedAt,
      supervisorApproved,
      lastEditedIso: new Date().toISOString(),
    };
    saveDraft(draft).catch(console.error);
  }, [
    draftLoaded,
    duplicateStatus,
    editingSession,
    sessionId,
    inspectionDate,
    lockedOutlet.id,
    lockedOutlet.name,
    batchType,
    supervisor.uid,
    supervisor.name,
    supervisor.email,
    checklistItems,
    appliances,
    containers,
    absentStaff,
    selfiePhoto,
    selfieCapturedAt,
    supervisorApproved,
  ]);

  // Auto-sync parent Equipment item (#19 morning / #15 evening)
  const syncEquipmentParent = (nextApps: ApplianceEntry[]) => {
    const equipOrder = batchType === 'morning' ? 19 : 15;
    const hasPending = nextApps.some((a) => a.status === 'pending');
    const issues = nextApps.filter(
      (a) => a.status === 'not_working' || a.status === 'maintenance'
    );

    setChecklistItems((prev) =>
      prev.map((item) => {
        if (item.order !== equipOrder) return item;
        if (issues.length > 0) {
          const autoRemark = issues
            .map((i) => `${i.name}: ${i.remarks || i.status}`)
            .join('; ')
            .slice(0, 380);
          return {
            ...item,
            status: 'fail',
            remarks: item.remarks || autoRemark || 'Equipment issue reported in sub-checklist',
          };
        }
        if (!hasPending) {
          return { ...item, status: 'pass', remarks: '' };
        }
        return item;
      })
    );
  };

  // Auto-sync parent Containers item (#21 morning / #16 evening)
  const syncContainersParent = (nextConts: ContainerEntry[]) => {
    const contOrder = batchType === 'morning' ? 21 : 16;
    const hasPending = nextConts.some((c) => c.status === 'pending');
    const fails = nextConts.filter((c) => c.status === 'fail');

    setChecklistItems((prev) =>
      prev.map((item) => {
        if (item.order !== contOrder) return item;
        if (fails.length > 0) {
          const autoRemark = fails
            .map((f) => `${f.name}: ${f.remarks || 'Container violation'}`)
            .join('; ')
            .slice(0, 380);
          return {
            ...item,
            status: 'fail',
            remarks: item.remarks || autoRemark || 'Container check failed in sub-checklist',
          };
        }
        if (!hasPending) {
          return { ...item, status: 'pass', remarks: '' };
        }
        return item;
      })
    );
  };

  // Auto-sync parent Selfie Verification item (#22 morning / #17 evening)
  const syncSelfieParent = (photo: string, approved: boolean) => {
    const selfieOrder = batchType === 'morning' ? 22 : 17;
    setChecklistItems((prev) =>
      prev.map((item) => {
        if (item.order !== selfieOrder) return item;
        if (photo && approved) {
          return { ...item, status: 'pass', remarks: '' };
        }
        return item;
      })
    );
  };

  const updateItem = (order: number, patch: Partial<ChecklistItemEntry>) => {
    setChecklistItems((prev) =>
      prev.map((it) => (it.order === order ? { ...it, ...patch } : it))
    );
  };

  const getItemEvidences = (item: ChecklistItemEntry): PhotoEvidence[] => {
    if (item.photoEvidences && item.photoEvidences.length > 0) {
      return item.photoEvidences;
    }
    if (item.photoThumbnail) {
      return [{ id: 'legacy-1', photoUrl: item.photoThumbnail, remark: '' }];
    }
    return [];
  };

  const handleAddCustomAppliance = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setConfirmAction({
      title: 'Add Appliance & Save to Cloud Storage?',
      description: `Add "${clean}" to the shared Home Appliances checklist configuration in Google Cloud Storage for all outlets.`,
      confirmLabel: 'Add & Save to Cloud',
      tone: 'primary',
      run: async () => {
        const id = `app-custom-${slugifyId(clean)}-${Date.now()}`;
        const nextList: ConfigListItem[] = [
          ...applianceTemplates,
          { id, name: clean, isDefault: false },
        ];
        setApplianceTemplates(nextList);
        saveChecklistConfig('appliances', nextList, supervisor.name, false).catch(
          console.error
        );
        const nextApps: ApplianceEntry[] = [
          ...appliances,
          { id, name: clean, isDefault: false, status: 'pending', remarks: '' },
        ];
        setAppliances(nextApps);
        syncEquipmentParent(nextApps);
      },
    });
  };

  const handleRemoveAppliance = (id: string) => {
    if (applianceTemplates.length <= 1) return;
    const target = applianceTemplates.find((a) => a.id === id);
    setConfirmAction({
      title: 'Remove Appliance from Cloud Storage Config?',
      description: `Remove "${target?.name || id}" from the shared Home Appliances list in Google Cloud Storage.`,
      confirmLabel: 'Remove & Update Cloud',
      tone: 'danger',
      run: async () => {
        const nextList = applianceTemplates.filter((a) => a.id !== id);
        setApplianceTemplates(nextList);
        saveChecklistConfig('appliances', nextList, supervisor.name, false).catch(
          console.error
        );
        const nextApps = appliances.filter((a) => a.id !== id);
        setAppliances(nextApps);
        syncEquipmentParent(nextApps);
      },
    });
  };

  const handleAddCustomContainer = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setConfirmAction({
      title: 'Add Container & Save to Cloud Storage?',
      description: `Add "${clean}" to the shared Food Storage & Containers checklist configuration in Google Cloud Storage.`,
      confirmLabel: 'Add & Save to Cloud',
      tone: 'primary',
      run: async () => {
        const id = `cont-custom-${slugifyId(clean)}-${Date.now()}`;
        const nextList: ConfigListItem[] = [
          ...containerTemplates,
          { id, name: clean, isDefault: false },
        ];
        setContainerTemplates(nextList);
        saveChecklistConfig('containers', nextList, supervisor.name, false).catch(
          console.error
        );
        const nextConts: ContainerEntry[] = [
          ...containers,
          { id, name: clean, isDefault: false, status: 'pending', remarks: '' },
        ];
        setContainers(nextConts);
        syncContainersParent(nextConts);
      },
    });
  };

  const handleRemoveContainer = (id: string) => {
    if (containerTemplates.length <= 1) return;
    const target = containerTemplates.find((c) => c.id === id);
    setConfirmAction({
      title: 'Remove Container from Cloud Storage Config?',
      description: `Remove "${target?.name || id}" from the shared Food Storage & Containers list in Google Cloud Storage.`,
      confirmLabel: 'Remove & Update Cloud',
      tone: 'danger',
      run: async () => {
        const nextList = containerTemplates.filter((c) => c.id !== id);
        setContainerTemplates(nextList);
        saveChecklistConfig('containers', nextList, supervisor.name, false).catch(
          console.error
        );
        const nextConts = containers.filter((c) => c.id !== id);
        setContainers(nextConts);
        syncContainersParent(nextConts);
      },
    });
  };

  // Validate before Submit & Lock (or Save Edited Report)
  const validateForSubmit = (isEditing = false): string[] => {
    const errors: string[] = [];
    if (!supervisor.name.trim()) {
      errors.push('Supervisor name is missing.');
    }
    if (!isEditing && duplicateStatus === 'locked') {
      errors.push(
        'A locked inspection already exists for this outlet, date, and batch.'
      );
    }
    if (isEditing && editReason.trim().length < 3) {
      errors.push('Please enter an Edit Reason (minimum 3 characters) to record in Edit History.');
    }

    const pendingItems = checklistItems.filter((i) => i.status === 'pending');
    if (pendingItems.length > 0) {
      errors.push(
        `${pendingItems.length} checklist item(s) still Pending (e.g., #${pendingItems[0].order}).`
      );
    }

    const failNoRemarks = checklistItems.filter(
      (i) => i.status === 'fail' && !i.remarks.trim()
    );
    if (failNoRemarks.length > 0) {
      errors.push(
        `Fail item(s) require remarks (#${failNoRemarks.map((i) => i.order).join(', #')}).`
      );
    }

    const naNoReason = checklistItems.filter(
      (i) => i.status === 'na' && !i.remarks.trim()
    );
    if (naNoReason.length > 0) {
      errors.push(
        `N/A item(s) require a reason (#${naNoReason.map((i) => i.order).join(', #')}).`
      );
    }

    const pendingApps = appliances.filter((a) => a.status === 'pending');
    if (pendingApps.length > 0) {
      errors.push(
        `${pendingApps.length} appliance(s) in Home Appliances sub-checklist are unchecked.`
      );
    }

    const issueAppsNoRemarks = appliances.filter(
      (a) =>
        (a.status === 'not_working' || a.status === 'maintenance') &&
        !a.remarks.trim()
    );
    if (issueAppsNoRemarks.length > 0) {
      errors.push(
        `Appliance issue(s) missing remarks: ${issueAppsNoRemarks.map((a) => a.name).join(', ')}.`
      );
    }

    const pendingConts = containers.filter((c) => c.status === 'pending');
    if (pendingConts.length > 0) {
      errors.push(
        `${pendingConts.length} container(s) in Food Storage sub-checklist are unchecked.`
      );
    }

    const failContsNoRemarks = containers.filter(
      (c) => c.status === 'fail' && !c.remarks.trim()
    );
    if (failContsNoRemarks.length > 0) {
      errors.push(
        `Failed container(s) missing remarks: ${failContsNoRemarks.map((c) => c.name).join(', ')}.`
      );
    }

    if (!selfiePhoto || !selfiePhoto.startsWith('data:image/')) {
      errors.push('Supervisor live selfie image is mandatory. Capture your selfie before submitting.');
    }
    if (!supervisorApproved) {
      errors.push('Final Supervisor Approval checkbox must be checked.');
    }

    if (batchType === 'morning') {
      const incompleteAbsent = absentStaff.filter((st) => {
        const hasName = st.absentName.trim().length > 0;
        const idSuffix = st.staffId.replace(/^SRLB/i, '').trim();
        const hasId = idSuffix.length > 0;
        return (hasName && !hasId) || (!hasName && hasId) || (!hasName && !hasId);
      });
      if (incompleteAbsent.length > 0) {
        errors.push(
          'Each added Absent Staff entry must include both Absent Name and Staff ID (SRLB...) — or remove unused empty rows.'
        );
      }
    }

    return errors;
  };

  const startEditingSession = (session: InspectionSessionRecord) => {
    setValidationErrors([]);
    setSubmitBanner(null);
    setInspectionDate(session.inspectionDate);
    setBatchType(session.batchType);
    setChecklistItems(session.checklistItems.map((i) => ({ ...i })));
    setAppliances(session.appliances.map((a) => ({ ...a })));
    setContainers(session.containers.map((c) => ({ ...c })));
    setAbsentStaff((session.absentStaff || []).map((st) => ({ ...st })));
    setSelfiePhoto(session.selfiePhoto);
    setSelfieCapturedAt(session.selfieCapturedAt);
    setSupervisorApproved(session.supervisorApproved);
    setEditingSession(session);
    setEditReason('');
    setDraftLoaded(true);
    setActiveTab('checklist');
  };

  const handleCancelEdit = () => {
    setEditingSession(null);
    setEditReason('');
    setValidationErrors([]);
  };

  const handleConfirmDeleteSession = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteSubmittedSession(deleteTarget);
      setMySessions((prev) => prev.filter((s) => s.id !== deleteTarget.id));
      if (deleteTarget.id === sessionId) {
        setDuplicateStatus('none');
        setEditingSession(null);
      }
      setDeleteTarget(null);
      setSubmitBanner({
        type: 'success',
        text: 'Submitted checklist report has been deleted.',
      });
    } catch (err) {
      setSubmitBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to delete report.',
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const executeSubmitAndLock = async () => {
    const normalizedAbsentStaff: AbsentStaffEntry[] =
      batchType === 'morning'
        ? absentStaff
            .filter((st) => st.absentName.trim())
            .map((st) => {
              const upperId = st.staffId.trim().toUpperCase();
              return {
                id: st.id,
                absentName: st.absentName.trim(),
                staffId: upperId.startsWith('SRLB') ? upperId : `SRLB${upperId}`,
              };
            })
        : [];

    setSubmitting(true);
    setSubmitBanner(null);

    if (editingSession) {
      try {
        const res = await editSubmittedSession({
          previousSession: editingSession,
          nextChecklistItems: checklistItems,
          nextAppliances: appliances,
          nextContainers: containers,
          nextAbsentStaff: normalizedAbsentStaff,
          nextSelfiePhoto: selfiePhoto,
          nextSelfieCapturedAt: selfieCapturedAt,
          editedByName: supervisor.name,
          editedByEmail: supervisor.email,
          editedByRole: 'supervisor',
          reason: editReason.trim(),
        });
        setMySessions((prev) =>
          prev.map((s) => (s.id === res.session.id ? res.session : s))
        );
        setEditingSession(null);
        setEditReason('');
        setDuplicateStatus('locked');
        setReportDate(inspectionDate);
        setSubmitBanner({
          type: res.synced ? 'success' : 'offline',
          text: res.synced
            ? 'Edited report saved to Google Cloud Storage and Edit History updated in Management Tracker.'
            : 'Edited report saved offline. Will auto-sync to Google Cloud Storage when connected.',
        });
      } catch (err) {
        setSubmitBanner({
          type: 'error',
          text: err instanceof Error ? err.message : 'Failed to save edited report.',
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const summary: SessionSummary = {
      totalItems: checklistItems.length,
      passCount: checklistItems.filter((i) => i.status === 'pass').length,
      failCount: checklistItems.filter((i) => i.status === 'fail').length,
      naCount: checklistItems.filter((i) => i.status === 'na').length,
      equipmentTotal: appliances.length,
      equipmentIssuesCount: appliances.filter(
        (a) => a.status === 'not_working' || a.status === 'maintenance'
      ).length,
      containersTotal: containers.length,
      containerFailsCount: containers.filter((c) => c.status === 'fail').length,
    };

    const nowIso = new Date().toISOString();
    const record: InspectionSessionRecord = {
      id: sessionId,
      inspectionDate,
      outletId: lockedOutlet.id,
      outletName: lockedOutlet.name,
      batchType,
      supervisorUid: supervisor.uid,
      supervisorName: supervisor.name,
      supervisorEmail: supervisor.email,
      status: 'locked',
      originalSubmittedAtIso:
        existingSessionForSlot?.originalSubmittedAtIso || nowIso,
      updatedAtIso: nowIso,
      checklistItems,
      appliances,
      containers,
      absentStaff: normalizedAbsentStaff,
      selfiePhoto,
      selfieCapturedAt,
      supervisorApproved: true,
      summary,
      reopenHistory: existingSessionForSlot?.reopenHistory || [],
      editHistory: existingSessionForSlot?.editHistory || [],
    };

    try {
      const res = await submitInspectionSession(record);
      const savedRecord: InspectionSessionRecord = {
        ...record,
        syncStatus: res.synced ? 'synced' : 'pending_sync',
      };
      setMySessions((prev) => {
        const filtered = prev.filter((s) => s.id !== savedRecord.id);
        return [savedRecord, ...filtered].sort(
          (a, b) =>
            b.inspectionDate.localeCompare(a.inspectionDate) ||
            b.batchType.localeCompare(a.batchType)
        );
      });
      setDuplicateStatus('locked');
      setReportDate(inspectionDate);
      setSubmitBanner({
        type: res.synced ? 'success' : 'offline',
        text: res.synced
          ? 'Inspection submitted, locked, and synced to Google Cloud Storage.'
          : res.errorMessage
          ? `Saved offline in IndexedDB (Cloud Storage upload error: ${res.errorMessage}).`
          : 'Saved offline in IndexedDB. Will auto-sync to Google Cloud Storage when connected.',
      });
      if (res.synced) {
        fetchLatestOpenIssues(lockedOutlet.id, true)
          .then(setOpenIssues)
          .catch(() => {});
      }
    } catch (err) {
      setSubmitBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Submission failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitAndLock = () => {
    const isEditing = Boolean(editingSession);
    const errors = validateForSubmit(isEditing);
    setValidationErrors(errors);
    if (errors.length > 0) {
      setTimeout(() => {
        validationRef.current?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }, 60);
      return;
    }

    const batchLabel =
      batchType === 'morning' ? 'Morning Opening' : 'Evening Closing';
    setConfirmAction({
      title: isEditing
        ? 'Overwrite Submitted Report in Cloud Storage?'
        : 'Submit & Lock Inspection to Cloud Storage?',
      description: isEditing
        ? `Save edited ${lockedOutlet.name} (${batchLabel} · ${inspectionDate}) report to Google Cloud Storage and record reason "${editReason.trim()}" in Edit History.`
        : `Lock ${lockedOutlet.name} (${batchLabel} · ${inspectionDate}) and save the inspection report, photos, and live selfie to Google Cloud Storage.`,
      confirmLabel: isEditing ? 'Update Report in Cloud' : 'Lock & Save to Cloud',
      tone: 'primary',
      run: executeSubmitAndLock,
    });
  };

  const completedCount = checklistItems.filter((i) => i.status !== 'pending').length;
  const equipCheckedCount = appliances.filter((a) => a.status !== 'pending').length;
  const equipIssueCount = appliances.filter(
    (a) => a.status === 'not_working' || a.status === 'maintenance'
  ).length;
  const contCheckedCount = containers.filter((c) => c.status !== 'pending').length;
  const contFailCount = containers.filter((c) => c.status === 'fail').length;

  const reportMorning = useMemo(
    () =>
      mySessions.find(
        (s) => s.inspectionDate === reportDate && s.batchType === 'morning'
      ) || null,
    [mySessions, reportDate]
  );

  const reportEvening = useMemo(
    () =>
      mySessions.find(
        (s) => s.inspectionDate === reportDate && s.batchType === 'evening'
      ) || null,
    [mySessions, reportDate]
  );

  const totalOpenReminders =
    (openIssues?.openChecklistItems.length || 0) +
    (openIssues?.openAppliances.length || 0) +
    (openIssues?.openContainers.length || 0);

  const handleSignOut = async () => {
    await signOutGoogle();
    onSignedOut();
  };

  return (
    <div className={embeddedInAdmin ? 'flex flex-col' : 'min-h-screen bg-slate-50 flex flex-col'}>
      {/* Compact Sticky Header — Arctic Blue & White (Strict Outlet Lock: NO Change Shop button) */}
      <header
        className={
          embeddedInAdmin
            ? 'rounded-2xl border border-sky-200 bg-white mb-4 shadow-sm'
            : 'sticky top-0 z-30 border-b border-sky-100 bg-white/95 backdrop-blur-md'
        }
      >
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src="/assets/aistudio/Supervisors_Outlet_Checklist_Badge_5c7b2927.png"
              alt="SRLB Logo"
              className="h-9 w-9 rounded-lg object-contain shrink-0"
            />
            <div className="min-w-0">
              <span className="font-display text-base font-bold text-sky-700 block truncate">
                {lockedOutlet.name}
              </span>
              <span className="text-xs text-slate-500 block truncate">
                {supervisor.name} · Field Supervisor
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
            {!embeddedInAdmin && <PWAInstallButton variant="blue" />}
            <button
              type="button"
              onClick={() => setGuideOpen(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-100"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Guide
            </button>
            {!embeddedInAdmin && (
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className={embeddedInAdmin ? 'w-full space-y-5' : 'mx-auto w-full max-w-5xl flex-1 px-4 py-5 pb-28 sm:px-8 space-y-5'}>
        {/* Segmented Navigation Tabs */}
        <div className="flex items-center gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xs">
          <button
            type="button"
            onClick={() => setActiveTab('checklist')}
            className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors ${
              activeTab === 'checklist'
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="h-4 w-4" />
            Daily Checklist
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('reports');
              void syncUserSessionsAndIssues(true);
            }}
            className={`flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors ${
              activeTab === 'reports'
                ? 'bg-sky-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileBarChart2 className="h-4 w-4" />
            My Outlet Reports ({mySessions.length})
          </button>
        </div>

        {/* Management Assigned Work Tasks for this Outlet */}
        <AssignedTasksBanner
          portal="outlet"
          scopeId={lockedOutlet.id}
          actorName={supervisor.name}
          accent="sky"
        />

        {activeTab === 'checklist' ? (
          <>
            {/* Date & Batch Controls */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h1 className="font-display text-lg font-bold text-slate-900">
                    {batchType === 'morning'
                      ? 'Morning Opening Checklist'
                      : 'Evening Closing Checklist'}
                  </h1>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {batchType === 'morning'
                      ? '11:00 AM – 2:00 PM · 22 Items'
                      : '7:00 PM – Up to Closing · 17 Items'}
                    {' · '}
                    {completedCount}/{checklistItems.length} completed
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <label className="text-xs font-semibold text-slate-600">
                    Date
                  </label>
                  <input
                    type="date"
                    value={inspectionDate}
                    onChange={(e) => setInspectionDate(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 tabular-nums focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setBatchType('morning')}
                  className={`min-h-[44px] rounded-lg px-3 text-xs sm:text-sm font-semibold transition-colors ${
                    batchType === 'morning'
                      ? 'bg-white text-sky-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Morning Opening (22)
                </button>
                <button
                  type="button"
                  onClick={() => setBatchType('evening')}
                  className={`min-h-[44px] rounded-lg px-3 text-xs sm:text-sm font-semibold transition-colors ${
                    batchType === 'evening'
                      ? 'bg-white text-sky-700 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Evening Closing (17)
                </button>
              </div>
            </section>

            {/* Carried-Forward Next-Day Fail Reminders Banner */}
            {totalOpenReminders > 0 && (duplicateStatus !== 'locked' || editingSession) && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-2">
                <div className="flex items-center gap-2 font-bold text-amber-900">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
                  <span>
                    Next-Day Fail Reminders ({totalOpenReminders} unresolved from previous inspections)
                  </span>
                </div>
                <ul className="list-disc pl-5 text-xs space-y-1 text-amber-900">
                  {openIssues?.openChecklistItems.map((it, idx) => (
                    <li key={`c-${idx}`}>
                      <strong>{it.title}</strong> ({it.batchType === 'morning' ? 'Morning' : 'Evening'} · {it.reportedDate}): {it.remarks || 'Failed previously'}
                    </li>
                  ))}
                  {openIssues?.openAppliances.map((ap, idx) => (
                    <li key={`a-${idx}`}>
                      <strong>{ap.name}</strong> ({ap.reportedDate}): {ap.remarks || 'Equipment issue'}
                    </li>
                  ))}
                  {openIssues?.openContainers.map((cn, idx) => (
                    <li key={`cn-${idx}`}>
                      <strong>{cn.name} Container</strong> ({cn.reportedDate}): {cn.remarks || 'Container violation'}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Submission Feedback */}
            {submitBanner && (
              <div
                className={`rounded-2xl border p-4 text-sm font-medium ${
                  submitBanner.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                    : submitBanner.type === 'offline'
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-red-200 bg-red-50 text-red-900'
                }`}
              >
                {submitBanner.text}
              </div>
            )}

            {/* Active Edit Mode Banner */}
            {editingSession && (
              <div className="rounded-2xl border border-sky-300 bg-sky-50 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-bold text-sky-950">
                    <Edit3 className="h-4 w-4 text-sky-700" />
                    Editing Submitted Report ({editingSession.batchType === 'morning' ? 'Morning Opening' : 'Evening Closing'} · {editingSession.inspectionDate})
                  </div>
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel Edit
                  </button>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-sky-900 mb-1">
                    Reason for Editing (Required · Tracked in Edit History)
                  </label>
                  <input
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g., Corrected item #4 remarks or updated appliance status"
                    maxLength={200}
                    className="w-full min-h-[42px] rounded-xl border border-sky-200 bg-white px-3 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>
            )}

            {/* Reopened Notice */}
            {duplicateStatus === 'reopened' && existingSessionForSlot && !editingSession && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 space-y-1">
                <div className="flex items-center gap-2 font-bold">
                  <Unlock className="h-4 w-4 text-amber-700" />
                  Session Reopened by Management
                </div>
                {existingSessionForSlot.reopenHistory.length > 0 && (
                  <p className="text-xs">
                    Reopened by{' '}
                    <strong>
                      {
                        existingSessionForSlot.reopenHistory[
                          existingSessionForSlot.reopenHistory.length - 1
                        ].reopenedBy
                      }
                    </strong>
                    :{' '}
                    {
                      existingSessionForSlot.reopenHistory[
                        existingSessionForSlot.reopenHistory.length - 1
                      ].reason
                    }
                  </p>
                )}
              </div>
            )}

            {/* Locked Gate (with Edit & Delete options) */}
            {duplicateStatus === 'locked' && !editingSession ? (
              <div className="rounded-2xl border border-sky-200 bg-white p-6 text-center space-y-4">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                  <Lock className="h-6 w-6" />
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-slate-900">
                    Inspection Submitted for {formatReadableDate(inspectionDate)}
                  </h2>
                  <p className="mt-1 text-sm text-slate-600">
                    {lockedOutlet.name} ·{' '}
                    {batchType === 'morning' ? 'Morning Opening' : 'Evening Closing'} has been submitted. You can view, edit (tracked in Edit History), or delete this report.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setReportDate(inspectionDate);
                      setActiveTab('reports');
                    }}
                    className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-sky-600 px-5 text-sm font-semibold text-white hover:bg-sky-700"
                  >
                    <FileBarChart2 className="h-4 w-4" />
                    View Report
                  </button>
                  {existingSessionForSlot && (
                    <>
                      <button
                        type="button"
                        onClick={() => startEditingSession(existingSessionForSlot)}
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-sky-200 bg-sky-50 px-5 text-sm font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        <Edit3 className="h-4 w-4" />
                        Edit Report
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(existingSessionForSlot)}
                        className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-5 text-sm font-semibold text-red-700 hover:bg-red-100"
                      >
                        <Trash2 className="h-4 w-4" />
                        Delete
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              /* Morning Attendance + Checklist Items List */
              <div className="space-y-3">
                {batchType === 'morning' && (
                  <MorningAttendanceCard
                    entries={absentStaff}
                    onChange={setAbsentStaff}
                  />
                )}

                {checklistItems.map((item) => {
                  const template = (
                    batchType === 'morning'
                      ? MORNING_CHECKLIST_ITEMS
                      : EVENING_CHECKLIST_ITEMS
                  ).find((t) => t.order === item.order);

                  const needsRemarks = item.status === 'fail' || item.status === 'na';

                  return (
                    <div
                      key={item.order}
                      className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-3.5"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-semibold text-sky-700 tabular-nums">
                              #{String(item.order).padStart(2, '0')}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{item.category}</span>
                          </div>
                          <h3 className="mt-1 text-sm sm:text-base font-semibold text-slate-900 leading-snug">
                            {item.title}
                          </h3>
                        </div>
                      </div>

                      {item.carriedForwardWarning && (
                        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                          <span>
                            <strong>Carried-Forward Reminder:</strong>{' '}
                            {item.carriedForwardNote || 'Failed in a previous inspection'}
                          </span>
                        </div>
                      )}

                      {/* Sub-Checklist Triggers */}
                      {template?.hasEquipmentSub && (
                        <button
                          type="button"
                          onClick={() => setEquipModalOpen(true)}
                          className="flex w-full min-h-[52px] items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-left hover:bg-sky-100/80 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Wrench className="h-5 w-5 shrink-0 text-sky-700" />
                            <div>
                              <p className="text-xs sm:text-sm font-semibold text-sky-950">
                                Open Home Appliances &amp; Machineries Sub-Checklist
                              </p>
                              <p className="text-xs text-sky-800 tabular-nums">
                                {equipCheckedCount}/{appliances.length} evaluated ·{' '}
                                {equipIssueCount} {equipIssueCount === 1 ? 'issue' : 'issues'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="h-5 w-5 shrink-0 text-sky-700" />
                        </button>
                      )}

                      {template?.hasContainerSub && (
                        <button
                          type="button"
                          onClick={() => setContModalOpen(true)}
                          className="flex w-full min-h-[52px] items-center justify-between gap-3 rounded-xl border border-sky-200 bg-sky-50/70 px-4 py-3 text-left hover:bg-sky-100/80 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <Package className="h-5 w-5 shrink-0 text-sky-700" />
                            <div>
                              <p className="text-xs sm:text-sm font-semibold text-sky-950">
                                Open Food Storage &amp; Containers Sub-Checklist
                              </p>
                              <p className="text-xs text-sky-800 tabular-nums">
                                {contCheckedCount}/{containers.length} checked ·{' '}
                                {contFailCount} {contFailCount === 1 ? 'fail' : 'fails'}
                              </p>
                            </div>
                          </div>
                          <ChevronRight className="h-5 w-5 shrink-0 text-sky-700" />
                        </button>
                      )}

                      {template?.hasSelfieVerification && (
                        <SelfieVerificationCard
                          supervisorName={supervisor.name}
                          outletName={lockedOutlet.name}
                          inspectionDate={inspectionDate}
                          batchType={batchType}
                          selfiePhoto={selfiePhoto}
                          selfieCapturedAt={selfieCapturedAt}
                          supervisorApproved={supervisorApproved}
                          onCaptureSelfie={(photo, ts) => {
                            setSelfiePhoto(photo);
                            setSelfieCapturedAt(ts);
                            syncSelfieParent(photo, supervisorApproved);
                          }}
                          onToggleApproval={(approved) => {
                            setSupervisorApproved(approved);
                            syncSelfieParent(selfiePhoto, approved);
                          }}
                        />
                      )}

                      {/* Exactly 3 large easy-to-tap status buttons: Pass, Fail, N/A */}
                      {template?.hasSelfieVerification && !selfiePhoto.startsWith('data:image/') && (
                        <p className="text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                          Capture your supervisor selfie above to unlock Pass &amp; submit the report.
                        </p>
                      )}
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
                          const blockedBySelfie =
                            Boolean(template?.hasSelfieVerification) &&
                            !selfiePhoto.startsWith('data:image/') &&
                            btn.status !== 'fail';
                          return (
                            <button
                              key={btn.status}
                              type="button"
                              disabled={blockedBySelfie}
                              onClick={() =>
                                updateItem(item.order, {
                                  status: btn.status,
                                  remarks:
                                    btn.status === 'pass' ? '' : item.remarks,
                                })
                              }
                              className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border text-sm font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                                isActive ? btn.active : btn.idle
                              }`}
                            >
                              <Icon className="h-4 w-4" />
                              {btn.label}
                            </button>
                          );
                        })}
                      </div>

                      {/* Mandatory Remarks / Reason + Multi-Photo Fail Evidence */}
                      {needsRemarks && (
                        <div
                          className={`rounded-xl border p-3 space-y-2.5 ${
                            item.status === 'fail'
                              ? 'border-red-200 bg-red-50/50'
                              : 'border-slate-200 bg-slate-50'
                          }`}
                        >
                          <label
                            className={`block text-xs font-semibold ${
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
                              updateItem(item.order, { remarks: e.target.value })
                            }
                            placeholder={
                              item.status === 'fail'
                                ? 'Explain the issue observed…'
                                : 'State why this item is Not Applicable…'
                            }
                            maxLength={400}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-500 focus:outline-none"
                          />

                          {item.status === 'fail' && (
                            <MultiPhotoEvidenceEditor
                              evidences={getItemEvidences(item)}
                              labelPrefix={`Item #${item.order}`}
                              onChange={(nextEvidences) =>
                                updateItem(item.order, {
                                  photoEvidences: nextEvidences,
                                  photoThumbnail: nextEvidences[0]?.photoUrl || '',
                                })
                              }
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* Validation Error Summary */}
                {validationErrors.length > 0 && (
                  <div
                    ref={validationRef}
                    className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900 space-y-1.5"
                  >
                    <p className="font-bold">
                      Complete these requirements before Submit &amp; Lock:
                    </p>
                    <ul className="list-disc pl-5 text-xs space-y-1">
                      {validationErrors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* Scoped Single-Outlet Reports View (Supervisor's own submissions for lockedOutlet only) */
          <div className="space-y-5">
            <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">
                  My Submitted Reports · {lockedOutlet.name}
                </h2>
                <p className="text-xs text-slate-500">
                  Scoped strictly to your submissions for this outlet.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={reportDate}
                  onChange={(e) => setReportDate(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 tabular-nums"
                />
                <button
                  type="button"
                  disabled={loadingReports}
                  onClick={() => void handleSyncReportDate()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingReports ? 'animate-spin' : ''}`} />
                  Sync Date
                </button>
              </div>
            </div>

            {mySessions.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-500">
                  Recent dates:
                </span>
                {Array.from(new Set(mySessions.map((s) => s.inspectionDate)))
                  .slice(0, 6)
                  .map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      onClick={() => setReportDate(dt)}
                      className={`min-h-[36px] rounded-lg border px-3 text-xs font-semibold tabular-nums transition-colors ${
                        reportDate === dt
                          ? 'border-sky-600 bg-sky-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {dt}
                    </button>
                  ))}
                {sessionsNextToken && (
                  <button
                    type="button"
                    disabled={loadingMoreReports}
                    onClick={() => void handleLoadMoreReports()}
                    className="min-h-[36px] rounded-lg border border-sky-200 bg-sky-50 px-3 text-xs font-semibold text-sky-800 hover:bg-sky-100 disabled:opacity-50"
                  >
                    {loadingMoreReports ? 'Loading…' : 'Load More (next 50)'}
                  </button>
                )}
              </div>
            )}

            <ShopAuditReportView
              outletName={lockedOutlet.name}
              inspectionDate={reportDate}
              morningSession={reportMorning}
              eveningSession={reportEvening}
              theme="blue"
              canEdit
              canDelete
              onEditSession={startEditingSession}
              onDeleteSession={(session) => setDeleteTarget(session)}
            />
          </div>
        )}
      </main>

      {/* Sticky Bottom Submit & Lock / Save Edit Bar */}
      {activeTab === 'checklist' && (duplicateStatus !== 'locked' || Boolean(editingSession)) && (
        <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 p-3.5 backdrop-blur-md pb-safe">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs text-slate-500 tabular-nums">
                {completedCount}/{checklistItems.length} items ·{' '}
                {selfiePhoto.startsWith('data:image/') ? (
                  <span className="font-semibold text-emerald-700">Selfie ready</span>
                ) : (
                  <span className="font-semibold text-red-600">Selfie required</span>
                )}
              </p>
              <p className="text-xs font-semibold text-slate-900 truncate">
                {lockedOutlet.name}
                {editingSession ? ' · Editing Report' : ''}
              </p>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmitAndLock}
              className="min-h-[48px] shrink-0 inline-flex items-center gap-2 rounded-xl bg-sky-600 px-6 text-sm font-semibold text-white shadow-sm hover:bg-sky-700 disabled:opacity-60 transition-colors"
            >
              {editingSession ? <Edit3 className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
              {submitting
                ? 'Saving…'
                : editingSession
                ? 'Save Edited Report'
                : 'Submit & Lock'}
            </button>
          </div>
        </div>
      )}

      {/* Delete Report Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Delete Submitted Checklist?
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
              This will permanently remove the submitted checklist report from your device, Google Cloud Storage, and Management Tracker.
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
                onClick={handleConfirmDeleteSession}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-red-600 px-5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-60"
              >
                <Trash2 className="h-3.5 w-3.5" />
                {deleting ? 'Deleting…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modals */}
      <GuideTourModal isOpen={guideOpen} onClose={() => setGuideOpen(false)} />

      <EquipmentSubChecklistModal
        isOpen={equipModalOpen}
        appliances={appliances}
        onChangeAppliances={(next) => {
          setAppliances(next);
          syncEquipmentParent(next);
        }}
        onAddCustomAppliance={handleAddCustomAppliance}
        onRemoveAppliance={handleRemoveAppliance}
        onClose={() => setEquipModalOpen(false)}
      />

      <ContainersSubChecklistModal
        isOpen={contModalOpen}
        containers={containers}
        onChangeContainers={(next) => {
          setContainers(next);
          syncContainersParent(next);
        }}
        onAddCustomContainer={handleAddCustomContainer}
        onRemoveContainer={handleRemoveContainer}
        onClose={() => setContModalOpen(false)}
      />
      <ConfirmActionModal
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        description={confirmAction?.description || ''}
        confirmLabel={confirmAction?.confirmLabel || 'Confirm & Save to Cloud'}
        tone={confirmAction?.tone || 'primary'}
        busy={submitting}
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
