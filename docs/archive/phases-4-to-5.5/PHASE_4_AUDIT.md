# Karavali Field — Phase 4 Audit (`PHASE_4_AUDIT.md`)

Date: 2026-12-28 (IST audit baseline)  
Scope: Pre-change audit of existing Phase 1–3.1 codebase before implementing Phase 4 production hardening, offline reliability, data integrity, and Admin Daily Operations / Closeout.  
Constraint check: Zero paid services, zero production Firebase deployment, preserve `karavali-feild` project ID and `beatadda_*` `localStorage` keys, no out-of-scope ERP features.

---

## 1. Current Architecture Overview

- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 SPA/PWA (`src/App.tsx`, 16 components under `src/components/`, pure logic helpers under `src/utils/`).
- **Maps & Geo**: MapLibre GL JS + OpenFreeMap tiles + optional self-hosted `VITE_VALHALLA_URL` / `VITE_OSRM_URL` / `VITE_PHOTON_URL`. Zero paid map APIs, zero public Nominatim.
- **Auth & Database**: Firebase Auth (Google Sign-In popup) + Cloud Firestore (`src/firebase.ts` targeting **`karavali-feild`**, default database, memory cache / native persistence disabled).
- **i18n**: Complete English (`en`), Kannada (`kn`), and Hindi (`hi`) dictionary (`src/i18n/translations.ts`).
- **Offline Storage**: `localStorage` via `src/utils/offlineQueue.ts` using `beatadda_*` keys (legacy `karavali_*` fallback on read).
- **Exports**: Client-side Excel export (`xlsx`) in `src/components/SheetView.tsx`.
- **Server**: Lightweight Express entry (`server.ts`) serving Vite middleware in dev (`DISABLE_HMR=true` supported) and static `dist/` in production, plus `/api/health`.
- **Collections**: `admins`, `users`, `shops`, `shopPhotos` (< 200 KB JPEG data URLs), `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`.

---

## 2. Verified Working Features (Baseline Phase 3.1)

- Branding: Karavali Field (`Every galli. Every rupee.`), Bengaluru-wide coverage, no coastal copy, EN/KN/HI switching.
- User approval gating (`active: false` on non-admin create, `Waiting for admin approval` screen, admin Approve/Disable + `/admins/{uid}` sync).
- Shop creation/editing (including post-approval owner edits with `shopChangeLogs`, no status tamper), GPS capture/retry, duplicate warnings, photo compression < 200 KB.
- Admin routes (approved shops only, weekly/fortnightly/monthly IST schedules, straight-line nearest neighbour + optional road routing with `keepLastFixed`, manual reorder, map picking).
- Salesman Today view (IST schedule, numbered list & pins, atomic `activeVisits` single-open-visit lock, GPS check-in/out with >100 m / >20 m flags, skip/no-sale reasons, past visit snapshot preservation).
- Sale entries (`Balance = Sale - Cash - UPI`, non-negative, no overpayment, deterministic ID = `visitId`, same-day IST edit window for salesmen, `saleChangeLogs`).
- Sheet tab (one row per visit, totals, date/salesman filter, `.xlsx` download).
- Phase 3.1 checks baseline: 43/43 unit tests passed, `tsc --noEmit` & `vite build` passed, `eslint firestore.rules` clean, Playwright screenshots captured with 0 console errors.

---

## 3. Existing Weaknesses & Gaps

