import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { FACTORY_DEPARTMENTS } from '../data/factoryChecklists';
import {
  FactoryAuditTrailEntry,
  FactoryChecklistItemEntry,
  FactoryDepartmentId,
  FactoryDepartmentSubmission,
  FactoryFinalAuditRecord,
  FactoryFinalAuditResult,
  FactoryUserRole,
  PhotoEvidence,
} from '../types/audit';
import {
  auth,
  db,
  handleFirestoreError,
  isQuotaExceededError,
  isTransientOfflineError,
  OperationType,
  reportQuotaExceeded,
} from './firebase';
import {
  deleteFactoryDraft,
  getAllLocalFactoryAudits,
  getLocalFactoryAudit,
  getLocalFactorySubmissionsByDate,
  saveLocalFactoryAudit,
  saveLocalFactorySubmission,
} from './offlineDb';

function tsToIso(val: unknown, fallback: string): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return fallback;
}

function cleanPhotoEvidences(list?: PhotoEvidence[]): PhotoEvidence[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (ev) =>
        ev &&
        typeof ev.photoUrl === 'string' &&
        ev.photoUrl.startsWith('data:image/')
    )
    .slice(0, 4)
    .map((ev, idx) => ({
      id: String(ev.id || `fac-ph-${idx + 1}`),
      photoUrl: ev.photoUrl,
      remark: String(ev.remark || '').slice(0, 200),
    }));
}

export function buildEmptyDepartmentItems(
  departmentId: FactoryDepartmentId,
  actorUid: string,
  actorName: string
): FactoryChecklistItemEntry[] {
  const tpl = FACTORY_DEPARTMENTS.find((d) => d.id === departmentId);
  if (!tpl) return [];
  const nowIso = new Date().toISOString();
  return tpl.items.map((item) => ({
    itemId: item.id,
    order: item.order,
    departmentId: item.departmentId,
    title: item.title,
    isCriticalFoodSafety: item.isCriticalFoodSafety,
    status: 'pending',
    remarks: '',
    correctiveAction: '',
    correctiveVerified: false,
    photoEvidences: [],
    checkedAtIso: nowIso,
    checkedByUid: actorUid,
    checkedByName: actorName,
  }));
}

function cleanDepartmentItems(
  items: FactoryChecklistItemEntry[]
): FactoryChecklistItemEntry[] {
  return items.slice(0, 5).map((item) => ({
    itemId: String(item.itemId),
    order: Number(item.order),
    departmentId: item.departmentId,
    title: String(item.title),
    isCriticalFoodSafety: Boolean(item.isCriticalFoodSafety),
    status: item.status,
    remarks: String(item.remarks || '').slice(0, 400),
    correctiveAction: String(item.correctiveAction || '').slice(0, 400),
    correctiveVerified: Boolean(item.correctiveVerified),
    ...(item.correctiveVerifiedBy
      ? { correctiveVerifiedBy: String(item.correctiveVerifiedBy).slice(0, 100) }
      : {}),
    ...(item.correctiveVerifiedAtIso
      ? { correctiveVerifiedAtIso: String(item.correctiveVerifiedAtIso).slice(0, 40) }
      : {}),
    photoEvidences: cleanPhotoEvidences(item.photoEvidences),
    checkedAtIso: String(item.checkedAtIso || new Date().toISOString()),
    checkedByUid: String(item.checkedByUid || ''),
    checkedByName: String(item.checkedByName || 'Staff').slice(0, 100),
  }));
}

function mapDocToDeptSubmission(
  id: string,
  data: Record<string, unknown>
): FactoryDepartmentSubmission {
  const submittedIso = String(data.submittedAtIso || new Date().toISOString());
  return {
    id,
    auditDate: String(data.auditDate || ''),
    departmentId: (data.departmentId as FactoryDepartmentId) || 'lassi',
    departmentName: String(data.departmentName || ''),
    status: data.status === 'submitted' ? 'submitted' : 'pending',
    employeeUid: String(data.employeeUid || ''),
    employeeName: String(data.employeeName || ''),
    employeeEmail: String(data.employeeEmail || ''),
    employeeRole: (data.employeeRole as FactoryUserRole) || 'department_staff',
    submittedAtIso: submittedIso,
    updatedAtIso: tsToIso(data.updatedAt, submittedIso),
    items: Array.isArray(data.items)
      ? (data.items as FactoryChecklistItemEntry[])
      : [],
    auditTrail: Array.isArray(data.auditTrail)
      ? (data.auditTrail as FactoryAuditTrailEntry[])
      : [],
    syncStatus: 'synced',
  };
}

