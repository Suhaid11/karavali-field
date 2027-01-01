# Multi-Admin Shared Organisation Data Access Architecture (Phase 5.9)

## 1. Architectural Purpose

Karavali Field represents **one distributor organisation** with multiple Admins and multiple Salesmen collaborating on shared business master data and operational records.

Prior to Phase 5.9:
- Admin promotion from the browser only edited `users/{uid}` and `admins/{uid}` without setting the Firebase Auth custom claim `{ role: 'admin' }`, causing newly promoted Admins to fail strict `firestore.rules` (`isAdmin()`) checks with `permission-denied`.
- Firestore collections lacked a canonical `organizationId` boundary.
- Both Admin and Salesman UI flows were coupled to a `pending_approval` shop approval gate.
- `onSnapshot` error callbacks swallowed `permission-denied` and `failed-precondition` errors into empty lists (`[]`), presenting misleading "No shops yet" screens.

Phase 5.9 repairs these boundaries without replacing Firebase or weakening server-authoritative financial ledger controls.

---

## 2. Canonical Organisation Model

- **Canonical Default Organisation ID:** `org_karavali_default` (`DEFAULT_ORGANIZATION_ID` in `src/utils/organization.ts`).
- **Validation Regex:** `/^[a-zA-Z0-9_-]{3,80}$/` (`isValidOrganizationId`).
- **Authoritative Resolution (`resolveAuthoritativeOrganizationId`):**
  - Inspects `users/{uid}.organizationId`, `admins/{uid}.organizationId` (for Admins), and optional Firebase Auth custom claim `token.organizationId`.
  - Fails closed (`ORGANIZATION_MISMATCH` / `INVALID_ORGANIZATION_ID`) if any populated sources disagree.
  - Falls back to `org_karavali_default` only when pre-5.9 legacy user records have no explicit `organizationId`.
  - Never trusts arbitrary `organizationId` fields submitted from untrusted client payloads.
- **Record Isolation (`recordBelongsToOrganization` & `firestore.rules`):**
  - Every new document written by the frontend (`src/App.tsx`, `src/repositories/firestoreBusinessRepository.ts`) and server (`src/server/trustedPostingService.ts`, `src/server/adminProvisioningService.ts`) stamps `organizationId` using the actor's authoritative organisation ID.
  - Legacy pre-5.9 documents without `organizationId` remain readable solely for `org_karavali_default` (`belongsToActiveOrgOrLegacy` in `firestore.rules`), while any document explicitly tagged with another organisation ID is strictly isolated.
  - `createdByUid` is preserved strictly for **attribution and audit** and is never used to hide shared organisation records from other active Admins.

---

## 3. Multi-Admin Provisioning & Token Refresh Flow

### Strict 5-Part Admin Access Boundary
An account receives Admin access in both `firestore.rules` and `src/server/authMiddleware.ts` **only** when ALL 5 checks pass:
1. Valid, non-disabled Firebase Authentication identity (with verified email in live Firebase mode).
2. Firebase Auth custom claim `{ role: "admin" }` (and matching `organizationId` if present).
3. Active `admins/{uid}` document (`active == true`, matching `organizationId`).
4. Active `users/{uid}` profile (`role == 'admin'`, `active == true`, matching `organizationId`).
5. No conflicting roles or organisation mismatch across claims and directory documents.

### Server-Side Provisioning (`src/server/adminProvisioningService.ts` + `POST /api/admin/users/provision`)
- Authenticated via `requireFirebaseIdentity` -> `requireActiveKaravaliUser` -> `requireKaravaliRole(['admin'])`.
- Resolves the target user directly from Firebase Authentication (`getUser` / `getUserByEmail`).
- Hard-blocks:
  - Unauthenticated requests (`HTTP 401`).
  - Non-admin callers / self-escalation (`HTTP 403`).
  - Admin self-demotion or self-deactivation (`SELF_MODIFICATION_BLOCKED`, `HTTP 400`).
  - Cross-organisation user modifications (`CROSS_ORG_MODIFICATION_DENIED`, `HTTP 403`).
- Atomically performs:
  1. `setCustomUserClaims(targetUid, { ...existingClaims, role, organizationId: actor.organizationId })`.
  2. Upserts `users/{targetUid}` with authoritative `role`, `active`, `organizationId`, `updatedByUid`, and `updatedAt`.
  3. Upserts `admins/{targetUid}` (`active: true`) when promoting to active Admin, or deletes/revokes `admins/{targetUid}` when demoting to Salesman or deactivating (preventing stale admin documents).
- Returns `tokenRefreshRequired: true`.

