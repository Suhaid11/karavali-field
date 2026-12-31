# Phase 5.6 — Transaction Integrity Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Scope:** Trusted Server Posting Transaction Semantics, Atomic Multi-Collection Commits, Idempotency, Double-Entry Balance, and Inventory Reconciliation  
**Production Safety Status:** `live_disabled` — Zero writes or deploys to `karavali-feild`; `kinetic-surface-v4flp` hard-blocked.

---

## 1. Executive Summary

Phase 5.6 routes all 12 accounting and inventory posting operations through the server-only trusted posting service (`src/server/trustedPostingService.ts`), which executes the shared atomic transaction runners in `src/utils/businessTransactions.ts` inside `createAdminFirestoreTxRunner(db)` (`src/server/firebaseAdmin.ts`) when Firestore Emulator mode is enabled.

Key integrity enhancements delivered and verified in Phase 5.6:
1. **Explicit 12-Operation Server Allowlist** with server-side authoritative recalculation and payload tamper rejection.
2. **Atomic Invoice + Initial Payment(s) Commit** inside `postSalesInvoiceTx()` via optional `initialPayments`, eliminating the partial-failure gap for paid/split Cash+UPI invoices when posted through the trusted endpoint, plus explicit client recovery UI (`partialRecovery`) in `SalesmanDistributorView.tsx` if any legacy multi-step payment path fails.
3. **Atomic Quotation/Estimate/Proforma Draft Conversion** inside `postSalesInvoiceTx()` via `convertedFromId` guard (`draft -> converted`), rejecting duplicate conversions inside the same transaction.
4. **Moving Weighted Average (MWA) `purchase_return` Valuation Bug Caught and Fixed** in `src/utils/inventory.ts` (`computeStockPositions()`), restoring **0-paise reconciliation** across `stockMovements`, `stockBalances`, `postDebitNoteTx`, and General Ledger Inventory Asset.

---

## 2. Trusted Posting Operations Matrix (12/12 Implemented)

| # | Operation Key | Role Policy | Authoritative Server Behavior | Atomic Collections Mutated |
|---|---|---|---|---|
| 1 | `opening_stock` | `admin` | Sets/updates opening inventory with MWA cost and balanced GL entry | `stockMovements`, `stockBalances`, `journalEntries`, `idempotencyKeys`, `businessAuditLogs` |
| 2 | `sales_invoice` | `admin` or `salesman` (scoped) | Recomputes GST/CGST/SGST/IGST, line totals, COGS, seller/party snapshots, sequence; validates salesman warehouse & shop ownership; optional atomic `initialPayments`; optional atomic `convertedFromId` draft transition | `salesDocuments` (+ draft doc), `payments` (if split/paid), `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 3 | `purchase_bill` | `admin` | Enforces duplicate supplier-invoice guard, computes ITC & MWA inbound valuation, posts balanced GL entry | `purchaseDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 4 | `credit_note` | `admin` | Validates prior returned quantities via `computePriorReturnedQtyByItem()`, reverses revenue/GST/AR and optionally restocks inventory | `salesDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 5 | `debit_note` | `admin` | Validates original purchase bill return limits, deducts exact returned supplier `taxablePaise`, reverses AP/ITC/Inventory | `purchaseDocuments`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 6 | `payment` | `admin` or `salesman` (receipt on own invoice) | Validates outstanding balance (`paidPaise <= grandTotalPaise`), updates invoice/bill payment status, posts Cash/UPI/Bank GL entry | `payments`, `salesDocuments`/`purchaseDocuments`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 7 | `expense` | `admin` | Validates expense category, cash/bank account, GST input tax if applicable, posts balanced GL entry | `expenses`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 8 | `cash_transfer` | `admin` | Rejects same-account transfers and non-positive amounts; posts balanced contra GL entry | `cashBankTransfers`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs` |
| 9 | `stock_adjustment` | `admin` | Validates non-negative resulting stock; posts shrinkage/surplus GL entry at current MWA cost | `stockMovements`, `stockBalances`, `journalEntries`, `idempotencyKeys`, `businessAuditLogs` |
| 10 | `stock_allocation` | `admin` | Transfers stock from Central Godown to Salesman Mobile Van warehouse without fabricating P&L | `stockMovements`, `stockBalances`, `idempotencyKeys`, `businessAuditLogs` |
| 11 | `unsold_stock_return` | `admin` | Returns unsold stock from Salesman Mobile Van warehouse back to Central Godown | `stockMovements`, `stockBalances`, `idempotencyKeys`, `businessAuditLogs` |
| 12 | `journal_reversal` | `admin` | Creates equal-and-opposite reversal journal entry while keeping original entry immutable | `journalEntries`, `idempotencyKeys`, `businessAuditLogs` |

