# Karavali Field — Phase 5.4 Transaction Integrity Report

**Date:** 2026-12-29

## 1. Distinction Between Test Layers
| Layer | Status | Evidence |
|---|---|---|
| Pure domain & in-memory transaction logic (`src/utils/*.test.ts`) | **PASS (102/102)** | Includes `businessPhase54.test.ts` (6 tests), plus Phase 5.3 repository & transaction unit tests. |
| Real Firestore Emulator transaction integration (`tests/emulator/firestore.business.integration.test.mjs`, 1 end-to-end suite) | **`BLOCKED (NO_JAVA)`** | Real `runTransaction` contention, `serverTimestamp()`, document-size, and rule-enforcement behaviors are **not yet verified** against Firestore. |
| Production Firestore writes (`karavali-feild`) | **`live_disabled`** | Blocked by `assertWritesAllowedForEnv()`. |

## 2. Generic Commit Bypass Restriction (`assertEmulatorCommitAllowed`)
Added to `src/repositories/firestoreBusinessRepository.ts` and executed inside `commitDatasetChange()`.
- **Allowed through `commitDatasetChange()`:**
  - Master data: `businessSettings`, `parties`, `items`, `warehouses`, `cashBankAccounts`, `accounts`
  - Draft sales documents (create as `draft`, edit `draft → draft`)
  - Draft purchase documents (create as `draft`, edit `draft → draft`)
- **Explicitly blocked (throws `CommitBypassBlockedError`):**
  1. Creating non-draft `salesDocuments`
  2. Promoting `draft → posted` on `salesDocuments`
  3. Modifying already-`posted` `salesDocuments`
  4. Creating non-draft `purchaseDocuments`
  5. Promoting `draft → posted` on `purchaseDocuments`
  6. Modifying already-`posted` `purchaseDocuments`
  7. Any create/update in `payments`
  8. Any create/update in `expenses`
  9. Any create/update in `cashBankTransfers`
  10. Any create/update in `stockMovements`
  11. Any create/update in `journalEntries`
  12. Any create/update in `documentSequences`
  13. Any create/update in `businessAuditLogs`

All 13 bypass scenarios plus allowed draft/master-data edits are verified by unit tests in `src/utils/businessPhase54.test.ts` (6/6 PASS).

## 3. Migration Dry-Run Determinism & 16-vs-18 Split
- Preview `localStorage` keys (`BIZ_KEYS` in `src/utils/businessStore.ts`): **16** keys (15 data collections + `beatadda_preview_biz_seeded`).
- `runBusinessMigrationDryRun()` emits **16** collections (includes derived `stockBalances`; excludes runtime-only `idempotencyKeys` and `migrationManifests`).
- Full Firestore Business schema: **18** collections (16 migrated + `idempotencyKeys` + `migrationManifests`).
- Unit test confirmed identical `contentChecksum` and `collectionChecksums` for fixed `nowMs`, and confirmed `verifyMigrationManifestIntegrity()` flags payload drift on reused document IDs.
