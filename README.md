# Karavali Field

**Every galli. Every rupee.**

Field distribution, route sales, GST invoicing, van-stock custody, and double-entry accounting PWA built for Indian FMCG distributors and field sales teams — in **English**, **ಕನ್ನಡ (Kannada)**, and **हिन्दी (Hindi)**.

> **Project Status: `NOT READY FOR PRODUCTION RELEASE` (Phase 5.12: `PHASE 5.12 PARTIALLY COMPLETE` — `MULTI-ADMIN EQUAL PERMISSIONS: NOT VERIFIED` on live Firestore, `SALESMAN ADMIN-APPROVAL WORKFLOW: NOT VERIFIED` on live Firestore, `SALESMAN 10+ CAPACITY: VERIFIED`, `GOOGLE MAPS NAVIGATION: NOT VERIFIED` on physical handsets, `INSTANT ACTIVE SHOP CREATION: NOT VERIFIED` on live Firestore, `MULTI-DEVICE LIVE SYNCHRONISATION: NOT VERIFIED`, `PRODUCTION BUSINESS SUITE FINANCIAL POSTING: DISABLED`)**
> Local engineering verification (TypeScript build, **155 unit tests**, 22-index static & query audit, zero-warning `firestore.rules` lint, real Firebase Auth Emulator covering multi-Admin provisioning + Salesman approval + token revocation, Vite bundle hygiene, and Playwright Chromium E2E covering 12+ salesmen pagination & confirmation modals) is passing; full 8-step Firebase Auth + Cloud Firestore Emulator certification runs against `demo-karavali-feild` on JDK 25+ (automated in CI). Browser Firebase configuration targets `karavali-feild-route` while `karavali-feild` remains strictly read-only. Controlled live cutover, physical Android/iOS Google Maps navigation handoff, and multi-device live verification remain **intentionally pending** owner execution via [`PHASE_5_12_FINAL_REPORT.md`](PHASE_5_12_FINAL_REPORT.md) and [`docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md`](docs/operations/PHASE_5_12_ACCEPTANCE_TEST.md). Live Firestore financial trusted posting fails closed (`live_disabled` → HTTP `503`).

---

## 1. Overview

Karavali Field combines **field beat management** (GPS shop directory, MapLibre GL JS maps, free Google Maps universal turn-by-turn navigation handoff, route planning, daily shop visits, offline sync queue) with a **server-authoritative distributor Business Suite** (GST tax invoicing, purchase bills, opening stock, salesman van-stock allocation, split Cash/UPI collections, unsold stock returns, moving-weighted-average inventory valuation, and balanced double-entry accounting).

It is designed around two core operating principles:
- **Zero-trust financial ledger:** Browser clients can never mutate posted invoices, payments, stock balances, stock movements, or journal entries directly. All authoritative financial commits run inside atomic server-side Firestore transactions via `firebase-admin/firestore` with idempotency keys and strict role checks.
- **Sunlight-ready mobile & offline resilience:** High-contrast PWA interface with MapLibre GL JS + OpenStreetMap/OpenFreeMap maps, zero-cost Google Maps universal navigation links, mobile-safe redirect Google Sign-In, ECharts analytics, Excel/CSV exports with formula-injection neutralization, and an isolated local Preview workspace (`beatadda_preview_biz_*`) for risk-free evaluation.

---

## 2. Key Capabilities

### Field Operations & Beat Management
- **GPS Shop Directory, Interactive Maps & Google Maps Navigation:** MapLibre GL JS shop mapping, geolocation lock, duplicate phone warnings, photo capture, route assignment, and one-tap **Navigate with Google Maps** (`https://www.google.com/maps/dir/?api=1&...`, zero paid SDK/API key).
- **Route Planning & Daily Execution:** Admin route builder, salesman "Today" beat view with **Navigate to next stop**, visit check-in/check-out, sale entry logging, and offline-first sync queue.
- **Multilingual UX:** Full UI translation across English (`en`), Kannada (`kn`), and Hindi (`hi`).

