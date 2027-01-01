# KARAVALI FIELD — PHASE 5.12 FINAL REPORT

**Milestone:** Multi-Admin Organisation Management, Salesman Approval & Field Operations, Google Maps Navigation & Live System Readiness  
**Generated:** 2026-12-31  
**Primary Published Hostname:** `karavali-field-route.ai.studio`  
**Intended Production Firebase Project:** `karavali-feild-route`  
**Legacy Read-Only Firebase Project:** `karavali-feild`  
**Local Emulator Project:** `demo-karavali-feild`  
**Forbidden Project (Permanently Blocked):** `kinetic-surface-v4flp`

---

## 1. Executive Summary

Phase 5.12 establishes and verifies the complete Karavali Field organisational operating model: **one shared distributor organisation (`org_karavali_default`)** with **multiple equally privileged Admins**, **10+ Admin-approved Field Salesmen** (with explicit `pending_approval | active | suspended | rejected` lifecycle and zero hard cap), **instant active shop creation** (no shop approval queue), **mobile-safe redirect Google Sign-In**, and **zero-cost external Google Maps turn-by-turn navigation** (`driving` / `two-wheeler` / `walking`) layered cleanly alongside MapLibre GL JS + OpenStreetMap + OpenFreeMap.

All code-level implementation, static checks, security rules linting, **155/155 unit tests**, **real Firebase Auth Emulator** verification, Vite production bundle hygiene, and **Playwright headless Chromium E2E** verification passed. Because this container lacks Java JDK (`NO_JAVA`) and live Google Cloud credentials (`NO_GCLOUD`), Cloud Firestore Emulator execution and live multi-device cutover on `karavali-feild-route` remain honestly marked as pending owner execution in CI / Cloud Shell.

---

## 2. Environment & Project Boundary Verification

| Project ID | Role | Status in Code & Scripts |
|---|---|---|
| `demo-karavali-feild` | Local & CI Firebase Emulator testing | Allowed (`KARAVALI_EMULATOR_PROJECT_ID`, `EMO_PROJECT_ID`) |
| `karavali-feild-route` | Intended production Firebase project | Browser Firebase config default; live Admin provisioning allowlist target only when explicitly opted-in (`KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled`) |
| `karavali-feild` | Previous Firebase project | Read-only inventory only; blocked from provisioning writes (`LEGACY_PROJECT_BLOCKED`) |
| `kinetic-surface-v4flp` | Forbidden project | Permanently hard-blocked (`FORBIDDEN_PROJECT_BLOCKED`) |

- `KARAVALI_TRUSTED_POST_MODE` remains `live_disabled` in `.env.example` and runtime defaults (`POST /api/business/trusted-post/commit` returns `HTTP 503 TRUSTED_POSTING_UNAVAILABLE`).
- `KARAVALI_ADMIN_PROVISIONING_MODE` defaults to `disabled` (fail-closed) and is cleanly separated from financial posting (`src/server/firebaseAdmin.ts`, `src/server/trustedApp.ts`).

---

## 3. Multi-Admin Equal Permissions Architecture

- Every active Admin in `org_karavali_default` has **100% identical permissions** across Shops, Routes, Visits, Field Sales, Team Management, Products, Warehouses, Stock Allocations, Business Suite Reports, and Admin Diagnostics.
- Zero `isPrimaryAdmin`, `ownerUid`, or first-creator privilege checks exist anywhere in `firestore.rules`, `src/server/*`, or `src/components/*`.
- Admin A and Admin B both pass the strict fail-closed AND check: verified Firebase Auth token + custom claim `{ role: "admin", organizationId }` + active `admins/{uid}` + active `users/{uid}` (`role == "admin"`, `active == true`, `accountStatus == "active"`).
- Server provisioning (`src/server/adminProvisioningService.ts`) enforces:
  - Self-demotion / self-suspension protection (`400 SELF_MODIFICATION_BLOCKED`).
  - Anti-lockout guard preventing removal of the last active Admin (`409 LAST_ADMIN_LOCKOUT_BLOCKED`).
  - Custom claim preservation + `admins/{uid}` sync + `users/{uid}` sync + `revokeRefreshTokens(uid)` on Admin revocation + immutable `businessAuditLogs` entry.
- Architecture documentation: [`docs/architecture/ROLE_AND_PERMISSION_MODEL.md`](docs/architecture/ROLE_AND_PERMISSION_MODEL.md).