### Client Token Refresh & Provisioning Incomplete Gate (`src/App.tsx`)
- On sign-in, `loadAuthoritativeFirebaseUser` reads `fbUser.getIdTokenResult()`, `users/{uid}`, and `admins/{uid}`, then evaluates `diagnoseAdminProvisioning(...)`.
- If provisioning is incomplete (e.g., missing custom claim, inactive `admins/{uid}`, org mismatch, or missing user profile), the app renders a dedicated **Account Provisioning Incomplete** screen listing each exact defect rather than a blank dashboard.
- Users can click **Refresh Permissions** (`currentUser.getIdToken(true)` + re-read authoritative `users/{uid}` and `admins/{uid}`) immediately after an Admin provisions their account.
- When `KARAVALI_TRUSTED_POST_MODE=live_disabled` (`HTTP 503`), the Team UI transparently warns the Admin that custom claims could not be set remotely and must be synchronized via a server-side Firebase Admin SDK runbook before the promoted user refreshes permissions.

---

## 4. Instant Active Shop Creation (Approval Workflow Removed)

- **No Shop Approval Gate:**
  - Removed all `Pending` / `Rejected` filter tabs, `Approve` / `Reject` actions, and `pending_approval` submission paths from `src/App.tsx`, `src/components/ShopFormModal.tsx`, `src/components/RoutesAdminView.tsx`, `src/components/ShopMap.tsx`, and `src/utils/shopExport.ts`.
- **Creation Rules:**
  - **Admin:** Creates shops directly with `status: 'active'`, `organizationId: activeOrgId`, `createdByUid: actor.uid`, `createdByRole: 'admin'`. Route assignment is optional and may reference any route in the same organisation.
  - **Salesman:** Creates shops directly with `status: 'active'`, `organizationId: activeOrgId`, `createdByUid: actor.uid`, `createdByRole: 'salesman'`, and MUST select one of their assigned routes (`routeId` validated in both `ShopFormModal.tsx` and `firestore.rules` via `get(/databases/$(database)/documents/routes/$(incoming().routeId)).data.salesmanUid == request.auth.uid`), with `assignedSalesmanUids: [actor.uid]`.
- **Immediate Visibility:** Newly created shops appear immediately in:
  - The creating user's directory and map.
  - Every active Admin's directory, route builder, CSV export, and map in the same organisation.
- **Backward Compatibility for Legacy Shops:** `isShopActiveForDisplay` (`src/utils/organization.ts`) treats legacy `'approved'` and `'pending_approval'` records as active so zero pre-existing shop records disappear after deployment. Only `'inactive'` and legacy `'rejected'` shops are filtered into the **Inactive** tab.
- **Duplicate Phone Warnings:** Preserved non-blocking duplicate phone detection in `ShopFormModal.tsx`.

---

## 5. Role-Scoped Access Matrix

| Collection Group | Active Admin (Same Org) | Active Salesman (Same Org) | Other Org / Unprovisioned |
|---|---|---|---|
| `shops`, `routes`, `visits`, `saleEntries`, `shopPhotos`, `shopChangeLogs`, `saleChangeLogs`, `users` | Full shared organisation read/write (per collection schema rules) | Strictly scoped: own assigned routes, shops on assigned routes or self-created, own visits & own same-day sale entries, own `users/{uid}` | **Denied (`permission-denied`)** |
| `admins` | Read active org admins; manage org admin directory docs (custom claims require Admin SDK) | Own `admins/{uid}` get only (for client provisioning diagnosis); no list/write | **Denied** |
| Business Master Data (`businessSettings`, `parties`, `items`, `warehouses`, `cashBankAccounts`, `accounts`) | Full shared organisation read/write | **Denied in Firestore**; read via scoped server endpoints `/api/business/salesman/*` with cost/margin fields stripped | **Denied** |
| Authoritative Financial & Stock Ledgers (`salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `journalEntries`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`) | Org-scoped read only; **direct client create/update/delete remain `if false`** (must commit via trusted server transaction API) | **Denied in Firestore**; own invoices/collections/van stock via `/api/business/salesman/*` | **Denied** |

---

## 6. Firebase Project Identities & Strict Separation

| Project ID | Role | Status |
|---|---|---|
| `demo-karavali-feild` | Local Firebase Auth + Firestore Emulator only (`KARAVALI_EMULATOR_PROJECT_ID`, `EMO_PROJECT_ID`) | Active for automated/local tests |
| `karavali-feild-route` | Authoritative browser Web App project (`src/firebase.ts`; published URL `karavali-field-route.ai.studio`) | Browser config aligned; rules/indexes deployment pending owner execution |
| `karavali-feild` | Previous live Firebase project | **Untouched** — no migration, copy, overwrite, or deletion performed |
| `kinetic-surface-v4flp` | Forbidden project | Hard-blocked in `firebaseAdmin.ts`, `check-emulator-env.mjs`, and `migrate-org-and-shops.mjs` |

- **Zero Silent Fallback:** Preview mode (`localStorage`) is strictly opt-in via **Explore with sample data** and always renders an explicit top banner noting that data is local-only and NOT synced to `karavali-feild-route`. Live Firebase sessions never silently fall back to Preview storage on error.
