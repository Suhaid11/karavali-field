# KARAVALI FIELD — PHASE 5.1 DATA ARCHITECTURE

**Date:** 2026-12-28 (IST)  
**Target Firebase Project:** `karavali-feild` (live writes **disabled** pending release gate)  
**Timezone Standard:** `Asia/Kolkata` (IST, UTC+05:30). Indian Financial Year starts April 1.  
**Monetary Representation:** Strict integer **paise** (`100 paise = ₹1.00`) — never floating-point rupees.

---

## 1. Environment Isolation Model

Karavali Field enforces three mutually exclusive runtime modes via `/src/utils/businessEnv.ts`:

| Mode | Storage Target | Writes Allowed? | Trigger |
|------|----------------|-----------------|---------|
| `preview` (default) | Local browser `localStorage` (`beatadda_preview_biz_*`) | Yes (local only) | Default when emulator flag is off |
| `emulator` | Firestore Emulator `127.0.0.1:8080` (`demo-karavali-feild` / isolated project) | Yes (emulator only) | Explicit `VITE_USE_FIREBASE_EMULATOR=true` |
| `live_disabled` | Target `karavali-feild` (blocked) | **NO** — throws `LiveWritesBlockedError` | Phase 4.1 release gates remain open |

- Any configuration resolving to `kinetic-surface-v4flp` is **hard-rejected**.
- Preview data, Emulator data, and Live data are **never silently mixed**.

---

## 2. Persistent Firestore Collections (18 Business Collections)

All persistent documents follow the common envelope where applicable:
- `id`: matching Firestore document ID (`^[A-Za-z0-9_-]{1,80}$`)
- `schemaVersion`: integer (`1`)
- `businessDate` / `docDate` / `entryDate` / `movementDate`: `YYYY-MM-DD` in IST (`Asia/Kolkata`)
- `createdAt`: server timestamp (`request.time` on create)
- `updatedAt`: server timestamp (`request.time` on create/update)
- `createdByUid`: `request.auth.uid`
- `updatedByUid`: `request.auth.uid`
- `status`: lifecycle enum governed by `/src/utils/lifecycle.ts`
- `idempotencyKey`: deterministic key preventing duplicate posting retries

| # | Collection | Mutability | Key Fields & Purpose |
|---|------------|------------|----------------------|
| 1 | `businessSettings` | Admin update (no delete) | Company profile, GSTIN, stateCode, FY start month, prefixes, terms, `allowNegativeStock`, `roundOffEnabled` |
| 2 | `parties` | Admin update (soft-deactivate) | Customers/suppliers, GSTIN, stateCode, credit limit/days, opening balance, `linkedShopId` |
| 3 | `items` | Admin update (soft-deactivate) | Products/services, HSN/SAC, GST rate/class, `sellingPricePaise`, sensitive `purchaseCostPaise` (Admin-only) |
| 4 | `warehouses` | Admin update (soft-deactivate) | Godown/hub master records |
| 5 | `salesDocuments` | Draft editable; posted immutable except controlled payment allocation (`paidPaise`, `balancePaise`, `status`) | Quotations, sales orders, challans, invoices, credit notes; immutable `partySnapshot` & `sellerSnapshot`; `linkedVisitId` / `linkedSaleEntryId` |
| 6 | `purchaseDocuments` | Draft editable; posted immutable except controlled payment allocation | POs, GRNs, purchase bills, debit notes; `supplierInvoiceKey` duplicate guard; `stockAlreadyReceived` anti-double-count |
| 7 | `payments` | **Immutable** (reverse via reversal/entry) | Payments in/out, allocations array, `unallocatedAdvancePaise`, `idempotencyKey`. *Note: UPI UTR entry is manual reference only — never treated as bank-verified.* |
| 8 | `expenses` | **Immutable** | Operating expenses & other income with optional GST split |
| 9 | `cashBankAccounts` | Admin update (no delete) | Cash drawers, bank & UPI ledger account metadata (masked account numbers only) |
| 10 | `cashBankTransfers` | **Immutable** | Internal contra transfers between cash/bank/UPI accounts |
| 11 | `stockMovements` | **Append-only immutable** | Source of truth for inventory: signed `qtyDelta`, `unitCostPaise`, `valueDeltaPaise`, `refDocType`, `refDocId`, `transferPairId` |
| 12 | `stockBalances` | Transactional projection (keyed `${itemId}__${warehouseId}`) | Fast concurrency-safe balance read/write inside Firestore transactions; continuously reconciled against `stockMovements` |
| 13 | `accounts` | Admin update (no delete) | Chart of Accounts (system & custom accounts) |
| 14 | `journalEntries` | **Append-only immutable** | Balanced double-entry journals (`totalDebitPaise == totalCreditPaise > 0`); corrections strictly via reversal entry (`reversalOfId`) |
| 15 | `documentSequences` | Transactional monotonic increment | Keyed `${docType}__${financialYear}`; `lastNumber` increases monotonically on posting only (drafts stay unnumbered) |
| 16 | `idempotencyKeys` | **Create-once immutable** | Atomic replay guard: stores `key`, `opType`, `resultDocId`, `resultDocNumber`, `createdAt`, `createdByUid` |
| 17 | `businessAuditLogs` | **Append-only immutable** | Actor, action, entityType, entityId, summary, timestamp |
| 18 | `migrationManifests` | **Create-once immutable** | Non-production dry-run/import audit manifest tracking `sourceEnv`, `targetEnv`, `importedIds`, reconciliation checksums |