function mapDocToFinalAudit(
  id: string,
  data: Record<string, unknown>
): FactoryFinalAuditRecord {
  const verifiedIso = String(data.finalVerifiedAtIso || new Date().toISOString());
  return {
    id,
    auditDate: String(data.auditDate || id),
    finalSubmitted: Boolean(data.finalSubmitted),
    auditResult: (data.auditResult as FactoryFinalAuditResult) || 'PENDING',
    finalAuditRemarks: String(data.finalAuditRemarks || ''),
    physicalVerificationConfirmed: Boolean(data.physicalVerificationConfirmed),
    correctiveActionsVerified: Boolean(data.correctiveActionsVerified),
    criticalSafetyEscalated: Boolean(data.criticalSafetyEscalated),
    auditManagerUid: String(data.auditManagerUid || ''),
    auditManagerName: String(data.auditManagerName || ''),
    auditManagerEmail: String(data.auditManagerEmail || ''),
    selfiePhoto: String(data.selfiePhoto || ''),
    selfieCapturedAtIso: String(data.selfieCapturedAtIso || ''),
    finalVerifiedAtIso: verifiedIso,
    auditTrail: Array.isArray(data.auditTrail)
      ? (data.auditTrail as FactoryAuditTrailEntry[])
      : [],
    syncStatus: 'synced',
  };
}

export function validateDepartmentChecklist(
  items: FactoryChecklistItemEntry[]
): string[] {
  const errors: string[] = [];
  if (items.length !== 5) {
    errors.push('Department checklist must contain exactly 5 inspection points.');
    return errors;
  }

  for (const item of items) {
    if (item.status === 'pending') {
      errors.push(`#${item.order} "${item.title}" is still pending selection.`);
      continue;
    }
    if (item.status === 'na') {
      if (!item.remarks.trim()) {
        errors.push(`#${item.order} (Not Applicable) requires a mandatory reason in Remarks.`);
      }
      continue;
    }
    // Pass: photo evidence is optional; Fail: photo evidence + remarks + corrective action are mandatory
    if (item.status === 'fail') {
      if (!item.photoEvidences || item.photoEvidences.length === 0) {
        errors.push(`#${item.order} (FAIL) requires at least 1 photographic evidence attachment.`);
      }
      if (!item.remarks.trim()) {
        errors.push(`#${item.order} (FAIL) requires mandatory failure remarks.`);
      }
      if (!item.correctiveAction.trim()) {
        errors.push(`#${item.order} (FAIL) requires a mandatory corrective action plan.`);
      }
    }
  }
  return errors;
}

export async function loadFactoryDayData(auditDate: string): Promise<{
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>;
  finalAudit: FactoryFinalAuditRecord | null;
}> {
  const map: Partial<Record<FactoryDepartmentId, FactoryDepartmentSubmission>> = {};
  let finalAudit: FactoryFinalAuditRecord | null = null;

  try {
    const localSubs = await getLocalFactorySubmissionsByDate(auditDate);
    for (const sub of localSubs) {
      map[sub.departmentId] = sub;
    }
    const localFinal = await getLocalFactoryAudit(auditDate);
    if (localFinal) {
      finalAudit = localFinal;
    }
  } catch {
    // Ignore local read failure
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'factory_department_submissions'),
        where('auditDate', '==', auditDate),
        limit(10)
      );
      const snap = await getDocs(q);
      for (const d of snap.docs) {
        const parsed = mapDocToDeptSubmission(d.id, d.data());
        if (map[parsed.departmentId]?.syncStatus === 'pending_sync') {
          continue;
        }
        map[parsed.departmentId] = parsed;
        await saveLocalFactorySubmission(parsed);
      }

      if (finalAudit?.syncStatus !== 'pending_sync') {
        const finalSnap = await getDoc(doc(db, 'factory_audits', auditDate));
        if (finalSnap.exists()) {
          finalAudit = mapDocToFinalAudit(finalSnap.id, finalSnap.data());
          await saveLocalFactoryAudit(finalAudit);
        }
      }
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not refresh factory day data from cloud:', error);
      }
    }
  }

  return {
    submissions: map as Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>,
    finalAudit,
  };
}

