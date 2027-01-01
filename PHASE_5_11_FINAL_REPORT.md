# Karavali Field — Phase 5.11 Final Report
## Controlled Production Cutover, Firestore Index Certification & Multi-Admin Live Synchronisation

**Report Date:** 2026-12-31  
**Primary Published Hostname:** `karavali-field-route.ai.studio`  
**Intended Production Firebase Project:** `karavali-feild-route`  
**Previous Firebase Project (Strictly Read-Only):** `karavali-feild`  
**Local & CI Emulator Project:** `demo-karavali-feild`  
**Forbidden Project (Permanently Blocked):** `kinetic-surface-v4flp`

---

## 1. Executive Verdict

All local engineering certification gates executable inside this container **PASSED** — including the complete query-to-index audit of the revised **22 composite indexes**, individual verification of all **6 removed single-field + `__name__` definitions**, verification of the **4 removed unused Firestore Rules helper functions**, expanded **139/139 unit tests**, `firestore.rules` ESLint (`0` errors, `0` warnings), real Firebase Auth Emulator (`demo-karavali-feild`), Vite production bundle hygiene (`0` `firebase-admin` leaks, authoritative `karavali-feild-route` browser config), and Playwright headless Chromium E2E.

However, **three external environment blockers remain unchanged in this workspace container**:
1. **`NO_JAVA`** — Java JDK 25+ is not installed in the container, blocking local execution of the 8-step Cloud Firestore Emulator suite (automated in `.github/workflows/ci.yml` on Temurin JDK 25).
2. **`NO_AUTHORIZED_CREDENTIALS` (`NO_GCLOUD`)** — No authorized Google Cloud ADC or Firebase CLI session exists in the container, blocking live read-only inventory (`karavali-feild` vs `karavali-feild-route`), remote index export, production backup, migration dry-run/apply, live Admin provisioning, rules/index deployment, and two-Admin + Salesman live cross-device testing.
3. **`NO_GIT`** — No `.git` directory exists in the workspace root, so Git commits, pushes, and remote GitHub Actions CI run links cannot be captured from this container.

Accordingly, **zero live production mutations were attempted**, financial posting remains strictly disabled (`KARAVALI_TRUSTED_POST_MODE=live_disabled`), and live multi-admin synchronisation remains **NOT VERIFIED** pending owner execution of the cutover steps below.

---

## 2. Updated 22-Index Audit

- Full query-to-index matrix documented in [`docs/operations/PHASE_5_11_QUERY_INDEX_AUDIT.md`](docs/operations/PHASE_5_11_QUERY_INDEX_AUDIT.md).
- Every Firestore query across `src/App.tsx`, `src/repositories/firestoreBusinessRepository.ts`, and `src/server/*` was audited directly from source code.
- **All 22 entries** in `firestore.indexes.json` (`SHA-256: 55e2702e612b564903fc0bd0358762bf13468e1529e30a4a730fef42e17a09da`, `fieldOverrides: []`) were certified:
  - **8 active composite indexes** directly serve live org-scoped client queries (`shops` x2, `routes` x2, `visits` x1, `saleEntries` x1, `shopChangeLogs` x1, `saleChangeLogs` x1).
  - **14 pre-provisioned / legacy composite indexes** (`visits`, `saleEntries`, `shopChangeLogs`, `saleChangeLogs`, `salesDocuments` x3, `purchaseDocuments` x2, `payments` x2, `stockMovements` x2, `businessAuditLogs` x1) are valid multi-field definitions (`>= 2` non-`__name__` fields, zero duplicates, valid `COLLECTION` scope).
  - **All 15 Business Suite client paginated queries** (`where('organizationId', '==', orgId), orderBy(documentId()), startAfter(cursor)`) and Admin Field Ops org queries use Firestore's automatic single-field ascending index on `organizationId`.
  - **Server-side reads (`src/server/firebaseAdmin.ts`, `src/server/salesmanReadService.ts`)** issue only bounded `doc(id).get()` and `collection(name).limit(max).get()` calls with in-memory org/salesman filtering (zero compound server queries).
- Automated static certification added in `src/utils/phase511IndexAudit.test.ts` (**PASS**).
- Remote comparison against live `karavali-feild-route` documented in [`PHASE_5_11_REMOTE_INDEX_COMPARISON.md`](PHASE_5_11_REMOTE_INDEX_COMPARISON.md) — **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)**.

---

## 3. Six Removed Index Verification

