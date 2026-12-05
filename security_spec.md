# Security Specification — SRLB Outlet Checklist

## 1. Data Invariants
1. **Strict Outlet Identity & Zero-PII Directory**: Every document in `/outlets/{outletId}` must match `isValidId(outletId)`, contain only shop metadata (never POC names or phone numbers), and enforce bounded string lengths.
2. **Supervisor Ownership & Verified Google Identity**: Creating `/inspection_sessions/{sessionId}` requires an authenticated user with `request.auth.token.email_verified == true` and `incoming().supervisorUid == request.auth.uid`.
3. **Deterministic Session Uniqueness & Server Timestamps**: Session IDs follow `{inspectionDate}__{outletId}__{batchType}`. `submittedAt` and `updatedAt` must equal `request.time`. `originalSubmittedAtIso`, `outletId`, `inspectionDate`, `batchType`, `supervisorUid`, and `submittedAt` are immutable after creation.
4. **Locked-State Immutability & Management Reopen Gate**: Once `status == 'locked'`, checklist items, appliances, containers, and selfie photo cannot be mutated. Reopening requires `reopenPin == '3560'`, preserves `originalSubmittedAtIso` and all audit answers, and appends exactly one entry to `reopenHistory`.
5. **No Audit Deletion**: `delete` is forbidden (`if false`) across all collections (`outlets`, `checklist_configs`, `inspection_sessions`, `outlet_open_issues`, `admins`).
6. **Bounded Queries & Payloads**: Every `list` rule enforces `request.query.limit != null && request.query.limit <= 100`. Every string and array enforces explicit `.size()` bounds.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Session Create**: Attempt `create` on `inspection_sessions/2026-12-05__outlet-1__morning` with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Session Create**: Authenticated user with `email_verified: false` creates a session -> `PERMISSION_DENIED`.
3. **UID Spoofing**: User A (`uid: 'sup-a'`) sets `supervisorUid: 'sup-b'` -> `PERMISSION_DENIED`.
4. **Shadow/Ghost Field Injection**: Valid session payload plus extra `isAdminOverride: true` key -> `PERMISSION_DENIED` (`hasOnly` rejection).
5. **Path ID Poisoning**: Document ID with >128 chars or invalid characters (`../hack`) -> `PERMISSION_DENIED`.
6. **Client Timestamp Forgery**: `submittedAt` set to a client-chosen past timestamp instead of `request.time` -> `PERMISSION_DENIED`.
7. **Mutating Locked Audit Answers**: Supervisor attempts `update` on a `locked` session to change `checklistItems` without management reopen -> `PERMISSION_DENIED`.
8. **Unauthorized Reopen (Wrong PIN)**: Attempt reopen transition `locked -> reopened` with `reopenPin: '0000'` or missing `reopenPin` -> `PERMISSION_DENIED`.
9. **Tampering During Reopen**: Attempt reopen with `reopenPin: '3560'` while also altering `checklistItems` or `originalSubmittedAtIso` -> `PERMISSION_DENIED`.
10. **Audit Record Deletion**: Attempt `delete` on any `inspection_sessions/{id}` -> `PERMISSION_DENIED`.
11. **Unbounded List Scrape**: `list` query on `inspection_sessions` without `limit(...)` or with `limit(500)` -> `PERMISSION_DENIED`.
12. **Array/Payload Overflow**: `checklistItems` > 30 items or `selfiePhoto` > 220,000 bytes -> `PERMISSION_DENIED`.

## 3. Verification
Run `firestore.rules.test.ts` against the Firestore Emulator and lint `firestore.rules` with `@firebase/eslint-plugin-security-rules`.
