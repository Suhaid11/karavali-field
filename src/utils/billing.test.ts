import assert from 'node:assert/strict';
import test from 'node:test';
import {
  allocateNextDocumentNumber,
  amountInWordsINR,
  calculateDocumentTotals,
  canConvertSalesDoc,
  classifyAgeingBucket,
  computeAgeingSummary,
  determineTaxDirection,
  formatDocumentNumber,
  getIndianFinancialYear,
  isSaleEntryAlreadyInvoiced,
  isValidGstinFormat,
  validateInvoiceRule46,
} from './billing';
import type { SalesDocument } from '../businessTypes';

test('getIndianFinancialYear respects April 1 boundary', () => {
  assert.equal(getIndianFinancialYear('2026-03-31'), '2025-26');
  assert.equal(getIndianFinancialYear('2026-04-01'), '2026-27');
  assert.equal(getIndianFinancialYear('2026-12-28'), '2026-27');
  assert.equal(getIndianFinancialYear('2027-01-15'), '2026-27');
});

test('sequential invoice numbering fits Rule 46 16-char limit and resets by FY', () => {
  const num1 = formatDocumentNumber('KF', '2026-27', 1);
  assert.equal(num1, 'KF/26-27/0001');
  assert.ok(num1.length <= 16);

  const r1 = allocateNextDocumentNumber([], 'invoice', 'KF', '2026-27', 1000);
  assert.equal(r1.nextNumber, 'KF/26-27/0001');
  const r2 = allocateNextDocumentNumber(r1.updatedSequences, 'invoice', 'KF', '2026-27', 2000);
  assert.equal(r2.nextNumber, 'KF/26-27/0002');
  const rNextFy = allocateNextDocumentNumber(r2.updatedSequences, 'invoice', 'KF', '2027-28', 3000);
  assert.equal(rNextFy.nextNumber, 'KF/27-28/0001');
});

test('intra-state tax-exclusive GST splits odd paise safely into CGST + SGST', () => {
  const res = calculateDocumentTotals(
    [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Item A',
        sku: 'A1',
        hsnSac: '1512',
        unit: 'Box',
        qty: 1,
        unitPricePaise: 101, // ₹1.01
        gstClassification: 'taxable',
        gstRatePct: 5, // tax = Math.round(101*5/100) = 5 paise
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: false },
  );
  assert.equal(res.taxableTotalPaise, 101);
  assert.equal(res.taxTotalPaise, 5);
  assert.equal(res.cgstTotalPaise + res.sgstTotalPaise, 5);
  assert.equal(res.igstTotalPaise, 0);
  assert.equal(res.grandTotalPaise, 106);
});

test('tax-inclusive GST preserves sticker price and computes exact round-off', () => {
  const res = calculateDocumentTotals(
    [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Tea Pack',
        sku: 'TEA-1',
        hsnSac: '0902',
        unit: 'Pack',
        qty: 3,
        unitPricePaise: 11800, // ₹118 incl 18% GST -> ₹100 taxable + ₹18 tax each
        gstClassification: 'taxable',
        gstRatePct: 18,
      },
    ],
    { taxDirection: 'inter_state', priceMode: 'inclusive', roundOffEnabled: true },
  );
  assert.equal(res.taxableTotalPaise, 30000);
  assert.equal(res.igstTotalPaise, 5400);
  assert.equal(res.cgstTotalPaise, 0);
  assert.equal(res.sgstTotalPaise, 0);
  assert.equal(res.roundOffPaise, 0);
  assert.equal(res.grandTotalPaise, 35400);
});

