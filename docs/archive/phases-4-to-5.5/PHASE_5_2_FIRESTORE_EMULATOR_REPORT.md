# Karavali Field — Phase 5.2 Firestore Security Rules & Emulator Report

**Date:** 2026-12-28  
**Rules File:** `/firestore.rules`  
**Rules SHA-256:** `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699`  
**Firebase CLI:** `/usr/local/bin/firebase` `15.39.0`  
**Java Runtime:** **`NO_JAVA` (`java: not found`)**  
**Static Lint (`npm run rules:lint` / `eslint firestore.rules`):** **`PASS` (0 errors)**  
**Dynamic Emulator Suite (`npm run test:rules`):** **`BLOCKED (NO_JAVA)`**

> **Honest Status Notice:** Because Java is not installed in this container and installing system packages is prohibited in Phase 5.2, the Firestore Security Rules Emulator **did not run**. No mocked test has been substituted for real Emulator verification.

---

## 1. Exact 18-vs-16 Collection Reconciliation

`firestore.rules` secures **18** Business Suite collections. `src/utils/businessMigration.ts` migrates **16** collections. The 2 excluded collections are **intentionally excluded** because they are target-side runtime artifacts:

| # | Collection | Secured in `firestore.rules` | Migrated in `businessMigration.ts` | Reason / Notes |
|---|---|---|---|---|
| 1 | `businessSettings` | Yes (line 694) | Yes | Company profile, GSTIN, state, prefixes, flags |
| 2 | `parties` | Yes (line 705) | Yes | Customers & suppliers |
| 3 | `items` | Yes (line 718) | Yes | Products & services |
| 4 | `warehouses` | Yes (line 736) | Yes | Godowns / branches |
| 5 | `salesDocuments` | Yes (line 747) | Yes | Quotations, SOs, DCs, Invoices, Credit Notes |
| 6 | `purchaseDocuments` | Yes (line 773) | Yes | POs, GRNs, Bills, Debit Notes |
| 7 | `payments` | Yes (line 798) | Yes | Payments In/Out + allocations |
| 8 | `expenses` | Yes (line 813) | Yes | Operating expenses & other income |
| 9 | `cashBankAccounts` | Yes (line 823) | Yes | Cash, bank, UPI accounts |
| 10 | `cashBankTransfers` | Yes (line 834) | Yes | Internal contra transfers |
| 11 | `stockMovements` | Yes (line 843) | Yes | Append-only stock ledger |
| 12 | `stockBalances` | Yes (line 858) | Yes | Derived stock projections |
| 13 | `accounts` | Yes (line 875) | Yes | Chart of accounts |
| 14 | `journalEntries` | Yes (line 886) | Yes | Immutable double-entry journals |
| 15 | `documentSequences` | Yes (line 899) | Yes | Monotonic FY document counters |
| 16 | `businessAuditLogs` | Yes (line 926) | Yes | Append-only business audit trail |
| 17 | `idempotencyKeys` | Yes (line 915) | **No (intentional)** | Target-side create-once runtime replay guard created during Firestore transactions; does not exist in preview `localStorage` |
| 18 | `migrationManifests` | Yes (line 934) | **No (intentional)** | Target-side import tracking record generated *after* dry-run/emulator import (`sourceEnv: 'preview_local_storage'`) |

---

## 2. Rule Overlap & Helper Audit

- **Root catch-all:** `match /{document=**}` (line 5) denies all unmatched paths by default.
- **Disjoint collections:** All 10 Phase 1–4 matches (`admins`, `users`, `shops`, `shopPhotos`, `shopChangeLogs`, `routes`, `visits`, `activeVisits`, `saleEntries`, `saleChangeLogs`) are cleanly disjoint from the 18 Business Suite matches (lines 694–934). Zero wildcard overlap exists.
- **`isAdmin()` verification:** Enforced across all 18 Business collections; Business metadata helpers (`hasValidBizCreateMeta`, `hasValidBizImmutableMeta`, `hasValidBizUpdateMeta`, `isNonNegInt`, `isPosInt`, `isBizDocStatus`, `isPaymentProjectionOnlyUpdate`) validate schemaVersion, actor UIDs, immutable `createdAt`, integer paise, status transitions, and payment-only projection updates.
- **Static lint:** `npm run rules:lint` (`eslint firestore.rules`) exited `0` with zero errors.

---

## 3. Emulator Execution Status

| Suite | Target Project | Expected Check | Actual Status |
|---|---|---|---|
| `firestore.rules.test.mjs` | `demo-karavali-feild` (`127.0.0.1:8080`, `singleProjectMode: true`) | Unauth, inactive user, salesman denied on all 18 Business collections; immutable ledgers (`stockMovements`, `journalEntries`, `businessAuditLogs`, `idempotencyKeys`); payment projection-only updates; Phase 1–4 regression | **`BLOCKED (NO_JAVA)`** |

---

## 4. Exact Operator Command to Unblock on a Java-Capable Machine

Install **JDK 11+** (or JDK 17+) locally, confirm `java -version`, and run:

```bash
npm run test:rules
```

This executes:
```bash
firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"
```

**Do NOT run `firebase deploy` until `npm run test:rules` passes 100% and all other release gates are cleared.**
