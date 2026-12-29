# KARAVALI FIELD — PHASE 5.1 AUDIT

**Date:** 2026-12-28 (IST)  
**Brand:** Karavali Field (*"Every galli. Every rupee."*)  
**Target Firebase Project:** `karavali-feild` (`/src/firebase.ts`)  
**Forbidden / Unrelated Config:** `kinetic-surface-v4flp` (`/firebase-applet-config.json` — **NEVER** deploy to or use)  
**Prior Release Verdict:** `NOT READY FOR PRODUCTION RELEASE` (Phase 4.1 release gates remain open)

---

## 1. Existing Architecture Summary

Karavali Field is a React 19 + TypeScript + Vite 8 + Express + Tailwind v4 PWA with MapLibre GL JS / OpenFreeMap, Firebase Auth & Firestore (target project `karavali-feild`), custom offline queue v2, `xlsx` export, Apache ECharts `6.1.0` (`Apache-2.0`), and full English / Kannada / Hindi localization.

- **Phases 1–4.1 (Field Operations):** Auth/roles (`admins`, `users`), shops/GPS/photos (`shops`, `shopPhotos`, `shopChangeLogs`), routes/visits/active-visit lock (`routes`, `visits`, `activeVisits`), sales entries/change logs (`saleEntries`, `saleChangeLogs`), Sheet & Daily Closeout, cursor pagination (`src/utils/pagination.ts`), offline queue v2 (`src/utils/offlineQueue.ts`).
- **Phase 5 (Local Preview Business Suite):** Admin-only lazy-loaded `Business` tab (`src/components/business/BusinessSuiteView.tsx`) powered by pure calculation engines (`src/utils/billing.ts`, `src/utils/inventory.ts`, `src/utils/accounting.ts`, `src/utils/analytics.ts`) and isolated `localStorage` preview storage (`src/utils/businessStore.ts`).

---

## 2. Exact `beatadda_preview_biz_*` Data Flow & Storage Audit

All 16 preview business storage keys are strictly encapsulated in `/src/utils/businessStore.ts` (`BIZ_KEYS`) with **zero direct references** elsewhere in `src/`:

| Key | Type / Entity | Read/Write Location |
|-----|---------------|---------------------|
| `beatadda_preview_biz_settings` | `BusinessSettings` | `businessStore.ts` |
| `beatadda_preview_biz_parties` | `Party[]` | `businessStore.ts` |
| `beatadda_preview_biz_items` | `BusinessItem[]` | `businessStore.ts` |
| `beatadda_preview_biz_warehouses` | `Warehouse[]` | `businessStore.ts` |
| `beatadda_preview_biz_sales_docs` | `SalesDocument[]` | `businessStore.ts` |
| `beatadda_preview_biz_purchase_docs` | `PurchaseDocument[]` | `businessStore.ts` |
| `beatadda_preview_biz_payments` | `PaymentRecord[]` | `businessStore.ts` |
| `beatadda_preview_biz_expenses` | `ExpenseRecord[]` | `businessStore.ts` |
| `beatadda_preview_biz_cash_bank` | `CashBankAccount[]` | `businessStore.ts` |
| `beatadda_preview_biz_transfers` | `CashBankTransfer[]` | `businessStore.ts` |
| `beatadda_preview_biz_stock_moves` | `StockMovement[]` | `businessStore.ts` |
| `beatadda_preview_biz_accounts` | `Account[]` | `businessStore.ts` |
| `beatadda_preview_biz_journals` | `JournalEntry[]` | `businessStore.ts` |
| `beatadda_preview_biz_sequences` | `DocumentSequence[]` | `businessStore.ts` |
| `beatadda_preview_biz_audit_logs` | `BusinessAuditLog[]` | `businessStore.ts` |
| `beatadda_preview_biz_seeded` | `boolean` | `businessStore.ts` |

- **Preservation rule:** None of these keys (or `beatadda_*` field keys) are deleted, renamed, or overwritten by Phase 5.1.
- **Offline queue isolation audit (`src/utils/offlineQueue.ts`):** Every queued field operation carries `ownerUid` and `idempotencyKey`; `getOperationsForUser`, `getReadyOperations`, and `summarizeQueueForUser` filter strictly by `ownerUid`. On logout, `clearSyncedForUserOnLogout(uid)` retains unsynced operations tagged with `ownerUid` so work is never lost, while preventing cross-account replay. Phase 5.1 applies the same `ownerUid` + environment scoping to business preview/draft boundaries.

---

## 3. Existing Calculation Engines Audit

- **`billing.ts`:** Integer-paise line math, exclusive/inclusive GST split (CGST/SGST intra-state, IGST inter-state, exempt), FY (`Asia/Kolkata`, April start) sequential formatting, GSTIN format check, seller/party immutable snapshots.
- **`inventory.ts`:** Moving Weighted Average (MWA) derived from append-only `StockMovement` ledger sorted by `(movementDate, createdAtMs)`. Includes duplicate supplier bill key guard and `shouldPostStockOnPurchaseBill` anti-double-count guard.
- **`accounting.ts`:** 20 starter system accounts, balanced double-entry journal builders (`buildSalesInvoiceJournal`, `buildCreditNoteJournal`, `buildPurchaseBillJournal`, `buildDebitNoteJournal`, `buildPaymentJournal`, `buildExpenseJournal`, `buildCashTransferJournal`, `buildStockAdjustmentJournal`, `buildReversalJournal`), Trial Balance, GL, P&L, Balance Sheet, Cash Flow, and Party Ledger engines.
- **`analytics.ts`:** Period presets (`Asia/Kolkata`), KPI deltas, payment splits, salesman performance, ageing summaries, top products, and ECharts series data.

