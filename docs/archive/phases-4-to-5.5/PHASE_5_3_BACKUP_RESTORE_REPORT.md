# Karavali Field — Phase 5.3 Backup & Restore Report (`PHASE_5_3_BACKUP_RESTORE_REPORT.md`)

**Execution Status:** `BLOCKED (NO_JAVA)` — Synthetic Emulator backup/restore drill implemented and syntax-checked, NOT executed against a live Firestore Emulator.  
**Production Exports/Backups Performed:** **NONE** (strictly prohibited during Phase 5.3).

## 1. Synthetic Drill Script (`scripts/backup-restore-drill.mjs`)
- **Command:** `npm run drill:emulator:backup`
- **Guard:** Calls `assertEmulatorSafe()` before initializing Firebase — refuses to run without verified local `demo-karavali-feild` Firestore Emulator.
- **Scope:** Covers all **18** Business collections:
  `businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`.
- **Assertions Implemented:**
  1. Seeds synthetic dataset + derived `stockBalances` + sample `idempotencyKeys` record + `migrationManifests` entry.
  2. Exports full JSON snapshot to an isolated OS temp directory (`os.tmpdir()`).
  3. Wipes the Emulator database via `DELETE /emulator/v1/projects/demo-karavali-feild/databases/(default)/documents` and confirms 0 remaining docs.
  4. Restores every document with preserved IDs.
  5. Asserts 1:1 parity on collection counts, document IDs, sales/purchase/payment totals, balanced Trial Balance, balanced Balance Sheet, reconciled stock ledger, and `verifyMigrationManifestIntegrity() === true`.
  6. Cleans up temp files in `finally`.

## 2. Syntax Verification
- `node --check scripts/backup-restore-drill.mjs`: **PASS**.
- Real Emulator execution remains **`BLOCKED (NO_JAVA)`** until run with Java 21+ on a clean local port.
