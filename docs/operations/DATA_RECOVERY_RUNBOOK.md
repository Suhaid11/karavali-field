# Karavali Field — Data Backup, Recovery & Privacy Runbook (Phase 4.1)

> **CRITICAL PROJECT-ID WARNING**
> - Production/pilot app code (`/src/firebase.ts`) targets **`karavali-feild`**.
> - AI Studio workspace config (`/firebase-applet-config.json`) references **`kinetic-surface-v4flp`**.
> - Always verify the Firebase Console project selector or pass `--project=karavali-feild` explicitly. Never mix data or rules between these projects.

---

## 1. What Data Must Be Preserved
All records in **`karavali-feild`** Firestore `(default)` database:

| Collection | Key Contents | PII / Sensitivity |
|---|---|---|
| `/admins/{uid}` | Admin privilege records (`uid`, `email`, `grantedAt`) | High (access control) |
| `/users/{uid}` | Name, email, phone, `role`, `active`, timestamps | High (PII + access) |
| `/shops/{shopId}` | Shop details, **ownerName**, **phone**, address, GPS, `status`, `assignedSalesmanUids`, remarks | High (owner PII) |
| `/shopPhotos/{shopId}` | Compressed shop images (`dataUrl`, <200 KB) | Medium (field photos) |
| `/routes/{routeId}` | Named routes, assigned salesman, shop IDs, repeat schedule | Internal ops |
| `/visits/{visitId}` | Check-in/out GPS & server timestamps, reasons, flags, status | High (financial audit + location) |
| `/activeVisits/{uid}` | Single-open-visit locks | Operational lock |
| `/saleEntries/{visitId}` | Product, qty, sale/cash/UPI/balance amounts, remarks | Critical (financial) |
| `/shopChangeLogs/{logId}` | Immutable shop field change history | Critical (audit trail) |
| `/saleChangeLogs/{logId}` | Immutable sale field change history | Critical (audit trail) |

Note: No subcollections are used; all collections are top-level.

---

## 2. Existing Exports — Coverage vs Exclusions

| Mechanism | Covered | EXCLUDED (NOT Covered) | Is It a Full Backup? |
|---|---|---|---|
| **Excel export (`.xlsx`)** | Filtered visit + sale register rows, IST times, amounts, remarks, map links | `shopPhotos`, `/admins`, `/users`, `/routes`, `/activeVisits`, `/shopChangeLogs`, `/saleChangeLogs`, raw Firestore timestamps/types | **NO — operational report only** |
| **JSON snapshot download** | Current filtered register rows, totals, filter metadata | `shopPhotos`, `/admins`, `/users`, `/routes`, `/activeVisits`, `/shopChangeLogs`, `/saleChangeLogs`, raw Firestore types | **NO — operational snapshot only** |
| **Device queue (`beatadda_offline_ops_v2`)** | Unsynced local field edits/visits/sales per `ownerUid` | Synced history & other users' server data | **NO — temporary transit buffer** |

---

## 3. Full Database Backup Options & Billing Reality

| Option | Full Fidelity? | Billing Requirement | Notes |
|---|---|---|---|
| **Google Cloud Managed Firestore Export / PITR** (`gcloud firestore export`) | Yes | **Blaze (paid) plan required** | Not available on free Spark plan. |
| **Local Admin-Controlled Export Script (Authorized Workstation)** | Yes (all 10 collections incl. `shopPhotos` & audit logs) | Free quota (consumes normal Firestore read units) | Run only on a **trusted, encrypted admin computer** using short-lived credentials — **never** in the browser or git repo. |
| **Manual Daily Sheet Excel + JSON Snapshot** | Partial (sales & visits only) | Free | Good daily operational reconciliation; cannot restore photos, users, routes, or audit logs. |

> **Why no service-account keys exist in this repository or frontend:** Service-account keys bypass ALL Firestore Security Rules. Embedding them in client code, `VITE_*` env vars, or committing them to git would expose the entire database.

---

## 4. Authorized Local Free-Tier Backup Procedure (Operator Workstation)
*Run **only** on a secured admin workstation — never inside the web app or public CI.*

