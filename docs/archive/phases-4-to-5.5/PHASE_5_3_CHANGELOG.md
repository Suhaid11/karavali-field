# Karavali Field — Phase 5.3 Changelog (`PHASE_5_3_CHANGELOG.md`)

## Modified Files
- **`src/utils/businessEnv.ts`** — Added `'invalid_emulator_host'` error code, `BIZ_ENV_PREF_KEY` (`karavali_biz_env_mode`), `isLocalEmulatorHost()`, `parseEmulatorHost()`, `readStoredBusinessEnvChoice()`, `writeStoredBusinessEnvChoice()`, and hardened Emulator host / `demo-` project validation.
- **`src/repositories/businessRepository.ts`** — Extended `BusinessRepository` contract with `resetSampleDataset()`, `commitDatasetChange()`, optional `nowMs`, and all 10 atomic `post*` / `reverseJournal` methods.
- **`src/repositories/previewBusinessRepository.ts`** — Rewrote with session-scoped in-memory `idempotencyKeys`, `resetSampleDataset()`, `commitDatasetChange()`, optional `_actorUid` on `save*`, and all 10 atomic transaction methods while preserving all 16 `beatadda_preview_biz_*` keys.
- **`src/repositories/firestoreBusinessRepository.ts`** — Rewrote with `diffRows()`, `upsertDoc()` preserving `createdAt`/`createdByUid`, append-only protections on `stockMovements`/`journalEntries`/`businessAuditLogs`, fail-closed empty-emulator error in `loadFullDataset()`, `resetSampleDataset()` block, and all 10 atomic `runTransaction` methods.
- **`src/components/business/BusinessSuiteView.tsx`** — Removed all direct `businessStore` imports; wired to `createBusinessRepository()`, added `Preview data (local)` / `Emulator data` selector, scope-keyed (`${envMode}:${actorUid}`) loading/clearing, duplicate-submission `savingRef` guard, bounded Emulator load timeout, and honest error/empty states.
- **`src/components/business/BusinessSettingsView.tsx`** — Removed direct `resolveBusinessEnvironment()` call; accepted `envInfo` prop and synced form state on `dataset.settings` changes.
- **`src/i18n/businessTranslations.ts`** — Added EN/KN/HI strings for `envSelectorLabel`, `loadingData`, `savingData`, `retryBtn`, and `emulatorErrorHint`.
- **`package.json`** — Added `test:emulator:business` and `drill:emulator:backup` npm scripts (no new dependencies installed).

## Created Files
- **`src/repositories/createBusinessRepository.ts`** — Fail-closed factory binding strictly to Preview or isolated named local Emulator app (`karavali-biz-emulator-${projectId}`).
- **`scripts/check-emulator-env.mjs`** — Fail-closed CLI & module guard validating local host, `demo-karavali-feild` project ID, TCP reachability, and Firestore Emulator HTTP signature (rejecting `nginx/1.22.1` on port 8080).
- **`tests/emulator/firestore.business.integration.test.mjs`** — Real `FirestoreBusinessRepository` Emulator integration test suite (syntax-checked; execution `BLOCKED (NO_JAVA)`).
- **`scripts/backup-restore-drill.mjs`** — Synthetic 18-collection Emulator backup/restore parity script (syntax-checked; execution `BLOCKED (NO_JAVA)`).
- **`src/utils/businessRepository.test.ts`** — Unit tests covering `businessEnv`, `createBusinessRepository` fail-closed guards, preference isolation, and full `PreviewBusinessRepository` contract.
- **10 Phase 5.3 Reports:** `PHASE_5_3_AUDIT.md`, `PHASE_5_3_REPOSITORY_INTEGRATION.md`, `PHASE_5_3_FIRESTORE_INTEGRATION_REPORT.md`, `PHASE_5_3_SECURITY_EMULATOR_REPORT.md`, `PHASE_5_3_BACKUP_RESTORE_REPORT.md`, `PHASE_5_3_TRUST_BOUNDARY_REVIEW.md`, `PHASE_5_3_MIGRATION_VALIDATION_REPORT.md`, `PHASE_5_3_TEST_REPORT.md`, `PHASE_5_3_CHANGELOG.md`, `PHASE_5_3_RELEASE_READINESS.md`.

## Intentionally Untouched
- `firestore.rules` (SHA-256 `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`)
- `firestore.indexes.json`
- `firebase.json`
- `firebase-applet-config.json` (`kinetic-surface-v4flp` never touched)
- `src/firebase.ts` (`karavali-feild` live writes remain `live_disabled`)
- All 16 `beatadda_preview_biz_*` `localStorage` keys and Phase 1–4.1 features/branding/EN-KN-HI translations.
