# Karavali Field — Phase 5.5 Sample Data Cleanup Report

**Date:** 29 December 2026 (IST)  
**Scope:** Local Browser Preview Storage ONLY (`beatadda_*`, 16 `beatadda_preview_biz_*` keys)  
**Production (`karavali-feild`) Touched:** **NO (`false`)**

---

## 1. Clean Startup Default Behavior (Zero Synthetic Auto-Seeding)

Phase 5.5 eliminates automatic seeding of synthetic operational records on clean startup while preserving all existing storage key names and structural defaults:

| Module | File | Pre-Phase 5.5 Default | Phase 5.5 Default |
|---|---|---|---|
| Field Shops | `src/App.tsx` | 5 synthetic Bengaluru shops (`SAMPLE_SHOPS`) | `[]` (empty) |
| Field Routes | `src/App.tsx` | 1 synthetic beat (`SAMPLE_ROUTES`) | `[]` (empty) |
| Field Visits & Sales | `src/App.tsx` | 1 synthetic visit + 1 synthetic sale | `[]` (empty) |
| Field Preview Users | `src/App.tsx` | `SAMPLE_USERS` (Admin + Salesman role switcher) | **Kept strictly for local role-switching preview** |
| Business Suite Dataset | `src/utils/businessStore.ts`, `src/data/sampleBusinessData.ts` | `createSampleBusinessDataset()` (4 parties, 5 items, 2 warehouses, 3 sales docs, 1 bill, 2 payments, 2 expenses, 8 movements, 7 journals, synthetic GSTIN/opening balances) | `createEmptyBusinessDataset()` — 0 parties, 0 items, 0 salesDocs, 0 purchaseDocs, 0 payments, 0 expenses, 0 transfers, 0 stockMovements, 0 journals, 0 sequences, 0 auditLogs; blank `DEFAULT_EMPTY_BUSINESS_SETTINGS`; structural `wh_main` (`kind: 'main'`), `wh_quarantine` (`kind: 'quarantine'`), zero-balance `cb_cash`/`cb_upi`/`cb_bank`, and zero-opening `STARTER_ACCOUNTS` |
| Storage Keys | `src/utils/businessStore.ts` (`BIZ_KEYS`) | 16 `beatadda_preview_biz_*` keys + `beatadda_*` + `karavali_biz_env_mode` | **100% preserved verbatim** (verified by `businessRepository.test.ts`: `actualKeys.length === 16`) |

---

## 2. Provenance-Safe Cleanup & Recoverable Snapshot Utility

Implemented in **`src/utils/sampleDataCleanup.ts`** and exposed to Admin in **`src/components/business/BusinessSettingsView.tsx`** (under *Data Safety & Sample Data Cleanup*):

### Verified Synthetic Record Inventory (`KNOWN_SYNTHETIC_IDS`)
Only records matching exact verified fixture IDs / synthetic provenance predicates are eligible for removal:
- **Field Shops (5):** `shop_blr_whitefield`, `shop_blr_ecity`, `shop_blr_yelahanka`, `shop_blr_kengeri`, `shop_blr_sarjapur`
- **Field Routes (1):** `route_blr_beat_1`
- **Field Visits & Sale Entries:** Exact match on `routeId === 'route_blr_beat_1' && shopId === 'shop_blr_whitefield' && salesmanUid === 'preview-salesman-1'` with ID suffix `_route_blr_beat_1_shop_blr_whitefield`
- **Business Parties (4):** `party_lakshmi`, `party_neeladri`, `party_northgate`, `party_kaveri_sup`
- **Business Items (5):** `item_oil_1l`, `item_rice_25kg`, `item_tea_500g`, `item_soap_pack`, `item_delivery_fee`
- **Business Warehouses (1):** `wh_south` (`wh_main` and `wh_quarantine` are structurally preserved; demo Indiranagar naming/address cleared only if demo settings matched)
- **Business Documents:** `inv_sample_1`, `inv_sample_2`, `qt_sample_1`, `pb_sample_1`, `pay_sample_in_1`, `pay_sample_out_1`, `exp_sample_1`, `exp_sample_2`
- **Derived Movements & Journals:** Exact match on `sm_pb1_0..3`, `sm_inv1_0..1`, `sm_inv2_0..1` and `refDocId` in `syntheticRefDocIds`
- **Audit Seed Log:** `bal_seed_1`
- **Demo Settings & Opening Balances:** Cleared ONLY when `settings.gstin === '29AABCK1234F1Z5'` and `settings.legalName === 'Karavali Field Distribution Pvt. Ltd.'`

### Safety Guarantees
1. **Zero Deletion of User or Uncertain Records:** Any record not matching `KNOWN_SYNTHETIC_IDS` / synthetic provenance predicates is 100% preserved untouched.
2. **Pre-Cleanup Recoverable Snapshot:** `runSafeSampleDataCleanup()` generates a full `RecoverySnapshot` JSON payload (containing complete pre-cleanup `fieldData` + `businessData` + per-collection deterministic SHA-style payload checksums) and a structured `CleanupManifest` (`preCount`, `removedSyntheticCount`, `preservedCount`, `postCount`, `preChecksum`, `postChecksum`, `removedIds`) **before** writing cleaned state.
3. **UI Export Before Cleanup:** In `BusinessSettingsView.tsx`, clicking cleanup downloads the full recoverable JSON snapshot + manifest before applying local preview cleanup, and displays exact pre/post counts.
4. **No Automatic Re-Seeding:** Reloading the app after cleanup loads clean empty collections cleanly without re-injecting demo rows.

---

## 3. Automated Test Verification

Verified in `src/utils/businessPhase55.test.ts`:
- **Test 1 (`createEmptyBusinessDataset`):** Confirms 0 synthetic parties, items, salesDocs, purchaseDocs, payments, expenses, movements, journals, sequences, auditLogs; confirms `wh_main` (`kind: 'main'`), `wh_quarantine` (`kind: 'quarantine'`), and zero opening balances on all accounts and cash/bank accounts.
- **Test 2 (`runSafeSampleDataCleanup`):** Mixes full synthetic Field + Business datasets with real user-created `shop_real_1`, `party_real_1`, and `item_real_1`; verifies `preCount.totalSynthetic > 20`, `snapshot.productionTouched === false`, `manifest.storageKeysPreserved === true`, `postCount.totalSynthetic === 0`, and 100% preservation of all user-created records (`shop_real_1`, `party_real_1`, `item_real_1`) plus non-empty deterministic before/after checksums.
- **Repository Key Contract (`src/utils/businessRepository.test.ts`):** Verifies initial `loadFullDataset()` creates all 16 exact `beatadda_preview_biz_*` keys with 0 synthetic operational records.
