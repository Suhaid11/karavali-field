# Karavali Field — Phase 5.6 Trusted Posting API Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/server/trustedPostingService.ts`, `src/server/trustedApp.ts`, `server.ts`, `src/utils/trustedApiClient.ts`

---

## 1. Endpoint Surface & Hardening Controls

| Endpoint | Method | Purpose | Fail-Closed Default |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Reports verified server environment & `trustedPostingCommitEnabled` boolean | `200 OK` (`trustedPostingCommitEnabled: false`) |
| `/api/business/trusted-post/validate` | `POST` | Zero-write server-side GST/discount/tamper preflight check | `200` / `400` |
| `/api/business/trusted-post/commit` | `POST` | Authoritative atomic commit for 12 allowlisted operations | **`503 TRUSTED_POSTING_UNAVAILABLE`** |
| `/api/business/salesman/*` (5 routes) | `GET` | Scoped safe DTO read APIs for Salesman mobile screens | **`503 TRUSTED_POSTING_UNAVAILABLE`** |

### Server Hardening Middleware (`src/server/trustedApp.ts`)
- `app.disable('x-powered-by')` + security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`).
- Strict `Content-Type: application/json` enforcement on `POST /api/business/*` (returns `415 UNSUPPORTED_MEDIA_TYPE`).
- Body size limit (`1mb` → `413 PAYLOAD_TOO_LARGE`) and malformed JSON guard (`400 INVALID_JSON`).
- Origin guard (blocks untrusted cross-origin browser requests with `403 ORIGIN_NOT_ALLOWED`; never sets wildcard `*` on authenticated endpoints).
- In-memory per-IP rate limiter (`120 req/min` default → `429 RATE_LIMITED`) and `15s` request timeout (`504 REQUEST_TIMEOUT`).
- Structured safe audit log callback (`onSafeAuditLog`) recording method, path, status, operation, `actorUid`, `actorRole`, and duration — never logging Bearer tokens, Authorization headers, or item purchase costs.

---

## 2. Explicit 12-Operation Allowlist (Zero Arbitrary Collection Writes)

`POST /api/business/trusted-post/commit` accepts **ONLY** `{ operation, idempotencyKey, payload }` where `operation` is in:
1. `opening_stock`
2. `sales_invoice` (supports atomic optional `initialPayments` Cash/UPI/Bank split inside the SAME transaction)
3. `purchase_bill`
4. `credit_note`
5. `debit_note`
6. `payment`
7. `expense`
8. `cash_transfer`
9. `stock_adjustment`
10. `stock_allocation`
11. `unsold_stock_return`
12. `journal_reversal`

Any unknown operation or attempt to pass raw collection/document paths is rejected with HTTP `400 OPERATION_NOT_ALLOWED`.

---

## 3. Server-Side Tamper Defenses Verified in Automated Tests

| Attack Vector Tested | Server Enforcement | HTTP Status / Code |
| --- | --- | --- |
| Salesman overrides unit price (`1 paise` vs authoritative `15000 paise`) | Server loads `items/{itemId}` and rejects mismatch | `422 PRICE_TAMPER_BLOCKED` |
| Salesman applies `20%` discount exceeding `maxSalesmanDiscountPct` (`5%`) | `validateSalesmanDiscountLimit()` | `422 DISCOUNT_POLICY_VIOLATION` |
| Client supplies fake `claimedGrandTotalPaise` (`100` vs `78800`) | Server recalculates via `calculateDocumentTotals()` | `422 TAMPER_DETECTED` |
| Salesman spoofs `salesmanUid: 'uid_salesman_b'` in invoice body | Server ignores body field; derives `actor.uid` strictly from token | Attributed to `uid_salesman_a` |
| Salesman bills from Main Warehouse or Salesman B's warehouse | Server enforces `wh_sm_<actor.uid>` | `403 WAREHOUSE_OWNERSHIP_VIOLATION` |
| Salesman bills shop outside assigned routes | Server verifies route/shop ownership | `403 SHOP_NOT_PERMITTED` |
| Idempotent replay with identical `idempotencyKey` + payload | Returns existing doc cleanly, zero duplicates | `200` (`idempotentReplay: true`) |
| Reused `idempotencyKey` with mutated payload | `assertIdempotencyMatch()` rejects conflict | `409 IDEMPOTENCY_CONFLICT` |
| Over-return credit note beyond remaining invoiced qty | Server sums prior credit notes via `computePriorReturnedQtyByItem()` | `422 OVER_RETURN_BLOCKED` |
| Double reversal of same journal entry | Deterministic `idempotencyKeys/rev_<jeId>` lock | `409 ALREADY_REVERSED` |