All 6 removed single-field + `__name__` index definitions were verified individually in [`docs/operations/PHASE_5_11_QUERY_INDEX_AUDIT.md`](docs/operations/PHASE_5_11_QUERY_INDEX_AUDIT.md) (§3):

1. `visits`: `{ organizationId ASC, __name__ ASC }` — Used by `src/App.tsx:1232`; served by automatic single-field `organizationId ASC` (implicit `__name__ ASC`).
2. `visits`: `{ salesmanUid ASC, __name__ ASC }` — Legacy pattern; served by automatic single-field `salesmanUid ASC` (implicit `__name__ ASC`).
3. `saleEntries`: `{ organizationId ASC, __name__ ASC }` — Used by `src/App.tsx:1258`; served by automatic single-field `organizationId ASC` (implicit `__name__ ASC`).
4. `saleEntries`: `{ salesmanUid ASC, __name__ ASC }` — Legacy pattern; served by automatic single-field `salesmanUid ASC` (implicit `__name__ ASC`).
5. `journalEntries`: `{ entryDate DESC, __name__ DESC }` — Legacy/future pattern; served by automatic single-field `entryDate DESC` (implicit `__name__ DESC` matching descending direction).
6. `journalEntries`: `{ reversalOfId ASC, __name__ ASC }` — Legacy/future pattern; served by automatic single-field `reversalOfId ASC` (implicit `__name__ ASC`).