1. **Offline queue covers shops only** (`src/utils/offlineQueue.ts`): No offline queueing or retry lifecycle for visit actions (`checkin`/`checkout`/`skip`) or sale entries.
2. **Offline sync cross-user contamination bug** (`src/App.tsx` lines 801–904): `syncOfflineQueue()` did not tag queued items with `ownerUid`. On a shared phone, if Salesman A queues a shop offline and signs out, Salesman B logging in would attempt to upload A's shop under B's `createdByUid`.
3. **No sync state machine / retry backoff / conflict detection**: Queue entries lack `opId`, `idempotencyKey`, `state` (`pending`/`syncing`/`synced`/`failed`/`requires_attention`), `retryCount`, `nextRetryAtMs`, `lastError`, `baseUpdatedAtMs`, and cross-tab mutex lock.
4. **Silent storage quota failures**: `saveStoredJson()` ignores `localStorage` errors (risky when storing base64 photos < 200 KB each inside a ~5 MB browser quota).
5. **IEEE-754 floating-point rounding edge case** (`src/utils/sales.ts`): `roundCurrency()` uses `Math.round(value * 100) / 100`, where e.g. `1.005 * 100 = 100.49999999999999`. Totals sum floats before rounding.
6. **Excel formula-injection exposure** (`src/components/SheetView.tsx`): `XLSX.utils.json_to_sheet()` exports user-entered strings (`shopName`, `remarks`, `product`) verbatim without neutralizing leading `=`, `+`, `-`, `@`, `\t`, or `\r`.
7. **Missing double-submit in-flight guards** (`src/App.tsx`): Rapid double-taps on visit actions or sale saves can trigger duplicate network requests / duplicate audit log entries.
8. **Missing Admin Daily Operations / Closeout view**: No date-range filter, route/status filter, per-salesman breakdown with drill-down, completion %, or reconciliation list (unpaid balances, unusual payments, incomplete visits, failed syncs, flagged visits).
9. **Stale roadmap labels** (`src/components/SettingsView.tsx`): Shows Phase 2–4 as `"Next phase"` / inactive despite being implemented.
10. **Unordered Firestore `limit()` queries** (`src/App.tsx` lines 457–590): `visits` (`limit(300)`) and `saleEntries` (`limit(500)`) lack `orderBy`; once exceeded, older arbitrary documents can crowd out recent records. *(Requires composite index setup in Firebase Console before enabling `where` + `orderBy` — documented as scale risk, not silently changed.)*

---

## 4. Security Risks & Config Discrepancies

| Severity | Finding | Location | Mitigation / Status |
|---|---|---|---|
| **Critical (Ops)** | **Project ID mismatch**: `src/firebase.ts` points to **`karavali-feild`**, whereas root `firebase-applet-config.json` points to **`kinetic-surface-v4flp`** (`ai-studio-43e4f6db-...`). Running `DeployRules` RPC or `firebase deploy` without explicit project checks would hit the wrong project. | `src/firebase.ts`, `firebase-applet-config.json` | Do **not** touch `firebase-applet-config.json` or run `DeployRules` RPC. Document loudly in all runbooks. |
| **Medium (Rules)** | `saleEntries` `create` does not verify `visit.status in ['open', 'visited', 'no_sale']`, allowing a direct SDK write to attach a sale to a `skipped` visit. | `firestore.rules` L574–586 | Add minimal status check + regression test in `firestore.rules.test.mjs`. |
| **Medium (PII Log)** | `handleFirestoreError()` logs full `JSON.stringify(errInfo)` including `authInfo.email`, `userId`, and `providerInfo` to browser console. | `src/firebase.ts` L48–72 | Redact email/provider details from production console logging while keeping operational error details. |
| **Low-Med (Headers)** | Express server sets `app.disable('x-powered-by')` but omits `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy`. | `server.ts` | Add MapLibre/PWA-safe security headers. |
| **Info (Auth Session)** | Disabling a user sets `users/{uid}.active = false` and blocks all Firestore rules via `isActiveUser()`, **but does NOT revoke an already-issued Google ID token**. Token stays valid up to 1 hr until expiry/revocation. | Firebase Auth / `firestore.rules` | Document honestly; add in-app logout/profile-refresh handling. |
| **Info (Bootstrap Admin)** | Hardcoded bootstrap admin email `'mohdsuhaid5786@gmail.com'` (with `email_verified == true`) is present in `firestore.rules` and `src/firebase.ts`. | `firestore.rules` L31, `src/firebase.ts` L88 | Preserved per owner setup; recommend documenting recovery/MFA requirements. |
| **Info (Audit Log Shape)** | Firestore Rules verify `changes` list size `1..20` on `shopChangeLogs`/`saleChangeLogs`, but cannot iterate arbitrary list maps to validate every inner key/size. | `firestore.rules` L451–459, L615–624 | Documented Firestore Rules engine limitation. |
| **Info (App Check)** | Firebase App Check is not configured. | Project config | Deferred (do not enforce without verified setup & reCAPTCHA quota verification). |

