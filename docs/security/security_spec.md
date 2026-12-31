# Security Specification — Karavali Field (Phase 1)

## 1. Data Invariants
- Only verified signed-in users (`request.auth != null && request.auth.token.email_verified == true`) may read or write records.
- Bootstrapped admin (`mohdsuhaid5786@gmail.com` with `email_verified == true`) and UIDs listed in `/admins/{uid}` have full admin privileges.
- User profiles (`/users/{userId}`) contain PII (email, phone) and are strictly readable only by the owner (`request.auth.uid == userId`) or an admin.
- Non-admin users cannot self-assign `role: 'admin'`, modify `role`, or change `active`.
- Shops created by salesmen MUST start with `status: 'pending_approval'` and `createdByRole: 'salesman'`. Only admins can set `status: 'approved'` or `'rejected'`.
- Salesmen can list and view only shops where `createdByUid == request.auth.uid` (no blanket reads).
- Shop `clientId`, `createdByUid`, and `createdAt` are immutable after creation.
- Timestamps (`createdAt`, `updatedAt`, `grantedAt`) must equal `request.time`.
- Coordinates are bounded (`lat` in `[-90, 90]`, `lng` in `[-180, 180]`), and all strings enforce strict `.size()` limits matching `firebase-blueprint.json`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Admin Promotion (Create)**: Salesman creates `/users/{uid}` with `role: "admin"` -> DENIED.
2. **Role Escalation (Update)**: Salesman updates `/users/{uid}` changing `role` to `"admin"` -> DENIED.
3. **PII Cross-Read**: Salesman A reads `/users/{salesmanB_uid}` -> DENIED.
4. **Shadow Field Injection**: Salesman creates shop with extra field `isVerified: true` -> DENIED.
5. **Self-Approved Shop**: Salesman creates shop with `status: "approved"` -> DENIED.
6. **Spoofed Creator UID**: Salesman creates shop with `createdByUid: "another_uid"` -> DENIED.
7. **Unverified Admin Email Spoof**: Request with admin email but `email_verified: false` -> DENIED.
8. **Blanket Shop Listing**: Salesman queries `/shops` without filtering by `createdByUid == request.auth.uid` -> DENIED.
9. **Approval Status Tamper**: Salesman updates own pending shop changing `status` to `"approved"` -> DENIED.
10. **Terminal Edit After Approval**: Salesman edits shop after admin marked `status: "approved"` -> DENIED.
11. **ID Poisoning**: Creating `/shops/` with a 200-char ID or invalid characters -> DENIED.
12. **Timestamp Forgery / Oversized Payload**: Creating shop with client-supplied `createdAt` or 10KB `shopName` -> DENIED.
