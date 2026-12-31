# Karavali Field — Phase 5.2 Baseline & Code Audit Report

**Audit Date:** 2026-12-28  
**Target Firebase Project:** `karavali-feild` (`/src/firebase.ts`)  
**Forbidden / Unrelated Config:** `kinetic-surface-v4flp` (`/firebase-applet-config.json` — untouched, never deployed to)  
**Overall Production Release Verdict:** **`NOT READY`**

---

## 1. Ten-Point Baseline Audit

| # | Audit Area | Observed State / Evidence | Status |
|---|---|---|---|
| 1 | Runtime Toolchain | Node.js available; Firebase CLI `/usr/local/bin/firebase` `15.39.0`; **`java: not found` (`NO_JAVA`)** | **BLOCKED (Java)** |
| 2 | Project ID Separation | `src/firebase.ts` targets `karavali-feild`; `kinetic-surface-v4flp` exists only in `firebase-applet-config.json` (lines 2, 5, 7), `src/utils/businessEnv.ts` (hard-block constant), and comment in `src/repositories/firestoreBusinessRepository.ts:50` | **PASS** |
| 3 | Firestore Rules Integrity | `/firestore.rules` SHA-256 `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`; 28 explicit collection matches + root deny; `eslint firestore.rules` **0 errors** | **PASS (static)** |
| 4 | Rule Overlap Check | Zero permissive rule overlap; all 18 Business Suite collections are cleanly disjoint from the 10 Phase 1–4 collections (`admins`, `users`, `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`) | **PASS** |
| 5 | 18 vs 16 Collection Reconciliation | `firestore.rules` secures **18** Business collections; `businessMigration.ts` migrates **16**; **2** are intentionally target-side runtime/tracking collections (`idempotencyKeys`, `migrationManifests`) | **PASS** |
| 6 | Transaction & Idempotency Audit | Caught & fixed missing `opType`/`payloadHash` validation in `businessTransactions.ts` + missing `updatedByUid` / `createdAt` overwrite on existing docs in `firestoreBusinessRepository.ts` and `businessTransactions.ts` | **PASS (in-memory)** / **BLOCKED (Emulator)** |
| 7 | Repository Wiring Audit | `BusinessSuiteView.tsx` lines 26, 76, 80 still call `loadBusinessDataset` / `saveBusinessDataset` directly (local preview mode). `PreviewBusinessRepository` and `FirestoreBusinessRepository` exist as ready adapters but are **not yet wired** into every Business sub-view | **OPEN GAP (documented)** |
| 8 | Indexes vs Active Queries | `firestore.indexes.json` defines 18 composite indexes (6 Phase 1–4 + 12 Phase 5.1 Business Suite). Active `firestoreBusinessRepository.ts` pagination queries currently use single-field `orderBy(documentId())`; the 12 Business composite indexes are pre-staged for future filtered/date-sorted queries | **PASS (verified)** |
| 9 | Bundle & Lazy Loading | `BusinessSuiteView-CybxMjST.js` is lazy-loaded (`src/App.tsx:151`) and is the **only** chunk containing `echarts`; salesmen never download `BusinessSuiteView` or `echarts` | **PASS** |
| 10 | Physical Devices / External Reviews | 19 scenarios in `FIELD_PILOT_RUNBOOK.md` remain **`NOT RUN`**; CA review remains **`PENDING EXTERNAL REVIEW`**; App Check remains unenforced (`NOT CONFIGURED`) | **NOT RUN / PENDING** |

---

## 2. Genuine Defects Caught & Fixed During Phase 5.2

### Defect 1 — Idempotency Replay Without `opType` / `payloadHash` Validation
- **Where:** `/src/utils/businessTransactions.ts`
- **Impact:** Reusing the same `idempotencyKey` with a different operation type or modified payload previously returned `{ idempotentReplay: true }` silently instead of rejecting.
- **Fix:** Added `TransactionDomainError('idempotency_conflict')`, deterministic dependency-free `computePayloadHash()` (dual 32-bit FNV-1a over canonical sorted JSON), `payloadHash` on `IdempotencyRecord`, and `assertIdempotencyMatch()` across **all 9 posting transaction functions**:
  - `postSalesInvoiceTx`
  - `postPurchaseBillTx`
  - `postCreditNoteTx`
  - `postDebitNoteTx`
  - `postPaymentTx`
  - `postExpenseTx`
  - `postCashTransferTx`
  - `postStockAdjustmentTx`
  - `postStockTransferTx`

