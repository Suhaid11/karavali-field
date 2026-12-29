# KARAVALI FIELD — PHASE 5.1 SECURITY REVIEW

**Date:** 2026-12-28 (IST)  
**Target Project:** `karavali-feild`  
**Forbidden Config:** `kinetic-surface-v4flp` (`/firebase-applet-config.json`)  
**Status:** Local rules hardened & ESLint-clean; **NOT deployed**; Emulator execution **BLOCKED (`NO_JAVA`)**.

---

## 1. Combined `firestore.rules` Audit (Phases 1–5.1)

- **Default deny:** `match /{document=**} { allow read, write: if false; }` remains at top of `firestore.rules`.
- **No permissive rule overlap:** Verified all Phase 5.1 match blocks use distinct collection names (`businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`). Zero overlap with Phase 1–4 collections (`admins`, `users`, `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`).
- **Role isolation:** Every Business Suite collection requires `isAdmin()` (verified email matching bootstrap admin OR `exists(/databases/$(database)/documents/admins/$(request.auth.uid))`). Unauthenticated, pending, disabled, and active salesmen are strictly denied `get`, `list`, `create`, `update`, and `delete`.
- **Sensitive cost protection:** `items` (containing `purchaseCostPaise`) is strictly Admin-only.
- **Metadata & actor integrity:**
  - Mutable docs enforce `hasValidBizCreateMeta` / `hasValidBizUpdateMeta` (`id == docId`, `schemaVersion == 1`, `createdAt == request.time`, `updatedAt == request.time`, `createdByUid == request.auth.uid`, `updatedByUid == request.auth.uid`).
  - Immutable docs (`payments`, `expenses`, `cashBankTransfers`, `stockMovements`, `journalEntries`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`) enforce `allow update, delete: if false;` and `createdAt == request.time`, `createdByUid == request.auth.uid`.
- **Document lifecycle enforcement:** `salesDocuments` and `purchaseDocuments` permit body edits only while `status in ['draft', 'pending_approval']`. Posted documents accept **only** tightly scoped `isPaymentProjectionOnlyUpdate()` changes (`paidPaise`, `balancePaise`, `status`, `updatedAt`, `updatedAtMs`, `updatedByUid`) where `paidPaise + balancePaise == grandTotalPaise` and `paidPaise >= existing().paidPaise`.
- **Monotonic sequencing:** `documentSequences` enforces `incoming().lastNumber == existing().lastNumber + 1` on update.
- **Double-entry journal guard:** `journalEntries` requires `lines.size() >= 2 && lines.size() <= 100`, `totalDebitPaise == totalCreditPaise > 0`, and `status == 'posted'`.
- **Delete prohibition:** `allow delete: if false;` across all 18 Business Suite collections.

---

## 2. Firestore Rules Access-Call Budget

Firebase limits rule evaluation to **10** `get()`/`exists()`/`getAfter()` calls per single document operation and **20** per transaction/batch.

| Collection Group | `exists()`/`get()` Calls per Op | Within Budget? |
|------------------|----------------------------------|----------------|
| All 18 Business Suite collections | `0` (bootstrap admin email) or `1` (`isAdmin()` lookup on `/admins/{uid}`) | **YES** (max 1 of 10 per op) |
| Multi-write `postSalesInvoiceTx` (~8–12 writes) | Cached by Firestore per transaction path (`/admins/{uid}` evaluated once = **1** unique lookup) | **YES** (1 of 20 per tx) |

---

## 3. Environment Isolation & Misconfiguration Defense

- `src/utils/businessEnv.ts` permanently throws `EnvironmentBlockedError('forbidden_project')` if `kinetic-surface-v4flp` is ever passed.
- Live writes to `karavali-feild` remain locked (`live_disabled`) while Phase 4.1 release gates remain open.
- `FirestoreBusinessRepository` guards every single `setDoc` and `runTransaction` call with `assertWritesAllowedForEnv(this.env)`.

---

## 4. Trust-Model Caveat (Honest Assessment)

- In a zero-paid-backend (Spark/client-SDK) architecture, Firestore Security Rules **cannot** loop over variable-length arrays (`lines[]`) to independently recompute GST tax math, Moving Weighted Average unit costs, or sum individual debit/credit line amounts.
- Therefore, the rules defend strongly against **unauthenticated access, salesmen, pending/disabled users, accidental tampering, replay overwrites, illegal deletions, and forged metadata**, while **not** defending against a malicious/compromised **Admin** client bypassing the UI math. If multi-admin statutory accounting trust is required in the future, move posting verification to a trusted server / Cloud Functions layer.

---

## 5. Firebase App Check Evaluation (Documentation Only)

- **Decision:** Do **NOT** enable automatic App Check enforcement during Phase 5.1.
- **Options reviewed:** reCAPTCHA v3 / Enterprise web provider (standard free tier up to quota, requires Google Cloud setup & domain verification before enforcement).
- **Risk if misconfigured:** Enforcing App Check before testing on preview domains or PWA standalone installs will block legitimate field devices with `permission-denied`. Re-evaluate only after Phase 4.1 pilot devices and production domain are locked.

---

## 6. External Integration & Payment Honesty

- **UPI UTR reference entry:** Stored strictly as a manual text reference (`payments.reference`). The application **never** claims automatic bank settlement verification.
- **GST reports:** Strictly preparation & reconciliation summaries requiring Chartered Accountant (CA) review before statutory filing.
