import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { RoutePlan, SaleEntry, Shop, VisitRecord } from '../types';
import {
  buildDailyCloseoutSummary,
  buildSheetRows,
  canEditSaleEntry,
  computeSaleBalance,
  computeSheetTotals,
  diffSaleChanges,
  diffShopChanges,
  roundCurrency,
  sanitizeSaleDraft,
  sanitizeSpreadsheetCell,
  validateSaleDraft,
} from './sales';

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 'shop_1',
    clientId: 'client_1',
    shopName: 'Sri Lakshmi Mart',
    ownerName: 'Prakash',
    phone: '9845123401',
    floorUnit: 'Shop 4',
    street: 'ITPL Main Road',
    area: 'Whitefield',
    landmark: 'Brookefield Signal',
    town: 'Bengaluru',
    pinCode: '560066',
    lat: 12.9698,
    lng: 77.75,
    gpsAccuracyM: 9,
    addressStatus: 'manual',
    photoUrl: '',
    remarks: 'Open from 7am',
    status: 'approved',
    createdByUid: 'u1',
    createdByName: 'Arjun',
    createdByRole: 'salesman',
    approvedByUid: 'admin1',
    rejectionReason: '',
    createdAtMs: 1000,
    updatedAtMs: 1000,
    ...overrides,
  };
}

describe('computeSaleBalance & validateSaleDraft', () => {
  it('computes balance = sale - cash - upi cleanly with decimal precision', () => {
    assert.equal(computeSaleBalance(1000, 400, 350), 250);
    assert.equal(computeSaleBalance(199.9, 100, 99.9), 0);
    assert.equal(computeSaleBalance(125.55, 50.25, 25.1), 50.2);
  });

  it('accepts valid partial and full payments', () => {
    const errors = validateSaleDraft({
      product: 'Masala Chai 250g',
      quantity: 10,
      saleAmount: 1500,
      cashAmount: 500,
      upiAmount: 700,
      remark: 'Delivered',
      extraRemark: '',
    });
    assert.deepEqual(errors, {});
    const clean = sanitizeSaleDraft({
      product: '  Masala Chai 250g  ',
      quantity: 10,
      saleAmount: 1500,
      cashAmount: 500,
      upiAmount: 700,
      remark: '  Delivered ',
      extraRemark: '  ',
    });
    assert.equal(clean.product, 'Masala Chai 250g');
    assert.equal(clean.balanceAmount, 300);
  });

  it('blocks negative numbers and overpayment', () => {
    const neg = validateSaleDraft({
      product: 'Biscuits',
      quantity: -2,
      saleAmount: -100,
      cashAmount: -10,
      upiAmount: -5,
      remark: '',
      extraRemark: '',
    });
    assert.equal(neg.quantity, 'invalid_quantity');
    assert.equal(neg.saleAmount, 'invalid_amount');
    assert.equal(neg.cashAmount, 'invalid_amount');
    assert.equal(neg.upiAmount, 'invalid_amount');

    const overpaid = validateSaleDraft({
      product: 'Biscuits',
      quantity: 5,
      saleAmount: 500,
      cashAmount: 300,
      upiAmount: 200.01,
      remark: '',
      extraRemark: '',
    });
    assert.equal(overpaid.overpayment, 'overpayment');
  });

  it('requires a product name', () => {
    const errors = validateSaleDraft({
      product: '   ',
      quantity: 1,
      saleAmount: 100,
      cashAmount: 100,
      upiAmount: 0,
      remark: '',
      extraRemark: '',
    });
    assert.equal(errors.product, 'required_product');
  });
});

describe('canEditSaleEntry (same-day IST rule)', () => {
  it('allows admin to edit any past or other salesman entry', () => {
    const now = Date.parse('2026-12-28T10:00:00Z');
    assert.equal(canEditSaleEntry('admin', 'admin1', 'salesman1', '2026-12-01', now), true);
  });

  it('allows salesman to edit own entry on same IST day including UTC/IST midnight crossover', () => {
    // 2026-12-27 20:00 UTC === 2026-12-28 01:30 IST
    const nowMs = Date.parse('2026-12-27T20:00:00Z');
    assert.equal(canEditSaleEntry('salesman', 's1', 's1', '2026-12-28', nowMs), true);
    assert.equal(canEditSaleEntry('salesman', 's1', 's1', '2026-12-27', nowMs), false);
    assert.equal(canEditSaleEntry('salesman', 's2', 's1', '2026-12-28', nowMs), false);
  });
});

