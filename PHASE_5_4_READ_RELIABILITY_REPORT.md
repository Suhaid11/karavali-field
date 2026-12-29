# Karavali Field — Phase 5.4 Read Reliability Report

**Date:** 2026-12-29

## 1. Root Cause Identified (Phase 5.3 Bug)
In Phase 5.3, `FirestoreBusinessRepository.fetchPage()` used `getDocs(q)`. When the browser hit a CORS/network failure against `127.0.0.1:8080` (where `nginx/1.22.1` responded without Emulator CORS headers), Firestore could return an empty cached snapshot, causing the UI to display a misleading **"No businessSettings document found"** message instead of reporting that the Emulator was unavailable.

## 2. Changes Applied
1. **`src/repositories/firestoreBusinessRepository.ts`**
   - Switched `getDocs(q)` → **`getDocsFromServer(q)`** in `fetchPage()`.
   - Added typed **`BusinessLoadError`** with codes:
     - `'emulator_unavailable'`
     - `'emulator_empty'`
     - `'permission_denied'`
     - `'unknown'`
   - Added pure **`classifyFirestoreLoadError(err, env)`** mapping Firestore error codes/messages (including `unavailable`, `deadline-exceeded`, `failed-precondition`, `offline`, `cors`, `network`, `failed to fetch`, `timed out`, `unreachable`, and `permission-denied`).
2. **`src/i18n/businessTranslations.ts`**
   - Added EN, KN, and HI translation keys: `emulatorEmptyTitle`, `emulatorEmptyHint`, `emulatorUnavailableTitle`, `permissionDeniedTitle`, `permissionDeniedHint`, `emulatorDraftOnlyNotice`.
3. **`src/components/business/BusinessSuiteView.tsx`**
   - Tracks `repoErrorCode` and renders distinct UI states:
     - Case A (`emulator_empty`) — warn styling
     - Case B (`emulator_unavailable`) — danger styling, never mentions missing `businessSettings`
     - Case C (`permission_denied`) — danger styling, zero fallback to Preview data
   - Sets `data-error-code` on the alert element for deterministic testing.

## 3. Verified in Real Browser (Playwright CLI, Headless Chromium)
- Desktop **`1440×900`**: Switching from `Preview data (local)` → `Emulator data` surfaced:
  - `data-error-code="emulator_unavailable"`
  - Alert text: **"Firestore Emulator unavailable — Emulator mode never falls back to Preview data. Ensure the local Firestore Emulator is running on 127.0.0.1:8080 (requires Java 21+)."**
  - `hasBusinessOverview: false` (no Preview data leaked)
  - `hasNoBizSettingsText: false` (misleading empty message eliminated)
  - `previewBizKeys: 16` intact
- Mobile **`390×844`**: Zero horizontal overflow (`scrollW: 390, innerW: 390`), clean danger alert + Retry / Preview buttons.
- Clicking `Preview data (local)` and reloading restored `envMode: "preview"` and preserved all `16` `beatadda_preview_biz_*` keys.
