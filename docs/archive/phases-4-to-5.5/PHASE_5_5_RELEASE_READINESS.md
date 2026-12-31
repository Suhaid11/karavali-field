# Karavali Field — Phase 5.5 Release Readiness Decision

**Date:** 29 December 2026 (IST)  
**Product:** Karavali Field (*Every galli. Every rupee.*)  
**Approved Production Project:** `karavali-feild` (`live_disabled`, UNTOUCHED)  
**Local Emulator Project:** `demo-karavali-feild`  
**Forbidden Project:** `kinetic-surface-v4flp` (HARD-BLOCKED)

---

## Final Release Readiness Verdict

# **NOT READY**

Karavali Field Phase 5.5 delivers the complete distributor operations codebase, clean empty startup, safe sample-data cleanup, master data management & blank templates, atomic transactional posting, mobile Shop/Route/Salesman GST billing, returns/reconciliation, authoritative validation endpoint, and 108/108 passing automated unit/integration tests. **However, production rollout to `karavali-feild` remains `NOT READY` due to explicit unverified external & runtime gates documented honestly below.**

---

## Release Gate Scorecard

| # | Gate | Status | Evidence / Blocker |
|---|---|---|---|
| 1 | TypeScript Typecheck (`tsc --noEmit`) | **PASS** | 0 errors |
| 2 | Production Vite Build (`npm run build`) | **PASS** | Clean build (`dist/assets` 6.9M, lazy chunks active) |
| 3 | Automated Unit & Integration Suite (`npm run test:unit`) | **PASS** | **108 / 108 PASS** (8 suites, 0 failed, 0 skipped) |
| 4 | Firestore Rules Syntax Lint (`npm run rules:lint`) | **PASS** | `eslint firestore.rules` 0 errors (local only, NOT deployed) |
| 5 | Clean Startup & Safe Sample-Data Cleanup | **PASS** | Zero synthetic auto-seeding; 16 `beatadda_preview_biz_*` keys preserved; snapshot+manifest cleanup verified |
| 6 | Live Local Server & Trusted Validator Smoke | **PASS** | `/` HTTP 200, `/api/health` HTTP 200, `/api/business/trusted-post/validate` rejects tampered totals (HTTP 422), `/api/business/trusted-post/commit` fail-closed (HTTP 503) |
| 7 | Canonical Firebase Account Identity & CLI Auth | **BLOCKED** | `CANONICAL_FIREBASE_ACCOUNT_EMAIL` was an unpopulated placeholder; `firebase login:list` shows `No authorized accounts`; zero cloud CLI commands run |
| 8 | Local Firestore Emulator Rules Suite (`demo-karavali-feild`) | **BLOCKED (`NO_JAVA`)** | Java 21+ not installed in container (`java: not found`) |
| 9 | Local Firestore Emulator Business Transactions Suite | **BLOCKED (`NO_JAVA`)** | Java 21+ not installed in container (`java: not found`) |
| 10 | Local Emulator JSON Backup & Restore Drill | **BLOCKED (`NO_JAVA`)** | Java 21+ not installed in container (`java: not found`) |
| 11 | Local Emulator Native 28-Collection Export/Import Drill | **BLOCKED (`NO_JAVA`)** | Java 21+ not installed in container (`java: not found`) |
| 12 | Trusted Server-Side Cloud Firestore Commit Authority | **BLOCKED (FAIL-CLOSED)** | Intentionally returns HTTP `503` pending Firebase Admin SDK credentials, ID-token verification, and Emulator verification |
| 13 | Automated Headless Browser E2E Suite | **NOT EXECUTED** | Playwright / Chromium unavailable in container |
| 14 | Physical Mobile Device Field Pilot (Android/iOS) | **PENDING (0 / 19)** | Requires physical field devices outside container |
| 15 | External CA GST & Double-Entry Accounting Sign-Off | **PENDING** | External chartered accountant review outside container |

---

## Exact Next Steps Required Before Any Live Release to `karavali-feild`

1. **Authenticate Canonical Firebase Admin Account:** Confirm the exact canonical Firebase Admin email outside this session, authenticate with `firebase login`, and verify `firebase use karavali-feild` (never `kinetic-surface-v4flp`).
2. **Run All 4 Local Emulator Suites with JDK 21+:** On a workstation/CI runner with Temurin/OpenJDK 21+, execute `node scripts/run-emulator-suite.mjs` against `demo-karavali-feild` and verify 100% pass on Rules, Business Transactions, JSON Backup/Restore, and Native 28-Collection Export/Import drills.
3. **Wire & Verify Trusted Server-Side Posting Authority:** Configure Firebase Admin SDK + `verifyIdToken()` on the trusted server host, run Emulator end-to-end tests for Salesman invoice/return/payment commits, and only then flip `trustedPostingCommitEnabled` from fail-closed `503`.
4. **Complete External Validations:** Run mobile Playwright/manual device pilot across the 19-point device matrix (`PHASE_5_2_DEVICE_PILOT_MATRIX.md`) and obtain external CA sign-off on `PHASE_5_2_CA_REVIEW_PACKET.md`.
5. **Controlled Production Rollout:** Only after Gates 7–15 pass, deploy verified `firestore.rules` & indexes to `karavali-feild`, configure App Check in monitor mode first, and enable live mode under operator supervision.
