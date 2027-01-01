# Karavali Field — Phase 5.9 Multi-Admin Shared Data Access, Firestore Query Repair & Instant Shop Creation Report

> **Honest Phase 5.9 Verification Verdict:** **`MULTI-ADMIN DATA ACCESS PARTIALLY VERIFIED`**
>
> **Reason for Partial Verification (Full Transparency):**
> - All application code, server-side Admin provisioning, shared `organizationId` query/rule scoping, instant active shop creation, 11-state diagnostics, static security-rules linting (`npm run rules:lint`), TypeScript typecheck (`tsc --noEmit`), Vite 8 production build, **130/130** unit tests, **real Firebase Auth Emulator** (`demo-karavali-feild`), and **real headless Chromium Playwright E2E** passed cleanly with zero errors.
> - Cloud Firestore Emulator runtime execution (`tests/emulator/multiAdminPhase59.test.mjs`, `npm run test:emulator`) is **`BLOCKED (NO_JAVA)`** inside this Linux container (`java: not found`; `firebase-tools` Firestore Emulator requires JDK 21/25+).
> - **Production deployment is still pending:** Neither `firestore.rules`, `firestore.indexes.json`, nor the updated web bundle has been deployed to `karavali-feild-route` / `karavali-field-route.ai.studio`, and live two-phone/cross-browser multi-admin testing must be executed after owner-approved deployment.

---

## 1. Executive Summary

Phase 5.9 repaired four root causes that prevented multi-admin collaboration, hid Firestore errors, and blocked immediate shop onboarding in Karavali Field:

1. **Broken Admin Provisioning:** Client-side promotion previously wrote `users/{uid}` and `admins/{uid}` without setting the Firebase Auth custom claim `{ role: "admin" }`, causing promoted Admins to fail strict `isAdmin()` checks with `permission-denied`. Repaired with a secure server-side provisioning endpoint (`POST /api/admin/users/provision`), client **Refresh Permissions** (`currentUser.getIdToken(true)`), and a dedicated **Account Provisioning Incomplete** diagnostic screen.
2. **Missing Organisation Scoping:** Added a canonical shared organisation boundary (`organizationId`, default `org_karavali_default`) across all 28 Firestore collections, queries, rules, server read/posting services, and composite indexes so every active Admin in the same distributor organisation sees the exact same shops, routes, visits, sales, team directory, and Business Suite records.
3. **Shop Approval Gate Removed:** Eliminated `pending_approval` creation, Pending/Rejected tabs, and Approve/Reject flows everywhere. Both Admins and Salesmen (on assigned routes) now create immediately `active` shops visible across the organisation without losing visibility of any legacy `approved` or `pending_approval` shop records.
4. **Silent Failure Swallowing Replaced with 11-State Diagnostics:** Stopped converting failed `onSnapshot` listeners into empty lists (`[]`). Added an Admin-only **System Diagnostics Panel** showing project/database alignment, authoritative identity/organisation claims, collection query state (`server` vs `cache` vs `local`), error codes, and a live **Test Server Read** probe without ever exposing API keys or auth tokens.

---

## 2. Part 1 Codebase Audit & Root-Cause Diagnosis Table

Populated strictly from real source-code inspection before applying repairs:

