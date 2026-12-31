# Karavali Field — Phase 5.3 Business Repository Integration (`PHASE_5_3_REPOSITORY_INTEGRATION.md`)

**Status:** `IMPLEMENTED & UNIT/UI-VERIFIED (Preview mode)` | `EMULATOR EXECUTION BLOCKED (NO_JAVA)`

## 1. Architecture Summary
The Business Suite UI no longer touches `businessStore` or `localStorage` directly:
- **Repository Contract:** `/src/repositories/businessRepository.ts` defines `BusinessRepository` including:
  - Lifecycle & snapshot persistence: `loadFullDataset()`, `resetSampleDataset()`, `commitDatasetChange(prev, next, actorUid)`
  - Master record saves: `saveSettings`, `saveParty`, `saveItem`, `saveWarehouse`, `saveCashBankAccount`
  - Cursor-paginated queries: `listSalesDocsPage`, `listPurchaseDocsPage`, `listPaymentsPage`, `listStockMovementsPage`, `listJournalsPage`, `listAuditLogsPage`, `listStockBalances`
  - 10 atomic transactional posting/reversal methods: `postSalesInvoice`, `postPurchaseBill`, `postCreditNote`, `postDebitNote`, `postPayment`, `postExpense`, `postCashTransfer`, `postStockAdjustment`, `postStockTransfer`, `reverseJournal`
  - Reconciliation: `reconcileStock()`
- **Fail-Closed Factory:** `/src/repositories/createBusinessRepository.ts` creates either:
  - `PreviewBusinessRepository` when `env.mode === 'preview'`
  - `FirestoreBusinessRepository` bound to an isolated named Firebase app (`karavali-biz-emulator-${projectId}`) with dummy credentials and `connectFirestoreEmulator` when `env.mode === 'emulator'`
  - Throws `EnvironmentBlockedError` for `live_disabled`, `forbidden_project` (`kinetic-surface-v4flp`), or `invalid_emulator_host` (any non-local host).
- **UI Wiring:** `/src/components/business/BusinessSuiteView.tsx`
  - Adds a compact header selector offering strictly **`Preview data (local)`** and **`Emulator data`** (no live production option).
  - Keys loaded dataset and nested sub-view React trees by `${envMode}:${actorUid}`, immediately clearing stale state on switch to eliminate cross-env / cross-account draft leakage.
  - Shows honest async loading, saving (with `savingRef` duplicate-submission guard), and error banners with retry and quick switch back to Preview.
  - Refuses to update committed React state if `commitDatasetChange()` fails.
  - Hides sample reset controls in Emulator mode.
  - Passes `envInfo` as a prop to `BusinessSettingsView.tsx`, which syncs form state via `useEffect` whenever `dataset.settings` changes.

## 2. Important Implementation Honesty Note
Nested Business sub-views (`SalesBillingView`, `QuickPosView`, `PurchasesInventoryView`, `PartiesView`, `ExpensesPaymentsView`, `AccountingGstView`) continue to stage draft edits locally and commit via `onUpdateDataset` -> `repo.commitDatasetChange(dataset, next, actorUid)`. Meanwhile, **all 10 atomic `post*` / `reverseJournal` transactional methods are implemented on both `PreviewBusinessRepository` and `FirestoreBusinessRepository`** for direct transactional callers and the Emulator integration test suite. Full migration of individual sub-view submit handlers to call per-document `post*` methods directly can be done cleanly once Emulator tests run green.

## 3. Verification Evidence
- `grep` check for direct persistence imports in `src/components/business/`: **0 matches**.
- `PreviewBusinessRepository` contract unit tests (`src/utils/businessRepository.test.ts`): **PASS** (16 exact `beatadda_preview_biz_*` keys preserved; session idempotency kept in memory; conflict returns `TransactionDomainError.code === 'idempotency_conflict'`; TB/BS/stock reconciled).
- Browser check (desktop `1440×900` & mobile `390×844`): Switching from Preview -> Emulator cleared Preview UI completely (`hasSettingsForm: false`, `hasBusinessOverview: false`), showed honest error banner & empty workspace, and switching back restored Preview data cleanly (`bizKeys: 16`).
