# Karavali Field — Phase 5.5 Stock Returns & End-of-Day Reconciliation Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/businessTransactions.ts` (`postCreditNoteTx`, `postStockTransferTx`), `src/utils/distributorOps.ts` (`computePriorReturnedQtyByItem`, `buildSalesmanStockReconciliation`), `src/components/SalesmanDistributorView.tsx`, `src/components/business/PurchasesInventoryView.tsx`

---

## 1. Strict Separation of Return Types

Phase 5.5 cleanly separates **Unsold Salesman Stock Returns** from **Customer Sales Returns (Credit Notes)** so physical warehouse movements never corrupt sales revenue or GST filings:

| Return Type | Transaction Engine | Stock Effect | Accounting & GST Effect |
|---|---|---|---|
| **Unsold Salesman Stock Return** | `postStockTransferTx` (`wh_sm_<uid>` → `wh_main`) | Physical transfer: `-qty` from Salesman warehouse, `+qty` to Main Warehouse | **Zero revenue/GST impact** (internal warehouse transfer only) |
| **Customer Return — Saleable** | `postCreditNoteTx` (`returnCondition: 'saleable'`) | Restocks `+qty` into Salesman / invoicing warehouse (`movementType: 'sale_return'`) | Reverses Revenue, Output GST (`CGST`/`SGST`/`IGST`), Accounts Receivable, and COGS (`Dr Inventory / Cr COGS`) in balanced journal |
| **Customer Return — Damaged / Expired / Quarantine** | `postCreditNoteTx` (`returnCondition: 'damaged' | 'expired' | 'quarantine'`) | Routes `+qty` strictly into **`wh_quarantine` (`Quarantine / Damaged Stock`)** — NEVER re-enters sellable Main or Salesman stock | Reverses Revenue, Output GST, and Accounts Receivable cleanly; keeps sellable inventory unpolluted |
| **Customer Return — Lost / Write-off** | `postCreditNoteTx` (`returnCondition: 'lost'`, `restockOnReturn: false`) | **No stock restock** (qty remains out of inventory) | Reverses Revenue, Output GST, and Accounts Receivable cleanly |

---

## 2. Over-Return Protection

Inside `postCreditNoteTx()` (`src/utils/businessTransactions.ts`):
- When `originalInvoiceId` is referenced, the transaction reads the original posted invoice (`salesDocuments/${originalInvoiceId}`) and compares each requested return line quantity against `originalInvoicedQty - priorReturnedQtyByItem[itemId]`.
- Any attempt to return more units than remain unreturned on the original invoice is rejected atomically with `TransactionDomainError('over_return_blocked')`.
- `computePriorReturnedQtyByItem()` aggregates all posted credit notes for an invoice so both UI validation and transactional enforcement agree 100%.

---

## 3. End-of-Day Salesman Stock Reconciliation (`buildSalesmanStockReconciliation`)

Implemented in `src/utils/distributorOps.ts` and surfaced in both **Salesman `My Stock → EOD Reconciliation`** (`SalesmanDistributorView.tsx`) and **Admin Inventory → Reconciliation** (`PurchasesInventoryView.tsx`):

For every tracked product in a Salesman's warehouse (`wh_sm_<uid>`) on a chosen IST date, the reconciliation formula computes:
```text
Expected Closing = Opening + Received (Allocated) - Sold + Saleable Customer Returns - Unsold Returned to Main + Adjustments
Variance         = Actual Physical Count - Expected Closing
```
- **Zero Silent Forcing:** `expectedClosingQty` and `actualClosingQty` are never silently equated. Any shortage (`varianceQty < 0`) or excess (`varianceQty > 0`) is highlighted explicitly as a variance requiring Admin review or an explicit auditable stock adjustment (`postStockAdjustmentTx`).

---

## 4. Automated Test Verification

Verified in `src/utils/businessPhase55.test.ts` (Test 4):
1. Salesman starts with `0` opening, receives `40` packs from Main Warehouse, sells `25` packs (`15` left).
2. **Saleable Customer Return (`3` packs):** Restocks Salesman warehouse (`15 → 18`), balanced Credit Note journal posted.
3. **Damaged Customer Return (`2` packs):** Salesman warehouse stays `18`; Quarantine warehouse (`wh_quarantine`) increases `0 → 2`, balanced Credit Note journal posted.
4. **Over-Return Protection:** Attempting to return `21` more packs against a `25`-pack invoice that already had `5` returned (`21 > 20` remaining) is rejected with `TransactionDomainError('over_return_blocked')`.
5. **Unsold Salesman Stock Return (`10` packs):** Transfers `10` packs from Salesman (`18 → 8`) back to Main Warehouse (`100 → 110`) with zero revenue/GST distortion.
6. **EOD Reconciliation with Shortage:** `0 + 40 - 25 + 3 - 10 = 8` expected; entering physical count `7` yields explicit `varianceQty = -1`.
