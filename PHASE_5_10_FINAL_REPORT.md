# Karavali Field — Phase 5.10 Final Report
## Controlled Production Data Alignment, Firestore Certification & Multi-Admin Go-Live

**Date:** 2026-12-31  
**Authoritative Live Browser Project:** `karavali-feild-route` (Published domain: `karavali-field-route.ai.studio`)  
**Previous Live Project:** `karavali-feild` (Untouched; strictly read-only inventory only)  
**Local Emulator / CI Project:** `demo-karavali-feild`  
**Forbidden Project:** `kinetic-surface-v4flp` (Permanently hard-blocked everywhere)

---

## 1. Executive Summary

Phase 5.10 audited the real Phase 5.9 source code directly (without relying on prior phase reports), repaired **6 concrete code, Firestore rules, query, index, and Emulator test inconsistencies**, built three strictly guarded dry-run-by-default operational CLIs (`scripts/inventory-live-projects.mjs`, `scripts/migrate-org-production.mjs`, and `scripts/provision-live-admins.mjs`), expanded the multi-Admin + multi-Salesman Emulator test suite and wired it into `scripts/run-emulator-suite.mjs` (8-step CI suite), and verified all executable local checks (`tsc --noEmit`, `vite build`, `eslint firestore.rules`, **135/135** unit tests, real Firebase Auth Emulator, and Playwright Chromium desktop + mobile E2E).

Because this execution container has **no Java JDK (`NO_JAVA`)**, **no authorized GCP/Firebase Application Default Credentials (`NO_GCLOUD` / no ADC)**, and **no Git repository (`NO_GIT`)**, the full Cloud Firestore Emulator certification, live read-only project inventory of `karavali-feild` vs `karavali-feild-route`, controlled production backfill, live Admin provisioning, live rules/indexes deployment, and real two-device acceptance tests remain **unexecuted and honestly reported as pending owner execution** via the Step-by-Step Runbook (`docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`). Zero live Firebase projects were modified or deployed.

---

## 2. Phase 5.9 Baseline Audit Findings

Full evidence is recorded in [`PHASE_5_10_BASELINE_AUDIT.md`](PHASE_5_10_BASELINE_AUDIT.md). Direct source inspection uncovered 6 real gaps in Phase 5.9 that were all repaired in Phase 5.10:

1. **28 vs 25 Collection Mismatch:** `firestore.rules` defines 28 collections while `scripts/migrate-org-and-shops.mjs` listed 25 (omitting `activeVisits`, `idempotencyKeys`, and `migrationManifests`). Now reconciled 28/28 and enforced by an automated unit test parsing `firestore.rules`.
2. **Business Suite `fetchPage()` vs `allow list` Mismatch (CRITICAL):** `FirestoreBusinessRepository.fetchPage()` queried without `where('organizationId', '==', orgId)` while `firestore.rules` used `belongsToActiveOrgOrLegacy(resource.data)` in `allow list`. Repaired by adding `where('organizationId', '==', this.organizationId)` in `FirestoreBusinessRepository.fetchPage()` and tightening all 18 Business Suite `allow list` rules to `isAdmin() && resource.data.organizationId == activeOrgId()`.
3. **`activeVisits` Missing Organisation Isolation:** Added `organizationId` to `ActiveVisitLock`, stamped `organizationId: activeOrganizationId` on both writes in `src/App.tsx`, and enforced org boundaries in `firestore.rules`.
4. **Single- vs Multi-Salesman Route Assignment:** Added optional `salesmanUids?: string[]` support across `src/types.ts`, `src/utils/routes.ts`, `firestore.rules` (`isRouteAssignedToSalesman`, `isValidSalesmanShopRouteAssignment`), `firestore.indexes.json` (`routes(organizationId ASC, salesmanUids CONTAINS)`), and `src/App.tsx` (dual Salesman `routes` query).
5. **CI Runner Gap:** `tests/emulator/multiAdminPhase59.test.mjs` was not executed by `scripts/run-emulator-suite.mjs`. Now wired as **Step 3/8**.
6. **Stale Emulator Test Fixtures:** Repaired pre-Phase-5.9 fixtures missing `organizationId` / using legacy `approved` / `pending_approval` in `firestore.rules.test.mjs` and `tests/emulator/firestore.business.integration.test.mjs`.

---

