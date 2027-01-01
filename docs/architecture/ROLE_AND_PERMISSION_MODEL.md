# Karavali Field — Role & Permission Model

## 1. Organisational Structure

Karavali Field operates a **single shared distributor database** model per distributor organisation (`organizationId = "org_karavali_default"` on production Firebase project `karavali-feild-route`):

- **Multiple Equally Privileged Admins:** Any number of active Admins belong to the same `organizationId` and share identical read, write, management, inventory, reporting, and team-administration authority. There is **no** "primary admin", "first admin", or "owner" hierarchy that restricts Admin 2 or Admin 3 from viewing or managing records created by Admin 1.
- **10+ Admin-Approved Field Salesmen:** Any number of Salesmen (10, 20, 50+, zero hard cap) belong to the same organisation, each with their own Firebase Auth account (`uid`), assigned beat routes, optional van warehouse (`assignedWarehouseId`), and strict operational isolation.

---

## 2. Two Separate Approval Concepts (Never Confused)

| Concept | Policy | Enforcement |
|---|---|---|
| **Salesman Account Approval** | **REQUIRED.** Every new non-Admin sign-in starts as `{ role: 'salesman', active: false, accountStatus: 'pending_approval' }`. They cannot access any shops, routes, visits, sales, or stock until an active Admin approves them. | `firestore.rules` (`isActiveSalesman`, `isActiveDirectoryUser`, `match /users/{userId}`), `src/server/authMiddleware.ts`, and `src/App.tsx` unapproved gate. |
| **Shop Creation Approval** | **NONE (Instant Active).** Both active Admins and active Salesmen (on their assigned route) create shops directly with `status: 'active'`. Newly created shops are immediately visible to all organisation Admins and permitted Salesmen without any approval queue. | `firestore.rules` (`match /shops/{shopId}` enforces `incoming().status == 'active'`), `src/App.tsx`, and `ShopFormModal.tsx`. |

---

## 3. Account Lifecycle States (`accountStatus`)

| `accountStatus` | `active` | Operational Access | Allowed Transitions |
|---|---|---|---|
| `pending_approval` | `false` | Blocked (own `users/{uid}` read only; HTTP `403 USER_INACTIVE_OR_PENDING` on APIs) | Admin -> `active` (Approve) or `rejected` (Reject) |
| `active` | `true` | Full Admin org access (`role == 'admin'`) OR scoped Salesman route/shop/van access (`role == 'salesman'`) | Admin -> `suspended` (Suspend); Admin can promote active Salesman -> Admin or revoke Admin -> Salesman (subject to anti-lockout) |
| `suspended` | `false` | Blocked + refresh tokens revoked | Admin -> `active` (Reactivate) |
| `rejected` | `false` | Blocked + refresh tokens revoked + optional `rejectionReason` recorded | Admin -> `active` (Reactivate as Salesman); cannot be granted `admin` role while rejected |

---

## 4. Authoritative Role Verification Matrix

Both `firestore.rules` and `src/server/authMiddleware.ts` enforce a strict **AND** fail-closed policy (no OR bypasses):

| Role | Required Proof | Blocked When |
|---|---|---|
| **Active Admin** | Verified Firebase Auth ID token **AND** custom claim `role == 'admin'` **AND** `organizationId` matches **AND** `admins/{uid}` exists (`active != false`) **AND** `users/{uid}` has `role == 'admin'`, `active == true`, `accountStatus == 'active'` (or absent on legacy doc) | Missing custom claim, missing/inactive `admins/{uid}`, `active == false`, `accountStatus != 'active'`, or cross-org `organizationId` |
| **Active Salesman** | Verified Firebase Auth ID token **AND** `users/{uid}` has `role == 'salesman'`, `active == true`, `accountStatus == 'active'` (or absent on legacy doc) **AND** no `admins/{uid}` doc **AND** token claim is absent or `'salesman'` **AND** matching `organizationId` | Pending/suspended/rejected account, conflicting `admin` claim or `admins/{uid}` doc, or cross-org `organizationId` |

---

## 5. Server-Side Provisioning Separation & Safeguards

1. **Separated from Financial Posting (`Phase 5.12 §4.7`):**
   - `KARAVALI_TRUSTED_POST_MODE` defaults to `live_disabled` and exclusively governs `/api/business/trusted-post/commit` and `/api/business/salesman/*`.
   - `KARAVALI_ADMIN_PROVISIONING_MODE` defaults to `disabled` and separately governs `/api/admin/auth-status` and `/api/admin/users/provision`. Enabling `KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled` on Cloud Run (`karavali-feild-route` ONLY) never enables financial trusted posting (`503 TRUSTED_POSTING_UNAVAILABLE`).
2. **Anti-Lockout & Self-Protection:**
   - An Admin cannot demote or suspend their own account (`400 SELF_MODIFICATION_BLOCKED`).
   - No Admin can demote or suspend the last remaining active Admin in the organisation (`409 LAST_ADMIN_LOCKOUT_BLOCKED`).
3. **Session Revocation & Audit Trail:**
   - Revoking Admin privileges, suspending a user, or rejecting a Salesman invokes `auth.revokeRefreshTokens(targetUid)` so existing tokens fail closed with `401 AUTH_TOKEN_REVOKED`.
   - Every provisioning change writes an immutable audit document into `businessAuditLogs`.
4. **Hard-Blocked Projects:**
   - `kinetic-surface-v4flp` is permanently blocked everywhere.
   - `karavali-feild` is strictly read-only and blocked from provisioning writes.
