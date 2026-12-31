# Karavali Field — Phase 5.8 Final Certification Report

**Phase:** 5.8 — Firebase Project Alignment, Cloud Run Stabilisation, Authentication & Secure Live Application Certification  
**Date:** 2026-12-30  
**Scope:** Align browser Firebase configuration to `karavali-feild-route`, resolve Node.js 22 native ESM Cloud Run startup crashes, harden server health/readiness and same-origin controls, maintain fail-closed live trusted posting (`live_disabled`), preserve strict `firestore.rules`, verify locally, and document all operational and manual release steps without auto-deploying or migrating live data.

---

## 1. Executive Verdict

- **Phase 5.8 Status:** **`PHASE 5.8 PARTIALLY COMPLETE`**
- **Business Suite Release Status:** **`PRODUCTION BUSINESS SUITE RELEASE: NOT READY`**

All code, runtime stabilisation, Firebase project alignment (`karavali-feild-route`), security hardening, TypeScript/Vite build, `firestore.rules` static lint, 118/118 unit tests, real Firebase Auth Emulator suite (`demo-karavali-feild`), real Playwright headless Chromium browser E2E, and real Node.js 22 production `node server.ts` smoke tests **PASSED** inside the workspace.

Phase 5.8 is honestly classified as **PARTIALLY COMPLETE** (not fully complete) due to three concrete container/environment boundaries that cannot be executed inside this workspace:
1. **Firestore Emulator re-run (`npm run test:emulator`) is `BLOCKED (NO_JAVA)`** inside this container because Java (JDK 25+) is not installed (`exit code 2`). Auth Emulator, unit tests, Playwright E2E, and rules static lint all ran and passed locally; full 7-step Emulator verification requires running `.github/workflows/ci.yml` or a local machine with JDK 25+.
2. **Live Cloud Run inspection (`gcloud`) is unavailable** in this container (`gcloud: not installed`), so the live `karavali-field-route` Cloud Run revision metadata, environment variables, and owning GCP project could not be queried directly.
3. **GitHub commit and push could not be executed** because this workspace has no `.git` directory, no remote configured, and no GitHub credentials (`git status` → `fatal: not a git repository`).

---

## 2. Firebase Project Identity Findings

A full codebase audit established strict separation across all four Firebase project identifiers:

| Project ID | Role | Repository Status |
|---|---|---|
| `karavali-feild-route` | Authoritative browser Firebase Web App project | Configured as the single browser target in `src/firebase.ts` (`VITE_FIREBASE_*` build-time overrides optional). Hard-blocked from Emulator scripts (`scripts/check-emulator-env.mjs`) and trusted server (`src/server/firebaseAdmin.ts` → `PRODUCTION_PROJECT_BLOCKED`). |
| `demo-karavali-feild` | Local Auth & Firestore Emulator project ONLY | Active default in `KARAVALI_EMULATOR_PROJECT_ID`, `EMO_PROJECT_ID`, `src/utils/businessEnv.ts`, `src/server/firebaseAdmin.ts`, and `scripts/check-emulator-env.mjs`. |
| `karavali-feild` | Previously configured production project | Left **completely untouched**. Removed from active browser config and explicitly retained in `BLOCKED_PRODUCTION_PROJECT_IDS` (`src/server/firebaseAdmin.ts`) and `FORBIDDEN_PROJECT_IDS` (`scripts/check-emulator-env.mjs`). Zero legacy `karavali-feild.firebaseapp.com` references remain in `dist/assets/`. |
| `kinetic-surface-v4flp` | Forbidden AI Studio template project | Hard-blocked in `src/firebase.ts`, `src/utils/businessEnv.ts`, `src/server/firebaseAdmin.ts`, `scripts/check-emulator-env.mjs`, and `.github/workflows/ci.yml`. |

**Unused Template Config Audit (`firebase-applet-config.json`):**
- `/firebase-applet-config.json` exists in the repository root from the AI Studio workspace scaffold and contains the legacy template project reference (`kinetic-surface-v4flp`).
- Verified via codebase search and production bundle inspection that `firebase-applet-config.json` is **never imported or loaded** by any file in `src/`, `server.ts`, or `dist/`.
- Per Phase 5.8 safety rules, it was not deployed or modified with live credentials; it remains isolated and unreferenced.

---

