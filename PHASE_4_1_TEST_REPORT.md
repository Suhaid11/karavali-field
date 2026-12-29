# Karavali Field — Phase 4.1 Test Report & Release Gate Evidence

**Date:** 2026-12-28  
**Firebase Target in App Code (`/src/firebase.ts`):** `karavali-feild`  
**Platform Container Config (`/firebase-applet-config.json`):** `kinetic-surface-v4flp` (**NOT deployed to**)  
**Production Deployment Occurred?** **No**  
**Rules Deployment Occurred?** **No**  

Status legend: **Passed** | **Failed** | **Blocked** | **Not run**

---

## 1. Exact Automated Test & Build Results

| Verification | Command / Method | Exact Result | Status |
|---|---|---|---|
| Unit tests (incl. 350 visits & 550 sales pagination) | `npx --yes tsx --test src/utils/*.test.ts` | **59 passed, 0 failed, 0 skipped** (8 suites, 2.08 s) | **Passed** |
| TypeScript check | `npm run lint` (`tsc --noEmit`) | 0 errors | **Passed** |
| Firestore Rules ESLint | `npm run rules:lint` (`eslint firestore.rules`) | 0 errors, 0 warnings | **Passed** |
| Rules test file syntax | `node --check firestore.rules.test.mjs` | `RULES_TEST_SYNTAX_OK` | **Passed** |
| Firebase config JSON syntax | `firebase.json`, `firestore.indexes.json` | `JSON_OK` | **Passed** |
| Production build | `compile_applet` (`vite build`) | Built cleanly (`dist/sw.js`, `dist/manifest.webmanifest` present) | **Passed** |
| `dist/` bundle project-ID & secret scan | `grep` on `dist/assets/*.js` | 0 refs to `kinetic-surface-v4flp`, `ai-studio-43e4f6db`, `rules-unit-testing`, `PRIVATE KEY`; 4 refs to `karavali-feild` | **Passed** |
| Local Express security headers | `curl -sI http://localhost:3000` | `200 OK`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self), camera=(self), microphone=()` | **Passed** |
| Headless Chromium regression | `playwright-cli` (`1440x900` + `390x844`) | Admin Routes/Sheet/Closeout, EN/KN/HI raw-key check, Salesman mobile view, **0 console errors**, 3 upstream MapLibre highway-shield warnings | **Passed** |
| Firestore Rules Emulator Suite | `npm run test:rules` (`demo-karavali-feild`) | `Error: Could not spawn java -version. Please make sure Java is installed and on your system PATH.` | **Blocked** |
| Live production rules diff & publish | Manual (`--project=karavali-feild`) | Not executed (no automatic deployment permitted) | **Not run** |
| Live production indexes deploy | Manual (`--project=karavali-feild`) | Not executed | **Not run** |
| Live production hosting headers | `curl -sI https://<prod-domain>` | Not executed (no public domain deployed in this milestone) | **Not run** |
| Full database backup & restore drill | Local workstation procedure (`DATA_RECOVERY_RUNBOOK.md`) | Not executed (no admin IAM creds / no Java emulator in container) | **Not run** |
| Physical-device pilot (19 scenarios) | `FIELD_PILOT_RUNBOOK.md` | Android/iPhone Google Sign-In, GPS, native nav, offline reconnect, Excel share all pending real devices | **Not run** |

---

## 2. Notable Findings Recorded During Verification
1. **Emulator config fixed (`firebase.json` + `@firebase/rules-unit-testing` devDependency + `demo-karavali-feild`):** Only the missing Java runtime blocks execution inside this container. Running `npm run test:rules` on any machine with JDK/JRE 11+ will immediately execute the complete suite against `/firestore.rules`.
2. **Static attachments note:** `public/assets/aistudio/*` contains plain-text pasted attachments copied by Vite into `dist/assets/aistudio/*`. These are not executable code or secrets, though operators may remove unused pasted text files before public static hosting.
3. **MapLibre upstream warnings:** 3 harmless OpenFreeMap shield filter warnings (`highway-shield-non-us`, `highway-shield-us-interstate`, `road_shield_us`).
4. **Pagination verified locally:** `src/utils/pagination.test.ts` verified **350 visits** (4 pages, >300 cap) and **550 sale entries** (5 pages, >500 cap) with deliberate overlapping cursors, exact integer-paise financial totals, legacy doc handling (empty `routeDate`), `maxPages` truncation alert, stuck-cursor protection, and live-delta merging.

---

## 3. Release Verdict (Strict Evidence Standard)

**VERDICT: `NOT READY`** *(for full production release — awaiting emulator pass, manual rules publish to `karavali-feild`, backup drill, live hosting header check, and real-device pilot).*

- **Safe for:** Local UI/code review, sample-data demo, and running `npm run test:rules` on a Java-capable workstation.
- **Not yet cleared for:** Unrestricted Bengaluru sales-team rollout.
- **Exact manual gates remaining:** See `/FIREBASE_RELEASE_CHECKLIST.md`, `/DATA_RECOVERY_RUNBOOK.md`, and `/FIELD_PILOT_RUNBOOK.md`.
