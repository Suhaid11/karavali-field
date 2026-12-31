# Phase 5.7 — Repository & Security Baseline Audit

**Date:** 29 December 2026 (IST)  
**Application:** Karavali Field (`Every galli. Every rupee.`)

---

## 1. Existing Implementation Inventory
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS, MapLibre GL JS (OpenFreeMap/OSM), Apache ECharts, `xlsx`, PWA (`vite-plugin-pwa`), English/Kannada/Hindi i18n, custom offline queue v2.
- **Trusted Server (`server.ts` + `src/server/`):** Express 4 + `firebase-admin@14.7.0` (`firebaseAdmin.ts`, `authMiddleware.ts`, `trustedPostingService.ts`, `salesmanReadService.ts`, `trustedApp.ts`), fail-closed outside local Emulator configuration (`demo-karavali-feild`).
- **Repositories & Domain Engines:** `BusinessRepository`, `PreviewBusinessRepository`, `FirestoreBusinessRepository`, `src/utils/businessTransactions.ts`, `src/utils/accounting.ts`, `src/utils/billing.ts`, `src/utils/inventory.ts`, `src/utils/trustedApiClient.ts`.

## 2. Existing Tests & Scripts
- Unit & server-contract suite: `npm run test:unit` (`src/utils/*.test.ts`, 113 tests baseline).
- Rules lint & rules Emulator suite: `npm run rules:lint`, `firestore.rules.test.mjs`.
- Emulator suites & drills: `scripts/check-emulator-env.mjs`, `scripts/run-emulator-suite.mjs`, `scripts/backup-restore-drill.mjs`, `scripts/full-emulator-export-import-drill.mjs`, `tests/emulator/auth.emulator.test.mjs`, `tests/emulator/firestore.business.integration.test.mjs`, `tests/emulator/trusted.server.e2e.test.mjs`.
- Missing at audit start: `package-lock.json`, `.github/workflows/`, Playwright browser E2E suite, root `README.md`.

## 3. Current Git State & Remotes
- Workspace `/app/applet` had **no `.git` directory** (`git rev-parse --is-inside-work-tree` → `fatal: not a git repository`).
- No configured Git remote, branch, upstream tracking branch, or `gh` CLI authentication in container.
- AI Studio provides native GitHub sync via the workspace GitHub panel.

## 4. Existing Documentation Structure
- Root directory was cluttered with **82+ historical phase Markdown files** (`PHASE_4_*.md`, `PHASE_4_1_*.md`, `PHASE_5_*.md`, `PHASE_5_1_*.md`, `PHASE_5_2_*.md`, `PHASE_5_3_*.md`, `PHASE_5_4_*.md`, `PHASE_5_5_*.md`, `PHASE_5_6_*.md`) alongside operational runbooks (`DATA_RECOVERY_RUNBOOK.md`, `FIELD_PILOT_RUNBOOK.md`, `FIREBASE_RELEASE_CHECKLIST.md`, `security_spec.md`, `THIRD_PARTY_NOTICES.md`).
- No root `README.md` existed.

## 5. Security Discrepancies Found & Targeted in Phase 5.7
1. **`isAdmin()` OR Bypass (`firestore.rules` & `src/server/authMiddleware.ts`):**
   - `firestore.rules` used `request.auth.token.role == 'admin' || exists(/databases/$(database)/documents/admins/$(request.auth.uid))` without verifying `users/{uid}.active == true` and `users/{uid}.role == 'admin'`. A stale `admin` claim or orphan `admins/{uid}` record could bypass revocation/demotion.
   - `authMiddleware.ts` used `hasAdminDoc || userRoleRaw === 'admin'` and permitted an `admins/{uid}` document without `users/{uid}` or a matching `admin` claim.
   - **Remediation:** Both `firestore.rules` and `authMiddleware.ts` hardened to require verified sign-in + `role == 'admin'` claim + `admins/{uid}` record + active `users/{uid}` (`role == 'admin'`, `active == true`). Role conflicts and stale admin claims fail closed everywhere.
2. **Disabled-Account HTTP Status Discrepancy (`401` vs `403`):**
   - Inspected `src/server/authMiddleware.ts` (lines 114–120, 278–285) and `tests/emulator/auth.emulator.test.mjs` (lines 293–301):
     - **Firebase Auth disabled account** (`auth/user-disabled` or `decoded.disabled === true`) returns **`HTTP 401`** with `code: 'AUTH_USER_DISABLED'`.
     - **Firestore directory inactive/disabled/pending account** (`users/{uid}.active !== true` or `status in ['pending','disabled','suspended']`) returns **`HTTP 403`** with `code: 'USER_INACTIVE_OR_PENDING'`.
   - **Remediation:** Retained this accurate two-layer HTTP semantics and aligned all Phase 5.7 reports, tests, and README documentation.

## 6. Potentially Obsolete / Cluttered Files Identified
- **20 pasted AI Studio prompt-attachment files** in `public/assets/aistudio/Paste_December_*` (~829 KB of conversation prompt dumps sitting inside `public/`, which Vite copies into `dist/`!). Verified via source grep whether any code references them before cleaning up.
- **Root `favicon.ico`** duplicated at `public/favicon.ico`.
- **Generated `dev-dist/`** directory left over from Vite PWA dev mode (not excluded in `.gitignore`).
- **82 scattered historical `PHASE_4_*` through `PHASE_5_6_*` Markdown files** in repo root (to be archived cleanly under `docs/archive/` rather than blindly deleted, preserving unique audit/security/recovery evidence).