**Gap identified in Phase 5:** Business UI views currently mutate `BusinessDataset` directly in React state and persist the entire blob via `saveBusinessDataset(next)` without:
1. Repository / service abstraction separating UI from persistence.
2. Explicit transactional read-before-write posting runner preventing concurrent oversell, duplicate posting on timeout retry, or duplicate FY serial allocation.
3. Cached `stockBalances` projection reconciled against append-only `stockMovements`.
4. `idempotencyKeys` collection preventing duplicate posting retries.
5. Explicit document state-transition guard (`draft` → `posted` → `partially_paid` → `paid` / `cancelled` / `reversed`).
6. Read-only migration dry-run validator and manifest generator.

---

## 4. Existing Firestore Security Rules Audit (Phase 5 Block, Lines 630–728)

Prior to Phase 5.1 hardening, the local-only Phase 5 rules in `/firestore.rules` had the following gaps:
1. **Missing collections:** `stockBalances`, `idempotencyKeys`, `cashBankTransfers`, and `migrationManifests` were not yet governed explicitly (fell through to default deny).
2. **Missing strict schema / field allow-lists:** `create` / `update` did not check `keys().hasOnly(...)` / `hasAll(...)`, `schemaVersion`, `createdAt == request.time`, `updatedAt == request.time`, or `createdByUid == request.auth.uid`.
3. **Incomplete document lifecycle guards:** `salesDocuments` and `purchaseDocuments` checked `existing().status != 'posted'`, which still permitted editing `converted`/`cancelled` documents and did not allow tightly constrained payment-allocation balance projection updates (`paidPaise`, `balancePaise`, `status`, `updatedAt`, `updatedByUid`).
4. **Weak monotonic / immutability checks:** `documentSequences` did not enforce `incoming().lastNumber == existing().lastNumber + 1` (or `>= existing().lastNumber + 1`), and `journalEntries` did not validate `totalDebitPaise == totalCreditPaise` with line-count bounds and `status == 'posted'`.
5. **No Phase 5 emulator tests:** `/firestore.rules.test.mjs` covered Phases 1–4.1 only.

---

## 5. Container & Verification Constraints

- **Java runtime check:** `java: not found` (`NO_JAVA`). Therefore, `firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"` **cannot execute in this container**. Emulator execution remains honestly marked **BLOCKED**.
- **Target project mismatch risk:** `/firebase-applet-config.json` references `kinetic-surface-v4flp` while `/src/firebase.ts` references `karavali-feild`. Phase 5.1 environment guards explicitly **refuse** writes to `kinetic-surface-v4flp` and keep live `karavali-feild` writes **disabled** by default (`live_disabled`).
- **Bundle baseline (measured post-Phase 5):**
  - `dist/assets/BusinessSuiteView-*.js`: raw **1,624,081 bytes (1.55 MB)**, gzip **370,041 bytes (361 KB)** (Admin-only lazy chunk).
  - `dist/assets/index-*.js`: raw **4,293,920 bytes (4.10 MB)**, gzip **947,366 bytes (925 KB)**.

---

## 6. Security & Trust Model Risk Summary

- **Single-tier client-verified model:** Without Cloud Functions or a dedicated backend server, Firestore Security Rules cannot iterate over unbounded arrays (`journalEntries.lines` sums or `salesDocuments.lines` tax recalculation). Rules strictly enforce **role isolation (`isAdmin()`), ownership, monotonic/immutability constraints, positive integer-paise bounds, header balance (`totalDebitPaise == totalCreditPaise`), server timestamps, and schema keys**. A compromised/malicious *Admin* client could still construct inconsistent internal line sums unless a trusted server verifies postings before statutory filing.
- **No paid services:** Free-tier Spark/emulator architecture only. Firebase App Check is evaluated for documentation only; no automatic production enforcement is enabled.

---

## 7. Implementation Order (Phase 5.1)

1. Audit & data architecture documents (`PHASE_5_1_AUDIT.md`, `PHASE_5_1_DATA_ARCHITECTURE.md`) + `firestore.indexes.json`.
2. Environment resolver (`src/utils/businessEnv.ts`), lifecycle state-machine (`src/utils/lifecycle.ts`), pure transactional posting & reconciliation engine (`src/utils/businessTransactions.ts`), and repository layer (`src/repositories/`).
3. Read-only migration dry-run validator & manifest generator (`src/utils/businessMigration.ts`) + compact UI integration (environment badge + dry-run reconciliation card in `BusinessSettingsView`).
4. Hardened `/firestore.rules` (18 Business collections with strict schemas, immutability, lifecycle guards) + expanded `/firestore.rules.test.mjs`.
5. Comprehensive concurrency, idempotency, full 21-scenario accounting cycle, stock reconciliation, lifecycle, and migration tests.
6. Verification (`tsx --test`, `rules:lint`, `tsc --noEmit`, `vite build`, gzip measurements, Playwright desktop+mobile check) and remaining 7 Phase 5.1 reports.
