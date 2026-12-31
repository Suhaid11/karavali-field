# Karavali Field — Phase 5.5 Verification & Test Report

**Date:** 29 December 2026 (IST)  
**Test Environment:** Container Linux, Node `v22.24.0`, Firebase CLI `15.39.0`, Java `NOT INSTALLED (NO_JAVA)`, Playwright/Chromium `NOT INSTALLED`

---

## 1. Summary of Executed Checks

| Check / Suite | Command | Result | Observed Details |
|---|---|---|---|
| **TypeScript Typecheck** | `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| **Production Vite Build** | `npm run build` (`vite build`) | **PASS** | Built cleanly; `dist/assets` 6.9M total (`index` 4.4M, `BusinessSuiteView` 1.7M lazy, `maplibre-gl-worker` 495K, `InvoicePrintModal` 163K lazy, `index.css` 132K, `SalesmanDistributorView` 76K lazy) |
| **Unit & Integration Test Suite** | `npm run test:unit` | **PASS (108 / 108)** | 8 suites, 108 tests, **108 passed, 0 failed, 0 skipped**, duration `5.39s` |
| **Firestore Rules Syntax Lint** | `npm run rules:lint` (`eslint firestore.rules`) | **PASS** | 0 errors |
| **Live Dev Server Smoke (`/` & `/api/health`)** | `curl http://localhost:3000/` & `/api/health` | **PASS** | HTTP `200`; `/api/health` reports `trustedPostingCommitEnabled: false` |
| **Trusted Posting Validate Endpoint** | `POST /api/business/trusted-post/validate` | **PASS** | Empty → HTTP `400`; Valid (`47300` paise) → HTTP `200 ok:true`; Tampered (`10000` vs `47300`) → HTTP `422 TAMPER_OR_POLICY_VIOLATION` |
| **Trusted Posting Commit Endpoint (Fail-Closed)** | `POST /api/business/trusted-post/commit` | **PASS** | HTTP `503 TRUSTED_POSTING_UNAVAILABLE` with security headers verified |
| **Local Firestore Emulator Suite (4 Suites)** | `node scripts/run-emulator-suite.mjs` | **BLOCKED (`NO_JAVA`)** | Exact output: `rulesEmulator`, `businessTransactionEmulator`, `jsonBackupRestoreDrill`, `nativeExportImport28ColDrill` all `BLOCKED (NO_JAVA)` (JDK 21+ required) |
| **Automated Headless Browser E2E** | Playwright / Chromium availability check | **NOT EXECUTED** | Playwright & Chromium are not installed in this container |
| **Physical Device Field Pilot** | Manual Android/iOS matrix | **0 / 19 (PENDING)** | Requires real mobile devices outside container |
| **External CA GST/Accounting Sign-Off** | External audit packet review | **PENDING** | External chartered accountant review outside container |

---

## 2. Phase 5.5 Automated Test Coverage Added (`src/utils/businessPhase55.test.ts` & `src/utils/validation.test.ts`)

1. **Clean Empty Startup (`createEmptyBusinessDataset`):** Verifies 0 synthetic operational records, structural `wh_main`/`wh_quarantine`, zero-balance starter CoA & Cash/Bank accounts, and exact 16 `beatadda_preview_biz_*` keys preserved (`businessRepository.test.ts`).
2. **Safe Provenance Sample Data Cleanup (`runSafeSampleDataCleanup`):** Verifies snapshot creation, `productionTouched: false`, `storageKeysPreserved: true`, removal of all verified synthetic Field + Business records (`>20` synthetic records → `0`), 100% preservation of user-created records (`shop_real_1`, `party_real_1`, `item_real_1`), and deterministic pre/post checksums.
3. **Blank Master Data Templates & Bulk Import Validation (`masterDataImport.ts`):** Verifies 0 sample rows in `.xlsx` and `.csv` templates for products, customers, suppliers, and opening stock; verifies valid import parsing, invalid GST rejection, duplicate SKU detection (in-file & existing).
4. **Full End-to-End Distributor Operations Cycle:**
   - Opening Stock (`+100` packs @ ₹180) + balanced journal + duplicate opening stock blocked (`duplicate_opening_stock`).
   - Purchase Bill (`+50` packs @ ₹200 + 5% GST) + duplicate supplier invoice blocked (`duplicate_supplier_bill`) + Purchase Return Debit Note (`-10` packs → `Main = 140`).
   - Salesman Stock Allocation (`40` packs `Main → Ravi`: `Main = 100`, `Ravi = 40`) + over-allocation (`101`) blocked (`insufficient_stock`).
   - Salesman Discount Limit (`10%` allowed, `20%` blocked for salesman, `20%` allowed for Admin).
   - Salesman GST Invoice (`25` packs @ ₹250, 10% discount, 5% GST → `Ravi = 15`) + oversell (`25` > `15`) blocked (`insufficient_stock`) + Split Cash (₹2,000) + UPI (₹2,000) collections leaving Credit balance.
   - Customer Sales Returns (Credit Notes): `3` packs Saleable (`Ravi: 15 → 18`), `2` packs Damaged (`Ravi = 18`, `Quarantine = 2`), over-return (`21 > 20`) blocked (`over_return_blocked`).
   - Unsold Stock Return (`10` packs physical transfer `Ravi → Main`: `Ravi = 8`, `Main = 110`).
   - EOD Reconciliation (`0 + 40 - 25 + 3 - 10 = 8` expected; actual `7` → explicit `-1` variance).
   - Reconciled Daily Sales Reports (`My Sales` sees `1` invoice, `2` credit notes, exact Net Sales & Cash/UPI collections; other salesman sees `0`).
5. **Minimal Mobile Add Shop & Trusted Server-Side Posting Tamper Detection:**
   - Verifies minimal Add Shop (name + GPS pin + route only, blank owner/phone) passes; invalid non-empty phone rejected.
   - Verifies `validateAndRecalculateInvoicePayload()` accepts accurate invoice, rejects tampered totals (`47300` vs `10000`), rejects excessive salesman discount (`20%` > `15%`), and rejects insufficient stock (`50` > `10`).

---

## 3. Verbatim Emulator Gate Output

```json
{
  "status": "BLOCKED (NO_JAVA)",
  "reason": "NO_JAVA",
  "minJavaMajor": 21,
  "projectId": "demo-karavali-feild",
  "rulesEmulator": "BLOCKED (NO_JAVA)",
  "businessTransactionEmulator": "BLOCKED (NO_JAVA)",
  "jsonBackupRestoreDrill": "BLOCKED (NO_JAVA)",
  "nativeExportImport28ColDrill": "BLOCKED (NO_JAVA)",
  "hint": "Install Temurin/OpenJDK 21+ (or 25) locally and re-run `node scripts/run-emulator-suite.mjs`."
}
```
