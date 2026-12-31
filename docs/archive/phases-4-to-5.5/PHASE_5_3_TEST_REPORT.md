# Karavali Field — Phase 5.3 Test & Bundle Report (`PHASE_5_3_TEST_REPORT.md`)

## 1. Executed Test & Build Matrix
| Check | Command | Result | Details |
|---|---|---|---|
| Unit Tests | `npm run test:unit` | **PASS** | **96/96 passed, 0 failed, 0 skipped** (92 baseline + 4 new `businessRepository.test.ts` suites) |
| Firestore Rules Lint | `npm run rules:lint` | **PASS** | `eslint firestore.rules` — 0 errors |
| TypeScript Check | `tsc --noEmit` (`lint_applet`) | **PASS** | 0 errors across all app & test files |
| Production Build | `vite build` (`compile_applet`) | **PASS** | Built cleanly |
| Node Syntax Checks | `node --check scripts/*.mjs tests/emulator/*.mjs` | **PASS** | All 3 new `.mjs` scripts parse cleanly |
| Fail-Closed Guard Matrix | `node scripts/check-emulator-env.mjs` | **PASS (5/5 rejected)** | Missing host, remote host, `kinetic-surface-v4flp`, live `karavali-feild`, and `nginx/1.22.1` on port 8080 all exited `1` |
| Persistence Grep | `src/components/business/` | **PASS** | `CLEAN_ZERO_MATCHES` |
| `firestore.rules` SHA-256 | `sha256sum firestore.rules` | **UNCHANGED** | `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699` |
| Desktop Browser (`1440×900`) | `playwright-cli` | **PASS** | Preview loads (`0` console errors, `overflow: false`, `16` keys), Dry-run `Errors: 0, Warnings: 0`, Emulator switch fails closed with zero Preview data leaked, switching back restores Preview |
| Mobile Browser (`390×844`) | `playwright-cli` | **PASS** | `scrollW: 390, innerW: 390, overflow: false`, reload preserves `16` Preview keys & `karavali_biz_env_mode=preview` |

## 2. Blocked / Not Run Tests (Honest Reporting)
| Check | Status | Reason |
|---|---|---|
| Rules Emulator (`npm run test:rules`) | **`BLOCKED (NO_JAVA)`** | Java absent; `firebase-tools 15.39.0` requires Java 21+ (target 25) |
| Business Emulator Integration (`npm run test:emulator:business`) | **`BLOCKED (NO_JAVA)`** | Java absent + container port `8080` occupied by `nginx/1.22.1` |
| Synthetic Backup/Restore Drill (`npm run drill:emulator:backup`) | **`BLOCKED (NO_JAVA)`** | Java absent + container port `8080` occupied by `nginx/1.22.1` |
| 19 Physical-Device Field Pilot Scenarios | **`NOT RUN`** | Requires physical Android/field devices outside container |
| Production Hosting Header Verification | **`NOT RUN`** | No production deploy executed or authorized |

## 3. Production Bundle Comparison vs Phase 5.2
| Asset | Phase 5.2 Raw / Gzip / Brotli | Phase 5.3 Raw / Gzip / Brotli | Delta (Raw / Gzip / Brotli) | Chunk Flags |
|---|---|---|---|---|
| `BusinessSuiteView-*.js` | `1,651,743 / 376,798 / 299,662 B` | **`1,732,856 / 391,330 / 311,030 B`** | `+81,113 / +14,532 / +11,368 B` | `hasEcharts=true`, `hasXlsx=false`, `hasMaplibre=false` |
| `index-*.js` | `4,298,140 / 948,079 / 751,371 B` | **`4,311,896 / 951,292 / 753,911 B`** | `+13,756 / +3,213 / +2,540 B` | `hasEcharts=false`, `hasXlsx=true`, `hasMaplibre=true` |
| `index-*.css` | `131,948 / 19,761 / 15,803 B` | **`132,527 / 19,864 / 15,882 B`** | `+579 / +103 / +79 B` | — |

The `+14.5 KB` gzip increase in `BusinessSuiteView` comes from bundling the repository abstraction (`createBusinessRepository`, `FirestoreBusinessRepository`, `PreviewBusinessRepository`) inside the lazy-loaded Business chunk; ECharts remains cleanly isolated from `index-*.js`.