### Defect 2 — Missing `updatedByUid`/`createdByUid` and `createdAt` Overwrite Risk Under Firestore Rules
- **Where:** `/src/repositories/firestoreBusinessRepository.ts` and `/src/utils/businessTransactions.ts`
- **Impact:** `firestore.rules` `hasValidBizCreateMeta` requires `updatedByUid == request.auth.uid`, and `hasValidBizUpdateMeta` requires `incoming().createdAt == existing().createdAt`. Calling `tx.set()` on existing `stockBalances` or `salesDocuments` would overwrite `createdAt` or omit `updatedByUid`, causing real Firestore rules rejection.
- **Fix:** Updated `createTxRunner().set()` in `firestoreBusinessRepository.ts` to populate `createdByUid`/`updatedByUid`, and updated `postSalesInvoiceTx`, `postPurchaseBillTx`, `postCreditNoteTx`, `postDebitNoteTx`, `postStockAdjustmentTx`, and `postStockTransferTx` to emit `createdByUid`+`updatedByUid` on create and use `tx.update()` when records already exist (preserving `createdAt` and `createdByUid`).

### Defect 3 — Wall-Clock Drift in Migration Manifest Checksum Verification
- **Where:** `/src/utils/businessMigration.ts`
- **Impact:** Newly added `collectionChecksums['stockBalances']` initially hashed derived rows containing `updatedAtMs: nowMs`, causing `verifyMigrationManifestIntegrity(dataset, manifest)` to fail when executed at a different millisecond than manifest generation.
- **Fix:** Stripped volatile `updatedAtMs` when computing `collectionChecksums['stockBalances']`; verified via unit test across distinct `nowMs` values and reversed array order.

---

## 3. Repository Wiring Honesty Note
- **Current runtime path:** `src/components/business/BusinessSuiteView.tsx` (lines 26, 76, 80) reads/writes `localStorage` directly via `loadBusinessDataset()` / `saveBusinessDataset()` (`beatadda_preview_biz_*` keys preserved untouched).
- **Ready adapters:** `src/repositories/previewBusinessRepository.ts` and `src/repositories/firestoreBusinessRepository.ts` implement `BusinessRepository` cleanly, with `assertWritesAllowedForEnv()` hard-blocking live writes to `karavali-feild` and permanently rejecting `kinetic-surface-v4flp`.
- **Action before Firestore pilot:** Wire `BusinessSuiteView` and sub-views through the `BusinessRepository` interface once Java Firestore Emulator validation passes.

---

## 4. Bundle Size & Lazy-Loading Audit (Fresh Build)

| Chunk (`dist/assets/`) | Raw Size | Gzip Size | Brotli Size | `echarts` | `xlsx` | `maplibre` |
|---|---:|---:|---:|---|---|---|
| `BusinessSuiteView-CybxMjST.js` | 1,651,743 B (~1.58 MB) | 376,798 B (~368.0 KB) | 299,662 B (~292.6 KB) | **Yes** (lazy only) | No | No |
| `index-wUbHCWEF.js` | 4,298,140 B (~4.10 MB) | 948,079 B (~925.9 KB) | 751,371 B (~733.8 KB) | **No** | Yes | Yes |
| `index-eI5NdnY-.css` | 131,948 B (~128.9 KB) | 19,761 B (~19.3 KB) | 15,803 B (~15.4 KB) | No | No | Yes |

- `echarts` imports verified via `grep`: only `src/components/business/BusinessAnalyticsView.tsx` (type-only) and `src/components/business/EChartBox.tsx` (tree-shaken `echarts/core` + `BarChart`, `LineChart`, `PieChart`, `CanvasRenderer`).
- `vite.config.ts` retains `VitePWA` manifest branding **Karavali Field**, `maximumFileSizeToCacheInBytes: 5 MB`, and OpenFreeMap runtime caching.

---

## 5. `firestore.indexes.json` vs Active Queries

| Group | Index Count | Active Query Usage |
|---|---:|---|
| Phase 1–4 (`visits`, `saleEntries`, `shopChangeLogs`, `saleChangeLogs`) | 6 | Actively supports cursor-paginated Sheet/Daily Closeout and audit log queries |
| Phase 5.1 Business (`salesDocuments`, `purchaseDocuments`, `payments`, `stockMovements`, `journalEntries`, `businessAuditLogs`) | 12 | Pre-staged for future filtered/date-sorted Firestore repository queries; current `firestoreBusinessRepository.ts` uses single-field `orderBy(documentId())` |