---

## 4. Salesman Admin-Approval Lifecycle

- **Self-Registration Default:** Every non-Admin user signing in for the first time creates `users/{uid}` with `{ role: "salesman", active: false, accountStatus: "pending_approval", organizationId: "org_karavali_default" }` (`src/App.tsx`, enforced by `firestore.rules`).
- **Fail-Closed Isolation:** Users with `accountStatus` in `['pending_approval', 'suspended', 'rejected']` or `active !== true` are blocked by:
  - `firestore.rules` (`isActiveSalesman()`, `isActiveDirectoryUser()`) — can read only their own `users/{uid}` document; zero access to org shops, routes, visits, sales, or Business Suite collections; cannot self-approve.
  - `src/server/authMiddleware.ts` (`resolveKaravaliActor()`) — returns `HTTP 403 USER_INACTIVE_OR_PENDING`.
  - `src/App.tsx` — displays clear **Waiting for Admin Approval**, **Account Suspended**, or **Access Request Not Approved** (with optional `rejectionReason`) screens.
- **Admin Lifecycle Actions:** Any active Admin can **Approve** (`accountStatus: 'active'`, `active: true`, sets custom claim `{ role: 'salesman', organizationId }`, records `approvedByUid`/`approvedAt`), **Reject** (`accountStatus: 'rejected'`, `active: false`, records `rejectedByUid`/`rejectedAt`/`rejectionReason`, revokes refresh tokens), **Suspend** (`accountStatus: 'suspended'`, `active: false`, revokes refresh tokens), or **Reactivate** (`accountStatus: 'active'`, `active: true`).

---

## 5. Salesman 10+ Capacity & Team Management Scalability

- Zero hard cap on the number of Salesmen per organisation (Firestore Admin user list limit raised to `250`, server anti-lockout scan `500`, UI supports 10, 20, 50, 200+ seamlessly).
- Pure team utilities (`src/utils/teamManagement.ts`) verified via unit tests (`src/utils/teamManagement.test.ts`) with **15 active + 3 pending + 2 suspended + 2 rejected = 22 salesmen** simultaneously.
- Upgraded `src/components/TeamView.tsx` verified in Chromium E2E (`tests/e2e/browser.e2e.test.mjs`) with **12+ active salesmen + 2 pending salesmen**:
  - 6-card Team Overview KPI strip (`Active Admins`, `Active Salesmen` with `10+ capacity supported`, `Pending Approvals`, `Suspended / Rejected`, `Unassigned Salesmen`, `Active Routes`).
  - Separate **Organisation Admins** and **Field Salesmen** sections.
  - Segmented lifecycle filter tabs (`Active`, `Pending Approval`, `Suspended`, `Rejected`), real-time search (name/email/phone/warehouse), and deterministic **10-per-page pagination** (`Previous` / `Next`, `Showing 11–...`).
  - Mandatory **Confirmation Dialog** before every sensitive role/status transition (`Make Admin`, `Revoke Admin`, `Approve`, `Reject` with optional reason, `Suspend`, `Reactivate`).

---

## 6. Separate Admin & Salesman Interfaces

- **Admin Navigation:** `Shops`, `Routes`, `Sheet`, `Business`, `Team`, `Settings` (including Admin-only `SystemDiagnosticsPanel`).
- **Salesman Navigation:** `Today`, `Shops`, `My Sales`, `My Stock`, `Sheet`, `Settings` — zero Admin navigation links, zero Team Management, zero Business Suite accounting/cost/margin DOM exposure (asserted in Playwright E2E).

---

## 7. Instant Active Shop Creation (Zero Shop Approval Queue)

- Both active Admins and active Salesmen (for their assigned routes) create shops directly with `status: 'active'` (`firestore.rules` enforces `incoming().status == 'active'`).
- No Shop `Pending` or `Rejected` approval tabs exist in the Shop Directory (`tests/e2e/browser.e2e.test.mjs` asserts `count === 0`).
- Salesmen cannot forge `assignedSalesmanUids` outside their assigned route (`isValidSalesmanShopRouteAssignment` in `firestore.rules`).

---

## 8. Google Maps External Navigation Architecture

