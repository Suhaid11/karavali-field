# Phase 5.12 Acceptance Test Checklist

Target Published Hostname: `karavali-field-route.ai.studio`  
Authoritative Firebase Project: `karavali-feild-route`  
Local Emulator Project: `demo-karavali-feild`  
Forbidden Project: `kinetic-surface-v4flp`  
Trusted Financial Posting Mode: `KARAVALI_TRUSTED_POST_MODE=live_disabled`

---

## A. Automated Engineering Checks (Local & CI)

| # | Check | Command | Expected Result |
|---|---|---|---|
| A1 | TypeScript Type Check | `npm run lint` (`tsc --noEmit`) | Exit `0`, zero errors |
| A2 | Production Bundle Build | `npm run build` (`vite build`) | Exit `0`, zero `firebase-admin` in `dist/assets/*.js` |
| A3 | Firestore Rules Security Lint | `npm run rules:lint` | Exit `0`, zero warnings/errors |
| A4 | Unit Test Suite (incl. Google Maps Nav, Mobile Redirect Auth, Multi-Admin Parity & Anti-Lockout) | `npm run test:unit` | All tests pass (`0` failures) |
| A5 | Real Firebase Auth Emulator Suite | `npm run test:auth-emulator` | `AUTH_EMULATOR_SUITE_PASS` |
| A6 | Full 8-Step Firebase Auth + Firestore Emulator Suite (JDK 25+ / CI) | `npm run test:emulator` | All rules, index, and Admin A ↔ Admin B parity tests pass |
| A7 | Playwright Chromium Browser E2E | `npm run test:e2e` | Desktop + 390×844 mobile pass, zero `pageerror`s |

---

## B. Manual Physical Device Google Maps Navigation Acceptance (Pending Owner Device Verification)

1. **Android Device (Chrome + Google Maps App installed):**
   - Sign in on `https://karavali-field-route.ai.studio` (verify mobile redirect sign-in completes cleanly without popup blocking).
   - Open Shop Directory → tap **Navigate with Google Maps** on a shop with valid GPS (e.g. Udupi/Manipal or Bengaluru).
   - Confirm Google Maps app opens with the exact shop destination and turn-by-turn navigation ready from current device GPS.
   - Open Today's Route → tap **Navigate to next stop** and a stop's **Navigate with Google Maps** button → confirm Google Maps opens cleanly.
   - Open Visit Check-In modal → confirm **Navigate with Google Maps** launches navigation cleanly.
2. **iOS Device (Safari + Google Maps App or Web):**
   - Tap **Navigate with Google Maps** on a shop card and map popup.
   - Confirm handoff to Google Maps app (if installed) or Google Maps web directions with exact destination coordinates.
3. **Desktop Browser:**
   - Click **Navigate with Google Maps** → confirm new tab opens `https://www.google.com/maps/dir/?api=1&destination=<lat>,<lng>&travelmode=driving&dir_action=navigate` with `rel="noopener noreferrer"`.
4. **Missing GPS Coordinates:**
   - Open **Add Shop** before capturing GPS → confirm **Navigate with Google Maps** is disabled and displays:
     `Location unavailable — add or update the shop's GPS position first.`

---

## C. Live Multi-Admin Operational Parity & Controlled Rollout Acceptance (Pending Owner Live Cutover)

Prerequisites (owner-executed in authenticated Cloud Shell against `karavali-feild-route`):
- Authorized domain `karavali-field-route.ai.studio` present in Firebase Console → Authentication → Settings → Authorized domains.
- Production Firestore backup completed and `firestore.rules` + 22-entry `firestore.indexes.json` deployed to `karavali-feild-route`.
- Both Admin A and Admin B provisioned with matching custom claims `{ "role": "admin", "organizationId": "org_karavali_default" }`, active `users/{uid}`, and active `admins/{uid}`.

Live Cross-Device Verification Steps:
1. **Admin A (Device 1)** signs in → verifies System Diagnostics shows `karavali-feild-route`, `(default)`, `org_karavali_default`, and healthy collection reads.
2. **Admin B (Device 2 / Incognito)** signs in → verifies identical Admin navigation tabs (`Shops`, `Routes`, `Sheet`, `Business`, `Team`, `Settings`).
3. **Admin A creates a shop** → confirm **Admin B** sees it immediately without approval.
4. **Admin B edits Admin A's shop** → confirm **Admin A** sees the updated shop name/details immediately.
5. **Admin B creates a route** and assigns it to Salesman S → confirm **Admin A** sees the route immediately.
6. **Salesman S (Device 3)** signs in → creates a shop on their assigned route → confirm shop is immediately `active` and visible to **both Admin A and Admin B**, while hidden from an unassigned Salesman.
7. **Anti-Lockout Verification:** In Team Management, confirm neither Admin A nor Admin B can demote/deactivate themselves, and the last active Admin cannot be demoted/deactivated.
8. **Financial Posting Boundary:** Confirm `KARAVALI_TRUSTED_POST_MODE=live_disabled` remains active and live financial posting endpoints return HTTP `503`.
