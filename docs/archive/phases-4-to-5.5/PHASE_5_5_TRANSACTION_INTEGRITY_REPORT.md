# Karavali Field — Phase 5.5 Transaction Integrity Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/businessTransactions.ts`, `src/repositories/businessRepository.ts`, `src/repositories/previewBusinessRepository.ts`, `src/repositories/firestoreBusinessRepository.ts`, `src/components/business/*.tsx`, `src/components/SalesmanDistributorView.tsx`

---

## 1. Transactional Engine Guarantees (`businessTransactions.ts`)

Every financial and inventory-affecting posting runs inside an atomic `TxStore.runTransaction()` boundary enforcing **read-before-write** ordering (Firestore transaction contract), deterministic **idempotency keys** with payload-hash conflict detection, **balanced double-entry journals** (`assertJournalBalanced`), and **single-ledger stock consistency**:

| Operation | Transaction Function | Atomic Writes | Key Guards |
|---|---|---|---|
| **Opening Stock** | `postOpeningStockTx` | `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Single-use per `(itemId, warehouseId)` (`duplicate_opening_stock`), `qty > 0`, `unitCostPaise >= 0`, balanced Dr Inventory / Cr Capital |
| **Sales Invoice** | `postSalesInvoiceTx` | `salesDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Draft→Posted lifecycle guard, `insufficient_stock` check, sequential FY numbering, balanced Revenue+GST+COGS journal, idempotency replay/conflict |
| **Credit Note (Customer Return)** | `postCreditNoteTx` | `salesDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Over-return protection (`over_return_blocked`), `returnCondition` routing (`saleable` → salesman/invoicing warehouse, `damaged`/`expired`/`quarantine` → `wh_quarantine`, `lost` → no restock), balanced reversal journal |
| **Purchase Bill** | `postPurchaseBillTx` | `purchaseDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Duplicate supplier invoice guard (`duplicate_supplier_bill`), ITC balanced journal, weighted average cost update |
| **Debit Note (Purchase Return)** | `postDebitNoteTx` | `purchaseDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Negative stock guard, balanced AP/Inventory/Input-GST reversal |
| **Payment In / Out** | `postPaymentTx` | `payments`, target `salesDocuments`/`purchaseDocuments` (`paidPaise`, `balancePaise`, `status`), `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Overpayment guard (`overpayment`), allocation sum validation, automatic lifecycle update (`posted` → `partially_paid` → `paid`) |
| **Expense / Other Income** | `postExpenseTx` | `expenses`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Balanced expense/GST/cash-bank journal, idempotency guard |
| **Cash/Bank Transfer** | `postCashTransferTx` | `cashBankTransfers`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Distinct source/target accounts, positive amount, balanced journal |
| **Stock Transfer (Allocation / Unsold Return)** | `postStockTransferTx` | Paired `stockMovements` (`transfer_out` + `transfer_in`), both `stockBalances`, `idempotencyKeys`, `businessAuditLogs` | `insufficient_stock` check on source warehouse, preserves weighted average cost, zero P&L/GST distortion |
| **Stock Adjustment** | `postStockAdjustmentTx` | `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Negative-stock guard, balanced inventory/adjustment journal |
| **Journal Reversal** | `reverseJournalTx` | Original `journalEntries` (`reversedByJournalId`), reversing `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` | Prevents double reversal (`already_reversed`), exact opposite Dr/Cr |

---

## 2. UI Transactional Adoption Status

All financial posting UI views in Phase 5.5 route mutations through `BusinessRepository` transactional methods with in-flight submit locks (`useRef`) and stable client `idempotencyKey` generation:
- `SalesBillingView.tsx`: `postSalesInvoice`, `postCreditNote`, `reverseJournal`
- `QuickPosView.tsx`: `postSalesInvoice` + `postPayment`
- `SalesmanDistributorView.tsx`: `postSalesInvoice` + split `postPayment` (Cash + UPI) + `postCreditNote` + `postStockTransfer` (Unsold Return)
- `PurchasesInventoryView.tsx`: `postOpeningStock`, `postPurchaseBill`, `postDebitNote`, `postStockTransfer` (Salesman Stock Allocation), `postStockAdjustment`
- `ExpensesPaymentsView.tsx`: `postPayment`, `postExpense`, `postCashTransfer`
- `AccountingGstView.tsx`: `reverseJournal`
- `MasterDataImportModal.tsx`: `postOpeningStock` (for opening stock rows), `saveItem` / `saveParty` (for master records)

---

## 3. Emulator Verification Gap (Honest Status)

- **In-memory & Preview Repository unit/integration tests:** **108 / 108 PASS** (including full distributor cycle, idempotency replay, conflict rejection, double-entry Trial Balance & Balance Sheet invariants).
- **Live Firestore Emulator Transaction Suite (`demo-karavali-feild`):** **`BLOCKED (NO_JAVA)`** — Java Runtime (JDK 21+) is absent in this container (`java: not found`), so real Firestore Emulator multi-client contention and native 28-collection export/import drills remain unexecuted and must pass locally before production launch.