- **Real Firestore Emulator query tests** exercising all 6 removed patterns AND all active org-scoped compound queries were added in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`).
- **Mandatory Live Check:** Before deploying `firestore.indexes.json` to `karavali-feild-route`, the owner must confirm zero single-field index exemptions disable `organizationId`, `salesmanUid`, `entryDate`, or `reversalOfId`.

---

## 4. Four Removed Helper-Function Verification

Verified against `firestore.rules` (`SHA-256: 1781c95afe49d576255ec189b5a3df81a47524384181eb8a12584fa367a15aef`):
- Confirmed absent: `hasValidBizImmutableMeta`, `isPosInt`, `isBizDocStatus`, `isPaymentProjectionOnlyUpdate`.
- Every remaining declared helper function in `firestore.rules` is referenced (`>= 2` occurrences including declaration + call sites) — verified automatically by `src/utils/phase511IndexAudit.test.ts` and `npm run rules:lint` (`0` errors, `0` warnings).

---

## 5. Real Firestore Emulator Results

### Environment Baseline Recheck
- `node --version`: `v22.24.0`
- `npx firebase --version`: `15.39.0`
- `java -version`: **NOT FOUND (`NO_JAVA`)**
- `gcloud version`: **NOT FOUND (`NO_GCLOUD`)**
- `git status` / `git remote -v`: **NO `.git` DIRECTORY (`NO_GIT`)**

### Suite Execution Status (`demo-karavali-feild` Only)

| Suite / Step | Runner | Result in Workspace | Notes |
|---|---|---|---|
| Real Firebase Auth Emulator (`tests/emulator/auth.emulator.test.mjs`) | `npm run test:auth-emulator` | **PASS** | Runs natively on Node.js against `demo-karavali-feild` (`127.0.0.1:9099`) |
| 8-Step Full Emulator Suite (`scripts/run-emulator-suite.mjs`) | `npm run test:emulator` | **BLOCKED (`NO_JAVA`, exit 2)** | Requires JDK 25+ (`MIN_JAVA_MAJOR = 25`); automated in `.github/workflows/ci.yml` |
| Step 2/8: `firestore.rules.test.mjs` | Firestore Emulator | **BLOCKED (`NO_JAVA`)** | Static `npm run rules:lint` **PASS** (`0` errors, `0` warnings) |
| Step 3/8: `tests/emulator/multiAdminPhase59.test.mjs` (Tests A, A2, B1, B2, C, D, E, G, H) | Firestore Emulator | **BLOCKED (`NO_JAVA`)** | Expanded in Phase 5.11 with Test A2 (Admin B product → Admin A; Admin A route → Admin B) & Test H (6 removed + 22 composite index queries) |
| Step 4/8: `tests/emulator/firestore.business.integration.test.mjs` | Firestore Emulator | **BLOCKED (`NO_JAVA`)** | Ready for JDK 25+ CI |
| Step 5/8: `tests/emulator/trusted.server.e2e.test.mjs` | Auth + Firestore Emulators | **BLOCKED (`NO_JAVA`)** | Ready for JDK 25+ CI |
| Steps 6–8/8: 18-col JSON & 28-col Native Export/Import Drills | Firestore Emulator | **BLOCKED (`NO_JAVA`)** | Ready for JDK 25+ CI |
| Unit Test Suite (`npm run test:unit`) | Node 22 `tsx --test` | **PASS (139/139)** | Includes Phase 5.11 index, rules, boundary & actor-safety suite |
| Playwright Headless Chromium E2E (`npm run test:e2e`) | Chromium | **PASS** | Admin desktop + Salesman mobile (`390×844`) + fail-closed 503 banners |

---

## 6. Live Source-of-Truth Decision

**Status:** `PENDING — BLOCKED (NO_AUTHORIZED_CREDENTIALS)`

- Cannot be assumed that `karavali-feild-route` already contains the real operational shops, routes, salesman profiles, or master data until the owner runs `node scripts/inventory-live-projects.mjs --compare` with authorized ADC credentials.
- `karavali-feild` MUST remain strictly read-only.
- **Hard Rule:** Do NOT run migration, Admin provisioning, or rules/index deployment until the source-of-truth inventory confirms where live data resides.

---

## 7. Both Firebase Project Inventories

**Status:** `BLOCKED (NO_AUTHORIZED_CREDENTIALS)` — Verified exit code `2` from `node scripts/inventory-live-projects.mjs --compare`.

| Project | Role | Inventory Status |
|---|---|---|
| `karavali-feild` | Previous live project (strictly read-only) | **Not Scanned (`NO_AUTHORIZED_CREDENTIALS`)** |
| `karavali-feild-route` | Authoritative production target | **Not Scanned (`NO_AUTHORIZED_CREDENTIALS`)** |
| `kinetic-surface-v4flp` | Permanently forbidden | **Hard-Blocked (`FORBIDDEN_PROJECT_BLOCKED`)** |

---

## 8. Twenty-Eight-Collection Reconciliation

- Static registry parity across `firestore.rules`, `scripts/inventory-live-projects.mjs`, and `scripts/migrate-org-and-shops.mjs` is **100% PASS** (`28/28` collections: 25 domain collections + 3 system/ephemeral collections `activeVisits`, `idempotencyKeys`, `migrationManifests`, verified in `src/utils/phase510Ops.test.ts`).
- Live per-collection document counts across `karavali-feild` and `karavali-feild-route` remain **PENDING (`NO_AUTHORIZED_CREDENTIALS`)**.

---

## 9. Backup Verification

**Status:** `NOT EXECUTED — BLOCKED (NO_AUTHORIZED_CREDENTIALS)`

- No live Firestore export to an owner-owned GCS bucket has been executed from this container.
- Local Emulator export drills (`scripts/full-emulator-export-import-drill.mjs`) are NOT counted as production backup proof.
- Exact `gcloud firestore export` and verification procedure documented in [`PHASE_5_11_MIGRATION_DRY_RUN.md`](PHASE_5_11_MIGRATION_DRY_RUN.md).

---

## 10. Organisation Backfill Results

**Status:** `NOT EXECUTED — BLOCKED (NO_AUTHORIZED_CREDENTIALS)`

- Full 5-category dry-run and approval procedure documented in [`PHASE_5_11_MIGRATION_DRY_RUN.md`](PHASE_5_11_MIGRATION_DRY_RUN.md).
- `scripts/migrate-org-production.mjs` remains dry-run by default and strictly locked to `karavali-feild-route` with `--confirm-project=karavali-feild-route` on `--apply`.
- Zero live Firestore documents were modified.

---

## 11. Admin Provisioning Results

**Status:** `NOT EXECUTED — BLOCKED (NO_AUTHORIZED_CREDENTIALS)`

### Script Inspection & Actor/Target Hardening (Phase 5.11 Section 7)
- Inspected `scripts/provision-live-admins.mjs` (dry-run by default, ADC-only, 5-UID max cap, claim-preserving `mergeAdminCustomClaims`, profile-preserving merge writes to `users/{uid}` and `admins/{uid}`, 3-layer post-write verification, zero PII logging).
- **Bootstrap Actor Safety Check Added:** Updated `assertAdminProvisionPolicy()` so that passing a target UID as `--actor-uid` is **rejected by default** (`SELF_ACTOR_REQUIRES_EXPLICIT_ACK`) unless `--allow-self-bootstrap` is explicitly acknowledged. For first-time bootstrapping on `karavali-feild-route`, omit `--actor-uid` so the distinct operator audit ID `cli_owner_adc` is recorded as `grantedByUid` / `updatedByUid` (verified by `src/utils/phase511IndexAudit.test.ts`).
- Confirmed `POST /api/admin/users/provision` requires an already-provisioned Admin token and does NOT act as a self-bootstrap endpoint.

### Exact Owner-Run Procedure (`karavali-feild-route` Only)
```bash
# 1. Dry-run inspection with exact Firebase Auth UIDs from karavali-feild-route (do NOT reuse UIDs from karavali-feild)
node scripts/provision-live-admins.mjs \
  --project=karavali-feild-route \
  --uids=<ADMIN_1_UID>,<ADMIN_2_UID> \
  --json

