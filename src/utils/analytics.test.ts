import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildFieldAnalytics,
  computePeriodDelta,
  getPreviousEquivalentPeriod,
  resolveDatePreset,
} from './analytics';
import { buildDailyCloseoutSummary, toPaise, type SheetRow } from './sales';

test('resolveDatePreset handles IST month rollover cleanly', () => {
  // 2027-01-01 00:30 IST = 2026-12-31 19:00 UTC
  const jan1IstMs = Date.parse('2026-12-31T19:00:00Z');
  const today = resolveDatePreset('today', jan1IstMs);
  assert.equal(today.fromDate, '2027-01-01');
  assert.equal(today.toDate, '2027-01-01');

  const prevMonth = resolveDatePreset('prev_month', jan1IstMs);
  assert.equal(prevMonth.fromDate, '2026-12-01');
  assert.equal(prevMonth.toDate, '2026-12-31');

  const eq = getPreviousEquivalentPeriod('2026-12-22', '2026-12-28');
  assert.equal(eq.fromDate, '2026-12-15');
  assert.equal(eq.toDate, '2026-12-21');
});

test('computePeriodDelta avoids Infinity/NaN when previous period is zero', () => {
  const zeroBase = computePeriodDelta(50000, 0);
  assert.equal(zeroBase.diffPaise, 50000);
  assert.equal(zeroBase.deltaPct, null);

  const growth = computePeriodDelta(150000, 100000);
  assert.equal(growth.diffPaise, 50000);
  assert.equal(growth.deltaPct, 50);
});

test('buildFieldAnalytics reconciles to the exact paise with DailyCloseoutSummary', () => {
  const rows = [
    {
      visitId: 'v1', routeId: 'r1', routeDate: '2026-12-27',
      salesmanUid: 's1', salesmanName: 'Arjun Gowda', routeName: 'East Beat',
      shopId: 'sh1', shopName: 'Sri Lakshmi', area: 'Whitefield',
      checkInIst: '10:00', checkOutIst: '10:15', status: 'visited',
      product: 'Sunflower Oil', quantity: 4,
      saleAmount: 4800.5, cashAmount: 2000, upiAmount: 1800.5, balanceAmount: 1000,
      remarks: '', flagged: false, flagText: '', mapLink: '',
    },
    {
      visitId: 'v2', routeId: 'r1', routeDate: '2026-12-28',
      salesmanUid: 's1', salesmanName: 'Arjun Gowda', routeName: 'East Beat',
      shopId: 'sh2', shopName: 'Neeladri Store', area: 'E-City',
      checkInIst: '11:00', checkOutIst: '11:20', status: 'visited',
      product: 'Rice Bag', quantity: 2,
      saleAmount: 3200, cashAmount: 1200, upiAmount: 2000, balanceAmount: 0,
      remarks: '', flagged: true, flagText: 'Far from shop', mapLink: '',
    },
    {
      visitId: 'v3', routeId: 'r1', routeDate: '2026-12-26',
      salesmanUid: 's1', salesmanName: 'Arjun Gowda', routeName: 'East Beat',
      shopId: 'sh1', shopName: 'Sri Lakshmi', area: 'Whitefield',
      checkInIst: '09:30', checkOutIst: '09:45', status: 'visited',
      product: 'Sunflower Oil', quantity: 2,
      saleAmount: 2400, cashAmount: 1000, upiAmount: 1400, balanceAmount: 0,
      remarks: '', flagged: false, flagText: '', mapLink: '',
    },
  ] as unknown as SheetRow[];

  const analytics = buildFieldAnalytics(rows, { fromDate: '2026-12-27', toDate: '2026-12-28' });
  const closeout = buildDailyCloseoutSummary(rows.filter((r) => r.routeDate >= '2026-12-27'));

  assert.equal(analytics.reconciledWithCloseout, true);
  assert.equal(analytics.totalSalePaise, toPaise(closeout.totalSale));
  assert.equal(analytics.totalCashPaise, toPaise(closeout.totalCash));
  assert.equal(analytics.totalUpiPaise, toPaise(closeout.totalUpi));
  assert.equal(analytics.totalBalancePaise, toPaise(closeout.totalBalance));
  assert.equal(analytics.topProducts[0].product, 'Sunflower Oil');
  assert.equal(analytics.saleDelta.deltaPct !== null, true);
});