test('line and invoice discounts reduce taxable value; exempt items stay zero tax', () => {
  const res = calculateDocumentTotals(
    [
      {
        lineId: 'l1',
        itemId: 'i1',
        name: 'Oil',
        sku: 'OIL-1',
        hsnSac: '1512',
        unit: 'Box',
        qty: 10,
        unitPricePaise: 10000, // ₹1,000
        discountPct: 10, // ₹100 line disc -> ₹900
        gstClassification: 'taxable',
        gstRatePct: 12,
      },
      {
        lineId: 'l2',
        itemId: 'i2',
        name: 'Salt',
        sku: 'SLT-1',
        hsnSac: '2501',
        unit: 'Bag',
        qty: 5,
        unitPricePaise: 2000, // ₹100
        gstClassification: 'exempt',
        gstRatePct: 12, // must be forced to 0
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', invoiceDiscountPaise: 10000, roundOffEnabled: false },
  );
  assert.equal(res.subtotalPaise, 110000);
  assert.equal(res.lineDiscountPaise, 10000);
  assert.equal(res.invoiceDiscountPaise, 10000);
  assert.equal(res.taxableTotalPaise, 90000);
  assert.equal(res.lines[1].totalTaxPaise, 0);
  assert.equal(res.taxableTotalPaise + res.taxTotalPaise, res.grandTotalPaise);
});

test('determineTaxDirection handles intra-state, inter-state, and unregistered seller', () => {
  assert.equal(determineTaxDirection('29', '29', true), 'intra_state');
  assert.equal(determineTaxDirection('29', '27', true), 'inter_state');
  assert.equal(determineTaxDirection('29', '27', false), 'exempt');
});

test('amountInWordsINR formats Indian lakhs and paise accurately', () => {
  assert.equal(amountInWordsINR(0), 'Zero Rupees Only');
  assert.equal(amountInWordsINR(125050), 'One Thousand Two Hundred Fifty Rupees and Fifty Paise Only');
  assert.equal(amountInWordsINR(25000000), 'Two Lakh Fifty Thousand Rupees Only');
});

test('GSTIN format and Rule 46 validator flag invalid entries', () => {
  assert.equal(isValidGstinFormat(''), true);
  assert.equal(isValidGstinFormat('29ABCDE1234F1Z5'), true);
  assert.equal(isValidGstinFormat('INVALID-GST'), false);

  const mockDoc: SalesDocument = {
    id: 'inv1',
    docType: 'invoice',
    docNumber: '',
    financialYear: '2026-27',
    docDate: '2026-12-28',
    dueDate: '2027-01-12',
    status: 'posted',
    partyId: 'p1',
    partySnapshot: {
      partyId: 'p1',
      name: 'Sri Lakshmi Mart',
      phone: '9845123401',
      gstin: 'BAD',
      billingAddress: 'Whitefield',
      city: 'Bengaluru',
      pinCode: '560066',
      stateCode: '29',
      stateName: 'Karnataka',
    },
    sellerSnapshot: {
      businessName: 'Karavali Field',
      legalName: 'Karavali Field Distributors',
      gstin: '29ABCDE1234F1Z5',
      gstRegistered: true,
      stateCode: '29',
      stateName: 'Karnataka',
      addressLine1: 'Indiranagar',
      city: 'Bengaluru',
      pinCode: '560038',
      phone: '9845011223',
      email: 'info@karavalifield.local',
      bankDetails: '',
      upiId: '',
      invoiceTerms: '',
      invoiceFooter: '',
    },
    placeOfSupplyCode: '29',
    placeOfSupplyName: 'Karnataka',
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: 'wh1',
    lines: [],
    subtotalPaise: 0,
    lineDiscountPaise: 0,
    invoiceDiscountPaise: 0,
    taxableTotalPaise: 0,
    cgstTotalPaise: 0,
    sgstTotalPaise: 0,
    igstTotalPaise: 0,
    taxTotalPaise: 0,
    roundOffPaise: 0,
    grandTotalPaise: 0,
    paidPaise: 0,
    balancePaise: 0,
    notes: '',
    createdByUid: 'admin',
    createdAtMs: 1000,
    updatedAtMs: 1000,
  };
  const issues = validateInvoiceRule46(mockDoc);
  assert.ok(issues.includes('invalid_party_gstin'));
  assert.ok(issues.includes('no_line_items'));
  assert.ok(issues.includes('missing_doc_number'));
});

test('conversion guards prevent double conversion and duplicate field-sale invoicing', () => {
  const quote = {
    id: 'q1',
    docType: 'quotation',
    status: 'draft',
    linkedSaleEntryId: undefined,
  } as SalesDocument;
  assert.equal(canConvertSalesDoc(quote, 'invoice'), true);
  assert.equal(canConvertSalesDoc({ ...quote, convertedToId: 'inv1', status: 'converted' }, 'invoice'), false);

  const postedInv = {
    id: 'inv1',
    docType: 'invoice',
    status: 'posted',
    linkedSaleEntryId: 'visit_123',
  } as SalesDocument;
  assert.equal(isSaleEntryAlreadyInvoiced([postedInv], 'visit_123'), true);
  assert.equal(isSaleEntryAlreadyInvoiced([postedInv], 'visit_999'), false);
  assert.equal(isSaleEntryAlreadyInvoiced([{ ...postedInv, status: 'cancelled' }], 'visit_123'), false);
});

test('ageing bucket classification and summary handle exact boundaries', () => {
  assert.equal(classifyAgeingBucket('2026-12-28', '2026-12-28'), 'current');
  assert.equal(classifyAgeingBucket('2026-11-28', '2026-12-28'), 'days_1_30');
  assert.equal(classifyAgeingBucket('2026-10-29', '2026-12-28'), 'days_31_60');
  assert.equal(classifyAgeingBucket('2026-09-29', '2026-12-28'), 'days_61_90');
  assert.equal(classifyAgeingBucket('2026-09-01', '2026-12-28'), 'days_90_plus');

  const summary = computeAgeingSummary(
    [
      { docDate: '2026-12-20', dueDate: '2026-12-30', balancePaise: 10000 },
      { docDate: '2026-11-15', dueDate: '2026-12-01', balancePaise: 20000 },
      { docDate: '2026-08-01', dueDate: '2026-08-15', balancePaise: 30000 },
    ],
    '2026-12-28',
  );
  assert.equal(summary.currentPaise, 10000);
  assert.equal(summary.days1To30Paise, 20000);
  assert.equal(summary.days90PlusPaise, 30000);
  assert.equal(summary.totalPaise, 60000);
});
