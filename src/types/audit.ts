export type AppPortalMode = 'role_select' | 'user' | 'admin';

export type BatchType = 'morning' | 'evening';

export type ChecklistStatus = 'pending' | 'pass' | 'fail' | 'na';

export type ApplianceStatus =
  | 'pending'
  | 'working'
  | 'not_working'
  | 'maintenance'
  | 'not_available';

export type ContainerStatus = 'pending' | 'pass' | 'fail';

export interface Outlet {
  id: string;
  number: number;
  name: string;
  shortName: string;
  isDefault: boolean;
  createdBy: string;
  createdAtIso?: string;
}

export interface ConfigListItem {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface ChecklistItemTemplate {
  order: number;
  title: string;
  category: string;
  hasEquipmentSub?: boolean;
  hasContainerSub?: boolean;
  hasSelfieVerification?: boolean;
}

export interface PhotoEvidence {
  id: string;
  photoUrl: string;
  remark: string;
}

export interface AbsentStaffEntry {
  id: string;
  absentName: string;
  staffId: string;
}

export interface ChecklistItemEntry {
  order: number;
  title: string;
  category: string;
  status: ChecklistStatus;
  remarks: string;
  photoThumbnail?: string;
  photoEvidences?: PhotoEvidence[];
  carriedForwardWarning?: boolean;
  carriedForwardNote?: string;
}

export interface ApplianceEntry {
  id: string;
  name: string;
  isDefault: boolean;
  status: ApplianceStatus;
  remarks: string;
  photoThumbnail?: string;
  photoEvidences?: PhotoEvidence[];
  carriedForwardWarning?: boolean;
  carriedForwardNote?: string;
}

export interface ContainerEntry {
  id: string;
  name: string;
  isDefault: boolean;
  status: ContainerStatus;
  remarks: string;
  carriedForwardWarning?: boolean;
  carriedForwardNote?: string;
}

export interface ReopenRecord {
  reopenedBy: string;
  reason: string;
  reopenedAtIso: string;
  previousSubmittedAtIso: string;
}

export interface EditHistoryEntry {
  editedAtIso: string;
  editedByName: string;
  editedByEmail: string;
  editedByRole: 'supervisor' | 'admin';
  reason: string;
  changesSummary: string[];
}

export interface SessionSummary {
  totalItems: number;
  passCount: number;
  failCount: number;
  naCount: number;
  equipmentTotal: number;
  equipmentIssuesCount: number;
  containersTotal: number;
  containerFailsCount: number;
}

export interface InspectionSessionRecord {
  id: string;
  inspectionDate: string;
  outletId: string;
  outletName: string;
  batchType: BatchType;
  supervisorUid: string;
  supervisorName: string;
  supervisorEmail: string;
  status: 'locked' | 'reopened';
  originalSubmittedAtIso: string;
  updatedAtIso: string;
  checklistItems: ChecklistItemEntry[];
  appliances: ApplianceEntry[];
  containers: ContainerEntry[];
  absentStaff?: AbsentStaffEntry[];
  selfiePhoto: string;
  selfieCapturedAt: string;
  supervisorApproved: boolean;
  summary: SessionSummary;
  reopenHistory: ReopenRecord[];
  editHistory: EditHistoryEntry[];
  syncStatus?: 'synced' | 'pending_sync';
}

export interface InspectionDraft {
  id: string;
  inspectionDate: string;
  outletId: string;
  outletName: string;
  batchType: BatchType;
  supervisorUid: string;
  supervisorName: string;
  supervisorEmail: string;
  checklistItems: ChecklistItemEntry[];
  appliances: ApplianceEntry[];
  containers: ContainerEntry[];
  absentStaff?: AbsentStaffEntry[];
  selfiePhoto: string;
  selfieCapturedAt: string;
  supervisorApproved: boolean;
  lastEditedIso: string;
}

export interface OpenChecklistIssue {
  title: string;
  batchType: BatchType;
  remarks: string;
  reportedDate: string;
}

export interface OpenApplianceIssue {
  name: string;
  status: 'not_working' | 'maintenance';
  remarks: string;
  reportedDate: string;
}

export interface OpenContainerIssue {
  name: string;
  remarks: string;
  reportedDate: string;
}

export interface OutletOpenIssues {
  outletId: string;
  updatedAtIso: string;
  openChecklistItems: OpenChecklistIssue[];
  openAppliances: OpenApplianceIssue[];
  openContainers: OpenContainerIssue[];
}

export interface SupervisorUser {
  uid: string;
  name: string;
  email: string;
  photoURL?: string;
}

export interface AdminSession {
  uid: string;
  email: string;
  managerName: string;
  authenticatedAtIso: string;
}
