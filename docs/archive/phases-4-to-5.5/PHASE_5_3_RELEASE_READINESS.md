# Karavali Field — Phase 5.3 Release Readiness (`PHASE_5_3_RELEASE_READINESS.md`)

**Release Verdict:** **`PARTIALLY COMPLETE / NOT READY`**  
**Live Business Writes:** **`live_disabled`** (`karavali-feild`)

## 1. Completed Technical Closure Items
- Business Suite UI (`BusinessSuiteView.tsx`, `BusinessSettingsView.tsx`) fully decoupled from `businessStore` / `localStorage` and wired exclusively through `createBusinessRepository()` + `BusinessRepository`.
- Explicit `Preview data (local)` vs `Emulator data` environment selection with zero cross-scope leakage, zero silent fallbacks, duplicate-submit guard, and honest async/error states.
- Fail-closed Emulator environment guard (`scripts/check-emulator-env.mjs`) verified against 5 negative cases including `nginx/1.22.1` occupying port `8080`.
- `96/96` unit tests PASS, `rules:lint` PASS, `tsc --noEmit` PASS, `vite build` PASS, desktop & mobile Chromium regression PASS.
- All 16 `beatadda_preview_biz_*` keys preserved; `firestore.rules` SHA-256 unchanged; zero production actions performed; `kinetic-surface-v4flp` untouched.

## 2. Open Release Blockers
1. **`BLOCKED (NO_JAVA)` — Java 21+ Required:** `firebase-tools 15.39.0` requires Java 21+ (target 25). Because Java is absent here (and container port `8080` runs `nginx/1.22.1`), the following remain **unexecuted**:
   - `npm run test:rules` (18-collection Firestore Security Rules Emulator suite)
   - `npm run test:emulator:business` (real `FirestoreBusinessRepository` transaction & concurrency suite)
   - `npm run drill:emulator:backup` (synthetic 18-collection Emulator backup/restore parity drill)
2. **Client-Side Admin Trust Boundary:** Authoritative double-entry posting still runs client-side; trusted server-side posting authority is required before statutory/tamper-proof accounting claims.
3. **Sub-View Transactional Adoption:** Nested sub-views still commit edits via `onUpdateDataset` -> `commitDatasetChange()`; migrating individual sub-view submit actions to call per-document `post*` methods directly is recommended after Emulator tests pass.
4. **External Field/Production Gates:** 19 physical-device pilot scenarios (`NOT RUN`), production hosting header verification (`NOT RUN`), CI workflow setup (none present), and explicit production deploy approval.
5. **Minor Hardening Follow-Up:** Switch `FirestoreBusinessRepository.fetchPage()` to `getDocsFromServer()` in Emulator mode so transport/CORS failures report `unavailable` rather than empty-collection `No businessSettings document found`.

## 3. Recommended Next Step
Run on a local workstation or CI runner with **Java 21+** (Node 22, Firebase CLI `15.39.0`):
1. `npm run rules:lint && npm run test:rules`
2. `npm run test:emulator:business`
3. `npm run drill:emulator:backup`
Keep `live_disabled` until all three pass and the 19 physical-device pilot scenarios + trusted server-side authority decision are signed off.
