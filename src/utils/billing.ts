import type {
  AgeingBucketKey,
  AgeingSummary,
  BusinessSettings,
  DocLineItem,
  DocumentSequence,
  GstClassification,
  Party,
  PartySnapshot,
  PriceTaxMode,
  SalesDocType,
  SalesDocument,
  SellerSnapshot,
  TaxDirection,
} from '../businessTypes.ts';
import { INDIAN_STATES } from '../businessTypes.ts';
import { getIndiaDateString } from './routes.ts';

/**
 * Computes India financial year string (e.g. "2026-27") from YYYY-MM-DD date.
 */
export function getIndianFinancialYear(dateStr: string, startMonth: number = 4): string {
  const safe = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getIndiaDateString();
  const year = Number(safe.slice(0, 4));
  const month = Number(safe.slice(5, 7));
  const startYear = month >= startMonth ? year : year - 1;
  const endShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endShort}`;
}

export function getShortFyCode(financialYear: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(financialYear);
  if (!match) return financialYear;
  return `${match[1].slice(2)}-${match[2]}`;
}

export function formatDocumentNumber(prefix: string, financialYear: string, sequenceNo: number): string {
  const cleanPrefix = (prefix || 'DOC').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 6) || 'DOC';
  const fyCode = getShortFyCode(financialYear);
  const seq = String(Math.max(1, Math.floor(sequenceNo))).padStart(4, '0');
  // Fits CBIC Rule 46 16-char limit (e.g. "KF/26-27/0001" = 13 chars)
  return `${cleanPrefix}/${fyCode}/${seq}`;
}

export function makeSequenceId(docType: string, financialYear: string): string {
  return `${docType}_${financialYear.replace(/[^0-9-]/g, '')}`;
}

export function allocateNextDocumentNumber(
  sequences: DocumentSequence[],
  docType: string,
  prefix: string,
  financialYear: string,
  nowMs: number = Date.now(),
): { nextNumber: string; updatedSequences: DocumentSequence[]; sequence: DocumentSequence } {
  const seqId = makeSequenceId(docType, financialYear);
  const existing = sequences.find((s) => s.id === seqId);
  const nextVal = existing ? existing.lastNumber + 1 : 1;
  const updated: DocumentSequence = {
    id: seqId,
    docType,
    financialYear,
    prefix,
    lastNumber: nextVal,
    updatedAtMs: nowMs,
  };
  const updatedSequences = existing
    ? sequences.map((s) => (s.id === seqId ? updated : s))
    : [...sequences, updated];
  return {
    nextNumber: formatDocumentNumber(prefix, financialYear, nextVal),
    updatedSequences,
    sequence: updated,
  };
}

export function resolveStateName(stateCode: string): string {
  const found = INDIAN_STATES.find((s) => s.code === stateCode);
  return found ? found.name : stateCode;
}

export function determineTaxDirection(
  sellerStateCode: string,
  placeOfSupplyCode: string,
  sellerGstRegistered: boolean = true,
): TaxDirection {
  if (!sellerGstRegistered) return 'exempt';
  if (!sellerStateCode || !placeOfSupplyCode) return 'intra_state';
  return sellerStateCode === placeOfSupplyCode ? 'intra_state' : 'inter_state';
}

export function makeSellerSnapshot(settings: BusinessSettings): SellerSnapshot {
  return {
    businessName: settings.businessName,
    legalName: settings.legalName || settings.businessName,
    gstin: settings.gstin,
    gstRegistered: settings.gstRegistered,
    stateCode: settings.stateCode,
    stateName: settings.stateName || resolveStateName(settings.stateCode),
    addressLine1: settings.addressLine1,
    city: settings.city,
    pinCode: settings.pinCode,
    phone: settings.phone,
    email: settings.email,
    bankDetails: settings.bankDetails,
    upiId: settings.upiId,
    invoiceTerms: settings.invoiceTerms,
    invoiceFooter: settings.invoiceFooter,
  };
}

export function makePartySnapshot(party: Party): PartySnapshot {
  return {
    partyId: party.id,
    name: party.name,
    phone: party.phone,
    gstin: party.gstin,
    billingAddress: party.billingAddress,
    city: party.city,
    pinCode: party.pinCode,
    stateCode: party.stateCode,
    stateName: party.stateName || resolveStateName(party.stateCode),
  };
}

export interface LineInput {
  lineId: string;
  itemId: string;
  name: string;
  sku: string;
  hsnSac: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  discountPct?: number;
  discountFlatPaise?: number;
  gstClassification: GstClassification;
  gstRatePct: number;
  trackStock?: boolean;
}

export interface ComputedDocTotals {
  lines: DocLineItem[];
  subtotalPaise: number;
  lineDiscountPaise: number;
  invoiceDiscountPaise: number;
  taxableTotalPaise: number;
  cgstTotalPaise: number;
  sgstTotalPaise: number;
  igstTotalPaise: number;
  taxTotalPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
}

function splitIntraStateTax(totalTaxPaise: number): { cgstPaise: number; sgstPaise: number } {
  const cgstPaise = Math.floor(totalTaxPaise / 2);
  const sgstPaise = totalTaxPaise - cgstPaise;
  return { cgstPaise, sgstPaise };
}

/**
 * Pure integer-paise GST document calculator.
 * Supports tax-exclusive and tax-inclusive pricing, line & invoice discounts,
 * intra-state (CGST+SGST), inter-state (IGST), exempt/nil/non-GST, and optional round-off.
 */
export function calculateDocumentTotals(
  rawLines: LineInput[],
  options: {
    taxDirection: TaxDirection;
    priceMode: PriceTaxMode;
    invoiceDiscountPaise?: number;
    roundOffEnabled?: boolean;
  },
): ComputedDocTotals {
  const { taxDirection, priceMode, roundOffEnabled = true } = options;
  const requestedInvDiscount = Math.max(0, Math.round(options.invoiceDiscountPaise ?? 0));

  const staged = rawLines.map((line) => {
    const qty = Number.isFinite(line.qty) ? Math.max(0, Math.round(line.qty * 1000) / 1000) : 0;
    const unitPricePaise = Math.max(0, Math.round(line.unitPricePaise));
    const grossPaise = Math.round(qty * unitPricePaise);
    const pct = Number.isFinite(line.discountPct ?? 0) ? Math.min(100, Math.max(0, line.discountPct ?? 0)) : 0;
    const pctDisc = Math.round((grossPaise * pct) / 100);
    const flatDisc = Math.max(0, Math.round(line.discountFlatPaise ?? 0));
    const lineDisc = Math.min(grossPaise, pctDisc + flatDisc);
    const netAfterLineDisc = Math.max(0, grossPaise - lineDisc);
    const effectiveRate =
      taxDirection === 'exempt' || line.gstClassification !== 'taxable'
        ? 0
        : Math.max(0, Math.min(100, line.gstRatePct));

    return {
      line,
      qty,
      unitPricePaise,
      grossPaise,
      lineDisc,
      netAfterLineDisc,
      effectiveRate,
    };
  });

  const subtotalPaise = staged.reduce((acc, s) => acc + s.grossPaise, 0);
  const lineDiscountPaise = staged.reduce((acc, s) => acc + s.lineDisc, 0);
  const totalNetAfterLineDisc = staged.reduce((acc, s) => acc + s.netAfterLineDisc, 0);
  const invoiceDiscountPaise = Math.min(requestedInvDiscount, totalNetAfterLineDisc);

  // Allocate invoice-level discount proportionally across lines so GST rates remain exact.
  let remainingInvDisc = invoiceDiscountPaise;
  const lines: DocLineItem[] = staged.map((s, idx) => {
    let lineInvDisc = 0;
    if (invoiceDiscountPaise > 0 && totalNetAfterLineDisc > 0) {
      if (idx === staged.length - 1) {
        lineInvDisc = Math.min(s.netAfterLineDisc, remainingInvDisc);
      } else {
        lineInvDisc = Math.min(
          s.netAfterLineDisc,
          Math.round((invoiceDiscountPaise * s.netAfterLineDisc) / totalNetAfterLineDisc),
        );
      }
      remainingInvDisc -= lineInvDisc;
    }

    const netPaise = Math.max(0, s.netAfterLineDisc - lineInvDisc);
    let taxablePaise = netPaise;
    let totalTaxPaise = 0;
    let lineTotalPaise = netPaise;

    if (s.effectiveRate > 0) {
      if (priceMode === 'inclusive') {
        taxablePaise = Math.round((netPaise * 100) / (100 + s.effectiveRate));
        totalTaxPaise = netPaise - taxablePaise;
        lineTotalPaise = netPaise;
      } else {
        taxablePaise = netPaise;
        totalTaxPaise = Math.round((taxablePaise * s.effectiveRate) / 100);
        lineTotalPaise = taxablePaise + totalTaxPaise;
      }
    }

    let cgstPaise = 0;
    let sgstPaise = 0;
    let igstPaise = 0;
    if (totalTaxPaise > 0) {
      if (taxDirection === 'inter_state') {
        igstPaise = totalTaxPaise;
      } else {
        const split = splitIntraStateTax(totalTaxPaise);
        cgstPaise = split.cgstPaise;
        sgstPaise = split.sgstPaise;
      }
    }

    return {
      lineId: s.line.lineId,
      itemId: s.line.itemId,
      name: s.line.name,
      sku: s.line.sku,
      hsnSac: s.line.hsnSac,
      unit: s.line.unit,
      qty: s.qty,
      unitPricePaise: s.unitPricePaise,
      discountPct: s.line.discountPct ?? 0,
      discountFlatPaise: s.line.discountFlatPaise ?? 0,
      gstClassification: s.line.gstClassification,
      gstRatePct: s.effectiveRate,
      taxablePaise,
      cgstPaise,
      sgstPaise,
      igstPaise,
      totalTaxPaise,
      lineTotalPaise,
      trackStock: s.line.trackStock !== false,
    };
  });

  const taxableTotalPaise = lines.reduce((acc, l) => acc + l.taxablePaise, 0);
  const cgstTotalPaise = lines.reduce((acc, l) => acc + l.cgstPaise, 0);
  const sgstTotalPaise = lines.reduce((acc, l) => acc + l.sgstPaise, 0);
  const igstTotalPaise = lines.reduce((acc, l) => acc + l.igstPaise, 0);
  const taxTotalPaise = cgstTotalPaise + sgstTotalPaise + igstTotalPaise;
  const preRoundGrandPaise = taxableTotalPaise + taxTotalPaise;

  let roundOffPaise = 0;
  let grandTotalPaise = preRoundGrandPaise;
  if (roundOffEnabled) {
    grandTotalPaise = Math.round(preRoundGrandPaise / 100) * 100;
    roundOffPaise = grandTotalPaise - preRoundGrandPaise;
  }

  return {
    lines,
    subtotalPaise,
    lineDiscountPaise,
    invoiceDiscountPaise,
    taxableTotalPaise,
    cgstTotalPaise,
    sgstTotalPaise,
    igstTotalPaise,
    taxTotalPaise,
    roundOffPaise,
    grandTotalPaise,
  };
}

export function formatPaiseINR(paise: number): string {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const sign = safe < 0 ? '-' : '';
  const abs = Math.abs(safe);
  const rupees = abs / 100;
  const isWhole = abs % 100 === 0;
  return `${sign}₹${rupees.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function parseRupeesToPaise(raw: string | number): number {
  const num = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, '').trim());
  if (!Number.isFinite(num)) return 0;
  const sign = num < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(num) + Number.EPSILON) * 100);
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigitWords(n: number): string {
  if (n < 20) return ONES[n];
  const t = Math.floor(n / 10);
  const o = n % 10;
  return o > 0 ? `${TENS[t]} ${ONES[o]}` : TENS[t];
}

