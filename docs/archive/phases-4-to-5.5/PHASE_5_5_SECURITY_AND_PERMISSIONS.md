# Karavali Field — Phase 5.5 Security & Permissions Review

**Date:** 29 December 2026 (IST)  
**Files Reviewed:** `firestore.rules`, `firestore.rules.test.mjs`, `server.ts`, `src/utils/trustedPostingValidator.ts`, `src/utils/validation.ts`, `src/utils/masterDataImport.ts`, `src/utils/businessEnv.ts`, `src/components/SalesmanDistributorView.tsx`, `src/App.tsx`

---

## 1. Role-Based Access Control (RBAC) Matrix

| Capability | Admin | Salesman | Enforced In |
|---|---|---|---|
| **Master Data (Products, Purchase Cost, Suppliers, Warehouses, Bulk Import, Settings)** | Full Read/Write | **Blocked** (zero access to `purchaseCostPaise`, Admin Business Suite, or settings) | UI Role Gate (`App.tsx`), `SalesmanDistributorView.tsx` (omits purchase cost), `firestore.rules` (`isAdmin()` on all 18 Business collections) |
| **Opening Stock & Supplier Purchases / Debit Notes** | Full Read/Write | **Blocked** | `App.tsx`, `firestore.rules` (`isAdmin()`) |
| **Salesman Stock Allocation (Main → Salesman)** | Full Read/Write | **Blocked** (can only view own `wh_sm_<uid>` stock) | `PurchasesInventoryView.tsx`, `SalesmanDistributorView.tsx` |
| **Mobile Add Shop** | Create on any route, immediately active | Create ONLY on own assigned route (`permittedRoutes`), immediately active (`status: 'approved'`) with `ShopChangeLog` | `ShopFormModal.tsx`, `App.tsx`, `firestore.rules` (local only — NOT deployed) |
| **Salesman GST Invoicing & Split Payments** | Full access + discount override | Own allocated warehouse (`wh_sm_<uid>`) only; discount capped by `maxSalesmanDiscountPct`; overselling blocked | `SalesmanDistributorView.tsx`, `distributorOps.ts`, `businessTransactions.ts`, `trustedPostingValidator.ts` |
| **Customer Returns (Credit Notes) & Unsold Stock Returns** | Full access | Own invoices & own warehouse only; over-return blocked; damaged/expired routed to `wh_quarantine` | `SalesmanDistributorView.tsx`, `businessTransactions.ts` |
| **Daily Sales Reports** | Consolidated across all salesmen, routes, shops, products | **Strictly own `salesmanUid` only** (`My Sales`) | `SalesmanDistributorView.tsx` (`salesmanUidFilter: currentUser.uid`), `BusinessAnalyticsView.tsx` |
| **Sample Data Cleanup** | Admin-only (local preview storage only, snapshot exported first) | **Blocked** | `BusinessSettingsView.tsx` |

---

## 2. Local `firestore.rules` Updates (NOT Deployed to Production)

Updated `firestore.rules` locally and linted cleanly (`npm run rules:lint` → 0 errors):
1. **`validShopPayload`:** Allows optional `ownerName` and `phone` (validated if non-empty) while strictly requiring `shopName` (`>= 2` chars) and valid non-zero GPS coordinates (`lat`, `lng`).
2. **Salesman Shop Create:** Allows active (`status == 'approved'`) shop creation when `createdByUid == uid()` and `assignedSalesmanUids == [uid()]`, preventing cross-salesman spoofing.
3. **Salesman Single-Stop Route Append:** Allows a salesman to append a newly added shop ID to their **own** route (`resource.data.salesmanUid == uid()`) without altering `salesmanUid`, `name`, `weekdays`, `repeat`, or deleting existing stops.
4. **`validVisitPayload`:** Allows optional `shopOwnerName`.
5. **18 Business Suite Collections:** All 18 collections remain locked to `isAdmin()` in Firestore Rules so unverified browser clients cannot write directly to live financial ledgers until the Trusted Server-Side Posting Authority is live and Emulator-verified.

---

## 3. Application & Input Security Safeguards

- **No Secrets or Hardcoded Credentials:** Zero API keys, service accounts, or hardcoded Admin emails anywhere in source code or rules.
- **Input Validation & Sanitization:**
  - `validateShopDraft`, `validateAndRecalculateInvoicePayload`, and `parseAndValidateMasterImport` validate all strings, numbers, GSTINs, Indian state codes, GPS bounds, and file extensions.
  - Spreadsheet exports neutralize formula injection (`=`, `+`, `-`, `@`) via `sanitizeSpreadsheetCell()`.
  - Photo URLs reject `javascript:`, `data:` abuse, and unknown schemes (`isSafePhotoUrl()`).
- **Server Security Headers (`server.ts`):** Verified live on HTTP responses: `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`.
- **Environment Hard-Blocks:** `kinetic-surface-v4flp` permanently rejected; `karavali-feild` locked in `live_disabled`; `/api/business/trusted-post/commit` fail-closed with HTTP `503`.
- **Emulator Rules Suite Status:** New Phase 5.5 test cases appended to `firestore.rules.test.mjs`; syntax lint passes, while live Emulator execution remains **`BLOCKED (NO_JAVA)`**.
