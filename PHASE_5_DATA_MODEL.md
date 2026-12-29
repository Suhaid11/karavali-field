# Karavali Field — Phase 5 Data Model

All Phase 5 collections are additive, top-level Firestore collections (preserving all Phase 1–4.1 collections unchanged). Monetary values in accounting calculations use **integer paise** (`100 paise = ₹1.00`) to eliminate IEEE-754 floating-point drift.

---

## 1. Existing Collections (Unchanged, Optional Additive Link)
- `shops` — Optional `partyId?: string` can link a field shop to a formal `parties` customer record without altering existing shop approval or route logic.
- `saleEntries` — Untouched. When a `salesDocuments` invoice is created from a field `saleEntry`, the invoice stores `linkedVisitId` and `linkedSaleEntryId` to prevent **double-counting** in analytics and ledgers.

## 2. New Top-Level Collections (Phase 5)
| Collection | Purpose | Mutability / Rules |
| --- | --- | --- |
| `businessSettings` | Single-company profile (`default`), GSTIN, state code (`29` Karnataka), FY start month (`4` = April), invoice prefix/terms/footer, negative-stock setting | Admin read/write; salesmen read non-sensitive company display info only |
| `parties` | Customers, suppliers, or both; GSTIN, billing/shipping address, state code, credit limit/days, opening balance (`paise`), optional `linkedShopId` | Admin CRUD |
| `items` | Products & services; SKU, barcode, unit, HSN/SAC, GST classification (`taxable`/`exempt`/`nil_rated`/`non_gst`), GST rate %, selling price (`paise`), **purchase cost (`paise`, admin-only)**, `trackStock`, `minStock`, `defaultWarehouseId` | Admin CRUD; purchase cost hidden from salesmen |
| `warehouses` | Godowns/warehouses (`Main Bengaluru Godown`, etc.) | Admin CRUD |
| `salesDocuments` | Unified lifecycle: `quotation`, `sales_order`, `delivery_challan`, `invoice`, `credit_note`; embedded **historical snapshots** of seller, party, and line items; `status` (`draft`/`posted`/`cancelled`/`converted`), `taxDirection` (`intra_state`/`inter_state`/`exempt`), `priceMode` (`exclusive`/`inclusive`), `roundOffPaise`, `grandTotalPaise`, `paidPaise`, `balancePaise`, `linkedVisitId`, `linkedSaleEntryId`, `convertedFromId` | Admin CRUD; posted invoices immutable (correct via Credit Note / reversal) |
| `purchaseDocuments` | `purchase_order`, `purchase_receipt`, `purchase_bill`, `debit_note`; supplier invoice number duplicate guard (`supplierInvoiceKey`) | Admin CRUD; posted bills immutable |
| `payments` | Unified `in` (customer) & `out` (supplier) payments; mode (`cash`/`upi`/`bank`/`cheque`/`card`), reference/UTR, `accountId`, `allocations[]`, `idempotencyKey` | Admin CRUD; immutable after posting (reverse to correct) |
| `expenses` | Expenses & Other Income records (`kind: 'expense' \| 'other_income'`), category, GST tax info, payment mode, `accountId`, vendor/party | Admin CRUD |
| `cashBankAccounts` | Cash drawers, bank accounts, UPI settlement accounts with opening balance (`paise`) | Admin CRUD |
| `stockMovements` | **Immutable append-only stock ledger** (`purchase_receipt`, `purchase_bill`, `sale_invoice`, `sale_return`, `purchase_return`, `adjustment_in`, `adjustment_out`, `transfer_out`, `transfer_in`, `opening`); stores `qtyDelta`, `unitCostPaise`, `valueDeltaPaise`, `refDocId`, `warehouseId` | Admin create only; **never blindly overwritten or deleted** |
| `accounts` | Chart of Accounts (`asset`, `liability`, `equity`, `income`, `expense`), `code`, `name`, `isSystem` | Admin manage |
| `journalEntries` | **Immutable double-entry journals**; `lines[]` with `{ accountId, accountName, debitPaise, creditPaise, partyId? }`, invariant `sum(debitPaise) === sum(creditPaise)`, `sourceType`, `sourceId`, `reversedById`, `reversalOfId` | Admin create only; update/delete disallowed (use reversal entries) |
| `documentSequences` | Per-FY sequential counters (`invoice_2026-27`, `quotation_2026-27`, etc.) updated transactionally online only | Admin transaction only |
| `businessAuditLogs` | Immutable audit log of financial postings, reversals, settings edits, and conversions | Admin create/read; update/delete disallowed |

## 3. Preview / Local Mode Keys
To keep preview mode completely isolated from production Firestore while preserving all `beatadda_*` keys:
- `beatadda_preview_biz_settings`
- `beatadda_preview_biz_parties`
- `beatadda_preview_biz_items`
- `beatadda_preview_biz_warehouses`
- `beatadda_preview_biz_sales_docs`
- `beatadda_preview_biz_purchase_docs`
- `beatadda_preview_biz_payments`
- `beatadda_preview_biz_expenses`
- `beatadda_preview_biz_cash_bank`
- `beatadda_preview_biz_stock_moves`
- `beatadda_preview_biz_accounts`
- `beatadda_preview_biz_journals`
- `beatadda_preview_biz_sequences`
- `beatadda_preview_biz_audit_logs`
- `beatadda_preview_biz_seeded`

## 4. Historical Integrity Rule
Editing Business Settings, a Party's GSTIN/address, or an Item's selling price/tax rate **never mutates already-posted documents**. Every `salesDocuments` / `purchaseDocuments` record stores complete immutable snapshots of seller details, party details, HSN/SAC, tax rates, and unit prices at posting time.
