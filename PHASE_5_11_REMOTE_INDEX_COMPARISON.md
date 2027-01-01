# Karavali Field — Phase 5.11 Remote Index Comparison (`karavali-feild-route`)

**Execution Status in Workspace:** `BLOCKED (NO_AUTHORIZED_CREDENTIALS)`  
**Reason:** Neither `gcloud` nor authorized Firebase CLI / Application Default Credentials exist in this workspace container. Per Phase 5.11 rules, remote index state MUST NOT be guessed, mocked, or fabricated.

---

## 1. Local Authoritative Baseline (Verified)

| Artifact | Value |
|---|---|
| Target Production Project | `karavali-feild-route` |
| Firestore Database ID | `(default)` |
| Local File | `firestore.indexes.json` |
| Local Composite Index Count | **22** (reduced from 28 after removing 6 redundant single-field + `__name__` entries) |
| Local `fieldOverrides` Count | **0** (`[]`) |
| Local SHA-256 (`firestore.indexes.json`) | `55e2702e612b564903fc0bd0358762bf13468e1529e30a4a730fef42e17a09da` |
| Local SHA-256 (`firestore.rules`) | `1781c95afe49d576255ec189b5a3df81a47524384181eb8a12584fa367a15aef` |

---

## 2. Owner-Run Remote Index Export & Comparison Procedure

Run these commands from an owner-authorized terminal (e.g., Google Cloud Shell or local workstation after `firebase login` and `gcloud auth application-default login`) — **never** against `karavali-feild` or `kinetic-surface-v4flp`:

```bash
# 1. Create a local untracked snapshot directory
mkdir -p .ops-snapshots

# 2. Export the exact current remote indexes and single-field exemptions from karavali-feild-route
firebase firestore:indexes --project karavali-feild-route > .ops-snapshots/remote-indexes-karavali-feild-route.json

# 3. Record SHA-256 of remote snapshot and local file
sha256sum .ops-snapshots/remote-indexes-karavali-feild-route.json firestore.indexes.json

# 4. Inspect fieldOverrides (MUST have zero exemptions on organizationId, salesmanUid, entryDate, reversalOfId)
node -e '
  const fs = require("fs");
  const remote = JSON.parse(fs.readFileSync(".ops-snapshots/remote-indexes-karavali-feild-route.json", "utf8"));
  const local = JSON.parse(fs.readFileSync("firestore.indexes.json", "utf8"));
  const sig = (i) => `${i.collectionGroup}::${i.queryScope}::${(i.fields || []).map((f) => `${f.fieldPath}:${f.order || f.arrayConfig}`).join("|")}`;
  const rSet = new Set((remote.indexes || []).map(sig));
  const lSet = new Set((local.indexes || []).map(sig));
  console.log("Remote composite count:", rSet.size);
  console.log("Local composite count:", lSet.size);
  console.log("Remote fieldOverrides:", JSON.stringify(remote.fieldOverrides || [], null, 2));
  console.log("\nTo ADD on remote (in local, missing on remote):");
  for (const s of lSet) if (!rSet.has(s)) console.log("  +", s);
  console.log("\nPresent ONLY on remote (potential deletion candidates):");
  for (const s of rSet) if (!lSet.has(s)) console.log("  -", s);
'
```

---

## 3. Comparison & Deletion Safety Checklist (Mandatory Before Deploy)

| Check | Expected Result | Action If Unexpected |
|---|---|---|
| Remote `fieldOverrides` | Empty or zero exemptions disabling `organizationId ASC`, `salesmanUid ASC`, `entryDate DESC`, or `reversalOfId ASC` | **STOP.** Re-enable automatic single-field indexing before deploying `firestore.indexes.json`. |
| Indexes marked **To ADD** | Any missing subset of the 22 composite indexes in `firestore.indexes.json` (especially the 8 active org-scoped indexes on `shops`, `routes`, `visits`, `saleEntries`, `shopChangeLogs`, `saleChangeLogs`) | Expected when deploying Phase 5.10/5.11 indexes for the first time. |
| Indexes marked **Present ONLY on remote** | Empty, OR exclusively a subset of the 6 removed single-field + `__name__` entries (`visits`, `saleEntries`, `journalEntries`) | **STOP immediately** if ANY other production composite index appears in the deletion list; reconcile into `firestore.indexes.json` before deploying. |
| Deploy command | `firebase deploy --only firestore:indexes --project karavali-feild-route` | **NEVER** run bare `firebase deploy`. Inspect every interactive deletion prompt carefully. |
| Post-deploy readiness | All 22 composite indexes report `READY` / `ENABLED` in Firebase Console / `gcloud firestore indexes composite list --project=karavali-feild-route` | Do NOT deploy `firestore.rules` until all required composite indexes reach `READY`. |

---

## 4. Current Recorded Remote State

| Metric | Status |
|---|---|
| Remote index export executed | **NOT EXECUTED — `BLOCKED (NO_AUTHORIZED_CREDENTIALS)`** |
| Remote composite index count | **UNKNOWN (Pending Owner Export)** |
| Remote `fieldOverrides` exemptions checked | **NOT VERIFIED (Pending Owner Export)** |
| Remote deployment executed | **NOT EXECUTED (Awaiting Gates A–E + Owner Approval)** |
