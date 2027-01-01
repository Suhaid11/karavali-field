# Team Onboarding & Multi-Admin Management Runbook

## 1. Adding a New Salesman (Admin Approval Flow)

Karavali Field supports **10+ Salesmen** (no hard cap; paginated at 10 per page with live search and lifecycle filters in **Team**).

1. **Salesman First Sign-In:**
   - Ask the Salesman to open `https://karavali-field-route.ai.studio` on their phone and sign in with Google (mobile automatically uses popup-blocker-safe redirect sign-in).
   - Their account is created in `users/{uid}` with:
     - `role: "salesman"`
     - `active: false`
     - `accountStatus: "pending_approval"`
     - `organizationId: "org_karavali_default"`
   - They see the **Waiting for Admin Approval** screen and cannot view any shops, routes, stock, or sales.
2. **Admin Review & Approval:**
   - Any active Admin opens **Team → Field Salesmen → Pending Approval**.
   - Locate the Salesman (or use the search bar) and click **Approve** (or **Reject** with an optional rejection note).
   - Confirm the Salesman's name and email inside the confirmation dialog.
   - The server sets custom claims `{ role: "salesman", organizationId: "org_karavali_default" }`, updates `users/{uid}` (`active: true`, `accountStatus: "active"`, `approvedByUid`, `approvedAt`), and records an audit log entry.
3. **Assign Routes & Van Stock:**
   - Open **Routes** to assign one or more beat routes to the approved Salesman.
   - Open **Business → Inventory** to allocate van stock to their salesman warehouse.
4. **Salesman Refresh:**
   - The Salesman taps **Refresh approval status** (or reloads) to immediately enter their scoped **Today / Shops / My Sales / My Stock** mobile workspace.

---

## 2. Promoting an Existing Team Member to Equal Admin

All active Admins have **100% identical permissions** across the organisation.

1. Ensure the target person has signed in at least once and is an active team member.
2. Open **Team → Field Salesmen → Active**, find the user, and click **Make Admin**.
3. Review the confirmation dialog (confirm exact name/email and full equal organisation Admin scope) and click **Confirm change**.
4. When server provisioning (`POST /api/admin/users/provision`) is active, the server atomically:
   - Sets Firebase Auth custom claims `{ role: "admin", organizationId: "org_karavali_default" }` (preserving unrelated claims).
   - Updates `users/{uid}` (`role: "admin"`, `active: true`, `accountStatus: "active"`).
   - Creates `admins/{uid}` (`active: true`, `organizationId: "org_karavali_default"`, `grantedByUid`).
   - Writes an immutable `businessAuditLogs` entry.
5. **Required Refresh Step:** Ask the newly promoted Admin to click **Settings → System Diagnostics → Refresh Permissions** (or sign out and sign back in) so their browser receives the new Firebase ID token containing `{ role: "admin", organizationId }`.

> **If Server Provisioning Is Disabled (`503 ADMIN_PROVISIONING_UNAVAILABLE`):**
> Use the owner-run CLI script (`scripts/provision-admin-user.mjs` with explicit `--confirm-production` against `karavali-feild-route`) or enable `KARAVALI_ADMIN_PROVISIONING_MODE=live_enabled` with `KARAVALI_ADMIN_PROJECT_ID=karavali-feild-route` on Cloud Run (financial trusted posting remains strictly `KARAVALI_TRUSTED_POST_MODE=live_disabled`).

---

## 3. Revoking Admin Privileges, Suspending, or Rejecting Accounts

- **Revoke Admin (`Make Salesman`):** Open **Team → Organisation Admins**, click **Make Salesman**, and confirm. Protected against self-demotion (`SELF_MODIFICATION_BLOCKED`) and last-Admin lockout (`LAST_ADMIN_LOCKOUT_BLOCKED`). Removes `admins/{uid}`, updates custom claims to `salesman`, and revokes active refresh tokens.
- **Suspend User:** Click **Suspend** and confirm. Sets `active: false`, `accountStatus: "suspended"`, removes `admins/{uid}` if applicable, and revokes active refresh tokens.
- **Reject Pending Salesman:** In **Pending Approval**, click **Reject**, enter an optional note, and confirm. Sets `active: false`, `accountStatus: "rejected"`, and records `rejectedByUid`, `rejectedAt`, and `rejectionReason`.
- **Reactivate:** Open **Suspended** or **Rejected**, click **Reactivate**, and confirm to restore active Salesman access.
