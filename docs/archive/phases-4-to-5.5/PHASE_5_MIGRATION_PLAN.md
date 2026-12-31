# Karavali Field — Phase 5 Migration & Rollout Plan

## 1. Zero-Destruction Strategy
- **Existing Phase 1–4.1 data is completely preserved.** No existing Firestore collections are renamed, dropped, or rewritten.
- **No automatic production migrations run.** All Phase 5 work executes in local preview mode (`beatadda_preview_biz_*`) until the Phase 4.1 release gates pass and an explicit admin sign-off occurs.
- **Target Firebase Project:** `karavali-feild` only. Never deploy to `kinetic-surface-v4flp`.

## 2. Recommended Staged Rollout (After Phase 4.1 Gates Clear)
1. **Stage 0 — Clear Phase 4.1 Release Gates:**
   - Install Java JDK on a verification machine and pass `npm run test:rules` (expanded with Phase 5 rules tests).
   - Deploy rules & indexes to `karavali-feild` after manual review.
   - Complete Firestore export backup + restore drill to a staging project.
   - Complete 19 physical-device field pilot scenarios.
2. **Stage 1 — Business Settings & Masters:**
   - Enter legal business name, Bengaluru address, GSTIN, state code (`29`), FY start, and invoice prefix.
   - Create default warehouse (`Main Bengaluru Godown`), chart of accounts (starter COA), and cash/bank accounts.
   - Import/link existing `shops` as `parties` (`linkedShopId`) — one-click additive linking without editing shop coordinates or approval history.
   - Create item catalog (`SKU`, `HSN/SAC`, GST slab, unit, selling price, purchase cost) and post **opening stock movements** (never overwriting history).
3. **Stage 2 — Billing & Purchases Pilot:**
   - Issue pilot Sales Invoices alongside existing field `saleEntries` (linking via `linkedSaleEntryId` to avoid double-counting).
   - Record Purchase Bills, Payments-in/out, and Expenses.
   - Cross-check printable Rule 46 invoice, Party Ledgers, and Stock Valuation against existing tally/spreadsheets.
4. **Stage 3 — Statutory Accounting Sign-Off:**
   - Have a Chartered Accountant inspect Trial Balance, P&L (incl. COGS), Balance Sheet, and GST Preparation reports before using figures for tax filing.

## 3. Rollback Safety
- Because Phase 5 collections are purely additive and the `Business` tab is code-split, disabling the Business module or rolling back the frontend leaves all Phase 1–4.1 field operations (shops, routes, visits, sheet, offline queue) 100% intact.