| Module | Firestore Project | Collection(s) | Pre-5.9 Query | Pre-5.9 Rule | Real Problem Identified |
|---|---|---|---|---|---|
| `src/App.tsx` (Admin Shops) | `karavali-feild-route` (prev live: `karavali-feild`) | `shops` | `query(collection(db, 'shops'), orderBy('updatedAt', 'desc'))` (no `organizationId` filter; `onSnapshot` error cleared `loadingShops` -> `[]`) | `allow list: if isAdmin();` (requires `token.role == 'admin'` AND active `admins/{uid}` AND active `users/{uid}`) | 1) Admin B promoted via browser lacked `token.role == 'admin'` -> `permission-denied` swallowed as empty list (`[]`). 2) No `organizationId` isolation. 3) Shop creation defaulted to `pending_approval` for salesmen. |
| `src/App.tsx` (Routes) | `karavali-feild-route` | `routes` | `query(collection(db, 'routes'), orderBy('updatedAt', 'desc'))` (Admin) / `where('salesmanUid', '==', uid)` (Salesman) | `allow list: if isAdmin() || resource.data.salesmanUid == request.auth.uid;` | No `organizationId` filter; `RoutesAdminView` hid any shop whose `status !== 'approved'`; `onSnapshot` errors swallowed silently. |
| `src/App.tsx` (Visits & Sales) | `karavali-feild-route` | `visits`, `saleEntries` | Unscoped collection query for Admin; `where('salesmanUid', '==', uid)` for Salesman | `isAdmin()` or `salesmanUid == request.auth.uid` | No `organizationId` boundary; failed reads left empty arrays with zero user feedback. |
| `src/App.tsx` (Team & Admin Promotion) | `karavali-feild-route` | `users`, `admins` | `handleUpdateUserRole` wrote `users/{uid}` and `admins/{uid}` directly from browser SDK | `isAdmin()` required `token.role == 'admin'` custom claim | Browser SDK cannot set Firebase Auth custom claims -> promoted Admin B got locked out with `permission-denied` on every Admin collection. |
| `src/App.tsx` (Auth Hydration) | `karavali-feild-route` | `users/{uid}`, `admins/{uid}` | `onAuthStateChanged` read `users/{uid}` only; never inspected `getIdTokenResult().claims` or `admins/{uid}` | `isAdmin()` checks all 3 sources | UI rendered Admin shell from `users/{uid}.role == 'admin'` while Firestore rejected every query -> misleading blank dashboard. |
| `src/repositories/firestoreBusinessRepository.ts` | `karavali-feild-route` / `demo-karavali-feild` | 18 Business collections (`parties`, `items`, `warehouses`, `salesDocuments`, etc.) | Unscoped `getDocs(collection(db, name))` | `allow read: if isAdmin();` (ledger writes `if false`) | No `organizationId` stamped on master data writes; `auth_expired` and `missing_index` errors were not explicitly classified. |
| `src/server/authMiddleware.ts` & `src/server/salesmanReadService.ts` | `demo-karavali-feild` (emulator) / `live_disabled` | `users`, `admins`, Business collections | Checked `uid` + `role`, no `organizationId` | Server Admin SDK | `KaravaliActor` had no `organizationId`; server reads/commits did not enforce cross-organisation isolation. |
| `src/components/ShopFormModal.tsx` & `src/components/ShopMap.tsx` | N/A (UI) | `shops` | Salesman submit set `status: 'pending_approval'`; UI had `Pending`/`Rejected` tabs & `Approve`/`Reject` actions | `status in ['approved', 'pending_approval', 'rejected']` | Blocked immediate activation of newly added shops and broke direct salesman shop creation. |

---

## 3. Firebase Project & Data Source Verification

| Identity | Project ID | Purpose | Status in Phase 5.9 |
|---|---|---|---|
| Browser Web App (`src/firebase.ts`) | `karavali-feild-route` | Owner's authoritative Firebase Web App project (`karavali-field-route.ai.studio`) | Preserved and exposed in Admin System Diagnostics (`firebaseApp.options.projectId`, database `(default)`). |
| Local Emulator Suite | `demo-karavali-feild` | Isolated local Auth + Firestore Emulator (`KARAVALI_EMULATOR_PROJECT_ID=demo-karavali-feild`, `EMO_PROJECT_ID=demo-karavali-feild`) | Preserved unchanged; verified in `npm run test:auth-emulator`. |
| Previous Live Project | `karavali-feild` | Legacy live Firebase project | **Untouched.** Zero reads, writes, copies, overwrites, or migrations executed. |
| Forbidden Project | `kinetic-surface-v4flp` | Hard-blocked non-Karavali project | Hard-blocked in `src/server/firebaseAdmin.ts`, `scripts/check-emulator-env.mjs`, and `scripts/migrate-org-and-shops.mjs`. |
| Deployed Trusted Backend Mode | `KARAVALI_TRUSTED_POST_MODE=live_disabled` | Fail-closed safety gate for production | Preserved unchanged (`HTTP 503` on `/api/business/trusted-post/commit` and `/api/admin/users/provision` when disabled). |

