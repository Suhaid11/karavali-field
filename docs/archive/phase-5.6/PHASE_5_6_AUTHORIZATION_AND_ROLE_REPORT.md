# Karavali Field — Phase 5.6 Authorization & Role Report

**Date:** 29 December 2026 (IST)  
**Primary Module:** `src/server/authMiddleware.ts`

---

## 1. Identity & Token Verification Pipeline

Every authenticated Business API endpoint executes three middleware gates in strict order:
1. `requireTrustedBackendEnabled` — fails closed with HTTP `503` outside verified local `demo-karavali-feild` Emulator mode.
2. `requireFirebaseIdentity` — extracts `Authorization: Bearer <idToken>` (never logs token or header), invokes `verifyIdToken(token, checkRevoked = true)`, and rejects missing (`401 AUTH_TOKEN_MISSING`), malformed (`401 AUTH_TOKEN_MALFORMED`), invalid (`401 AUTH_TOKEN_INVALID`), expired (`401 AUTH_TOKEN_EXPIRED`), revoked (`401 AUTH_TOKEN_REVOKED`), or disabled (`401 AUTH_USER_DISABLED`) tokens.
3. `requireActiveKaravaliUser` — resolves `users/{uid}` and `admins/{uid}` from the authoritative store strictly using `decoded.uid` (NEVER trusting client body/query `uid` or `role`).

---

## 2. Fail-Closed Role Consistency Rules

| Condition | HTTP Status | Error Code |
| --- | --- | --- |
| No `users/{uid}` and no `admins/{uid}` profile | `403` | `USER_NOT_FOUND` |
| `users/{uid}.active === false` or `status` in `['pending', 'disabled', 'suspended']` or `role === 'pending'` | `403` | `USER_INACTIVE_OR_PENDING` |
| Custom claim `token.role` disagrees with authoritative Firestore role (`admin` vs `salesman`) | `403` | `ROLE_CONFLICT` |
| Contradictory records (`admins/{uid}` exists AND `users/{uid}.role === 'salesman'`) | `403` | `ROLE_CONFLICT` |
| Unrecognized custom claim role | `403` | `ROLE_CONFLICT` |
| Valid actor attempting operation outside their role matrix | `403` | `ROLE_FORBIDDEN` |

---

## 3. Role-to-Operation Authorization Matrix

| Operation / Endpoint | Admin | Active Salesman | Pending / Inactive / Unauth |
| --- | --- | --- | --- |
| `opening_stock` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `purchase_bill` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `debit_note` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `stock_allocation` (Main → Salesman) | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `stock_adjustment` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `expense` / `other_income` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `cash_transfer` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `journal_reversal` | Allowed | **DENIED (403)** | **DENIED (401/403)** |
| `sales_invoice` | Allowed (any warehouse) | Allowed **ONLY** from own `wh_sm_<uid>`, permitted shop/route, server price, ≤ discount cap | **DENIED (401/403)** |
| `credit_note` | Allowed | Allowed **ONLY** against own posted invoice; over-return blocked | **DENIED (401/403)** |
| `payment` | Allowed (`in` / `out`) | Allowed **ONLY** `direction: 'in'` allocated to own posted invoice | **DENIED (401/403)** |
| `unsold_stock_return` | Allowed (any salesman wh → main) | Allowed **ONLY** from own `wh_sm_<uid>` → Main Warehouse | **DENIED (401/403)** |
| `GET /api/business/salesman/*` (5 endpoints) | Allowed | Allowed **STRICTLY** for own derived `uid`; spoofing `?salesmanUid=` returns **403** | **DENIED (401/403)** |

---

## 4. Hardcoded Email Elimination Audit

`grep -rn "mohdsuhaid5786" src/ server.ts firestore.rules firestore.rules.test.mjs scripts/ tests/` returns **0 matches**. No canonical production email is hardcoded in source code, security rules, or tests.
