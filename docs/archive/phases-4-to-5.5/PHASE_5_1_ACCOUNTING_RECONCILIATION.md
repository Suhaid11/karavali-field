# KARAVALI FIELD — PHASE 5.1 ACCOUNTING RECONCILIATION

**Date:** 2026-12-28 (IST)  
**Monetary Unit:** Strict integer **paise** (`100 paise = ₹1.00`)  
**Disclaimer:** Preparation & reconciliation engine only — **not** Chartered Accountant (CA) certified for statutory filing.

---

## 1. Seeded Preview Dataset Checksums (Sample Data)

Verified identically by both `accounting.test.ts` and `businessMigration.test.ts` (`runBusinessMigrationDryRun`):

| Report | Debit / Assets (paise) | Credit / E+L (paise) | Status |
|--------|------------------------|----------------------|--------|
| Trial Balance | `27,464,060` (`₹2,74,640.60`) | `27,464,060` (`₹2,74,640.60`) | **Balanced** |
| Balance Sheet | `24,253,060` (`₹2,42,530.60`) | `24,253,060` (`₹2,42,530.60`) | **Balanced** |
| Net Profit (P&L) | — | `323,000` (`₹3,230.00`) | Reconciled |
| COGS | `2,846,000` (`₹28,460.00`) | — | Reconciled |

---

## 2. Full Transactional Accounting Cycle Verification (`businessTransactions.test.ts`)

Every operation posted through the pure read-before-write transaction engine (`postPurchaseBillTx`, `postDebitNoteTx`, `postStockTransferTx`, `postSalesInvoiceTx`, `postPaymentTx`, `postCreditNoteTx`, `postExpenseTx`, `postCashTransferTx`, `postStockAdjustmentTx`, `reverseJournalTx`):

1. **Opening Balances:** Capital Cr `₹1,00,000`, Cash Dr `₹40,000`, Bank Dr `₹60,000` (balanced).
2. **Purchase Bill:** 20 units @ ₹120 (`₹2,400` taxable + `5%` GST `₹120` = `₹2,520` AP).
3. **Debit Note (Purchase Return):** 2 units @ ₹120 (`₹240` + GST reversal).
4. **Warehouse Transfer:** 4 units moved Main → EC Hub (zero net GL impact).
5. **Credit Sales Invoice:** 10 units @ ₹200 (`₹2,000` + `5%` GST `₹100` = `₹2,100` AR) + COGS/Inventory posting.
6. **Customer Partial Payment + Advance:** `₹2,500` received (`₹1,000` allocated → invoice `partially_paid`, balance `₹1,100`; `₹1,500` recorded as `unallocatedAdvancePaise`).
7. **Duplicate Payment Retry:** Replayed `idempotencyKey` returned existing receipt with **zero** extra allocation or journal.
8. **Overpayment Attempt:** `₹1,500` allocation against `₹1,100` balance rejected (`overpayment`).
9. **Final Customer Payment:** `₹1,100` allocated → invoice `paid`, balance `0`.
10. **Supplier Payment + Advance:** `₹3,000` paid (`₹2,000` allocated, `₹1,000` advance).
11. **Sales Credit Note (with restock):** 1 unit @ ₹200 (Sales Return + GST + Inventory/COGS reversal).
12. **Operating Expense & Other Income:** `₹500` diesel expense + `₹150` scrap income.
13. **Stock Adjustment (-1 unit leakage):** Balanced `Inventory Adjustment` / `Inventory Asset` journal.
14. **Cash → Bank Contra Transfer:** `₹5,000` internal transfer (`acc_bank` Dr / `acc_cash` Cr).
15. **Journal Reversal + Guards:** Reversed the `₹500` diesel expense (`operatingExpensesPaise === 0`). Second reversal attempt rejected (`already_reversed`). Reversal-of-reversal rejected (`cannot_reverse_reversal`).

### Final Reconciled Assertions
- `Trial Balance`: **`balanced === true`**
- `Balance Sheet`: **`balanced === true`**
- `Net Sales`: `180,000 paise` (`₹1,800.00` = 9 net units × ₹200)
- `Other Income`: `15,000 paise` (`₹150.00`)
- `Operating Expenses`: `0 paise` (after reversal)
- `Net Cash Flow`: `250,000 + 110,000 - 300,000 + 15,000 = 75,000 paise` (`₹750.00`)

---

## 3. Immutability Guarantee on Reversals

Original `journalEntries` records are **never** updated on Firestore (`allow update: if false`). Single-reversal protection uses a deterministic create-once lock document `idempotencyKeys/rev_{originalJournalId}` checked inside `runTransaction` before creating the swapped reversal journal.
