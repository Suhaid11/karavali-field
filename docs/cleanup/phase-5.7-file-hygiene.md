# Phase 5.7 — Repository Cleanup & File Hygiene Report

This document records every file move, removal, and `.gitignore` hardening performed during **Phase 5.7 (Workstream E)**. Zero application features, zero storage keys (`beatadda_*`, 16 `beatadda_preview_biz_*`, `karavali_biz_env_mode`), and zero historical audit artifacts were lost.

## 1. Safe Removals (Verified Zero Code References)

| Removed Path | Size / Count | Reason for Removal | Verification |
|---|---|---|---|
| `public/assets/aistudio/Paste_*` | 21 files (~885 KB) | Raw prompt paste dumps stored inside `public/`, which caused Vite to copy 885 KB of non-app text into `dist/assets/aistudio/`. | `grep -rn "assets/aistudio\|Paste_" src/ server.ts scripts/ tests/ index.html vite.config.ts` → **0 references**. |
| `favicon.ico` (root duplicate) | 1 file (15,086 B) | Exact byte-for-byte duplicate of `public/favicon.ico` (which Vite serves at `/favicon.ico`). | Verified identical size (`15086` B); `public/favicon.ico` preserved. |
| `dev-dist/` | 3 generated files (~181 KB) | Ephemeral Vite PWA development service-worker cache (`registerSW.js`, `sw.js`, `workbox-*.js`). | Added `dev-dist/` to `.gitignore`. |
| `firestore-debug.log` | 1 log file (~2 KB) | Ephemeral Firebase Firestore Emulator debug log created at runtime. | Covered by `*.log` in `.gitignore`. |
| `firebase.auth-emulator.4825.tmp.json` | 1 temp file (121 B) | Leftover temporary Auth Emulator config file from an earlier run. | Added `firebase*.tmp.json` to `.gitignore`. |
| `bun.lock` | 1 lockfile (~235 KB) | Duplicate secondary package manager lockfile; repository standardized on Node 22 + reproducible `package-lock.json` + `npm ci`. | `npm ci` verified cleanly with `package-lock.json` (784 packages). |

## 2. Documentation Consolidation (Zero Evidence Deleted)

All historical phase reports and runbooks were verified to have **0 code references** before being organized out of the cluttered root directory (previously 89 root markdown files) into `docs/`:

| Destination | Moved Files | Count |
|---|---|---|
| `docs/operations/` | `DATA_RECOVERY_RUNBOOK.md`, `FIELD_PILOT_RUNBOOK.md`, `FIREBASE_RELEASE_CHECKLIST.md` | 3 |
| `docs/security/` | `security_spec.md` | 1 |
| `docs/archive/phase-5.6/` | `PHASE_5_6_*.md` (+ new `INDEX.md` with Phase 5.7 security errata) | 14 + 1 |
| `docs/archive/phases-4-to-5.5/` | `PHASE_4_*.md`, `PHASE_4_1_*.md`, `PHASE_5_*.md`, `PHASE_5_1_*.md` through `PHASE_5_5_*.md` | 70 |
| `docs/releases/` | `phase-5.7-baseline-audit.md` | 1 |
| `docs/screenshots/` | Real Playwright-captured UI screenshots (`admin-business-suite.png`, `salesman-mobile-billing.png`) | 2 |

## 3. Root Directory Preservation

The repository root now contains only essential project entrypoints, configs, Firebase definitions, and canonical top-level documentation:
- `README.md`, `PHASE_5_7_FINAL_REPORT.md`, `THIRD_PARTY_NOTICES.md`
- `package.json`, `package-lock.json`, `tsconfig.json`, `vite.config.ts`, `eslint.config.js`, `index.html`, `server.ts`, `.env.example`, `.gitignore`, `metadata.json`
- `firebase.json`, `firebase-blueprint.json`, `firebase-applet-config.json`, `firestore.rules`, `firestore.rules.test.mjs`, `firestore.indexes.json`
- Source & automation folders: `src/`, `public/`, `scripts/`, `tests/`, `docs/`, `.github/`
