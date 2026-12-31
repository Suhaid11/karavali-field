# Karavali Field — Physical-Device Field Pilot Runbook (Phase 4.1)

> **STOP — CRITICAL PROJECT-ID CHECK BEFORE STARTING**
> - App code (`/src/firebase.ts`) targets Firebase project **`karavali-feild`**.
> - Workspace config (`/firebase-applet-config.json`) points to **`kinetic-surface-v4flp`** (**DO NOT** deploy or write pilot data there).
> - Complete `/FIREBASE_RELEASE_CHECKLIST.md` Steps 1–4 before running Day 1 pilot scenarios.
> - **Headless Chromium testing does NOT substitute for real Android/iPhone field testing.** All physical-device items remain **`Not run`** until executed on real phones.

---

## 1. Pilot Roster & Duration
- **Project:** `karavali-feild` (Spark / free-tier compatible — zero paid services).
- **Minimum participants:** 1 Admin (desktop) + ≥2 active Salesmen.
- **Minimum devices:** ≥1 Android Chrome + ≥1 iPhone Safari (real Google accounts only; no sample mode).
- **Duration:** 3–5 consecutive business days including one IST midnight rollover and one planned offline block.

---

## 2. Pre-Pilot Readiness
- [ ] `npm run test:rules` passed 100% on a Java-capable machine against `demo-karavali-feild`.
- [ ] Reviewed `/firestore.rules` and `/firestore.indexes.json` published to **`karavali-feild`** and verified in Console.
- [ ] Production domain added to Firebase Auth Authorized Domains.
- [ ] Live production security headers verified via `curl -sI https://<prod-domain>`.
- [ ] Baseline backup taken and validated per `/DATA_RECOVERY_RUNBOOK.md`.
- [ ] PWA installed to home screen on test Android and iPhone devices.

---

## 3. All 19 Real-Device Scenarios (Grouped by Category)

### Authentication
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 1 | New user onboarding gate | Android / New Salesman | Sign in with fresh Google account. | Created with `active: false`, `role: "salesman"`; sees *"Waiting for admin approval"*; blocked from protected collections. | _Pending device test_ | **Not run** |
| 2 | Admin approval & disable (Auth caveat check) | Desktop Admin + iPhone/Android Salesman | Admin approves user (reload gains access); Admin later sets `active: false`; salesman tries reading/refreshing. | Approved user gets access. Disabled user gets denied immediately by `isActiveUser()` and app clears protected screens to waiting gate (note: Auth ID token itself expires naturally ~1 hr unless disabled in Firebase Auth Console). | _Pending device test_ | **Not run** |

### User Permissions
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 5 | Salesman cross-user isolation | iPhone / Salesman B | Attempt to view Salesman A's unrouted shops, photos, visits, or sales. | Salesman B cannot read or modify Salesman A's private records. | _Pending device test_ | **Not run** |

### Shop Management
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 3 | Add shop with photo & GPS | Android / Salesman A | Add Bengaluru shop with camera photo (<200 KB compressed) and GPS pin; test empty owner name/phone. | Required fields enforced; saved as `pending_approval`; photo stored in `shopPhotos`. | _Pending device test_ | **Not run** |
| 4 | Admin shop approval | Desktop / Admin | Review Salesman A's pending shop, photo, and coords; approve. | Status updates to `approved`; shop becomes selectable in Routes. | _Pending device test_ | **Not run** |

### GPS Accuracy & Route Management
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 6 | Route creation & optimisation | Desktop / Admin | Create named route with 4–6 approved shops, assign Salesman A, repeat weekly incl. today (IST), run *Optimise route*, reorder manually, save. | Route appears in Salesman A's **Today** tab in exact saved order with pins `1..N`. | _Pending device test_ | **Not run** |
| 9 | Out-of-range / poor GPS flag | iPhone / Salesman A | Check in >100 m from shop pin or with poor GPS accuracy. | App asks for reason, flags visit for Admin, and does **not** block check-in. | _Pending device test_ | **Not run** |

### Navigation Handoff
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 7 | Map & native navigation handoff | Android & iPhone / Salesman A | Pan/zoom Bengaluru map, search localities, tap **Navigate** on Shop 1. | OpenFreeMap tiles render; native Google/Apple Maps opens at exact shop coordinates. | _Pending device test_ | **Not run** |

