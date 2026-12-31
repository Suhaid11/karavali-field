# Karavali Field — Phase 5.2 Changelog

**Date:** 2026-12-28  
**Mode:** Release-Gate Verification, Hardening & Honest Readiness Reporting  
**Production Deployments / Writes:** **None**

---

## Code Changes
- **`src/utils/businessTransactions.ts`**
  - Added `'idempotency_conflict'` error code to `TransactionDomainError`.
  - Added dependency-free deterministic `computePayloadHash()` (dual 32-bit FNV-1a over canonical sorted JSON).
  - Added optional `payloadHash` to `IdempotencyRecord` and `assertIdempotencyMatch()`.
  - Enforced `opType` + `payloadHash` validation across all 9 posting functions (`postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postPaymentTx`, `postExpenseTx`, `postCashTransferTx`, `postStockAdjustmentTx`, `postStockTransferTx`).
  - Added `createdByUid` / `updatedByUid` metadata and `tx.update()`-when-existing for `stockBalances` and `salesDocuments` to comply with `firestore.rules` (`hasValidBizCreateMeta` / `hasValidBizUpdateMeta`).
- **`src/repositories/firestoreBusinessRepository.ts`**
  - Updated `createTxRunner().set()` to populate `createdByUid` and `updatedByUid` from transaction records when missing.
- **`src/utils/businessMigration.ts`**
  - Imported `computePayloadHash` from `./businessTransactions`.
  - Added adversarial checks: `unsupported_schema_version`, `invalid_sequence`, `missing_required_field`, `doc_balance_mismatch`, `payment_split_mismatch`, and account opening balance `invalid_paise_amount`.
  - Added per-collection `collectionChecksums` and aggregate `contentChecksum` to `MigrationManifest` (stripping volatile `updatedAtMs` from derived `stockBalances` hashing so checksums are time- and order-independent).
  - Exported `verifyMigrationManifestIntegrity(dataset, manifest)`.
- **`src/utils/businessTransactions.test.ts`**
  - Added Phase 5.2 tests for `idempotency_conflict` (changed payload and mismatched `opType` across invoice, purchase bill, payment), `stockBalances` `createdByUid`/`updatedByUid` preservation, and zero sequence consumption on failed transactions.
- **`src/utils/businessMigration.test.ts`**
  - Added Phase 5.2 adversarial validation test covering schema, sequence, required fields, balance splits, dangling refs, and accounting mismatches.
  - Added deterministic time-/order-independent checksum test, manifest tampering test, and reused-ID payload drift test.

## Documentation Reports Added (10 Deliverables)
1. `PHASE_5_2_AUDIT.md`
2. `PHASE_5_2_FIRESTORE_EMULATOR_REPORT.md`
3. `PHASE_5_2_TRANSACTION_INTEGRITY_REPORT.md`
4. `PHASE_5_2_BACKUP_RESTORE_REPORT.md`
5. `PHASE_5_2_MIGRATION_VALIDATION_REPORT.md`
6. `PHASE_5_2_SECURITY_REVIEW.md`
7. `PHASE_5_2_DEVICE_PILOT_MATRIX.md`
8. `PHASE_5_2_CA_REVIEW_PACKET.md`
9. `PHASE_5_2_RELEASE_READINESS.md`
10. `PHASE_5_2_CHANGELOG.md`

## Untouched / Preserved
- `firebase-applet-config.json` (`kinetic-surface-v4flp`) untouched.
- `firestore.rules` untouched (SHA-256 `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`).
- `firestore.indexes.json` untouched.
- All `beatadda_*` and `beatadda_preview_biz_*` `localStorage` keys, EN/KN/HI translations, branding, and Bengaluru-wide coverage preserved.
- No system packages (Java) installed; no new npm packages added; no paid services added.
