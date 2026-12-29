# KARAVALI FIELD — PHASE 5.1 COST & BUNDLE REPORT

**Date:** 2026-12-28 (IST)  
**Zero New Paid Services:** Confirmed. No Cloud Functions, no PostgreSQL/Cloud SQL, no paid GST APIs, no payment gateways, no third-party SaaS.  
**Zero New npm Packages in Phase 5.1:** Confirmed. Only `echarts@6.1.0` (`Apache-2.0`) was added in Phase 5.

---

## 1. Exact Measured Bundle Sizes (Post-Phase 5.1 Build)

Measured directly on `dist/assets/*.js` via Node `zlib.gzipSync`:

| Chunk | Loading Strategy | Raw Size | Gzip Size | Delta vs Phase 5 |
|-------|------------------|----------|-----------|------------------|
| `BusinessSuiteView-CWpOlsi6.js` | Lazy (Admin-only tab) | **1,644,299 bytes (~1.57 MB)** | **375,294 bytes (~366 KB)** | +20.2 KB raw / +5.3 KB gzip |
| `index-DEWUVwTC.js` | Main bundle | **4,298,140 bytes (~4.10 MB)** | **948,078 bytes (~926 KB)** | +4.2 KB raw / +0.7 KB gzip |

*Note:* Salesmen never download `BusinessSuiteView-*.js` (lazy-loaded strictly behind the Admin-only `Business` tab).

---

## 2. Estimated Firestore Read/Write Footprint per Business Operation

| Operation | Transaction Reads | Transaction Writes | Rules Access Calls (`isAdmin()`) |
|-----------|-------------------|--------------------|----------------------------------|
| Post 1-item Sales Invoice | 4 (`idem`, `invSeq`, `jeSeq`, `stockBalance`) | 7 (`2 seq`, `inv`, `move`, `bal`, `je`, `idem`, `audit`) | 0 (bootstrap) or 1 |
| Post 5-item Sales Invoice | 8 (`idem`, `2 seq`, `5 stockBalances`) | 16 (`2 seq`, `inv`, `5 moves`, `5 bals`, `je`, `idem`, `audit`) | 0 or 1 |
| Post Payment (1 invoice alloc) | 4 (`idem`, `2 seq`, `invoice`) | 7 (`2 seq`, `pay`, `inv update`, `je`, `idem`, `audit`) | 0 or 1 |
| Post Purchase Bill (2 items) | 6 (`idem`, `supInv`, `2 seq`, `2 bals`) | 11 (`2 seq`, `bill`, `2 moves`, `2 bals`, `je`, `idem`, `supInv`, `audit`) | 0 or 1 |
| Post Stock Transfer | 3 (`idem`, `fromBal`, `toBal`) | 5 (`2 moves`, `2 bals`, `idem`) | 0 or 1 |
| Journal Reversal | 3 (`revGuard`, `origJe`, `jeSeq`) | 4 (`jeSeq`, `revJe`, `revGuard`, `audit`) | 0 or 1 |
| Paginated List Page (`pageSize = 50`) | 51 (`limit(51)`) | 0 | 0 or 1 |

---

## 3. Firebase Spark / Blaze Free-Tier Fit

- **Spark (Free):** Suitable for isolated local development, emulator testing, and small single-distributor pilot workloads (Spark free tier: 50K reads/day, 20K writes/day, 20K deletes/day).
- **Important Spark Limit:** Scheduled automated Firestore cloud backups/exports require Blaze billing. Documented manual/emulator export backups remain required prior to production cutover.
- **No billing risk introduced in Phase 5.1:** Live production writes remain disabled (`live_disabled`), App Check is not auto-enforced, and zero paid APIs are wired.
