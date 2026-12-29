# Karavali Field — Phase 5 Test & Verification Report

**Date:** 2026-12-28  
**Phase 4.1 Release Verdict (Unchanged):** **`NOT READY` for production release**  
**Phase 5 Mode:** Local preview storage (`beatadda_preview_biz_*`) — **zero production deployments or Firestore writes**

---

## 1. Automated Tests Executed
| Check | Command | Result |
| --- | --- | --- |
| Full Unit Test Suite (Phases 1–5) | `npx --yes tsx --test src/utils/*.test.ts` | **78 / 78 PASS (0 failed)** |
| — New Phase 5A `billing.test.ts` | included above | **10 / 10 PASS** |
| — New Phase 5B `inventory.test.ts` | included above | **4 / 4 PASS** |
| — New Phase 5C `accounting.test.ts` | included above | **2 / 2 PASS** |
| — New Phase 5D `analytics.test.ts` | included above | **3 / 3 PASS** |
| Sample Dataset Accounting Sanity | `computeTrialBalance` / `computeBalanceSheet` / `computeProfitAndLoss` | **TB Balanced (`Dr ₹2,74,640.60 == Cr ₹2,74,640.60`), BS Balanced (`Assets ₹2,42,530.60 == E+L ₹2,42,530.60`), Net Profit `₹3,230.00` (COGS `₹28,460.00`)** |
| TypeScript Check | `tsc --noEmit` (`lint_applet`) | **PASS (0 errors)** |
| Security Rules Syntax Lint | `eslint firestore.rules` | **PASS (0 errors)** |
| Production Vite Build | `vite build` (`compile_applet`) | **PASS** |
| Firestore Emulator Rules Tests | `npm run test:rules` | **BLOCKED** — Java JDK not installed in container |

## 2. Bundle Code-Splitting Verification
- `dist/assets/index-*.js`: **4.1 MB** (salesman initial load does **NOT** include Apache ECharts or Business Suite).
- `dist/assets/BusinessSuiteView-*.js`: **1.6 MB** (lazy-loaded on Admin `Business` tab click, includes modular Apache ECharts `6.1.0` canvas renderer).

## 3. Headless Chromium Verification (`playwright-cli`)
- **Desktop (`1440×900`):** Verified login, sample admin mode, primary nav, `Business` Overview & Analytics (Apache ECharts rendered with rich ARIA descriptions & exact `Reconciled to Sheet` check), `Sales & Invoices` (with field-sales bridge & Rule 46 GST documents), `Accounts & GST` (`TB & BS: Balanced`, P&L with COGS). **0 console errors** (only known upstream MapLibre/OpenFreeMap highway shield warnings).
- **Mobile (`390×844`):** First capture caught horizontal overflow → fixed in `BusinessSuiteView.tsx`, `BusinessAnalyticsView.tsx`, and `EChartBox.tsx` → re-verified clean `p5-mobile-business.png` with **0 console errors**.
- **Saved Screenshots (`.aistudio/artifacts/computer_use/`):**
  - `p5-business-dashboard.png`
  - `p5-sales-invoice.png`
  - `p5-accounting-pnl.png`
  - `p5-mobile-business.png`

## 4. Not Tested / Blocked in This Environment
- **Firestore Security Rules emulator execution (`npm run test:rules`)** — Blocked (no Java in container).
- **Live Firebase `karavali-feild` reads/writes/transactions** — Not run (no production deployment or test writes authorized).
- **Physical printer output for `window.print()`** — Only CSS print layout verified in code.
- **Physical barcode scanner hardware wedge** — Keyboard `Enter` exact-match implemented; hardware scanner untested.
- **CA statutory review of GST prep reports & 19 physical-device pilot scenarios** — Not run.
