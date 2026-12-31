# Karavali Field — Phase 5.5 Sales Invoice & GST Billing Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/components/SalesmanDistributorView.tsx`, `src/components/business/SalesBillingView.tsx`, `src/components/business/QuickPosView.tsx`, `src/components/business/InvoicePrintModal.tsx`, `src/utils/billing.ts`, `src/utils/businessTransactions.ts`, `src/utils/distributorOps.ts`

---

## 1. Mobile-First Salesman GST Invoice Flow (`SalesmanDistributorView.tsx`)

Salesmen now have a dedicated, thumb-friendly mobile GST billing flow accessible from the **My Sales** tab, the **+ New Invoice** quick action, and directly from any beat stop in **Today's Route**:

1. **Shop & Route Selection:** Pre-filled when launched from a beat stop, or selectable from the salesman's active shops. Automatically links or creates the corresponding customer `Party` (`linkedShopId`) so ledger and GST snapshots remain consistent.
2. **Allocated-Stock Product Picker:** Lists ONLY products with available balance (`qty > 0`) in the salesman's assigned warehouse (`wh_sm_<uid>`) (plus non-stock service items). **Purchase cost (`purchaseCostPaise`) is never displayed or exposed in Salesman UI.**
3. **Discount Policy Enforcement (`validateSalesmanDiscountLimit`):**
   - Salesman line-level and invoice-level discounts are checked against Admin-configured `settings.maxSalesmanDiscountPct` (default `15%`).
   - Exceeding the cap is blocked cleanly with a clear user message; Admins retain full override capability.
4. **Integer-Paise Indian GST Calculation (`calculateDocumentTotals`):**
   - Intra-state (`seller.stateCode === buyer.stateCode`) splits tax equally into **CGST + SGST**.
   - Inter-state (`seller.stateCode !== buyer.stateCode`) computes **IGST**.
   - Supports both **Tax-Exclusive** and **Tax-Inclusive** pricing (`PriceTaxMode`), HSN/SAC snapshot per line, and optional ₹1 round-off (`roundOffPaise`).
5. **Split Payment Collection (Cash + UPI + Credit):**
   - Salesman enters Cash received and/or UPI received (with optional UTR/reference); remaining balance (`grandTotalPaise - cashPaise - upiPaise`) automatically remains as **Credit / Receivable** on the customer's account.
   - Blocks negative amounts and overpayment (`cash + upi > grandTotal`).
6. **Atomic Posting & Stock Deduction:**
   - Posts the invoice via `repo.postSalesInvoice()` with a stable `idempotencyKey` and in-flight submit lock, deducting stock strictly from `salesmanWarehouse.id` (`wh_sm_<uid>`), generating a sequential FY invoice number, and posting balanced double-entry Revenue + GST + COGS journals.
   - Immediately posts any Cash and/or UPI collections via atomic `repo.postPayment()` allocated directly to the new invoice, transitioning invoice lifecycle status cleanly (`posted` → `partially_paid` / `paid`).
   - Prevents overselling beyond salesman warehouse stock (`TransactionDomainError('insufficient_stock')`).
7. **Thermal & A4 GST Print/Share (`InvoicePrintModal.tsx`):** Lazy-loaded (`163K` chunk) print preview available immediately for any posted invoice or credit note.

---

## 2. Admin Billing & POS Transactional Upgrade

- **`SalesBillingView.tsx`:** Posting invoices, converting quotations/orders/challans, posting Credit Notes, and cancelling posted documents now route through atomic `BusinessRepository` transactional methods with in-flight submit locks and stable idempotency keys.
- **`QuickPosView.tsx`:** Quick POS checkout now routes through atomic `repo.postSalesInvoice()` + `repo.postPayment()` (instead of raw `commitDatasetChange` array mutation), guaranteeing sequential invoice numbers, accurate stock deduction, and balanced accounting journals.

---

## 3. Automated Test Verification

- **`src/utils/businessPhase55.test.ts` (Test 4):**
  - Verifies salesman discount cap (`10%` allowed, `20%` blocked for salesman, `20%` allowed for Admin).
  - Posts 25-pack GST invoice with 10% discount from Salesman Ravi's warehouse (`40 → 15`), verifies CGST/SGST + round-off + balanced journal.
  - Verifies oversell attempt (25 packs when 15 left) is rejected with `insufficient_stock`.
  - Posts split Cash (₹2,000) + UPI (₹2,000) payments allocated to the invoice, verifies remaining Credit balance and balanced payment journals.
- **`src/utils/billing.test.ts` & `src/utils/accounting.test.ts`:** All existing GST, intra/inter-state, inclusive/exclusive, round-off, and double-entry tests pass (108/108 total unit tests passing).