- **Primary In-App Maps Preserved:** MapLibre GL JS + OpenStreetMap + OpenFreeMap remain untouched.
- **Zero Paid Google Maps APIs / Keys:** Universal URL scheme only (`https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>&travelmode=<mode>&dir_action=navigate`), guarded by unit test rejecting any `@googlemaps/*` or `maps.googleapis.com` references.
- **WGS84 Coordinate Safety (`src/utils/googleMapsNavigation.ts`):** Handles `{ lat, lng }`, Firestore GeoPoint `{ latitude, longitude }`, and MapLibre/GeoJSON `[lng, lat]` strictly without mutating precision or silently swapping invalid coordinates; rejects `NaN`, `Infinity`, out-of-range, and `(0, 0)`.
- **Travel Mode Preference:** Defaults to `driving` and supports `driving`, `two-wheeler`, and `walking` via **Settings → Google Maps navigation mode** (persisted in `beatadda_nav_travel_mode`, synced across all 9 UI placements via `karavali:nav-travel-mode-changed`).
- **9 UI Placements:** Shop Directory cards, Shop Add/Edit modal, Shop Map popup, Today's Route "Navigate to next stop", Today's Route stop cards, Today's Route Map popup, Admin Route cards/visits, Admin Route Builder stops, and Visit Check-In/Check-Out modal.
- Documentation: [`docs/architecture/GOOGLE_MAPS_NAVIGATION.md`](docs/architecture/GOOGLE_MAPS_NAVIGATION.md).

---

## 9. Mobile-Safe Google Sign-In Flow

- `src/utils/authFlow.ts` + `src/firebase.ts` automatically detect touch/mobile/narrow viewports and use `signInWithRedirect(auth, googleProvider)` while retaining `signInWithPopup` on desktop with automatic fallback to `signInWithRedirect` on `auth/popup-blocked` or `auth/popup-closed-by-user`.
- Startup `getRedirectResult(auth)` runs before releasing the unauthenticated login gate with a bounded offline-safe timeout (`1500ms` default / `8000ms` when redirect is pending) and refreshes the ID token (`getIdToken(true)`).

---

## 10. Server-Side Provisioning Separation (`§4.7`)

- `evaluateAdminProvisioningEnv(env)` in `src/server/firebaseAdmin.ts` governs `/api/admin/auth-status` and `/api/admin/users/provision` independently of `evaluateTrustedServerEnv(env)` (`/api/business/trusted-post/commit` and `/api/business/salesman/*`).
- Even when `KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled` is configured on Cloud Run for `karavali-feild-route`, `KARAVALI_TRUSTED_POST_MODE=live_disabled` continues to return `HTTP 503 TRUSTED_POSTING_UNAVAILABLE` on financial posting commits (unit-tested in `src/utils/teamManagement.test.ts`).

---

## 11. Firestore Security Rules & Composite Index Status

- `firestore.rules`: Updated to enforce `accountStatus == 'active'` (or legacy absent) inside `isActiveSalesman()` and `isActiveDirectoryUser()`, allow optional lifecycle fields (`accountStatus`, `approvedByUid`, `approvedAt`, `rejectedByUid`, `rejectedAt`, `rejectionReason`, `assignedWarehouseId`, `photoUrl`) in `isValidUserProfile()`, and lock Salesman self-create to `role == 'salesman' && active == false && (!('accountStatus' in incoming()) || incoming().accountStatus == 'pending_approval')`.
- `npm run rules:lint` (`eslint firestore.rules`): **PASS (0 warnings, 0 errors)**.
- `firestore.indexes.json`: **22 true composite indexes** preserved intact (zero redundant single-field + `__name__` indexes).
- All **10 server-only financial/audit/system collections** remain locked against direct client writes.

---

## 12. Multilingual Localization (EN / KN / HI)

- All new Team Management, Salesman approval/rejection/suspension, pagination, confirmation modal, and Google Maps travel mode labels are synchronized across English (`en`), Kannada (`kn`), and Hindi (`hi`) in `src/i18n/translations.ts`.

---

## 13. Automated Unit Test Results

- Command: `npm run test:unit`
- Result: **PASS — 155 / 155 tests passed, 0 failed, 0 skipped** (8 suites).
- New Phase 5.12 test suites:
  - `src/utils/authFlow.test.ts` (mobile/touch detection, redirect result timeout, popup fallback)
  - `src/utils/googleMapsNavigation.test.ts` (WGS84 validation, GeoJSON `[lng, lat]` conversion, zero paid Google Maps SDK guard)
  - `src/utils/phase512AdminParity.test.ts` (equal multi-Admin parity, anti-lockout `409`, claim merge, audit logging)
  - `src/utils/teamManagement.test.ts` (15+/22 salesmen capacity & pagination, `driving`/`two-wheeler`/`walking` persistence, §4.7 provisioning separation from `live_disabled` financial posting, full Salesman approval/rejection/suspension lifecycle, `revokeRefreshTokens`, `403 USER_INACTIVE_OR_PENDING`)

