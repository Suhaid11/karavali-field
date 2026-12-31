# Karavali Field — Environment & Deployment Operations Runbook

> **Deployment Status:** `KARAVALI_TRUSTED_POST_MODE=live_disabled` (Fail-Closed).
> **Business Suite Production Release:** `NOT READY FOR PRODUCTION RELEASE`.
> **Authoritative Browser Firebase Project:** `karavali-feild-route` (with `demo-karavali-feild` strictly isolated for local Emulators).

---

## 1. Environment Matrix

Every runtime mode in Karavali Field is strictly separated to prevent cross-project data writes, accidental live ledger mutations, or exposure of forbidden template projects.

| Environment | Browser Firebase Project | Server Trusted Mode | Data Store | Allowed Writes |
|---|---|---|---|---|
| **Preview** | None / Local Preview (`beatadda_preview_biz_*`) | `live_disabled` | Browser `localStorage` (`beatadda_*`, 16 `beatadda_preview_biz_*`, `karavali_biz_env_mode`) | Browser local storage only; zero live Firestore writes |
| **Emulator** | `demo-karavali-feild` (local Emulators only) | `emulator` | Local Auth Emulator (`127.0.0.1:9099`) & Firestore Emulator (`127.0.0.1:8085`) | Local emulator only; `karavali-feild`, `karavali-feild-route`, and `kinetic-surface-v4flp` are hard-blocked |
| **Published application** | `karavali-feild-route` | `live_disabled` | Firestore (`karavali-feild-route`, subject to strict `firestore.rules`) | Field Ops reads/writes only after rules, indexes, and authorized user/admin records are provisioned; Business Suite trusted posting returns `HTTP 503` |
| **Previous Firebase project** | `karavali-feild` *(untouched)* | Blocked (`PRODUCTION_PROJECT_BLOCKED`) | Untouched legacy project | **None.** Leave completely untouched; no automatic migration or writes |
| **Forbidden project** | `kinetic-surface-v4flp` *(hard-blocked)* | Blocked (`FORBIDDEN_PROJECT_BLOCKED`) | Never used | **None.** Hard-blocked in browser SDK (`src/firebase.ts`), `src/utils/businessEnv.ts`, `src/server/firebaseAdmin.ts`, `scripts/check-emulator-env.mjs`, and CI bundle checks |

---

## 2. Environment Variables Reference

Never commit `.env`, `.env.local`, or service account JSON files. Use `.env.example` as the template.

### 2.1 Browser Build-Time Variables (`VITE_*` — Public Client Config Only)

Vite embeds `VITE_*` variables into the client bundle at build time. Only non-secret public configuration is permitted here.

| Variable | Default in `src/firebase.ts` | Notes |
|---|---|---|
| `VITE_FIREBASE_API_KEY` | Supplied `karavali-feild-route` Web App API key | Public Firebase Web API key (not a secret; protected by Auth authorized domains & Firestore rules) |
| `VITE_FIREBASE_AUTH_DOMAIN` | `karavali-feild-route.firebaseapp.com` | Must match `karavali-feild-route` |
| `VITE_FIREBASE_PROJECT_ID` | `karavali-feild-route` | Hard-blocks `kinetic-surface-v4flp` at initialization |
| `VITE_FIREBASE_STORAGE_BUCKET` | `karavali-feild-route.firebasestorage.app` | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `954577863974` | Public sender ID |
| `VITE_FIREBASE_APP_ID` | `1:954577863974:web:f0b6fe0bf77ef4c3d06de7` | Public Web App ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | `G-9BLL1FH1JF` | Optional public analytics measurement ID |
| `VITE_BOOTSTRAP_ADMIN_EMAIL` | *(empty)* | Optional local setup override; never hardcode personal emails in source |
| `VITE_VALHALLA_URL` / `VITE_OSRM_URL` / `VITE_PHOTON_URL` | *(empty)* | Optional self-hosted open-source routing & geocoding endpoints |

### 2.2 Server-Only Variables (`server.ts` & `src/server/*`)

