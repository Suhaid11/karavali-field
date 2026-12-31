# Karavali Field — Phase 5.5 Salesman Stock Allocation Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/businessTypes.ts` (`Warehouse.kind`, `Warehouse.assignedSalesmanUid`), `src/utils/distributorOps.ts` (`findOrCreateSalesmanWarehouse`, `computeMultiLocationStockMatrix`), `src/utils/businessTransactions.ts` (`postStockTransferTx`), `src/components/business/PurchasesInventoryView.tsx`, `src/components/SalesmanDistributorView.tsx`

---

## 1. Single-Ledger Multi-Warehouse Architecture (Zero Duplicate Stock Ledgers)

Instead of creating a second parallel inventory ledger, Phase 5.5 models every Salesman's van/bag stock as a first-class warehouse (`kind: 'salesman'`, `assignedSalesmanUid`, `assignedSalesmanName`) inside the existing authoritative `warehouses`, `stockMovements`, and `stockBalances` collections:

| Warehouse Kind | Default ID / Pattern | Purpose |
|---|---|---|
| `main` | `wh_main` (`Main Warehouse`) | Central godown receiving Opening Stock, Purchase Bills, and Unsold Salesman Returns |
| `salesman` | `wh_sm_<uid>` (auto-provisioned via `findOrCreateSalesmanWarehouse`) | Individual Salesman's live allocated stock; deducted on Salesman GST Invoices, restocked on Saleable Customer Returns, reduced on Unsold Returns to Main Warehouse |
| `quarantine` | `wh_quarantine` (`Quarantine / Damaged Stock`) | Non-saleable / damaged customer returns isolated from sellable Main & Salesman inventory |

---

## 2. Atomic Stock Allocation Flow (Main Warehouse → Salesman)

Implemented in `PurchasesInventoryView.tsx` (*Salesman Stock Allocation* tab) backed by `repo.postStockTransfer()`:

1. **Select Salesman & Products:** Admin selects any Salesman user (`role === 'salesman'`) and specifies quantities to dispatch from `Main Warehouse` (`wh_main`).
2. **Auto-Provision Salesman Warehouse:** If `wh_sm_<uid>` does not yet exist, `findOrCreateSalesmanWarehouse()` creates and saves it automatically with `kind: 'salesman'`, `assignedSalesmanUid`, and `assignedSalesmanName`.
3. **Atomic Transfer Transaction (`postStockTransferTx`):**
   - Validates `fromWarehouse` (`wh_main`) has sufficient stock (blocks over-allocation with `TransactionDomainError('insufficient_stock')` when `allowNegativeStock === false`).
   - Atomically writes paired immutable `StockMovement` entries: `transfer_out` (`-qty`) on `wh_main` and `transfer_in` (`+qty`) on `wh_sm_<uid>`, preserving weighted average unit cost.
   - Updates both `stockBalances` documents atomically and records an idempotency key + audit entry.
   - **No bogus revenue/COGS journal:** Internal stock transfer moves inventory between locations without distorting P&L or GST.

---

## 3. Multi-Location Stock Visibility & Cost Confidentiality

- **Admin View (`PurchasesInventoryView.tsx` + `computeMultiLocationStockMatrix`):** Displays unified real-time matrix per SKU showing:
  - `Main Warehouse` qty
  - Per-Salesman qty (broken down by salesman warehouse)
  - `Quarantine / Damaged` qty
  - `Total Company Stock` (`Main + All Salesmen + Quarantine`) and Low Stock alerts against `minStock`
- **Salesman View (`SalesmanDistributorView.tsx` → `My Stock`):** Shows ONLY the logged-in Salesman's own assigned warehouse balances, selling prices, and movement history — **never** exposes other salesmen's balances, Main Warehouse totals, or confidential `purchaseCostPaise`.

---

## 4. Automated Test Verification

Verified in `src/utils/businessPhase55.test.ts` (Test 4):
- Allocating `40` packs from `wh_main` (140) to Salesman Ravi (`wh_sm_sm_ravi`) atomically yields `wh_main = 100`, `wh_sm_sm_ravi = 40`, and `Total = 140`.
- Attempting to over-allocate `101` packs when `wh_main` has `100` is rejected with `TransactionDomainError('insufficient_stock')`.
- Salesman selling `25` packs reduces `wh_sm_sm_ravi` to `15` (leaving `wh_main` untouched at `100`), and attempting to oversell `25` when only `15` remain is rejected with `insufficient_stock`.