## 3. Environment & Tooling Blockers (Reported Honestly)

| Blocker | Observed Evidence | Exact Resolution |
|---|---|---|
| `NO_JAVA` | `which java` empty; `/usr/lib/jvm` absent; `node scripts/run-emulator-suite.mjs` exits cleanly with code `2` and `status: "BLOCKED (NO_JAVA)"` | Run `npm run test:emulator` on a machine with Eclipse Temurin / OpenJDK 25+ or in GitHub Actions CI (`.github/workflows/ci.yml`). |
| `NO_AUTHORIZED_CREDENTIALS` | `gcloud` absent; `GOOGLE_APPLICATION_CREDENTIALS` & `FIREBASE_TOKEN` unset; `scripts/inventory-live-projects.mjs` and `scripts/provision-live-admins.mjs` exit cleanly with code `2` | Owner runs `gcloud auth application-default login` + `gcloud auth application-default set-quota-project karavali-feild-route` on their trusted workstation. |
| `NO_GIT` | No `.git` directory exists in workspace root | Owner commits/pushes changes from their local Git repository (see Section 15). |

---

## 4. Verification Execution Summary

| Check | Command | Result | Details |
|---|---|---|---|
| TypeScript Typecheck | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| Production Bundle Build | `npm run build` (`vite build`) | **PASS** | Built cleanly; zero `firebase-admin` in client bundle |
| Security Rules Lint | `npm run rules:lint` | **PASS** | 0 errors on updated `firestore.rules` |
| Unit Tests | `npm run test:unit` | **PASS** | **135 / 135 PASS** (0 fail, 0 skipped; includes 5 new Phase 5.10 suites) |
| Real Firebase Auth Emulator | `npm run test:auth-emulator` | **PASS** | `AUTH_EMULATOR_SUITE_PASS` on `127.0.0.1:9099` (`demo-karavali-feild`) |
| Browser E2E (Playwright Chromium) | `npm run test:e2e` | **PASS** | Desktop + Mobile `390×844` Admin/Salesman/Fail-Closed E2E passed (`19.7s`) |
| Full 8-Step Cloud Firestore Emulator Suite | `npm run test:emulator` | **BLOCKED (`NO_JAVA`)** | Exit code `2` (`rulesEmulator`, `multiAdminPhase510Emulator`, `businessTransactionEmulator`, `trustedServerFirestoreE2E`, backup/export drills require JDK 25+) |
| Live Read-Only Project Inventory | `node scripts/inventory-live-projects.mjs --compare` | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** | Exit code `2`; zero live projects contacted |
| Live Two-Device + Salesman Acceptance | Manual 3-device checklist | **NOT EXECUTED** | Requires owner execution after live deployment |

---

## 5. Multi-Admin & Multi-Salesman Emulator Matrix (Ready for JDK 25+ CI)

`tests/emulator/multiAdminPhase59.test.mjs` (wired as Step 3/8 of `scripts/run-emulator-suite.mjs`) now validates:
- **Admin A ↔ Admin B Shared Access:** Shared `shops`, `routes`, `items`, and `activeVisits` via org-scoped `where('organizationId', '==', 'org_karavali_default')` + `orderBy(documentId())` queries and cross-Admin edits.
- **Single-Salesman Route Shop Creation:** Immediate `active` status, visible to creator & all Org 1 Admins, hidden from other salesmen, and forgery of `assignedSalesmanUids` rejected.
- **Multi-Salesman Shared Route Shop Creation:** Co-assigned Salesman B lists shared route via `salesmanUids array-contains`, creates active shop + appends stop atomically, immediately visible to Admin A, Admin B, Salesman A, and Salesman B, while strictly hidden from and blocked for unassigned Salesman C (and injecting Salesman C rejected).
- **Org 2 Isolation & Fail-Closed Security:** Org 2 Admin denied on Org 1 `shops`, `items`, and `activeVisits`; unfiltered Business Suite `list` queries rejected even for Org 1 Admin; stale-claim and inactive Admins denied; `pending_approval` shop create rejected; Salesman self-escalation rejected; direct client writes denied on all **10** server-only financial/audit/system collections.

---

## 6. Read-Only Live Project Inventory (`karavali-feild` vs `karavali-feild-route`)

