# Karavali Field — Phase 5.4 Test Report

**Date:** 2026-12-29

## 1. Test Layer Summary
| Layer | Command / Tool | Result | Notes |
|---|---|---|---|
| Pure Unit & Repository Tests | `npm run test:unit` | **PASS (102/102)** | 96 baseline + 6 new tests in `src/utils/businessPhase54.test.ts` (0 failed, 0 skipped). |
| TypeScript Type Check | `tsc --noEmit` (`lint_applet`) | **PASS (exit 0)** | Zero errors after fixing `CashBankTransfer` fixture in test. |
| Production Build | `vite build` (`compile_applet`) | **PASS** | Clean build; ECharts remains isolated to `BusinessSuiteView` chunk. |
| Firestore Rules Static Lint | `npm run rules:lint` (`eslint firestore.rules`) | **PASS (exit 0)** | Zero lint errors. |
| Script Syntax Checks | `node --check` on 5 `.mjs` scripts | **PASS** | `NODE_CHECK_OK` (`backup-restore-drill`, `full-emulator-export-import-drill`, `run-emulator-suite`, `check-emulator-env`, `firestore.business.integration.test`). |
| Negative Fail-Closed Guards | `scripts/check-emulator-env.mjs` | **PASS (6/6 rejected)** | Rejected missing host, remote host, `karavali-feild`, `kinetic-surface-v4flp`, unknown project, and `nginx/1.22.1` on `127.0.0.1:8080`. |
| Dynamic Suite Runner | `node scripts/run-emulator-suite.mjs` | **EXIT 2 — `BLOCKED (NO_JAVA)`** | Cleanly reports blocked status without touching `firebase.json`. |
| Rules Emulator Suite | `firestore.rules.test.mjs` (15 `test(...)` blocks) | **`BLOCKED (NO_JAVA)`** | Not executed. |
| Business Firestore Integration | `tests/emulator/firestore.business.integration.test.mjs` (1 suite) | **`BLOCKED (NO_JAVA)`** | Not executed. |
| JSON Backup/Restore Drill | `scripts/backup-restore-drill.mjs` | **`BLOCKED (NO_JAVA)`** | Not executed. |
| Native 28-Col Export/Import Drill | `scripts/full-emulator-export-import-drill.mjs` | **`BLOCKED (NO_JAVA)`** | Not executed. |
| Browser Regression (Desktop `1440×900`) | `playwright-cli` (headless Chromium) | **PASS** | Preview loaded (`0` errors, `overflow: false`, `16` keys); Emulator showed `data-error-code="emulator_unavailable"` with zero Preview leak and zero misleading `"No businessSettings"`. |
| Browser Regression (Mobile `390×844`) | `playwright-cli` (headless Chromium) | **PASS** | `overflow: false` (`scrollW: 390`), clean danger alert, switched back to Preview + reload preserved `envMode: "preview"` and `16` keys. |
| Physical-Device Pilot Scenarios | — | **0/19 `NOT RUN`** | Requires real field devices. |
| External CA Review | — | **PENDING EXTERNAL CA REVIEW** | External accountant sign-off required prior to live accounting. |

## 2. Production Bundle Size vs Phase 5.3 Baseline
| Asset | Phase 5.3 Raw / Gzip / Brotli | Phase 5.4 Raw / Gzip / Brotli | Chunk Isolation |
|---|---|---|---|
| `BusinessSuiteView-*.js` | `1,732,856 / 391,330 / 311,030 B` | `1,738,083 / 391,576 / 311,975 B` | `hasEcharts=true, hasXlsx=false, hasMaplibre=false` |
| `index-*.js` | `4,311,896 / 951,292 / 753,911 B` | `4,315,646 / 948,546 / 754,230 B` | `hasEcharts=false, hasXlsx=true, hasMaplibre=true` |
| `index-*.css` | `132,527 / 19,864 / 15,882 B` | `132,748 / 19,750 / 15,926 B` | — |

Delta is minimal (+5.2 KB raw Business chunk, +246 B gzip) for the new `BusinessLoadError`, `classifyFirestoreLoadError`, `assertEmulatorCommitAllowed`, and EN/KN/HI error strings.