## 3. Exact Browser Firebase Project Used

- **Authoritative File:** `/src/firebase.ts` (single `initializeApp` guarded by `getApps()`)
- **Project ID:** `karavali-feild-route`
- **Auth Domain:** `karavali-feild-route.firebaseapp.com`
- **Storage Bucket:** `karavali-feild-route.firebasestorage.app`
- **Messaging Sender ID:** `954577863974`
- **App ID:** `1:954577863974:web:f0b6fe0bf77ef4c3d06de7`
- **Measurement ID:** `G-9BLL1FH1JF`
- **Build-Time Override Support:** Optional `VITE_FIREBASE_*` environment variables documented in `.env.example`, with a runtime throw if `projectId === 'kinetic-surface-v4flp'`.
- **Bundle Verification (`dist/assets/`):**
  - `karavali-feild-route.firebaseapp.com`: **1 match** (single authoritative config)
  - `karavali-feild.firebaseapp.com`: **0 matches**
  - `kinetic-surface-v4flp.firebaseapp.com`: **0 matches** (the 5 occurrences of string literal `kinetic-surface-v4flp` in the bundle are the explicit `FORBIDDEN_FIREBASE_PROJECT_ID` hard-block checks)
  - `firebase-admin`: **0 matches**

---

## 4. Existing `karavali-feild` Handling

- Left **100% untouched** — zero reads, zero writes, zero rule deployments, zero data migrations.
- Explicitly added to `BLOCKED_PRODUCTION_PROJECT_IDS` (`new Set(['karavali-feild-route', 'karavali-feild'])`) in `src/server/firebaseAdmin.ts` and retained in `FORBIDDEN_PROJECT_IDS` in `scripts/check-emulator-env.mjs`.
- Updated user-facing UI hints (`src/App.tsx`, `src/i18n/businessTranslations.ts` across EN/KN/HI) and `src/utils/businessEnv.ts` (`TARGET_FIREBASE_PROJECT_ID`) to reference `karavali-feild-route`.

---

## 5. Emulator Project Verification

- **Project ID:** `demo-karavali-feild` (`KARAVALI_EMULATOR_PROJECT_ID=demo-karavali-feild`, `EMO_PROJECT_ID=demo-karavali-feild`).
- `scripts/check-emulator-env.mjs` blocks `karavali-feild`, `karavali-feild-route`, and `kinetic-surface-v4flp`.
- `src/utils/businessEnv.ts` preserves `demo-karavali-feild` as the sole emulator target and rejects live/forbidden projects.
- Verified with unit tests in `src/utils/businessPhase58.test.ts` and real Auth Emulator execution (`npm run test:auth-emulator` → `AUTH_EMULATOR_SUITE_PASS` on `127.0.0.1:9099`).

---

## 6. Cloud Run Owning Google Cloud Project Findings

- **Container Check:** `gcloud` CLI is not installed in the build container (`gcloud: not installed`). The preview runtime exposes only the AI Studio dev container identity (`K_SERVICE=ais-dev-mkhqwosf3jygfr7bdumuco`, `GOOGLE_CLOUD_PROJECT` unset).
- **Direct Evidence Available:** User-provided deployment logs referenced Cloud Run service `karavali-field-route` at `karavali-field-route-256194139872.asia-southeast1.run.app` (and a prior Cloud Logging link under project `active-hue-h3zd3`), while the supplied Firebase Web App belongs to `karavali-feild-route` (project number `954577863974`).
- **Conclusion:** Cloud Run and Firebase may reside in separate Google Cloud projects. No assumptions or credentials were hardcoded; operators must run `gcloud run services describe karavali-field-route --region=asia-southeast1` (documented in `docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md` §6) to confirm the owning GCP project and service account before any future trusted-server ADC activation.

---

## 7. Node.js 22 and TypeScript Runtime Strategy

