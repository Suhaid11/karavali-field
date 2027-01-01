# Firestore Data Diagnostics & Troubleshooting Runbook (Phase 5.9)

## 1. Purpose

This runbook explains how to diagnose why Firestore data fails to load across devices, browsers, or Admin accounts in Karavali Field, using the **Admin-only System Diagnostics Panel** and the **11-state error classification model** introduced in Phase 5.9.

**Core Guarantee:** Karavali Field NEVER converts Firestore read failures into empty datasets (`[]`) or misleading "No shops yet" states. Every query failure is classified, displayed in-context, and recorded in System Diagnostics.

---

## 2. Admin-Only System Diagnostics Panel

Location: **Settings -> System Diagnostics (Admin Only)** (`src/components/SystemDiagnosticsPanel.tsx`).

> **Role Guard:** This panel is rendered exclusively for verified Admins (`currentUser.role === 'admin'`). Salesmen never see diagnostic metadata.

> **Secret Safety:** `sanitizeDiagnosticsPayload` (`src/utils/firestoreDiagnostics.ts`) strips any key matching `apiKey`, `token`, `secret`, `password`, `authorization`, `credential`, or `privateKey`. Firebase API keys, ID tokens, and refresh tokens are never displayed or logged.

### What It Displays
1. **Firebase & Repository Identity:**
   - Runtime `firebaseApp.options.projectId` (expected: `karavali-feild-route` in web app; `demo-karavali-feild` in emulator).
   - Firestore Database ID (`(default)`).
   - Auth Domain (`karavali-feild-route.firebaseapp.com`).
   - Environment Mode (`firebase`, `emulator`, or `preview`).
   - Active Repository (`FirestoreRepository` vs `PreviewLocalStorageRepository`).
   - Browser online/offline connectivity status.
2. **Authoritative Identity & Organisation:**
   - Authenticated Firebase UID.
   - Active `organizationId` (canonical default: `org_karavali_default`).
   - Resolved role, Auth Custom Claim `role`, `admins/{uid}` active flag, and `users/{uid}` active flag.
   - Trusted Server API health status (`/api/health`: `disabled` with `fail_closed:mode_not_enabled` when `KARAVALI_TRUSTED_POST_MODE=live_disabled`).
3. **Collection Query Status Table:**
   - Live status for `shops`, `routes`, `visits`, `saleEntries`, and `users`.
   - Shows exact query scope, 11-state classification badge, document count, data source (`server`, `cache`, or `local`), raw Firestore error code (if any), and last sync timestamp.
4. **Interactive Actions:**
   - **Refresh Permissions:** Calls `currentUser.getIdToken(true)` and re-reads `users/{uid}` and `admins/{uid}` to pick up newly provisioned custom claims without signing out.
   - **Test Server Read:** Executes `getDocsFromServer(...)` against the active organisation's `shops` query to distinguish true server connectivity from stale local IndexedDB cache.

---

## 3. Complete 11-State Error Classification Reference

Implemented in `src/utils/firestoreDiagnostics.ts` (`classifyFirestoreError`):

