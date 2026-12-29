# ADR — Trusted Accounting Posting Authority (Phase 5.4)

**Status:** PROPOSED (NOT IMPLEMENTED, NOT DEPLOYED)  
**Date:** 2026-12-29  
**Context:** Karavali Field Business Suite — double-entry accounting, GST billing, inventory valuation, sequential numbering, and immutable audit trail.

## 1. Problem Statement
Currently, all Business Suite posting transactions (`postSalesInvoice`, `postPurchaseBill`, `postCreditNote`, `postDebitNote`, `postPayment`, `postExpense`, `postCashTransfer`, `postStockAdjustment`, `postStockTransfer`, `reverseJournal`) execute directly in the browser using client-side Firebase SDK `runTransaction()`. While `firestore.rules` restricts writes to authenticated admin accounts, a compromised or buggy admin browser session could theoretically write inconsistent journal lines, manipulated stock balances, non-sequential invoice numbers, or altered audit logs.

## 2. Current Server Baseline (`server.ts`, 74 lines)
- Express static/Vite server exposing `/api/health` with hardened HTTP headers (`x-powered-by` disabled, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).
- **Contains NO Firebase Admin SDK, NO ID token verification, NO auth/role middleware, and NO database persistence.**

## 3. Options Evaluated
| Dimension | Option A: Current Client-Admin Direct Writes | Option B: Extend Existing `server.ts` Express Server | Option C: Dedicated Cloud Functions / API Service |
|---|---|---|---|
| Trust Boundary | Client browser (weakest; admin session holds full write power) | Server-authoritative (strong; Admin SDK verifies ID token + disabled status + role) | Server-authoritative (strong; managed serverless scaling & isolation) |
| Ledger Rule Posture | Admin clients must have write access to ledger collections | `journalEntries`, `stockMovements`, `stockBalances`, `documentSequences`, `businessAuditLogs`, `idempotencyKeys` become **client read-only** | Same client read-only posture as Option B |
| Cost / Infrastructure | Zero new infra | Zero new service if hosted on same Node container; needs service-account / ADC credentials | Paid/new Cloud Functions or Cloud Run deployment + CI/CD |
| Operational Complexity | Lowest | Low–Medium (single repo; requires careful auth middleware, rate limiting, CORS, and secret handling) | Medium–High (cold starts, separate deploy pipeline, IAM bindings) |
| Offline UX | Client drafts & retries directly | Online-only for authoritative posting; client keeps drafts offline until synced | Same as Option B |
| Current Readiness | Drafts/master data only; live writes **`live_disabled`** | **Not implemented** | **Not implemented** |

## 4. Recommendation
Adopt **Option B or Option C** as a **post-pilot hardening milestone** *before* enabling high-volume multi-user production accounting writes on `karavali-feild`:
1. Verify Firebase ID tokens (`admin.auth().verifyIdToken`), active/non-disabled status, and `admin` role server-side on every posting endpoint.
2. Execute the existing pure posting planners inside Admin SDK `db.runTransaction()` with deterministic idempotency keys and server-generated timestamps.
3. Flip official ledger, sequence, stock-balance, and audit-log collections in `firestore.rules` to **client read-only** (while preserving client `draft` creation where appropriate).
4. **Keep Option A strictly restricted and `live_disabled`** until dynamic Emulator tests pass and external CA review is completed.

## 5. Non-Goals in Phase 5.4
No Cloud Functions, Cloud Run services, Admin SDK dependencies, API routes, or paid services were added or deployed in Phase 5.4.
