# Karavali Field — Phase 5.5 Opening Stock & Purchase Management Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/businessTransactions.ts` (`postOpeningStockTx`, `postPurchaseBillTx`, `postDebitNoteTx`), `src/utils/accounting.ts` (`buildOpeningStockJournal`, `buildPurchaseBillJournal`, `buildDebitNoteJournal`), `src/components/business/PurchasesInventoryView.tsx`

---

## 1. Opening Stock Workflow (Atomic, Idempotent & Balanced)

Phase 5.5 introduces dedicated, auditable Opening Stock posting into the single authoritative inventory & double-entry ledger:

### Transaction Rules (`postOpeningStockTx`)
- **Single-use per `(itemId, warehouseId)`:** Writes a deterministic idempotency/guard record `opening_stock_${itemId}_${warehouseId}` inside the transaction. Attempting to post a second opening stock entry for the same item and warehouse fails with `TransactionDomainError('duplicate_opening_stock')`.
- **Weighted Average Cost Valuation:** Updates `stockBalances/${itemId}__${warehouseId}` with exact integer paise valuation (`qty * unitCostPaise`), ensuring subsequent sales COGS and stock transfers use accurate weighted average cost.
- **Double-Entry Journal (`buildOpeningStockJournal`):**
  - `Dr` Inventory (`acc_inv`): `qty * unitCostPaise`
  - `Cr` Opening Balance Equity (`acc_capital`): `qty * unitCostPaise`
  - Enforced by `assertJournalBalanced()` (`totalDebitPaise === totalCreditPaise`).
- **Auditability:** Writes immutable `StockMovement` (`movementType: 'opening'`), balanced `JournalEntry`, `IdempotencyRecord` (`opType: 'opening_stock'`), and `BusinessAuditLog`.
- **Bulk Opening Stock Import:** Admin can upload bulk opening stock via `MasterDataImportModal.tsx`, where each validated row is committed through `repo.postOpeningStock()` with its own deterministic idempotency key.

---

## 2. Supplier Purchase Bill & Purchase Return (Debit Note) Workflow

### Purchase Bill (`postPurchaseBillTx`)
- **Stock Inward:** Increases `Main Warehouse` (or selected target warehouse) stock balance and weighted average unit cost atomically via `stockMovements` (`movementType: 'purchase_bill'`) and `stockBalances`.
- **Duplicate Supplier Invoice Guard:** Enforces normalized key `supplierId|supplierInvoiceNo|financialYear` (`duplicate_supplier_bill` error if repeated).
- **GST Input Tax Credit (ITC) Accounting (`buildPurchaseBillJournal`):**
  - `Dr` Inventory (`acc_inv`) for taxable stock value
  - `Dr` Input CGST / Input SGST (intra-state) or Input IGST (inter-state)
  - `Cr` Accounts Payable (`acc_ap`) for `grandTotalPaise` (with exact round-off handling)
- **Supplier Payments & Payables:** Linked seamlessly to `postPaymentTx` (`direction: 'out'`) with overpayment protection and automatic status transitions (`posted` → `partially_paid` → `paid`).

### Purchase Return / Debit Note (`postDebitNoteTx`)
- Reduces warehouse stock atomically (`movementType: 'purchase_return'`, negative `qtyDelta`) with negative-stock guard when `allowNegativeStock === false`.
- Reverses Accounts Payable, Inventory, and Input GST (`CGST`/`SGST`/`IGST`) in a balanced double-entry journal.

---

## 3. UI Integration in `PurchasesInventoryView.tsx`

- Replaced legacy array-level `commitDatasetChange` posting with `repo.postOpeningStock`, `repo.postPurchaseBill`, `repo.postDebitNote`, `repo.postStockTransfer`, and `repo.postStockAdjustment`.
- Added in-flight double-submit guards (`useRef` locks) and stable per-submission `idempotencyKey` generation so double-clicks or retries never double-post stock or accounting entries.
- Added dedicated **Opening Stock Entry** modal and **Master Data Bulk Import** button directly in `PurchasesInventoryView.tsx`.

---

## 4. Automated Test Verification

Verified in `src/utils/businessPhase55.test.ts` (Test 4):
1. Opening stock of `+100` packs @ ₹180 (`18000` paise) into `wh_main` creates balanced journal (`Dr 1,800,000 = Cr 1,800,000` paise) and sets `wh_main` qty = `100`.
2. Duplicate opening stock for the same `(item, wh_main)` is rejected with `TransactionDomainError('duplicate_opening_stock')`.
3. Purchase bill of `+50` packs @ ₹200 + 5% GST updates `wh_main` qty = `150` and posts balanced ITC journal.
4. Duplicate supplier invoice (`SUP-INV-9001`) is rejected with `TransactionDomainError('duplicate_supplier_bill')`.
5. Purchase return (Debit Note) of `-10` packs reduces `wh_main` qty = `140` with balanced reversal journal.
