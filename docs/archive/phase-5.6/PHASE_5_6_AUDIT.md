# Karavali Field — Phase 5.6 Baseline Audit

**Date:** 29 December 2026 (IST)  
**Baseline Audited:** Phase 5.5 (`NOT READY`)  
**Scope:** Trusted Posting Authority, Firebase Admin SDK (Emulator-only), Firebase Auth Emulator Verification, Scoped Salesman Read APIs, Hardened Firestore Security Rules, Quotation Draft Lifecycle, and End-to-End Certification.

---

## 1. Environment & Toolchain Inventory

| Tool / Component | Observed Status | Evidence / Notes |
| --- | --- | --- |
| Node.js | **AVAILABLE** (`v22.24.0`) | Matches `firebase-admin@14.7.0` engine requirement (`>=22`). |
| Firebase CLI (`firebase-tools`) | **AVAILABLE** (`15.39.0`) | Local Emulators do NOT require `firebase login`. |
| Firebase Auth Emulator | **AVAILABLE & VERIFIED LIVE** | Runs natively on Node.js without Java (`127.0.0.1:9099`, project `demo-karavali-feild`). |
| Java / JDK (for Firestore Emulator) | **UNAVAILABLE (`java: not found`)** | Cloud Firestore Emulator requires **JDK 25+**. `/usr/lib/jvm` does not exist in this container. |
| `firebase-admin` SDK | **INSTALLED** (`14.7.0`, `Apache-2.0`) | Server-only (`src/server/*` & `server.ts`); 0 references in `dist/assets/*.js`. |
| Playwright / Chromium | **UNAVAILABLE** | Browser E2E remains `NOT RUN` in this container. |

---

## 2. Project & Safety Boundary Audit

| Project ID | Role | Status in Phase 5.6 |
| --- | --- | --- |
| `karavali-feild` | Production | **UNTOUCHED / `live_disabled`**. Zero deployments, zero cloud reads/writes, zero production credentials. |
| `demo-karavali-feild` | Isolated Local Emulator | **ALLOWED TARGET ONLY** (strictly `127.0.0.1` / `localhost`). |
| `kinetic-surface-v4flp` | Forbidden Project | **HARD-BLOCKED** in `evaluateTrustedServerEnv()` and `scripts/check-emulator-env.mjs`. |

---

## 3. Baseline Gaps Identified & Resolved in Phase 5.6

| # | Phase 5.5 Gap | Risk | Phase 5.6 Remediation |
| --- | --- | --- | --- |
| 1 | `POST /api/business/trusted-post/commit` was a hardcoded `503` stub with no Firebase Admin SDK or token verification. | High | Implemented server-only `src/server/firebaseAdmin.ts`, `src/server/authMiddleware.ts`, `src/server/trustedPostingService.ts`, and `src/server/trustedApp.ts` supporting all 12 allowlisted operations while remaining fail-closed (`503`) outside verified local `demo-karavali-feild` Emulator config. |
| 2 | `SalesmanDistributorView.tsx` attempted `repo.loadFullDataset()` across Admin-only collections. | High | Implemented 5 authenticated, token-UID-scoped Salesman read APIs (`/api/business/salesman/catalog`, `/my-stock`, `/my-sales`, `/shop-history`, `/daily-summary`) with safe DTOs (zero `purchaseCostPaise`, MWA unit costs, journals, supplier bills, or cross-salesman records). |
| 3 | `firestore.rules` still allowed Admin client SDK direct writes to `payments`, `journalEntries`, `stockMovements`, `stockBalances`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, and `salesDocuments` posted status. | High | Hardened local `firestore.rules` (NEVER deployed) so ALL authoritative ledger/sequence/audit collections deny direct client writes (`allow create, update, delete: if false;`) for BOTH Admin and Salesman; `salesDocuments`/`purchaseDocuments` allow Admin drafts only. |
| 4 | Hardcoded personal email present in `firestore.rules:31`, `firestore.rules.test.mjs:31`, `src/firebase.ts:83`, and `src/data/sampleData.ts:10`. | High | Removed hardcoded email from all 4 files (`grep` returns `0` matches). Replaced with role claim + `admins/{uid}` check in `firestore.rules`, env-driven `VITE_BOOTSTRAP_ADMIN_EMAIL` (default `''`) in `src/firebase.ts`, and synthetic `.invalid` / `.local` test emails. |
| 5 | `SalesmanDistributorView.tsx` invoice + Cash/UPI payment split lacked partial-commit recovery messaging. | Medium | Added atomic `initialPayments` support inside `postSalesInvoiceTx` for server commits AND added explicit `partialRecovery` UI state with idempotent retry in `SalesmanDistributorView.tsx`. |
| 6 | Quotation-to-invoice conversion updated `status: 'converted'` in a separate post-commit call (`SalesBillingView.tsx:508–514`). | Medium | Moved source draft validation & `draft -> converted` update atomically inside `postSalesInvoiceTx` (prevents duplicate conversion and rolls back cleanly on failure). |
| 7 | `computeStockPositions()` in `src/utils/inventory.ts` ignored `valueDeltaPaise` on `purchase_return` movements, causing MWA projection drift vs `postDebitNoteTx` & GL. | Medium | Fixed `computeStockPositions()` to honor exact `purchase_return` `valueDeltaPaise`, bringing stock ledger, `stockBalances`, and GL Inventory Asset to 0-paise variance. |

---

## 4. Storage & Stack Preservation Confirmation

- All `beatadda_*`, all 16 `beatadda_preview_biz_*`, and `karavali_biz_env_mode` storage keys are preserved unchanged.
- React 19, TypeScript, Vite 8, Express, Firebase, MapLibre/OSM, `xlsx`, ECharts, PWA, EN/KN/HI translations, and offline queue v2 remain intact.
- Only one package was added: `firebase-admin@14.7.0` (`Apache-2.0`).