| Variable | Default | Production Value (Phase 5.8) | Purpose |
|---|---|---|---|
| `NODE_ENV` | *(unset)* | `production` | Selects static `dist/` serving and disables Vite dev middleware |
| `PORT` | `3000` (dev) / `8080` (prod) | Provided by Cloud Run (`PORT`) | TCP port bound on `0.0.0.0` immediately at startup |
| `APP_URL` | `http://localhost:3000` | `https://karavali-field-route.ai.studio` | Primary public origin added to the explicit same-origin allowlist |
| `ALLOWED_ORIGINS` | *(built-in defaults)* | `https://karavali-field-route.ai.studio,https://karavali-field-route-256194139872.asia-southeast1.run.app` | Comma-separated explicit origins for same-origin `/api/*` requests. Wildcards (`*`) are rejected |
| `KARAVALI_TRUSTED_POST_MODE` | `live_disabled` | `live_disabled` | Fail-closed switch. Any value other than `emulator` disables `/api/business/*` (`HTTP 503`) |
| `KARAVALI_EMULATOR_PROJECT_ID` | `demo-karavali-feild` | *(not used in prod)* | Must be `demo-karavali-feild` in Emulator mode; live & forbidden projects are rejected |
| `EMO_PROJECT_ID` | `demo-karavali-feild` | *(not used in prod)* | Secondary guard verified by `scripts/check-emulator-env.mjs` |
| `FIRESTORE_EMULATOR_HOST` | *(unset)* | *(unset in prod)* | Local Firestore Emulator endpoint (`127.0.0.1:8085`) |
| `FIREBASE_AUTH_EMULATOR_HOST` | *(unset)* | *(unset in prod)* | Local Auth Emulator endpoint (`127.0.0.1:9099`) |

### 2.3 Forbidden Browser Variables (NEVER Prefix with `VITE_`)

Never expose any of the following to the browser bundle or `VITE_*`:
- `GOOGLE_APPLICATION_CREDENTIALS` or raw service-account JSON keys (`private_key`, `client_email`)
- Firebase Admin SDK credentials or custom token minting secrets
- `KARAVALI_TRUSTED_POST_MODE`, `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`
- Database admin tokens or private API keys

---

## 3. Local Development & Local Production Startup

### 3.1 Local Development (Express + Vite Dev Middleware)

```bash
npm ci
cp .env.example .env
npm run dev
```

- Runs `tsx server.ts` on `http://0.0.0.0:3000`.
- Lazy-imports `vite` only in development mode (`NODE_ENV !== 'production'`).
- Fails closed on `/api/business/*` (`HTTP 503`) while allowing full local Preview evaluation via `Explore with sample data`.

### 3.2 Local Production Build & Node.js 22 Startup Test

Karavali Field uses **Node.js 22 native TypeScript strip-types execution** (`npm start` → `node server.ts`) with explicit `.ts` ESM extensions across `server.ts`, `src/server/*`, and all server-imported `src/utils/*` modules:

```bash
# 1. Type-check full codebase (server + client)
npm run lint

# 2. Build production SPA + PWA bundle into dist/
npm run build

# 3. Run production server directly on Node 22 without tsx or Vite
NODE_ENV=production PORT=8080 KARAVALI_TRUSTED_POST_MODE=live_disabled node server.ts
```

Verify the running server from a second terminal:

```bash
curl -i http://127.0.0.1:8080/healthz
curl -i http://127.0.0.1:8080/readyz
curl -i http://127.0.0.1:8080/api/health
curl -i -X POST http://127.0.0.1:8080/api/business/trusted-post/commit \
  -H "Content-Type: application/json" -d '{}'
```

Expected responses:
- `GET /healthz` → `200 OK`, `{"ok":true,"status":"alive"}`, `Cache-Control: no-store`
- `GET /readyz` → `200 OK`, `{"ok":true,"status":"ready","frontendReady":true,"businessTrustedPostingReady":false,"trustedPostingMode":"disabled"}`
- `GET /api/health` → `200 OK`, `trustedPostingCommitEnabled: false`, `reason: "fail_closed:mode_not_enabled"`
- `POST /api/business/trusted-post/commit` → `503 Service Unavailable`

