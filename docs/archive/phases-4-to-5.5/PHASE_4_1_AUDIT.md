# Karavali Field — Phase 4.1 Release Gate Audit

**Date:** 2026-12-28  
**Milestone:** Phase 4.1 — Final Release Gate, Security Verification & Production Deployment Readiness  
**Target Production Project:** `karavali-feild`  
**Platform-Managed Container Project:** `kinetic-surface-v4flp` (**DO NOT DEPLOY TO**)

---

## 1. Firebase Project-ID Mismatch Investigation

A full repository search for `karavali-feild`, `kinetic-surface-v4flp`, `firebase-applet-config`, and `ai-studio-43e4f6db` was performed across source code, config files, scripts, and docs:

| File / Area | Project ID Found | Role / Purpose | Risk |
|---|---|---|---|
| `/src/firebase.ts` | `karavali-feild` | Hardcoded Firebase Web SDK config (`initializeApp`, default `(default)` database). | **Runtime & production build connect here.** |
| `/src/App.tsx` (line 452) | `karavali-feild` | User-facing troubleshooting message if profile fails to load. | Matches runtime project. |
| `/firebase-applet-config.json` | `kinetic-surface-v4flp` (`ai-studio-43e4f6db-b3b9-4d32-aa00-b83e861b17ea`) | AI Studio platform-managed config for the workspace container. **Not imported by any file in `src/`.** | **High ops risk only if a platform deploy/RPC command runs blindly.** Preserved untouched as platform-managed config. |
| `/firebase.json` (added Phase 4.1) | None (no alias) | Configures Firestore `rules`, `indexes`, and local emulator (`127.0.0.1:8080`, `singleProjectMode: true`). No hosting target. | **Safe.** Forces explicit `--project=...` on every CLI deploy command. |
| `/.firebaserc` | Absent | Intentionally NOT created. | **Safe.** Prevents accidental default deploys to either project. |
| `/package.json` | None | Added `test:unit`, `rules:lint`, and `test:rules` scripts only. Zero deploy scripts. | **Safe.** |
| `/firestore.rules.test.mjs` | `demo-karavali-feild` (updated Phase 4.1) | Isolated emulator-only project ID with `demo-` prefix. | **Safe.** Cannot reach production Firestore. |
| `/.env.example` | None | Documents optional `GEMINI_API_KEY`, `APP_URL`, and commented self-hosted routing/geocoding URLs. Zero secrets committed. | **Safe.** |

**Conclusions:**
1. The running app and `vite build` output connect **exclusively to `karavali-feild`**.
2. AI Studio platform tools/publishing may read `firebase-applet-config.json` (`kinetic-surface-v4flp`), so it must **not** be deleted or hand-edited, and **no** AI Studio `DeployRules` RPC may be called for production.
3. All manual CLI deployments must explicitly pass `--project=karavali-feild`.

---

## 2. Firestore Security Rules Review & Emulator Readiness

- **ESLint security check (`npx eslint firestore.rules`):** Passed (0 errors, 0 warnings).
- **Rules coverage reviewed across all 10 collections:** `/admins`, `/users`, `/shops`, `/shopPhotos`, `/shopChangeLogs`, `/routes`, `/visits`, `/activeVisits`, `/saleEntries`, `/saleChangeLogs`.
- **Key protections confirmed in `/firestore.rules`:**
  - Default-deny root rule (`match /{document=**} { allow read, write: if false; }`).
  - `isVerified()` + `isActiveUser()` gate on every operational collection (`shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`).
  - Non-admin user creation locked to `role == 'salesman'`, `active == false`, matching `email`.
  - Salesmen cannot escalate `role`, flip `active`, write `/admins`, edit routes, or modify others' shops/photos/visits/sales.
  - `shopChangeLogs` and `saleChangeLogs` are append-only (`update: false`, `delete: false`), admin-readable only, actor-verified (`changedByUid`, `changedByRole`, `request.time`).
  - `visits` enforce server timestamps (`request.time`), `isTodayIst`, route assignment match, exact shop coordinate match, single open visit lock via `/activeVisits/{uid}`, and required reasons for flags/skips/no-sale.
  - `saleEntries` block creation on `skipped` visits (`status in ['open', 'visited', 'no_sale']`), validate non-negative bounded amounts, no overpayment, exact balance match (`±0.005`), and same-day IST edit window for salesmen (admin anytime).
