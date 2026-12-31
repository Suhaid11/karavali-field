# KARAVALI FIELD — PHASE 5.1 MIGRATION REPORT

**Date:** 2026-12-28 (IST)  
**Source:** Local browser preview storage (`beatadda_preview_biz_*`, 16 keys — **untouched, never renamed or deleted**)  
**Target Mode:** **`dry_run`** / **`emulator`** ONLY (live production migration to `karavali-feild` is **STRICTLY BLOCKED**).

---

## 1. Dry-Run Engine (`src/utils/businessMigration.ts`)

`runBusinessMigrationDryRun(dataset, options)` performs **read-only** validation across all 16 business collections:
1. Duplicate document ID detection across every collection.
2. Referential integrity checks (dangling `partyId`, `warehouseId`, `itemId`, `accountId`).
3. Monetary integrity checks (strict integer paise, non-negative document totals, positive payments).
4. Double-entry journal balance checks (`sum Dr === sum Cr > 0` and matches header totals).
5. Trial Balance, Balance Sheet, and Stock Ledger vs `stockBalances` reconciliation.
6. Idempotent manifest generation (`MigrationManifest`) tracking `importedIds` so re-running an import skips already-present documents cleanly without duplication.

---

## 2. Verified Dry-Run Output on Seeded Preview Dataset

Executed both in `businessMigration.test.ts` and live inside headless Chromium via **Business Settings → Run dry-run check**:

| Collection | Records | Errors | Warnings |
|------------|---------|--------|----------|
| `businessSettings` | 1 | 0 | 0 |
| `parties` | 4 | 0 | 0 |
| `items` | 5 | 0 | 0 |
| `warehouses` | 2 | 0 | 0 |
| `salesDocuments` | 3 | 0 | 0 |
| `purchaseDocuments` | 1 | 0 | 0 |
| `payments` | 2 | 0 | 0 |
| `expenses` | 2 | 0 | 0 |
| `cashBankAccounts` | 3 | 0 | 0 |
| `cashBankTransfers` | 0 | 0 | 0 |
| `stockMovements` | 8 | 0 | 0 |
| `stockBalances` | 4 | 0 | 0 |
| `accounts` | 20 | 0 | 0 |
| `journalEntries` | 7 | 0 | 0 |
| `documentSequences` | 7 | 0 | 0 |
| `businessAuditLogs` | 1 | 0 | 0 |

- **Overall:** `valid: true`, `errorCount: 0`, `warningCount: 0`, `trialBalanceBalanced: true`, `balanceSheetBalanced: true`, `stockReconciled: true`.
- **Source mutation check:** `JSON.stringify(ds)` before === after (`100%` read-only).
- **Re-run duplicate guard:** Re-running with `existingTargetIds: first.manifest.importedIds` yields `pendingImportCount === 0` across all 16 collections.

---

## 3. Production Migration Gate

No production data migration has been executed or unlocked. Before any future live import:
1. Resolve Phase 4.1 release gates (Java emulator tests, backup/restore drill, 19 physical-device pilot scenarios).
2. Confirm target Firebase project `karavali-feild` (never `kinetic-surface-v4flp`).
3. Perform full Firestore export backup and verify restore in an isolated project.
4. Run a controlled emulator import using the exported manifest JSON and sign off on checksums.
