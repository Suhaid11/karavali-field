# Karavali Field — Phase 5.5 Mobile Shop & Route Workflow Report

**Date:** 29 December 2026 (IST)  
**Primary Modules:** `src/utils/validation.ts`, `src/utils/validation.test.ts`, `src/components/ShopFormModal.tsx`, `src/components/TodayRouteView.tsx`, `src/App.tsx`, `firestore.rules`

---

## 1. Streamlined Mobile Add Shop Workflow

Field salesmen can add a new retail shop on-the-spot during a beat and immediately bill them without waiting for back-office approval:

| Field | Phase 5.4 Requirement | Phase 5.5 Requirement |
|---|---|---|
| **Shop Name** | Required | **Required** (min 2 chars) |
| **GPS Pin (`lat`, `lng`)** | Required | **Required** (valid non-zero coordinates, captured via 1-tap GPS or map pin) |
| **Route Selection (`routeId`)** | Not selectable on mobile Add Shop | **Required when permitted routes exist** — Admin sees all routes; Salesman sees ONLY routes assigned to their own `uid` (`permittedRoutes`) |
| **Owner Name** | Mandatory (min 2 chars) | **Optional** (validated only if non-empty) |
| **Phone Number** | Mandatory (10-digit Indian mobile) | **Optional** (validated only if non-empty) |
| **Address / PIN / Photo / Remarks** | Optional | **Optional** (validated only if non-empty) |
| **Initial Status** | `pending_approval` (for salesman) | **Immediately active (`status: 'approved'`)** so the salesman can check in and create a GST Invoice on the same visit |

---

## 2. Automatic Route Assignment & Audit Logging

When a shop is saved via `ShopFormModal.tsx` (`App.tsx` `handleSaveShop`):
1. The shop is created/persisted with `status: 'approved'` and `assignedSalesmanUids` reflecting the selected permitted route's `salesmanUid`.
2. If a `routeId` is selected and the shop is not yet in `route.shopIds`, the app appends `shop.id` cleanly to that route's `shopIds` (preserving existing stop order).
3. An immutable `ShopChangeLog` audit record is written capturing actor UID/name, timestamp, and changed fields.
4. Both `TodayRouteView.tsx` and `SalesmanDistributorView.tsx` immediately see the new shop for Check-In and **New Invoice** creation.

---

## 3. Direct Route-to-Billing Entry (`TodayRouteView.tsx`)

- Added a prominent **New Invoice** action button on every stop card in `TodayRouteView.tsx`.
- Tapping **New Invoice** switches directly to the Salesman's mobile billing workspace (`SalesmanDistributorView.tsx`) with the `shopId` and `routeId` pre-selected so the salesman can pick allocated products, apply permitted discounts, capture Cash/UPI/Credit split, and post a GST Invoice in seconds.

---

## 4. Security Rules & Validation Enforcement

- **`src/utils/validation.ts`:** Updated `validateShopDraft(draft, { requireRoute })` to enforce minimal mobile requirements while rejecting invalid non-empty phone/PIN/owner values and zero/out-of-range coordinates.
- **`firestore.rules` (local only — NOT deployed):**
  - `validShopPayload` permits empty `ownerName` / `phone` while requiring valid `shopName` (`>= 2` chars) and non-zero `lat`/`lng`.
  - Salesman `create` on `shops/{shopId}` allows immediate `status == 'approved'` creation ONLY when `createdByUid == uid()`, `assignedSalesmanUids == [uid()]`, and no unauthorized fields are altered.
  - Salesman `update` on `routes/{routeId}` permits appending a single shop ID to their **own** route (`resource.data.salesmanUid == uid()`) without modifying `salesmanUid`, `name`, or removing existing stops.
  - `validVisitPayload` accepts optional `shopOwnerName`.

---

## 5. Automated Test Coverage

- **`src/utils/validation.test.ts`:** Verifies minimal mobile shop creation (name + GPS pin + route only, blank owner/phone) passes cleanly, while missing route, missing GPS, bad non-empty phone, and bad PIN are rejected.
- **`src/utils/businessPhase55.test.ts` (Test 5):** Re-verifies minimal mobile Add Shop validation and invalid-phone rejection.
- **`firestore.rules.test.mjs`:** Added Phase 5.5 security rules tests for minimal mobile shop creation and salesman single-stop route append (`BLOCKED (NO_JAVA)` for live emulator execution; syntax-linted cleanly via `npm run rules:lint`).
