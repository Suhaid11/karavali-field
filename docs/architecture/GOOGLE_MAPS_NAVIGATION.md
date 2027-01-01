# Google Maps External Navigation Architecture

## 1. Design Goal & Cost Boundary

Karavali Field retains **MapLibre GL JS + OpenStreetMap + OpenFreeMap** as its primary in-app mapping engine (shop directory map, route planning map, location picker, and today's beat map).

For real-world turn-by-turn road navigation in the field, the application launches **Google Maps** via official free universal URLs (`https://www.google.com/maps/dir/?api=1&...`):

- **Zero Google Maps JavaScript SDKs** (`@googlemaps/*` forbidden and guarded by unit tests).
- **Zero Google Places / Directions / Routes / Geocoding APIs**.
- **Zero Google API keys** embedded in client code or URLs.
- **Zero billing dependency** on Google Maps Platform.

---

## 2. Authoritative URL Specification

Implemented in `src/utils/googleMapsNavigation.ts`:

```text
https://www.google.com/maps/dir/?api=1&destination=<latitude>,<longitude>&travelmode=driving&dir_action=navigate
```

Key design rules:
- `api=1`: Required by the official Google Maps URL specification.
- `destination=<latitude>,<longitude>`: Exact WGS84 decimal degrees, preserving full stored precision without rounding or mutation.
- `origin`: **Intentionally omitted**, so Google Maps uses the driver/salesman's live GPS location automatically.
- `travelmode`: Defaults to `driving` (supports `driving | walking | bicycling | two-wheeler`).
- `dir_action=navigate`: Signals immediate turn-by-turn navigation intent on Android and iOS Google Maps apps.

---

## 3. WGS84 Coordinate Safety & Conversions

MapLibre GL JS and GeoJSON use **`[longitude, latitude]`**, whereas Google Maps URLs expect **`latitude,longitude`**.

`src/utils/googleMapsNavigation.ts` enforces strict validation without ever mutating stored coordinates or silently swapping invalid values:

| Input Format | Helper Function | Conversion Rule |
|---|---|---|
| `{ lat, lng }` (Karavali Field `Shop`) | `extractCoordinates(input)` | Maps `lat -> latitude`, `lng -> longitude` |
| `{ latitude, longitude }` (Firestore `GeoPoint`) | `fromFirestoreGeoPoint(geoPoint)` | Validates `latitude ∈ [-90, 90]`, `longitude ∈ [-180, 180]` |
| `[longitude, latitude]` (GeoJSON / MapLibre) | `fromGeoJsonPosition(position)` | Extracts `[lng, lat]` -> `{ latitude: lat, longitude: lng }` |
| `{ type: 'Point', coordinates: [lng, lat] }` | `extractCoordinates(input)` | Delegates to `fromGeoJsonPosition` |

Rejected inputs (throw `INVALID_DESTINATION_COORDINATES` in strict helpers; return `{ ok: false, reason }` in `tryBuildGoogleMapsDirectionsUrl`):
- `null`, `undefined`, missing keys, non-numeric, `NaN`, `Infinity`, `-Infinity`.
- Out-of-range latitude (`< -90` or `> 90`) or longitude (`< -180` or `> 180`).
- `(0, 0)` ("Null Island") by default unless `{ allowNullIsland: true }` is explicitly passed.

---

## 4. UI Placements & Popup-Blocker Safety

All React placements use `src/components/GoogleMapsNavButton.tsx`, rendering a native `<a href={url} target="_blank" rel="noopener noreferrer">` (never `window.open` inside async callbacks, avoiding mobile/desktop popup blockers). MapLibre map popups append safe DOM `<a>` nodes via `document.createElement('a')` with zero raw HTML string interpolation.

When a shop's GPS coordinates are missing or invalid, the button renders in an accessible `disabled` state alongside:

> `Location unavailable — add or update the shop's GPS position first.`

| Placement | Source File | Behaviour |
|---|---|---|
| Shop Directory Cards | `src/App.tsx` | Compact `Navigate with Google Maps` action + missing-GPS hint |
| Shop Add / Edit Details Modal | `src/components/ShopFormModal.tsx` | Disabled + hint before GPS capture; active link once GPS pin is set |
| Shop Directory Map Popup | `src/components/ShopMap.tsx` | Safe DOM `<a>` inside MapLibre popup |
| Today's Route Header ("Navigate to next stop") | `src/components/TodayRouteView.tsx` | Launches navigation to the next `open` or `pending` stop |
| Today's Route Stop Cards | `src/components/TodayRouteView.tsx` | Full touch-friendly action per stop |
| Today's Route Map Popup | `src/components/RouteMaps.tsx` | Safe DOM `<a>` inside MapLibre route stop popup |
| Admin Route Cards & Visits/Flags Rows | `src/components/RoutesAdminView.tsx` | Compact navigation link per stop |
| Admin Route Builder Ordered Stops | `src/components/RouteFormModal.tsx` | Compact navigation link per ordered stop |
| Shop Visit Check-In / Check-Out / Skip Modal | `src/components/VisitActionModal.tsx` | Top card action so Salesmen can navigate directly from a visit screen |

---

## 5. Travel Mode Preference (`driving` / `two-wheeler` / `walking`)

- Default travel mode is **`driving`** (`travelmode=driving`).
- Users (Admins and Salesmen) can switch between **Driving**, **Two-wheeler**, and **Walking** in **Settings → Google Maps navigation mode** (`src/components/SettingsView.tsx`).
- The preference is persisted locally in `localStorage` under `beatadda_nav_travel_mode` (`src/utils/teamManagement.ts`) and broadcast via a lightweight browser custom event (`karavali:nav-travel-mode-changed`), immediately updating all `GoogleMapsNavButton` links and MapLibre shop popups across the app with zero paid API calls.

