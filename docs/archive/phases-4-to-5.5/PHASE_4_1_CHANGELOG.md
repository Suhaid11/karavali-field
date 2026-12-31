# Phase 4.1 Changelog — Karavali Field

Phase 4.1 is a narrowly scoped **release-hardening & verification** milestone (no new product features, no rebuild, no automatic production deployment, zero paid services).

---

## Added Files
- `/firebase.json` — Configures Firestore `rules`, `indexes`, and isolated local emulator (`127.0.0.1:8080`, `singleProjectMode: true`). Intentionally omits hosting targets and default project aliases.
- `/firestore.indexes.json` — Declares deterministic cursor-pagination and change-log composite indexes for `visits`, `saleEntries`, `shopChangeLogs`, and `saleChangeLogs`.
- `/src/utils/pagination.ts` — Pure, unit-testable `fetchAllCursorPages()` (dedupe by `id`, stuck-cursor guard, `maxPages` safety cap with explicit `truncated` flag) and `mergeRecordsById()`.
- `/src/utils/pagination.test.ts` — Unit tests covering 350 visits (>300 cap), 550 sale entries (>500 cap), overlap deduplication, paise-exact totals, legacy documents missing `routeDate`, truncation warning, stuck cursor guard, and live-delta merge.
- `/PHASE_4_1_AUDIT.md` — Full Phase 4.1 release-gate audit.
- `/PHASE_4_1_CHANGELOG.md` — This file.
- `/PHASE_4_1_TEST_REPORT.md` — Exact measured test results, blockers, and release verdict.
- `/FIREBASE_RELEASE_CHECKLIST.md` — Step-by-step manual release, rules diff, index deployment, hosting verification, and rollback checklist for `--project=karavali-feild`.

## Modified Files
- `/package.json`
  - Added **devDependency** `@firebase/rules-unit-testing` (required solely for `firestore.rules.test.mjs`; excluded from production bundle).
  - Added safe scripts: `test:unit`, `rules:lint`, and `test:rules`.
  - No deploy script added.
- `/firestore.rules.test.mjs`
  - Switched emulator project ID to isolated **`demo-karavali-feild`**.
  - Added loud startup guards failing immediately if `FIRESTORE_EMULATOR_HOST` is unset or `firestore.rules` is missing/invalid.
  - Added Phase 4.1 regression tests for non-admin collection listing (`admins`, `users`, `shopChangeLogs`, `saleChangeLogs`), unauthorized route creation, forged `createdByUid`/`ownerUid`, invalid visit transitions (`visited → open`, `skipped → visited`), valid `saleEntries` creation on `visited` visits, forged `saleChangeLogs`, and unauthenticated writes.
- `/src/App.tsx`
  - Added complete cursor-paginated Sheet/Closeout loading (`orderBy(documentId())` + `startAfter(cursor)` + `limit(250)`) merged with live `onSnapshot` deltas via `mergeRecordsById`.
  - Added `clearProtectedState()` so inactive/disabled users and logout clear `sales`, `paginatedVisits`, `paginatedSales`, `shopLogs`, `saleLogs`, `photoDataMap`, and `requestedPhotoIdsRef` in addition to shops/routes/visits.
  - Added error-driven (non-polling) `verifyActiveOnPermissionDenied()` that re-checks `users/{uid}` once on `permission-denied` and immediately transitions disabled non-admins to the Waiting/Disabled screen.
- `/src/components/SheetView.tsx`
  - Added honest loading, error (with **Reload records** button), and truncation banners.
  - Masks KPI totals (`—`) and disables **Download Excel** while loading or errored.
- `/src/components/DailyCloseoutView.tsx`
  - Masks KPI totals (`—`) and disables **Export JSON snapshot** / **Download Excel** while loading or errored, and surfaces the truncation warning if hit.
- `/src/i18n/translations.ts`
  - Added 4 pagination status keys (`sheetLoadingAll`, `sheetLoadError`, `sheetTruncatedWarning`, `sheetReloadRecords`) in English, Kannada, and Hindi.
- `/DATA_RECOVERY_RUNBOOK.md`
  - Updated with complete collection inventory, export coverage vs exclusions, authorized local free-tier backup/validation/restore procedure, tool/permission/billing requirements, and operational risks.
- `/FIELD_PILOT_RUNBOOK.md`
  - Preserved all 19 scenarios, organized by operational category with Expected / Actual / Pass-Fail fields, explicit **Not run** status for real-device items, and Admin Pilot Sign-Off table.

## Intentionally Unchanged
- `/src/firebase.ts` remains wired to **`karavali-feild`**.
- `/firebase-applet-config.json` (`kinetic-surface-v4flp`) remains untouched as AI Studio platform-managed config.
- `/firestore.rules` unchanged in Phase 4.1 (passed `eslint firestore.rules`; awaiting emulator execution + manual review/publish to `karavali-feild`).
- All Phase 1–4 features, EN/KN/HI branding (**Karavali Field** / *"Every galli. Every rupee."*), and `beatadda_*` `localStorage` keys preserved.
- Zero production deployments, zero data migrations, zero new runtime dependencies, zero paid services.
