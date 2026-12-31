# Karavali Field — Phase 5.2 Security Review

**Date:** 2026-12-28  
**Rules File SHA-256:** `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`  
**Overall Security Status:** **`PARTIAL — BLOCKED PENDING EMULATOR & EXTERNAL GATES`**

---

## 1. Firestore Rules Static Audit
- **Default Deny:** `match /{document=**}` (line 5) denies all unmatched paths.
- **Role Helper (`isAdmin()`):** Checked at line 29 (`firestore.rules`); all 18 Business Suite collections (`businessSettings`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `migrationManifests`) restrict read/write strictly to admins.
- **Immutability Guards:** Append-only collections (`stockMovements`, `journalEntries`, `businessAuditLogs`, `idempotencyKeys`, `shopChangeLogs`, `saleChangeLogs`) prohibit tampering/deletion via rules helpers (`hasValidBizImmutableMeta`, `hasValidBizUpdateMeta`).
- **Rule Overlap:** Zero permissive rule overlap across all 28 explicit collection matches.
- **Static Lint:** `eslint firestore.rules` exited **`0`** (zero errors).
- **Dynamic Emulator Enforcement:** **`BLOCKED (NO_JAVA)`** — live rule execution has not been verified yet.

## 2. Express Server Security Headers (`/server.ts`)
- `app.disable('x-powered-by')`
- `X-Content-Type-Options: nosniff`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`
- **Production Hosting Headers (`curl -sI https://<prod-domain>`):** **`NOT RUN`** (cannot verify live hosting headers prior to deployment).

## 3. Environment Isolation & Project-ID Safety
- `src/utils/businessEnv.ts` hard-blocks `FORBIDDEN_FIREBASE_PROJECT_ID = 'kinetic-surface-v4flp'` (`EnvironmentBlockedError('forbidden_project')`).
- Live Firestore writes to `karavali-feild` remain blocked (`live_writes_disabled`) until explicit release-gate approval.
- `firebase-applet-config.json` (`kinetic-surface-v4flp`) was **not modified** and **never targeted**.

## 4. Client Trust-Model Caveat & Account Isolation
- **Auth Token Revocation Caveat:** When an Admin disables a user (`active: false`), `isActiveUser()` immediately blocks Firestore reads/writes and the UI redirects to the waiting gate, **but** the cached Firebase Auth ID token remains valid until natural expiry (~1 hour) unless revoked/disabled in Firebase Auth Console.
- **Local Storage / Shared Device Isolation:** Preview Business Suite uses `beatadda_preview_biz_*` keys (local sample preview only, zero cloud data). Offline field queues partition by `ownerUid` and warn on sign-out when unsynced items exist.
- **Spreadsheet Export Hygiene:** Formula-injection sanitization (`=`, `+`, `-`, `@` prefixed with `'`) verified by unit tests.
- **Photo URLs:** `isSafePhotoUrl` rejects `javascript:`, unknown schemes, and removed `/api/photos` paths.
- **Error Handling:** User-facing messages avoid dumping stack traces or secret config keys.

## 5. Firebase App Check Readiness
- **Current Status:** **`NOT CONFIGURED / NOT ENFORCED`** (strictly prohibited to enforce before emulator/device pilot).
- **Recommended Path (post-pilot):** Register reCAPTCHA v3 / Enterprise (web) or Play Integrity / App Attest (if wrapped) in **`karavali-feild`** in **monitor-only mode first**, inspect valid/unverified request metrics for 7 days, then consider enforcement.
- **Note on Paid Quotas:** Confirm free-tier limits for reCAPTCHA / App Check before enabling.

## 6. Browser Verification Caveat
- Headless Chromium (`1440×900` desktop, `390×844` mobile) showed **0 console errors** and 6 upstream OpenFreeMap shield filter warnings. This does **not** substitute for penetration testing, Firebase Emulator rule execution, or physical-device validation.
