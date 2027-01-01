# Karavali Field — Phase 5.10 Controlled Go-Live, Verification & Rollback Runbook

**Authoritative Live Browser Project:** `karavali-feild-route`  
**Published App Domain:** `karavali-field-route.ai.studio`  
**Previous Live Project (STRICTLY READ-ONLY):** `karavali-feild`  
**Local Emulator / CI Project:** `demo-karavali-feild`  
**Forbidden Project (PERMANENTLY BLOCKED):** `kinetic-surface-v4flp`  
**Trusted Server Financial Posting Mode:** `KARAVALI_TRUSTED_POST_MODE=live_disabled` (keep disabled until CA review + 19-device pilot sign-off)

---

## Stage 0 — Pre-Flight Artifact Integrity (SHA-256)

Verify local artifacts before touching any live Firebase project:

```bash
sha256sum firestore.rules firestore.indexes.json
```

Expected Phase 5.10 hashes:
- `firestore.rules`: `57a4cc7a10b52e79f13fb34a380894102c24b57cdd177661eb8f8c53ad7983e4`
- `firestore.indexes.json`: `40f31baf1e5cdbfdae19c0ecdda701602ee2cb98acec2e03a63ec5b4259cedf7`

Run the full 8-step Emulator certification suite on a workstation/CI runner with **JDK 25+** before any production step:

```bash
npm run rules:lint
npm run lint
npm run build
npm run test:unit
npm run test:emulator
npm run test:e2e
```

---

## Stage 1 — Read-Only Live Project Inventory (Part 4)

Authenticate using Application Default Credentials (no downloaded service account JSON keys):

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project karavali-feild-route
```

Run the strictly read-only side-by-side comparison across all 28 collections of `karavali-feild` and `karavali-feild-route` (zero writes, zero PII):

```bash
node scripts/inventory-live-projects.mjs --compare
```

For machine-readable audit archival:

```bash
node scripts/inventory-live-projects.mjs --compare --json > inventory-compare-$(date -u +%Y%m%dT%H%M%SZ).json
```

**Decision Gate:**
- If live distributor business data exists only in `karavali-feild` and `karavali-feild-route` is empty, **STOP**. Do not deploy Phase 5.10 rules or overwrite production; schedule a separate owner-approved project export/import migration.
- If live data is in `karavali-feild-route`, review the `legacy_untagged_attributable` and `ownership_uncertain` counts before Stage 2.

---

## Stage 2 — Pre-Deployment Backup & Live Rules/Index Snapshot (Part 8)

Before any production backfill or rules deploy on `karavali-feild-route`:

1. **Snapshot currently deployed Firestore rules & indexes** (for instant rollback):
   ```bash
   mkdir -p .ops-snapshots
   firebase firestore:indexes --project karavali-feild-route > .ops-snapshots/live-indexes-before.json
   # Copy currently active rules from Firebase Console -> Firestore -> Rules -> Version History
   # into .ops-snapshots/live-rules-before.rules and record sha256sum
   sha256sum .ops-snapshots/live-indexes-before.json .ops-snapshots/live-rules-before.rules
   ```
2. **Create a managed Firestore backup export** of `karavali-feild-route` to a versioned Cloud Storage bucket:
   ```bash
   gcloud firestore export gs://<YOUR_BACKUP_BUCKET>/karavali-feild-route/pre-phase510-$(date -u +%Y%m%dT%H%M%SZ) \
     --project=karavali-feild-route
   ```

---

## Stage 3 — Controlled Production `organizationId` Backfill (Part 5.2)

Never use `scripts/migrate-org-and-shops.mjs` against production (it is Emulator-only). Use `scripts/migrate-org-production.mjs`, which is dry-run by default and strictly locked to `karavali-feild-route`:

1. **Dry-run first (zero writes):**
   ```bash
   node scripts/migrate-org-production.mjs \
     --project=karavali-feild-route \
     --collections=admins,users,shops,shopPhotos,shopChangeLogs,routes,visits,saleEntries,saleChangeLogs \
     --manifest-out=.ops-snapshots/backfill-dryrun.json
   ```
2. Inspect `.ops-snapshots/backfill-dryrun.json`:
   - Confirm `skippedUncertain` documents are reviewed manually before touching them.
   - Confirm `skippedOtherOrg` documents are untouched.
3. **Controlled apply (only after dry-run review + Stage 2 backup):**
   ```bash
   node scripts/migrate-org-production.mjs \
     --project=karavali-feild-route \
     --confirm-project=karavali-feild-route \
     --collections=admins,users,shops,shopPhotos,shopChangeLogs,routes,visits,saleEntries,saleChangeLogs \
     --batch-size=200 \
     --checkpoint=.ops-snapshots/backfill-checkpoint.json \
     --manifest-out=.ops-snapshots/backfill-rollback-manifest.json \
     --apply
   ```
   *(Add `--normalize-legacy-approved-shops` only if you explicitly want legacy `status: "approved"` shops converted to `"active"`.)*
4. **Verify idempotency:** Re-run Step 1 (dry-run) and confirm `plannedUpdates === 0`.

---

## Stage 4 — Audited Production Admin Provisioning (Part 7)

Obtain the exact Firebase Auth UIDs for active distributor Admins from Firebase Console → Authentication → Users (maximum 5 UIDs per run).

1. **Dry-run inspection (zero writes, zero PII logged):**
   ```bash
   node scripts/provision-live-admins.mjs \
     --project=karavali-feild-route \
     --uids=<ADMIN_A_UID>,<ADMIN_B_UID>
   ```
2. **Apply Admin custom claim merge + `users/{uid}` merge + `admins/{uid}` sync:**
   ```bash
   node scripts/provision-live-admins.mjs \
     --project=karavali-feild-route \
     --confirm-project=karavali-feild-route \
     --uids=<ADMIN_A_UID>,<ADMIN_B_UID> \
     --actor-uid=<OWNER_UID> \
     --apply
   ```
   - Preserves all unrelated custom claims on each Auth user.
   - Verifies all 3 layers post-write (`customClaims`, `users/{uid}`, `admins/{uid}`).
3. **Mandatory Token Refresh:** Every promoted Admin must click **Refresh Permissions** in the app (which calls `await currentUser.getIdToken(true)`) or sign out and sign back in.

---

## Stage 5 — Explicit Rules & Indexes Deploy to `karavali-feild-route` (Part 8)

Because there is intentionally no `.firebaserc`, ALWAYS pass `--project karavali-feild-route`:

```bash
# Deploy composite indexes first and wait until all indexes show ENABLED in Firebase Console
firebase deploy --only firestore:indexes --project karavali-feild-route