- **Root Cause Fixed:** Cloud Run failed with `Error [ERR_MODULE_NOT_FOUND]: Cannot find module '/workspace/src/server/firebaseAdmin' imported from /workspace/server.ts` because `package.json` runs `"start": "node server.ts"` natively under Node.js v22 (`v22.24.0` in container), whose native ESM resolver requires explicit file extensions on relative imports.
- **Strategy Implemented:**
  1. Preserved `"start": "node server.ts"` and `"dev": "tsx server.ts"` in `package.json`.
  2. Added explicit `.ts` extensions to all relative imports across `/server.ts`, all 5 modules in `/src/server/*`, and all 8 server-imported modules in `/src/utils/*` (`businessTransactions.ts`, `trustedPostingValidator.ts`, `distributorOps.ts`, `routes.ts`, `billing.ts`, `inventory.ts`, `accounting.ts`, `geo.ts`).
  3. Verified zero non-erasable TypeScript syntax (`enum`, `namespace`, parameter properties) in the server import graph so Node.js 22 native strip-types executes directly without compilation or `tsx` at runtime.
  4. Changed `server.ts` to lazy-import `vite` (`await import('vite')`) strictly in development mode, eliminating `vite` initialization in production Cloud Run containers.
  5. Bound immediately to `0.0.0.0` on `Number(process.env.PORT) || (isProduction ? 8080 : 3000)` with graceful `SIGTERM`/`SIGINT` shutdown and zero fail-fast exit when `KARAVALI_TRUSTED_POST_MODE=live_disabled`.
  6. Full static type-checking remains enforced by `npm run lint` (`tsc --noEmit`).

---

## 8. Server Startup Test Results

Verified directly by starting the production server with Node.js v22.24.0:  
`PORT=8089 NODE_ENV=production KARAVALI_TRUSTED_POST_MODE=live_disabled node server.ts`

| Probe / Request | Expected | Observed Result |
|---|---|---|
| Startup binding | Binds immediately on `0.0.0.0:8089`, zero `ERR_MODULE_NOT_FOUND`, zero `exit(1)` | **PASS** |
| `GET /healthz` | `200`, `{"ok":true,"status":"alive"}`, `Cache-Control: no-store` | **PASS** (`HTTP 200`) |
| `GET /readyz` | `200`, `frontendReady: true`, `businessTrustedPostingReady: false`, `trustedPostingMode: "disabled"` | **PASS** (`HTTP 200`) |
| `GET /api/health` | `200`, `trustedPostingCommitEnabled: false`, `fail_closed:mode_not_enabled` | **PASS** (`HTTP 200`) |
| `POST /api/business/trusted-post/commit` | `503` (fail-closed) | **PASS** (`HTTP 503`) |
| `GET /api/business/salesman/catalog` | `503` (fail-closed) | **PASS** (`HTTP 503`) |

This same production `node server.ts` smoke test was also added to `.github/workflows/ci.yml`.

---

## 9. Production Static Asset Results

Tested against the live `NODE_ENV=production node server.ts` process serving `dist/`:

| Path | Expected | Observed Result |
|---|---|---|
| `GET /` | `200` (`dist/index.html`) | **PASS** (`HTTP 200`) |
| `GET /business/sales` (nested SPA route) | `200` (`dist/index.html` fallback) | **PASS** (`HTTP 200`) |
| `GET /assets/missing.js` | `404` (never fallback to `index.html`) | **PASS** (`HTTP 404`) |
| `GET /assets/index.js.map` | `404` (source maps blocked) | **PASS** (`HTTP 404`) |
| `GET /.env` | `404` (dotfiles blocked) | **PASS** (`HTTP 404`) |
| `GET /api/unknown` | `404` (JSON 404, not HTML) | **PASS** (`HTTP 404`) |

---

## 10. Authentication Configuration Results

- Single Firebase App initialization in `src/firebase.ts` (`getApps()` guard) configured for `karavali-feild-route` (`authDomain: "karavali-feild-route.firebaseapp.com"`).
- `GoogleAuthProvider` configured with `{ prompt: 'select_account' }`.
- Real Firebase Auth Emulator test suite (`npm run test:auth-emulator`) executed against `127.0.0.1:9099` (`demo-karavali-feild`) and passed (`AUTH_EMULATOR_SUITE_PASS`), verifying real ID token validation (`verifyIdToken(token, true)`), token revocation, disabled account rejection (`HTTP 401`), inactive directory rejection (`HTTP 403`), and role conflict blocking (`HTTP 403`).

---

## 11. Authorized-Domain Checklist

Manual Firebase Console configuration for **`karavali-feild-route`** → Authentication → Settings → **Authorised domains**:

