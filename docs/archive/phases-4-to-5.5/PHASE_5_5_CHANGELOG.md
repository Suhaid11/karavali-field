# Karavali Field — Phase 5.5 Changelog

**Date:** 29 December 2026 (IST)  
**Milestone:** Phase 5.5 — Complete Distributor Operations Platform

---

## Added
- **`src/utils/sampleDataCleanup.ts`:** Provenance-based synthetic sample data detector (`countSyntheticRecords`), pre-cleanup recoverable JSON snapshot generator, and safe cleanup engine (`runSafeSampleDataCleanup`) that preserves 100% of user/uncertain records and all existing storage keys.
- **`src/utils/masterDataImport.ts` & `src/components/business/MasterDataImportModal.tsx`:** Blank `.xlsx`/`.csv` template generators (zero sample rows; headers + instructions only) and row-validated bulk importer with duplicate detection for Products, Customers, Suppliers, and Opening Stock.
- **`src/utils/distributorOps.ts`:** Multi-location stock matrix (`computeMultiLocationStockMatrix`), Salesman warehouse resolver (`findOrCreateSalesmanWarehouse`), Salesman discount policy validator (`validateSalesmanDiscountLimit`), prior-returned qty calculator (`computePriorReturnedQtyByItem`), EOD Stock Reconciliation engine (`buildSalesmanStockReconciliation`), and unified Salesman/Admin Daily Sales & Collections engine (`buildDistributorSalesReport`).
- **`src/components/SalesmanDistributorView.tsx`:** Mobile-first Salesman workspace (`My Sales` & `My Stock`) supporting GST Invoice creation from Salesman warehouse, split Cash/UPI/Credit payments, discount-limit enforcement, oversell blocking, Customer Returns (Credit Notes with Saleable/Damaged/Quarantine/Lost routing), Unsold Stock Returns to Main Warehouse, EOD Stock Reconciliation, and Thermal/A4 GST printing — with zero `purchaseCostPaise` exposure.
- **`src/utils/trustedPostingValidator.ts`:** Authoritative server-side invoice payload validator, GST/total recalculator, stock/discount policy checker, and tamper detector.
- **`src/utils/businessPhase55.test.ts`:** 5 comprehensive automated Phase 5.5 test suites covering clean defaults, safe cleanup, blank templates & bulk import, full end-to-end distributor operations cycle, minimal Add Shop, and server tamper detection.
- **16 Phase 5.5 Deliverable Reports:** `PHASE_5_5_AUDIT.md` through `PHASE_5_5_RELEASE_READINESS.md`.

## Changed
- **`src/data/sampleBusinessData.ts` & `src/utils/businessStore.ts`:** Switched default initialization to `createEmptyBusinessDataset()` (zero synthetic operational records; preserves structural `wh_main`, `wh_quarantine`, zero-balance cash/bank accounts, starter CoA, and all 16 `beatadda_preview_biz_*` keys).
- **`src/App.tsx`:** Switched preview operational defaults (`shops`, `routes`, `visits`, `sales`) to `[]` while keeping `SAMPLE_USERS` for local role-switching preview; added immediate active (`status: 'approved'`) shop creation + route stop append + `ShopChangeLog`; added Salesman `My Sales`, `My Stock`, and `+ New Invoice` navigation entries.
- **`src/utils/billing.ts`:** Exported `rupeesToPaise()` helper.
- **`src/utils/accounting.ts`:** Added `buildOpeningStockJournal()` balanced double-entry journal builder.
- **`src/utils/businessTransactions.ts`:** Added `postOpeningStockTx()` (single-use per item+warehouse with balanced opening journal), enhanced `postCreditNoteTx()` with over-return protection (`over_return_blocked`) and Quarantine warehouse routing for damaged/expired/quarantine returns, and extended `TransactionDomainError` & `IdempotencyRecord` types.
- **`src/repositories/businessRepository.ts`, `previewBusinessRepository.ts`, `firestoreBusinessRepository.ts`:** Added `postOpeningStock()` to repository contract and implementations.
- **`src/components/business/PurchasesInventoryView.tsx`, `SalesBillingView.tsx`, `QuickPosView.tsx`, `ExpensesPaymentsView.tsx`, `AccountingGstView.tsx`, `PartiesView.tsx`, `BusinessSettingsView.tsx`, `BusinessAnalyticsView.tsx`, `BusinessSuiteView.tsx`:** Completed transactional UI posting adoption with in-flight submit locks & stable idempotency keys; added Opening Stock entry, Salesman Stock Allocation, Multi-Location Stock Matrix, Consolidated Daily Sales & Collections dashboard, Bulk Import triggers, `maxSalesmanDiscountPct` setting, and Safe Sample Data Cleanup UI.
- **`src/utils/validation.ts`, `src/utils/validation.test.ts`, `src/components/ShopFormModal.tsx`, `src/components/TodayRouteView.tsx`:** Streamlined mobile Add Shop to require only Shop Name, GPS Pin, and permitted Route (owner/phone optional); added direct `New Invoice` trigger on Today's Route stops.
- **`server.ts`:** Added `POST /api/business/trusted-post/validate` (zero-write authoritative validation & tamper detection) and fail-closed `POST /api/business/trusted-post/commit` (HTTP `503 TRUSTED_POSTING_UNAVAILABLE`); updated `/api/health`.
- **`firestore.rules` & `firestore.rules.test.mjs` (local only — NOT deployed):** Updated locally for minimal mobile Add Shop, immediate active shop creation on own route, and single-stop route append while keeping all 18 Business collections strictly `isAdmin()`.
- **`src/utils/businessRepository.test.ts`:** Updated to assert clean empty Phase 5.5 startup across all 16 `beatadda_preview_biz_*` keys before explicitly seeding a test fixture for CRUD/pagination/idempotency tests.

## Safety Boundaries Preserved
- Zero `firebase deploy` commands executed.
- Zero production (`karavali-feild`) reads, writes, migrations, backups, exports, cleanup, auth/claims changes, or App Check changes.
- Zero use of forbidden project `kinetic-surface-v4flp`.
- Zero new npm dependencies added.
