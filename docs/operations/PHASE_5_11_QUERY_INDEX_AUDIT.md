# Karavali Field — Phase 5.11 Query & Composite Index Audit

**Document Status:** Code-Verified (Local Static Audit + Unit Certification `PASS`; Live Firestore Emulator Execution `BLOCKED (NO_JAVA)` in workspace — Ready for JDK 25+ / GitHub Actions CI)  
**Target Production Project:** `karavali-feild-route` (Primary Hostname: `karavali-field-route.ai.studio`)  
**Firestore Indexes File:** `firestore.indexes.json` (22 composite indexes, `fieldOverrides: []`)  
**Local SHA-256 (`firestore.indexes.json`):** `55e2702e612b564903fc0bd0358762bf13468e1529e30a4a730fef42e17a09da`  
**Local SHA-256 (`firestore.rules`):** `1781c95afe49d576255ec189b5a3df81a47524384181eb8a12584fa367a15aef`

---

## 1. Complete Real Firestore Query Inventory (Verified Against Source Code)

Every Firestore query across `src/App.tsx`, `src/repositories/firestoreBusinessRepository.ts`, and `src/server/*` was audited directly from source code (`grep -rnE '(\.where\(|\bwhere\(|\borderBy\(|\bstartAfter\(|\bdocumentId\()' src/ server.ts`).

### 1.1 Client Field Operations Queries (`src/App.tsx`)