### Admin Business Suite
- **Master Data & Bulk Import:** Customers, suppliers, items (SKU, barcode, HSN/SAC, GST classification & slabs), warehouses, and Excel/CSV blank template import.
- **GST Billing & Purchases:** Intra-state (CGST + SGST), inter-state (IGST), exempt/nil-rated/non-GST documents, quotations with atomic conversion to tax invoice, credit notes, purchase bills, and debit notes.
- **Inventory & Van-Stock Custody:** Atomic opening stock, main-godown-to-salesman van allocations, moving-weighted-average (MWA) cost valuation, stock adjustments, and 0-paise ledger reconciliation.
- **Double-Entry Accounting & Analytics:** Automated balanced journals (Trial Balance, Profit & Loss, Balance Sheet, Cash Flow, GST prep summaries), contra transfers, expenses, immutable journal reversals, ECharts visual dashboards, and `.xlsx` exports.

### Salesman Mobile Workspace
- **Strictly Scoped Access:** Sees only own assigned routes, permitted shops, own allocated van stock, and own invoices/collections — zero visibility into purchase costs, margins, supplier bills, or company accounting ledgers.
- **Mobile GST Invoicing & Split Collections:** Fast product picker filtered to available van stock, configurable max discount cap, atomic split Cash + UPI payment capture, printable/PDF GST invoice, and end-of-day unsold stock return.

---

## 3. Screenshots

Captured directly from real Chromium E2E runs (`CAPTURE_SCREENSHOTS=1 npm run test:e2e`):

| Admin Business Suite (Desktop 1280×800) | Salesman Mobile GST Invoice (390×844) |
|---|---|
| ![Karavali Field Admin Business Suite](docs/screenshots/admin-business-suite.png) | ![Karavali Field Salesman Mobile GST Invoice](docs/screenshots/salesman-mobile-billing.png) |

---

## 4. Technical Architecture

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, MapLibre GL JS, Apache ECharts, `lucide-react`, `xlsx`, `vite-plugin-pwa`.
- **Trusted Backend (`server.ts` + `src/server/`):** Express server mounting fail-closed `/api/business/trusted-post/*` and scoped `/api/business/salesman/*` routes, verifying Firebase ID tokens via `firebase-admin/auth` (`verifyIdToken(token, true)`) and executing atomic multi-document transactions via `firebase-admin/firestore`.
- **Database & Security:** Cloud Firestore (28 collections: 10 Field Ops + 18 Business/Ledger) protected by strict `firestore.rules` prohibiting direct client writes to authoritative ledger collections.
- **Local Preview Storage:** Preserves all `beatadda_*`, 16 `beatadda_preview_biz_*`, and `karavali_biz_env_mode` keys in browser `localStorage` without touching live Firestore.

```mermaid
flowchart LR
    subgraph Client["React 19 + Vite 8 PWA (Browser / Mobile)"]
        UI["Admin Business Suite & Salesman Mobile UI"]
        Prev["Local Preview Store\n(16 beatadda_preview_biz_* keys)"]
        SDK["Firebase Web SDK\n(Auth + Scoped Reads / Drafts Only)"]
    end

    subgraph Server["Express Trusted Server (server.ts)"]
        Gate["Fail-Closed Mode Gate\n(live_disabled -> HTTP 503)"]
        AuthMW["Auth Middleware\nverifyIdToken(token, true)\n+ Strict Role & Directory Check"]
        PostSvc["Trusted Posting Service\n(12 Allowlisted Atomic Ops\n+ Idempotency + MWA Stock + GL)"]
        ReadSvc["Scoped Salesman Read API\n(Zero Cost / Margin Leakage)"]
    end

    subgraph Firebase["Local Firebase Emulators (demo-karavali-feild)"]
        AuthEmu["Firebase Auth Emulator\n(127.0.0.1:9099)"]
        FSEmu["Cloud Firestore Emulator\n(127.0.0.1:8085)\n+ Strict firestore.rules"]
    end

    UI --> Prev
    UI --> SDK
    UI -- "Bearer ID Token" --> Gate
    Gate --> AuthMW
    AuthMW -- "Verify Token & Revocation" --> AuthEmu
    AuthMW --> PostSvc
    AuthMW --> ReadSvc
    PostSvc -- "firebase-admin Atomic Tx" --> FSEmu
    ReadSvc -- "firebase-admin Scoped Read" --> FSEmu
    SDK -- "Rules-Enforced Reads & Drafts" --> FSEmu
```

