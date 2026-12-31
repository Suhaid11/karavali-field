# Phase 5.6 — Quotation / Estimate / Proforma Draft Lifecycle Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Modified Files:**
- `/src/utils/businessTransactions.ts`
- `/src/server/trustedPostingService.ts`
- `/src/components/business/SalesBillingView.tsx`
- `/firestore.rules`
- `/src/utils/businessPhase56.test.ts`

---

## 1. Objective & Phase 5.5 Gap Closed

In Phase 5.5, converting a saved quotation/estimate/proforma draft into a posted tax invoice performed a non-atomic client-side `onUpdateDataset` patch after `postSalesInvoiceTx()` returned. That created two risks:
1. A network or browser crash between posting and patching could leave the draft in `status: 'draft'`, allowing duplicate conversion into a second invoice.
2. A concurrent request could convert the same draft twice before either patch finished.

Phase 5.6 moves the entire draft validation and `draft -> converted` status transition **atomically inside `postSalesInvoiceTx()`**.

---

## 2. Certified Lifecycle Semantics

### Stage 1: Draft Creation & Editing (Zero Sequence Consumption)
- Admin creates or edits a `quotation`, `estimate`, or `proforma` draft with:
  - `status: 'draft'`
  - `docNumber: ''` (empty — **does not consume** `INV`, `QTN`, or any fiscal sequence counter)
  - `paidPaise: 0`
  - Zero `stockMovements`, zero `stockBalances` changes, zero `journalEntries`.
- Drafts reload cleanly across sessions and can be edited or deleted while `status === 'draft'`.
- In `/firestore.rules`, Admin client writes to `salesDocuments` and `purchaseDocuments` are permitted **only** when `status == 'draft'`, `docNumber == ''`, and `paidPaise == 0`.

### Stage 2: Atomic Conversion (`draft -> converted` + Posted Invoice)
When converting a draft into a posted `tax_invoice` via `postSalesInvoiceTx()` (and through `POST /api/business/trusted-post/commit` with `operation: 'sales_invoice'`):
1. Inside the **same atomic transaction**, `postSalesInvoiceTx()` reads the source document referenced by `convertedFromId`.
2. **Validation Guards:**
   - Source document must exist (otherwise throws `DRAFT_NOT_FOUND`).
   - Source document `status` must strictly equal `'draft'` (if already `'converted'`, `'posted'`, or `'cancelled'`, throws `DRAFT_ALREADY_CONVERTED` / invalid state and aborts the transaction).
   - Stock availability, GST calculation, COGS, and sequence allocation (`INV-YYYY-YY-NNNNN`) are computed inside the same transaction.
3. **Atomic Multi-Document Commit:**
   - Creates the new posted `tax_invoice` with `convertedFromId` referencing the source draft.
   - Updates the source draft to `status: 'converted'`, `convertedToId: <newInvoiceId>`, and `updatedAt`.
   - Commits `stockMovements`, `stockBalances`, `journalEntries`, optional `initialPayments`, `documentSequences`, `idempotencyKeys`, and `businessAuditLogs` together.

### Stage 3: Failure Rollback & Duplicate Conversion Prevention
- **Failed Post Rollback:** If stock is insufficient or validation fails during conversion, the transaction aborts completely:
  - Source draft remains untouched (`status: 'draft'`, no `convertedToId`).
  - Document sequence counter is **not consumed**.
  - Zero stock movements or journal entries are written.
- **Duplicate Conversion Attempt:** A second call passing the same `convertedFromId` (even with a brand-new `idempotencyKey`) reads `status === 'converted'` inside the transaction and immediately fails, leaving the sequence counter, stock, and GL untouched.
- **Client Cleanup (`SalesBillingView.tsx`):** Removed the obsolete post-conversion `onUpdateDataset` patch; the UI now relies directly on the atomic transaction result.

---

## 3. Verification Results

| Scenario | Test Location | Result |
|---|---|---|
| Draft creation consumes zero sequence numbers, zero stock, zero GL | `src/utils/businessPhase56.test.ts` | **PASS** |
| Draft edit & reload preserves draft state cleanly | `src/utils/businessPhase56.test.ts` | **PASS** |
| Failed conversion (insufficient stock) rolls back cleanly — draft stays `draft`, sequence unconsumed | `src/utils/businessPhase56.test.ts` | **PASS** |
| Atomic conversion transitions source `draft -> converted`, sets `convertedToId`, posts invoice + stock + GL | `src/utils/businessPhase56.test.ts` | **PASS** |
| Second conversion attempt on same `convertedFromId` with new idempotency key rejected atomically | `src/utils/businessPhase56.test.ts` | **PASS** |
| Firestore Rules block direct client promotion `draft -> posted` / `draft -> converted` | `firestore.rules` (`eslint`: **PASS**); Rules Emulator: **`BLOCKED (NO_JAVA — requires JDK 25+)`** | Static **PASS** / Emulator **BLOCKED** |