export async function listFactoryAuditHistory(
  maxDays = 20
): Promise<FactoryFinalAuditRecord[]> {
  let localRows: FactoryFinalAuditRecord[] = [];
  try {
    localRows = await getAllLocalFactoryAudits();
  } catch {
    localRows = [];
  }

  if (navigator.onLine && auth.currentUser) {
    try {
      const q = query(
        collection(db, 'factory_audits'),
        where('auditDate', '>=', '2024-01-01'),
        limit(Math.min(30, maxDays))
      );
      const snap = await getDocs(q);
      const remote = snap.docs.map((d) => mapDocToFinalAudit(d.id, d.data()));
      for (const rec of remote) {
        await saveLocalFactoryAudit(rec);
      }
      const mergedMap = new Map<string, FactoryFinalAuditRecord>();
      localRows.forEach((r) => mergedMap.set(r.auditDate, r));
      remote.forEach((r) => mergedMap.set(r.auditDate, r));
      return Array.from(mergedMap.values()).sort((a, b) =>
        b.auditDate.localeCompare(a.auditDate)
      );
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
      } else if (!isTransientOfflineError(error)) {
        console.warn('Could not list factory audit history:', error);
      }
    }
  }

  return localRows.sort((a, b) => b.auditDate.localeCompare(a.auditDate));
}