# 2. Controlled apply after owner approval (records distinct ADC operator `cli_owner_adc`)
node scripts/provision-live-admins.mjs \
  --project=karavali-feild-route \
  --confirm-project=karavali-feild-route \
  --uids=<ADMIN_1_UID>,<ADMIN_2_UID> \
  --apply \
  --json
```
After provisioning, each Admin must force-refresh their ID token (`getIdToken(true)` / click **Refresh Permissions** in Settings → System Diagnostics or sign out and back in).

---

## 12. Firestore Rules Deployment Status

**Status:** `NOT DEPLOYED FROM WORKSPACE — PENDING GATES A–E & OWNER APPROVAL`

- Local `firestore.rules` (`SHA-256: 1781c95afe49d576255ec189b5a3df81a47524384181eb8a12584fa367a15aef`) passes `npm run rules:lint` with `0` errors and `0` unused-function warnings.
- **Required Deployment Order:** Deploy indexes FIRST (`firebase deploy --only firestore:indexes --project karavali-feild-route`), wait for all 22 composite indexes to reach `READY`, THEN deploy rules separately (`firebase deploy --only firestore:rules --project karavali-feild-route`). Never run bare `firebase deploy`.

---

## 13. Composite Index Deployment Status

**Status:** `NOT DEPLOYED FROM WORKSPACE — PENDING REMOTE COMPARISON & OWNER APPROVAL`

- Local `firestore.indexes.json` (`22` composite indexes, `SHA-256: 55e2702e612b564903fc0bd0358762bf13468e1529e30a4a730fef42e17a09da`) is certified free of redundant single-field + `__name__` pairs that previously triggered `HTTP 400`.
- Must run [`PHASE_5_11_REMOTE_INDEX_COMPARISON.md`](PHASE_5_11_REMOTE_INDEX_COMPARISON.md) comparison and confirm zero single-field index exemptions before deploying.

---

## 14. Published Application Release Details

**Republish Status:** `NOT REPUBLISHED (Awaiting Owner Approval & Gates A–F)`

| Check | Local Build Verification Result |
|---|---|
| Target Published URL | `https://karavali-field-route.ai.studio` (not probed/republished from container) |
| TypeScript (`npm run lint`) | **PASS** (`0` errors) |
| Vite 8 Production Bundle (`npm run build`) | **PASS** |
| Browser Bundle `firebase-admin` Leak Check | **PASS** (`0` matches in `dist/assets/`) |
| Browser Bundle Project ID Check | **PASS** (`karavali-feild-route.firebaseapp.com` present; `0` matches for `karavali-feild.firebaseapp.com` or `kinetic-surface-v4flp.firebaseapp.com`) |
| Production Financial Posting Mode | **DISABLED** (`KARAVALI_TRUSTED_POST_MODE=live_disabled` → HTTP `503`) |

---

## 15. Two-Admin Test Evidence

**Status:** `NOT VERIFIED (Pending Live Cutover & Two Physical Admin Devices)`

- Cannot be proven using Preview Mode or two tabs in the same browser.
- Required live procedure (Admin A phone + Admin B phone on `karavali-field-route.ai.studio`, verifying `karavali-feild-route`, `(default)`, `org_karavali_default`, `source: server`, bidirectional shop/route/product visibility) is documented in Phase 5.11 Workstream H and `docs/operations/PHASE_5_10_GO_LIVE_AND_ROLLBACK_RUNBOOK.md`.

---

## 16. Salesman Shop Creation Evidence

**Status:** `NOT VERIFIED ON LIVE DEVICES (Local Unit & E2E PASS; Firestore Emulator Ready for JDK 25+ CI)`

- Code & rules enforce instant `status: 'active'` shop creation without approval workflow for both Admins and assigned Salesmen (single- and multi-salesman routes).
- Live physical Salesman phone + two Admin phones cross-device check remains pending after live cutover.

---

## 17. Financial Safety Confirmation

**Status:** `VERIFIED & ENFORCED`

- `.env.example` preserves:
  - `KARAVALI_EMULATOR_PROJECT_ID=demo-karavali-feild`
  - `EMO_PROJECT_ID=demo-karavali-feild`
  - `KARAVALI_TRUSTED_POST_MODE=live_disabled`