---

## 5. Roles & Access Model

| Role | Authentication & Directory Requirements | Permitted Actions | Explicitly Blocked |
|---|---|---|---|
| **Admin (Multiple Equal Admins)** | Verified Firebase Auth token **AND** custom claim `role == 'admin'` **AND** active `admins/{uid}` (`active == true`) **AND** active `users/{uid}` (`role == 'admin'`, `active == true`, `accountStatus == 'active'`) **AND** matching `organizationId` | Equal full organisation access across all active Admins (no primary/owner restrictions): all shops, routes, 10+ salesmen approvals, products, warehouses, van allocations, accounting & GST reports, instant active shop creation, team provisioning (`POST /api/admin/users/provision`), and Admin System Diagnostics | Direct client writes to authoritative posted ledger collections (must use trusted server API) |
| **Salesman (10+ Admin-Approved)** | Verified Firebase Auth token **AND** `users/{uid}` has `role == 'salesman'`, `active == true`, `accountStatus == 'active'` **AND** matching `organizationId` **AND** no `admins/{uid}` doc **AND** no `admin` custom claim | View own assigned routes, permitted shops, and own allocated van stock; create immediately `active` shops directly inside assigned routes; post GST invoices from own van stock; collect Cash/UPI; return unsold stock | Admin screens, Team Management, System Diagnostics, other salesmen's stock/invoices/shops, unassigned routes, purchase costs/margins, supplier bills, expenses, general ledger journals |
| **Pending / Suspended / Rejected / Disabled** | Auth-disabled (`auth/user-disabled`) → **`HTTP 401`**; `accountStatus` in `pending_approval | suspended | rejected`, `active != true`, missing claim/admin doc, or `organizationId` mismatch → **`HTTP 403`** / blocking status screen | Own profile read + **Refresh approval status** / **Refresh Permissions** only; fail closed across `firestore.rules` and `authMiddleware.ts` | All operational reads and writes |

---

## 6. Local Development Setup

### Prerequisites
- **Node.js 22+** (`npm` 10+)
- **Java JDK 25+** (or JDK 21+ — required by `firebase-tools@15` to run the Cloud Firestore Emulator; certified on Eclipse Temurin `25.0.5.1+2-LTS`)
- **Firebase CLI** (`npm install -g firebase-tools@15` for running local Emulator suites)

### Quick Start
```bash
# 1. Install dependencies cleanly from package-lock.json
npm ci

# 2. Copy environment template (defaults to fail-closed local Preview mode)
cp .env.example .env

# 3. Start local Express + Vite dev server on port 3000
npm run dev
```

Open `http://localhost:3000` and click **Explore with sample data** to test both Admin and Salesman flows immediately in local Preview mode without requiring live Firebase credentials.

---

## 7. Environment Variables

See [`.env.example`](.env.example) for all supported variables. Never commit `.env` files or service-account credentials.