describe('diffShopChanges & diffSaleChanges', () => {
  it('records old and new values for changed shop fields including remarks, location, and photo', () => {
    const prev = makeShop();
    const changes = diffShopChanges(
      prev,
      {
        id: prev.id,
        clientId: prev.clientId,
        shopName: 'Sri Lakshmi Super Mart',
        ownerName: prev.ownerName,
        phone: prev.phone,
        floorUnit: prev.floorUnit,
        street: prev.street,
        area: prev.area,
        landmark: prev.landmark,
        town: prev.town,
        pinCode: prev.pinCode,
        lat: 12.9701,
        lng: prev.lng,
        gpsAccuracyM: prev.gpsAccuracyM,
        addressStatus: prev.addressStatus,
        photoUrl: 'firestore:shopPhotos/shop_1',
        remarks: 'Closed on Sundays',
      },
      true,
    );
    assert.deepEqual(
      changes.map((c) => c.field),
      ['shopName', 'lat', 'photo', 'remarks'],
    );
    assert.equal(changes[0].oldValue, 'Sri Lakshmi Mart');
    assert.equal(changes[0].newValue, 'Sri Lakshmi Super Mart');
    assert.equal(changes[3].oldValue, 'Open from 7am');
    assert.equal(changes[3].newValue, 'Closed on Sundays');
  });

  it('records old and new values for changed sale entries', () => {
    const prev: SaleEntry = {
      id: 'v1',
      visitId: 'v1',
      routeId: 'r1',
      routeName: 'East Beat',
      routeDate: '2026-12-28',
      shopId: 'shop_1',
      shopName: 'Sri Lakshmi Mart',
      shopArea: 'Whitefield',
      salesmanUid: 's1',
      salesmanName: 'Arjun',
      product: 'Rice 25kg',
      quantity: 2,
      saleAmount: 2000,
      cashAmount: 1000,
      upiAmount: 0,
      balanceAmount: 1000,
      remark: 'First order',
      extraRemark: '',
      createdAtMs: 1000,
      updatedAtMs: 1000,
    };
    const next = sanitizeSaleDraft({
      product: 'Rice 25kg',
      quantity: 2,
      saleAmount: 2000,
      cashAmount: 1000,
      upiAmount: 500,
      remark: 'First order',
      extraRemark: 'UPI received later',
    });
    const diff = diffSaleChanges(prev, next);
    assert.deepEqual(
      diff.map((c) => c.field),
      ['upiAmount', 'balanceAmount', 'extraRemark'],
    );
    assert.equal(diff[1].oldValue, '1000');
    assert.equal(diff[1].newValue, '500');
  });
});

describe('buildSheetRows & computeSheetTotals', () => {
  it('merges visits with sales, calculates totals, and builds OSM map links', () => {
    const visit1: VisitRecord = {
      id: 'v1',
      routeId: 'r1',
      routeName: 'East Beat',
      routeDate: '2026-12-28',
      shopId: 'shop_1',
      shopName: 'Sri Lakshmi Mart',
      shopOwnerName: 'Prakash',
      shopArea: 'Whitefield',
      shopLat: 12.9698,
      shopLng: 77.75,
      sequenceNumber: 1,
      salesmanUid: 's1',
      salesmanName: 'Arjun',
      status: 'visited',
      checkInAtMs: Date.parse('2026-12-28T04:00:00Z'),
      checkInLat: 12.9698,
      checkInLng: 77.75,
      checkInAccuracyM: 10,
      checkInDistanceM: 12,
      checkOutAtMs: Date.parse('2026-12-28T04:20:00Z'),
      checkOutLat: 12.9698,
      checkOutLng: 77.75,
      checkOutAccuracyM: 10,
      checkOutDistanceM: 15,
      flagged: false,
      flagReasons: [],
      flagReasonText: '',
      skipReason: '',
      noSaleReason: '',
      remark: 'Good shelf display',
      createdAtMs: 1000,
      updatedAtMs: 2000,
    };
    const visit2: VisitRecord = {
      ...visit1,
      id: 'v2',
      shopId: 'shop_2',
      shopName: 'Kaveri Needs',
      status: 'skipped',
      checkInAtMs: null,
      checkOutAtMs: null,
      skipReason: 'Shop closed',
      remark: '',
      flagged: true,
      flagReasonText: 'Far from shop',
    };
    const sale1: SaleEntry = {
      id: 'v1',
      visitId: 'v1',
      routeId: 'r1',
      routeName: 'East Beat',
      routeDate: '2026-12-28',
      shopId: 'shop_1',
      shopName: 'Sri Lakshmi Mart',
      shopArea: 'Whitefield',
      salesmanUid: 's1',
      salesmanName: 'Arjun',
      product: 'Oil 1L x 12',
      quantity: 3,
      saleAmount: 4500,
      cashAmount: 2000,
      upiAmount: 1500,
      balanceAmount: 1000,
      remark: 'Part credit',
      extraRemark: 'Collect Friday',
      createdAtMs: 2000,
      updatedAtMs: 2000,
    };

    const rows = buildSheetRows([visit1, visit2], { v1: sale1 });
    assert.equal(rows.length, 2);
    const v1Row = rows.find((r) => r.visitId === 'v1')!;
    assert.equal(v1Row.product, 'Oil 1L x 12');
    assert.ok(v1Row.remarks.includes('Good shelf display'));
    assert.ok(v1Row.remarks.includes('Collect Friday'));
    assert.ok(v1Row.mapLink.includes('12.969800'));

    const totals = computeSheetTotals(rows);
    assert.equal(totals.rowCount, 2);
    assert.equal(totals.saleAmount, 4500);
    assert.equal(totals.cashAmount, 2000);
    assert.equal(totals.upiAmount, 1500);
    assert.equal(totals.balanceAmount, 1000);
  });
});

