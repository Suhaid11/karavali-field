# Phase 5.6 — Comprehensive Test & Verification Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Environment:** Node.js `v22.24.0`, Firebase CLI Emulator (Auth active; Cloud Firestore Emulator requires **JDK 25+**; `java: not found` in container)  
**Allowed Emulator Project:** `demo-karavali-feild`  
**Production Project (`karavali-feild`):** Untouched (`live_disabled`)

---

## 1. Honest Layer-by-Layer Verification Matrix

Every test layer below is categorized strictly by its real runtime execution boundary. No In-Memory or unit test is ever counted as a Firestore Emulator test.

| Layer | Suite / Check | Command Executed | Exact Observed Result | Runtime Boundary |
|---|---|---|---|---|
| **1. Static Type Check** | TypeScript strict compilation | `npm run lint` (`tsc --noEmit`) | **PASS (0 errors)** | Local Node |
| **2. Production Bundle Build** | Vite client + PWA build | `npm run build` (`vite build`) | **PASS** | Local Node |
| **3. Client Bundle Isolation** | Zero `firebase-admin` in `dist/assets/*.js` | `grep -rn "firebase-admin" dist/assets/*.js \| wc -l` | **PASS (`0` matches)** | Built `dist/` |
| **4. Rules Static Lint** | ESLint validation of `/firestore.rules` | `npm run rules:lint` (`eslint firestore.rules`) | **PASS (0 errors)** | Static Rules |
| **5. Script & Test Syntax** | Node ESM syntax validation of 5 `.mjs` suites/scripts | `node --check scripts/check-emulator-env.mjs scripts/run-emulator-suite.mjs firestore.rules.test.mjs tests/emulator/auth.emulator.test.mjs tests/emulator/trusted.server.e2e.test.mjs` | **PASS (5/5)** | Local Node |
| **6. Unit, Domain & Server-Contract Suite** | 108 baseline tests + 5 new Phase 5.6 suites (`src/utils/businessPhase56.test.ts`) | `npm run test:unit` | **PASS (`113/113`, 0 fail, 0 skipped, ~6.75s)** | In-Memory TxRunner + Express Server |
| **7. REAL Firebase Auth Emulator Suite** | Real Firebase Auth Emulator (`127.0.0.1:9099`, `demo-karavali-feild`) + `firebase-admin/auth` `verifyIdToken(token, true)` | `npm run test:auth-emulator` | **PASS (`1/1`: `AUTH_EMULATOR_SAFE_OK` → `AUTH_EMULATOR_SUITE_PASS`)** | **REAL Firebase Auth Emulator** |
| **8. Live Port-3000 Fail-Closed Probes** | `/api/health`, `/api/business/trusted-post/commit`, `/api/business/salesman/catalog` | HTTP probes against running Express server on port 3000 | **PASS** (`200` health `fail_closed:mode_not_enabled`; `503 TRUSTED_POSTING_UNAVAILABLE` on posting & salesman endpoints) | Live Local Express Server |
| **9. Hardcoded Email Hygiene** | Search for personal email across codebase | `grep -rn "mohdsuhaid5786" src/ server.ts firestore.rules firestore.rules.test.mjs scripts/ tests/` | **PASS (`0` matches)** | Source Tree |
| **10. Dependency Audit** | Production dependency audit | `npm audit --omit=dev` | **NOT RUN — `ENOLOCK`** (no `package-lock.json` in workspace) | npm |
| **11. Firestore Security Rules Emulator** | `firestore.rules.test.mjs` against real Firestore Emulator | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Firestore Emulator |
| **12. Business Tx Firestore Emulator** | Multi-collection transactions on real Firestore Emulator | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Firestore Emulator |
| **13. Trusted Server Auth+Firestore E2E** | `tests/emulator/trusted.server.e2e.test.mjs` | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Auth + Firestore Emulator |
| **14. 18-Col JSON Backup/Restore Drill** | `scripts/backup-restore-drill.mjs` | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Firestore Emulator |
| **15. 28-Col Native Export/Import Drill** | `scripts/full-emulator-export-import-drill.mjs` | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Firestore Emulator |
| **16. Browser UI E2E (Playwright / Chromium)** | Full browser rendering & interaction automation | Not installed / not executed in container | **`NOT RUN`** | Browser |