| Variable | Default | Purpose |
|---|---|---|
| `APP_URL` | `http://localhost:3000` | Application base URL |
| `KARAVALI_TRUSTED_POST_MODE` | `live_disabled` | Controls financial trusted backend posting. **`live_disabled`** fails closed (`HTTP 503`). Set to **`emulator`** only when running local Firebase Emulators (`demo-karavali-feild`). |
| `KARAVALI_ADMIN_PROVISIONING_MODE` | `disabled` | Narrowly scoped Admin/Salesman provisioning boundary for `/api/admin/*` ONLY. Defaults to **`disabled`** (fail-closed). Setting **`live_enabled`** with `KARAVALI_ADMIN_PROJECT_ID=karavali-feild-route` on Cloud Run never enables financial trusted posting. |
| `KARAVALI_EMULATOR_PROJECT_ID` | `demo-karavali-feild` | Local Emulator project ID. Production (`karavali-feild`, `karavali-feild-route`) and forbidden project IDs are hard-blocked in emulator scripts and middleware. |
| `EMO_PROJECT_ID` | `demo-karavali-feild` | Safety guard used by `scripts/check-emulator-env.mjs`. |
| `ALLOWED_ORIGINS` | *(built-in defaults)* | Optional comma-separated explicit allowed origins for same-origin API requests (wildcards `*` rejected). See [`docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md`](docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md). |
| `FIRESTORE_EMULATOR_HOST` | *(unset)* | Local Firestore Emulator host (`127.0.0.1:8085`). |
| `FIREBASE_AUTH_EMULATOR_HOST` | *(unset)* | Local Auth Emulator host (`127.0.0.1:9099`). |
| `VITE_BOOTSTRAP_ADMIN_EMAIL` | *(unset)* | Optional local bootstrap admin email (never hardcode personal emails in source). |
| `VITE_VALHALLA_URL` / `VITE_OSRM_URL` / `VITE_PHOTON_URL` | *(unset)* | Optional self-hosted open-source routing & geocoding endpoints. |

---

## 8. Testing & Verification

| Check | Command | Scope |
|---|---|---|
| TypeScript typecheck | `npm run lint` | Strict `tsc --noEmit` across client, server, and utilities |
| Production build | `npm run build` | Vite 8 bundle + PWA service worker generation |
| Security Rules static lint | `npm run rules:lint` | ESLint security rules check on `firestore.rules` |
| Unit tests | `npm run test:unit` | **155 tests** covering GST, billing, MWA inventory, double-entry accounting, trusted posting, RBAC, Phase 5.8–5.11 guards, Phase 5.12 mobile-safe auth redirect, Google Maps URL validation + travel modes, multi-Admin equal parity, 10+/15+ Salesman lifecycle/pagination, separate provisioning env boundary, and refresh-token revocation |
| Full 8-Step Emulator certification | `npm run test:emulator` | Real Firebase Auth + Cloud Firestore Emulators (`demo-karavali-feild`, JDK 25+): Auth E2E, Security Rules suite, Phase 5.9–5.12 Multi-Admin & Salesman Approval suite, Business Firestore integration, 12-operation Trusted Server E2E, 18-collection JSON backup/restore, and 28-collection native export/import |
| Browser E2E (Playwright Chromium) | `npm run test:e2e` | Real headless Chromium E2E across Admin desktop, upgraded Team Management (12+ salesman pagination + confirmation modal + Approve/Reject), Google Maps travel modes, Salesman mobile (`390×844`), fail-closed API/Emulator banners, zero cost/margin DOM leakage, and reload persistence |

Automated CI runs all of the above on every push and pull request via [`.github/workflows/ci.yml`](.github/workflows/ci.yml) with **zero deploy steps and zero production secrets**.

---

## 9. Security Architecture

- **Strict Fail-Closed Admin Policy:** Both `firestore.rules` (`isAdmin()`) and `src/server/authMiddleware.ts` (`resolveKaravaliActor()`) enforce an AND policy requiring verified Auth custom claim (`role == 'admin'`), `admins/{uid}`, and active `users/{uid}` (`role == 'admin'`, `active == true`, `accountStatus == 'active'`).
- **Explicit Auth vs Authorization Status Codes:** Firebase Auth disabled or revoked accounts return `HTTP 401` (`AUTH_USER_DISABLED`, `AUTH_TOKEN_REVOKED`); pending/suspended/rejected Firestore directory users or role conflicts return `HTTP 403`.
- **Zero Client Ledger Writes:** `firestore.rules` denies direct browser writes to `journalEntries`, `stockMovements`, `stockBalances`, `payments`, `expenses`, `cashBankTransfers`, `documentSequences`, `idempotencyKeys`, `businessAuditLogs`, and posted `salesDocuments`/`purchaseDocuments`.
- **Zero `firebase-admin` Client Leakage:** `firebase-admin` is strictly isolated under `src/server/` and verified absent (`0` occurrences) from `dist/assets/*.js`.
- **Formula Injection Neutralization:** Spreadsheet exports sanitize leading `=`, `+`, `-`, `@`, tab, and carriage-return characters.
- **Security & Role Specifications:** See [`docs/security/security_spec.md`](docs/security/security_spec.md), [`docs/architecture/ROLE_AND_PERMISSION_MODEL.md`](docs/architecture/ROLE_AND_PERMISSION_MODEL.md), and [`docs/operations/TEAM_ONBOARDING_AND_ADMIN_MANAGEMENT.md`](docs/operations/TEAM_ONBOARDING_AND_ADMIN_MANAGEMENT.md).