### Prerequisites & Permissions
- **Tools:** Node.js 20+, `firebase-admin` installed in a **separate private admin folder outside this repo**.
- **Permissions:** Google Cloud IAM role `Cloud Datastore Viewer` (backup only) or `Cloud Datastore User` (restore).
- **Credentials:** Application Default Credentials (`gcloud auth application-default login`) or a temporary key stored **outside git** and deleted immediately after use.
- **Cost:** Consumes standard Firestore free-tier daily reads (no managed-backup billing required).

### Backup Steps
1. Verify you are exporting **`karavali-feild`** (check `GOOGLE_CLOUD_PROJECT=karavali-feild`).
2. Iterate through all 10 top-level collections (`admins`, `users`, `shops`, `shopPhotos`, `routes`, `visits`, `activeVisits`, `saleEntries`, `shopChangeLogs`, `saleChangeLogs`) with `orderBy(FieldPath.documentId())` cursor pagination.
3. Preserve document IDs and serialize Firestore `Timestamp` values unambiguously (e.g., `{ __type: 'timestamp', seconds, nanoseconds }`).
4. Write output to an encrypted local backup folder: `KaravaliField_Backup_YYYY-MM-DD.json` plus a SHA-256 checksum (`sha256sum > backup.sha256`).
5. **Backup Validation (Required — never assume a backup is good):**
   - Confirm JSON parses cleanly and checksum matches.
   - Verify document counts for every collection match Firebase Console → **`karavali-feild`** → Firestore counts.
   - Confirm sample `saleEntries` totals equal the app's **Daily Closeout** totals for the same date range.
   - Test-restore the JSON file into a **local Firestore Emulator** (`demo-karavali-feild`), NEVER into live production.

### Restore Steps (Disaster Recovery Only)
1. **STOP field writes:** Disable non-admin users if active corruption is ongoing.
2. **Test first:** Restore into local emulator (`FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`) and verify document counts, relations, and Daily Closeout totals.
3. **Export current damaged state first** before overwriting anything.
4. Restore selectively (prefer restoring only affected docs/collections rather than wiping the whole DB) using `batch.set(...)` in chunks of ≤400 writes with explicit project ID check (`karavali-feild`).
5. Re-verify `admins`, `users`, `shops`, `visits`, and `saleEntries` totals inside the app, then re-enable field users.

> **Honest Phase 4.1 Backup Status:** A live full-database backup/restore drill against `karavali-feild` has **NOT been run** in this container (no admin IAM credentials, no Java emulator, and no live production access). Do **not** consider full backups active until the operator executes and validates Step 4–5 on an authorized workstation.

---

## 5. Manual Free-Tier Recovery Scenarios

- **Accidental sale/shop edit:** Inspect **Change History** (`shopChangeLogs` / `saleChangeLogs`) as Admin and restore previous values manually (creates a new audited log entry).
- **Accidental route deletion:** Past visits store snapshot fields (`routeName`, `shopName`, `shopLat`, `shopLng`, `salesmanName`), so financial reports stay intact. Recreate route manually in **Admin → Routes**.
- **Lost/stolen phone:** Admin disables user (`active: false`) in **Admin → Users** immediately (blocks Firestore via `isActiveUser()`; note existing Google ID token expires naturally in ~1 hour). To also invalidate Auth immediately, disable the user in **Firebase Console → Authentication → Users**.
- **Device crash with offline edits:** Do **not** clear browser storage. Reconnect, expand `<SyncStatusBar />`, tap **Retry now**, and screenshot any `Needs attention` conflict cards.
- **Shared-device logout:** App warns before sign-out if unsynced ops exist, clears protected memory/synced history/sync lock, and retains unsynced ops strictly under their original `ownerUid`.

---

## 6. Operational Risks & Data Deletion Requests
- **Risks:** Free-tier Spark plan has daily read/write caps and no automated PITR; manual backups rely on operator discipline; unencrypted local JSON files expose owner phone numbers and sales data.
- **Deletion requests:** Confirm requester identity → verify project `karavali-feild` → archive required financial audit rows → redact/delete requested PII from `/users`, `/shops`, `/shopPhotos` + Auth record → purge exported local files per retention policy.