function threeDigitWords(n: number): string {
  const h = Math.floor(n / 100);
  const rem = n % 100;
  if (h === 0) return twoDigitWords(rem);
  if (rem === 0) return `${ONES[h]} Hundred`;
  return `${ONES[h]} Hundred ${twoDigitWords(rem)}`;
}

/**
 * Indian numbering system words converter for CBIC Rule 46 printable invoices.
 */
export function amountInWordsINR(paise: number): string {
  const abs = Math.abs(Math.round(paise));
  const rupees = Math.floor(abs / 100);
  const remPaise = abs % 100;
  if (rupees === 0 && remPaise === 0) return 'Zero Rupees Only';

  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;

  const parts: string[] = [];
  if (crore > 0) parts.push(`${threeDigitWords(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigitWords(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigitWords(thousand)} Thousand`);
  if (rest > 0) parts.push(threeDigitWords(rest));

  const rupeeStr = parts.length > 0 ? `${parts.join(' ')} Rupees` : '';
  const paiseStr = remPaise > 0 ? `${twoDigitWords(remPaise)} Paise` : '';
  if (rupeeStr && paiseStr) return `${rupeeStr} and ${paiseStr} Only`;
  return `${rupeeStr || paiseStr} Only`;
}

export function isValidGstinFormat(gstin: string): boolean {
  const trimmed = gstin.trim().toUpperCase();
  if (!trimmed) return true; // Optional for unregistered customers
  return /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(trimmed);
}

