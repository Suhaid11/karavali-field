# Phase 5.6 — Changelog

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Milestone:** Phase 5.6 — Trusted Posting Authority, Firestore Security, Authentication & End-to-End Transaction Certification

---

## 1. Dependencies Added

- **`package.json`**:
  - Added runtime dependency `firebase-admin` (`14.7.0`, Apache-2.0).
  - Added script `"test:auth-emulator": "node scripts/run-emulator-suite.mjs --auth-only"`.

---

## 2. Files Created

### Server-Only Trusted Backend (`src/server/` — never imported by client bundle)
- `/src/server/firebaseAdmin.ts` — Fail-closed `evaluateTrustedServerEnv()` (strictly allows only `demo-karavali-feild` + loopback Emulator hosts; blocks `karavali-feild` and `kinetic-surface-v4flp`), singleton Emulator Admin SDK initialization/shutdown, `createAdminFirestoreTxRunner(db)` with `stripUndefinedDeep()`, and `createAdminFirestoreDataReader(db)`.
- `/src/server/authMiddleware.ts` — Bearer token extraction, `verifyIdToken(token, true)` revocation enforcement, `resolveKaravaliActor()`, fail-closed `403 ROLE_CONFLICT` on claim/directory mismatch, and `requireFirebaseIdentity` / `requireActiveKaravaliUser` / `requireKaravaliRole` middleware.
- `/src/server/trustedPostingService.ts` — Explicit 12-operation trusted posting allowlist with authoritative server-side recalculation, tamper defenses, salesman warehouse/shop scope enforcement, atomic `initialPayments`, and atomic `convertedFromId` handling.
- `/src/server/salesmanReadService.ts` — 5 scoped safe-DTO read handlers (`/catalog`, `/my-stock`, `/my-sales`, `/shop-history`, `/daily-summary`) with `?salesmanUid=` spoofing `403` rejection, zero cost/margin/GL leakage, and bounded cursor pagination.
- `/src/server/trustedApp.ts` — Hardened Express router factory (`x-powered-by` disabled, security/no-store headers, Origin guard, JSON `415`/`400`/`1mb` limits, in-memory rate limiter `429`, `15s` timeout `504`, safe audit logging, fail-closed `503` default).

### Browser-Safe API Client
- `/src/utils/trustedApiClient.ts` — Typed client fetch wrapper for `/api/business/trusted-post/commit` and `/api/business/salesman/*` with zero server/admin SDK imports.

### Automated Tests
- `/src/utils/businessPhase56.test.ts` — 5 comprehensive Phase 5.6 test suites (Env Guard, Express Fail-Closed & Hardening, Auth/RBAC Middleware, 12-Op Trusted Posting + 5 Salesman Read APIs + Reconciliation, Quotation Draft Lifecycle).
- `/tests/emulator/auth.emulator.test.mjs` — Real Firebase Auth Emulator + `firebase-admin/auth` token verification, revocation, disabled-account, role-conflict, and Express API certification suite.
- `/tests/emulator/trusted.server.e2e.test.mjs` — Full real Auth + Firestore Emulator E2E suite (ready for JDK 25+ host execution).

### Phase 5.6 Certification Deliverables (14/14 Markdown Reports)
- `/PHASE_5_6_AUDIT.md`
- `/PHASE_5_6_AUTH_EMULATOR_REPORT.md`
- `/PHASE_5_6_FIREBASE_ADMIN_INTEGRATION.md`
- `/PHASE_5_6_AUTHORIZATION_AND_ROLE_REPORT.md`
- `/PHASE_5_6_TRUSTED_POSTING_API_REPORT.md`
- `/PHASE_5_6_TRANSACTION_INTEGRITY_REPORT.md`
- `/PHASE_5_6_FIRESTORE_RULES_REPORT.md`
- `/PHASE_5_6_SALESMAN_READ_MODEL_REPORT.md`
- `/PHASE_5_6_BACKUP_RESTORE_REPORT.md`
- `/PHASE_5_6_QUOTATION_LIFECYCLE_REPORT.md`
- `/PHASE_5_6_PERFORMANCE_AND_DATA_SAFETY.md`
- `/PHASE_5_6_TEST_REPORT.md`
- `/PHASE_5_6_CHANGELOG.md`
- `/PHASE_5_6_RELEASE_READINESS.md`

---

## 3. Files Modified

- `/server.ts` — Mounted `attachTrustedApiRoutes(app)` and added graceful `shutdownTrustedAdminApp()` handlers on `SIGTERM`/`SIGINT`.
- `/src/utils/businessTransactions.ts` — Enhanced `postSalesInvoiceTx()` to atomically validate & transition `convertedFromId` drafts (`draft -> converted`) and atomically commit optional `initialPayments` inside the same transaction.
- `/src/utils/inventory.ts` — Fixed Moving Weighted Average (MWA) `purchase_return` valuation bug in `computeStockPositions()` so returned supplier value uses exact `Math.abs(m.valueDeltaPaise)`, restoring 0-paise reconciliation with `postDebitNoteTx()` and GL Inventory Asset.
- `/src/components/SalesmanDistributorView.tsx` — Added Firebase-mode `/api/business/salesman/catalog` fail-closed probe/banner and explicit `partialRecovery` state with amber "Retry Pending Payment" UI for partial split-payment recovery.
- `/src/components/business/SalesBillingView.tsx` — Removed non-atomic post-conversion `onUpdateDataset` patch (now atomic inside `postSalesInvoiceTx()`) and updated Java runtime messages to `JDK 25+`.
- `/src/repositories/firestoreBusinessRepository.ts` — Updated Java runtime messages from `Java 21+` to `JDK 25+`.
- `/src/firebase.ts`, `/src/App.tsx`, `/src/data/sampleData.ts` — Removed hardcoded personal admin email; `BOOTSTRAP_ADMIN_EMAIL` now reads optional `VITE_BOOTSTRAP_ADMIN_EMAIL` (default `''`), and preview admin uses `admin.preview@karavalifield.local`.
- `/firestore.rules` — Removed hardcoded personal email from `isAdmin()`; enforced `allow create, update, delete: if false;` on all 10 server-only collections for BOTH Admin and Salesman; narrowed `salesDocuments` and `purchaseDocuments` client writes strictly to Admin drafts (`status == 'draft'`, `docNumber == ''`, `paidPaise == 0`). **Local only — NOT deployed.**
- `/firestore.rules.test.mjs` — Replaced hardcoded personal email with `admin.test@karavali-field.invalid`; updated rules tests for Phase 5.6 Admin+Salesman direct-write denials and draft-only enforcement.
- `/scripts/check-emulator-env.mjs` — Added `FIREBASE_AUTH_EMULATOR_HOST` validation, `--auth-only` check, and updated minimum Java version to **JDK 25+**.
- `/scripts/run-emulator-suite.mjs` — Updated `MIN_JAVA_MAJOR = 25`, added `--auth-only` runner (real Auth Emulator without Java), and wired 7-step full Auth + Firestore Emulator orchestration including `tests/emulator/trusted.server.e2e.test.mjs`.
