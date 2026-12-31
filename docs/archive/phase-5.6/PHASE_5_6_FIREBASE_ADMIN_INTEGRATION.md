# Karavali Field — Phase 5.6 Firebase Admin SDK Integration Report

**Date:** 29 December 2026 (IST)  
**Package Added:** `firebase-admin@14.7.0` (`Apache-2.0`, `engines.node >= 22`)  
**Primary Module:** `src/server/firebaseAdmin.ts`

---

## 1. Architecture & Strict Server-Only Isolation

- `firebase-admin` is imported **exclusively** inside server-only modules (`src/server/firebaseAdmin.ts`, `tests/emulator/*`).
- Zero frontend components (`src/components/*`, `src/repositories/*`, `src/utils/trustedApiClient.ts`, `src/App.tsx`) import `firebase-admin` or any file under `src/server/`.
- Client bundle verification after `vite build`: `grep -rn "firebase-admin" dist/assets/*.js` returns **0 matches** (confirmed cleanly after comment scrub).

---

## 2. Fail-Closed Environment Guard (`evaluateTrustedServerEnv`)

`getTrustedAdminApp()` refuses to initialize and Express routes return **HTTP 503 (`TRUSTED_POSTING_UNAVAILABLE`)** unless ALL five conditions hold simultaneously:

1. `KARAVALI_TRUSTED_POST_MODE === 'emulator'` (disabled by default in dev and production).
2. Resolved project ID is **strictly** `demo-karavali-feild`:
   - `karavali-feild` → `PRODUCTION_PROJECT_BLOCKED`
   - `kinetic-surface-v4flp` → `FORBIDDEN_PROJECT_BLOCKED`
   - Any other project ID → `PROJECT_NOT_ALLOWED`
3. `GOOGLE_APPLICATION_CREDENTIALS` is **NOT** set (`PRODUCTION_CREDENTIALS_BLOCKED` if present).
4. `FIRESTORE_EMULATOR_HOST` matches `^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$` with port `1024..65535` and NO `http://` prefix (`INVALID_FIRESTORE_EMULATOR_HOST` otherwise).
5. `FIREBASE_AUTH_EMULATOR_HOST` matches `^(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})$` with port `1024..65535` and NO `http://` prefix (`INVALID_AUTH_EMULATOR_HOST` otherwise).

---

## 3. Shared Domain Reuse via `createAdminFirestoreTxRunner`

To prevent logic divergence between client/domain tests and trusted server execution:
- `createAdminFirestoreTxRunner(db)` wraps `firebase-admin/firestore`'s `db.runTransaction(...)` behind the exact `TxRunner` / `TxAdapter` interface in `src/utils/businessTransactions.ts`.
- All 11 pure transactional functions (`postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postPaymentTx`, `postExpenseTx`, `postCashTransferTx`, `postStockAdjustmentTx`, `postOpeningStockTx`, `postStockTransferTx`, `reverseJournalTx`) execute unchanged inside real Firestore Admin transactions with read-before-write discipline and `stripUndefinedDeep()` sanitization.
- Graceful shutdown hook (`shutdownTrustedAdminApp()`) deletes the singleton Admin app cleanly on `SIGTERM` / `SIGINT` in `server.ts`.

---

## 4. Live Server Verification (Default Dev Container — Port 3000)

Verified against restarted live server (`http://127.0.0.1:3000`):
- `GET /api/health` → `200 OK`: `trustedPostingCommitEnabled: false`, `trustedPostingMode: "disabled"`, `trustedPostingProjectId: null`, `trustedPostingStatus: "fail_closed:mode_not_enabled"`.
- `POST /api/business/trusted-post/commit` → `503 Service Unavailable` (`TRUSTED_POSTING_UNAVAILABLE`, `reasonCode: "MODE_NOT_ENABLED"`).
- `GET /api/business/salesman/catalog` → `503 Service Unavailable` (`TRUSTED_POSTING_UNAVAILABLE`, `reasonCode: "MODE_NOT_ENABLED"`).