export function validateInvoiceRule46(doc: SalesDocument): string[] {
  const issues: string[] = [];
  if (!doc.sellerSnapshot.legalName.trim()) issues.push('missing_seller_name');
  if (doc.sellerSnapshot.gstRegistered && !isValidGstinFormat(doc.sellerSnapshot.gstin)) {
    issues.push('invalid_seller_gstin');
  }
  if (!doc.partySnapshot.name.trim()) issues.push('missing_party_name');
  if (doc.partySnapshot.gstin && !isValidGstinFormat(doc.partySnapshot.gstin)) {
    issues.push('invalid_party_gstin');
  }
  if (!doc.placeOfSupplyCode) issues.push('missing_place_of_supply');
  if (doc.lines.length === 0) issues.push('no_line_items');
  if (doc.status === 'posted' && !doc.docNumber.trim()) issues.push('missing_doc_number');
  if (doc.status === 'posted' && doc.docNumber.length > 16) issues.push('doc_number_too_long');
  if (doc.grandTotalPaise < 0) issues.push('negative_total');
  return issues;
}

export function canConvertSalesDoc(source: SalesDocument, targetType: SalesDocType): boolean {
  if (source.status === 'cancelled' || source.status === 'converted' || source.convertedToId) {
    return false;
  }
  if (source.docType === 'quotation') {
    return targetType === 'sales_order' || targetType === 'delivery_challan' || targetType === 'invoice';
  }
  if (source.docType === 'sales_order') {
    return targetType === 'delivery_challan' || targetType === 'invoice';
  }
  if (source.docType === 'delivery_challan') {
    return targetType === 'invoice';
  }
  if (source.docType === 'invoice' && source.status === 'posted') {
    return targetType === 'credit_note';
  }
  return false;
}