### Visits
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 8 | GPS check-in & single-open lock | Android / Salesman A | Check in at Shop 1; attempt Shop 2 check-in before checkout. | Shop 1 becomes `open` with server timestamp; concurrent second open visit blocked. | _Pending device test_ | **Not run** |
| 12 | Skipped visit blocks sale entry | iPhone / Salesman A | Mark Shop 2 **Skipped** with reason; try attaching a sale. | Skip reason saved; sale add/edit disabled in UI and rejected by `firestore.rules`. | _Pending device test_ | **Not run** |
| 13 | No-sale visit outcome | Android / Salesman A | Check in Shop 3, choose **No sale**, try blank reason (blocked), then enter reason & remark. | Saved as `no_sale` with reason & server checkout timestamp. | _Pending device test_ | **Not run** |

### Sales & Audit History
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 10 | Sale entry validation & paise math | Android / Salesman A | Enter `sale: 1000.10`, `cash: 400.05`, `UPI: 600.05`. Try negative & overpayment. | Balance equals `0` exactly; negative numbers and overpayment rejected. | _Pending device test_ | **Not run** |
| 11 | Same-day IST edit & change log | Android Salesman A + Desktop Admin | Edit today's sale & an approved shop's remark/location; inspect logs as Admin. | Salesman edits own sale same IST day only; old/new values, actor, and timestamp shown in Admin logs. | _Pending device test_ | **Not run** |

### Offline Queue, Synchronization & Account Switching
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 14 | Offline shop, visit & sale queue | Android / Salesman A | Turn on Airplane Mode; save shop edit, visit action, and sale; inspect Sync Status Bar. | Queued under Salesman A's `ownerUid`; persists cleanly across page refresh. | _Pending device test_ | **Not run** |
| 15 | Reconnect sync, dedupe & retry | Android / Salesman A | Disable Airplane Mode; tap **Retry now** if needed; double-tap save on slow 3G. | Items sync exactly once (no duplicates); Sync Status Bar updates last synced IST time. | _Pending device test_ | **Not run** |
| 16 | Account switching / shared device | Android / Salesman A → B | Queue offline item as A, tap Sign Out (check warning), sign in as B. | Warning displays unsynced count; B cannot view or sync A's queued items; re-enabling/returning to A does not duplicate items. | _Pending device test_ | **Not run** |
| 17 | Version conflict alert | Desktop Admin + Android Salesman A | While A is offline editing Shop 1, Admin edits Shop 1 online; then A reconnects. | Conflicting op enters **Needs attention** with conflict reason instead of silently overwriting Admin's edit. | _Pending device test_ | **Not run** |

### Reporting & Physical Excel Export
| # | Scenario | Device / Role | Steps | Expected Result | Actual Result | Pass / Fail |
|---|---|---|---|---|---|---|
| 18 | Daily Closeout & complete pagination | Desktop / Admin | Open **Sheet → Daily closeout**, verify complete load banner clears, check KPIs, completion %, reconciliation, drill into **Sheet register**, filter dates/route/status. | Totals match underlying records with zero truncation; drill-down applies salesman filter. | _Pending device test_ | **Not run** |
| 19 | Physical Excel download, sharing & JSON snapshot | Desktop / Admin (+ Mobile share) | Test remark `=1+1`, download `.xlsx` and JSON snapshot, open `.xlsx` in Excel/Sheets/mobile viewer and share file. | `=1+1` exported as `'=1+1` (safe text); totals match Closeout; file opens & shares cleanly; JSON carries non-backup disclaimer. | _Pending device test_ | **Not run** |

---

## 4. Mandatory Real-Device `Not run` Verification Tracker
- **Android Google Sign-In:** **Not run**
- **iPhone Google Sign-In:** **Not run**
- **Real GPS accuracy (15s lock / 20m / 100m threshold):** **Not run**
- **Native navigation handoff (Google Maps / Apple Maps):** **Not run**
- **Offline reconnection (Airplane Mode → 3G/4G/Wi-Fi):** **Not run**
- **Physical Excel download & sharing:** **Not run**

---

## 5. Administrator Pilot Sign-Off
| Field | Value |
|---|---|
| Firebase Project Verified | `karavali-feild` (`kinetic-surface-v4flp` untouched) |
| Rules Published & Confirmed Date | `________________` |
| Pilot Dates (Start – End IST) | `________________` |
| Android Device / OS / Browser | `________________` |
| iPhone Device / OS / Browser | `________________` |
| Critical Defects Found (P0/P1) | `0 / ____` |
| Admin Lead Name & Signature | `________________` |
| Final Decision | `☐ HOLD`  `☐ GO FOR BENGALURU ROLLOUT` |
