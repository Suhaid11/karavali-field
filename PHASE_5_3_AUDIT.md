# Karavali Field — Phase 5.3 Pre-Flight Audit (`PHASE_5_3_AUDIT.md`)

**Brand:** Karavali Field (*"Every galli. Every rupee."*)  
**Date:** 2026-12-28  
**Overall Phase 5.3 Status:** `PARTIALLY COMPLETE / NOT READY`

## 1. Environment & Toolchain Audit
- **Node.js:** `v22.24.0`
- **Firebase CLI:** `15.39.0`
- **Java Runtime:** **`NO_JAVA` (`java: not found`)**
- **Java Version Requirement Correction:** Direct inspection of `/usr/local/lib/node_modules/firebase-tools/lib/emulator/commandUtils.js` (lines 479–481) confirms:
  - `MIN_SUPPORTED_JAVA_MAJOR_VERSION = 21`
  - `TARGET_JAVA_MAJOR_VERSION = 25`
  - Error string: `"firebase-tools no longer supports Java version before 21."`
  - This supersedes Phase 5.2's earlier assumption of JDK 11+/17+.
- **Local Port Conflict Discovered:** `127.0.0.1:8080` in the container is currently occupied by `nginx/1.22.1` (serving the app preview HTTP proxy, NOT a Firestore Emulator). `scripts/check-emulator-env.mjs` was hardened with an HTTP signature check so it rejects nginx/HTML servers instead of trusting TCP reachability alone.
- **CI/CD Workflows:** **None present** (no `.github/` or `.github/workflows/` directory exists in this workspace).

## 2. Persistence Call-Site Audit (`src/components/business/`)
All 11 components under `src/components/business/` were audited before editing:
- **Only `BusinessSuiteView.tsx`** directly imported `loadBusinessDataset`, `saveBusinessDataset`, and `resetSampleBusinessDataset` from `src/utils/businessStore.ts`.
- **Only `BusinessSettingsView.tsx`** directly called `resolveBusinessEnvironment()` from `src/utils/businessEnv.ts`.
- **All remaining 9 Business sub-views** (`SalesBillingView`, `QuickPosView`, `PurchasesInventoryView`, `PartiesView`, `ExpensesPaymentsView`, `AccountingGstView`, `BusinessAnalyticsView`, `InvoicePrintModal`, `EChartBox`) already operated strictly via `dataset` + `onUpdateDataset` props with zero direct `localStorage` or Firestore imports.
- **Post-refactor verification grep:** `grep -rnIE 'loadBusinessDataset|saveBusinessDataset|resetSampleBusinessDataset|localStorage|resolveBusinessEnvironment' src/components/business/` returns **0 matches (`CLEAN_ZERO_MATCHES`)**.

## 3. Firebase Project & Safety Audit
- **Approved target project:** `karavali-feild` (`/src/firebase.ts`). Live Business writes remain **`live_disabled`**.
- **Forbidden unrelated config:** `kinetic-surface-v4flp` (`/firebase-applet-config.json`) — untouched and hard-blocked in `businessEnv.ts`, `createBusinessRepository.ts`, and `scripts/check-emulator-env.mjs`.
- **Emulator demo project ONLY:** `demo-karavali-feild` on strictly local hosts (`127.0.0.1`, `localhost`, or `[::1]` with valid port).
- **`firestore.rules` SHA-256:** `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699` (unchanged from Phase 5.2).
- **Storage key preservation:** All 16 `beatadda_preview_biz_*` keys preserved untouched. The UI's environment preference uses a separate key `karavali_biz_env_mode`.
