# Karavali Field — Phase 5.5 Trusted Server-Side Posting Authority Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/trustedPostingValidator.ts`, `server.ts` (`/api/business/trusted-post/validate`, `/api/business/trusted-post/commit`, `/api/health`)

---

## 1. Architectural Assessment & Decision

As established in Phase 5.4 (`PHASE_5_4_TRUSTED_POSTING_AUTHORITY_ADR.md`) and expanded in Phase 5.5 with Salesman mobile GST billing, **client-side posting alone is NOT an authoritative trust boundary** for multi-user financial writes:
- A compromised client could submit tampered line totals, understated GST, unapproved salesman discounts exceeding `maxSalesmanDiscountPct`, or forged stock availability.
- Under current `firestore.rules`, all 18 Business Suite collections remain strictly `isAdmin()` until a verified server-side posting authority (Express/Cloud Functions with Firebase Admin SDK + verified Firebase Auth ID tokens) mediates Salesman invoice/payment/return commits atomically.

---

## 2. Phase 5.5 Implementation in `src/utils/trustedPostingValidator.ts` & `server.ts`

### A. Authoritative Validation & Tamper Detection (`POST /api/business/trusted-post/validate`)
Implemented as a **zero-write, pure authoritative validation endpoint** backed by `validateAndRecalculateInvoicePayload()`:
1. Rejects empty lines, invalid quantities (`<= 0`), negative prices, invalid GST rates, and negative discounts.
2. Enforces `validateSalesmanDiscountLimit()` when `actorRole === 'salesman'` against `maxSalesmanDiscountPct` (blocks unauthorized discounts while allowing Admin overrides).
3. Enforces warehouse stock sufficiency against `warehouseStockByItem[line.itemId]` when `allowNegativeStock === false` and `line.trackStock === true`.
4. **Authoritatively recalculates** `subtotalPaise`, `lineDiscountPaise`, `invoiceDiscountPaise`, `taxableTotalPaise`, `cgstTotalPaise`, `sgstTotalPaise`, `igstTotalPaise`, `taxTotalPaise`, `roundOffPaise`, and `grandTotalPaise` on the server using `calculateDocumentTotals()`.
5. **Detects client tampering:** If `claimedGrandTotalPaise` or `claimedTaxTotalPaise` differs from server-recalculated totals, returns HTTP `422` (`TAMPER_OR_POLICY_VIOLATION`) with exact mismatch diagnostics.

#### Observed Live Endpoint Verification (`http://localhost:3000`)
- **Empty payload (`{}`):** Returned HTTP `400` → `{"ok":false,"code":"VALIDATION_ERROR","errors":["At least one invoice line is required."],"recalculated":null}`
- **Valid payload (`2 x ₹250`, 10% salesman discount <= 15%, 5% intra-state GST, claimed `47300` paise):** Returned HTTP `200` → `{"ok":true,"recalculated":{...,"subtotalPaise":50000,"lineDiscountPaise":5000,"taxableTotalPaise":45000,"cgstTotalPaise":1125,"sgstTotalPaise":1125,"roundOffPaise":50,"grandTotalPaise":47300}}`
- **Tampered payload (`claimedGrandTotalPaise: 10000` instead of `47300`):** Returned HTTP `422` → `{"ok":false,"code":"TAMPER_OR_POLICY_VIOLATION","errors":["Client total mismatch: claimed 10000 paise, authoritative server total is 47300 paise."],...}`

### B. Fail-Closed Cloud Commit Endpoint (`POST /api/business/trusted-post/commit`)
- Intentionally **fail-closed** — returns HTTP **`503 Service Unavailable`** with:
  ```json
  {
    "ok": false,
    "code": "TRUSTED_POSTING_UNAVAILABLE",
    "message": "Trusted server-side Cloud Firestore commit is intentionally disabled (fail-closed) until Firebase Auth ID token verification, Admin SDK credentials, and Emulator integration tests are verified."
  }
  ```
- `/api/health` explicitly reports `"trustedPostingCommitEnabled": false` and `"trustedPostingStatus": "fail_closed_pending_admin_sdk_and_emulator_verification"`.

---

## 3. Prerequisites to Enable Trusted Cloud Commits (Post-Phase 5.5)

1. Provision Firebase Admin SDK service credentials in the trusted backend deployment environment (never in client code or repo).
2. Verify incoming `Authorization: Bearer <Firebase ID Token>` via `admin.auth().verifyIdToken()` and check custom claim / `users/{uid}.role` + warehouse ownership (`wh_sm_<uid>`) server-side.
3. Execute `postSalesInvoiceTx` / `postCreditNoteTx` / `postPaymentTx` / `postStockTransferTx` inside an Admin SDK Firestore `runTransaction()` after `validateAndRecalculateInvoicePayload()` succeeds.
4. Pass end-to-end Firebase Emulator integration tests against `demo-karavali-feild` (requires JDK 21+).
