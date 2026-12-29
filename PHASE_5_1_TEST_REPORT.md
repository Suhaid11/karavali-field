# KARAVALI FIELD — PHASE 5.1 TEST REPORT

**Date:** 2026-12-28 (IST)  
**Environment:** Container Linux (Node.js + `tsx --test` + `tsc --noEmit` + `eslint` + `vite build` + headless Chromium via `playwright-cli`)  
**Firestore Emulator Runtime:** **BLOCKED** (`java: not found` in container)

---

## 1. Automated Verification Matrix

| Check | Command | Result | Details |
|-------|---------|--------|---------|
| Unit & Concurrency Tests | `npx --yes tsx --test src/utils/*.test.ts` | **PASS** | **88/88 passed**, 0 failed (78 existing Phase 1–5 + 10 new Phase 5.1 tests) |
| Firestore Rules Syntax Lint | `npm run rules:lint` (`eslint firestore.rules`) | **PASS** | 0 errors |
| TypeScript Strict Check | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors (fixed 1 `TS7022` in `firestoreBusinessRepository.ts`) |
| Production Bundle Build | `vite build` (`compile_applet`) | **PASS** | Succeeded cleanly |
| Firestore Emulator Rules Tests | `firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"` | **BLOCKED** | Java (`jre/jdk 11+`) is not installed in this container (`NO_JAVA`). Tests are authored and expanded for all 18 Business collections but **NOT executed**. |
| Headless Chromium UI Check | `playwright-cli` desktop (`1440×900`) & mobile (`390×844`) | **PASS** | 0 console errors (6 upstream OpenFreeMap shield warnings only); `scrollWidth <= clientWidth` is `true` on both desktop and mobile; dry-run button executed cleanly (`Errors: 0, Warnings: 0`). |

---

## 2. Critical Acceptance Scenario Coverage (Pure / Simulated Tx Runner)

| Scenario | Status | Verified By |
|----------|--------|-------------|
| Concurrent final-unit stock sales (no oversell) | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Multi-line same-item oversell in single invoice | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Forced contention retry loop (2 conflicts → 1 clean commit) | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Duplicate / timeout retry idempotency (invoice & payment) | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Simultaneous FY invoice numbering (5 parallel → `0001..0005`) | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Duplicate supplier bill & `stockAlreadyReceived` guard | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Partial/full/multi-invoice payment allocation & advances | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Overpayment past remaining invoice balance rejected | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Full accounting & inventory cycle (TB, P&L, BS, CF, stock) | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Journal reversal + double-reversal + reversal-of-reversal block | PASS (in-memory tx) | `businessTransactions.test.ts` |
| Document lifecycle transitions & payment-projection patch guard | PASS | `businessTransactions.test.ts` |
| Environment isolation (`kinetic-surface-v4flp` & `live_disabled` blocked) | PASS | `businessTransactions.test.ts` |
| Read-only migration dry-run, issue detection & idempotent re-run | PASS | `businessMigration.test.ts` |
| Offline queue UID isolation & logout preservation | PASS (existing suite) | `offlineQueue.test.ts` |
| Live Firestore Emulator security rejection (all 18 Business collections) | **BLOCKED (NO_JAVA)** | `firestore.rules.test.mjs` (written, awaiting Java runtime) |
| Live backup/restore drill & 19 physical-device pilot scenarios | **PENDING** | Phase 4.1 release gate |

---

## 3. Known Limitations & Unexecuted Tests

- **Emulator execution not claimed:** Because `java` is missing from this container, the new Phase 5.1 Firestore rules and `firestore.rules.test.mjs` cases have **only** been linted statically with ESLint — they must be executed against a real Firestore Emulator (CI or local JDK 11+) before any controlled or production deployment.
- **No physical multi-device test:** Two real browsers/phones racing against a real Firestore Emulator/project have not yet been executed.
