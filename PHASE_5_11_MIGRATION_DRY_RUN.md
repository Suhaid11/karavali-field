# Karavali Field — Phase 5.11 Production Backup & Migration Dry-Run Report

**Execution Status in Workspace:** `BLOCKED (NO_AUTHORIZED_CREDENTIALS)`  
**Reason:** No `gcloud` CLI or authorized Application Default Credentials (ADC) exist in this workspace container. Zero live reads, backups, or writes were executed against `karavali-feild` or `karavali-feild-route`.

---

## 1. Strict Project Boundaries

| Project ID | Permitted Role in Phase 5.11 | Enforcement in Code |
|---|---|---|
| `demo-karavali-feild` | Local & CI Emulator testing only | Hard-blocked by `scripts/migrate-org-production.mjs` (`EMULATOR_PROJECT_USE_EMULATOR_SCRIPT`) |
| `karavali-feild` | **Read-only inventory ONLY** | Hard-blocked on `--apply` (`LEGACY_PROJECT_READ_ONLY`) |
| `karavali-feild-route` | **Sole approved production apply target** (after backup + dry-run approval) | Requires BOTH `--project=karavali-feild-route` AND `--confirm-project=karavali-feild-route` |
| `kinetic-surface-v4flp` | **Permanently forbidden** | Hard-blocked on both dry-run and `--apply` (`FORBIDDEN_PROJECT_BLOCKED`) |

---

## 2. Mandatory Pre-Migration Sequence (Owner-Executed)

### Step 1 — Authenticate via Application Default Credentials (No Downloaded JSON Keys)
```bash
gcloud auth login
gcloud auth application-default login
gcloud auth application-default set-quota-project karavali-feild-route
```

### Step 2 — Run Read-Only 28-Collection Inventory Across Both Projects
```bash
node scripts/inventory-live-projects.mjs --compare --output=.ops-snapshots/PHASE_5_11_LIVE_INVENTORY.md
```
**Source-of-Truth Gate:** Inspect `.ops-snapshots/PHASE_5_11_LIVE_INVENTORY.md` to confirm whether real operational shops, routes, users, and master records live in `karavali-feild-route` or still reside in `karavali-feild`. **STOP** if source-of-truth is ambiguous or if `karavali-feild` holds records missing from `karavali-feild-route`.

### Step 3 — Create & Verify a Real Production Firestore Backup (Owner-Owned Bucket)
*Note: Local Emulator backups are NOT acceptable proof of a production backup.*
```bash
# Replace <OWNER_BACKUP_BUCKET> with the business-owned GCS bucket (uniform bucket-level access, retention enabled)
export BACKUP_PREFIX="gs://<OWNER_BACKUP_BUCKET>/karavali-feild-route/phase-5-11-$(date -u +%Y%m%dT%H%M%SZ)"

gcloud firestore export "$BACKUP_PREFIX" \
  --project=karavali-feild-route \
  --database="(default)"

# Verify export operation completed with state=SUCCESSFUL and preserve metadata
gcloud firestore operations list --project=karavali-feild-route --limit=5
gsutil ls -l "$BACKUP_PREFIX"
```

### Step 4 — Execute Production Backfill Dry-Run (Default Read-Only Mode)
`scripts/migrate-org-production.mjs` defaults to **dry-run** (zero writes) and enforces an explicit collection allowlist excluding system/ephemeral collections (`activeVisits`, `idempotencyKeys`, `migrationManifests`):

```bash
node scripts/migrate-org-production.mjs \
  --project=karavali-feild-route \
  --collections=users,admins,shops,routes,visits,saleEntries,shopChangeLogs,saleChangeLogs,dailyCloseouts,businessSettings,parties,items,warehouses,salesDocuments,purchaseDocuments,payments,expenses,cashBankAccounts,cashBankTransfers,stockMovements,stockBalances,accounts,journalEntries,documentSequences,businessAuditLogs \
  --json > .ops-snapshots/phase-5-11-dry-run.json
```

---

## 3. Five-Category Classification Review Gate

Before approving `--apply`, the owner MUST inspect `.ops-snapshots/phase-5-11-dry-run.json` across all five classification categories enforced by `classifyLegacyDocument()` and `buildProductionBackfillPlan()`:

| Category | Meaning | Planned Action on `--apply` | Owner Verification Required |
|---|---|---|---|
| `already_tagged_default_org` | Document already carries `organizationId: "org_karavali_default"` | **SKIP** (idempotent no-op) | Confirm count matches expected tagged docs |
| `tagged_other_org` | Document belongs to a different `organizationId` | **SKIP** (never overwritten) | Confirm zero cross-org contamination |
| `legacy_untagged_attributable` | Document lacks `organizationId`, passes structural & attribution checks | **UPDATE** (`{ organizationId: "org_karavali_default" }` only) | Verify creator/route/timestamp provenance & before/after SHA-256 hashes |
| `ownership_uncertain` | Conflicting `ownerUid`/`createdByUid`, unknown shop status, or unattributable structure | **SKIP** (never auto-tagged) | Review each skipped document ID manually; do NOT blind-tag |
| `system_or_ephemeral` | `activeVisits`, `idempotencyKeys`, `migrationManifests` | **BLOCKED BY DEFAULT** | Excluded unless explicitly opted in after separate review |

*Note: Firebase Auth identities are NEVER migrated automatically by this script.*

---

## 4. Controlled `--apply` Command (Only After Explicit Owner Approval)

```bash
node scripts/migrate-org-production.mjs \
  --project=karavali-feild-route \
  --confirm-project=karavali-feild-route \
  --collections=<APPROVED_COMMA_SEPARATED_COLLECTIONS> \
  --apply \
  --json > .ops-snapshots/phase-5-11-apply-manifest.json
```

### Rollback Plan
1. Re-run `scripts/migrate-org-production.mjs` in dry-run mode immediately after `--apply` to verify `0` remaining `legacy_untagged_attributable` documents (idempotency check).
2. If an unexpected regression occurs, restore the affected collection(s) from the verified Step 3 GCS snapshot (`$BACKUP_PREFIX`) via `gcloud firestore import` and preserve `.ops-snapshots/phase-5-11-apply-manifest.json` (which records per-document before/after SHA-256 hashes).

---

## 5. Current Recorded Dry-Run Evidence

| Gate | Status |
|---|---|
| Live 28-collection read-only inventory (`karavali-feild` vs `karavali-feild-route`) | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Real production GCS backup verified | **NOT EXECUTED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Live migration dry-run executed on `karavali-feild-route` | **BLOCKED (`NO_AUTHORIZED_CREDENTIALS`)** |
| Live migration `--apply` executed | **NOT EXECUTED (Awaiting Owner Approval)** |
| Unit test verification of 5-category classifier, project locks & SHA-256 planner | **PASS** (`src/utils/phase510Ops.test.ts` & `src/utils/phase511IndexAudit.test.ts`) |