- Live invoice posting, purchase posting, payments, stock adjustments, stock transfers, journal reversals, and direct browser financial ledger mutations remain **strictly disabled**.
- All **10 server-only financial/audit collections** (`payments`, `expenses`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`) retain direct client write denial (`allow write: if false`) in `firestore.rules`.

---

## 18. GitHub and CI Evidence

**Status:** `BLOCKED (NO_GIT)` in workspace container.

- Confirmed `git status` fails with `fatal: not a git repository` in `/app/applet`.
- `.github/workflows/ci.yml` is verified ready with Node 22 + Temurin JDK 25 + full **8-step** Emulator suite (`npm run test:emulator`, updated step label from `7-step` to `8-step`) + Playwright Chromium E2E + bundle leak checks and zero deploy steps.
- Once synced to the owner's GitHub repository, trigger and record the JDK 25+ CI workflow run URL and pass counts before live Firestore deployment.

---

## 19. Section 13 Acceptance Criteria Matrix & Remaining Blockers

| Area | Required Result | Phase 5.11 Status |
|---|---|---|
| Index configuration | All 22 entries validated against real queries | **PASS (Static + Unit Audit)** |
| Six index removals | Automatic-index and query coverage verified | **PASS (Audit + Emulator Test Added; Live Exemption Check Pending)** |
| Firestore rules | Real Emulator suite passes | **BLOCKED (`NO_JAVA` in container; `rules:lint` PASS; Ready for JDK 25+ CI)** |
| Multi-admin tests | Actual Firestore Emulator execution passes | **BLOCKED (`NO_JAVA` in container; Ready for JDK 25+ CI)** |
| Business transaction tests | Actual Firestore Emulator execution passes | **BLOCKED (`NO_JAVA` in container; Ready for JDK 25+ CI)** |
| Live project inventory | Both projects compared read-only | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Source-of-truth | Existing data project identified | **PENDING (Depends on Live Inventory)** |
| 28 collections | Fully accounted for | **PASS (Static Registry); Live Counts PENDING** |
| Legacy data | Organisation migration classified and verified | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Backup | Real production backup verified | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Admin provisioning | Both approved Admin UIDs verified | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Rules deployment | Exact target project confirmed | **PENDING (Awaiting Gates A–E + Owner Approval)** |
| Index deployment | Required indexes READY | **PENDING (Awaiting Remote Comparison + Owner Approval)** |
| Web republish | Correct production Firebase project | **PENDING (Local Build Certified; Republish Awaits Owner Approval)** |
| Two Admin devices | Shared records verified | **NOT VERIFIED (Pending Live Cutover)** |
| Salesman device | Instant active shop verified | **NOT VERIFIED (Pending Live Cutover)** |
| Financial posting | Remains disabled | **PASS (`live_disabled` Enforced)** |
| GitHub | Commit and CI evidence recorded | **BLOCKED (`NO_GIT` in container)** |

### Remaining Blockers (Owner Action Required)
1. **Sync & Run JDK 25+ GitHub Actions CI:** Push workspace changes to GitHub and confirm `.github/workflows/ci.yml` passes all 8 Emulator steps on `demo-karavali-feild` (including the expanded `multiAdminPhase59.test.mjs` Tests A2 and H).
2. **Owner ADC Inventory & Remote Index Comparison:** From an owner-authenticated shell (`gcloud auth application-default login` + `firebase login`), run `scripts/inventory-live-projects.mjs --compare` and `firebase firestore:indexes --project karavali-feild-route` to establish source-of-truth and verify zero single-field index exemptions.
3. **Owner-Approved Production Cutover Sequence on `karavali-feild-route`:** Verify GCS production backup → run `scripts/migrate-org-production.mjs` dry-run & approved `--apply` (if needed) → run `scripts/provision-live-admins.mjs` dry-run & approved `--apply` for both real Admin UIDs → deploy indexes first (`--only firestore:indexes`), wait for `READY`, then deploy rules (`--only firestore:rules`) → republish `karavali-field-route.ai.studio` → execute the 3-phone live cross-device acceptance test (Admin A + Admin B + Salesman).

---

## Final Verdicts

PHASE 5.11 PARTIALLY COMPLETE

MULTI-ADMIN LIVE DATA ACCESS: NOT VERIFIED

SALESMAN INSTANT SHOP CREATION: NOT VERIFIED

PRODUCTION BUSINESS SUITE FINANCIAL POSTING: DISABLED
