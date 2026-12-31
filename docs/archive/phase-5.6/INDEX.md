# Phase 5.6 Historical Reports Archive

This directory preserves all 14 historical reports produced during **Phase 5.6 (Trusted Backend, Firebase Auth Emulator & Server-Authoritative Ledger)**. They were moved from the repository root during Phase 5.7 cleanup so the root remains clean while keeping full historical audit evidence intact.

## Phase 5.7 Errata & Security Closures

Two findings identified during the Phase 5.7 audit supersede statements in these archived Phase 5.6 documents:

1. **Disabled-Account HTTP Status Semantics (Resolved in Phase 5.7):**
   - A Firebase Auth disabled account (`auth/user-disabled` or `decoded.disabled === true`) is rejected at the authentication boundary with **`HTTP 401`** (`AUTH_USER_DISABLED`), verified against the real Firebase Auth Emulator (`tests/emulator/auth.emulator.test.mjs`).
   - An authenticated user whose Firestore directory record (`users/{uid}`) is inactive, disabled, or pending (`active !== true` or `status` in `['pending', 'disabled', 'suspended']`) is rejected at the authorization boundary with **`HTTP 403`** (`USER_INACTIVE_OR_PENDING`).
   - Any archived Phase 5.6 summary describing both cases uniformly as `403` is superseded by the canonical `401` (Auth disabled) vs `403` (Firestore inactive/pending) distinction above.
2. **Strict `isAdmin()` Policy in `firestore.rules` and `src/server/authMiddleware.ts` (Closed in Phase 5.7):**
   - Phase 5.7 removed the legacy OR bypass in `isAdmin()` and `resolveKaravaliActor()`.
   - Admin access now strictly requires **ALL THREE**: a verified Auth custom claim (`role == 'admin'`), an existing `admins/{uid}` document, **AND** an active `users/{uid}` document with `role == 'admin'` and `active == true`. Stale claims, missing directory records, deactivated admins, and role conflicts fail closed (`403` / permission denied), certified against the real Cloud Firestore Emulator (`firestore.rules.test.mjs`, 17/17 PASS).
3. **Full Real Emulator Certification (Completed in Phase 5.7):**
   - Phase 5.6 ran only the Auth Emulator step on JDK 17 while Cloud Firestore Emulator steps remained blocked pending Java 21+.
   - Phase 5.7 certified **all 7/7 Auth + Firestore Emulator suites** on Eclipse Temurin JDK 25 (`25.0.5.1+2-LTS`) against `demo-karavali-feild`. See [`/PHASE_5_7_FINAL_REPORT.md`](../../../PHASE_5_7_FINAL_REPORT.md).

## Archived Files

- `PHASE_5_6_AUDIT.md`
- `PHASE_5_6_AUTH_EMULATOR_REPORT.md`
- `PHASE_5_6_AUTHORIZATION_AND_ROLE_REPORT.md`
- `PHASE_5_6_BACKUP_RESTORE_REPORT.md`
- `PHASE_5_6_CHANGELOG.md`
- `PHASE_5_6_FIREBASE_ADMIN_INTEGRATION.md`
- `PHASE_5_6_FIRESTORE_RULES_REPORT.md`
- `PHASE_5_6_PERFORMANCE_AND_DATA_SAFETY.md`
- `PHASE_5_6_QUOTATION_LIFECYCLE_REPORT.md`
- `PHASE_5_6_RELEASE_READINESS.md`
- `PHASE_5_6_SALESMAN_READ_MODEL_REPORT.md`
- `PHASE_5_6_TEST_REPORT.md`
- `PHASE_5_6_TRANSACTION_INTEGRITY_REPORT.md`
- `PHASE_5_6_TRUSTED_POSTING_API_REPORT.md`