**Project Migration Inventory Note:** Whether existing business records in `karavali-feild` need migration to `karavali-feild-route` must be confirmed by the owner via read-only inspection (`scripts/migrate-org-and-shops.mjs --dry-run`) against an authorized admin terminal. No production data was copied or migrated during this phase.

---

## 4. Admin Provisioning Repair

- **Server-Side Provisioning Service (`src/server/adminProvisioningService.ts`) & Endpoint (`POST /api/admin/users/provision` in `src/server/trustedApp.ts`):**
  - Verifies the caller via `requireFirebaseIdentity` + `requireActiveKaravaliUser` + `requireKaravaliRole(['admin'])`.
  - Resolves target user from Firebase Auth (`getUser` / `getUserByEmail`) — rejects unknown or disabled Firebase Auth users.
  - Sets custom claims `{ role, organizationId: actor.organizationId }` preserving existing role-claim schema (`role: "admin"` / `"salesman"`).
  - Synchronizes `users/{targetUid}` and `admins/{targetUid}` atomically (removes/deactivates `admins/{targetUid}` when demoting to salesman or deactivating).
  - Hard-blocks unauthenticated calls (`401`), salesman self-escalation (`403`), admin self-demotion/self-deactivation (`400 SELF_MODIFICATION_BLOCKED`), and cross-organisation modification (`403 CROSS_ORG_MODIFICATION_DENIED`).
- **Auth Status Endpoint (`GET /api/admin/auth-status`):** Returns safe verified identity + claim presence DTO (zero tokens/secrets).
- **Client Token Refresh & Incomplete Provisioning Gate (`src/App.tsx`, `src/utils/trustedApiClient.ts`, `src/components/TeamView.tsx`):**
  - `loadAuthoritativeFirebaseUser` inspects `fbUser.getIdTokenResult()` + `users/{uid}` + `admins/{uid}` via `diagnoseAdminProvisioning`.
  - Incomplete provisioning displays the **Account Provisioning Incomplete** blocking screen with exact issue codes (`missing_custom_claim`, `missing_admin_record`, `inactive_admin_record`, `missing_user_profile`, `inactive_user_profile`, `organization_mismatch`, `role_conflict`) and a **Refresh Permissions** button (`currentUser.getIdToken(true)`).
  - When `live_disabled` returns `503`, Team management informs the Admin explicitly that Firebase Auth custom claims could not be written remotely.

---

## 5. Shared Organisation Data Model & Scoping

- **New Pure Shared Module (`src/utils/organization.ts`):**
  - Canonical default: `DEFAULT_ORGANIZATION_ID = 'org_karavali_default'`.
  - `resolveAuthoritativeOrganizationId` fails closed on disagreement between `users/{uid}`, `admins/{uid}`, and `token.organizationId`.
  - `recordBelongsToOrganization` enforces strict cross-organisation isolation while keeping legacy untagged documents readable exclusively for `org_karavali_default`.