---

## 2. Detailed Breakdown of New Phase 5.6 Automated Tests

### 2.1 `src/utils/businessPhase56.test.ts` (5 Suites — All PASS within `113/113`)
1. **Trusted Server Env Guard (`evaluateTrustedServerEnv`)**:
   - Blocks production `karavali-feild` (`FORBIDDEN_PROJECT`).
   - Hard-blocks `kinetic-surface-v4flp` (`FORBIDDEN_PROJECT`).
   - Blocks non-loopback `FIRESTORE_EMULATOR_HOST` / `FIREBASE_AUTH_EMULATOR_HOST`.
   - Fails closed when `KARAVALI_TRUSTED_POSTING_MODE` is missing or not `'emulator'`.
   - Permits only `demo-karavali-feild` + loopback emulator hosts + `'emulator'` mode.
2. **Express Fail-Closed Mode (`503`) & HTTP Hardening**:
   - Verifies `503 TRUSTED_POSTING_UNAVAILABLE` on posting & salesman endpoints when disabled.
   - Verifies `415` on non-JSON `POST`, `400` on malformed JSON, `403` on disallowed `Origin`, `429` on rate limit exceed, and `Cache-Control: no-store` / `X-Content-Type-Options: nosniff` headers.
3. **Auth & RBAC Middleware (`authMiddleware.ts`)**:
   - Rejects missing/malformed Bearer token (`401`), expired/revoked token (`401`), disabled Firebase user (`403`), missing/inactive Firestore directory record (`403`), and **custom claim vs Firestore role mismatch (`403 ROLE_CONFLICT`)**.
   - Verifies Admin vs Salesman role boundaries.
4. **Full 12-Operation Trusted Posting + 5 Salesman Read APIs + Reconciliation**:
   - Executes all 12 trusted operations end-to-end through Express (`opening_stock`, `sales_invoice` with atomic split Cash+UPI `initialPayments`, `purchase_bill`, `credit_note`, `debit_note`, `payment`, `expense`, `cash_transfer`, `stock_adjustment`, `stock_allocation`, `unsold_stock_return`, `journal_reversal`).
   - Verifies tamper rejection (client-forged `grandTotalPaise`, `unitCostPaise`, `actorUid`, unauthorized warehouse/shop), idempotency replay & `409` conflict.
   - Verifies all 5 Salesman Read endpoints emit zero sensitive cost/margin/GL/supplier fields and return `403` on `?salesmanUid=` spoofing or unassigned shop history.
   - Verifies **balanced Trial Balance (`totalDebits === totalCredits`)** and **0-paise inventory reconciliation (`mismatches.length === 0`)** after fixing the `purchase_return` MWA bug in `src/utils/inventory.ts`.
5. **Quotation Draft Lifecycle**:
   - Verifies draft creation (zero sequence, stock, GL), edit/reload, failed conversion rollback (draft preserved, sequence unconsumed), atomic `draft -> converted` transition, and rejection of duplicate conversion attempts.

### 2.2 `tests/emulator/auth.emulator.test.mjs` (REAL Firebase Auth Emulator — PASS)
- Bootstraps real Firebase Auth Emulator on `127.0.0.1` targeting `demo-karavali-feild` via `scripts/run-emulator-suite.mjs --auth-only`.
- Creates real Admin, Salesman, Disabled, and Role-Conflict users in Auth Emulator, mints real signed Firebase ID tokens via Emulator Identity Toolkit REST API, and verifies them with real `firebase-admin/auth` `verifyIdToken(token, true)`.
- Proves live revocation (`revokeRefreshTokens` → immediate `401 AUTH_TOKEN_REVOKED`), disabled user rejection (`403`), role conflict fail-closed rejection (`403 ROLE_CONFLICT`), and live Express auth middleware acceptance of valid Admin & Salesman tokens.

### 2.3 `tests/emulator/trusted.server.e2e.test.mjs` (Ready for JDK 25+ Host)
- Syntax-checked (`node --check`: PASS) and wired into `scripts/run-emulator-suite.mjs` as Step 4.
- Covers real Auth Emulator + real Firestore Emulator multi-collection transactions, concurrent idempotency/sequence writes, and real Firestore-backed Salesman Read APIs once JDK 25+ is present.