- **Tool Created:** `scripts/inventory-live-projects.mjs` (strictly read-only, bounded paginated scans across all 28 collections, 5-category legacy doc classifier, side-by-side Markdown/JSON comparison, zero PII/secrets).
- **Execution Status:** **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** inside this container. Zero live projects were contacted.
- **Next Owner Action:** Run `gcloud auth application-default login` then `node scripts/inventory-live-projects.mjs --compare`.

---

## 7. Legacy Untagged Documents & Controlled Production Backfill

- **Tool Created:** `scripts/migrate-org-production.mjs` (completely separate from Emulator-only `scripts/migrate-org-and-shops.mjs`).
- **Safety Controls Verified by Unit Tests:**
  - Dry-run by default (zero writes).
  - `--apply` strictly locked to `karavali-feild-route` ONLY + requires `--confirm-project=karavali-feild-route` + explicit `--collections=<allowlist>`.
  - `karavali-feild` hard-blocked from `--apply`; `kinetic-surface-v4flp` permanently blocked; `demo-karavali-feild` redirected to Emulator script.
  - 5-category classifier skips `already_tagged_default_org`, `tagged_other_org`, `ownership_uncertain`, and system/ephemeral collections unless explicitly opted in.
  - Deterministic SHA-256 before/after hashes, 200-doc max batches, `lastUpdateTime` conflict detection, exponential backoff retries, checkpoint/resume file, post-write verification, and PII-free rollback manifest.
- **Execution Status:** **NOT EXECUTED** on live Firestore (awaiting owner inventory, backup, and dry-run review).

---

## 8. Single- vs Multi-Salesman Route Assignment Certification

- **Code & Rules Aligned:** `RoutePlan.salesmanUids` optional field, `getRouteAssignedSalesmanUids` & `isSalesmanAssignedToRoute` in `src/utils/routes.ts`, `isRouteAssignedToSalesman` & `isValidSalesmanShopRouteAssignment` in `firestore.rules`, dual Salesman `routes` query in `src/App.tsx`, and `routes(organizationId ASC, salesmanUids CONTAINS)` composite index in `firestore.indexes.json`.
- **Unit Verification:** Verified in `src/utils/phase510Ops.test.ts` (PASS).
- **Firestore Emulator Verification:** Written in `tests/emulator/multiAdminPhase59.test.mjs` Test B1 & B2 (`BLOCKED (NO_JAVA)` locally; ready for JDK 25+ CI).

---

## 9. Audited Production Admin Provisioning CLI

- **Tool Created:** `scripts/provision-live-admins.mjs` (ADC-based Firebase Admin SDK CLI; no downloaded service account JSON keys).
- **Safety Controls Verified by Unit Tests:**
  - Dry-run by default; `--apply` strictly locked to `karavali-feild-route` with `--confirm-project=karavali-feild-route`.
  - Explicit `--uids=<uid1,uid2>` only (max **5 UIDs** per run; zero hardcoded personal emails or UIDs).
  - Verifies Firebase Auth user exists, is not disabled, and has `emailVerified === true`.
  - **Preserves unrelated custom claims** via `mergeAdminCustomClaims()` (`{ ...existingClaims, role: 'admin', organizationId }`).
  - Merges `users/{uid}` and `admins/{uid}` without clobbering unrelated fields, verifies all 3 layers post-write, logs zero PII/secrets, and reminds promoted Admins to run `getIdToken(true)` / click **Refresh Permissions**.
- **Execution Status:** **NOT EXECUTED** against live Auth/Firestore (`BLOCKED (NO_AUTHORIZED_CREDENTIALS)`).

---

## 10. Pre-Deployment Rules & Indexes Artifact Snapshot

Exact SHA-256 checksums of the audited Phase 5.10 files (NOT yet deployed):

- `firestore.rules`: `57a4cc7a10b52e79f13fb34a380894102c24b57cdd177661eb8f8c53ad7983e4`
- `firestore.indexes.json`: `40f31baf1e5cdbfdae19c0ecdda701602ee2cb98acec2e03a63ec5b4259cedf7`

Deploy order documented in `docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`:
1. Snapshot live rules/indexes + `gcloud firestore export` backup of `karavali-feild-route`.
2. Backfill `organizationId` (dry-run → apply) + provision Admins (`provision-live-admins.mjs`).
3. `firebase deploy --only firestore:indexes --project karavali-feild-route` (wait until ENABLED).
4. `firebase deploy --only firestore:rules --project karavali-feild-route`.