---

## 5. Offline & Sync Risks

- **Shared-device ownership leak**: Fixed by scoping queue items strictly with `ownerUid`, showing/syncing only items owned by `currentUser.uid`, and warning before sign-out if unsynced items remain.
- **Native Firestore web persistence**: Currently **disabled** (`getFirestore(app)` uses memory cache). Keeping it disabled avoids dual-source-of-truth conflicts with our explicit offline queue and protects shared devices from retaining another user's cached Firestore documents in IndexedDB.
- **Offline photos in `localStorage`**: Base64 images up to ~275 KB can hit the ~5 MB `localStorage` limit after ~12–15 offline shops. Detect `QuotaExceededError` and return a clear failure state instead of silently dropping data.
- **Conflict handling**: When an offline edit (`shop_upsert` or `sale_upsert`) targets a record whose server `updatedAtMs` is newer than `baseUpdatedAtMs`, mark the operation `requires_attention` rather than silently overwriting the newer server version.
- **Sync honesty**: Never display "Saved to cloud" or "Synced" when an operation is stored locally only; surface explicit counts (`Pending`, `Syncing`, `Synced`, `Failed`, `Needs attention`) and a manual **Retry** control.

---

## 6. Data-Integrity Risks

- **Currency precision**: Switch internal math to integer-safe paise arithmetic (`toPaise` / `fromPaise` using `Math.round((val + Number.EPSILON) * 100)`) for `computeSaleBalance`, validation, `computeSheetTotals`, and Daily Closeout aggregations. Keep Firestore fields stored as rupees (`number`) — zero schema migration required.
- **IST boundary**: All business dates derive from `Asia/Kolkata` (`getIndiaDateString`). Verify `2026-12-27T18:29:59Z` (`2026-12-27 23:59:59 IST`) vs `2026-12-27T18:30:00Z` (`2026-12-28 00:00:00 IST`) in both unit tests and `firestore.rules.test.mjs`.
- **Skipped-visit sales**: Block creating sales on `skipped` visits in both client checks and `firestore.rules`.
- **GPS flags**: Preserve `>100 m` / `>20 m` / unavailable GPS warning & flag-reason workflow without background GPS tracking.
- **Spreadsheet safety**: Neutralize formula-leading cells in `.xlsx` export.

---

## 7. Testing Gaps

- **No unit test file** for `src/utils/offlineQueue.ts` (queue migration, dedupe, ownership isolation, backoff, lock, conflict detection, logout handling).
- **Missing edge-case tests** in `src/utils/sales.test.ts` (paise precision on `1.005` / `0.1+0.2`, formula injection sanitization, daily closeout aggregation, unusual payment combos).
- **Emulator suite blocked in this container**:
  - `java: not found` (JDK/JRE 11+ required for Firestore Emulator).
  - `/firebase.json` is absent.
  - `@firebase/rules-unit-testing` is not installed in `package.json`.
  - Result: Rules emulator execution MUST be reported as **Blocked** until run on a workstation with Java + `@firebase/rules-unit-testing` + local emulator config.

---

## 8. Proposed Minimal Safe Changes (Phase 4)

