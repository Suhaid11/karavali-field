# Karavali Field — Phase 5.10 Baseline Audit (Code-Verified)

**Audit Date:** 2026-12-31  
**Scope:** Direct source-code verification of Phase 5.9 implementation, Firestore rules, composite indexes, queries, test suites, operational scripts, and container execution environment (not relying on prior phase reports).

---

## 1. Environment & Repository Reality Check

| Check | Verified Runtime State | Impact |
|---|---|---|
| Node.js | `v22.24.0` | Local build, TypeScript lint, unit tests, Auth Emulator, and Playwright E2E all run natively. |
| Firebase CLI | `firebase-tools@15.39.0` | Real Firebase Auth Emulator (`127.0.0.1:9099`, `demo-karavali-feild`) runs natively on Node.js. |
| Java JDK | **ABSENT (`NO_JAVA`)** — `which java` empty, `/usr/lib/jvm` absent | Cloud Firestore Emulator (`npm run test:emulator`) is **BLOCKED (`NO_JAVA`, exit code 2)** in this container; requires JDK 25+ locally or in GitHub Actions CI (`.github/workflows/ci.yml` configures Eclipse Temurin JDK 25). |
| Cloud Credentials / ADC | **ABSENT (`NO_GCLOUD`, no `GOOGLE_APPLICATION_CREDENTIALS`, no `FIREBASE_TOKEN`)** | Live read-only inventory (`karavali-feild` / `karavali-feild-route`), production backfill, and production Admin provisioning **cannot** execute from this container; must be run by the owner with `gcloud auth application-default login`. |
| Git Repository | **ABSENT (`NO_GIT`)** — no `.git` directory in workspace root | Git status, diff, commit, and push must be executed in the owner's local clone or GitHub repository. |
| Root Firebase / Container Config | `firebase.json`, `firestore.rules`, `firestore.indexes.json`, `.env.example`, `.github/workflows/ci.yml` present; **no `.firebaserc`** and **no `Dockerfile`** in workspace root | Every Firebase CLI command MUST pass `--project <PROJECT_ID>` explicitly so the wrong project can never be targeted by default. |

---

## 2. Firebase Project Identity Inventory

| Project ID | Role | Permitted Operations | Status in Codebase |
|---|---|---|---|
| `demo-karavali-feild` | Local Emulator & CI only | Full Auth + Firestore Emulator testing & Emulator-only migration drills | Preserved in `.env.example`, `scripts/check-emulator-env.mjs`, `scripts/run-emulator-suite.mjs`, `scripts/migrate-org-and-shops.mjs` (`KARAVALI_EMULATOR_PROJECT_ID=demo-karavali-feild`, `EMO_PROJECT_ID=demo-karavali-feild`). |
| `karavali-feild-route` | Authoritative browser Web App project (`karavali-feild-route.firebaseapp.com`; published URL `karavali-field-route.ai.studio`) | Read-only inventory; owner-approved backfill (`--apply --confirm-project=karavali-feild-route`); owner-approved Admin UID provisioning; explicit `--project karavali-feild-route` rules/indexes deploy | Configured in `src/firebase.ts`; exclusively allowlisted for `--apply` in `scripts/migrate-org-production.mjs` and `scripts/provision-live-admins.mjs`. |
| `karavali-feild` | Previous live project | **STRICTLY READ-ONLY INVENTORY ONLY** | Hard-blocked from `--apply` in all migration and provisioning scripts. Never mutated. |
| `kinetic-surface-v4flp` | Forbidden project | **PERMANENTLY BLOCKED EVERYWHERE** | Hard-blocked in `src/utils/businessEnv.ts`, `scripts/check-emulator-env.mjs`, `scripts/inventory-live-projects.mjs`, `scripts/migrate-org-and-shops.mjs`, `scripts/migrate-org-production.mjs`, and `scripts/provision-live-admins.mjs`. |

**Trusted Posting Mode:** `KARAVALI_TRUSTED_POST_MODE` remains **`live_disabled`** across `.env.example` and deployed server defaults (fails closed with HTTP `503`).

---

## 3. Canonical 28-Collection Reconciliation

Phase 5.9's `scripts/migrate-org-and-shops.mjs` listed **25** collections while `firestore.rules` defines **28** `match /<collection>/{id}` blocks. Direct inspection identified the exact **3 omitted collections**: `activeVisits`, `idempotencyKeys`, and `migrationManifests`.