---

## 11. Controlled Republish Readiness (`karavali-field-route.ai.studio`)

- Browser config (`src/firebase.ts`) targets `karavali-feild-route` (`karavali-feild-route.firebaseapp.com`).
- `KARAVALI_TRUSTED_POST_MODE` remains `live_disabled` (fails closed HTTP `503`).
- `vite build` succeeds cleanly with zero `firebase-admin` client leakage.
- Owner must verify `karavali-field-route.ai.studio` is listed in Firebase Console → Authentication → Settings → Authorized domains before republishing.

---

## 12. Real Two-Device Admin + Salesman Acceptance Test Plan

Full 8-step physical multi-device checklist is provided in Stage 7 of [`docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`](docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md). Status: **NOT EXECUTED** (requires owner live deployment and 3 physical devices/browser sessions).

---

## 13. Financial Ledger Security Posture

- Direct client writes (`create`, `update`, `delete`) remain strictly **`if false`** in `firestore.rules` across all 10 server-only financial/audit/system collections (`payments`, `expenses`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`).
- `salesDocuments` and `purchaseDocuments` remain limited to Admin **drafts only** (`status == 'draft'`, `docNumber == ''`, `paidPaise == 0`).
- `KARAVALI_TRUSTED_POST_MODE=live_disabled` remains enforced in deployed backend configuration.

---

## 14. Rollback & Incident Response Plan

Complete incident rollback procedures (instant Console/CLI rules rollback, `backfill-rollback-manifest.json` + managed `gcloud firestore import` restoration, Admin claim revocation + `revokeRefreshTokens`, and frontend rollback) are documented in Stage 8 of [`docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`](docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md).

---

## 15. Git Repository State & Commit Guidance

- **Container Git State:** `NO_GIT` (workspace has no `.git` directory).
- **Recommended Owner Commit Sequence** (after syncing workspace files to local Git clone):
  1. `git status` — confirm zero `.env`, zero service account JSONs, zero PII, zero `.ops-snapshots/` files tracked.
  2. `git add firestore.rules firestore.indexes.json firestore.rules.test.mjs src/ scripts/ tests/ docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md PHASE_5_10_BASELINE_AUDIT.md PHASE_5_10_FINAL_REPORT.md README.md`
  3. `git commit -m "Phase 5.10: repair org-scoped queries/rules, add multi-salesman routes & controlled live ops CLIs"`
  4. Push to GitHub and confirm the 8-step JDK 25+ CI workflow (`.github/workflows/ci.yml`) turns green before any live `karavali-feild-route` deployment.

---

## 16. Files Created & Modified in Phase 5.10

| File | Action | Purpose |
|---|---|---|
| `firestore.rules` | Modified | Multi-salesman route helpers, `activeVisits` org isolation, Business Suite provable org-scoped `allow list` |
| `firestore.indexes.json` | Modified | Added `routes(organizationId ASC, salesmanUids CONTAINS)` composite index |
| `src/types.ts` | Modified | Added optional `salesmanUids` on `RoutePlan` and `organizationId` on `ActiveVisitLock` |
| `src/utils/routes.ts` | Modified | Added `getRouteAssignedSalesmanUids`, `isSalesmanAssignedToRoute`, multi-salesman `computeAssignedSalesmanUidsByShop` |
| `src/repositories/firestoreBusinessRepository.ts` | Modified | Added `organizationId` + `where('organizationId', '==', this.organizationId)` to `fetchPage()` |
| `src/repositories/createBusinessRepository.ts` | Modified | Passed optional `organizationId` into `FirestoreBusinessRepository` |
| `src/App.tsx` | Modified | Dual Salesman `routes` query, multi-salesman shop assignment, `organizationId` on `activeVisits` writes |
| `scripts/migrate-org-and-shops.mjs` | Modified | Reconciled all 28 collections while keeping `--apply` strictly Emulator-only |
| `scripts/run-emulator-suite.mjs` | Modified | Wired `tests/emulator/multiAdminPhase59.test.mjs` as Step 3/8 |
| `scripts/inventory-live-projects.mjs` | Created | Strictly read-only 28-collection live project inventory & 5-category legacy doc classifier |
| `scripts/migrate-org-production.mjs` | Created | Controlled production backfill CLI locked strictly to `karavali-feild-route` (dry-run default) |
| `scripts/provision-live-admins.mjs` | Created | Narrow ADC Admin provisioning CLI (5-UID cap, claim-merge preservation, 3-layer verify) |
| `firestore.rules.test.mjs` | Modified | Aligned pre-Phase-5.9 fixtures and `list` queries with Phase 5.10 schema |
| `tests/emulator/firestore.business.integration.test.mjs` | Modified | Stamped `organizationId: 'org_karavali_default'` on seeded business docs |
| `tests/emulator/multiAdminPhase59.test.mjs` | Modified | Expanded to full Phase 5.10 multi-Admin, single/multi-Salesman, org-isolation & 10-ledger lock matrix |
| `src/utils/phase510Ops.test.ts` | Created | Unit tests for 28-collection parity, 5-category classifier, production guards, claim merge & multi-salesman helpers |
| `PHASE_5_10_BASELINE_AUDIT.md` | Created | Code-verified baseline audit & 6 repaired inconsistencies |
| `docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md` | Created | Owner-run Go-Live, inventory, backfill, provisioning, 2-device acceptance & rollback runbook |
| `PHASE_5_10_FINAL_REPORT.md` | Created | Complete 19-section Phase 5.10 final report |
| `README.md` | Modified | Updated status, 135 unit tests, 8-step Emulator suite, and Phase 5.10 docs |

---

## 17. Part 14 Acceptance Criteria Status Matrix

| Acceptance Criterion | Status | Evidence |
|---|---|---|
| Direct Phase 5.9 code audit completed | **PASS** | `PHASE_5_10_BASELINE_AUDIT.md` (6 real inconsistencies found & fixed) |
| 28 collections reconciled across rules, inventory & migration | **PASS** | Verified dynamically by `src/utils/phase510Ops.test.ts` |
| Business Suite `fetchPage()` & `allow list` org-scoped parity | **PASS** | `firestoreBusinessRepository.ts` + `firestore.rules` (`rules:lint` PASS) |
| Single- & multi-salesman route assignment supported & guarded | **PASS (Code/Unit) / BLOCKED (`NO_JAVA`, Emulator)** | `firestore.rules`, `src/App.tsx`, `src/utils/routes.ts`, `multiAdminPhase59.test.mjs` |
| Full 8-step Auth + Firestore Emulator certification run | **PARTIAL (`Auth PASS` / `Firestore BLOCKED NO_JAVA`)** | Auth Emulator PASS; Firestore Emulator requires JDK 25+ / CI |
| Read-only live inventory (`karavali-feild` vs `karavali-feild-route`) | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** | Tool ready (`scripts/inventory-live-projects.mjs`), awaiting owner ADC run |
| Controlled production backfill on `karavali-feild-route` | **NOT EXECUTED (Tool Ready)** | `scripts/migrate-org-production.mjs` unit-tested, dry-run default |
| Live Admin provisioning with claim-merge preservation | **NOT EXECUTED (Tool Ready)** | `scripts/provision-live-admins.mjs` unit-tested, dry-run default |
| Explicit rules/indexes deploy to `karavali-feild-route` | **NOT EXECUTED** | Zero live deployments performed per safety policy |
| Real 2-device Admin + Salesman acceptance verification | **NOT EXECUTED** | Checklist ready in Go-Live Runbook Stage 7 |
| Financial posting remains disabled in live mode | **PASS** | `KARAVALI_TRUSTED_POST_MODE=live_disabled`; all 10 server-only ledgers `if false` |

---

## 18. Required Owner Actions to Complete Go-Live

1. Push Phase 5.10 changes to GitHub and verify the **8-step JDK 25+ Emulator CI suite** passes green.
2. Run `gcloud auth application-default login` and execute Stage 1 (`node scripts/inventory-live-projects.mjs --compare`).
3. Follow Stages 2–7 of [`docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`](docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md): backup + snapshot → backfill dry-run/apply → Admin UID provisioning + token refresh → explicit `--project karavali-feild-route` indexes & rules deploy → republish → 3-device live acceptance verification.

---

## 19. Final Certification Verdict

`PHASE 5.10 PARTIALLY COMPLETE`  
`MULTI-ADMIN LIVE DATA ACCESS: NOT VERIFIED`  
`PRODUCTION BUSINESS SUITE FINANCIAL POSTING: DISABLED`
