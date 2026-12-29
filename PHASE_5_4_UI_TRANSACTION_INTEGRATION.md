# Karavali Field — Phase 5.4 UI Transaction Integration Matrix

**Date:** 2026-12-29  
**Migration Status:** **NOT MIGRATED (GATED ON `BLOCKED (NO_JAVA)`)**

Per the Phase 5.4 prerequisite gate (§3 & §8.5), official UI posting actions were **NOT** migrated to unverified Firestore transaction methods because real Emulator repository tests cannot run without Java 21+. Emulator mode explicitly displays:
> *"Emulator mode is restricted to draft & master-data edits until dynamic Emulator transaction tests pass."*

## Complete Business UI Write Path Matrix
| Component | User Action | Current Path | Repo Atomic Method | Emulator Mode Status |
|---|---|---|---|---|
| `SalesBillingView.tsx` | New invoice (post now) | `onUpdateDataset` | `postSalesInvoice` | Blocked by `assertEmulatorCommitAllowed` (`salesDocuments` posted / `stockMovements` / `journalEntries` / `documentSequences` / `businessAuditLogs`) |
| `SalesBillingView.tsx` | New draft invoice (`postNow=false`) | `onUpdateDataset` | Draft only | Allowed if `status === 'draft'` and no sequence/audit write (note: audit log write currently attached on line 299 → blocked in Emulator mode) |
| `SalesBillingView.tsx` | New quotation (draft) | `onUpdateDataset` | Draft only | **Subtle gap found:** line 213 allocates a `documentSequences` number even when `postNow === false` for quotations, and line 299 appends `auditLogs` → blocked by guard in Emulator mode |
| `SalesBillingView.tsx` | Convert quote/order → invoice | `onUpdateDataset` | `postSalesInvoice` | Blocked by `assertEmulatorCommitAllowed` |
| `SalesBillingView.tsx` | Issue credit note | `onUpdateDataset` | `postCreditNote` | Blocked by `assertEmulatorCommitAllowed` |
| `SalesBillingView.tsx` | Create sales order button | *Not exposed in UI* | — | N/A (only `quotation` and `invoice` buttons rendered) |
| `QuickPosView.tsx` | Counter POS sale + payment | `onUpdateDataset` | `postSalesInvoice` + `postPayment` | Blocked by `assertEmulatorCommitAllowed` |
| `PurchasesInventoryView.tsx` | Post purchase bill | `onUpdateDataset` | `postPurchaseBill` | Blocked by `assertEmulatorCommitAllowed` |
| `PurchasesInventoryView.tsx` | Debit note | *Not exposed in UI* | `postDebitNote` | N/A (no Debit Note action in `PurchasesInventoryView.tsx`; only referenced in `PartiesView.tsx`) |
| `PurchasesInventoryView.tsx` | Add item (master data) | `onUpdateDataset` | `saveItem` | Allowed |
| `PurchasesInventoryView.tsx` | Stock adjustment | `onUpdateDataset` | `postStockAdjustment` | Blocked by `assertEmulatorCommitAllowed` |
| `PurchasesInventoryView.tsx` | Stock transfer | `onUpdateDataset` | `postStockTransfer` | Blocked by `assertEmulatorCommitAllowed` |
| `ExpensesPaymentsView.tsx` | Add expense / other income | `onUpdateDataset` | `postExpense` | Blocked by `assertEmulatorCommitAllowed` |
| `ExpensesPaymentsView.tsx` | Record payment in / out | `onUpdateDataset` | `postPayment` | Blocked by `assertEmulatorCommitAllowed` |
| `ExpensesPaymentsView.tsx` | Cash/bank transfer | *Not exposed in UI* | `postCashTransfer` | N/A (no Cash/Bank transfer button/modal in `ExpensesPaymentsView.tsx`) |
| `AccountingGstView.tsx` | Reverse journal | `onUpdateDataset` | `reverseJournal` | Blocked by `assertEmulatorCommitAllowed` |
| `PartiesView.tsx` | Add/edit party (master data) | `onUpdateDataset` | `saveParty` | Allowed |
| `BusinessSettingsView.tsx` | Save business settings | `onUpdateDataset` | `saveSettings` | Allowed |

## Direct Persistence Audit
`grep -rnE "loadBusinessDataset|saveBusinessDataset|localStorage" src/components/business/` → **0 matches**.
