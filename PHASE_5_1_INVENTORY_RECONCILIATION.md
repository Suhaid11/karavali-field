# KARAVALI FIELD — PHASE 5.1 INVENTORY RECONCILIATION

**Date:** 2026-12-28 (IST)  
**Valuation Method:** Moving Weighted Average (MWA) derived from the append-only `stockMovements` ledger.

---

## 1. Ledger vs Projection Architecture

- **Source of Truth:** `stockMovements` (strictly append-only, immutable: `allow update, delete: if false`).
- **Concurrency Projection:** `stockBalances/{itemId}__{warehouseId}` updated inside the exact same Firestore `runTransaction` as every `stockMovements` write.
- **Reconciliation Function:** `reconcileStockBalancesFromLedger(movements, projections)` (`src/utils/businessTransactions.ts`) recomputes every `(itemId, warehouseId)` position strictly from `stockMovements` and flags any quantity (`qtyDiff`) or valuation (`valueDiffPaise`) drift.

---

## 2. Verified Scenarios

| Scenario | Opening / In | Out / Adjustments | Expected Closing | Projection | Reconciled? |
|----------|--------------|-------------------|------------------|------------|-------------|
| Seeded sample dataset (4 item-warehouse pairs) | Seed movements | Seed sales | Matches ledger | Derived MWA (`₹95,600`) | **YES** (`Errors: 0`) |
| Concurrent final-unit race (`6` available, two buyers of `4`) | `6` | `4` (1 wins, 1 aborted) | `2` | `2` | **YES** |
| Multi-line same-item oversell (`5` available, `3 + 3` lines) | `5` | `0` (aborted atomically) | `5` | `5` | **YES** |
| Purchase bill with `stockAlreadyReceived: true` | `10` | `0` (no double stock-in) | `10` | `10` | **YES** |
| Full cycle (`20` PB − `2` DN − `10` INV + `1` CN − `1` ADJ) | `20` + `1` CN | `2` DN + `10` INV + `1` ADJ | `8` (`4` Main + `4` South) | `4` Main + `4` South | **YES** |
| Tampered projection (`99,999` units injected) | Ledger true | — | Drift detected | `stock_projection_mismatch` | **YES (caught by dry-run)** |

---

## 3. GST Tax Treatment in Valuation

Purchase bills value incoming inventory strictly at **taxable base (`taxablePaise`)**, excluding claimable Input GST (CGST/SGST/IGST), preventing tax inflation in inventory value and COGS.