- [x] `localhost` (Default — observed in user's Firebase Console screenshot)
- [x] `karavali-feild-route.firebaseapp.com` (Default — observed in user's screenshot)
- [x] `karavali-feild-route.web.app` (Default — observed in user's screenshot)
- [x] `karavali-field-route.ai.studio` (Primary published custom domain — observed in user's screenshot)
- [x] `karavali-field-route-256194139872.asia-southeast1.run.app` (Cloud Run hostname — observed in user's screenshot)
- [ ] Review temporary AI Studio preview domains (`ais-dev-*.run.app`, `ais-pre-*.run.app`) and remove any no longer needed before production cutover.

---

## 12. Field Operations Test Results & Migration Inventory

- **Local Preview & E2E Verification:** Full Field Ops + Admin Business Suite + Salesman Mobile flows passed in headless Chromium (`npm run test:e2e`, 14.2s) with zero console errors, zero cost/margin leakage to Salesman DOM, and intact `localStorage` persistence (`beatadda_*`, 16 `beatadda_preview_biz_*`, `karavali_biz_env_mode`).
- **Live Firestore Field Ops Writes:** Not executed against `karavali-feild-route` or `karavali-feild` per Phase 5.8 prohibitions (zero live mutations, zero data migration).
- **Collection Inventory Documented:** All 10 Field Operations collections (`admins`, `users`, `shops`, `routes`, `visits`, `saleEntries`, `routeLogs`, `shopChangeLogs`, `saleChangeLogs`, plus local `syncQueue`) and 18 Business Suite collections are inventoried in `docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md` §7.

---

## 13. Rules and Indexes Review

- **`firestore.rules` (931 lines):** Reviewed and verified intact. Static lint (`npm run rules:lint`) passed with **0 errors**.
  - Strict fail-closed `isAdmin()` remains unchanged: requires `request.auth.token.role == 'admin'` **AND** `admins/{uid}` **AND** active `users/{uid}` (`role == 'admin'`, `active == true`).
  - No email-based bypass or weakening was introduced.
  - Direct client writes to authoritative financial/stock/audit collections remain denied.
- **`firestore.indexes.json`:** Verified valid JSON defining **18 composite indexes** across `visits`, `saleEntries`, `shopChangeLogs`, `saleChangeLogs`, `salesDocuments`, `purchaseDocuments`, `payments`, `stockMovements`, `journalEntries`, and `businessAuditLogs`.
- **Deployment Status:** **NOT DEPLOYED.** Manual approval and `firebase deploy --only firestore:rules,firestore:indexes` targeting `karavali-feild-route` remain required by an authorized operator.

---

## 14. Trusted API Fail-Closed & Origin Security Verification

- **Fail-Closed Mode:** `KARAVALI_TRUSTED_POST_MODE` defaults to `live_disabled`. Calling any `/api/business/*` route returns `HTTP 503` without touching Firebase Admin SDK or live Firestore.
- **Explicit Same-Origin Allowlist (`src/server/trustedApp.ts`):**
  - Removed arbitrary `Host` and `X-Forwarded-Host` origin trust.
  - Enforces explicit allowlist (`https://karavali-field-route.ai.studio`, `https://karavali-field-route-256194139872.asia-southeast1.run.app`, validated `APP_URL`, validated comma-separated `ALLOWED_ORIGINS` rejecting `*`, and loopback dev origins).
  - Verified against live production `node server.ts`:
    - `Origin: https://karavali-field-route.ai.studio` → **HTTP 200**
    - `Origin: https://evil.example` + `X-Forwarded-Host: evil.example` → **HTTP 403 (`ORIGIN_NOT_ALLOWED`)**
  - Covered by unit tests in `src/utils/businessPhase58.test.ts`.

---

## 15. Emulator, Unit, Security & Playwright Test Results

| Suite | Command | Result | Details |
|---|---|---|---|
| TypeScript type-check | `npm run lint` | **PASS** | 0 errors (`tsc --noEmit`) |
| Production build | `npm run build` | **PASS** | Vite 8 SPA + PWA bundle generated |
| Firestore Rules lint | `npm run rules:lint` | **PASS** | 0 errors (`eslint firestore.rules`) |
| Unit tests | `npm run test:unit` | **PASS** | **118 / 118 passed, 0 failed** (113 prior + 5 new Phase 5.8 tests in `src/utils/businessPhase58.test.ts`) |
| Auth Emulator suite | `npm run test:auth-emulator` | **PASS** | `AUTH_EMULATOR_SUITE_PASS` on `127.0.0.1:9099` (`demo-karavali-feild`) |
| Browser E2E (Chromium) | `npm run test:e2e` | **PASS** | `ok 1` (14.2s — Admin desktop, Salesman mobile, fail-closed checks, persistence) |
| Node 22 prod server smoke | `NODE_ENV=production node server.ts` | **PASS** | All health/readiness/SPA/404/503/origin checks passed |
| Full 7-Step Firestore Emulator | `npm run test:emulator` | **BLOCKED (`NO_JAVA`)** | Container lacks Java (JDK 25+ required by `firebase-tools@15.39.0`; exited with code 2). Must be run in CI (`.github/workflows/ci.yml`) or a local machine with JDK 25+. |
| Dependency Audit | `npm audit --omit=dev` | **INFO (5 advisories)** | 0 critical, 1 high (`xlsx@0.18.5`, no upstream fix; restricted to client-side admin export/import), 4 moderate (`glob`/`minimatch` via `vite-plugin-pwa@2.0.0` build-time precache only). |

---

## 16. GitHub Commit and Push Evidence

- **Status:** **BLOCKED (Container Environment)**
- **Observed Output:** `git status` → `fatal: not a git repository (or any of the parent directories): .git`
- No `.git` metadata, configured Git remote, or GitHub credentials exist in this build container.
- **Required Action:** Sync or push workspace changes to GitHub from the AI Studio GitHub integration or a local clone, then confirm `.github/workflows/ci.yml` passes (including JDK 25 Firestore Emulator suites and the new Node 22 production startup smoke test).

---

## 17. Outstanding Manual Actions

1. **Sync to GitHub & Run CI:** Push the workspace changes to GitHub and verify `.github/workflows/ci.yml` passes on Node 22 + JDK 25 (which executes the full 7-step `npm run test:emulator` suite that is `NO_JAVA`-blocked in this container).
2. **Inspect Cloud Run Service:** Run `gcloud run services describe karavali-field-route --region=asia-southeast1` to verify the owning GCP project, environment variables (`NODE_ENV=production`, `KARAVALI_TRUSTED_POST_MODE=live_disabled`, `APP_URL`, `ALLOWED_ORIGINS`), and health probes (`/healthz`, `/readyz`).
3. **Redeploy Cloud Run (Operator-Initiated):** Deploy the updated code to `karavali-field-route` and execute the post-deployment smoke checklist in `docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md` §8.
4. **Firebase Console Provisioning (`karavali-feild-route`):**
   - Review and deploy `firestore.rules` and `firestore.indexes.json` after explicit release approval.
   - Provision initial Admin (`role: 'admin'` custom claim + `admins/{uid}` + active `users/{uid}`) and Salesman directory records.
   - Decide whether any existing Field Ops data from `karavali-feild` requires controlled export/import (leave `karavali-feild` untouched until decided).
5. **External Production Business Suite Gates (Unchanged):** Complete Chartered Accountant (CA) GST/ledger sign-off and the 19-device field pilot (`docs/operations/FIELD_PILOT_RUNBOOK.md`) before ever enabling live trusted posting.

---

## 18. Production Safety Confirmation

All Phase 5.8 safety constraints were strictly respected:
- **Zero live financial posting enabled:** `KARAVALI_TRUSTED_POST_MODE` remains `live_disabled` (`HTTP 503`).
- **Zero `firebase deploy` executed:** Neither `firestore.rules` nor `firestore.indexes.json` were deployed automatically.
- **Zero Cloud Run deployments executed:** No live infrastructure mutations were performed.
- **Zero production data modified or migrated:** Both `karavali-feild` and `karavali-feild-route` live databases remain untouched.
- **Zero `firestore.rules` weakening:** Strict Admin claim + `admins/{uid}` + active `users/{uid}` policy remains intact.
- **Zero secrets committed:** No service account keys, private credentials, or `.env` files were added.
- **Zero storage regressions:** All `beatadda_*`, 16 `beatadda_preview_biz_*`, and `karavali_biz_env_mode` keys are preserved unchanged.

---

**`PHASE 5.8 PARTIALLY COMPLETE`**  
**`PRODUCTION BUSINESS SUITE RELEASE: NOT READY`**