### 3.3 Local Emulator Testing Mode

Requires **Node.js 22+**, **Java JDK 25+** (or JDK 21+ compatible with `firebase-tools@15`), and `firebase-tools`.

```bash
# Auth Emulator suite only (no Java required)
npm run test:auth-emulator

# Full 7-step Auth + Firestore Emulator certification (requires JDK 25+)
npm run test:emulator

# Headless Chromium Browser E2E
npm run test:e2e
```

---

## 4. Health, Readiness & Security Boundaries

| Endpoint | Method | Purpose | Live Deployed (`live_disabled`) Response |
|---|---|---|---|
| `/healthz` | `GET` | Cloud Run liveness probe (zero DB/Admin calls, zero secrets) | `200 {"ok":true,"status":"alive"}` |
| `/readyz` | `GET` | Cloud Run readiness probe (checks `dist/index.html` availability; reports fail-closed Business Suite status without leaking project config) | `200` if `dist/index.html` exists, else `503` |
| `/api/health` | `GET` | Backward-compatible diagnostic status | `200` with `trustedPostingCommitEnabled: false` |
| `/api/business/trusted-post/*` | `POST` | Authoritative atomic financial & inventory commits | `503` (`TRUSTED_POSTING_DISABLED`) |
| `/api/business/salesman/*` | `GET` | Scoped salesman read endpoints | `503` (`TRUSTED_POSTING_DISABLED`) |
| `/api/*` (unknown) | `ALL` | Unmatched API routes | `404 {"ok":false,"code":"NOT_FOUND",...}` |
| `/*.map`, `/.env*`, dotfiles | `GET` | Blocked source maps and hidden files | `404` |
| Missing static assets (`/assets/*.js`, etc.) | `GET` | Non-existent static asset paths (must not serve `index.html`) | `404` |
| Nested SPA routes (`/business/sales`, etc.) | `GET` | Client-side React routes | `200` (`dist/index.html`, `Cache-Control: no-cache`) |

**Same-Origin Enforcement (`src/server/trustedApp.ts`):**
- Never trusts arbitrary `Host` or `X-Forwarded-Host` headers.
- Enforces an explicit allowlist combining:
  - `https://karavali-field-route.ai.studio`
  - `https://karavali-field-route-256194139872.asia-southeast1.run.app`
  - Validated `APP_URL` and comma-separated `ALLOWED_ORIGINS` (wildcards `*` are ignored/rejected)
  - Loopback origins (`localhost`, `127.0.0.1`, `[::1]`) for local dev/testing
- Cross-origin requests from non-allowlisted origins receive `HTTP 403` (`ORIGIN_NOT_ALLOWED`).

---

## 5. Manual Firebase Console Checklist (`karavali-feild-route`)

Perform these steps manually in Firebase Console for **`karavali-feild-route`** (never `karavali-feild`, never `kinetic-surface-v4flp`):

1. **Authentication → Sign-in method:**
   - Enable **Google** provider (and **Email/Password** if staff email login is used).
2. **Authentication → Settings → Authorised domains:**
   - Confirm all required domains are listed:
     - `localhost` (Default)
     - `karavali-feild-route.firebaseapp.com` (Default)
     - `karavali-feild-route.web.app` (Default)
     - `karavali-field-route.ai.studio` (Primary published custom domain)
     - `karavali-field-route-256194139872.asia-southeast1.run.app` (Cloud Run service hostname)
     - *(Optional)* AI Studio preview hostnames only if testing live Auth inside preview iframes; remove unused preview domains before production cutover.
3. **Cloud Firestore Database:**
   - Create the `(default)` Firestore database in the target region (e.g., `asia-south1` or `asia-southeast1` matching Cloud Run proximity).
4. **Firestore Security Rules & Composite Indexes (Approval-Gated — Do NOT Auto-Deploy):**
   - Review `firestore.rules` (strict fail-closed Admin claim + `admins/{uid}` + active `users/{uid}` directory policy; zero client writes to posted ledger collections) and `firestore.indexes.json` (18 composite indexes).
   - Deploy **only after explicit sign-off** using:
     ```bash
     firebase use karavali-feild-route
     firebase deploy --only firestore:rules,firestore:indexes
     ```