- **Frontend & Repository Stamping:**
  - `src/App.tsx` scopes all Admin/Salesman live queries with `where('organizationId', '==', orgId)` and stamps `organizationId` on all created `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `saleEntries`, `saleChangeLogs`, `users`, and `admins` writes.
  - `src/repositories/firestoreBusinessRepository.ts` stamps `organizationId` on Business Suite master-data writes.
- **Server Boundary Enforcement:**
  - `src/server/authMiddleware.ts` attaches authoritative `organizationId` onto `KaravaliActor` and rejects `ORGANIZATION_MISMATCH` (`403`).
  - `src/server/salesmanReadService.ts` and `src/server/trustedPostingService.ts` filter reads and stamp writes with `actor.organizationId` (preserving zero purchase-cost/margin/ledger exposure for Salesmen).

---

## 6. Instant Active Shop Creation (Approval Workflow Removed)

- **Removed Approval UI & Handlers:**
  - Removed `Pending` and `Rejected` tabs, `Approve` / `Reject` buttons, `handleApproveShop`, `handleRejectShop`, and stale "submit for approval" strings from `src/App.tsx`, `src/components/ShopFormModal.tsx`, `src/components/RoutesAdminView.tsx`, `src/components/ShopMap.tsx`, `src/components/LoginView.tsx`, `src/components/RouteMaps.tsx`, `src/utils/shopExport.ts`, and `src/i18n/translations.ts`.
- **Direct Active Creation:**
  - Both Admins and Salesmen create shops directly with `status: 'active'` and `organizationId`.
  - Salesmen must select one of their assigned routes (`permittedRoutes` validated in UI and enforced in `firestore.rules`).
  - Admins can optionally toggle shop status between `active` and `inactive` (`handleToggleShopActive`) without any approval queue.
- **Legacy Compatibility:** `isShopActiveForDisplay` treats `'active'`, `'approved'`, and legacy `'pending_approval'` as active so no existing shops are hidden.

---

## 7. Firestore Security Rules & Composite Indexes

- **`firestore.rules` (Verified with `npm run rules:lint` — 0 errors):**
  - Added `isValidOrgId`, `activeOrgId`, `belongsToActiveOrg`, and `belongsToActiveOrgOrLegacy`.
  - Tightened `isDirectoryAdmin()` to require `token.role == 'admin'`, active `admins/{uid}` (`active != false`), active `users/{uid}`, AND matching `organizationId`.
  - Applied organisation-scoped `allow get` / `allow list` / `allow create` / `allow update` / `allow delete` across all 28 collections (Field Ops + Business Suite).
  - Updated `shops` create rule to require `incoming().status == 'active'`, `belongsToActiveOrg(incoming())`, and for Salesmen: valid assigned `routeId` in the same organisation with `assignedSalesmanUids == [request.auth.uid]`.
  - **Preserved all immutable financial/stock/audit ledger rules:** `allow create, update, delete: if false;` remains strictly intact on `journalEntries`, `stockMovements`, `stockBalances`, `payments`, `expenses`, `cashBankTransfers`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, and posted financial documents.
- **`firestore.indexes.json`:**
  - Added `organizationId` composite indexes for `shops`, `routes`, `visits`, `saleEntries`, `shopChangeLogs`, and `saleChangeLogs` covering every Phase 5.9 `where('organizationId', '==', ...)` + `orderBy(...)` / `array-contains` query.

---

## 8. Firestore Error Handling & 11-State Diagnostics

- **`src/utils/firestoreDiagnostics.ts`:** Classifies all 11 required states (`loading`, `loaded_records`, `loaded_empty`, `permission_denied`, `auth_expired`, `org_membership_missing`, `wrong_project`, `missing_index`, `network_unavailable`, `trusted_server_unavailable`, `preview_local`) and strips secrets via `sanitizeDiagnosticsPayload`.
- **`src/components/SystemDiagnosticsPanel.tsx`:** Admin-only panel mounted in `SettingsView.tsx` showing project ID, `(default)` database ID, auth domain, mode, repository, UID, `organizationId`, custom claim role, `admins/{uid}` status, trusted server API health, per-collection query state (`server` / `cache` / `local`), error codes, last sync time, **Refresh Permissions**, and **Test Server Read** (`getDocsFromServer`).
- **`src/App.tsx`:** Renders an explicit top **Firestore error banner** + Shop Directory error card whenever a Firestore subscription errors (never silently shows "No shops found" on a failed read).

---

## 9. Preview Mode vs Firebase Separation

- Explicit persistent top banner whenever `authMode === 'preview'`: *"Preview Mode (Local Browser Storage) — data stays on this device only and is NOT synced to Firebase project karavali-feild-route."*
- Zero silent fallback from Firebase mode to `localStorage` Preview data.
- Preserved all existing localStorage keys (`beatadda_*`, 16 `beatadda_preview_biz_*`, `karavali_biz_env_mode`).

---

## 10. Read-Only Schema Inventory & Migration Script

- Created `scripts/migrate-org-and-shops.mjs`:
  - Default `--dry-run` is strictly read-only and reports missing `organizationId`, distinct org IDs, legacy `pending_approval` / `approved` shop counts, missing route refs, conflicting creator fields, and unclassifiable records across 25 collections.
  - `--apply` is hard-locked to `demo-karavali-feild` with `FIRESTORE_EMULATOR_HOST` required; live projects (`karavali-feild`, `karavali-feild-route`) and `kinetic-surface-v4flp` are hard-blocked.
  - Safety guards and inventory summary logic verified in `src/utils/multiAdminPhase59.test.ts`.

---

## 11. Automated Test Results (Exact Evidence)

| Verification Suite | Command | Result | Exact Counts / Notes |
|---|---|---|---|
| TypeScript Typecheck | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors across frontend, server, and tests |
| Production Build | `npm run build` (`vite build`) | **PASS** | Clean production SPA + PWA bundle |
| Firestore Rules Static Lint | `npm run rules:lint` (`eslint firestore.rules`) | **PASS** | 0 errors, 0 warnings |
| Unit Test Suite | `npm run test:unit` | **PASS** | **130 / 130 passed** (incl. 9 new Phase 5.9 tests covering org isolation, 11-state diagnostics, incomplete Admin provisioning, secret redaction, server Admin provisioning + Express API auth/401/403/200, Salesman read isolation, and migration guardrails) |
| Real Firebase Auth Emulator | `npm run test:auth-emulator` | **PASS** | **1 / 1 suite passed** (`demo-karavali-feild` on `127.0.0.1:9099`) |
| Headless Chromium Browser E2E | `npm run test:e2e` | **PASS** | **1 / 1 full E2E passed** (Admin Preview banner, zero approval tabs, instant active Admin shop, Admin route creation, Admin System Diagnostics + zero secret leak, Business Suite fail-closed `503`, reload persistence, Salesman `390×844` mobile instant active shop in assigned route + GST invoice + zero overflow) |
| Live Dev Server Visual/DOM Check | `playwright-cli` on `http://localhost:3000` | **PASS** | Verified rendered Login, Shops (`All`/`Active`/`Inactive`), and Settings -> System Diagnostics panel with 0 console errors |
| Firestore Security Rules & Multi-Admin Emulator Suite | `tests/emulator/multiAdminPhase59.test.mjs` & `npm run test:emulator` | **BLOCKED (NO_JAVA)** | Container lacks Java (`java: not found`). Suite is written (Tests A–F: Admin A↔B shared org data, Salesman instant active shop, cross-org isolation, unassigned route rejection, stale admin claim rejection, self-escalation rejection, financial ledger write denial) and ready for JDK 25+ / CI. |

