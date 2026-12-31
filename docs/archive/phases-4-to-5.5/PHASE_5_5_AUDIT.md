# Karavali Field — Phase 5.5 Baseline Audit

**Date:** 29 December 2026 (IST)  
**Product:** Karavali Field (*Every galli. Every rupee.*)  
**Previous Milestone:** Phase 5.4 (`NOT READY`)  
**Current Milestone:** Phase 5.5 — Complete Distributor Operations Platform  
**Production Target (Untouched):** `karavali-feild` (`live_disabled`, zero production writes/deploys)  
**Emulator Test Target:** `demo-karavali-feild` (local Emulator only; currently `BLOCKED (NO_JAVA)`)  
**Forbidden Project (Hard-Blocked):** `kinetic-surface-v4flp`

---

## 1. Environment & Toolchain Baseline

| Check | Observed Value | Status |
|---|---|---|
| Node.js | `v22.24.0` | PASS |
| Firebase CLI | `15.39.0` | INSTALLED (unauthenticated) |
| Firebase Auth (`firebase login:list`) | `No authorized accounts` | BLOCKED / UNVERIFIED |
| Java Runtime (`java -version`) | `java: not found` | **BLOCKED (`NO_JAVA`, JDK 21+ required)** |
| Playwright / Chromium | Not installed (`playwright:no`, no chromium binary) | UNAVAILABLE |
| TypeScript (`tsc --noEmit`) | 0 errors | PASS |
| Vite Build (`npm run build`) | Succeeded (`dist/assets` 6.9M total; lazy chunks for Business Suite, Invoice Print, Salesman Distributor) | PASS |
| Unit Tests (`npm run test:unit`) | **108 / 108 PASS** (8 suites, 0 failed, 0 skipped) | PASS |
| Rules Syntax Lint (`npm run rules:lint`) | `eslint firestore.rules` — 0 errors | PASS |
| Local Emulator Suite (`scripts/run-emulator-suite.mjs`) | `BLOCKED (NO_JAVA)` across all 4 suites | BLOCKED |

---

## 2. Phase 5.4 Gaps Audited & Resolved in Phase 5.5

| Gap from Phase 5.4 | Root Cause Identified | Phase 5.5 Resolution |
|---|---|---|
| Auto-seeded synthetic demo shops, routes, visits, parties, items, invoices, bills, journals on first load | `App.tsx` defaulted to `SAMPLE_SHOPS`/`SAMPLE_ROUTES`/`SAMPLE_VISITS`/`SAMPLE_SALES` and `businessStore.ts` defaulted to `createSampleBusinessDataset()` | Switched defaults to clean empty arrays (`[]`) and `createEmptyBusinessDataset()` keeping only `SAMPLE_USERS` for local role-switch preview and structural defaults (`wh_main`, `wh_quarantine`, `cb_cash`, `cb_upi`, `cb_bank`, starter CoA). Added recoverable `sampleDataCleanup.ts`. |
| UI components still mutating arrays via `commitDatasetChange` instead of atomic transactions | `SalesBillingView`, `QuickPosView`, `ExpensesPaymentsView`, `PurchasesInventoryView`, `AccountingGstView` bypassed `repo.post*` in several paths; saving/re-posting drafts risked orphan records | Migrated posting flows to `BusinessRepository` transactional methods (`postSalesInvoice`, `postPurchaseBill`, `postCreditNote`, `postDebitNote`, `postPayment`, `postExpense`, `postCashTransfer`, `postStockAdjustment`, `postStockTransfer`, `postOpeningStock`, `reverseJournal`) with stable client `idempotencyKey` and in-flight submit locks. |
| No dedicated Distributor Operations workflow (Opening Stock, Salesman Stock Allocation, Mobile Salesman GST Billing, Customer/Unsold Stock Returns, EOD Reconciliation) | Phase 5.4 Business Suite was Admin-only with a single godown model and no Salesman warehouse or mobile distributor billing workspace | Built `distributorOps.ts`, `SalesmanDistributorView.tsx`, `MasterDataImportModal.tsx`, and upgraded `PurchasesInventoryView.tsx`, `BusinessSettingsView.tsx`, `BusinessAnalyticsView.tsx`, `PartiesView.tsx`, and `App.tsx`. |
| Mobile Add Shop required owner name and phone and forced `pending_approval` blocking immediate billing | `validation.ts`, `ShopFormModal.tsx`, `App.tsx`, and `firestore.rules` required `ownerName` + `phone` and forced `status: 'pending_approval'` | Streamlined mobile Add Shop to require only `shopName`, valid non-zero GPS pin, and a permitted `routeId`; `ownerName` & `phone` optional; created immediately active (`status: 'approved'`) and auto-appended to the permitted route with `ShopChangeLog`. |
| Daily Sales report silently dropped partially paid/paid invoices | `buildDistributorSalesReport` initially checked `d.status !== 'posted'`, while `postPaymentTx` sets lifecycle statuses `'partially_paid'`, `'paid'`, and `'overdue'` | Fixed `buildDistributorSalesReport` to include all non-draft, non-cancelled, non-converted posted invoices (`posted`, `partially_paid`, `paid`, `overdue`), verified by automated test #4 in `businessPhase55.test.ts`. |
| No server-side authoritative validation / tamper check | Client computed GST and totals without an authoritative server validator | Added `src/utils/trustedPostingValidator.ts` and Express endpoints `POST /api/business/trusted-post/validate` (zero-write validation & tamper rejection) and `POST /api/business/trusted-post/commit` (fail-closed HTTP `503 TRUSTED_POSTING_UNAVAILABLE`). |

---

## 3. Preserved Compatibility & Safety Invariants

- **Storage keys preserved verbatim:** `beatadda_*`, all 16 `beatadda_preview_biz_*` keys (`BIZ_KEYS`), and `karavali_biz_env_mode`.
- **Single source of truth preserved:** One offline queue (`offlineQueue.ts`) and one double-entry/stock ledger (`stockMovements` + `stockBalances` + `journalEntries`).
- **Stack preserved:** Zero new npm packages installed; no PostgreSQL/Supabase/ERPNext/Frappe; no paid map/geocoding APIs.
- **Forbidden project protection:** `kinetic-surface-v4flp` remains hard-blocked in `src/utils/businessEnv.ts` (`FORBIDDEN_FIREBASE_PROJECT_ID`) and `src/repositories/firestoreBusinessRepository.ts`.
- **Production safety:** `karavali-feild` remains `live_disabled`; zero deploys, zero live writes, zero auth/claims mutations, and zero App Check enforcement changes were performed.