5. **Initial Admin Provisioning (Strict 3-Factor Admin Policy):**
   - Because `firestore.rules` enforces `isAdmin() == (request.auth.token.role == 'admin') && exists(admins/{uid}) && users/{uid}.role == 'admin' && users/{uid}.active == true`, every Admin user requires all three records set via Admin SDK / privileged operator script:
     1. Firebase Auth custom claim `{ role: "admin" }`
     2. Document `admins/{uid}` with `{ active: true, role: "admin" }`
     3. Document `users/{uid}` with `{ uid, email, name, role: "admin", active: true }`
   - Every Salesman user requires `users/{uid}` with `{ uid, email, name, role: "salesman", active: true }`, no `admins/{uid}` doc, and no `admin` custom claim.

---

## 6. Cloud Run Architecture & Future Firebase Admin ADC Design

### 6.1 Inspecting the Live Cloud Run Service (Run Externally Where `gcloud` Is Installed)

`gcloud` CLI is not installed inside the AI Studio build container. Operators with Cloud Run access should inspect the deployed service before redeploying:

```bash
gcloud run services describe karavali-field-route \
  --region=asia-southeast1 \
  --format="yaml(metadata.name,metadata.namespace,status.url,spec.template.spec.serviceAccountName,spec.template.spec.containers[0].env,spec.template.spec.containers[0].ports)"
```

Verify:
- Which Google Cloud project owns `karavali-field-route` (note: Cloud Run service `karavali-field-route` may live in a different GCP project than Firebase project `karavali-feild-route`).
- `KARAVALI_TRUSTED_POST_MODE` is set to `live_disabled` (or unset, which defaults to `live_disabled`).
- `NODE_ENV=production` is set.
- `APP_URL=https://karavali-field-route.ai.studio` and `ALLOWED_ORIGINS=https://karavali-field-route.ai.studio,https://karavali-field-route-256194139872.asia-southeast1.run.app`.
- Startup probe targets `/healthz`, readiness/liveness probes target `/readyz` and `/healthz`.

### 6.2 Future Trusted Server ADC Design (Do NOT Enable Until Phase 6+ Approval)

When the Business Suite is eventually approved for live trusted posting (after CA sign-off and 19-device pilot):
- **Zero JSON Service Account Keys:** Never bake or mount long-lived JSON key files into the container or repository.
- **Dedicated Cloud Run Service Account:** Attach a dedicated least-privilege service account (e.g., `karavali-trusted-api@<cloud-run-project>.iam.gserviceaccount.com`) to the Cloud Run service.
- **Cross-Project IAM Binding (if Cloud Run project ≠ `karavali-feild-route`):** Grant that Cloud Run service account explicit minimal roles on `karavali-feild-route`:
  - `roles/datastore.user` (Firestore transactional reads/writes)
  - `roles/firebaseauth.viewer` (or token verification + user revocation lookup via `firebase-admin/auth`)
- **Explicit Project Pinning:** Initialize `firebase-admin` via Application Default Credentials (ADC) with explicit `projectId: 'karavali-feild-route'` so it can never default to the Cloud Run host project or `karavali-feild`.

---

## 7. Field Operations & Business Suite Collection Inventory (Migration Planning)

No automatic migration has been executed between `karavali-feild` and `karavali-feild-route`. Before moving existing field records, inventory and back up `karavali-feild` using `docs/operations/DATA_RECOVERY_RUNBOOK.md`.

### Field Operations Collections (10)
1. `admins` — Admin allowlist markers (`admins/{uid}`)
2. `users` — Active staff directory (`role: 'admin' | 'salesman'`, `active`, `assignedRouteIds`)
3. `shops` — Customer/retailer beat directory with GPS coordinates & photos
4. `routes` — Planned salesman delivery/beat routes
5. `visits` — Daily shop check-in/check-out records
6. `saleEntries` — Field beat sale logs
7. `routeLogs` — Route execution logs
8. `shopChangeLogs` — Shop edit audit trail
9. `saleChangeLogs` — Sale entry edit audit trail
10. `syncQueue` *(browser-local / operational metadata)* — Offline sync metadata