- **Emulator environment check:**
  - `firebase` CLI `15.39.0` is installed.
  - `@firebase/rules-unit-testing` is now installed as a **devDependency** (reason: required by `firestore.rules.test.mjs`; never bundled into `dist/`).
  - `/firebase.json` now explicitly binds `firestore.rules` and `firestore.indexes.json` to the local emulator.
  - **Container blocker:** Java (`java` / `javac`) is **not installed** in this container (`find /usr/lib/jvm` empty). Emulator execution is honestly recorded as **Blocked** until run on a machine/CI runner with JRE/JDK 11+.
- **Last known production rules diff:** No live export from `karavali-feild` exists inside this workspace; operator must save the currently active rules from Firebase Console before publishing (documented in `/FIREBASE_RELEASE_CHECKLIST.md`).

---

## 3. Daily Closeout Query Truncation Audit

- **Previous gap:** Live listeners in `src/App.tsx` used `limit(300)` (admin visits) and `limit(500)` (admin sales) without `orderBy`, risking silent financial truncation.
- **Phase 4.1 remediation:** Implemented deterministic cursor pagination (`/src/utils/pagination.ts` + `src/App.tsx`) using `orderBy(documentId())` + `startAfter(cursor)` + `limit(250)` when the **Sheet** tab opens:
  - Uses `__name__` (`documentId()`) so **legacy documents missing `routeDate` or `updatedAt` are never excluded**.
  - Deduplicates strictly by `id` and merges newer live-listener updates cleanly via `mergeRecordsById`.
  - Masks KPI totals and disables Excel/JSON exports while loading or on error so partial figures are never displayed as final totals.
  - Sets an explicit safety cap (`80` pages × `250` = `20,000` docs) that triggers a visible truncation warning rather than silently under-reporting.
  - Declared composite indexes in `/firestore.indexes.json`.

---

## 4. Disabled-User Access Distinction

- Setting `active: false` in `/users/{uid}` immediately blocks protected **Firestore** operations through `isActiveUser()`.
- It does **not** revoke a user's Firebase Authentication refresh token or expire an already-issued Google ID token (~1 hour lifetime).
- **Phase 4.1 hardening:** Added reactive (non-polling, error-driven) `verifyActiveOnPermissionDenied()` in `src/App.tsx`: when a protected Firestore listener or Sheet load returns `permission-denied` for a non-admin, the app re-reads `users/{uid}` once and, if inactive, clears all protected in-memory state (`clearProtectedState()`) and switches to the Waiting/Disabled screen.
- Logout clears protected memory, synced queue history, and the sync lock, while preserving unsynced items strictly under their original `ownerUid`.

---

## 5. Production Hosting & Security Headers Audit

- **Confirmed local Express server (`/server.ts`):** Sets `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: geolocation=(self), camera=(self), microphone=()`, and disables `x-powered-by`.
- **Production verification status:** **Not run** on the final public hosting domain. If the app is served directly from static hosting (e.g., Firebase Hosting, CDN) instead of `node server.ts`, those HTTP headers **will NOT apply automatically** and must be mirrored in hosting config (verified externally with `curl -sI https://<prod-domain>`).
- **CSP note:** No restrictive CSP was blindly added so MapLibre WebGL workers, OpenFreeMap vector tiles, and Google Sign-In popups keep working cleanly.
- **PWA caching (`/vite.config.ts`):** Workbox caches static assets, Google Fonts, and OpenFreeMap tiles (`StaleWhileRevalidate`). It does **not** cache authenticated Firestore REST/SDK responses.

---

## 6. Firebase App Check Assessment (Deferred — Optional P2)

- **Supported web provider:** reCAPTCHA Enterprise or reCAPTCHA v3.
- **Pricing / limits:** reCAPTCHA v3 free tier (up to 10,000 assessments/month for reCAPTCHA Enterprise Essentials on GCP; reCAPTCHA v3 standard is free with quota limits). Note: setting up reCAPTCHA Enterprise ties to a GCP project with billing/quota monitoring considerations.
- **Domain config:** Requires registering exact production domains (`karavali-feild.firebaseapp.com` and final custom domain) and verifying mobile Safari/Chrome PWA behavior.
- **Compatibility:** Does **not** replace Firestore Security Rules; must start in **monitoring (un-enforced)** mode while watching legitimate traffic metrics before enforcement.
- **Recommendation:** Keep **deferred** during Phase 4.1 controlled pilot; revisit post-pilot once domain and traffic baselines are stable.
