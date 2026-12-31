# Phase 5.6 — Firestore Security Rules Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Target File:** `/firestore.rules` (LOCAL ONLY — **NOT DEPLOYED**)  
**Test Suite File:** `/firestore.rules.test.mjs`  
**SHA-256 (`/firestore.rules`):** `bbd8b8880263c0c2dc3942e9bea8856d8edd7de980fd1bff148a5add1a8f121b`  
**Production Safety Status:** `live_disabled` — Zero `firebase deploy` executed; production `karavali-feild` untouched.

---

## 1. Summary of Phase 5.6 Hardening Changes

Phase 5.6 closes the remaining Phase 5.5 Firestore rules gaps so that no browser client — **not even an authenticated Admin** — can directly tamper with posted accounting, ledger, sequence, idempotency, or stock-balance collections. All authoritative posting writes must traverse the trusted server Admin SDK (which bypasses client rules after server-side auth, RBAC, and domain verification).

### 1.1 Hardcoded Personal Admin Email Removed
- **Before (Phase 5.5):** `isAdmin()` contained a hardcoded personal email fallback.
- **After (Phase 5.6):**
  ```
  function isAdmin() {
    return isSignedIn() && (
      request.auth.token.role == 'admin' ||
      exists(/databases/$(database)/documents/admins/$(request.auth.uid))
    );
  }
  ```
- **Codebase Verification:** `grep -rn "mohdsuhaid5786"` across `src/`, `server.ts`, `firestore.rules`, `firestore.rules.test.mjs`, `scripts/`, and `tests/` returns **0 matches**.

### 1.2 Direct Client Writes Denied on All 10 Server-Only Collections (Admin & Salesman)
For BOTH Admin and Salesman client SDKs, `allow create, update, delete: if false;` is now enforced on:
1. `payments`
2. `expenses`
3. `cashBankTransfers`
4. `stockMovements`
5. `stockBalances`
6. `journalEntries`
7. `documentSequences`
8. `idempotencyKeys`
9. `businessAuditLogs`
10. `migrationManifests`

Read access remains restricted:
- **Admin:** `allow read: if isAdmin();` on all 10 collections above.
- **Salesman:** `allow read: if false;` on all accounting, ledger, cost, audit, sequence, idempotency, and supplier collections (salesman mobile screens read only through scoped safe-DTO server endpoints `/api/business/salesman/*`).

### 1.3 Draft-Only Client Writes on `salesDocuments` & `purchaseDocuments`
Direct client writes on `salesDocuments` and `purchaseDocuments` are narrowed strictly to **Admin drafts only**:
- `allow create`: requires `isAdmin()`, `request.resource.data.status == 'draft'`, `request.resource.data.docNumber == ''`, and `request.resource.data.paidPaise == 0`.
- `allow update`: requires `isAdmin()`, existing `resource.data.status == 'draft'`, updated `request.resource.data.status == 'draft'`, `request.resource.data.docNumber == ''`, and `request.resource.data.paidPaise == 0`.
- `allow delete`: requires `isAdmin()` and `resource.data.status == 'draft'` (posted/converted/cancelled documents cannot be deleted by clients).
- **Direct client promotion (`draft -> posted` or `draft -> converted`) is denied**; conversion to a posted invoice occurs exclusively inside the server-side `postSalesInvoiceTx()` transaction.
- **Salesman direct writes to `salesDocuments` / `purchaseDocuments`:** `false` (denied).

### 1.4 Preserved Field Operations Collections
Existing mobile beat/field operational rules (`users`, `admins`, `shops`, `routes`, `visits`, `sales`, `dailyCloseouts`, `changeLogs`, `products`, `warehouses`, `parties`, `accounts`, `businessProfile`, `businessSettings`) remain intact for the existing Field Beat workflows, with admin-only control over master/financial configuration documents and no privilege escalation paths.

---

## 2. Rules Validation & Verification Status

| Check | Command | Observed Result |
|---|---|---|
| Static Rules Lint | `npm run rules:lint` (`eslint firestore.rules`) | **PASS (0 errors)** |
| SHA-256 Digest | `sha256sum firestore.rules` | `bbd8b8880263c0c2dc3942e9bea8856d8edd7de980fd1bff148a5add1a8f121b` |
| Rules Test Suite Syntax | `node --check firestore.rules.test.mjs` | **PASS** |
| Hardcoded Email Check | `grep -rn "mohdsuhaid5786" firestore.rules firestore.rules.test.mjs` | **0 matches (PASS)** |
| Live Firestore Rules Emulator Execution | `node scripts/run-emulator-suite.mjs` | **`BLOCKED (NO_JAVA — requires JDK 25+)`** |
| Production Deployment | `firebase deploy --only firestore:rules` | **NOT EXECUTED (FORBIDDEN BY PHASE 5.6 SAFETY RULES)** |

---

## 3. Updated Rules Test Matrix (`firestore.rules.test.mjs`)

`firestore.rules.test.mjs` was updated in Phase 5.6 to:
1. Replace any hardcoded personal email fixtures with `admin.test@karavali-field.invalid`.
2. Explicitly assert **DENY** for both **Admin** and **Salesman** client SDKs attempting `create`, `update`, or `delete` on all 10 server-only collections (`payments`, `expenses`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`).
3. Explicitly assert **ALLOW** for Admin creating/updating a valid `status == 'draft'`, `docNumber == ''`, `paidPaise == 0` document on `salesDocuments` and `purchaseDocuments`.
4. Explicitly assert **DENY** when an Admin attempts to create a `posted` invoice directly or promote an existing `draft` to `posted` / `converted` directly from the client SDK.
5. Explicitly assert **DENY** when a Salesman attempts to read `purchaseDocuments`, `journalEntries`, `stockBalances`, `stockMovements`, `businessAuditLogs`, or another salesman's documents.

Once executed on a host with **JDK 25+** installed (`npm run test:emulator`), this suite certifies the exact rules file (`bbd8b888...`) against the real Cloud Firestore Emulator targeting `demo-karavali-feild`.
