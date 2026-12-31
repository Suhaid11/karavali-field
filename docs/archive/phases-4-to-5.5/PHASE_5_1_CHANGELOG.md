# KARAVALI FIELD — PHASE 5.1 CHANGELOG

**Date:** 2026-12-28 (IST)  
**Scope:** Persistence architecture, transactional integrity, reconciliation, migration dry-run tooling, and Firestore rules hardening for the existing Phase 5 Business Suite.  
**Preserved:** All Phase 1–5 features, existing `beatadda_*` / `beatadda_preview_biz_*` `localStorage` keys, English / Kannada / Hindi support, zero new npm packages, zero paid services, zero production deployments.

---

## Added Files

- `src/utils/businessEnv.ts` — Explicit `preview` / `emulator` / `live_disabled` environment resolver with hard rejection of `kinetic-surface-v4flp` and write-guard enforcement blocking live production writes to `karavali-feild`.
- `src/utils/lifecycle.ts` — Explicit document lifecycle state machine (`draft`, `pending_approval`, `posted`, `partially_paid`, `paid`, `overdue`, `converted`, `cancelled`, `reversed`) with edit/delete guards and payment-projection-only patch validation.
- `src/utils/businessTransactions.ts` — Pure read-before-write transactional posting engine (`postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postPaymentTx`, `postExpenseTx`, `postCashTransferTx`, `postStockAdjustmentTx`, `postStockTransferTx`, `reverseJournalTx`), `reconcileStockBalancesFromLedger`, and `InMemoryTxStore` supporting simulated concurrency races & retry loops.
- `src/repositories/businessRepository.ts` — Typed repository interface decoupling UI components from storage implementations.
- `src/repositories/previewBusinessRepository.ts` — Local preview adapter preserving all 16 `beatadda_preview_biz_*` keys intact.
- `src/repositories/firestoreBusinessRepository.ts` — Real Firestore SDK adapter using `runTransaction`, `serverTimestamp()`, and bounded cursor pagination, strictly gated by `assertWritesAllowedForEnv`.
- `src/utils/businessMigration.ts` — Read-only preview-to-Firestore dry-run validator, duplicate/dangling-reference/imbalance/stock-mismatch detector, and idempotent JSON manifest generator.
- `src/utils/businessTransactions.test.ts` — Unit & concurrency test suite (concurrent final-unit stock sales, multi-line oversell, retry conflict loops, idempotency replay, simultaneous FY numbering, duplicate supplier bills, full accounting & inventory cycle, lifecycle & environment guards).
- `src/utils/businessMigration.test.ts` — Migration dry-run, issue detection, and idempotent re-run tests.
- Phase 5.1 documentation suite (9 markdown deliverables).

## Modified Files

- `firestore.rules` — Hardened Phase 5.1 Business Suite block covering **18 collections** (`businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`) with strict admin-only access, `schemaVersion == 1`, server timestamps, actor UID checks, monotonic sequence increment (`+1`), balanced immutable journals, create-once idempotency keys, and controlled payment-projection-only updates. *(Local only — NOT deployed.)*
- `firestore.indexes.json` — Added 12 composite indexes for paginated Business Suite queries (`salesDocuments`, `purchaseDocuments`, `payments`, `stockMovements`, `journalEntries`, `businessAuditLogs`). All 6 existing Phase 1–4 indexes retained unchanged.
- `firestore.rules.test.mjs` — Added Phase 5.1 emulator security tests covering all 18 Business collections across unauthenticated, pending, disabled, salesman 1, salesman 2, and admin contexts.
- `src/i18n/businessTranslations.ts` — Added EN/KN/HI strings for environment isolation labels and the dry-run reconciliation card.
- `src/components/business/BusinessSuiteView.tsx` — Added clear isolated environment label (`Preview data (local)` / `Emulator data`) in the header.
- `src/components/business/BusinessSettingsView.tsx` — Added compact Admin-only **Data Environment & Dry-Run Reconciliation** panel with read-only dry-run execution and manifest JSON download.

## Bug Fixes During Verification

- Fixed `TS7022` circular type inference on `page` in `src/repositories/firestoreBusinessRepository.ts` by adding explicit `PageResult<T>` annotation.
