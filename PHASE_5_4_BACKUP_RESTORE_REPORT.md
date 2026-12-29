# Karavali Field — Phase 5.4 Backup & Restore Report

**Date:** 2026-12-29  
**Execution Status:** **`BLOCKED (NO_JAVA)`** (syntax-checked & fail-closed guarded; live Emulator execution pending Java 21+)

## 1. JSON Backup/Restore Drill Hardening (`scripts/backup-restore-drill.mjs`)
- **Risk fixed:** Previously executed a blind `DELETE` against the Emulator database URL before seeding.
- **Hardening applied:** Replaced blind pre-seed `DELETE` with `assertEmulatorDatabaseEmpty(db)`, which scans all **28 collections** (10 Phase 1–4.1 + 18 Business) and aborts fail-closed if ANY unexpected document exists.
- Scope: Exports/wipes/restores all **18 Business collections** via temp JSON snapshot and asserts parity for doc counts, IDs, monetary totals, Trial Balance, Balance Sheet, stock reconciliation, and `verifyMigrationManifestIntegrity()`.
- Static check: `node --check scripts/backup-restore-drill.mjs` → **PASS**.
- Runtime execution: **`BLOCKED (NO_JAVA)`**.

## 2. Native Emulator Export/Import 28-Collection Drill (`scripts/full-emulator-export-import-drill.mjs`)
Created a separate drill verifying native `firebase emulators:exec --export-on-exit` / `--import` round-trips across **all 28 synthetic collections**:
- **10 Phase 1–4.1 collections:** `admins`, `users`, `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`
- **18 Business collections:** `businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`
- Supports `--phase=seed|verify --expected=<path>`.
- Static check: `node --check scripts/full-emulator-export-import-drill.mjs` → **PASS**.
- Runtime execution: **`BLOCKED (NO_JAVA)`**.

## 3. Production Backup / Restore
- **NOT PERFORMED.** Zero production exports, imports, backups, or cleanup actions were executed against `karavali-feild` or `kinetic-surface-v4flp`.
