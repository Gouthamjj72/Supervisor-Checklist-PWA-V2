export type AppPortalMode = 'role_select' | 'user' | 'factory' | 'manager' | 'admin';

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
  editedByRole: 'supervisor' | 'admin' | 'manager';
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

// ---------- Factory Audit Types (7 Departments x 5 Points = 35 Mandatory Items) ----------

export type FactoryDepartmentId =
  | 'lassi'
  | 'kulfi'
  | 'dryfruits'
  | 'packaging'
  | 'washing'
  | 'hygiene'
  | 'security';

export type FactoryUserRole =
  | 'department_staff'
  | 'department_supervisor'
  | 'audit_manager'
  | 'admin';

export type FactoryFinalAuditResult =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'REINSPECTION REQUIRED';

export interface FactoryChecklistItemTemplate {
  id: string;
  order: number;
  departmentId: FactoryDepartmentId;
  title: string;
  isCriticalFoodSafety: boolean;
}

export interface FactoryDepartmentTemplate {
  id: FactoryDepartmentId;
  code: string;
  name: string;
  items: FactoryChecklistItemTemplate[];
}

export interface FactoryChecklistItemEntry {
  itemId: string;
  order: number;
  departmentId: FactoryDepartmentId;
  title: string;
  isCriticalFoodSafety: boolean;
  status: ChecklistStatus;
  remarks: string;
  correctiveAction: string;
  correctiveVerified: boolean;
  correctiveVerifiedBy?: string;
  correctiveVerifiedAtIso?: string;
  photoEvidences: PhotoEvidence[];
  checkedAtIso: string;
  checkedByUid: string;
  checkedByName: string;
}

export interface FactoryAuditTrailEntry {
  timestampIso: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: FactoryUserRole;
  action: string;
  details: string;
}

export interface FactoryDepartmentSubmission {
  id: string; // `${auditDate}__${departmentId}`
  auditDate: string;
  departmentId: FactoryDepartmentId;
  departmentName: string;
  status: 'pending' | 'submitted';
  employeeUid: string;
  employeeName: string;
  employeeEmail: string;
  employeeRole: FactoryUserRole;
  submittedAtIso: string;
  updatedAtIso: string;
  items: FactoryChecklistItemEntry[];
  auditTrail: FactoryAuditTrailEntry[];
  syncStatus?: 'synced' | 'pending_sync';
}

export interface FactoryFinalAuditRecord {
  id: string; // auditDate (YYYY-MM-DD)
  auditDate: string;
  finalSubmitted: boolean;
  auditResult: FactoryFinalAuditResult;
  finalAuditRemarks: string;
  physicalVerificationConfirmed: boolean;
  correctiveActionsVerified: boolean;
  criticalSafetyEscalated: boolean;
  auditManagerUid: string;
  auditManagerName: string;
  auditManagerEmail: string;
  selfiePhoto: string;
  selfieCapturedAtIso: string;
  finalVerifiedAtIso: string;
  auditTrail: FactoryAuditTrailEntry[];
  syncStatus?: 'synced' | 'pending_sync';
}

// ---------- User App: Managers Types ----------

export type IssueTargetKind = 'checklist' | 'appliance' | 'container';

export interface ManagerWorkResolution {
  id: string;
  outletId: string;
  outletName: string;
  issueKind: IssueTargetKind;
  issueTitle: string;
  originalFailDetails: string;
  reportedDate: string;
  workDoneSummary: string; // "Work done of (<Fail details>)"
  managerNotes: string;
  photoEvidences: PhotoEvidence[];
  managerUid: string;
  managerName: string;
  managerEmail: string;
  resolvedAtIso: string;
  syncStatus?: 'synced' | 'pending_sync';
}

export interface ShopComplaintRecord {
  id: string;
  outletId: string;
  outletName: string;
  title: string;
  category: string;
  remarks: string;
  photoEvidences: PhotoEvidence[];
  status: 'open' | 'work_done';
  createdByUid: string;
  createdByName: string;
  createdByEmail: string;
  createdAtIso: string;
  workDoneNotes: string;
  workDonePhotos: PhotoEvidence[];
  resolvedByName?: string;
  resolvedAtIso?: string;
  syncStatus?: 'synced' | 'pending_sync';
}

// ---------- Admin Cross-Portal Work Assignment Types ----------

export type WorkAssignmentPortal = 'outlet' | 'factory' | 'manager';
export type WorkAssignmentPriority = 'normal' | 'high' | 'urgent';
export type WorkAssignmentStatus = 'assigned' | 'in_progress' | 'completed';

export interface WorkAssignment {
  id: string;
  targetPortal: WorkAssignmentPortal;
  targetScopeId: string; // outletId | factoryDepartmentId | 'all_factory' | 'all_outlets'
  targetScopeName: string; // e.g., "Outlet 01 – MG Road" or "Lassi Department"
  assignedToName: string; // Respective person's name
  assignedToDepartment: string; // Department or role (e.g., "Lassi Dept", "Field Supervisor", "Maintenance Manager")
  title: string;
  instructions: string;
  sourceContext?: string; // Reference to tracked fail/complaint/department item
  priority: WorkAssignmentPriority;
  status: WorkAssignmentStatus;
  dueDate: string; // YYYY-MM-DD
  assignedByUid: string;
  assignedByName: string;
  assignedAtIso: string;
  completionNotes?: string;
  completedByName?: string;
  completedAtIso?: string;
  updatedAtIso: string;
  syncStatus?: 'synced' | 'pending_sync';
}

export interface WorkAssignmentDraftPrefill {
  targetPortal: WorkAssignmentPortal;
  targetScopeId: string;
  targetScopeName: string;
  assignedToDepartment?: string;
  title?: string;
  instructions?: string;
  sourceContext?: string;
  priority?: WorkAssignmentPriority;
}

