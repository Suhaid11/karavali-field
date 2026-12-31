# Karavali Field — Phase 5.4 Changelog

**Date:** 2026-12-29

## Code Changes
- `src/repositories/firestoreBusinessRepository.ts`
  - Switched `fetchPage()` from `getDocs(q)` to `getDocsFromServer(q)` so offline/CORS failures never masquerade as empty snapshots.
  - Added `BusinessLoadError`, `classifyFirestoreLoadError()`, `CommitBypassBlockedError`, and `assertEmulatorCommitAllowed()`.
  - Enforced `assertEmulatorCommitAllowed()` inside `commitDatasetChange()`, restricting generic Emulator commits to master data and draft sales/purchase documents while blocking all 13 non-draft/ledger/sequence/audit bypass attempts.
- `src/i18n/businessTranslations.ts`
  - Added EN/KN/HI strings: `emulatorEmptyTitle`, `emulatorEmptyHint`, `emulatorUnavailableTitle`, `permissionDeniedTitle`, `permissionDeniedHint`, `emulatorDraftOnlyNotice`.
- `src/components/business/BusinessSuiteView.tsx`
  - Added `repoErrorCode` tracking and distinct Case A (`emulator_empty`), Case B (`emulator_unavailable`), and Case C (`permission_denied`) error alerts with `data-error-code` and zero fallback to Preview data.
  - Displayed draft/master-data restriction notice in Emulator mode subtitle.
- `scripts/backup-restore-drill.mjs`
  - Replaced blind pre-seed `DELETE` with fail-closed `assertEmulatorDatabaseEmpty()` scanning all 28 collections.
- `scripts/full-emulator-export-import-drill.mjs` (new)
  - Separate native `--export-on-exit` / `--import` verification drill covering all 28 synthetic collections (10 Phase 1–4.1 + 18 Business).
- `scripts/run-emulator-suite.mjs` (new)
  - Dynamic free-port Emulator suite runner avoiding port `8080`, exiting cleanly with code `2` (`BLOCKED (NO_JAVA)`) when Java 21+ is absent, without editing tracked `firebase.json`.
- `src/utils/businessPhase54.test.ts` (new)
  - 6 unit tests covering `classifyFirestoreLoadError`, all 13 `assertEmulatorCommitAllowed` bypass blocks + allowed drafts/master data, and `businessMigration` determinism / drift detection / 16-vs-18 split.

## Documentation Added
- `PHASE_5_4_AUDIT.md`
- `PHASE_5_4_EMULATOR_ENVIRONMENT_REPORT.md`
- `PHASE_5_4_FIRESTORE_RULES_REPORT.md`
- `PHASE_5_4_TRANSACTION_INTEGRITY_REPORT.md`
- `PHASE_5_4_UI_TRANSACTION_INTEGRATION.md`
- `PHASE_5_4_READ_RELIABILITY_REPORT.md`
- `PHASE_5_4_BACKUP_RESTORE_REPORT.md`
- `PHASE_5_4_TRUSTED_POSTING_AUTHORITY_ADR.md`
- `PHASE_5_4_TEST_REPORT.md`
- `PHASE_5_4_CHANGELOG.md`
- `PHASE_5_4_RELEASE_READINESS.md`

## Files Explicitly NOT Modified
- `firestore.rules` (SHA-256 unchanged: `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`)
- `firestore.indexes.json`
- `firebase.json`
- `firebase-applet-config.json` (`kinetic-surface-v4flp`)
- `src/firebase.ts` (`karavali-feild` live writes remain `live_disabled`)
- `server.ts`
- `package.json` (zero new npm packages)