---

## 12. Security & Regression Review

- **Zero weakening of financial ledger rules:** All 11 ledger/stock/audit collections remain `allow create, update, delete: if false;` in `firestore.rules`.
- **Zero client self-escalation:** Clients cannot grant themselves `role: 'admin'` or cross-org membership; server provisioning requires verified Admin custom claim + active `admins/{uid}` + active `users/{uid}` + same `organizationId`.
- **Zero secret exposure:** Diagnostics sanitizer strips API keys, ID tokens, refresh tokens, passwords, and credentials; verified both in unit tests and Chromium DOM assertions (`AIzaSy` absent).
- **Zero Salesman leakage:** Salesmen cannot view Admin System Diagnostics, Business Suite tabs, purchase costs/margins, or other salesmen's routes/stock/invoices.

---

## 13. Files Created & Modified

### Created
- `src/utils/organization.ts`
- `src/utils/firestoreDiagnostics.ts`
- `src/server/adminProvisioningService.ts`
- `src/components/SystemDiagnosticsPanel.tsx`
- `scripts/migrate-org-and-shops.mjs`
- `src/utils/multiAdminPhase59.test.ts`
- `tests/emulator/multiAdminPhase59.test.mjs`
- `docs/architecture/MULTI_ADMIN_DATA_ACCESS.md`
- `docs/operations/FIRESTORE_DATA_DIAGNOSTICS.md`
- `PHASE_5_9_MULTI_ADMIN_AND_SHOP_WORKFLOW_REPORT.md`