| State | Trigger / Root Cause | User-Facing Symptom | Recommended Fix |
|---|---|---|---|
| `loading` | Initial subscription pending | Spinner / loading state | Wait for initial snapshot; if stuck >10s, check network. |
| `loaded_records` | Server/cache returned >= 1 doc | Normal populated view | Check `Source` column (`server` vs `cache`) if data seems stale. |
| `loaded_empty` | Query succeeded with 0 docs | Empty state ("No shops found") | Confirm `projectId` and `organizationId` match across devices. |
| `permission_denied` | Firestore `permission-denied` | Red diagnostic banner + error card (NOT empty list) | Check `tokenClaimRole`, `admins/{uid}.active`, `users/{uid}.active`, and `organizationId`. Ensure Phase 5.9 `firestore.rules` are deployed to `karavali-feild-route`. |
| `auth_expired` | `unauthenticated` / expired/revoked token | Red auth banner | Click **Refresh Permissions** or sign out and sign in again. |
| `org_membership_missing` | `ORGANIZATION_MISMATCH` / missing or conflicting `organizationId` | Blocking **Account Provisioning Incomplete** screen | Re-provision the user via Admin SDK so `users/{uid}`, `admins/{uid}`, and custom claims share the exact same `organizationId`. |
| `wrong_project` | Runtime `projectId` != expected project ID | Project mismatch warning | Verify both phones opened the exact same published URL and build (`karavali-feild-route`). Do NOT mix `karavali-feild` and `karavali-feild-route`. |
| `missing_index` | Firestore `failed-precondition` ("requires an index") | Red index error with code | Deploy `firestore.indexes.json` to `karavali-feild-route` (`firebase deploy --only firestore:indexes`). |
| `network_unavailable` | Offline browser or `unavailable` / `deadline-exceeded` | Offline/network warning | Verify mobile data/Wi-Fi and re-run **Test Server Read**. |
| `trusted_server_unavailable` | HTTP `503` (`TRUSTED_POSTING_UNAVAILABLE`) | Explicit 503 notice (e.g., Business posting or remote claim update) | Expected in `live_disabled` mode; financial posting & remote Admin claim updates require the trusted server backend to be explicitly enabled. |
| `preview_local` | User clicked **Explore with sample data** | Persistent top **Preview Mode (Local Browser Storage)** banner | Data stays only in this browser's `localStorage`. Sign in with Google to use shared Firebase Firestore data. |

---

## 4. Multi-Device Verification Checklist ("Admin A vs Admin B")

When Admin B cannot see records created by Admin A on another phone/browser:

1. **Check Preview vs Firebase:** Confirm neither device shows the amber **Preview Mode (Local Browser Storage)** banner.
2. **Compare Project ID & Database ID:** Open **Settings -> System Diagnostics** on both devices. Both MUST show:
   - `Firebase Project ID`: `karavali-feild-route`
   - `Firestore Database ID`: `(default)`
3. **Compare Organisation ID:** Both Admins MUST show the exact same `Active Organisation ID` (e.g., `org_karavali_default`).
4. **Verify Admin B Provisioning:** Check `Auth Custom Claim Role: admin`, `admins/{uid} Active: true`, and `users/{uid} Active: true`. If Admin B was just promoted, tap **Refresh Permissions** (or sign out and back in) to mint a fresh ID token with `{ role: "admin" }`.
5. **Check Query Source (`server` vs `cache`):** Tap **Test Server Read** on Admin B's phone.
   - If `permission-denied`: rules or custom claims are missing/stale.
   - If `failed-precondition`: composite indexes from `firestore.indexes.json` have not yet been deployed to `karavali-feild-route`.
   - If `0` records from server while Admin A has records: verify Admin A's records are in `karavali-feild-route` (and not in Preview `localStorage` or the legacy `karavali-feild` project).

---

## 5. Read-Only Schema Inventory & Emulator Migration Script

Script path: `scripts/migrate-org-and-shops.mjs`

### Read-Only Inventory (Default `--dry-run`)
Inspects all 25 core collections for missing `organizationId`, distinct `organizationId` values, legacy `pending_approval` / `approved` shop counts, missing route references, and unclassifiable documents:

```bash
# Against local Firestore Emulator (demo-karavali-feild)
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 \
  node scripts/migrate-org-and-shops.mjs --project=demo-karavali-feild --dry-run --json
```

### Guarded `--apply` Mode (Emulator-Only)
`--apply` backfills missing `organizationId` values (and optionally normalizes legacy `pending_approval` shops with `--normalize-pending-shops`) **STRICTLY** against `demo-karavali-feild` with `FIRESTORE_EMULATOR_HOST` set:

```bash
FIRESTORE_EMULATOR_HOST=127.0.0.1:8085 \
  node scripts/migrate-org-and-shops.mjs --project=demo-karavali-feild --apply --normalize-pending-shops
```

**Hard Safety Guards:**
- `kinetic-surface-v4flp` is hard-blocked in ALL modes (`FORBIDDEN_PROJECT_BLOCKED`).
- `karavali-feild` and `karavali-feild-route` are hard-blocked from `--apply` (`LIVE_MIGRATION_BLOCKED`).
- Running `--apply` without `FIRESTORE_EMULATOR_HOST` throws `EMULATOR_HOST_REQUIRED`.
- Never run unbacked migrations against live production Firestore; always take a native Firestore export backup first.
