# Karavali Field — Phase 5.3 Security & Rules Emulator Report (`PHASE_5_3_SECURITY_EMULATOR_REPORT.md`)

**Static Lint:** `PASS` (`npm run rules:lint`, 0 errors)  
**Rules Emulator Execution (`npm run test:rules`):** `BLOCKED (NO_JAVA)`

## 1. Rules Integrity
- **File:** `firestore.rules` (untouched in Phase 5.3)
- **SHA-256:** `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`
- Matches Phase 5.2 byte-for-byte. All 18 Business collections remain secured by explicit match blocks with root deny-all fallback.

## 2. Fail-Closed Guard Verification (`scripts/check-emulator-env.mjs`)
Every negative safety check was executed directly and verified to exit with code `1`:
| Guard Test | Result |
|---|---|
| Missing `FIRESTORE_EMULATOR_HOST` | `EXPECTED_FAIL_NO_HOST=1` |
| Remote host `example.com:8080` | `EXPECTED_FAIL_REMOTE=1` |
| Forbidden project `kinetic-surface-v4flp` | `EXPECTED_FAIL_FORBIDDEN=1` |
| Live project `karavali-feild` | `EXPECTED_FAIL_LIVE=1` |
| Non-Emulator service (`nginx/1.22.1` on `127.0.0.1:8080`) | `EXPECTED_FAIL_NGINX=1` |

The HTTP signature probe (`checkFirestoreEmulatorSignature`) rejects HTML/nginx servers and requires the literal Firestore Emulator root response (`"Ok"`), eliminating false positives against unrelated local servers.

## 3. Operator Runbook (Requires Java 21+ / Target 25)
Because this container has `NO_JAVA` and no `.github/workflows/` CI configuration exists, run locally on a workstation with **Java 21+** (Node 22, Firebase CLI `15.39.0`):
```bash
java -version # Must be >= 21 (target 25)
npm run rules:lint
npm run test:rules
npm run test:emulator:business
npm run drill:emulator:backup
```
If port `8080` is already in use locally, override the emulator port in a temporary copy of `firebase.json` (do NOT point scripts at any non-local host or non-`demo-` project ID).