# Deploy security rules after indexes are ENABLED and Stage 3 backfill + Stage 4 provisioning are verified
firebase deploy --only firestore:rules --project karavali-feild-route
```

Confirm in Firebase Console → Authentication → Settings → Authorized domains that `karavali-field-route.ai.studio` is listed.

---

## Stage 6 — Controlled Republish & Runtime Check (Part 9)

1. Verify `firebase-admin` is absent from client bundles (`grep -R "firebase-admin" dist/assets/` returns zero matches).
2. Verify `KARAVALI_TRUSTED_POST_MODE=live_disabled` remains set in deployed server environment.
3. Republish the web app to `karavali-field-route.ai.studio`.
4. Open **Settings → System Diagnostics** as an Admin and confirm:
   - `firebaseApp.options.projectId === "karavali-feild-route"`
   - `organizationId === "org_karavali_default"`
   - Auth custom claim `role === "admin"`, `admins/{uid}` active, `users/{uid}` active
   - Every subscribed collection reports `loaded_records` or `loaded_empty` from `server` (zero `permission_denied`, zero `missing_index`).

---

## Stage 7 — Real Two-Device Admin + Salesman Acceptance Checklist (Part 10)

Execute on **3 separate physical devices / isolated browser profiles** signed into `karavali-field-route.ai.studio`:

| # | Actor & Device | Action | Expected Result | Pass/Fail |
|---:|---|---|---|---|
| 1 | Admin A (Device 1) | Sign in, open System Diagnostics | `projectId=karavali-feild-route`, `role=admin`, `org_karavali_default`, zero errors | [ ] |
| 2 | Admin B (Device 2) | Sign in, open System Diagnostics | Same `projectId` & `org_karavali_default`; sees identical shop & route counts as Admin A | [ ] |
| 3 | Admin A (Device 1) | Create new shop `Test Multi-Admin Store` | Immediately `active` (no approval step); appears on Device 2 (Admin B) within seconds | [ ] |
| 4 | Admin B (Device 2) | Edit `Test Multi-Admin Store` remarks | Update appears on Device 1 (Admin A) without reload | [ ] |
| 5 | Salesman A (Device 3) | Sign in, open assigned route, add shop `Test Salesman Store` | Immediately `active`; appears immediately on Salesman A, Admin A, and Admin B | [ ] |
| 6 | Salesman A (Device 3) | Check route picker & Business Suite tabs | Only assigned routes visible; cannot access Admin Diagnostics, purchase costs, or unassigned routes | [ ] |
| 7 | Multi-salesman route (if configured) | Salesman A adds shop on shared route (`salesmanUids: [A, B]`) | Visible to Admin A, Admin B, Salesman A, and co-assigned Salesman B; hidden from unassigned Salesman C | [ ] |
| 8 | All 3 Devices | Inspect browser DevTools console & network | Zero `permission-denied`, zero `failed-precondition` missing-index errors, zero uncaught exceptions | [ ] |

---

## Stage 8 — Incident & Rollback Runbook (Part 12)

If any live read failure, unexpected `permission-denied`, or data anomaly occurs:

1. **Immediate Firestore Rules Rollback (< 2 minutes):**
   - In Firebase Console → Firestore → Rules → Version History, click the pre-Phase-5.10 release and select **Restore**, OR deploy the saved snapshot:
     ```bash
     cp .ops-snapshots/live-rules-before.rules /tmp/rollback.rules
     firebase deploy --only firestore:rules --project karavali-feild-route
     ```
2. **Backfill Rollback (using `.ops-snapshots/backfill-rollback-manifest.json`):**
   - The rollback manifest records `collection`, `docId`, `beforeHash`, `previousFields`, and `appliedPatch` for every modified document (zero PII).
   - For any document whose `previousFields.organizationId === null` (or `previousFields.status === 'approved'`), restore prior field values or restore the full Stage 2 managed export (`gcloud firestore import`).
3. **Admin Claim Revocation:**
   - Remove `admins/{uid}`, set `users/{uid}.active = false` (or `role: 'salesman'`), revoke refresh tokens via Firebase Admin SDK (`auth.revokeRefreshTokens(uid)`), and clear `role` custom claim (`setCustomUserClaims(uid, { ...otherClaims, role: 'salesman' })`).
4. **Frontend Rollback:**
   - Redeploy the previously known-good commit/build to `karavali-field-route.ai.studio`.
5. **Financial Safety Guarantee:**
   - Because `KARAVALI_TRUSTED_POST_MODE=live_disabled` and all 10 authoritative ledger collections remain `allow create, update, delete: if false` in `firestore.rules`, no live Business Suite financial ledger mutations can occur during rollout or rollback.
