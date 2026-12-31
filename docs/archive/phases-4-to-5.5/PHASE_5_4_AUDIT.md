# Karavali Field — Phase 5.4 Audit Report

**Brand:** Karavali Field (*Every galli. Every rupee.*)  
**Phase:** 5.4 — Transactional Workflow Integration, Firestore Emulator Verification & Accounting Trust Boundary  
**Date:** 2026-12-29  
**Release Status:** **NOT READY**

## 1. Baseline Verified From Phase 5.3
- All 10 `PHASE_5_3_*.md` reports preserved on disk.
- `src/components/business/` contains **0** direct matches for `loadBusinessDataset`, `saveBusinessDataset`, or `localStorage`.
- `firestore.rules` (943 lines) SHA-256 unchanged: `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`.
- `firestore.indexes.json` (162 lines) defines **18** composite indexes (6 Phase 1–4 + 12 staged Business indexes). Active `FirestoreBusinessRepository.fetchPage()` queries only `orderBy(documentId())`, so the 12 staged Business composite indexes are not yet exercised by active queries.
- `server.ts` (74 lines) is a static/Vite Express server with `/api/health` and security headers (`x-powered-by` disabled, `nosniff`, `Referrer-Policy`, `Permissions-Policy`), with **no** Firebase Admin SDK, **no** ID token verification, **no** auth middleware, and **no** database persistence.
- `firebase.json` (14 lines) remains untouched (`127.0.0.1:8080`, `singleProjectMode: true`).

## 2. Project Targeting & Safety Boundaries
| Target | Path | Status |
|---|---|---|
| `karavali-feild` | `src/firebase.ts` | Approved production target; live Business writes remain **`live_disabled`**. |
| `kinetic-surface-v4flp` | `firebase-applet-config.json` | Forbidden unrelated config — untouched, never targeted or deployed. |
| `demo-karavali-feild` | Emulator scripts only | Strictly local host (`127.0.0.1`, `localhost`, or `[::1]`) + literal `"Ok"` signature check. |

## 3. Repository & Test Baseline
- Git / CI: **NO_GIT** (not a git repository) and **NO_GITHUB_WORKFLOWS** — no fake CI workflow created; replaced with reproducible local operator runbook (`scripts/run-emulator-suite.mjs`).
- Unit tests: **96/96** baseline → **102/102 PASS** after adding `src/utils/businessPhase54.test.ts` (+6 test cases).
- Rules lint (`eslint firestore.rules`): **PASS**.
- `firestore.rules.test.mjs`: **15** `test(...)` blocks — **`BLOCKED (NO_JAVA)`**.
- `tests/emulator/firestore.business.integration.test.mjs`: **1** end-to-end `test(...)` suite — **`BLOCKED (NO_JAVA)`**.
- Physical-device pilot scenarios: **0/19 `NOT RUN`**.
- External Chartered Accountant (CA) review: **PENDING EXTERNAL CA REVIEW**.

## 4. Prerequisite Gate Decision (§3 & §8.5)
Because Java is absent (`NO_JAVA`), **dynamic Firestore Emulator tests could not execute**. Therefore:
- Official Business UI posting workflows were **NOT** migrated to unverified Firestore transaction methods.
- Generic `commitDatasetChange()` in Emulator mode was restricted via `assertEmulatorCommitAllowed()` so posted documents and official ledger/sequence/audit collections cannot bypass atomic transaction methods.
- Read reliability was fixed (`getDocsFromServer()` + `classifyFirestoreLoadError()` + distinct UI states for `emulator_empty`, `emulator_unavailable`, and `permission_denied`).
