# Karavali Field — Phase 5.4 Emulator Environment Report

**Date:** 2026-12-29  
**Overall Emulator Status:** **`BLOCKED (NO_JAVA)`**

## 1. Runtime Probe Results
| Check | Result |
|---|---|
| Node.js | `v22.24.0` |
| Firebase CLI | `15.39.0` |
| Minimum Java required by Firebase CLI (`commandUtils.js`) | Java **21+** (target **25**) |
| Java installed in container | **NOT FOUND (`NO_JAVA`)** |
| Silently installing Java/system packages | **NOT PERFORMED** (prohibited) |
| Git repository / `.github/workflows` | `NO_GIT` / `NO_GITHUB_WORKFLOWS` |

## 2. Port `8080` Proxy / Conflict Finding
During Phase 5.4 negative-guard execution:
```text
REJECTED unreachable 8080 => BLOCKED: Service at 127.0.0.1:8080 is an HTTP web/proxy server (nginx/1.22.1), NOT the Firestore Emulator.
```
This proves two things:
1. `checkFirestoreEmulatorSignature()` in `scripts/check-emulator-env.mjs` correctly rejects `nginx/1.22.1` on `127.0.0.1:8080` rather than mistaking it for the Firestore Emulator.
2. Hardcoding port `8080` is unsafe in this container. Tracked `firebase.json` was **not** modified; instead `scripts/run-emulator-suite.mjs` dynamically selects a verified free local port from `[8085, 8086, 8088, 8090, 8180, 8280, 8380]` (or an ephemeral port `!= 8080`) and writes a temporary `firebase.emulator.<pid>.tmp.json` deleted in `finally`.

## 3. Fail-Closed Guard Negative Checks (`scripts/check-emulator-env.mjs`)
All 6 negative checks passed (rejected as required):
- Missing `FIRESTORE_EMULATOR_HOST` → `REJECTED`
- Remote host `firestore.googleapis.com:443` → `REJECTED`
- Production project `karavali-feild` → `REJECTED`
- Forbidden project `kinetic-surface-v4flp` → `REJECTED`
- Unknown project `foo-bar` → `REJECTED`
- Non-Emulator HTTP server (`nginx/1.22.1`) on `127.0.0.1:8080` → `REJECTED`

## 4. Dynamic Suite Runner (`scripts/run-emulator-suite.mjs`)
Executed directly in this container (`node scripts/run-emulator-suite.mjs`):
- Exited cleanly with **`RUNNER_EXIT=2`**
- JSON output reported **`"status": "BLOCKED (NO_JAVA)"`**, marking all 4 dynamic suites honestly as `BLOCKED (NO_JAVA)`.

## 5. Reproducible Local Operator Runbook (When Java 21+ Is Available)
```bash
java -version                    # Verify Java 21+ (or 25)
node scripts/run-emulator-suite.mjs
```
The runner sequentially executes against `demo-karavali-feild` on a free local port (avoiding `8080`):
1. `firestore.rules.test.mjs`
2. `tests/emulator/firestore.business.integration.test.mjs`
3. `scripts/backup-restore-drill.mjs` (18 Business collections, JSON snapshot)
4. `scripts/full-emulator-export-import-drill.mjs --phase=seed` with `--export-on-exit` (all 28 collections)
5. `scripts/full-emulator-export-import-drill.mjs --phase=verify` with `--import` (all 28 collections)
