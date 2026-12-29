# Karavali Field — Phase 5.3 Trust Boundary Review (`PHASE_5_3_TRUST_BOUNDARY_REVIEW.md`)

**Explicit Assessment:** Current architecture is suitable for **Preview, Emulator, and tightly-trusted internal pilot testing ONLY**. It must **NOT** be represented as tamper-proof statutory accounting.

## 1. What Firestore Rules Enforce Today
- Authenticated role gating (`isAdmin()`), actor UID binding, timestamp presence, `schemaVersion` checks, non-negative integer header invariants, document status transition guards, payment-projection-only updates, and append-only protections on `stockMovements`, `journalEntries`, and `businessAuditLogs`.
- Salesmen cannot read or mutate Business accounting collections.

## 2. Structural Client-Side Trust Boundary Limitations
Because posting transactions currently execute from the browser client SDK (no trusted backend Cloud Functions / server authority deployed in this free-tier phase):
1. **Unbounded journal line arrays:** Firestore Security Rules cannot safely loop over unbounded arrays to independently verify every line item's debit/credit sum, tax split, account classification, or HSN/GST computation against the header totals. A compromised Admin client could submit inconsistent line arrays alongside balanced-looking header fields.
2. **Cross-document business invariants:** Client-side `post*Tx` enforces stock oversell checks, moving weighted average costing, idempotency hashes, and sequential document numbering. A rogue Admin client bypassing the app UI could write arbitrary valid-schema documents directly to Firestore unless constrained by a trusted server endpoint.
3. **Preview UI vs direct transactional calls:** Nested Business sub-views currently save state diffs via `commitDatasetChange()`, while the 10 atomic `post*` / `reverseJournal` methods remain ready for direct callers and Emulator integration tests.

## 3. Required Mitigation Before Statutory / Multi-Tenant Production Use
Move all authoritative accounting posting (`postSalesInvoice`, `postPurchaseBill`, `postCreditNote`, `postDebitNote`, `postPayment`, `postExpense`, `postCashTransfer`, `postStockAdjustment`, `postStockTransfer`, `reverseJournal`) behind a trusted server-side authority (e.g., authenticated backend API / Cloud Functions with Admin SDK) and make accounting ledger collections read-only to client SDKs.
