# Karavali Field — Phase 5.2 Release Readiness Matrix

**Date:** 2026-12-28  
**Target Firebase Project:** `karavali-feild` (`/src/firebase.ts`)  
**Forbidden / Untouched Config:** `kinetic-surface-v4flp` (`/firebase-applet-config.json`)  
**Production Release Verdict:** **`NOT READY`**

> **Strict Gate Discipline:** No `BLOCKED`, `NOT RUN`, or `PENDING EXTERNAL REVIEW` gate has been converted to `PASS`. Do **not** deploy to production Firebase or Hosting until all open release blockers below are genuinely resolved.

---

## 1. Consolidated Release Gate Table

| # | Release Gate | Status | Evidence / Blocker |
|---|---|---|---|
| 1 | Unit test suite (`npm run test:unit`) | **`PASS`** | **92/92** tests passing (incl. Phase 5.2 idempotency conflict, metadata, failed-tx zero-sequence, adversarial migration & manifest integrity tests) |
| 2 | TypeScript check (`tsc --noEmit`) | **`PASS`** | 0 errors |
| 3 | Production build (`vite build`) | **`PASS`** | Built cleanly; `BusinessSuiteView-CybxMjST.js` lazy-loaded (1.58 MB raw / 368.0 KB gzip / 292.6 KB brotli); `echarts` excluded from `index-*.js` |
| 4 | Static Firestore rules lint (`eslint firestore.rules`) | **`PASS`** | 0 errors; SHA-256 `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699` |
| 5 | Rule overlap & 18-vs-16 collection reconciliation | **`PASS`** | 0 overlaps; 16 migrated + 2 target-side runtime collections (`idempotencyKeys`, `migrationManifests`) documented |
| 6 | In-memory transaction & accounting integrity | **`PASS`** | Serialized `InMemoryTxStore` + 21-scenario cycle + idempotency conflict & metadata guards |
| 7 | Migration dry-run validator & tamper-evident manifest | **`PASS`** | 20+ adversarial checks + time-independent deterministic `contentChecksum` + UI check (`Errors: 0, Warnings: 0`) |
| 8 | Headless Chromium regression (desktop + mobile) | **`PASS`** | `1440×900` & `390×844`, 0 console errors, 6 upstream OpenFreeMap shield warnings, 0 horizontal overflow (does **not** substitute for physical devices) |
| 9 | Environment isolation & project-ID safety | **`PASS`** | `kinetic-surface-v4flp` hard-blocked & untouched; live writes to `karavali-feild` blocked in code; zero deploy/write commands executed |
| 10 | BusinessSuiteView repository wiring | **`OPEN GAP`** | `BusinessSuiteView.tsx` still calls `loadBusinessDataset` / `saveBusinessDataset` directly; `PreviewBusinessRepository` & `FirestoreBusinessRepository` ready but not yet wired |
| 11 | Firestore Security Rules Emulator (`npm run test:rules`) | **`BLOCKED`** | **`NO_JAVA`** (`java: not found`); run on a JDK 11+ machine |
| 12 | Real Firestore Emulator transaction integration tests | **`BLOCKED`** | **`NO_JAVA`** (`java: not found`); cannot verify live multi-client retries/rules |
| 13 | Synthetic Emulator Backup & Restore drill | **`BLOCKED`** | **`NO_JAVA`** (`java: not found`); drill procedure documented in `PHASE_5_2_BACKUP_RESTORE_REPORT.md` |
| 14 | Production rules & index publication (`karavali-feild`) | **`NOT RUN`** | Strictly prohibited until Gates 11–13 pass |
| 15 | Live hosting security headers (`curl -sI`) | **`NOT RUN`** | Pending deployment target; local Express headers verified |
| 16 | Firebase App Check readiness | **`NOT RUN`** | Not configured / not enforced (monitor-only recommended post-pilot) |
| 17 | Physical-device field pilot (19 scenarios) | **`NOT RUN`** | 0 / 19 executed on real Android/iPhone devices (`PHASE_5_2_DEVICE_PILOT_MATRIX.md`) |
| 18 | External Chartered Accountant (CA) review | **`PENDING EXTERNAL REVIEW`** | Review packet ready (`PHASE_5_2_CA_REVIEW_PACKET.md`) |

---

## 2. Recommended Next Steps (Exact Order)
1. On a machine with **JDK 11+**, run `npm run test:rules` and execute the synthetic Emulator Backup & Restore drill against `demo-karavali-feild`.
2. Wire `BusinessSuiteView.tsx` through `BusinessRepository` (`PreviewBusinessRepository` default, `FirestoreBusinessRepository` for Emulator/approved pilot).
3. Submit `PHASE_5_2_CA_REVIEW_PACKET.md` for external CA sign-off before commercial billing or GST filing.
4. Only after explicit owner approval, publish reviewed `firestore.rules` + `firestore.indexes.json` to **`karavali-feild`**, verify live hosting headers & baseline backup, and execute the 19 physical-device pilot scenarios.