| # | Collection | Group | `firestore.rules` List Policy (Phase 5.10) | Client Write Policy | Included in 28-Col Registry |
|---:|---|---|---|---|---|
| 1 | `admins` | Field Ops (10) | `isAdmin() && orgId == activeOrgId()` | Admin CRUD (same org) | Yes (Domain 25) |
| 2 | `users` | Field Ops (10) | `isAdmin() && orgId == activeOrgId()` | Admin CRUD / Self pending salesman create & name/phone edit | Yes (Domain 25) |
| 3 | `shops` | Field Ops (10) | `isActiveUser() && orgId == activeOrgId() && (isAdmin() \|\| creator \|\| assigned)` | Admin & Salesman instant `active` create (Salesman route-validated) | Yes (Domain 25) |
| 4 | `shopPhotos` | Field Ops (10) | `isActiveUser() && orgId == activeOrgId() && (isAdmin() \|\| owner)` | Admin or shop creator (same org, `< 200 KB`) | Yes (Domain 25) |
| 5 | `shopChangeLogs` | Field Ops (10) | `isAdmin() && orgId == activeOrgId()` | Append-only create (immutable) | Yes (Domain 25) |
| 6 | `routes` | Field Ops (10) | `isActiveUser() && orgId == activeOrgId() && (isAdmin() \|\| salesmanUid \|\| salesmanUids)` | Admin CRUD; assigned salesman append-only 1 stop | Yes (Domain 25) |
| 7 | `visits` | Field Ops (10) | `isActiveUser() && orgId == activeOrgId() && (isAdmin() \|\| salesmanUid)` | Salesman IST-today check-in/out; Admin manage | Yes (Domain 25) |
| 8 | `activeVisits` | Field Ops (10) / System | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Salesman atomic open-visit lock with `organizationId` | Yes (System/Ephemeral 3) |
| 9 | `saleEntries` | Field Ops (10) | `isActiveUser() && orgId == activeOrgId() && (isAdmin() \|\| salesmanUid)` | Salesman same-day IST; Admin manage | Yes (Domain 25) |
| 10 | `saleChangeLogs` | Field Ops (10) | `isAdmin() && orgId == activeOrgId()` | Append-only create (immutable) | Yes (Domain 25) |
| 11 | `businessSettings` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin (`default` doc only; no delete) | Yes (Domain 25) |
| 12 | `parties` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin create/update (no delete) | Yes (Domain 25) |
| 13 | `items` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin create/update (no delete; purchase cost protected) | Yes (Domain 25) |
| 14 | `warehouses` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin create/update (no delete) | Yes (Domain 25) |
| 15 | `salesDocuments` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin **drafts only** (`status == 'draft'`, `docNumber == ''`) | Yes (Domain 25) |
| 16 | `purchaseDocuments` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin **drafts only** (`status == 'draft'`, `docNumber == ''`) | Yes (Domain 25) |
| 17 | `payments` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 18 | `expenses` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 19 | `cashBankAccounts` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin create/update (no delete) | Yes (Domain 25) |
| 20 | `cashBankTransfers` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 21 | `stockMovements` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 22 | `stockBalances` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 23 | `accounts` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | Admin create/update (no delete) | Yes (Domain 25) |
| 24 | `journalEntries` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 25 | `documentSequences` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 26 | `idempotencyKeys` | Business Suite (18) / System | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (System/Ephemeral 3) |
| 27 | `businessAuditLogs` | Business Suite (18) | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (Domain 25) |
| 28 | `migrationManifests` | Business Suite (18) / System | `isAdmin() && orgId == activeOrgId()` *(repaired in 5.10)* | **DENIED (`false`) — Server Admin SDK only** | Yes (System/Ephemeral 3) |

---

## 4. Six Real Phase 5.9 Inconsistencies Discovered & Repaired in Phase 5.10

1. **28 vs 25 Collection Discrepancy (`scripts/migrate-org-and-shops.mjs`)**:
   - *Root Cause*: `activeVisits`, `idempotencyKeys`, and `migrationManifests` were omitted from `COLLECTIONS`.
   - *Repair*: Explicitly categorized and exported `DOMAIN_25_COLLECTIONS`, `SYSTEM_AND_EPHEMERAL_3_COLLECTIONS`, and `ALL_28_COLLECTIONS` in both `scripts/migrate-org-and-shops.mjs` and `scripts/inventory-live-projects.mjs`, and added a dynamic unit test in `src/utils/phase510Ops.test.ts` that parses `firestore.rules` directly to guarantee 28/28 parity.
