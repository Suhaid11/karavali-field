# Karavali Field — Phase 5.5 Firebase Account Verification Report

**Date:** 29 December 2026 (IST)  
**Approved Production Project ID:** `karavali-feild` (DO NOT TOUCH / `live_disabled`)  
**Local Emulator Project ID:** `demo-karavali-feild`  
**Forbidden Project ID:** `kinetic-surface-v4flp`

---

## 1. Canonical Firebase Account Identity Check

| Verification Field | Observed Value | Status |
|---|---|---|
| Prompt input `CANONICAL_FIREBASE_ACCOUNT_EMAIL` | Literal placeholder `[INSERT EXACT EMAIL ALREADY PROVIDED TO FIREBASE ADMIN]` (unpopulated) | **BLOCKED — NOT PROVIDED** |
| Local Firebase CLI `firebase login:list` | `⚠ No authorized accounts, run "firebase login"` | **BLOCKED — NO AUTHENTICATED CLI SESSION** |
| Authenticated cloud Firebase CLI commands executed | **0** (explicitly skipped to prevent unverified cloud access) | **SAFE / COMPLIANT** |
| Hardcoded Admin email in app code or `firestore.rules` | **None** — role enforcement relies strictly on `users/{uid}.role` / Firebase Auth custom claims (`request.auth.token.role`), never a hardcoded email | **COMPLIANT** |

---

## 2. Hard Safety Rules Observed

1. **No Guessing or Fabrication:** Because `CANONICAL_FIREBASE_ACCOUNT_EMAIL` was supplied as an unpopulated placeholder, no email address was guessed, invented, or embedded anywhere in code, tests, rules, or documentation.
2. **No Cloud CLI Mutations:** No `firebase deploy`, `firebase projects:list`, `firebase firestore:indexes`, `firebase auth:export`, or `gcloud` cloud commands were run.
3. **No Production Project Writes:** `karavali-feild` was never connected to, read from, or written to. `live_disabled` remains the hard default in `src/utils/businessEnv.ts` and `src/repositories/firestoreBusinessRepository.ts`.
4. **Forbidden Project Guard Active:** `kinetic-surface-v4flp` (present only in the untouched platform-provisioned `firebase-applet-config.json`) is permanently rejected by `FORBIDDEN_FIREBASE_PROJECT_ID` in `src/utils/businessEnv.ts` and verified by unit tests in `src/utils/businessRepository.test.ts`.

---

## 3. Exact Operator Steps Required Outside This Container

Before any future live rollout to `karavali-feild`:
1. Confirm the exact canonical Firebase account email already provisioned as Admin for `karavali-feild`.
2. Authenticate on an operator workstation with `firebase login` and confirm `firebase login:list` shows **only** the expected canonical account.
3. Verify `firebase use karavali-feild` (never `kinetic-surface-v4flp`).
4. Install JDK 21+ locally and pass all 4 local Emulator suites against `demo-karavali-feild` (`node scripts/run-emulator-suite.mjs`).
5. Ensure Firebase Auth custom claim `{ role: "admin" }` (and matching `users/{uid}` document with `role: "admin"`) is set for the canonical Admin UID through the Firebase Admin SDK — never by hardcoding an email in client code or `firestore.rules`.