export async function submitFactoryDepartment(params: {
  auditDate: string;
  departmentId: FactoryDepartmentId;
  departmentName: string;
  items: FactoryChecklistItemEntry[];
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeRole: FactoryUserRole;
  existingSubmission?: FactoryDepartmentSubmission;
}): Promise<FactoryDepartmentSubmission> {
  const {
    auditDate,
    departmentId,
    departmentName,
    items,
    employeeUid,
    employeeName,
    employeeEmail,
    employeeRole,
    existingSubmission,
  } = params;

  const validationErrors = validateDepartmentChecklist(items);
  if (validationErrors.length > 0) {
    throw new Error(validationErrors[0]);
  }

  if (!auth.currentUser) {
    throw new Error('Google sign-in is required before submitting department inspections.');
  }

  const docId = `${auditDate}__${departmentId}`;
  const nowIso = new Date().toISOString();
  const cleanItems = cleanDepartmentItems(items);

  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid: auth.currentUser.uid,
    actorName: employeeName.trim() || 'Factory Staff',
    actorEmail: employeeEmail || auth.currentUser.email || '',
    actorRole: employeeRole,
    action: existingSubmission
      ? 'Department Checklist Updated (Immutable Audit Trail)'
      : 'Department Checklist Submitted',
    details: `${cleanItems.filter((i) => i.status === 'pass').length} Pass, ${
      cleanItems.filter((i) => i.status === 'fail').length
    } Fail, ${cleanItems.filter((i) => i.status === 'na').length} N/A`,
  };

  const nextSubmission: FactoryDepartmentSubmission = {
    id: docId,
    auditDate,
    departmentId,
    departmentName,
    status: 'submitted',
    employeeUid: existingSubmission?.employeeUid || auth.currentUser.uid || employeeUid,
    employeeName: existingSubmission?.employeeName || employeeName.trim() || 'Factory Staff',
    employeeEmail: existingSubmission?.employeeEmail || employeeEmail || '',
    employeeRole: existingSubmission?.employeeRole || employeeRole,
    submittedAtIso: existingSubmission?.submittedAtIso || nowIso,
    updatedAtIso: nowIso,
    items: cleanItems,
    auditTrail: [...(existingSubmission?.auditTrail || []), trailEntry].slice(-60),
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalFactorySubmission(nextSubmission);
  await deleteFactoryDraft(docId);

  if (navigator.onLine) {
    const path = `factory_department_submissions/${docId}`;
    const docRef = doc(db, 'factory_department_submissions', docId);
    try {
      const existingSnap = await getDoc(docRef);
      if (existingSnap.exists()) {
        await updateDoc(docRef, {
          items: nextSubmission.items,
          auditTrail: nextSubmission.auditTrail,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, {
          id: nextSubmission.id,
          auditDate: nextSubmission.auditDate,
          departmentId: nextSubmission.departmentId,
          departmentName: nextSubmission.departmentName,
          status: 'submitted',
          employeeUid: nextSubmission.employeeUid,
          employeeName: nextSubmission.employeeName,
          employeeEmail: nextSubmission.employeeEmail,
          employeeRole: nextSubmission.employeeRole,
          submittedAtIso: nextSubmission.submittedAtIso,
          updatedAt: serverTimestamp(),
          items: nextSubmission.items,
          auditTrail: nextSubmission.auditTrail,
        });
      }
      await saveLocalFactorySubmission({ ...nextSubmission, syncStatus: 'synced' });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...nextSubmission, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...nextSubmission, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return nextSubmission;
}

export async function verifyDepartmentCorrectiveAction(params: {
  submission: FactoryDepartmentSubmission;
  itemId: string;
  verified: boolean;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: FactoryUserRole;
}): Promise<FactoryDepartmentSubmission> {
  const { submission, itemId, verified, actorUid, actorName, actorEmail, actorRole } =
    params;
  if (!auth.currentUser) {
    throw new Error('Sign in with Google to verify corrective actions.');
  }

  const nowIso = new Date().toISOString();
  const targetItem = submission.items.find((i) => i.itemId === itemId);
  const nextItems = submission.items.map((item) =>
    item.itemId === itemId
      ? {
          ...item,
          correctiveVerified: verified,
          correctiveVerifiedBy: verified ? actorName : undefined,
          correctiveVerifiedAtIso: verified ? nowIso : undefined,
        }
      : item
  );

  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid,
    actorName,
    actorEmail,
    actorRole,
    action: verified
      ? 'Corrective Action Verified by Audit Manager'
      : 'Corrective Action Verification Reopened',
    details: targetItem
      ? `${submission.departmentName} #${targetItem.order}: ${targetItem.title}`
      : itemId,
  };

  const updated: FactoryDepartmentSubmission = {
    ...submission,
    items: cleanDepartmentItems(nextItems),
    updatedAtIso: nowIso,
    auditTrail: [...(submission.auditTrail || []), trailEntry].slice(-60),
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalFactorySubmission(updated);

  if (navigator.onLine) {
    const path = `factory_department_submissions/${submission.id}`;
    try {
      await updateDoc(doc(db, 'factory_department_submissions', submission.id), {
        items: updated.items,
        auditTrail: updated.auditTrail,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...updated, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...updated, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  return updated;
}

export function evaluateCriticalFailures(
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>
): {
  totalSubmittedDepts: number;
  criticalFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }>;
  unverifiedFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }>;
} {
  let totalSubmittedDepts = 0;
  const criticalFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }> = [];
  const unverifiedFailedItems: Array<{
    departmentId: FactoryDepartmentId;
    departmentName: string;
    item: FactoryChecklistItemEntry;
  }> = [];

  for (const dept of FACTORY_DEPARTMENTS) {
    const sub = submissions[dept.id];
    if (!sub || sub.status !== 'submitted') continue;
    totalSubmittedDepts++;
    for (const item of sub.items) {
      if (item.status === 'fail') {
        if (!item.correctiveVerified) {
          unverifiedFailedItems.push({
            departmentId: dept.id,
            departmentName: dept.name,
            item,
          });
        }
        if (item.isCriticalFoodSafety && !item.correctiveVerified) {
          criticalFailedItems.push({
            departmentId: dept.id,
            departmentName: dept.name,
            item,
          });
        }
      }
    }
  }

  return {
    totalSubmittedDepts,
    criticalFailedItems,
    unverifiedFailedItems,
  };
}

export async function submitFactoryFinalAudit(params: {
  auditDate: string;
  auditResult: Exclude<FactoryFinalAuditResult, 'PENDING'>;
  finalAuditRemarks: string;
  physicalVerificationConfirmed: boolean;
  selfiePhoto: string;
  selfieCapturedAtIso: string;
  auditManagerName: string;
  auditManagerEmail: string;
  submissions: Record<FactoryDepartmentId, FactoryDepartmentSubmission | undefined>;
  existingFinalAudit?: FactoryFinalAuditRecord | null;
}): Promise<FactoryFinalAuditRecord> {
  const {
    auditDate,
    auditResult,
    finalAuditRemarks,
    physicalVerificationConfirmed,
    selfiePhoto,
    selfieCapturedAtIso,
    auditManagerName,
    auditManagerEmail,
    submissions,
    existingFinalAudit,
  } = params;

  if (!auth.currentUser) {
    throw new Error('Sign in with Google is required to submit Final Factory Audit.');
  }

  const { totalSubmittedDepts, criticalFailedItems, unverifiedFailedItems } =
    evaluateCriticalFailures(submissions);

  if (totalSubmittedDepts < FACTORY_DEPARTMENTS.length) {
    throw new Error(
      `All 7 departments must be submitted before final Audit Manager verification (${totalSubmittedDepts}/7 completed).`
    );
  }
  if (!physicalVerificationConfirmed) {
    throw new Error('Confirm physical verification of the factory before submitting.');
  }
  if (!selfiePhoto || !selfiePhoto.startsWith('data:image/')) {
    throw new Error('Mandatory live camera selfie verification is required before submission.');
  }
  if (!finalAuditRemarks.trim()) {
    throw new Error('Final Audit Manager remarks are mandatory.');
  }

  const hasUnverifiedCritical = criticalFailedItems.length > 0;
  if (hasUnverifiedCritical && auditResult === 'APPROVED') {
    throw new Error(
      `Critical food safety failure(s) (${criticalFailedItems.length}) remain unverified and escalated. Select REJECTED or REINSPECTION REQUIRED, or verify corrective actions first.`
    );
  }

  const nowIso = new Date().toISOString();
  const trailEntry: FactoryAuditTrailEntry = {
    timestampIso: nowIso,
    actorUid: auth.currentUser.uid,
    actorName: auditManagerName.trim() || 'Audit Manager',
    actorEmail: auditManagerEmail || auth.currentUser.email || '',
    actorRole: 'audit_manager',
    action: existingFinalAudit
      ? `Final Audit Updated -> ${auditResult}`
      : `Final Audit Submitted -> ${auditResult}`,
    details: finalAuditRemarks.trim().slice(0, 200),
  };

  const record: FactoryFinalAuditRecord = {
    id: auditDate,
    auditDate,
    finalSubmitted: true,
    auditResult,
    finalAuditRemarks: finalAuditRemarks.trim().slice(0, 1000),
    physicalVerificationConfirmed: true,
    correctiveActionsVerified: unverifiedFailedItems.length === 0,
    criticalSafetyEscalated: hasUnverifiedCritical,
    auditManagerUid: existingFinalAudit?.auditManagerUid || auth.currentUser.uid,
    auditManagerName: auditManagerName.trim() || 'Audit Manager',
    auditManagerEmail: auditManagerEmail || auth.currentUser.email || '',
    selfiePhoto: existingFinalAudit?.selfiePhoto || selfiePhoto,
    selfieCapturedAtIso: existingFinalAudit?.selfieCapturedAtIso || selfieCapturedAtIso || nowIso,
    finalVerifiedAtIso: nowIso,
    auditTrail: [...(existingFinalAudit?.auditTrail || []), trailEntry].slice(-40),
    syncStatus: navigator.onLine ? 'synced' : 'pending_sync',
  };

  await saveLocalFactoryAudit(record);

  if (navigator.onLine) {
    const path = `factory_audits/${auditDate}`;
    const docRef = doc(db, 'factory_audits', auditDate);
    try {
      const snap = await getDoc(docRef);
      if (snap.exists()) {
        await updateDoc(docRef, {
          auditResult: record.auditResult,
          finalAuditRemarks: record.finalAuditRemarks,
          correctiveActionsVerified: record.correctiveActionsVerified,
          criticalSafetyEscalated: record.criticalSafetyEscalated,
          auditTrail: record.auditTrail,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(docRef, {
          id: record.id,
          auditDate: record.auditDate,
          finalSubmitted: true,
          auditResult: record.auditResult,
          finalAuditRemarks: record.finalAuditRemarks,
          physicalVerificationConfirmed: true,
          correctiveActionsVerified: record.correctiveActionsVerified,
          criticalSafetyEscalated: record.criticalSafetyEscalated,
          auditManagerUid: record.auditManagerUid,
          auditManagerName: record.auditManagerName,
          auditManagerEmail: record.auditManagerEmail,
          selfiePhoto: record.selfiePhoto,
          selfieCapturedAtIso: record.selfieCapturedAtIso,
          finalVerifiedAtIso: record.finalVerifiedAtIso,
          auditTrail: record.auditTrail,
          updatedAt: serverTimestamp(),
        });
      }
      await saveLocalFactoryAudit({ ...record, syncStatus: 'synced' });
    } catch (error) {
      if (isQuotaExceededError(error)) {
        reportQuotaExceeded(true);
        return { ...record, syncStatus: 'pending_sync' };
      }
      if (isTransientOfflineError(error)) {
        return { ...record, syncStatus: 'pending_sync' };
      }
      handleFirestoreError(error, OperationType.WRITE, path);
    }
  }

  return record;
}