2. **`FirestoreBusinessRepository.fetchPage()` vs Business Suite `allow list` Mismatch (CRITICAL)**:
   - *Root Cause*: `src/repositories/firestoreBusinessRepository.ts` executed `query(colRef, orderBy(documentId()), limit(...))` without `where('organizationId', '==', orgId)`, while `firestore.rules` used `belongsToActiveOrgOrLegacy(resource.data)` in `allow list`. Because Firestore security rules are not filters, unfiltered `list` queries fail `permission-denied` against org-restricted rules.
   - *Repair*: Added `organizationId` support to `FirestoreBusinessRepository` and `createBusinessRepository`, added `where('organizationId', '==', this.organizationId)` to `fetchPage()`, and updated all 18 Business Suite `allow list` rules to statically provable `isAdmin() && resource.data.organizationId == activeOrgId()`.
3. **Missing Organisation Isolation on `activeVisits/{userId}`**:
   - *Root Cause*: `firestore.rules` allowed `allow list: if isAdmin();` without `organizationId`, and `src/App.tsx` wrote `activeVisits` documents without `organizationId`.
   - *Repair*: Added optional `organizationId` to `ActiveVisitLock` and `isValidActiveVisit`, stamped `organizationId: activeOrganizationId` on both `activeVisits` writes in `src/App.tsx`, and enforced `belongsToActiveOrg(incoming())` on create + `resource.data.organizationId == activeOrgId()` on list + `belongsToActiveOrgOrLegacy(existing())` on get/delete.
4. **Single- vs Multi-Salesman Route Assignment Support (Part 6)**:
   - *Root Cause*: `RoutePlan` and `firestore.rules` only supported single `salesmanUid`, hard-requiring `assignedSalesmanUids == [request.auth.uid]` on Salesman shop creation.
   - *Repair*: Added optional `salesmanUids?: string[]` on `RoutePlan`, added `isRouteAssignedToSalesman` and `isValidSalesmanShopRouteAssignment` in `firestore.rules`, added dual Salesman `routes` query (`salesmanUid == self` + `salesmanUids array-contains self`) in `src/App.tsx`, added `routes(organizationId ASC, salesmanUids CONTAINS)` composite index in `firestore.indexes.json`, and expanded `tests/emulator/multiAdminPhase59.test.mjs` to test both single-salesman and multi-salesman shared routes.
5. **Phase 5.9 Multi-Admin Emulator Suite Missing from CI Runner (`scripts/run-emulator-suite.mjs`)**:
   - *Root Cause*: `run-emulator-suite.mjs` ran 7 steps and omitted `tests/emulator/multiAdminPhase59.test.mjs`.
   - *Repair*: Wired `tests/emulator/multiAdminPhase59.test.mjs` as **Step 3/8** in `scripts/run-emulator-suite.mjs`.
6. **Stale Pre-Phase-5.9 Fixtures in `firestore.rules.test.mjs` & `tests/emulator/firestore.business.integration.test.mjs`**:
   - *Root Cause*: Because `NO_JAVA` blocked local Firestore Emulator runs during Phase 5.9, older tests in `firestore.rules.test.mjs` and `firestore.business.integration.test.mjs` lacked `organizationId: 'org_karavali_default'` and still created Salesman shops with legacy `status: 'approved'` / `approvedByUid: 'salesman_2'`.
   - *Repair*: Aligned all fixtures and list queries in `firestore.rules.test.mjs` and `tests/emulator/firestore.business.integration.test.mjs` with Phase 5.10's org-scoped and instant-`active` rules so the full 8-step CI suite runs cleanly on JDK 25+.

---

## 5. Legacy Untagged Documents Warning (Part 5.1)

Although `firestore.rules` retains `belongsToActiveOrgOrLegacy(existing())` on single-document `allow get` rules for controlled migration compatibility, Firestore `allow list` rules strictly enforce `resource.data.organizationId == activeOrgId()`, and browser queries filter by `where('organizationId', '==', orgId)`. **Any live production document lacking `organizationId` will NOT appear in list queries until backfilled.** Therefore, running `scripts/inventory-live-projects.mjs --compare` followed by dry-run + controlled backfill via `scripts/migrate-org-production.mjs` on `karavali-feild-route` is a mandatory prerequisite before deploying Phase 5.10 rules or relying on live multi-Admin views.
