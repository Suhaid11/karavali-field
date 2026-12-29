# Karavali Field — Phase 5 Audit

**Date:** 2026-12-28  
**Brand:** Karavali Field — *Every galli. Every rupee.*  
**Scope:** Complete Business Management Suite (Vyapar-style Billing, Accounting, Inventory, Purchases, Payments & Apache ECharts Sales Intelligence)

---

## 1. Existing Architecture Preserved
- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@import "tailwindcss"`), `lucide-react`.
- **Map & Routing:** MapLibre GL JS + OpenFreeMap vector tiles (zero paid API keys).
- **Persistence:** Firebase Auth (Google Sign-In) + Cloud Firestore + custom Offline Queue v2 (`localStorage` keys prefixed `beatadda_*` retained unchanged for zero data loss).
- **Exports & Localization:** SheetJS `xlsx` (with formula-injection sanitization), English (`en`), Kannada (`kn`), Hindi (`hi`).
- **Existing Top-Level Collections:** `admins`, `users`, `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`.

## 2. Firebase Project Separation & Release Gate Status
- **Target Firebase Project:** `karavali-feild` (`/src/firebase.ts`).
- **Platform-Managed Config (NEVER deploy/modify):** `kinetic-surface-v4flp` (`/firebase-applet-config.json`).
- **Phase 4.1 Release Verdict:** **`NOT READY` for production release.** This verdict remains separate and unchanged while Phase 5 is developed locally and in sample/preview mode.
- **Outstanding Phase 4.1 Gates:**
  1. Firestore Security Rules emulator suite (`npm run test:rules`) — **Blocked** in this container (no Java runtime installed).
  2. Live rules & composite index deployment to `karavali-feild` — **Not run** (no production deployments authorized).
  3. Full database backup & restore drill — **Not run**.
  4. Independent production hosting security header verification — **Not run**.
  5. 19 physical-device field pilot scenarios — **Not run**.

## 3. Baseline Build & Dependency Audit
- **Baseline Unit Tests:** 59 / 59 passing (`npx --yes tsx --test src/utils/*.test.ts`).
- **Baseline TypeScript / Rules Lint:** `tsc --noEmit` passing, `eslint firestore.rules` passing (0 errors).
- **Baseline Bundle:** `dist/assets/index-D7N0Wom0.js` (~4.27 MB uncompressed, includes MapLibre + Firebase + `xlsx`).
- **Phase 5 New Runtime Dependency:** `echarts@6.1.0` (Apache-2.0, modular imports only, lazy-loaded inside the Admin `Business` tab — zero impact on salesman initial load).
- **No Paid Services Added:** Zero new servers, zero payment gateways, zero paid GST/E-Invoice/E-Way APIs, zero third-party ERP installations.

## 4. Key Gaps Addressed by Phase 5
1. **No formal party master:** Shops had no structured customer/supplier GSTIN, billing address, credit terms, or ledger statements.
2. **Free-text products only:** `SaleEntry.product` was a single string without SKU, barcode, HSN/SAC, GST tax slab, purchase cost, or warehouse stock ledger.
3. **No GST-ready sales or purchase documents:** Missing quotations, sales orders, delivery challans, CBIC Rule 46 sales invoices, credit/debit notes, POs, goods receipts, and purchase bills.
4. **No auditable inventory:** No moving weighted average valuation, stock adjustments, inter-warehouse transfers, or negative-stock guard.
5. **No double-entry accounting:** No Chart of Accounts, balanced integer-paise journal entries, General Ledger, Trial Balance, P&L (with real COGS), Balance Sheet, or Cash Flow.
6. **No interactive analytics:** Admin had tabular closeout only; no trend/comparison/drill-down charts.

## 5. Honest Client-Only Architecture Limitations
Because Karavali Field runs on a zero-cost Spark-tier architecture without paid Cloud Functions:
- **Sequential Invoice Numbering:** Online finalization uses a Firestore `runTransaction` over `documentSequences/{fyKey}` (or single-user preview storage transaction in sample mode). While Firestore transactions prevent concurrent collisions within the same database, **offline drafts NEVER receive a final serial number** — they stay `draft` until synchronized online by an admin.
- **Double-Entry Enforcement:** Strict balanced-journal invariants (`sum(debitPaise) === sum(creditPaise)`) and immutability are enforced in client domain engines and Firestore rules validation, but a trusted server/Cloud Function is recommended before high-volume multi-branch statutory accounting.
- **Statutory Compliance:** India GST reports are **preparation and reconciliation views only** (not certified filings, no fake IRN/QR e-invoicing, no automated e-way bills). A Chartered Accountant must review before filing.