### Modified
- `src/types.ts`, `src/businessTypes.ts`, `src/App.tsx`
- `src/components/ShopFormModal.tsx`, `src/components/RoutesAdminView.tsx`, `src/components/ShopMap.tsx`, `src/components/SettingsView.tsx`, `src/components/TeamView.tsx`, `src/components/LoginView.tsx`, `src/components/RouteMaps.tsx`
- `src/i18n/translations.ts`, `src/data/sampleData.ts`, `src/utils/shopExport.ts`, `src/utils/trustedApiClient.ts`
- `src/repositories/firestoreBusinessRepository.ts`
- `src/server/firebaseAdmin.ts`, `src/server/authMiddleware.ts`, `src/server/trustedApp.ts`, `src/server/salesmanReadService.ts`, `src/server/trustedPostingService.ts`
- `firestore.rules`, `firestore.indexes.json`
- `tests/e2e/browser.e2e.test.mjs`, `README.md`

---

## 14. Pending Actions Before Controlled Production Rollout

**Production deployment has NOT been executed.** Before two Admins can share live data on `karavali-field-route.ai.studio`:

1. **Run Full Emulator Suite on JDK 25+ / CI:** Execute `npm run test:emulator` and `firebase emulators:exec --only firestore --project demo-karavali-feild "node --test tests/emulator/multiAdminPhase59.test.mjs"`.
2. **Inventory Live Data (Read-Only):** Confirm whether production data currently lives in `karavali-feild` or `karavali-feild-route` before publishing rules/indexes.
3. **Deploy Firestore Rules & Composite Indexes to `karavali-feild-route`:**
   - `firebase deploy --only firestore:rules,firestore:indexes --project karavali-feild-route`
4. **Provision Both Live Admin Accounts Server-Side:** Ensure Admin A and Admin B both have Firebase Auth custom claim `{ "role": "admin", "organizationId": "org_karavali_default" }`, active `admins/{uid}`, and active `users/{uid}` in `karavali-feild-route`, then tap **Refresh Permissions** on both devices.
5. **Republish Web App & Verify Two-Device Sync:** Republish to `karavali-field-route.ai.studio` and verify via **Settings -> System Diagnostics** (`Test Server Read`) on Phone A and Phone B that both show `karavali-feild-route`, `(default)`, `org_karavali_default`, and `source: server`.

---

## 15. Known Limitations

1. Cloud Firestore Emulator runtime tests could not execute in this container due to `NO_JAVA` (`java: not found`); static ESLint rules validation and real Firebase Auth Emulator tests passed.
2. While `KARAVALI_TRUSTED_POST_MODE=live_disabled`, clicking **Make Admin** in the deployed web app returns `503` for the custom-claim step (explicitly surfaced to the Admin) until the trusted server backend or an authorized Firebase Admin CLI script sets `{ role: "admin", organizationId }`.
3. Existing production Business Suite release blockers (external CA GST review, 19-device field pilot, and production hosting/backup sign-off) remain pending as documented in `README.md`.

---

## 16. Final Verdict

**`MULTI-ADMIN DATA ACCESS PARTIALLY VERIFIED`**

All code, rules, composite indexes, provisioning endpoints, instant active shop flows, 11-state diagnostics, migration guardrails, unit tests (130/130), real Auth Emulator tests, and Playwright Chromium E2E checks are complete and passing. Full Cloud Firestore Emulator execution (`tests/emulator/multiAdminPhase59.test.mjs`) awaits JDK 25+ / CI execution, and controlled deployment to `karavali-feild-route` + live two-device verification remain pending owner execution.
