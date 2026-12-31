# Karavali Field — Phase 5 Accounting Rules

All accounting arithmetic uses **integer paise** (`100 paise = ₹1.00`). No floating-point currency math is allowed inside ledger or journal builders.

---

## 1. Fundamental Invariants
1. **Double-Entry Balance:** Every `JournalEntry` must satisfy:
   $$\sum \text{debitPaise} = \sum \text{creditPaise} > 0$$
2. **Immutability:** Posted invoices, purchase bills, payments, stock movements, and journal entries are **never edited or deleted**. Corrections use **reversal journals**, **credit notes**, or **debit notes**.
3. **Accounting Equation:** Across the Balance Sheet:
   $$\text{Assets} = \text{Liabilities} + \text{Equity} + \text{Current Period Net Profit (Income} - \text{Expense)}$$
4. **Trial Balance Check:** $\sum \text{Debit Balances} = \sum \text{Credit Balances}$.

## 2. Starter Chart of Accounts (Indian Small Distributor)
| Code | Account | Type |
| --- | --- | --- |
| `1010` | Cash in Hand | Asset |
| `1020` | Bank / UPI Account | Asset |
| `1100` | Accounts Receivable (Debtors) | Asset |
| `1200` | Inventory Asset | Asset |
| `1310` | Input CGST | Asset |
| `1320` | Input SGST | Asset |
| `1330` | Input IGST | Asset |
| `2100` | Accounts Payable (Creditors) | Liability |
| `2210` | Output CGST | Liability |
| `2220` | Output SGST | Liability |
| `2230` | Output IGST | Liability |
| `3010` | Owner's Capital / Opening Equity | Equity |
| `3020` | Retained Earnings | Equity |
| `4010` | Sales Revenue | Income |
| `4020` | Sales Returns (Contra-Income) | Income |
| `4090` | Other Income | Income |
| `5010` | Cost of Goods Sold (COGS) | Expense |
| `5020` | Inventory Adjustment Expense | Expense |
| `5090` | Round-Off Gain / Loss | Expense |
| `5100` | General Operating Expenses | Expense |

## 3. Journal Posting Rules
- **Posted Sales Invoice (Credit/Unpaid portion):**
  - Dr `1100 Accounts Receivable` (Grand Total)
  - Cr `4010 Sales Revenue` (Taxable Value)
  - Cr `2210/2220 Output CGST & SGST` or `2230 Output IGST` (Tax)
  - Dr/Cr `5090 Round-Off` (if non-zero)
  - **COGS (for stock-tracked items using moving weighted average cost):**
    - Dr `5010 COGS`
    - Cr `1200 Inventory Asset`
- **Payment-In (Customer Collection):**
  - Dr `1010 Cash` or `1020 Bank/UPI`
  - Cr `1100 Accounts Receivable`
- **Sales Return / Credit Note:**
  - Dr `4020 Sales Returns` (Taxable Value)
  - Dr `2210/2220/2230 Output GST` (Tax)
  - Cr `1100 Accounts Receivable` (Total)
  - Inventory reversal (when restocked): Dr `1200 Inventory`, Cr `5010 COGS`.
- **Posted Purchase Bill:**
  - Dr `1200 Inventory Asset` (or expense for non-stock)
  - Dr `1310/1320 Input CGST & SGST` or `1330 Input IGST`
  - Cr `2100 Accounts Payable`
- **Payment-Out (Supplier Payment):**
  - Dr `2100 Accounts Payable`
  - Cr `1010 Cash` or `1020 Bank/UPI`
- **Purchase Return / Debit Note:**
  - Dr `2100 Accounts Payable`
  - Cr `1200 Inventory Asset`
  - Cr `1310/1320/1330 Input GST`
- **Expense Entry:**
  - Dr `5100 Operating Expenses` (taxable) + Input GST (if eligible)
  - Cr `1010 Cash` or `1020 Bank/UPI`
- **Other Income:**
  - Dr `1010 Cash` or `1020 Bank/UPI`
  - Cr `4090 Other Income`
- **Cash/Bank Transfer:**
  - Dr Destination Account
  - Cr Source Account
- **Stock Adjustment:**
  - Gain: Dr `1200 Inventory`, Cr `5020 Inventory Adjustment`
  - Loss: Dr `5020 Inventory Adjustment`, Cr `1200 Inventory`

## 4. Field Sales Double-Count Prevention
Existing Phase 3 `saleEntries` are **field operational records**. They are **NOT** double-posted into `journalEntries` automatically. Only when an admin explicitly generates a formal **Sales Invoice** linked via `linkedSaleEntryId` is revenue, tax, AR, and COGS posted to the double-entry ledger. Analytics clearly distinguish **Field Closeout Sales** (reconciled to the exact paise with `SheetView` / `DailyCloseoutView`) from **Accounting Invoices**.

## 5. Inventory Valuation Method
- **Moving Weighted Average (MWA)** computed chronologically from the immutable `stockMovements` ledger per item & warehouse:
  $$\text{avgCost}_{t} = \frac{\text{prevValuePaise} + \text{inQty} \times \text{inUnitCostPaise}}{\text{prevQty} + \text{inQty}}$$
- Outbound movements (`sale_invoice`, `transfer_out`, `adjustment_out`) value stock at the current MWA unit cost.
- Negative stock is **blocked by default** unless explicitly overridden in Business Settings.
