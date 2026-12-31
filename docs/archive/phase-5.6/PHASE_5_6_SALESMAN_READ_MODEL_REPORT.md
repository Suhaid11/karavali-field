# Phase 5.6 — Salesman Scoped Read Model Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Implementation Files:**
- Server read service: `/src/server/salesmanReadService.ts`
- Express routing & hardening: `/src/server/trustedApp.ts`
- Browser-safe client wrapper: `/src/utils/trustedApiClient.ts`
- Salesman UI integration: `/src/components/SalesmanDistributorView.tsx`

---

## 1. Objective & Security Principle

Because Firestore client rules deny Salesman reads on raw accounting, inventory valuation, supplier, and multi-salesman collections, Phase 5.6 introduces a **strictly scoped server-side Salesman Read API**. Every endpoint:
1. Authenticates the caller via `requireActiveKaravaliUser()` (Firebase ID token verified with revocation check `verifyIdToken(token, true)`).
2. Enforces `requireKaravaliRole(['salesman', 'admin'])`.
3. Derives `salesmanUid` **exclusively from the verified token UID** for salesman callers.
4. Actively **rejects `?salesmanUid=` query-parameter spoofing** with HTTP **`403 FORBIDDEN`** if a salesman passes any `salesmanUid` other than their own UID (Admin callers may pass `?salesmanUid=<targetUid>` to inspect a specific salesman's view).
5. Emits **explicitly projected safe DTOs** via allowlisted field mappers so sensitive business fields can never leak.

---

## 2. Scoped Salesman Read Endpoints (5/5 Implemented)

| Endpoint | Query Params | Safe DTO Projection | Sensitive Fields Stripped / Never Returned |
|---|---|---|---|
| `GET /api/business/salesman/catalog` | `limit` (default `100`, max `200`), `cursor`, `search` | `id`, `sku`, `name`, `category`, `hsnCode`, `unit`, `gstRatePct`, `mrpPaise`, `sellingPricePaise`, `isActive` | `purchaseCostPaise`, `defaultPurchasePricePaise`, `avgUnitCostPaise`, `totalValuePaise`, supplier links, margin data |
| `GET /api/business/salesman/my-stock` | `limit` (max `200`) | `warehouseId` (`salesman:<uid>`), `productId`, `sku`, `productName`, `unit`, `qtyOnHand`, `sellingPricePaise`, `mrpPaise`, `gstRatePct` | `avgUnitCostPaise`, `totalValuePaise`, `unitCostPaise`, `valueDeltaPaise`, Central Godown balances, other salesmen's van stock |
| `GET /api/business/salesman/my-sales` | `dateFrom`, `dateTo`, `limit` (default `50`, max `100`), `cursor` | `id`, `docNumber`, `docType`, `docDate`, `partyId`, `partyName`, `shopId`, `status`, `paymentStatus`, `taxablePaise`, `gstPaise`, `grandTotalPaise`, `paidPaise`, `balanceDuePaise`, `lines` (qty, selling rate, GST, line total) | `cogsPaise`, `unitCostPaise`, `grossMarginPaise`, other salesmen's invoices, `journalEntries`, `purchaseDocuments` |
| `GET /api/business/salesman/shop-history` | `shopId` (required), `limit` (default `25`, max `100`) | Verifies shop belongs to caller's assigned routes/beats (else `403 FORBIDDEN`); returns bounded recent sales & receipt history for that shop only | Cross-route shops, cost/margin fields, supplier data, general ledger journals |
| `GET /api/business/salesman/daily-summary` | `date` (`YYYY-MM-DD`, defaults to today IST) | `salesmanUid`, `date`, `invoiceCount`, `totalBilledPaise`, `cashCollectedPaise`, `upiCollectedPaise`, `bankCollectedPaise`, `creditOutstandingPaise`, `vanSkuCount`, `vanTotalUnits` | `cogsPaise`, `grossProfitPaise`, `totalValuePaise`, company-wide totals, other salesmen's metrics |

---

## 3. Data Isolation & Anti-Leakage Guarantees

- **Zero Cost / Margin Leakage:** Recursive DTO key assertions in `src/utils/businessPhase56.test.ts` verify that none of the forbidden keys (`purchaseCostPaise`, `avgUnitCostPaise`, `totalValuePaise`, `unitCostPaise`, `valueDeltaPaise`, `cogsPaise`, `purchaseDocuments`, `journalEntries`) appear anywhere in any serialized response from all 5 endpoints.
- **Cross-Salesman Spoofing Defense:**
  - Salesman A calling `/api/business/salesman/my-stock?salesmanUid=<salesmanB>` → **`403 FORBIDDEN`** (`SALESMAN_SCOPE_VIOLATION`).
  - Salesman A calling `/api/business/salesman/my-sales?salesmanUid=<salesmanB>` → **`403 FORBIDDEN`**.
  - Salesman A calling `/api/business/salesman/shop-history?shopId=<unassignedShop>` → **`403 FORBIDDEN`**.
- **Bounded Queries & Caching Hygiene:**
  - Every list endpoint enforces hard upper bounds (`limit <= 200` for catalog/stock, `limit <= 100` for sales/shop-history) and returns `nextCursor` / `hasMore` pagination metadata.
  - All `/api/business/*` responses set `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache`, and `X-Content-Type-Options: nosniff`.

---

## 4. Client Integration (`SalesmanDistributorView.tsx` & `trustedApiClient.ts`)

- **`src/utils/trustedApiClient.ts`:** Pure browser-safe `fetch` client with zero `firebase-admin` or Node server imports. Attaches `Authorization: Bearer <idToken>` and parses structured error responses (`reasonCode`, `code`, `message`).
- **`src/components/SalesmanDistributorView.tsx`:**
  - In **Preview Mode**, continues operating smoothly against local preview state (`beatadda_preview_biz_*`) without disrupting existing workflows.
  - In **Firebase Mode**, probes `/api/business/salesman/catalog` on mount and surfaces a clear fail-closed banner when the trusted server is unavailable (`503 TRUSTED_POSTING_UNAVAILABLE`) instead of silently falling back to unprivileged Firestore reads.
  - Adds explicit **`partialRecovery` state and amber recovery banner ("Retry Pending Payment")** so that if a split Cash/UPI payment ever fails after an invoice commits in any non-bundled flow, the salesman can retry only the pending payment leg with its preserved idempotency key rather than double-billing the shop.

---

## 5. Verification Status

| Verification Test | Layer | Result |
|---|---|---|
| All 5 Salesman Read DTOs (zero sensitive field leakage) | `businessPhase56.test.ts` (Express + Auth Middleware + Read Service) | **PASS** |
| `?salesmanUid=` spoofing rejection (`403`) | `businessPhase56.test.ts` | **PASS** |
| Unassigned shop history rejection (`403`) | `businessPhase56.test.ts` | **PASS** |
| Fail-closed `503` when server mode disabled (`GET /api/business/salesman/catalog` on live port 3000) | Live Express server probe | **PASS (`503 TRUSTED_POSTING_UNAVAILABLE`)** |
| Real Firebase Auth Emulator token → Salesman Read API auth boundary | `npm run test:auth-emulator` | **PASS** |
| Real Firestore Emulator backing queries for all 5 endpoints | `tests/emulator/trusted.server.e2e.test.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** |
