# Karavali Field — Phase 5.2 Chartered Accountant (CA) Review Packet

**Date:** 2026-12-28  
**Review Status:** **`PENDING EXTERNAL CA REVIEW`**  
**Primary Reference:** `/PHASE_5_GST_VALIDATION.md`

> **Mandatory Compliance Disclaimer:** Karavali Field's GST calculations, HSN/SAC tables, invoices, and accounting statements are **preparation and reconciliation aids only**. They are **not** certified statutory GST filings, e-invoices, or audited financial statements. External Chartered Accountant review is mandatory before statutory filing or commercial billing.

---

## 1. Summary of Implemented Tax & Accounting Rules

| Area | Implemented Behavior | CA Verification Needed |
|---|---|---|
| **CBIC Rule 46 Invoice Fields** | Supplier legal name, address, state/code, GSTIN; FY-scoped sequential number (`KF/26-27/0001`, <=16 chars); IST date; recipient details/GSTIN; place of supply; HSN/SAC, qty, unit, rate, discount, taxable value; CGST/SGST/IGST breakup; total in figures & Indian words (Lakhs/Crores); terms & signatory block | Confirm invoice format meets client's specific turnover & trade requirements |
| **CGST / SGST / IGST Split** | Same state code (default `29` Karnataka) → intra-state split into CGST + SGST in integer paise (`cgstPaise + sgstPaise === totalTaxPaise`, odd paise handled safely). Different state code → inter-state IGST | Verify place-of-supply edge cases (ship-to vs bill-to, SEZ, composition dealers) |
| **Tax-Exclusive vs Tax-Inclusive** | Exclusive: `tax = round(taxable * rate / 100)`. Inclusive: `taxable = round(lineNet * 100 / (100 + rate))`, `tax = lineNet - taxable` | Verify rounding convention matches client accounting policy |
| **Exempt / Nil-Rated / Non-GST** | `0%` tax regardless of state code | Confirm classification mapping & disclosure requirements in GSTR-1 Table 8 |
| **Discounts** | Line-level discount deducted before taxable value; invoice-level flat discount allocated proportionally | Confirm post-sale vs pre-sale discount treatment under CGST Act Sec 15(3) |
| **Round-Off** | Explicit `roundOffPaise` rounds grand total to nearest `₹1.00`; keeps `taxable + tax + roundOff === grandTotal` | Verify ledger posting of round-off variance |
| **Credit Notes & Debit Notes** | Separate FY-scoped sequences (`CN`, `DN`), GST reversal journals, optional stock restock & COGS reversal on CN | Verify CN linking rules to original invoice and ITC reversal timing |
| **Inventory Valuation (MWA / COGS)** | Moving Weighted Average on taxable base (excluding claimable GST ITC); COGS posted on sales invoices | Confirm MWA suitability vs FIFO for client's audit/tax reporting |
| **Indian Financial Year Numbering** | April 1 – March 31 (`YYYY-YY`); monotonic sequence reset per FY | Confirm prefix lengths & gapless numbering controls (failed tx consumes zero sequence numbers) |
| **UPI Manual Reference** | Treated as recorded manual UTR text only — **NOT** bank-verified settlement | Confirm reconciliation workflow against bank statements |

## 2. Explicitly NOT Implemented (No Fake Compliance)
- **E-Invoicing IRN / Signed QR Code generation** (requires NIC IRP / GSP integration)
- **E-Way Bill generation** (requires government portal / GSP integration)
- **Direct GSTR-1 / GSTR-3B portal filing API**
- **TDS / TCS calculation & reverse-charge automation**
- **No fake CA/GST certification badges**

## 3. External CA Sign-Off Checklist
- [ ] Reviewed sample Tax Invoice PDF/printout against CBIC Rule 46
- [ ] Verified CGST/SGST odd-paise rounding & tax-inclusive reverse calculation
- [ ] Verified HSN/SAC summary & Credit/Debit Note adjustment register
- [ ] Verified Chart of Accounts mapping (Trial Balance, P&L, Balance Sheet, Cash Flow)
- [ ] Verified MWA inventory valuation on taxable purchase base (excluding claimable ITC)
- [ ] Confirmed client turnover threshold applicability for e-invoicing / e-way bill
- **Reviewer Name / ICAI Membership No. / Date / Signature:** `_______________________________`
