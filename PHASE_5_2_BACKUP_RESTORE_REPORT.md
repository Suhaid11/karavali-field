# Karavali Field — Phase 5.2 Backup & Restore Drill Report

**Date:** 2026-12-28  
**Synthetic Firestore Emulator Export/Import Drill:** **`BLOCKED (NO_JAVA)`**  
**Production Backup / Export:** **`NOT RUN` (strictly prohibited in Phase 5.2)**

> **Honest Status Notice:** This drill was **not executed** in this container because Java (`NO_JAVA`) is required to launch the Firestore Emulator. No production Firestore export, backup, or write was attempted.

---

## 1. Exact Synthetic Emulator Drill Procedure (Run on a Java-Capable Machine)

Use only the isolated demo project **`demo-karavali-feild`**. Never target `kinetic-surface-v4flp` or production `karavali-feild`.

```bash
# 1. Start Firestore Emulator seeded with an empty isolated dataset
firebase emulators:start --only firestore --project demo-karavali-feild \
  --export-on-exit=./.emulator-backup-drill

# 2. In a second terminal, run synthetic test transactions against 127.0.0.1:8080
#    and record document counts + trial balance + balance sheet + stock ledger checksums.

# 3. Stop the emulator cleanly (writes metadata + collections to ./.emulator-backup-drill)

# 4. Restart emulator importing the saved snapshot
firebase emulators:start --only firestore --project demo-karavali-feild \
  --import=./.emulator-backup-drill

# 5. Re-verify:
#    - Exact document counts across all 18 Business + 10 Phase 1–4 collections
#    - Trial balance, Balance Sheet, and Stock Ledger match pre-export checksums
#    - Manifest contentChecksum matches via verifyMigrationManifestIntegrity()
#    - Clean up ./.emulator-backup-drill after recording evidence
```

## 2. Production Backup Reminder
- Phase 4.1 `/DATA_RECOVERY_RUNBOOK.md` documents the production recovery procedure.
- Note: JSON snapshots exported from the Sheet UI are convenience reports only and are **not** full database backups.
- **Gate Status:** **`BLOCKED (NO_JAVA)`** for emulator drill; **`NOT RUN`** for production backup verification.
