# Karavali Field — Phase 5.2 Transaction Integrity Report

**Date:** 2026-12-28  
**In-Memory Serialized Transaction Tests (`npm run test:unit`):** **`PASS` (92/92 total tests)**  
**Real Firestore Emulator Transaction Integration Tests:** **`BLOCKED (NO_JAVA)`**

> **Honest Scope Notice:** All passing results below come from `InMemoryTxStore` deterministic unit tests (deep-cloned reads/writes, strict read-before-write enforcement, serialized contention queue, forced conflict retry loop). Real Firestore Emulator multi-client transaction contention testing remains **`BLOCKED (NO_JAVA)`**.

---

## 1. Defects Fixed in Phase 5.2

1. **Idempotency key conflict protection (`idempotency_conflict`):**
   - Added dependency-free deterministic `computePayloadHash()` (dual 32-bit FNV-1a over canonical sorted JSON) and `assertIdempotencyMatch()`.
   - Wired across all 9 posting functions in `src/utils/businessTransactions.ts`: `postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postPaymentTx`, `postExpenseTx`, `postCashTransferTx`, `postStockAdjustmentTx`, and `postStockTransferTx`.
   - Reusing an existing `idempotencyKey` with a different `opType` or altered payload now throws `TransactionDomainError('idempotency_conflict')` instead of silently returning the old document.
2. **Firestore rules-compatible metadata & update semantics:**
   - Updated `createTxRunner().set()` in `src/repositories/firestoreBusinessRepository.ts` to populate `createdByUid`/`updatedByUid`.
   - Updated `postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postStockAdjustmentTx`, and `postStockTransferTx` to write `createdByUid`+`updatedByUid` on create and use `tx.update()` on existing `stockBalances`/`salesDocuments` so `createdAt` and original `createdByUid` are never clobbered.

---

## 2. Verified In-Memory Transaction Test Matrix

| Scenario | Test File | Result |
|---|---|---|
| Concurrent final-unit stock sales allow only 1 winner (no oversell) | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Multi-line same-item oversell inside a single invoice blocked | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Idempotency retry + 2 forced conflict retries produce 1 doc, 1 seq, 1 movement, 1 journal | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Simultaneous FY invoice numbering assigns strictly unique sequential numbers (`0001`–`0005`) | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Duplicate supplier bill guard & `stockAlreadyReceived` prevent double counting | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Full 21-scenario accounting & inventory cycle reconciles TB, P&L, BS, Cash Flow & stock ledger | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Reusing `idempotencyKey` with changed payload or different `opType` throws `idempotency_conflict` (invoice, purchase, payment) | `businessTransactions.test.ts` | **PASS (in-memory)** |
| `stockBalances` preserves original `createdByUid`, updates `updatedByUid`, and failed tx consumes zero sequence numbers | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Lifecycle state guard & environment isolation (`kinetic-surface-v4flp` & live writes blocked) | `businessTransactions.test.ts` | **PASS (in-memory)** |
| Real Firestore Emulator transaction retry & rules enforcement | _Not run_ | **`BLOCKED (NO_JAVA)`** |
