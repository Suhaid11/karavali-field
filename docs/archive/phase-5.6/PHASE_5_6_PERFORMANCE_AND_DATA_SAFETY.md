# Phase 5.6 — Performance, Hardening & Data Safety Report

**Application:** Karavali Field  
**Date:** 29 December 2026 (IST)  
**Production Safety Status:** `live_disabled` — Zero writes or deploys to `karavali-feild`; `kinetic-surface-v4flp` hard-blocked.

---

## 1. Server API Hardening & Resource Protection (`src/server/trustedApp.ts`)

All `/api/business/*` endpoints are protected by defense-in-depth middleware:

| Safeguard | Configuration / Enforcement | Behavior on Violation |
|---|---|---|
| Framework fingerprinting | `app.disable('x-powered-by')` | Removes `X-Powered-By: Express` header |
| Security & cache headers | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cache-Control: no-store, no-cache, must-revalidate, private`, `Pragma: no-cache` | Applied to every `/api/business/*` response |
| Origin allowlist guard | Validates `Origin` header on state-changing requests against configured localhost/app origins | `403 FORBIDDEN` (`ORIGIN_NOT_ALLOWED`) |
| Content-Type enforcement | Requires `application/json` on `POST` `/api/business/trusted-post/commit` | `415 UNSUPPORTED_MEDIA_TYPE` |
| Request body size ceiling | `express.json({ limit: '1mb' })` | `413 PAYLOAD_TOO_LARGE` |
| Malformed JSON parser guard | Dedicated JSON syntax error middleware | `400 BAD_REQUEST` (`INVALID_JSON`) — no stack trace leaked |
| In-memory rate limiting | `120 requests / 60s` sliding window per caller key (`uid` or IP) | `429 TOO_MANY_REQUESTS` + `Retry-After` header |
| Request execution timeout | `15,000 ms` hard timeout guard per request | `504 GATEWAY_TIMEOUT` |
| Safe audit logging | Structured metadata callback (operation, actor UID/role, status, latency) | Never logs `Authorization` headers, Bearer tokens, or sensitive secrets |
| Fail-closed default mode | Server refuses all `/api/business/trusted-post/*` and `/api/business/salesman/*` calls unless explicitly enabled for Emulator mode | `503 SERVICE_UNAVAILABLE` (`TRUSTED_POSTING_UNAVAILABLE`, `reasonCode: "MODE_NOT_ENABLED"`) |

---

## 2. Query Bounding & Pagination Safeguards

All 5 scoped Salesman Read APIs in `src/server/salesmanReadService.ts` enforce strict upper query limits so unbounded collection scans cannot exhaust memory or Firestore read budgets:
- `/api/business/salesman/catalog`: default `100`, hard max `200`, cursor pagination.
- `/api/business/salesman/my-stock`: hard max `200`, scoped strictly to `salesman:<uid>`.
- `/api/business/salesman/my-sales`: default `50`, hard max `100`, date-window filter + cursor pagination.
- `/api/business/salesman/shop-history`: default `25`, hard max `100`, scoped strictly to caller-authorized `shopId`.
- `/api/business/salesman/daily-summary`: single-day IST aggregation scoped strictly to `salesman:<uid>`.

---

## 3. Client Bundle Isolation & Secret Hygiene

| Audit Check | Command / Verification | Observed Result |
|---|---|---|
| Server Admin SDK excluded from browser bundle | `grep -rn "firebase-admin" dist/assets/*.js \| wc -l` | **`0` matches (PASS)** — `firebase-admin` never enters Vite client chunks |
| Hardcoded personal admin email eliminated | `grep -rn "mohdsuhaid5786" src/ server.ts firestore.rules firestore.rules.test.mjs scripts/ tests/` | **`0` matches (PASS)** |
| No service account keys or credentials in repo | Verified `.env.example`, `src/server/firebaseAdmin.ts`, `firebase-applet-config.json` | **PASS** — Emulator-only `initializeApp({ projectId: 'demo-karavali-feild' })` with zero production credentials |
| Dependency audit (`npm audit --omit=dev`) | Executed in workspace root | Returned **`ENOLOCK`** (no `package-lock.json` committed in workspace; `firebase-admin@14.7.0` is Apache-2.0, official Google SDK; lockfile-backed `npm audit` should be run in CI before any production release) |

---

## 4. Backward Compatibility & Existing Data Safety

Phase 5.6 preserves 100% backward compatibility with all existing local storage keys and operational preview/field collections:
- **Preserved Field Storage Keys:** All `beatadda_*` localStorage keys remain intact and untouched.
- **Preserved Preview Business Storage Keys:** All 16 `beatadda_preview_biz_*` keys remain intact; Preview Mode remains fully functional with zero breaking schema changes.
- **Preserved Environment Mode Switch:** `karavali_biz_env_mode` remains unchanged and defaults safely without enabling live production writes.
- **Graceful Shutdown:** `server.ts` hooks `SIGTERM` and `SIGINT` to invoke `shutdownTrustedAdminApp()` cleanly so Emulator/Admin SDK handles do not leak on process restart.
