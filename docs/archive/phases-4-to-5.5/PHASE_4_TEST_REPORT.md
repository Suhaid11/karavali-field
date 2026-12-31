# Phase 4 Test Report — Karavali Field

**Date:** 2026-12-28  
**Target Firebase project in code (`/src/firebase.ts`):** `karavali-feild`  
**Workspace config (`/firebase-applet-config.json`):** `kinetic-surface-v4flp` (**NOT deployed to**)  

Status legend: **Passed** | **Failed** | **Blocked** | **Not run**

---

## 1. Automated Unit Tests (`npx --yes tsx --test src/utils/*.test.ts`)
- **Status:** **Passed**
- **Result:** `55` tests passed, `0` failed, `0` skipped, `7` suites (`1.68 s`).
- **New/Extended Phase 4 coverage:**
  - `src/utils/offlineQueue.test.ts` (9 tests): legacy v1 → v2 migration, `idempotencyKey` dedupe, strict `ownerUid` isolation on shared devices, capped exponential backoff, failed-op retention + `MAX_AUTO_RETRIES` + manual retry, cross-tab sync mutex + stale-lock takeover, server version conflict detection (`hasVersionConflict`), `localStorage` quota error reporting, and `clearSyncedForUserOnLogout` preserving unsynced items.
  - `src/utils/sales.test.ts` (extended): integer-safe paise precision (`roundCurrency(1.005) === 1.01`, `computeSaleBalance(0.3, 0.1, 0.2) === 0`, `100 - 33.33 - 33.33 = 33.34`), `sanitizeSpreadsheetCell` formula-injection neutralization (`=`, `+`, `-`, `@`, `\t`, `\r`), and `buildDailyCloseoutSummary` (KPIs, `assignedStops`/`completionPct`, `bySalesman`, `byDay`, `reconciliation` including unusual payment detection).
- **Existing suites preserved (all green):** `routes.test.ts`, `routing.test.ts`, `shops.test.ts`, and earlier `sales.test.ts` cases.

---

## 2. TypeScript Lint & Production Build
- **`npm run lint` (`tsc --noEmit`):** **Passed** (0 errors; unused `WifiOff` import removed from `/src/App.tsx`).
- **`compile_applet` (`npm run build`):** **Passed** (built cleanly with zero errors).

---

## 3. Firestore Rules & Security Checks
| Check | Status | Notes |
|---|---|---|
| `node --check firestore.rules.test.mjs` | **Passed** | `SYNTAX_OK` — includes 4 new Phase 4 rule test blocks (unauthenticated denial, skipped-visit sale block, privilege/coord/log forgery blocks, IST midnight boundary). |
| Firestore Emulator execution (`firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"`) | **Blocked** | Container is missing Java (`Error: Could not spawn java -version`), `/firebase.json` is absent, and `@firebase/rules-unit-testing` is not installed in `package.json`. Must be run on a workstation/CI runner with Java + rules-unit-testing before pilot launch. |
| Production rules deployment (`karavali-feild`) | **Not run** | Intentionally deferred. No deployment was run against `kinetic-surface-v4flp` or `karavali-feild`. |
| Express HTTP security headers (`curl -sI http://localhost:3000`) | **Passed** | Confirmed `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`. |
| Console PII redaction (`src/firebase.ts`) | **Passed** | `email` and `providerInfo` redacted from `console.error` in `handleFirestoreError`. |
| Project-ID verification | **Passed** | `src/firebase.ts` remains `karavali-feild`; no service account keys in frontend. |

---

## 4. Browser Verification (`playwright-cli`, headless Chromium)
- **Console errors:** **0 errors** (only upstream OpenFreeMap/MapLibre highway shield filter warnings).
- **Captured screenshots** (preserved alongside existing `p31-*.png` in `.aistudio/artifacts/computer_use/`):
  1. `p4-admin-closeout-desktop.png` (`1440x900`) — **Passed**: Admin `Sheet → Daily closeout` renders KPI cards, honest ops strip (`Scheduled stops: —`, `Completion: —` on `All dates`), clickable salesman row (`Arjun Gowda`), `Sales by day (IST)`, `Reconciliation checks` (`Outstanding balances: 1`), `Export JSON snapshot`, `Download Excel`, and non-backup disclaimer. *(Minor visual polish applied afterward: capitalized `Rows` header in `Sales by day (IST)` table.)*
  2. `p4-admin-sheet-register.png` (`1440x900`) — **Passed**: Clicking `Arjun Gowda` in Closeout drilled smoothly into `Sheet register` with date-range (`From`/`To`), `Today`, `All dates`, `Routes`, `Status`, `Salesman`, and `Download Excel`.
  3. `p4-salesman-today-mobile.png` (`390x844`) — **Passed**: Mobile Salesman `Today` view renders cleanly with `1 of 3` progress bar, numbered pins `1..3`, `Navigate` / `Edit sale` / `Check in` / `Skip` actions, and bottom tab bar (`Today`, `Shops`, `Sheet`, `Settings`).
  4. `p4-offline-sync-bar.png` (`390x844`) — **Passed**: With synthetic v2 ops injected in `beatadda_offline_ops_v2` for `preview-salesman-1`, the retryable `failed` op auto-processed while the conflicting `requires_attention` op rightly stayed blocked and displayed `"1 needs attention"`, **Retry now**, **Details**, expanded conflict explanation, and dismiss button. Synthetic test key was removed afterward.
- **EN / KN / HI check:** **Passed** — language toggle rendered Kannada and Hindi without exposing raw Phase 4 translation key names.

---

## 5. Physical-Device Field Pilot Scenarios (19 Scenarios in `/FIELD_PILOT_RUNBOOK.md`)
- **Status:** **Not run**
- Requires real Android Chrome + iPhone Safari devices, real Google Sign-In accounts (Admin + ≥2 Salesmen), and live Firestore **`karavali-feild`** after operator rules review/publish.

---

## 6. Known Limitations / Watch Items
1. **Emulator blocker in container:** No Java runtime, no `firebase.json`, no `@firebase/rules-unit-testing`.
2. **Project-ID mismatch:** `/firebase-applet-config.json` references `kinetic-surface-v4flp` while app code targets `karavali-feild`.
3. **Query scale limits:** `visits` (`limit(300)`) and `saleEntries` (`limit(500)`) lack `orderBy` — composite Firestore indexes are required before adding `where` + `orderBy` pagination.
4. **Disabled-user Auth token caveat:** `active: false` blocks Firestore immediately via `isActiveUser()`, while an already-issued Google ID token remains valid up to ~1 hour in Auth.
5. **App Check:** Not enforced yet; recommended post-pilot.
6. **MapLibre upstream warnings:** 7 harmless OpenFreeMap highway-shield style warnings (`highway-shield-non-us`, `highway-shield-us-interstate`, `road_shield_us`).
7. **No automated server-side backup:** Excel/JSON exports are operational snapshots only, not full Firestore backups.
