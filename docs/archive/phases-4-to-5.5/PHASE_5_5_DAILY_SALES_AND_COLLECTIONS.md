# Karavali Field — Phase 5.5 Daily Sales & Collections Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/distributorOps.ts` (`buildDistributorSalesReport`), `src/components/SalesmanDistributorView.tsx`, `src/components/business/BusinessAnalyticsView.tsx`

---

## 1. Single Reconciled Reporting Engine

Both the **Salesman `My Sales` view** and the **Admin Consolidated Distributor Sales Dashboard** are powered by the exact same pure reporting engine (`buildDistributorSalesReport()` in `src/utils/distributorOps.ts`) computed strictly from posted `SalesDocument` (`invoice` & `credit_note`) and `PaymentRecord` (`direction === 'in'`) records:

| Metric | Definition | Reconciliation Rule |
|---|---|---|
| **Invoiced Sales** | Sum of `grandTotalPaise` across all active posted invoices (`posted`, `partially_paid`, `paid`, `overdue`) in date range | Excludes `draft`, `cancelled`, and `converted` documents |
| **Sales Returns** | Sum of `grandTotalPaise` across all posted `credit_note` documents in date range | Shown explicitly alongside gross invoiced sales |
| **Net Sales** | `invoicedSalesPaise - returnsPaise` | Matches net customer billing exactly |
| **Cash Collected** | Sum of posted `cash` payment allocations linked to matching invoices | Derived directly from `PaymentRecord.allocations` |
| **UPI Collected** | Sum of posted `upi` payment allocations linked to matching invoices | Derived directly from `PaymentRecord.allocations` |
| **Bank Collected** | Sum of posted `bank` / `cheque` / `card` allocations linked to matching invoices | Derived directly from `PaymentRecord.allocations` |
| **Total Collected** | `cashCollectedPaise + upiCollectedPaise + bankCollectedPaise` | Reconciles to Cash/Bank ledger inflows |
| **Credit / Outstanding** | `max(0, netSalesPaise - totalCollectedPaise)` (and per-invoice remaining `balancePaise`) | Tracks exact unpaid receivables |
| **GST & Discounts** | Sum of `taxTotalPaise` and `lineDiscountPaise + invoiceDiscountPaise` (net of credit notes) | Matches GST Summary and P&L |

---

## 2. Role-Scoped Views & Drilldowns

### Salesman `My Sales` (`SalesmanDistributorView.tsx`)
- **Strict Role Isolation:** Always passes `salesmanUidFilter: currentUser.uid`, so a salesman sees **only** their own invoices, credit notes, and collections.
- **Quick Date Filters:** `Today`, `Yesterday`, `This Week`, `This Month`, and `Custom Range` (IST dates via `getIndiaDateString()`).
- **Three Drilldown Views:**
  1. **Product-wise:** Qty sold, qty returned, net qty, gross value, discount, GST, and net sales per SKU.
  2. **Shop-wise:** Invoice count, invoiced amount, returns, net sales, Cash/UPI/Bank collected, and outstanding balance per retail shop.
  3. **Invoice-wise:** Full chronological list of posted invoices and credit notes with 1-tap **Print/View GST Invoice** and **Record Return (Credit Note)**.

### Admin Consolidated Dashboard (`BusinessAnalyticsView.tsx`)
- **Multi-Dimensional Filters:** Date range presets + custom range, Salesman filter, Route filter, Shop filter, and Product filter.
- **KPI Summary Cards:** Gross Invoiced Sales, Customer Returns, Net Sales, Cash Collected, UPI Collected, Bank Collected, and Outstanding Credit.
- **Four Breakdowns:** By Salesman Performance, By Product, By Shop/Route, and Individual Invoice Ledger.
- **Safe Excel Export:** Exports sanitized `.xlsx` sheets (formula-injection protected via `sanitizeSpreadsheetCell`) for offline distributor review.

---

## 3. Critical Lifecycle Bug Caught & Fixed During Phase 5.5 Verification

During automated end-to-end testing (`src/utils/businessPhase55.test.ts` Test 4), `buildDistributorSalesReport` initially filtered `d.status !== 'posted'`. When Cash and UPI partial payments were allocated against `inv_sm_1`, `postPaymentTx` transitioned the invoice status to `'partially_paid'` (per `computePaymentLifecycleStatus`), causing `smReport.invoiceCount` to drop to `0`.
- **Fix applied (`src/utils/distributorOps.ts`):** Updated `statusFilter === 'posted'` to exclude only `'draft'`, `'cancelled'`, and `'converted'` so `'posted'`, `'partially_paid'`, `'paid'`, and `'overdue'` invoices are all reconciled accurately.
- **Verified:** `smReport.invoiceCount === 1`, `smReport.creditNoteCount === 2`, `smReport.cashCollectedPaise === 200000`, `smReport.upiCollectedPaise === 200000`, `smReport.netSalesPaise === invoicedSalesPaise - returnsPaise`, and `otherReport.invoiceCount === 0` (strict salesman isolation).