| Collection | Caller / Line | Filters | Sort order | Required index | Present? |
|---|---|---|---|---|---|
| `shops` | Admin realtime (`src/App.tsx:860`) | `organizationId == orgId` | *(none)* (`limit(500)`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `shops` | Admin Test Server Read (`src/App.tsx:1497`) | `organizationId == orgId` | *(none)* (`limit(50)`, `getDocsFromServer`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `shops` | Salesman own shops (`src/App.tsx:920`) | `organizationId == orgId`, `createdByUid == uid` | *(none)* (`limit(200)`) | Composite #1: `shops(organizationId ASC, createdByUid ASC)` | **YES (#1)** |
| `shops` | Salesman assigned shops (`src/App.tsx:926`) | `organizationId == orgId`, `assignedSalesmanUids array-contains uid` | *(none)* (`limit(200)`) | Composite #2: `shops(organizationId ASC, assignedSalesmanUids CONTAINS)` | **YES (#2)** |
| `routes` | Admin realtime (`src/App.tsx:967`) | `organizationId == orgId` | *(none)* (`limit(100)`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `routes` | Salesman primary routes (`src/App.tsx:1024`) | `organizationId == orgId`, `salesmanUid == uid` | *(none)* (`limit(50)`) | Composite #3: `routes(organizationId ASC, salesmanUid ASC)` | **YES (#3)** |
| `routes` | Salesman shared routes (`src/App.tsx:1030`) | `organizationId == orgId`, `salesmanUids array-contains uid` | *(none)* (`limit(50)`) | Composite #4: `routes(organizationId ASC, salesmanUids CONTAINS)` | **YES (#4)** |
| `visits` | Admin realtime (`src/App.tsx:1071`) | `organizationId == orgId` | *(none)* (`limit(300)`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `visits` | Admin paginated export (`src/App.tsx:1232`) | `organizationId == orgId` | `orderBy(documentId())` (`__name__ ASC`) + `startAfter` | Auto single-field `organizationId ASC` (implicit `__name__ ASC`) | **YES (Auto — see §3 #1)** |
| `visits` | Salesman realtime (`src/App.tsx:1074`) | `organizationId == orgId`, `salesmanUid == uid` | *(none)* (`limit(200)`) | Composite #5: `visits(organizationId ASC, salesmanUid ASC, __name__ ASC)` | **YES (#5)** |
| `visits` | Salesman paginated export (`src/App.tsx:1238`) | `organizationId == orgId`, `salesmanUid == uid` | `orderBy(documentId())` (`__name__ ASC`) + `startAfter` | Composite #5: `visits(organizationId ASC, salesmanUid ASC, __name__ ASC)` | **YES (#5)** |
| `saleEntries` | Admin realtime (`src/App.tsx:1123`) | `organizationId == orgId` | *(none)* (`limit(500)`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `saleEntries` | Admin paginated export (`src/App.tsx:1258`) | `organizationId == orgId` | `orderBy(documentId())` (`__name__ ASC`) + `startAfter` | Auto single-field `organizationId ASC` (implicit `__name__ ASC`) | **YES (Auto — see §3 #3)** |
| `saleEntries` | Salesman realtime (`src/App.tsx:1126`) | `organizationId == orgId`, `salesmanUid == uid` | *(none)* (`limit(250)`) | Composite #7: `saleEntries(organizationId ASC, salesmanUid ASC, __name__ ASC)` | **YES (#7)** |
| `saleEntries` | Salesman paginated export (`src/App.tsx:1264`) | `organizationId == orgId`, `salesmanUid == uid` | `orderBy(documentId())` (`__name__ ASC`) + `startAfter` | Composite #7: `saleEntries(organizationId ASC, salesmanUid ASC, __name__ ASC)` | **YES (#7)** |
| `users` | Admin directory list (`src/App.tsx:1160`) | `organizationId == orgId` | *(none)* (`limit(100)`) | Auto single-field `organizationId ASC` | **YES (Auto)** |
| `shopChangeLogs` | Admin shop history (`src/App.tsx:3097`) | `organizationId == orgId`, `shopId == shopId` | *(client-side sort by `changedAtMs DESC`)* (`limit(100)`) | Composite #9: `shopChangeLogs(organizationId ASC, shopId ASC)` | **YES (#9)** |
| `saleChangeLogs` | Admin sale history (`src/App.tsx:3160`) | `organizationId == orgId`, `saleId == saleId` | *(client-side sort by `changedAtMs DESC`)* (`limit(100)`) | Composite #11: `saleChangeLogs(organizationId ASC, saleId ASC)` | **YES (#11)** |

*Direct single-document lookups (`getDoc` / `onSnapshot(doc(...))`, requiring no composite index):* `users/{uid}`, `admins/{uid}`, `activeVisits/{uid}`, `businessSettings/default`.

### 1.2 Client Business Suite Queries (`src/repositories/firestoreBusinessRepository.ts`)

All Business Suite collection pagination reads execute through `FirestoreBusinessRepository.fetchPage()` (`src/repositories/firestoreBusinessRepository.ts:341–351`):

| Collection | Filters | Sort order | Required index | Present? |
|---|---|---|---|---|
| `parties`, `items`, `warehouses`, `salesDocuments`, `purchaseDocuments`, `payments`, `expenses`, `cashBankAccounts`, `cashBankTransfers`, `stockMovements`, `stockBalances`, `accounts`, `journalEntries`, `documentSequences`, `businessAuditLogs` (15 collections) | `organizationId == this.organizationId` | `orderBy(documentId())` (`__name__ ASC`) + optional `startAfter(cursor)` + `limit(safeSize + 1)` | Auto single-field `organizationId ASC` (implicit `__name__ ASC`) on each collection | **YES (Auto — provided no exemption disables `organizationId ASC`)** |
| `businessSettings` | Direct `getDoc(doc(db, 'businessSettings', 'default'))` | *(none)* | None (document lookup by ID) | **N/A** |

### 1.3 Trusted Backend Queries (`src/server/firebaseAdmin.ts` & `src/server/salesmanReadService.ts`)

`createAdminFirestoreDataReader` (`src/server/firebaseAdmin.ts:294–314`) performs strictly:
- `db.collection(collectionName).doc(id).get()` (document lookup)
- `db.collection(collectionName).limit(maxLimit).get()` (bounded collection scan)

All organisation, salesman, warehouse, and date-range filtering inside `src/server/salesmanReadService.ts` runs in server memory after `listCollection()`. **Zero compound Firestore queries** are currently issued by the Node.js server.

---

## 2. Audit of All 22 Composite Indexes in `firestore.indexes.json`

| # | Collection | Fields & Order / Config | Query Scope | Current Usage Status | Audit Notes |
|---|---|---|---|---|---|
| 1 | `shops` | `organizationId ASC`, `createdByUid ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:920`) | Required for Salesman own-created shops query. |
| 2 | `shops` | `organizationId ASC`, `assignedSalesmanUids CONTAINS` | `COLLECTION` | **ACTIVE** (`src/App.tsx:926`) | Required for Salesman route-assigned shops query. |
| 3 | `routes` | `organizationId ASC`, `salesmanUid ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:1024`) | Required for Salesman primary routes query. |
| 4 | `routes` | `organizationId ASC`, `salesmanUids CONTAINS` | `COLLECTION` | **ACTIVE** (`src/App.tsx:1030`) | Required for Phase 5.10 multi-salesman shared routes query. |
| 5 | `visits` | `organizationId ASC`, `salesmanUid ASC`, `__name__ ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:1074, 1238`) | Serves both Salesman realtime & cursor-paginated visits queries. |
| 6 | `visits` | `salesmanUid ASC`, `routeDate ASC`, `__name__ ASC` | `COLLECTION` | Pre-provisioned / Legacy | Not used by current org-scoped client queries; safe to retain until Phase 6 server pagination. |
| 7 | `saleEntries` | `organizationId ASC`, `salesmanUid ASC`, `__name__ ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:1126, 1264`) | Serves both Salesman realtime & cursor-paginated saleEntries queries. |
| 8 | `saleEntries` | `salesmanUid ASC`, `routeDate ASC`, `__name__ ASC` | `COLLECTION` | Pre-provisioned / Legacy | Not used by current org-scoped client queries; safe to retain. |
| 9 | `shopChangeLogs` | `organizationId ASC`, `shopId ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:3097`) | Required for Admin shop audit history modal. |
| 10 | `shopChangeLogs` | `shopId ASC`, `changedAt DESC` | `COLLECTION` | Pre-provisioned / Legacy | Legacy pre-org sort index; client now filters by `organizationId + shopId` and sorts in memory. |
| 11 | `saleChangeLogs` | `organizationId ASC`, `saleId ASC` | `COLLECTION` | **ACTIVE** (`src/App.tsx:3160`) | Required for Admin sale audit history modal. |
| 12 | `saleChangeLogs` | `saleId ASC`, `changedAt DESC` | `COLLECTION` | Pre-provisioned / Legacy | Legacy pre-org sort index; client now filters by `organizationId + saleId` and sorts in memory. |
| 13 | `salesDocuments` | `docType ASC`, `docDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | **Note:** Future org-scoped client queries filtering by `organizationId` + `docType` + `orderBy(docDate, desc)` would require `organizationId ASC` prepended. |
| 14 | `salesDocuments` | `partyId ASC`, `docDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13 if combined with `organizationId` equality in client rules. |
| 15 | `salesDocuments` | `status ASC`, `docDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13. |
| 16 | `purchaseDocuments` | `docType ASC`, `docDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13. |
| 17 | `purchaseDocuments` | `partyId ASC`, `docDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13. |
| 18 | `payments` | `direction ASC`, `paymentDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13. |
| 19 | `payments` | `partyId ASC`, `paymentDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | Same note as #13. |
| 20 | `stockMovements` | `itemId ASC`, `warehouseId ASC`, `movementDate ASC`, `__name__ ASC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | True 3-field composite index; valid for server Admin SDK queries. |
| 21 | `stockMovements` | `warehouseId ASC`, `movementDate DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | True 2-field composite index; valid for server Admin SDK queries. |
| 22 | `businessAuditLogs` | `entityType ASC`, `createdAt DESC`, `__name__ DESC` | `COLLECTION` | Pre-provisioned (Future Server/Report) | True 2-field composite index; valid for server Admin SDK queries. |

**Validation Result (22/22):** Every single entry in `firestore.indexes.json` has `>= 2` non-`__name__` fields, valid `queryScope: "COLLECTION"`, zero duplicates, and zero redundant single-field + `__name__` pairs. All 8 actively executed compound client queries have an exact matching composite index. Enforced automatically by `src/utils/phase511IndexAudit.test.ts`.

---

## 3. Individual Verification of the 6 Removed Single-Field + `__name__` Definitions

Firebase Cloud Firestore rejected all six definitions with `HTTP 400: this index is not necessary, configure using single field index controls` because Firestore's automatic single-field indexes already include `__name__` as the implicit tie-breaker in the matching direction.

| # | Removed Definition | Actual Query Using It | Automatic Single-Field Index Used | `__name__` Direction Match | Live Exemption Check Required (`karavali-feild-route`) | Emulator Test Coverage |
|---|---|---|---|---|---|---|
| 1 | `visits`: `{ organizationId ASC, __name__ ASC }` | `src/App.tsx:1232` (`where('organizationId','==',orgId), orderBy(documentId()), startAfter(cursor)`) | Auto `visits.organizationId ASC` (implicitly appends `__name__ ASC`) | **EXACT MATCH** (`ASC` / `ASC`) | Verify no single-field exemption disables `organizationId ASC` on `visits` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |
| 2 | `visits`: `{ salesmanUid ASC, __name__ ASC }` | None in current org-scoped client (legacy pre-Phase 5.9 pattern) | Auto `visits.salesmanUid ASC` (implicitly appends `__name__ ASC`) | **EXACT MATCH** (`ASC` / `ASC`) | Verify no single-field exemption disables `salesmanUid ASC` on `visits` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |
| 3 | `saleEntries`: `{ organizationId ASC, __name__ ASC }` | `src/App.tsx:1258` (`where('organizationId','==',orgId), orderBy(documentId()), startAfter(cursor)`) | Auto `saleEntries.organizationId ASC` (implicitly appends `__name__ ASC`) | **EXACT MATCH** (`ASC` / `ASC`) | Verify no single-field exemption disables `organizationId ASC` on `saleEntries` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |
| 4 | `saleEntries`: `{ salesmanUid ASC, __name__ ASC }` | None in current org-scoped client (legacy pre-Phase 5.9 pattern) | Auto `saleEntries.salesmanUid ASC` (implicitly appends `__name__ ASC`) | **EXACT MATCH** (`ASC` / `ASC`) | Verify no single-field exemption disables `salesmanUid ASC` on `saleEntries` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |
| 5 | `journalEntries`: `{ entryDate DESC, __name__ DESC }` | None in current client (`FirestoreBusinessRepository` queries by `organizationId + documentId()`) | Auto `journalEntries.entryDate DESC` (implicitly appends `__name__ DESC`) | **EXACT MATCH** (`DESC` / `DESC`) | Verify no single-field exemption disables `entryDate DESC` on `journalEntries` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |
| 6 | `journalEntries`: `{ reversalOfId ASC, __name__ ASC }` | None in current client | Auto `journalEntries.reversalOfId ASC` (implicitly appends `__name__ ASC`) | **EXACT MATCH** (`ASC` / `ASC`) | Verify no single-field exemption disables `reversalOfId ASC` on `journalEntries` | Covered in `tests/emulator/multiAdminPhase59.test.mjs` (`Test H`) |

### Important Single-Field Index Exemption Warning

Local `firestore.indexes.json` declares `"fieldOverrides": []` (zero exemptions). However, **before deploying `firestore.indexes.json` to `karavali-feild-route`**, the owner MUST inspect Firebase Console → Firestore Database → Indexes → **Single field** (or `firebase firestore:indexes --project karavali-feild-route`) to confirm that **no manual single-field exemption** disables:
- `organizationId` (Ascending) on `shops`, `routes`, `visits`, `saleEntries`, `users`, or any of the 15 Business Suite collections;
- `salesmanUid` (Ascending) on `visits` and `saleEntries`;
- `entryDate` (Descending) or `reversalOfId` (Ascending) on `journalEntries`.

If any exemption exists on those fields, re-enable automatic single-field indexing BEFORE deploying the revised 22-index file.
