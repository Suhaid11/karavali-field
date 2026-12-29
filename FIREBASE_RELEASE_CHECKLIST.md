# Karavali Field — Firebase Manual Release Checklist (`karavali-feild`)

> **STOP — READ BEFORE RUNNING ANY COMMAND**
> - Target production Firebase project: **`karavali-feild`**
> - AI Studio container project (DO NOT deploy to): **`kinetic-surface-v4flp`**
> - `.firebaserc` is intentionally absent so **no command can silently default to the wrong project**.
> - Every Firebase CLI command below MUST explicitly pass `--project=karavali-feild`.

---

## Step 1 — Run Rules Emulator Tests on a Java-Capable Machine
Requires Node.js 20+, Java (JRE/JDK 11+), and installed devDependencies (`npm install`).

```bash
npm run rules:lint
npm run test:rules
```
Verify:
- Output explicitly confirms emulator loaded `/firestore.rules` (`demo-karavali-feild`, isolated from production).
- **0 failing tests** (including Phase 4 skipped-visit sale block and Phase 4.1 forged ownership / invalid visit transition / non-admin listing / unauthenticated write checks).
- Save the full terminal output as release evidence.

---

## Step 2 — Save & Compare Currently Deployed Production Rules
1. Open **Firebase Console → select `karavali-feild` → Firestore Database → Rules**.
2. Copy the **currently active** rules text and save locally as `firestore.rules.prod.backup` (outside git or in a private folder).
3. Diff local reviewed `/firestore.rules` against `firestore.rules.prod.backup`:
   ```bash
   diff -u firestore.rules.prod.backup firestore.rules
   ```
4. Confirm every difference is intentional:
   - Default deny on root.
   - `isActiveUser()` enforced on all operational collections.
   - `saleEntries` create requires visit `status in ['open', 'visited', 'no_sale']` (blocks `skipped`).
   - `visits` enforce `isTodayIst`, server timestamps, route assignment, shop coordinates, and `activeVisits` lock.
   - `shopChangeLogs` / `saleChangeLogs` append-only and admin-readable only.

---

## Step 3 — Publish Reviewed Rules & Indexes Explicitly to `karavali-feild`
**Only after Steps 1 and 2 pass:**

```bash
# Confirm active CLI account & verify exact project ID
firebase projects:list

# Deploy ONLY Firestore rules (do NOT deploy hosting from this command)
firebase deploy --only firestore:rules --project=karavali-feild

# Deploy composite indexes for deterministic cursor pagination & change logs
firebase deploy --only firestore:indexes --project=karavali-feild
```

After deploying:
1. Refresh **Firebase Console → `karavali-feild` → Firestore → Rules** and verify the published timestamp and exact rule contents match `/firestore.rules`.
2. Check **Firestore → Indexes** and wait until all indexes show status **Enabled**.
3. Verify the bootstrap admin email (`mohdsuhaid5786@gmail.com`) has its document in `/admins/{uid}` and `/users/{uid}` with `active: true`.

---

## Step 4 — Verify Auth & Hosting Configuration
1. **Authorized domains:** In **Firebase Console → `karavali-feild` → Authentication → Settings → Authorized domains**, ensure the exact production hostname is listed.
2. **Hosting headers:** Run against the **actual live production URL** (not localhost):
   ```bash
   curl -sI https://<your-production-domain> | grep -iE 'HTTP/|strict-transport|x-content-type|referrer-policy|permissions-policy|cache-control'
   ```
   - Confirm HTTPS (`200` / `301 → https://`).
   - Confirm `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`.
   - Note: If hosting serves static `dist/` directly without `node server.ts`, configure those same headers in your static host/CDN config.
3. **Preview channel warning:** Firebase Hosting preview channels are **public to anyone with the URL** and talk to **real `karavali-feild` data** by default. Do **not** test destructive scenarios or share sample credentials on preview URLs pointing at production.
4. **No leaked secrets:** Verify `dist/` contains no service-account keys or private API secrets (only the public Firebase Web SDK config for `karavali-feild`).

---

## Step 5 — Independent Smoke Tests on Live `karavali-feild`
Perform with real Google Sign-In accounts:
- Pending account → sees *"Waiting for admin approval"*, blocked from reading `shops`/`routes`/`visits`.
- Admin approves → user gains access; Admin disables → next protected request denied and UI drops back to waiting screen.
- Salesman A cannot read Salesman B's private shops/photos/visits/sales.
- Sheet & Daily Closeout load completely without error banner and match `.xlsx` export totals.

---

## Step 6 — Rollback Procedure
If any issue appears after publishing:
1. Open **Firebase Console → `karavali-feild` → Firestore → Rules → History**.
2. Restore the previous known-good ruleset saved in Step 2 (`firestore.rules.prod.backup`).
3. Disable affected user accounts via **Admin → Users** (`active: false`).
4. Export current Sheet/Closeout `.xlsx` + JSON snapshot **before** correcting any live documents.

---

## Current Release Status (Phase 4.1)
| Gate | Status |
|---|---|
| Local ESLint (`firestore.rules`) | **Passed** |
| Local Emulator Suite (`test:rules`) | **Blocked** (Java missing in container) |
| Manual rules diff against live `karavali-feild` | **Not run** |
| Rules published to `karavali-feild` | **Not run** |
| Indexes published to `karavali-feild` | **Not run** |
| Live production hosting headers verified | **Not run** |
| Physical-device pilot (19 scenarios) | **Not run** |