---

## 14. Real Firebase Auth Emulator Verification (`demo-karavali-feild`)

- Command: `npm run test:auth-emulator` (`tests/emulator/auth.emulator.test.mjs`)
- Result: **PASS (`AUTH_EMULATOR_SUITE_PASS`)** against real Firebase Auth Emulator on `127.0.0.1:9099` (`demo-karavali-feild`).
- Verified live with real Emulator ID tokens & `firebase-admin/auth`:
  - Admin A & Admin B equal authority (`200` / `201`).
  - Pending Salesman, Rejected Salesman, Suspended Salesman -> `403 USER_INACTIVE_OR_PENDING`.
  - Other-Org User -> `403 ORGANIZATION_MISMATCH`.
  - Salesman calling `/api/admin/users/provision` -> `403 ROLE_FORBIDDEN`.
  - Admin B approving Pending Salesman via `POST /api/admin/users/provision` -> custom claim `{ role: "salesman", organizationId: "org_karavali_default" }` written -> fresh sign-in passes `/api/admin/auth-status` (`200`).
  - Admin A revoking Admin B via `POST /api/admin/users/provision` -> `revokeRefreshTokens` invoked -> Admin B's prior token fails with `401 AUTH_TOKEN_REVOKED`.
  - Disabled user -> `401 AUTH_USER_DISABLED`; Role conflict -> `403 ROLE_CONFLICT`; Invalid JWT -> `401 AUTH_TOKEN_INVALID`.

---

## 15. Cloud Firestore Emulator Certification Suite (`NO_JAVA` Blocker)

- Suite: `npm run test:emulator` (including expanded `Test I` in `tests/emulator/multiAdminPhase59.test.mjs` covering Pending & Rejected Salesman rules denial and anti-self-approval).
- Container Status: **BLOCKED (`NO_JAVA`)** — `java` runtime (JDK 25+) is not installed in this build container.
- Automated Execution: Wired in `.github/workflows/ci.yml` on JDK 25+ against `demo-karavali-feild`.

---

## 16. Playwright Headless Chromium Browser E2E Verification

- Command: `npm run test:e2e` (`tests/e2e/browser.e2e.test.mjs`)
- Result: **PASS** (0 uncaught `pageerror`, 0px horizontal overflow on `390×844` mobile viewport).
- Verified in real headless Chromium against built `dist/`:
  - Admin Preview login, EN/KN/HI switcher, Shop Add missing-GPS disabled button -> GPS capture -> active Google Maps URL.
  - Upgraded Team Management: KPI overview strip, separate Admins & Salesmen sections, 12+ active salesmen pagination (`Previous` / `Next`, `Showing 11–...`), Pending Approval -> Approve via Confirmation Modal, Reject with rejection note via Confirmation Modal -> visible in Rejected tab.
  - Settings travel mode selector (`Two-wheeler`) dynamically updates Google Maps navigation links to `travelmode=two-wheeler`.
  - System Diagnostics displays `karavali-feild-route`, `(default)`, `org_karavali_default`, and zero API keys.
  - Financial trusted commit (`POST /api/business/trusted-post/commit`) returns `HTTP 503 TRUSTED_POSTING_UNAVAILABLE`.
  - All 16 `beatadda_preview_biz_*` keys & `karavali_biz_env_mode` survive reload.
  - Mobile Salesman (`390×844`): strict navigation isolation, zero cost/margin/accounting DOM leakage, instant active shop creation (`status: 'active'`), GST invoice with split Cash + UPI collection.

---

## 17. Build, TypeScript & Bundle Hygiene Verification

- `npm run lint` (`tsc --noEmit`): **PASS (0 errors)**
- `npm run build` (`vite build` + PWA): **PASS**
- `npm run rules:lint` (`eslint firestore.rules`): **PASS (0 warnings, 0 errors)**
- Bundle leak check (`grep -rn "firebase-admin" dist/assets/*.js`): **PASS (`BUNDLE_HYGIENE_OK` — 0 matches)**