---

## 3. Repository & Transactional Architecture

```text
UI Components (src/components/business/*)
       │  (zero direct Firestore imports)
       ▼
Business Repository Interfaces (src/repositories/businessRepository.ts)
       ├── PreviewBusinessRepository (src/repositories/previewBusinessRepository.ts) → beatadda_preview_biz_*
       └── FirestoreBusinessRepository (src/repositories/firestoreBusinessRepository.ts) → Emulator only (live_disabled guard)
       │
       ▼
Pure Transaction Engine (src/utils/businessTransactions.ts)
       │  (all reads before writes, zero side effects inside retry callback)
       ▼
Pure Domain Engines (billing.ts, inventory.ts, accounting.ts, analytics.ts, lifecycle.ts)
```

### Critical Atomic Transaction Boundaries (All Reads Before Writes)

1. **`postSalesInvoiceTx`**:
   - **Reads:** `idempotencyKeys/{key}`, `documentSequences/invoice__{fy}`, `salesDocuments/{id}` (optional draft), `stockBalances/{itemId}__{whId}` for each tracked item.
   - **Idempotency check:** If `idempotencyKey` exists, return existing `resultDocId` & `resultDocNumber` immediately with **zero writes**.
   - **Stock guard:** Reject if `!allowNegativeStock` and `availableQty < qty` (zero partial writes).
   - **Writes:** Incremented sequence, posted invoice with snapshots, `stockMovements` (out), updated `stockBalances`, balanced `journalEntries` (AR / Sales / GST / Round-Off / COGS / Inventory), `idempotencyKeys`, `businessAuditLogs`.

2. **`postPaymentTx`**:
   - **Reads:** `idempotencyKeys/{key}`, `documentSequences/payment_{in|out}__{fy}`, target invoices/bills for every allocation.
   - **Validation:** Every allocation `> 0` and `<= doc.balancePaise`; sum of allocations `<= payment.amountPaise`; excess stored as `unallocatedAdvancePaise`.
   - **Writes:** Incremented sequence, immutable `payments` record, target doc `paidPaise` / `balancePaise` / `status` updates, balanced `journalEntries`, `idempotencyKeys`, `businessAuditLogs`.

3. **`postCreditNoteTx` / `postPurchaseBillTx` / `postStockAdjustmentTx` / `postStockTransferTx`**:
   - Same strict read-before-write, idempotency key, sequence allocation (where numbered), paired movement + `stockBalances` update, balanced journal, and audit log.

4. **`reverseJournalTx`**:
   - **Reads:** `idempotencyKeys/{key}`, `journalEntries/{originalId}`, `documentSequences/journal__{fy}`.
   - **Guard:** Rejects if `original.status === 'reversed'` or `original.sourceType === 'reversal'` (prevents double reversal).
   - **Writes:** Reversal journal with swapped Dr/Cr lines and `reversalOfId`, marks `idempotencyKeys` & `businessAuditLogs`. *(Note: On Firestore where `journalEntries` is strictly immutable `allow update: if false`, reversal linkage is resolved by querying `reversalOfId == originalId` — no update to the original immutable journal is required!)*

---

## 4. Document Lifecycle State Machine (`/src/utils/lifecycle.ts`)

| From Status | Allowed Next Statuses | Notes |
|-------------|----------------------|-------|
| `draft` | `draft`, `posted`, `converted`, `cancelled` | Unnumbered; fully editable before posting |
| `pending_approval` | `draft`, `posted`, `cancelled` | Reserved for approval workflows |
| `posted` | `partially_paid`, `paid`, `overdue`, `reversed` | **Immutable** totals/lines/snapshots; only payment projection updates allowed |
| `partially_paid` | `partially_paid`, `paid`, `overdue`, `reversed` | Only `paidPaise`, `balancePaise`, `status` update |
| `overdue` | `partially_paid`, `paid`, `reversed` | Only `paidPaise`, `balancePaise`, `status` update |
| `paid` | `reversed` | Terminal except controlled reversal |
| `converted` | *(terminal)* | Immutable once converted (e.g., quotation → invoice) |
| `cancelled` | *(terminal)* | Immutable audit record |
| `reversed` | *(terminal)* | Immutable audit record |

---

## 5. Required Composite Indexes (`/firestore.indexes.json`)

Added for bounded cursor pagination (`src/utils/pagination.ts`) without full-collection scans:
- `salesDocuments`: `(docType ASC, docDate DESC, __name__ ASC)` and `(partyId ASC, docDate DESC, __name__ ASC)` and `(status ASC, docDate DESC, __name__ ASC)`
- `purchaseDocuments`: `(docType ASC, docDate DESC, __name__ ASC)` and `(partyId ASC, docDate DESC, __name__ ASC)`
- `payments`: `(direction ASC, paymentDate DESC, __name__ ASC)` and `(partyId ASC, paymentDate DESC, __name__ ASC)`
- `stockMovements`: `(itemId ASC, warehouseId ASC, movementDate ASC, __name__ ASC)` and `(warehouseId ASC, movementDate DESC, __name__ ASC)`
- `journalEntries`: `(entryDate DESC, __name__ DESC)` and `(reversalOfId ASC, __name__ ASC)`
- `businessAuditLogs`: `(entityType ASC, createdAt DESC, __name__ DESC)`