---

## 3. Server-Side Tamper Defenses & Authoritative Recalculation

Inside `src/server/trustedPostingService.ts`:
- Client-supplied `actorUid`, `actorName`, `actorRole`, `docNumber`, `grandTotalPaise`, `cogsPaise`, `unitCostPaise`, `taxablePaise`, `cgstPaise`, `sgstPaise`, `igstPaise`, `journalEntries`, and `stockMovements` are **ignored or rejected**; the server computes all financial figures and ledger postings from authoritative catalog/warehouse/tax records.
- Salesman requests are validated against:
  - Authenticated UID from verified Firebase ID token (`verifyIdToken(token, true)`).
  - Assigned salesman mobile van warehouse (`salesman:<uid>`).
  - Assigned shop/route ownership checks before committing `sales_invoice` or `payment`.
- `createAdminFirestoreTxRunner(db)` wraps `db.runTransaction(...)` with `stripUndefinedDeep()` to guarantee Firestore Admin SDK never fails on `undefined` optional properties and preserves read-before-write transaction discipline.

---

## 4. Defect Discovered & Resolved During Phase 5.6 Verification

### MWA `purchase_return` Valuation Drift (`-278 paise`)
- **Discovery:** While executing the new full 12-operation end-to-end financial reconciliation test in `src/utils/businessPhase56.test.ts`, inventory reconciliation reported a **`-278 paise`** mismatch after executing a `purchase_return` (debit note) following mixed-cost purchases.
- **Root Cause:** `postDebitNoteTx()` correctly deducted the exact returned supplier taxable cost (`Math.abs(movement.valueDeltaPaise)`), whereas `computeStockPositions()` in `src/utils/inventory.ts` recomputed outbound value using `outQty * avgUnitCostPaise`.
- **Fix Applied (`src/utils/inventory.ts`):** Updated `computeStockPositions()` so `purchase_return` movements deduct `Math.abs(m.valueDeltaPaise)` directly (clamped cleanly at zero if quantity reaches zero), matching `postDebitNoteTx()` and General Ledger Inventory Asset (`1200`).
- **Verification Result:** Re-ran `npm run test:unit` (`113/113 PASS`). Inventory reconciliation now asserts **`mismatches.length === 0`** and **0-paise delta** between:
  - `stockBalances`
  - `stockMovements` replay (`computeStockPositions`)
  - Trial Balance / General Ledger Inventory Asset (`1200`).

---

## 5. Idempotency, Concurrency & Double-Entry Proof

| Invariant | Implementation | Verification Layer & Status |
|---|---|---|
| Idempotency replay (`same key + same payload`) | Returns cached result without re-mutating stock, sequences, or GL | **Unit / In-Memory (`businessPhase56.test.ts` + Phase 5.4 suite): PASS** |
| Idempotency conflict (`same key + different payload`) | Rejects with `409 IDEMPOTENCY_CONFLICT` | **Unit / In-Memory: PASS** |
| Sequence monotonicity (`INV`, `PB`, `CN`, `DN`, `RCPT`, `PAY`, `EXP`, `TRF`) | Reserved inside same atomic transaction; rolled back on error | **Unit / In-Memory: PASS**; **Firestore Emulator: BLOCKED (NO_JAVA — requires JDK 25+)** |
| Double-entry balance (`totalDebits === totalCredits`) | Enforced on every journal entry & verified across full 12-op lifecycle | **Unit / In-Memory (`113/113`): PASS** |
| Multi-request Firestore concurrency contention | Implemented via `db.runTransaction` + `tests/emulator/trusted.server.e2e.test.mjs` | **Firestore Emulator: BLOCKED (NO_JAVA — requires JDK 25+)** |

---

## 6. Verification Honesty Boundary

- **Verified Live in This Environment:**
  - All 12 trusted operations, tamper defenses, idempotency replay/conflict, atomic `initialPayments`, atomic `convertedFromId`, MWA 0-paise reconciliation, and double-entry balance via `npm run test:unit` (**113/113 PASS** using `InMemoryTxRunner` + Express server contracts).
- **Blocked by Container Runtime (JDK 25+ Missing):**
  - Live Cloud Firestore Emulator multi-collection transaction commits and concurrent transaction contention tests in `tests/emulator/trusted.server.e2e.test.mjs` and `scripts/run-emulator-suite.mjs` are **`BLOCKED (NO_JAVA — requires JDK 25+)`**. They are **NOT** counted as Firestore Emulator passes.