---

## 10. Current Project Status

| Gate | Status |
|---|---|
| TypeScript & Vite 8 Production Build | **PASS** |
| Unit Test Suite (155 tests) | **PASS** |
| Real Firebase Auth Emulator (`demo-karavali-feild`) | **PASS** |
| Cloud Firestore Emulator 8-Step Suite (`npm run test:emulator`) | **BLOCKED (NO_JAVA) in container / Ready for JDK 25+ & CI** (`npm run rules:lint` **PASS**) |
| Playwright Headless Chromium Browser E2E | **PASS** |
| Live Read-Only Project Inventory (`karavali-feild` vs `karavali-feild-route`) | **PENDING (Requires Owner ADC)** |
| External CA GST & Accounting Review | **PENDING** |
| 19-Device Field Pilot | **PENDING** |
| Production Hosting, Secrets & Firebase Deployment Approval | **PENDING (Intentionally Disabled)** |
| **Overall Production Release Verdict** | **`NOT READY FOR PRODUCTION RELEASE`** |

---

## 11. Known Limitations & Pending Release Gates

1. **Production Firebase remains intentionally disabled (`live_disabled`):** No `firebase deploy`, production migrations, or production credentials are configured.
2. **External sign-offs pending:** Chartered Accountant review of Indian GST slabs/journals and the 19-device field pilot (`docs/operations/FIELD_PILOT_RUNBOOK.md`) must be completed before production launch.
3. **Production dependency advisories (`npm audit --omit=dev`):**
   - `xlsx@0.18.5` (1 high advisory — prototype pollution / ReDoS; no upstream npm patch available). Mitigated by restricting `xlsx` strictly to client-side admin template import/export (never executed on the server).
   - `glob` / `minimatch` via `workbox-build` / `vite-plugin-pwa@2.0.0` (4 moderate advisories). Build-time PWA precache globbing only; never exposed to runtime user input.
   - `0` critical vulnerabilities.
4. **No live production hosting target configured yet:** Production deployment requires explicit approval, managed secrets, and Cloud Firestore backup/restore procedures (`docs/operations/DATA_RECOVERY_RUNBOOK.md`, `docs/operations/FIREBASE_RELEASE_CHECKLIST.md`).

---

## 12. Repository Structure