---

## 18. Live Browser Visual Inspection (Desktop 1440×900 & Mobile 390×844)

- Inspected the running app at `http://localhost:3000` using real Chromium (`playwright-cli`) across desktop (`1440×900`) and mobile (`390×844`), verifying login gate, upgraded Team Management KPI strip, separate Admins/Salesmen sections, Pending Approval / Rejected tabs, confirmation dialog, Settings travel mode selector, zero console errors, and zero mobile horizontal overflow.

---

## 19. Live Production Operations & Manual Cutover Status

Not executed by this agent (strictly owner-gated and blocked by `NO_GCLOUD` in container):
1. Live read-only inventory (`karavali-feild` vs `karavali-feild-route`)
2. Live Firestore backup & `organizationId` backfill on `karavali-feild-route`
3. Live deployment of `firestore.rules` & 22-index `firestore.indexes.json` to `karavali-feild-route`
4. Live server-side Admin custom claim provisioning for initial Admins on `karavali-feild-route`
5. Physical Android / iOS handset Google Maps app handoff verification (`docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md`)

---

## 20. Documentation Deliverables Created / Updated

- [`docs/architecture/ROLE_AND_PERMISSION_MODEL.md`](docs/architecture/ROLE_AND_PERMISSION_MODEL.md)
- [`docs/operations/TEAM_ONBOARDING_AND_ADMIN_MANAGEMENT.md`](docs/operations/TEAM_ONBOARDING_AND_ADMIN_MANAGEMENT.md)
- [`docs/architecture/GOOGLE_MAPS_NAVIGATION.md`](docs/architecture/GOOGLE_MAPS_NAVIGATION.md)
- [`docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md`](docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md)
- [`README.md`](README.md)
- [`PHASE_5_12_FINAL_REPORT.md`](PHASE_5_12_FINAL_REPORT.md)

---

## 21. Residual Risks & Blockers

1. **`NO_JAVA` (Container):** Full 8-step Cloud Firestore Emulator suite (`npm run test:emulator`) must be run in GitHub Actions CI or a JDK 25+ environment to certify `firestore.rules` runtime evaluation (including `Test I` Pending/Rejected Salesman rules).
2. **`NO_GCLOUD` / Owner Cutover Pending:** Live `karavali-feild-route` rules/index deployment, Admin provisioning, and multi-device real-time sync have not been executed yet.
3. **Physical Mobile Handsets Pending:** Google Maps app intent handoff on real Android and iOS devices requires physical device testing per `docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md`.
4. **Financial Posting Intentionally Disabled:** `KARAVALI_TRUSTED_POST_MODE=live_disabled` remains enforced pending CA GST review and formal production financial sign-off.

---

## 22. Repository & Git Status Note

- No `.git` directory is present in `/app/applet` (`NO_GIT` in this workspace environment). All modified and newly created files are saved cleanly on disk and verified via `tsc --noEmit`, `vite build`, `eslint firestore.rules`, `npm run test:unit`, `npm run test:auth-emulator`, and `npm run test:e2e`.

---

## 23. Final Verdicts

```text
PHASE 5.12 PARTIALLY COMPLETE
MULTI-ADMIN EQUAL PERMISSIONS: NOT VERIFIED
SALESMAN ADMIN-APPROVAL WORKFLOW: NOT VERIFIED
SALESMAN 10+ CAPACITY: VERIFIED
GOOGLE MAPS NAVIGATION: NOT VERIFIED
INSTANT ACTIVE SHOP CREATION: NOT VERIFIED
MULTI-DEVICE LIVE SYNCHRONISATION: NOT VERIFIED
PRODUCTION BUSINESS SUITE FINANCIAL POSTING: DISABLED
```

> **Honest Verdict Basis:** `SALESMAN 10+ CAPACITY: VERIFIED` is certified across unit tests (15+/22 salesmen) and real headless Chromium E2E (12+ salesmen pagination, search, lifecycle tabs, and confirmation modal). The remaining live/Firestore-emulator/physical-device verdicts honestly remain `NOT VERIFIED` until the owner executes the JDK 25+ Firestore Emulator suite in CI, runs live cutover on `karavali-feild-route`, and completes physical Android/iOS acceptance testing. `PRODUCTION BUSINESS SUITE FINANCIAL POSTING: DISABLED` remains strictly fail-closed (`live_disabled` -> HTTP `503`).
