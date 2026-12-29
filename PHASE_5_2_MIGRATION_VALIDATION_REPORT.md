# Karavali Field — Phase 5.2 Migration Dry-Run Validation Report

**Date:** 2026-12-28  
**Module:** `/src/utils/businessMigration.ts` (strictly read-only; zero `localStorage` mutations; zero Firestore writes)  
**Test Suite:** `/src/utils/businessMigration.test.ts` (**`PASS`**, included in 92/92 unit tests)  
**UI Dry-Run Check (`Business Settings → Run dry-run check`):** **`PASS` (`Errors: 0, Warnings: 0`)**

---

## 1. 16-vs-18 Collection Coverage
- **16 migrated collections:** `businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `businessAuditLogs`.
- **2 intentionally excluded target-side collections:** `idempotencyKeys` (runtime replay guards) and `migrationManifests` (generated post-dry-run/post-import).

---

## 2. Deterministic Checksums & Tamper Detection Added in Phase 5.2
- Added per-collection `collectionChecksums` and aggregate `contentChecksum` (dual 32-bit FNV-1a over canonical ID-sorted records) to `MigrationManifest`.
- Excluded volatile `updatedAtMs` from derived `stockBalances` hashing so integrity checks are strictly wall-clock-independent (verified across differing `nowMs` values and reversed input arrays).
- Exported `verifyMigrationManifestIntegrity(dataset, manifest)` to catch manifest tampering, `schemaVersion` mismatch, accounting total drift, and payload changes on reused document IDs.

---

## 3. Adversarial Validation Matrix

| Category / Issue Code | Checked In Code | Tested | Status |
|---|---|---|---|
| Clean seeded dataset (zero errors/warnings, source untouched) | Yes | Yes | **PASS** |
| Order-independent deterministic `contentChecksum` (time-independent) | Yes | Yes | **PASS** |
| Manifest tampering detection (`trialBalanceDebitPaise` +1) | Yes | Yes | **PASS** |
| Payload drift on reused document ID (`parties` name modified) | Yes | Yes | **PASS** |
| Idempotent re-run skips existing target IDs (`already_present_skipped`) | Yes | Yes | **PASS** |
| `duplicate_id` / `missing_id` | Yes | Yes | **PASS** |
| `unsupported_schema_version` (`schemaVersion !== 1`) | Yes | Yes | **PASS** |
| `missing_required_field` (party/item/warehouse/account name, docDate, empty lines, paymentDate, movementDate, entryDate) | Yes | Yes | **PASS** |
| `dangling_party_ref` (sales, purchase, payments) | Yes | Yes | **PASS** |
| `dangling_warehouse_ref` (sales, purchase, stockMovements) | Yes | Yes | **PASS** |
| `dangling_item_ref` (warning on sales line, error on stockMovements) | Yes | Yes | **PASS** |
| `dangling_account_ref` (journal line) | Yes | Yes | **PASS** |
| `invalid_paise_amount` (float paise, negative doc total, zero/negative payment, invalid account opening balance) | Yes | Yes | **PASS** |
| `doc_balance_mismatch` (`paidPaise + balancePaise !== grandTotalPaise`) | Yes | Yes | **PASS** |
| `payment_split_mismatch` (`allocatedPaise + unallocatedAdvancePaise !== amountPaise`) | Yes | Yes | **PASS** |
| `invalid_sequence` (`lastNumber < 1` or missing `docType`/`financialYear`/`prefix`) | Yes | Yes | **PASS** |
| `unbalanced_journal` (Dr != Cr or header/line mismatch) | Yes | Yes | **PASS** |
| `trial_balance_mismatch` | Yes | Yes | **PASS** |
| `balance_sheet_mismatch` | Yes | Yes | **PASS** |
| `stock_projection_mismatch` (`stockBalances` vs `stockMovements` ledger) | Yes | Yes | **PASS** |
| Real Emulator import of manifest | N/A | Not run | **`BLOCKED (NO_JAVA)`** |
| Production Firestore migration | Prohibited | Not run | **NOT RUN (blocked)** |

---

## 4. UI Dry-Run Snapshot Evidence (Headless Chromium, Preview Data)
- Banner: `Dry-run checks passed — ready for controlled emulator testing. (Errors: 0, Warnings: 0)`
- Checks: Trial balance **Balanced**, Balance sheet **Balanced**, Stock ledger **Balanced**.
- Counts: `businessSettings: 1`, `parties: 4`, `items: 5`, `warehouses: 2`, `salesDocuments: 3`, `purchaseDocuments: 1`, `payments: 2`, `expenses: 2`, `cashBankAccounts: 3`, `cashBankTransfers: 0`, `stockMovements: 8`, `stockBalances: 4`, `accounts: 20`, `journalEntries: 7`, `documentSequences: 7`, `businessAuditLogs: 1`.