```text
.
├── .github/workflows/ci.yml        # Automated CI (Node 22 + JDK 25 + Emulators + Playwright)
├── docs/
│   ├── architecture/               # Phase 5.9 multi-admin shared data access architecture
│   ├── archive/                    # Historical Phase 4–5.6 reports & errata index
│   ├── cleanup/                    # Phase 5.7 repository hygiene log
│   ├── operations/                 # Environment/deployment, Firestore diagnostics, backup/recovery, field pilot, & release runbooks
│   ├── releases/                   # Phase 5.7 baseline audit
│   ├── screenshots/                # Genuine Playwright-captured UI screenshots
│   └── security/                   # Security specification
├── public/                         # Static PWA icons & favicon
├── scripts/                        # Emulator safety guard, 8-step runner, backup drills, read-only live inventory, controlled backfill & Admin provisioning CLIs
├── src/
│   ├── components/                 # Field ops UI, maps, Salesman view, Admin Business Suite, System Diagnostics
│   ├── data/                       # Sample preview data & Indian GST states
│   ├── hooks/                      # Online status & UI hooks
│   ├── i18n/                       # English, Kannada, Hindi translations
│   ├── repositories/               # Preview localStorage & org-scoped Firestore repositories
│   ├── server/                     # Express trusted API, Auth middleware, Admin provisioning, Admin SDK wrapper
│   └── utils/                      # Org boundary, 11-state diagnostics, billing, GST, MWA inventory, double-entry GL, unit tests
├── tests/
│   ├── e2e/                        # Playwright headless Chromium browser E2E suite
│   └── emulator/                   # Real Auth + Firestore Emulator integration, E2E & Phase 5.9/5.10 multi-admin/multi-salesman suites
├── firestore.rules                 # Strict fail-closed org-scoped Firestore security rules (28 collections)
├── firestore.rules.test.mjs        # Firestore Security Rules Emulator test suite
├── firestore.indexes.json          # Composite Firestore indexes (incl. organizationId & multi-salesman queries)
├── server.ts                       # Local dev / Node 22 production Express entrypoint
├── PHASE_5_7_FINAL_REPORT.md       # Complete Phase 5.7 certification & readiness report
├── PHASE_5_8_FINAL_REPORT.md       # Phase 5.8 alignment, Cloud Run & certification report
├── PHASE_5_9_MULTI_ADMIN_AND_SHOP_WORKFLOW_REPORT.md  # Phase 5.9 multi-admin & instant shop report
├── PHASE_5_10_BASELINE_AUDIT.md    # Phase 5.10 code-verified baseline audit & 6 repaired inconsistencies
├── PHASE_5_10_FINAL_REPORT.md      # Phase 5.10 controlled go-live, certification & final verdict report
├── PHASE_5_11_REMOTE_INDEX_COMPARISON.md # Phase 5.11 remote vs local 22-index comparison procedure
├── PHASE_5_11_MIGRATION_DRY_RUN.md # Phase 5.11 production backup & 5-category backfill dry-run procedure
└── PHASE_5_11_FINAL_REPORT.md      # Phase 5.11 controlled cutover, index certification & final verdict report
```

---

## 13. Available npm Commands

| Command | Description |
|---|---|
| `npm run dev` | Start local Express + Vite dev server on port 3000 |
| `npm run build` | Build production Vite SPA + PWA bundle into `dist/` |
| `npm run start` | Start Node server (`server.ts`) |
| `npm run preview` | Preview built Vite assets locally |
| `npm run lint` | Run TypeScript typecheck (`tsc --noEmit`) |
| `npm run rules:lint` | Lint `firestore.rules` with `@firebase/eslint-plugin-security-rules` |
| `npm run test:unit` | Run all 155 TypeScript unit tests |
| `npm run test:emulator` | Run full 8-step Auth + Firestore Emulator certification suite (`demo-karavali-feild`) |
| `npm run test:auth-emulator` | Run Auth Emulator verification suite only |
| `npm run test:rules` | Run `firestore.rules` Emulator test suite |
| `npm run test:emulator:business` | Run FirestoreBusinessRepository Emulator integration suite |
| `npm run drill:emulator:backup` | Run 18-collection JSON backup/restore parity drill |
| `npm run test:e2e` | Run Playwright headless Chromium browser E2E suite |

---

## 14. Development & Contribution Notes

- Keep `karavali-feild` untouched during development; browser Firebase defaults to `karavali-feild-route` while all automated and manual Emulator tests MUST target `demo-karavali-feild` on `127.0.0.1`. See [`docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md`](docs/operations/ENVIRONMENT_AND_DEPLOYMENT.md) and [`PHASE_5_8_FINAL_REPORT.md`](PHASE_5_8_FINAL_REPORT.md).
- Preserve all existing local storage keys (`beatadda_*`, 16 `beatadda_preview_biz_*`, `karavali_biz_env_mode`) for backward compatibility.
- Run `npm run lint`, `npm run build`, `npm run rules:lint`, `npm run test:unit`, `npm run test:emulator`, and `npm run test:e2e` before opening a pull request.
- Never commit `.env` files, service account JSON keys, emulator debug logs, or personal email addresses.

---

## 15. License

No `LICENSE` file is currently present in this repository; all rights remain reserved by the repository owner until a license is explicitly added. Third-party open-source attributions are documented in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
