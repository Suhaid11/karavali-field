# Phase 5.6 — Backup & Restore Certification Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Target Emulator Project:** `demo-karavali-feild` (Local Emulator ONLY)  
**Production Safety Status:** `live_disabled` — Zero production exports, backups, imports, or mutations executed on `karavali-feild`; `kinetic-surface-v4flp` hard-blocked.

---

## 1. Objective

Phase 5.6 upgrades the local Emulator environment preflight and orchestration scripts so that:
1. Both **Auth Emulator** (Node.js native, no Java required) and **Firestore Emulator** (requires **JDK 25+**) are cleanly detected and reported.
2. When JDK 25+ is available, the full suite executes both:
   - **18-Collection Business JSON Backup & Restore Drill** (`scripts/backup-restore-drill.mjs`), verifying lossless round-trip restoration and post-restore accounting/inventory reconciliation.
   - **28-Collection Native Emulator `--export-on-exit` / `--import` Drill** (`scripts/full-emulator-export-import-drill.mjs`), verifying full-database snapshot parity across all Field + Business collections.
3. No production data or credentials are ever touched.

---

## 2. Script Upgrades Completed in Phase 5.6

| Script | Phase 5.6 Enhancements | Syntax Verification |
|---|---|---|
| `/scripts/check-emulator-env.mjs` | Added `FIREBASE_AUTH_EMULATOR_HOST` validation, `--auth-only` mode reporting `authEmulator.ready === true` without Java, updated minimum Java requirement to **JDK 25+** (`MIN_JAVA_MAJOR = 25`), enforced `demo-karavali-feild` allowlist and `karavali-feild` / `kinetic-surface-v4flp` blocklist | `node --check`: **PASS** |
| `/scripts/run-emulator-suite.mjs` | Updated `MIN_JAVA_MAJOR = 25`, added `--auth-only` mode (executes real Firebase Auth Emulator on dynamic free port with zero Java dependency), wired full 7-step Emulator pipeline including `tests/emulator/trusted.server.e2e.test.mjs`, JSON 18-collection drill, and Native 28-collection export/import drill | `node --check`: **PASS** |
| `/scripts/backup-restore-drill.mjs` | Preserved Emulator-only target guards (`demo-karavali-feild` + `127.0.0.1`), 18-collection JSON dump/clear/restore + ledger/inventory reconciliation | Verified unchanged & guarded |
| `/scripts/full-emulator-export-import-drill.mjs` | Preserved Emulator-only target guards (`demo-karavali-feild` + `127.0.0.1`), 28-collection native `--export-on-exit` / `--import` parity check | Verified unchanged & guarded |

---

## 3. Observed Execution Results in Current Container

Command executed:
```bash
node scripts/run-emulator-suite.mjs
```

Observed output (exit code `2`):
- `status`: `"BLOCKED (NO_JAVA)"`
- `minJavaMajor`: `25`
- `projectId`: `"demo-karavali-feild"`
- `authEmulator`: Ready on Node.js `v22.24.0` (executed separately via `npm run test:auth-emulator` → **PASS**)
- `jsonBackupRestoreDrill` (18 business collections): **`BLOCKED (NO_JAVA — requires JDK 25+)`**
- `nativeExportImport28ColDrill` (28 full collections): **`BLOCKED (NO_JAVA — requires JDK 25+)`**

---

## 4. Operator Runbook for JDK 25+ Certification Host

On a developer/CI workstation with **OpenJDK 25+** installed (`java -version` showing major version `>= 25`):

```bash
# 1. Verify environment readiness (Auth + Firestore + JDK 25+ + safe demo project)
node scripts/check-emulator-env.mjs

# 2. Execute full 7-step local Emulator certification suite against demo-karavali-feild
#    (Auth Emulator, Rules Emulator, Business Tx Emulator, Trusted Server E2E,
#     18-col JSON Backup/Restore Drill, 28-col Native Export/Import Drill)
npm run test:emulator
```

### Required Acceptance Criteria on JDK 25+ Host
1. `jsonBackupRestoreDrill`: All 18 business collections restored with identical document counts, checksums, Trial Balance (`debits === credits`), and 0-paise inventory reconciliation.
2. `nativeExportImport28ColDrill`: All 28 Field + Business collections exported via `--export-on-exit` and re-imported via `--import` with 100% document count & field parity.
3. Temporary export artifacts cleaned up and zero production calls recorded.

---

## 5. Honest Certification Verdict for Backup & Restore

- **Scripts & Guardrails:** **READY** (syntax-verified, fail-closed on non-demo projects, updated to JDK 25+).
- **Live Execution Proof in This Container:** **`BLOCKED (NO_JAVA — requires JDK 25+)`** — cannot be marked certified until executed on a JDK 25+ host.
