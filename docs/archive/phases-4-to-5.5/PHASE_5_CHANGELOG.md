# Karavali Field — Phase 5 Changelog

**Date:** 2026-12-28  
**Scope:** Complete Business Management Suite (Phase 5A–5D + Module L Counter POS)

---

## Added
- **Domain Schema & Engines**
  - `/src/businessTypes.ts` — Integer-paise types for settings, parties, items, warehouses, sales docs, purchase docs, payments, expenses, cash/bank accounts, immutable stock movements, accounts, balanced double-entry journals, document sequences, and audit logs.
  - `/src/utils/billing.ts` — India FY helper (April 1–March 31), CBIC Rule 46 sequential document numbering (`KF/26-27/0001`), intra-state CGST+SGST (odd-paise safe) & inter-state IGST & exempt GST engine (tax-exclusive & tax-inclusive), discounts, round-off, Indian Lakhs/Crores amount-in-words, GSTIN validator, conversion guards, field-sale duplicate-invoice guard, and receivable/payable ageing buckets.
  - `/src/utils/inventory.ts` — Moving weighted average valuation computed from append-only `StockMovement` ledger, negative-stock blocker (default on), paired inter-warehouse transfers, low/out-of-stock status, and duplicate supplier bill key guard.
  - `/src/utils/accounting.ts` — Starter Indian distributor Chart of Accounts, strict balanced-journal builder, transaction journal builders (invoice + COGS, credit note + restock, purchase bill, debit note, payment-in/out, expense/income, stock adjustment), reversal builder, Trial Balance, Profit & Loss (with COGS), Balance Sheet, Cash Flow, and GST Preparation report (outward/inward/HSN).
  - `/src/utils/analytics.ts` — IST date presets, previous equivalent period comparison (safe zero baseline), and exact-paise reconciliation with Phase 3 `DailyCloseoutSummary`.
  - `/src/data/sampleBusinessData.ts` & `/src/utils/businessStore.ts` — Isolated preview-mode dataset (`beatadda_preview_biz_*`, zero production Firestore writes).
- **UI Modules (Lazy-Loaded Admin-Only `Business` Tab)**
  - `/src/components/business/EChartBox.tsx` — Modular Apache ECharts `6.1.0` wrapper (`ResizeObserver`, unmount `dispose()`, ARIA accessibility).
  - `/src/components/business/BusinessSuiteView.tsx` — Grouped workspace sidebar (desktop) + horizontal rail (mobile).
  - `/src/components/business/BusinessAnalyticsView.tsx` — Executive KPIs, Apache ECharts trend/donut/ageing/visit-outcome/salesman/expense charts, accessible table toggle, and click drill-down to Sheet.
  - `/src/components/business/SalesBillingView.tsx` & `InvoicePrintModal.tsx` — Quotations, Invoices, Credit Notes, CBIC Rule 46 printable invoice (`window.print()`), and **Invoice field sale** bridge.
  - `/src/components/business/QuickPosView.tsx` — Module L Counter POS with barcode search, live GST cart, and stock deduction.
  - `/src/components/business/PurchasesInventoryView.tsx` — Purchase bills (dup guard), items master, stock ledger, adjustments, transfers, warehouses.
  - `/src/components/business/PartiesView.tsx` — Customers & Suppliers CRUD, shop linking, printable Party Statement ledger.
  - `/src/components/business/ExpensesPaymentsView.tsx` — Expenses/Other Income, Unified Payment-in/out with oldest-first allocation, Cash & Bank balances.
  - `/src/components/business/AccountingGstView.tsx` — P&L, Balance Sheet, Trial Balance, Cash Flow, GST Prep (CA-review disclaimer), Journals with one-click reversal, COA.
  - `/src/components/business/BusinessSettingsView.tsx` — Company profile, GSTIN, state, FY, prefixes, terms/footer/bank/UPI, toggles.
- **Localization & Security**
  - `/src/i18n/businessTranslations.ts` — EN / KN / HI strings for Business Suite.
  - `/firestore.rules` — Appended strict default-deny / admin-only rules for 14 new Phase 5 collections with immutable ledger/journal guards (**local file only — NOT deployed**).
- **Dependencies**
  - Added `echarts@6.1.0` (`Apache-2.0`, lazy-loaded into `dist/assets/BusinessSuiteView-*.js`).
- **Documentation (9 required files)**
  - `PHASE_5_AUDIT.md`, `PHASE_5_DATA_MODEL.md`, `PHASE_5_DESIGN.md`, `PHASE_5_CHANGELOG.md`, `PHASE_5_TEST_REPORT.md`, `PHASE_5_ACCOUNTING_RULES.md`, `PHASE_5_GST_VALIDATION.md`, `PHASE_5_MIGRATION_PLAN.md`, `THIRD_PARTY_NOTICES.md`.

## Fixed During Browser Critique
- **Mobile 390×844 horizontal overflow:** Constrained `BusinessSuiteView`, mobile tab rail, `BusinessAnalyticsView`, and `EChartBox` widths with `min-w-0` / `overflow-x-hidden` and verified cleanly in `p5-mobile-business.png`.
