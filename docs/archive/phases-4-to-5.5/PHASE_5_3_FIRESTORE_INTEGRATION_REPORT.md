# Karavali Field — Phase 5.3 Firestore Integration Report (`PHASE_5_3_FIRESTORE_INTEGRATION_REPORT.md`)

**Execution Status:** `BLOCKED (NO_JAVA)` — Code and fail-closed test harness implemented; live Emulator execution could not run in this container.

## 1. Environment Hardening Implemented
- **`src/utils/businessEnv.ts`:**
  - Added `'invalid_emulator_host'` error code, `isLocalEmulatorHost()`, `parseEmulatorHost()`, `readStoredBusinessEnvChoice()`, and `writeStoredBusinessEnvChoice()`.
  - `resolveBusinessEnvironment()` and `assertWritesAllowedForEnv()` reject non-local hosts, non-`demo-` project IDs in Emulator mode, and `kinetic-surface-v4flp` unconditionally.
  - `karavali_biz_env_mode` is kept strictly separate from `beatadda_preview_biz_*`.
- **`src/repositories/firestoreBusinessRepository.ts`:**
  - `loadFullDataset()` throws an explicit error when `businessSettings` is absent — never silently imports Preview data.
  - `resetSampleDataset()` throws `EnvironmentBlockedError('live_writes_disabled', ...)`.
  - `commitDatasetChange()` diffs rows via `diffRows()`, preserves `createdAt`/`createdByUid` on updates via `updateDoc()`, and enforces append-only creates on `stockMovements`, `journalEntries`, and `businessAuditLogs`.
  - Exposes all 10 atomic `runTransaction` methods calling shared `post*Tx` / `reverseJournalTx` engines.

## 2. Observation from Live Browser Check
During headless Chromium testing on `127.0.0.1:8080` (where `nginx/1.22.1` occupies port 8080 in this container instead of a Firestore Emulator), `Firestore.Listen` failed with a CORS error (`net::ERR_FAILED`), causing the Firestore JS SDK offline cache to return empty snapshots for `getDocs()`. Consequently, `loadFullDataset()` failed closed honestly with:
`"No businessSettings document found in emulator (demo-karavali-feild). Preview data is never silently imported into Emulator mode."`
Zero Preview data leaked. As a future hardening polish, `fetchPage()` can switch to `getDocsFromServer()` in Emulator mode so transport failures surface specifically as `unavailable` rather than empty-collection errors.

## 3. Emulator Integration Suite Ready (`tests/emulator/firestore.business.integration.test.mjs`)
Script added to `package.json`: `npm run test:emulator:business`.  
Tests prepared (all fail-closed behind `assertEmulatorSafe()`):
1. Fail-closed load on empty Emulator database.
2. Seed baseline dataset and verify repository reload parity.
3. Concurrent final-unit oversell race (`Promise.allSettled`: exactly 1 fulfilled, 1 rejected).
4. Oversell atomicity (failed tx leaves ledger clean).
5. Idempotency replay (`idempotentReplay === true`) and conflict (`code === 'idempotency_conflict'`).
6. Purchase bill, overpayment rejection, partial payment + advance, expense posting, journal reversal, and double-reversal rejection.
7. Trial Balance, Balance Sheet, Stock Ledger reconciliation, and cursor pagination.

## 4. Why Execution Is Blocked
- Container lacks Java (`java: not found`, `NO_JAVA`). `firebase-tools 15.39.0` strictly requires **Java 21+ (target 25)**.
- Container port `8080` is occupied by `nginx/1.22.1`.
- **No mocked or in-memory test is claimed as a substitute for real Firestore Emulator verification.**