describe('Phase 4 paise precision & spreadsheet sanitization', () => {
  it('avoids IEEE-754 floating-point drift on half-paise and decimals', () => {
    assert.equal(roundCurrency(1.005), 1.01);
    assert.equal(roundCurrency(0.1 + 0.2), 0.3);
    assert.equal(computeSaleBalance(0.3, 0.1, 0.2), 0);
    assert.equal(computeSaleBalance(1000.1, 400.05, 600.05), 0);
    assert.equal(computeSaleBalance(100, 33.33, 33.33), 33.34);
  });

  it('neutralizes spreadsheet formula injection prefixes while keeping safe values untouched', () => {
    assert.equal(sanitizeSpreadsheetCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
    assert.equal(sanitizeSpreadsheetCell('+cmd|calc'), "'+cmd|calc");
    assert.equal(sanitizeSpreadsheetCell('-100'), "'-100");
    assert.equal(sanitizeSpreadsheetCell('@HYPERLINK("http://x")'), "'@HYPERLINK(\"http://x\")");
    assert.equal(sanitizeSpreadsheetCell('\t=1+1'), "'\t=1+1");
    assert.equal(sanitizeSpreadsheetCell('\r+1'), "'\r+1");
    assert.equal(sanitizeSpreadsheetCell('Sri Lakshmi Mart'), 'Sri Lakshmi Mart');
    assert.equal(sanitizeSpreadsheetCell(4500), 4500);
    assert.equal(sanitizeSpreadsheetCell(null), '');
  });
});

describe('buildDailyCloseoutSummary', () => {
  it('aggregates KPIs, assignedStops/completionPct, bySalesman, byDay, and unusual payments', () => {
    const baseVisit: VisitRecord = {
      id: 'v_1',
      routeId: 'r_1',
      routeName: 'Central Beat',
      routeDate: '2026-12-28',
      shopId: 'shop_1',
      shopName: 'Metro Traders',
      shopOwnerName: 'Ramesh',
      shopArea: 'Jayanagar',
      shopLat: 12.925,
      shopLng: 77.5938,
      sequenceNumber: 1,
      salesmanUid: 's1',
      salesmanName: 'Arjun',
      status: 'visited',
      checkInAtMs: Date.parse('2026-12-28T04:00:00Z'),
      checkInLat: 12.925,
      checkInLng: 77.5938,
      checkInAccuracyM: 8,
      checkInDistanceM: 10,
      checkOutAtMs: Date.parse('2026-12-28T04:15:00Z'),
      checkOutLat: 12.925,
      checkOutLng: 77.5938,
      checkOutAccuracyM: 8,
      checkOutDistanceM: 12,
      flagged: false,
      flagReasons: [],
      flagReasonText: '',
      skipReason: '',
      noSaleReason: '',
      remark: '',
      createdAtMs: 1000,
      updatedAtMs: 2000,
    };

    const visits: VisitRecord[] = [
      baseVisit,
      {
        ...baseVisit,
        id: 'v_2',
        shopId: 'shop_2',
        shopName: 'Apex Grocers',
        salesmanUid: 's2',
        salesmanName: 'Deepa',
        status: 'no_sale',
        flagged: true,
        flagReasonText: 'Poor GPS',
      },
      {
        ...baseVisit,
        id: 'v_3',
        shopId: 'shop_3',
        shopName: 'Shanti Mart',
        salesmanUid: 's1',
        salesmanName: 'Arjun',
        status: 'skipped',
        checkInAtMs: null,
        checkOutAtMs: null,
        skipReason: 'Closed',
      },
      {
        ...baseVisit,
        id: 'v_4',
        shopId: 'shop_4',
        shopName: 'City Needs',
        routeDate: '2026-12-27',
        salesmanUid: 's2',
        salesmanName: 'Deepa',
        status: 'open',
        checkOutAtMs: null,
      },
    ];

    const sales: Record<string, SaleEntry> = {
      v_1: {
        id: 'v_1',
        visitId: 'v_1',
        routeId: 'r_1',
        routeName: 'Central Beat',
        routeDate: '2026-12-28',
        shopId: 'shop_1',
        shopName: 'Metro Traders',
        shopArea: 'Jayanagar',
        salesmanUid: 's1',
        salesmanName: 'Arjun',
        product: 'Coffee 500g',
        quantity: 2,
        saleAmount: 1000,
        cashAmount: 400,
        upiAmount: 350,
        balanceAmount: 250,
        remark: '',
        extraRemark: '',
        createdAtMs: 2000,
        updatedAtMs: 2000,
      },
      // Unusual payment: sale on a no_sale visit
      v_2: {
        id: 'v_2',
        visitId: 'v_2',
        routeId: 'r_1',
        routeName: 'Central Beat',
        routeDate: '2026-12-28',
        shopId: 'shop_2',
        shopName: 'Apex Grocers',
        shopArea: 'Jayanagar',
        salesmanUid: 's2',
        salesmanName: 'Deepa',
        product: 'Tea 250g',
        quantity: 1,
        saleAmount: 200,
        cashAmount: 200,
        upiAmount: 0,
        balanceAmount: 0,
        remark: '',
        extraRemark: '',
        createdAtMs: 2000,
        updatedAtMs: 2000,
      },
      // Unusual payment: balance math mismatch
      v_4: {
        id: 'v_4',
        visitId: 'v_4',
        routeId: 'r_1',
        routeName: 'Central Beat',
        routeDate: '2026-12-27',
        shopId: 'shop_4',
        shopName: 'City Needs',
        shopArea: 'Jayanagar',
        salesmanUid: 's2',
        salesmanName: 'Deepa',
        product: 'Sugar 5kg',
        quantity: 1,
        saleAmount: 300,
        cashAmount: 100,
        upiAmount: 50,
        balanceAmount: 100, // should be 150
        remark: '',
        extraRemark: '',
        createdAtMs: 2000,
        updatedAtMs: 2000,
      },
    };

    const route: RoutePlan = {
      id: 'r_1',
      name: 'Central Beat',
      salesmanUid: 's1',
      salesmanName: 'Arjun',
      shopIds: ['shop_1', 'shop_2', 'shop_3', 'shop_4'],
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      repeat: 'weekly',
      startDate: '2026-12-01',
      createdByUid: 'admin1',
      createdAtMs: 1000,
      updatedAtMs: 1000,
    };

    const rows = buildSheetRows(visits, sales);
    const summary = buildDailyCloseoutSummary(rows, {
      routes: [route],
      fromDate: '2026-12-28',
      toDate: '2026-12-28',
    });

    assert.equal(summary.totalSale, 1500);
    assert.equal(summary.totalCash, 700);
    assert.equal(summary.totalUpi, 400);
    assert.equal(summary.totalBalance, 350);
    assert.equal(summary.completedVisits, 1);
    assert.equal(summary.noSaleVisits, 1);
    assert.equal(summary.skippedVisits, 1);
    assert.equal(summary.openVisits, 1);
    assert.equal(summary.flaggedVisits, 1);
    assert.equal(summary.assignedStops, 4);
    assert.equal(summary.completionPct, 50);

    assert.equal(summary.bySalesman.length, 2);
    assert.equal(summary.bySalesman[0].salesmanUid, 's1');
    assert.equal(summary.bySalesman[0].saleAmount, 1000);
    assert.equal(summary.bySalesman[1].salesmanUid, 's2');
    assert.equal(summary.bySalesman[1].saleAmount, 500);

    assert.equal(summary.byDay.length, 2);
    assert.equal(summary.byDay[0].routeDate, '2026-12-28');
    assert.equal(summary.byDay[1].routeDate, '2026-12-27');

    assert.equal(summary.reconciliation.outstandingSales.length, 2);
    assert.equal(summary.reconciliation.incompleteVisits.length, 1);
    assert.equal(summary.reconciliation.flaggedVisits.length, 1);
    assert.equal(summary.reconciliation.unusualPayments.length, 2);
  });
});