### Business Suite Authoritative Collections (18 — Blocked in `live_disabled`)
`businessConfig`, `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `stockMovements`, `stockBalances`, `journalEntries`, `expenses`, `cashBankTransfers`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, `salesmanRouteLinks`, `taxSettings`, `accountingPeriods`.

---

## 8. Post-Deployment Cloud Run Smoke Test Checklist

After a human operator redeploys `karavali-field-route` to Cloud Run, verify every line below against both `https://karavali-field-route.ai.studio` and `https://karavali-field-route-256194139872.asia-southeast1.run.app`:

- [ ] `GET /healthz` returns `HTTP 200` with `{"ok":true,"status":"alive"}`
- [ ] `GET /readyz` returns `HTTP 200` with `"frontendReady":true` and `"businessTrustedPostingReady":false`
- [ ] `GET /api/health` returns `HTTP 200` with `"trustedPostingCommitEnabled":false`
- [ ] `GET /` loads the Karavali Field login/preview screen with zero console errors
- [ ] `GET /business/sales` returns `HTTP 200` (SPA fallback works on nested routes)
- [ ] `GET /assets/nonexistent.js` returns `HTTP 404` (does NOT serve `index.html`)
- [ ] `GET /.env` and `GET /assets/index.js.map` return `HTTP 404`
- [ ] `POST /api/business/trusted-post/commit` returns `HTTP 503` (fail-closed)
- [ ] `GET /api/business/salesman/catalog` returns `HTTP 503` (fail-closed)
- [ ] Request with `Origin: https://evil.example` and spoofed `X-Forwarded-Host: evil.example` returns `HTTP 403` (`ORIGIN_NOT_ALLOWED`)
- [ ] Google Sign-In popup initiates against `karavali-feild-route.firebaseapp.com` with no `auth/unauthorized-domain` error
- [ ] Inspect built JS in browser DevTools Network tab: zero `firebase-admin`, zero `kinetic-surface-v4flp.firebaseapp.com`, zero `karavali-feild.firebaseapp.com`

---

## 9. Troubleshooting

### `auth/unauthorized-domain` on Google Sign-In
- **Cause:** The hostname in the browser address bar is not listed in Firebase Console → `karavali-feild-route` → Authentication → Settings → **Authorised domains**.
- **Fix:** Add the exact hostname (e.g. `karavali-field-route.ai.studio` or `karavali-field-route-256194139872.asia-southeast1.run.app`) without `https://` or trailing slash.

### Permission Denied After Signing In
- **Cause:** The signed-in Google user does not yet have an active `users/{uid}` document in `karavali-feild-route` (or for Admin access, is missing `admins/{uid}` or custom claim `role: 'admin'`), OR `firestore.rules` have not been deployed to `karavali-feild-route`.
- **Fix:** Provision the user directory record + Admin claim per Section 5, and confirm `firestore.rules` are deployed after approval. Do **not** weaken `firestore.rules` to bypass `isAdmin()`.

### Preventing Wrong Firebase Project Bindings
- Never import `firebase-applet-config.json` anywhere in `src/` or `server.ts`.
- Never set `VITE_FIREBASE_PROJECT_ID=kinetic-surface-v4flp` or point Emulator scripts at `karavali-feild` or `karavali-feild-route`.
- Always run `npm run build` followed by the bundle verification step in `.github/workflows/ci.yml` before releasing.

---

## 10. Related Runbooks
- [`docs/operations/DATA_RECOVERY_RUNBOOK.md`](DATA_RECOVERY_RUNBOOK.md)
- [`docs/operations/FIELD_PILOT_RUNBOOK.md`](FIELD_PILOT_RUNBOOK.md)
- [`docs/operations/FIREBASE_RELEASE_CHECKLIST.md`](FIREBASE_RELEASE_CHECKLIST.md)
- [`docs/security/security_spec.md`](../security/security_spec.md)
- [`PHASE_5_8_FINAL_REPORT.md`](../../PHASE_5_8_FINAL_REPORT.md)
