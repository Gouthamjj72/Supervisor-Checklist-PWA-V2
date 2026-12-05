/**
 * Dirty Dozen Security Verification Spec for firestore.rules
 * Designed for @firebase/rules-unit-testing when run against Firebase Emulator.
 */

export const DIRTY_DOZEN_CASES = [
  {
    name: '1. Unauthenticated Session Create',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Unverified Email Session Create',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. UID Spoofing on Create',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    payloadPatch: { supervisorUid: 'sup-other' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Ghost Field Injection',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    payloadPatch: { ghostAdminFlag: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Path ID Poisoning',
    operation: 'create',
    path: 'inspection_sessions/invalid$id!with*badchars',
    auth: { uid: 'sup-1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Client Timestamp Forgery',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    payloadPatch: { submittedAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Mutating Locked Audit Answers',
    operation: 'update',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    payloadPatch: { checklistItems: [] },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Unauthorized Reopen Wrong PIN',
    operation: 'update',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: null,
    payloadPatch: { status: 'reopened', reopenPin: '9999' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Tampering During Management Reopen',
    operation: 'update',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: null,
    payloadPatch: { status: 'reopened', reopenPin: '3560', originalSubmittedAtIso: 'tampered' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Audit Record Deletion',
    operation: 'delete',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Unbounded List Query Scrape',
    operation: 'list',
    path: 'inspection_sessions',
    limit: 500,
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Oversized Selfie Payload Overflow',
    operation: 'create',
    path: 'inspection_sessions/2026-12-05__outlet-1__morning',
    auth: { uid: 'sup-1', email_verified: true },
    payloadPatch: { selfiePhotoSizeBytes: 300000 },
    expected: 'PERMISSION_DENIED',
  },
];
