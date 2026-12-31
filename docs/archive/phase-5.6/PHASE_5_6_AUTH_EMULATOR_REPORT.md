# Karavali Field — Phase 5.6 Firebase Auth Emulator Report

**Date:** 29 December 2026 (IST)  
**Target Project:** `demo-karavali-feild` (Local Emulator ONLY — `127.0.0.1:9099`)  
**Execution Status:** **PASS (REAL FIREBASE AUTH EMULATOR EXECUTED LIVE)**

---

## 1. Key Technical Finding

Unlike the Cloud Firestore Emulator (which requires **JDK 25+** and is unavailable in this container), the **Firebase Auth Emulator runs natively on Node.js (`v22.24.0`) via `firebase-tools@15.39.0`** without requiring Java or `firebase login`.

Phase 5.6 added:
- `scripts/check-emulator-env.mjs --auth-only` (validates local `FIREBASE_AUTH_EMULATOR_HOST`, blocks `karavali-feild` and `kinetic-surface-v4flp`, verifies live `authEmulator.ready === true` HTTP signature).
- `scripts/run-emulator-suite.mjs --auth-only` (`npm run test:auth-emulator`) using a temporary dynamically allocated config file (never modifying tracked `firebase.json`).
- `tests/emulator/auth.emulator.test.mjs` exercising REAL Auth Emulator users, custom claims, REST `signInWithPassword` ID tokens, and REAL `firebase-admin/auth` `verifyIdToken(token, true)` verification through the real Express HTTP server (`createTrustedApiApp`).

---

## 2. Synthetic Test Accounts Used (No Real Emails)

| Persona | Synthetic Email | Custom Claim | Authoritative Directory (`users`/`admins`) |
| --- | --- | --- | --- |
| Admin | `admin.test@karavali-field.invalid` | `{ role: 'admin' }` | `admins/{uid}` + `users/{uid} (role: 'admin', active: true)` |
| Salesman A | `salesman-a.test@karavali-field.invalid` | `{ role: 'salesman' }` | `users/{uid} (role: 'salesman', active: true)` |
| Salesman B | `salesman-b.test@karavali-field.invalid` | `{ role: 'salesman' }` | `users/{uid} (role: 'salesman', active: true)` |
| Role Conflict | `conflict.test@karavali-field.invalid` | `{ role: 'admin' }` | `users/{uid} (role: 'salesman', active: true)` — deliberate mismatch |

---

## 3. Verified Live Auth Emulator Scenarios

| # | Scenario Tested Against REAL Auth Emulator (`127.0.0.1:9099`) | Expected Result | Observed Result |
| --- | --- | --- | --- |
| 1 | `check-emulator-env.mjs --auth-only` project & host signature guard | `AUTH_EMULATOR_SAFE_OK` | **PASS** (`host=127.0.0.1:9099 project=demo-karavali-feild`) |
| 2 | Admin real ID token verified via `adminAuth.verifyIdToken(token, true)` on `POST /api/business/trusted-post/commit` (`opening_stock`) | HTTP `201`, `actorUid` derived from token | **PASS** |
| 3 | Salesman A real ID token on `GET /api/business/salesman/catalog` | HTTP `200`, zero `purchaseCostPaise` / cost value | **PASS** |
| 4 | Salesman B real ID token spoofing `?salesmanUid=<salesmanA.uid>` | HTTP `403 CROSS_SALESMAN_ACCESS_DENIED` | **PASS** |
| 5 | Conflict user (Auth claim `admin` vs directory `salesman`) | HTTP `403 ROLE_CONFLICT` (fail-closed) | **PASS** |
| 6 | Token revocation (`adminAuth.revokeRefreshTokens(salesmanB.uid)`) + reuse of prior token | HTTP `401 AUTH_TOKEN_REVOKED` | **PASS** |
| 7 | Disabled account (`adminAuth.updateUser(salesmanA.uid, { disabled: true })`) + reuse of prior token | HTTP `401 AUTH_USER_DISABLED` | **PASS** |
| 8 | Invalid/forged Bearer JWT | HTTP `401 AUTH_TOKEN_INVALID` | **PASS** |

---

## 4. Honest Layer Boundary Statement

In `npm run test:auth-emulator` (`--auth-only`), **authentication, custom claims, ID token minting, token revocation, user disabling, and `firebase-admin/auth` verification are 100% REAL Firebase Auth Emulator execution**. Because Cloud Firestore Emulator requires JDK 25+ (absent in this container), the document store backing `tests/emulator/auth.emulator.test.mjs` uses `InMemoryTxStore`. Full simultaneous Auth Emulator + Cloud Firestore Emulator execution is implemented in `tests/emulator/trusted.server.e2e.test.mjs` and remains **`BLOCKED (NO_JAVA — requires JDK 25+)`** in this container.