1. **`firestore.rules`**: Add `visit.status in ['open', 'visited', 'no_sale']` guard on `saleEntries` `create`. Extend `firestore.rules.test.mjs` with regression tests (skipped-visit sale, IST midnight boundary, cross-salesman isolation, unauthenticated access, self-promotion, forged audit logs, invalid coords). Do **not** deploy to production.
2. **`src/utils/offlineQueue.ts`** (+ new `src/utils/offlineQueue.test.ts`): Upgrade to schema v2 durable operation queue supporting `shop_upsert`, `visit_action`, and `sale_upsert`, legacy v1 migration, strict `ownerUid` scoping, `idempotencyKey`, explicit lifecycle states, exponential backoff, cross-tab `syncLock`, conflict detection (`baseUpdatedAtMs`), quota-error reporting, and safe logout cleanup helper. Keep all `beatadda_*` keys intact.
3. **`src/utils/sales.ts`** (+ extend `src/utils/sales.test.ts`): Integer-safe paise helpers, `sanitizeSpreadsheetCell()`, `buildDailyCloseoutSummary()`, and reconciliation anomaly checks.
4. **`src/firebase.ts`**: Redact email/provider PII from `console.error` inside `handleFirestoreError()` while keeping `karavali-feild` untouched.
5. **`server.ts`**: Add MapLibre/PWA-safe security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`).
6. **`src/components/SyncStatusBar.tsx`** (new compact UI): Shows honest local-vs-cloud sync states (`Pending`, `Syncing`, `Failed`, `Needs attention`, last synced) with manual **Retry** and expandable failure/conflict details.
7. **`src/components/DailyCloseoutView.tsx`** (new admin view inside `Sheet` tab): Toggle `Sheet Register` | `Daily Closeout` with date/range/salesman/route/status filters, KPI summary cards, per-salesman breakdown (click to drill down into Sheet Register), reconciliation panel, and sanitized `.xlsx` export plus clearly-labelled JSON snapshot export (NOT a full Firestore backup).
8. **`src/components/SheetView.tsx`**: Add `Sheet Register` | `Daily Closeout` segmented switcher for admins, date-range / route / status filters, drill-down support, and sanitized Excel export.
9. **`src/App.tsx`**: Wire offline operation queue for shops + visit actions + sale entries, owner-scoped sync with in-flight mutex & conflict checks, sign-out warning for unsynced items, and `SyncStatusBar`.
10. **`src/components/SettingsView.tsx` & `src/i18n/translations.ts`**: Accurate Phase 1–4 status labels, manual JSON export note, and full EN/KN/HI strings for sync states and Daily Closeout.
11. **Documentation Deliverables**: `PHASE_4_CHANGELOG.md`, `PHASE_4_TEST_REPORT.md`, `FIELD_PILOT_RUNBOOK.md` (19 real-device scenarios), `DATA_RECOVERY_RUNBOOK.md`.

---

## 9. Affected Files

- Modified: `firestore.rules`, `firestore.rules.test.mjs`, `src/firebase.ts`, `server.ts`, `src/utils/offlineQueue.ts`, `src/utils/sales.ts`, `src/utils/sales.test.ts`, `src/components/SheetView.tsx`, `src/components/SettingsView.tsx`, `src/App.tsx`, `src/i18n/translations.ts`
- Added: `src/utils/offlineQueue.test.ts`, `src/components/SyncStatusBar.tsx`, `src/components/DailyCloseoutView.tsx`, `PHASE_4_AUDIT.md`, `PHASE_4_CHANGELOG.md`, `PHASE_4_TEST_REPORT.md`, `FIELD_PILOT_RUNBOOK.md`, `DATA_RECOVERY_RUNBOOK.md`

---

## 10. Explicitly Deferred / Out of Scope

- Inventory, purchases, returns, payment gateways, commissions, payroll, expenses, credit scoring, AI forecasts, WhatsApp/SMS, push notifications, live traffic, background GPS.
- Enabling Firebase App Check enforcement (requires owner Console setup & quota verification).
- Composite-index `orderBy` migrations on Firestore `visits` / `saleEntries` (requires index deployment to `karavali-feild`).
- Production `firestore.rules` deployment (explicitly prohibited in Phase 4).
