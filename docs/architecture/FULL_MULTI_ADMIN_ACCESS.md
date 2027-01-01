# Full Multi-Admin Shared Operational Access Architecture

## 1. Equal Admin Authority Model

Every active Admin in the same Karavali Field organisation (`organizationId`, default `org_karavali_default`) holds **100% identical permissions** across all operational modules:

- **Field Operations:** Shops (create/edit/delete/export), Routes (create/edit/assign/delete), Visits, Sales, Daily Sheet, Change Logs, Photos.
- **Master Data & Inventory:** Products/Items, Parties (Customers/Suppliers), Warehouses, Opening Stock, Van-Stock Allocations, Adjustments.
- **Business Suite & Financial Views:** Sales Documents, Purchase Bills, Payments, Ledger/Journal views, GST Summaries, Analytics.
- **Team & Admin Management:** Promoting/demoting users, activating/deactivating users, viewing System Diagnostics.

There is **no "first admin", "owner", or "primary admin" privilege tier**:
- `createdByUid` is recorded strictly for audit traceability — never as an access filter for Admins.
- Zero UI or server permission gates check `role === 'owner'`, `isOwner`, `isPrimaryAdmin`, or `isSuperAdmin`.
- All Admin Firestore queries filter strictly by `organizationId == activeOrganizationId`.

---

## 2. Authoritative Security Verification Chain

An Admin is authorised across **both** Cloud Firestore Rules (`firestore.rules`) and the Trusted Express API (`src/server/authMiddleware.ts`) ONLY when all 5 conditions hold:

1. Valid, non-revoked Firebase Authentication ID token (`verifyIdToken(token, true)` on server; `request.auth != null` in rules).
2. Firebase Auth custom claims carry `role == 'admin'` and `organizationId == <orgId>`.
3. `admins/{uid}` exists with `active == true` and matching `organizationId`.
4. `users/{uid}` exists with `role == 'admin'`, `active == true`, and matching `organizationId`.
5. No conflicting role state (e.g., an active `admins/{uid}` doc paired with `role == 'salesman'` fails closed with HTTP `403`).

After any role change, the affected user refreshes their ID token via **Refresh Permissions** (`getIdToken(true)`) or signs out and back in.

---

## 3. Anti-Lockout & Audit Safeguards (Phase 5.12)

To prevent accidental loss of organisation administrative access, both server provisioning (`src/server/adminProvisioningService.ts`) and client Team management (`src/App.tsx`, `src/components/TeamView.tsx`) enforce:

1. **Self-Modification Protection (`400 SELF_MODIFICATION_BLOCKED`):** An Admin cannot demote or deactivate their own active Admin account.
2. **Last Active Admin Lockout Protection (`409 LAST_ADMIN_LOCKOUT_BLOCKED`):** Neither demoting (`role: 'salesman'`) nor deactivating (`active: false`) is permitted if doing so would leave the organisation with **zero active Admins**. `TeamView` also displays the live active Admin count (`Active Admins: N`) and disables demote/deactivate buttons on the sole remaining active Admin.
3. **Cross-Organisation Isolation (`403 ORGANIZATION_MISMATCH` / `CROSS_ORG_MODIFICATION_DENIED`):** Admins can only view and provision users within their own `organizationId`.
4. **Non-Destructive Updates:** Server provisioning preserves unrelated custom claims (`...existingClaims`) and unrelated `users/{uid}` profile fields (`...existingUserDoc`).
5. **Immutable Audit Trail:** Every server-side role/status provisioning mutation writes an audit record to `businessAuditLogs/team_provision_<targetUid>_<timestampMs>` capturing `actorUid`, `targetUid`, `previousRole`, `nextRole`, `previousActive`, `nextActive`, and `organizationId`.

---

## 4. Mobile-Safe Adaptive Google Sign-In Flow

To ensure Admins and Salesmen signing in from mobile browsers (Android Chrome, iOS Safari, installed PWAs) are never blocked by popup blockers:

- `src/utils/authFlow.ts` + `src/firebase.ts` (`signInWithGoogleAdaptive`, `resolveGoogleRedirectOnStartup`):
  - **Mobile / Touch / Narrow Viewport** (`(pointer: coarse)`, Android/iOS UA, or `innerWidth <= 768`): uses `signInWithRedirect(auth, googleProvider)`.
  - **Desktop**: uses `signInWithPopup(auth, googleProvider)` and automatically falls back to `signInWithRedirect` if `auth/popup-blocked` or `auth/popup-closed-by-user` is thrown.
  - **Startup Gate (`src/App.tsx`)**: awaits `getRedirectResult(auth)` BEFORE releasing `authReady`, force-refreshes the returned ID token via `getIdToken(true)`, and surfaces any `auth/*` errors cleanly on the Login screen.

---

## 5. Preserved Security Boundaries

- **Salesman Isolation:** Salesmen remain strictly scoped to their own assigned routes, permitted shops, own allocated van stock, and own operational records; zero visibility into purchase costs, margins, or accounting ledgers.
- **Production Financial Posting Boundary:** `KARAVALI_TRUSTED_POST_MODE=live_disabled` remains enforced; production trusted financial posting stays disabled (HTTP `503`) until explicitly enabled in a future release phase.
