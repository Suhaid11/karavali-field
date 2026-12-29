# Karavali Field — Phase 5.2 Physical-Device Pilot Matrix

**Date:** 2026-12-28  
**Source Runbook:** `/FIELD_PILOT_RUNBOOK.md` (all 19 original real-device scenarios preserved verbatim)  
**Target Firebase Project:** `karavali-feild` (NEVER `kinetic-surface-v4flp`)  
**Overall Pilot Status:** **`NOT RUN` (0 / 19 executed on physical devices)**

> **Honest Verification Rule:** Headless Chromium checks do **NOT** substitute for real Android Chrome and iPhone Safari field tests. Every row below remains **`NOT RUN`** until executed by human testers on physical phones after rules emulator testing and authorized publication.

---

## 1. All 19 Real-Device Scenarios

| # | Category | Scenario | Device / Role | Expected Result | Status | Tester / Date / Evidence |
|---|---|---|---|---|---|---|
| 1 | Authentication | New user onboarding gate | Android / New Salesman | Created with `active: false`, `role: "salesman"`; sees *"Waiting for admin approval"*; blocked from protected collections. | **NOT RUN** | _Pending human device test_ |
| 2 | Authentication | Admin approval & disable (Auth caveat check) | Desktop Admin + iPhone/Android Salesman | Approved user gains access; disabled user denied immediately by `isActiveUser()` and cleared to waiting gate (ID token naturally expires ~1 hr unless disabled in Auth Console). | **NOT RUN** | _Pending human device test_ |
| 3 | Shop Management | Add shop with photo & GPS | Android / Salesman A | Required fields enforced; saved as `pending_approval`; compressed photo (<200 KB) stored in `shopPhotos`. | **NOT RUN** | _Pending human device test_ |
| 4 | Shop Management | Admin shop approval | Desktop / Admin | Status updates to `approved`; shop becomes selectable in Routes. | **NOT RUN** | _Pending human device test_ |
| 5 | User Permissions | Salesman cross-user isolation | iPhone / Salesman B | Salesman B cannot read or modify Salesman A's unrouted shops, photos, visits, or sales. | **NOT RUN** | _Pending human device test_ |
| 6 | GPS & Routes | Route creation & optimisation | Desktop / Admin | Route appears in Salesman A's **Today** tab in exact saved order with pins `1..N` (IST weekdays/repeat). | **NOT RUN** | _Pending human device test_ |
| 7 | Navigation Handoff | Map & native navigation handoff | Android & iPhone / Salesman A | OpenFreeMap tiles render; native Google/Apple Maps opens at exact shop coordinates. | **NOT RUN** | _Pending human device test_ |
| 8 | Visits | GPS check-in & single-open lock | Android / Salesman A | Shop 1 becomes `open` with server timestamp; concurrent second open visit blocked. | **NOT RUN** | _Pending human device test_ |
| 9 | GPS & Routes | Out-of-range / poor GPS flag | iPhone / Salesman A | Check in >100 m or poor accuracy asks for reason, flags visit for Admin, and does **not** block check-in. | **NOT RUN** | _Pending human device test_ |
| 10 | Sales & Audit | Sale entry validation & paise math | Android / Salesman A | `sale: 1000.10`, `cash: 400.05`, `UPI: 600.05` → balance `0` exactly; negative & overpayment rejected. | **NOT RUN** | _Pending human device test_ |
| 11 | Sales & Audit | Same-day IST edit & change log | Android Salesman A + Desktop Admin | Salesman edits own sale same IST day only; old/new values, actor, and timestamp shown in Admin logs. | **NOT RUN** | _Pending human device test_ |
| 12 | Visits | Skipped visit blocks sale entry | iPhone / Salesman A | Skip reason saved; sale add/edit disabled in UI and rejected by `firestore.rules`. | **NOT RUN** | _Pending human device test_ |
| 13 | Visits | No-sale visit outcome | Android / Salesman A | Blank reason blocked; saved as `no_sale` with reason & server checkout timestamp. | **NOT RUN** | _Pending human device test_ |
| 14 | Offline & Sync | Offline shop, visit & sale queue | Android / Salesman A | Queued under Salesman A's `ownerUid` in Airplane Mode; persists across page refresh. | **NOT RUN** | _Pending human device test_ |
| 15 | Offline & Sync | Reconnect sync, dedupe & retry | Android / Salesman A | Disabling Airplane Mode syncs each item exactly once; Sync Status Bar updates last synced IST time. | **NOT RUN** | _Pending human device test_ |
| 16 | Offline & Sync | Account switching / shared device | Android / Salesman A → B | Sign-out warns on unsynced count; B cannot view or sync A's queued items; returning to A causes no duplicates. | **NOT RUN** | _Pending human device test_ |
| 17 | Offline & Sync | Version conflict alert | Desktop Admin + Android Salesman A | Conflicting offline edit enters **Needs attention** instead of silently overwriting Admin's online edit. | **NOT RUN** | _Pending human device test_ |
| 18 | Reporting & Export | Daily Closeout & complete pagination | Desktop / Admin | Complete load banner clears, totals match underlying records with zero truncation, drill-down applies salesman filter. | **NOT RUN** | _Pending human device test_ |
| 19 | Reporting & Export | Physical Excel download, sharing & JSON snapshot | Desktop / Admin (+ Mobile share) | Remark `=1+1` exported as `'=1+1`; totals match Closeout; `.xlsx` opens & shares cleanly; JSON carries non-backup disclaimer. | **NOT RUN** | _Pending human device test_ |

---

## 2. Human Tester Execution Notes
1. Execute Scenarios 1–19 only **after** `npm run test:rules` passes 100% on a Java-capable machine and reviewed rules/indexes are explicitly approved and published to `karavali-feild`.
2. Test across **≥1 Android Chrome** + **≥1 iPhone Safari**, **1 Admin desktop**, **≥2 active Salesmen**, spanning **3–5 business days** including **one IST midnight rollover**.
3. Record actual screenshot/log evidence and P0/P1 defect counts before changing any row from `NOT RUN`.