export function isSaleEntryAlreadyInvoiced(
  salesDocs: SalesDocument[],
  saleEntryId: string,
): boolean {
  return salesDocs.some(
    (d) =>
      d.docType === 'invoice' &&
      d.status !== 'cancelled' &&
      d.linkedSaleEntryId === saleEntryId,
  );
}

export function daysBetweenDates(fromDate: string, toDate: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return 0;
  const fromMs = Date.parse(`${fromDate}T00:00:00Z`);
  const toMs = Date.parse(`${toDate}T00:00:00Z`);
  return Math.floor((toMs - fromMs) / 86_400_000);
}

export function classifyAgeingBucket(dueDate: string, asOfDate: string): AgeingBucketKey {
  const overdueDays = daysBetweenDates(dueDate, asOfDate);
  if (overdueDays <= 0) return 'current';
  if (overdueDays <= 30) return 'days_1_30';
  if (overdueDays <= 60) return 'days_31_60';
  if (overdueDays <= 90) return 'days_61_90';
  return 'days_90_plus';
}

export function computeAgeingSummary(
  items: Array<{ dueDate: string; docDate: string; balancePaise: number }>,
  asOfDate: string,
): AgeingSummary {
  const summary: AgeingSummary = {
    currentPaise: 0,
    days1To30Paise: 0,
    days31To60Paise: 0,
    days61To90Paise: 0,
    days90PlusPaise: 0,
    totalPaise: 0,
  };
  for (const item of items) {
    if (item.balancePaise <= 0) continue;
    const bucket = classifyAgeingBucket(item.dueDate || item.docDate, asOfDate);
    if (bucket === 'current') summary.currentPaise += item.balancePaise;
    else if (bucket === 'days_1_30') summary.days1To30Paise += item.balancePaise;
    else if (bucket === 'days_31_60') summary.days31To60Paise += item.balancePaise;
    else if (bucket === 'days_61_90') summary.days61To90Paise += item.balancePaise;
    else summary.days90PlusPaise += item.balancePaise;
    summary.totalPaise += item.balancePaise;
  }
  return summary;
}

export function rupeesToPaise(rupees: number): number {
  if (!Number.isFinite(rupees)) return 0;
  return Math.round((rupees + Number.EPSILON) * 100);
}

