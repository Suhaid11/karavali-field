# Phase 4 Changelog — Karavali Field

Phase 4 hardens data integrity, offline field reliability, Firestore rules, security headers, and admin daily closeout operations while preserving all Phase 1–3.1 features, branding (**Karavali Field** / *"Every galli. Every rupee."*), EN/KN/HI translations, `beatadda_*` `localStorage` keys, and the **`karavali-feild`** Firebase project ID.

---

## Modified Files

### 1. `/firestore.rules`
- Added validation on `saleEntries` `create` requiring the referenced visit's status to be in `['open', 'visited', 'no_sale']`, preventing sales from being attached to `skipped` visits.
- Did **not** deploy rules to any Firebase project (`kinetic-surface-v4flp` or `karavali-feild`).

### 2. `/firestore.rules.test.mjs`
- Added 4 Phase 4 security test blocks:
  - Unauthenticated access denied across app collections.
  - `saleEntries` create rejected when referencing a `skipped` visit.
  - Salesmen blocked from self-promoting to admin, flipping `active`, forging `shopChangeLogs` actor/role, or writing out-of-bounds coordinates (`lat: 99.5`).
  - IST midnight boundary check (`2026-12-27T18:29:59Z` vs `2026-12-27T18:30:00Z`).

### 3. `/src/firebase.ts`
- Redacted `email` and `providerInfo` PII from `console.error` output inside `handleFirestoreError`.
- Preserved `karavali-feild` Firebase project configuration untouched and kept native Firestore Web persistence disabled (memory cache) to avoid dual-source-of-truth conflicts and shared-device IndexedDB leakage.

### 4. `/server.ts`
- Added MapLibre/PWA-safe HTTP security headers:
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`

### 5. `/src/utils/offlineQueue.ts`
- Upgraded offline queue to **schema v2** (`beatadda_offline_ops_v2`) supporting `shop_upsert`, `visit_action`, and `sale_upsert`.
- Migrates legacy `beatadda_offline_shops_v1` / `karavali_offline_shops_v1` entries automatically without losing data.
- Enforces strict `ownerUid` scoping across reads, writes, retries, and sync summaries (fixes shared-device leakage where a previous user's queued shops could sync under the next signed-in user).
- Adds `idempotencyKey` deduplication, explicit states (`pending`, `syncing`, `synced`, `failed`, `requires_attention`), capped exponential backoff (`computeBackoffMs`, `MAX_AUTO_RETRIES = 5`), cross-tab `localStorage` mutex (`acquireSyncLock` / `releaseSyncLock`, 30 s stale expiry), server version conflict detection (`hasVersionConflict`), quota-exceeded error handling (`saveStoredJsonSafe`), and `clearSyncedForUserOnLogout(ownerUid)` (retains unsynced field records safely under their `ownerUid`).
- Preserves legacy shop-only exports for backwards compatibility.

### 6. `/src/utils/sales.ts`
- Added integer-safe paise currency helpers (`toPaise`, `fromPaise`, `roundCurrency`, `roundQuantity`, updated `computeSaleBalance`) to eliminate IEEE-754 drift (e.g., `1.005`, `0.1 + 0.2`) without changing Firestore rupee storage.
- Added `sanitizeSpreadsheetCell()` to neutralize Excel/CSV formula injection (`=`, `+`, `-`, `@`, `\t`, `\r`).
- Added `routeId` to `SheetRow`.
- Added `buildDailyCloseoutSummary()` returning totals, visit counts, honest `assignedStops` / `completionPct`, `bySalesman`, `byDay`, and `reconciliation` (`outstandingSales`, `unusualPayments`, `incompleteVisits`, `flaggedVisits`).

### 7. `/src/i18n/translations.ts`
- Added 44 Phase 4 translation keys in English (`en`), Kannada (`kn`), and Hindi (`hi`) covering sync status states, conflict/logout warnings, Sheet Register/Closeout tabs, filters, KPIs, reconciliation alerts, JSON snapshot disclaimers, roadmap labels, and skipped-visit sale validation.

### 8. `/src/components/SheetView.tsx`
- Added segmented **Sheet Register** | **Daily Closeout** toggle for admins.
- Added IST date-range filters (`From` / `To`), `Today` and `All dates` quick actions, route filter, status filter, and salesman filter.
- Applied `sanitizeSpreadsheetCell()` to `.xlsx` exports.
- Added labelled JSON snapshot export with explicit non-backup disclaimer.
- Disabled sale editing on `skipped` visits (`row.status !== 'skipped'`).

### 9. `/src/components/SettingsView.tsx`
- Updated roadmap phase status labels: Phases 1–3 (`Active`), Phase 4 (`Hardened`), Phase 5 (`Next phase`).

### 10. `/src/App.tsx`
- Wired v2 `offlineOps` queue for `shop_upsert`, `visit_action`, and `sale_upsert`.
- Scoped `visibleBaseShops` and `syncOfflineQueue` strictly by `ownerUid`.
- Added server `updatedAt` conflict checks, cross-tab sync mutex, `inFlightActionRef` double-submit guard on visit/sale actions, and skipped-visit sale guard.
- Added sign-out confirmation warning when unsynced operations remain and calls `clearSyncedForUserOnLogout(user.uid)`.
- Replaced static offline banner with `<SyncStatusBar />` and removed unused `WifiOff` icon import.
- Connected `<SheetView />` to closeout data (`routes`, `unsyncedQueueCount`, `failedQueueCount`).

---

## New Files

- `/PHASE_4_AUDIT.md` — Pre-implementation risk, security, rules, sync, and project-ID audit.
- `/PHASE_4_CHANGELOG.md` — This file.
- `/PHASE_4_TEST_REPORT.md` — Verification results with honest statuses (`Passed` / `Failed` / `Blocked` / `Not run`).
- `/FIELD_PILOT_RUNBOOK.md` — 19-scenario physical-device field pilot guide against `karavali-feild`.
- `/DATA_RECOVERY_RUNBOOK.md` — PII inventory, export vs backup distinction, project-ID mismatch warning, and free-tier recovery steps.
- `/src/components/SyncStatusBar.tsx` — Compact honest sync status bar with expandable details, conflict/error reporting, **Retry now**, and dismiss control.
- `/src/components/DailyCloseoutView.tsx` — Admin daily operations/closeout dashboard with KPIs, completion strip, clickable per-salesman drill-down, sales by day (IST), reconciliation panel, Excel export, and labelled JSON snapshot export.
- `/src/utils/offlineQueue.test.ts` — Unit tests for offline queue v2.

---

## Intentionally Unchanged
- Firebase project ID in `/src/firebase.ts` remains **`karavali-feild`**.
- No changes deployed to **`kinetic-surface-v4flp`** or production Firestore.
- All `beatadda_*` `localStorage` keys retained.
- Zero new npm packages and zero paid services introduced.
- Out-of-scope ERP features (inventory, purchases, returns, payment gateways, commissions, payroll, expenses, WhatsApp, push notifications, live traffic, background GPS, credit scoring, AI forecasts) were **not** added.
