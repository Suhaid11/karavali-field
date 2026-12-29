# Karavali Field — Phase 5.4 Firestore Rules Report

**Date:** 2026-12-29  
**File:** `firestore.rules` (943 lines)  
**SHA-256:** `a5eb6eed3a50fc1003f4fd6b3e7455bf88da28d5cfa2ffc6a31fa40aa7918699` (unchanged from Phase 5.3)

## 1. Verification Status
| Check | Status | Notes |
|---|---|---|
| Static rules lint (`npm run rules:lint`) | **PASS** | `eslint firestore.rules` exited 0 with zero errors. |
| Rules Emulator suite (`firestore.rules.test.mjs`, 15 `test(...)` blocks) | **`BLOCKED (NO_JAVA)`** | Requires Java 21+; cannot execute in this container. |
| Production rules deploy | **NOT PERFORMED** | Strictly prohibited in Phase 5.4. |

## 2. Composite Indexes (`firestore.indexes.json`)
- Total composite indexes defined: **18** (162 lines).
  - 6 Phase 1–4 indexes.
  - 12 staged Business Suite indexes.
- Active `FirestoreBusinessRepository.fetchPage()` queries only `orderBy(documentId())`, so none of the 12 staged Business indexes are required by currently active queries. They remain staged and **undeployed**.

## 3. Rules & Trust Boundary Alignment
- `firestore.rules` was intentionally NOT modified in Phase 5.4.
- Until a trusted server posting authority (see `PHASE_5_4_TRUSTED_POSTING_AUTHORITY_ADR.md`) is implemented and deployed in a future post-pilot phase, client-side admin rules remain the only boundary guarding Business ledgers. Dynamic verification via `firestore.rules.test.mjs` remains a mandatory release gate before enabling any live Business writes on `karavali-feild`.
