import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SaleEntry, VisitRecord } from '../types';
import { fetchAllCursorPages, mergeRecordsById } from './pagination';
import {
  buildDailyCloseoutSummary,
  buildSheetRows,
  computeSheetTotals,
  fromPaise,
  toPaise,
} from './sales';

function makeVisit(index: number): VisitRecord {
  const padded = String(index).padStart(4, '0');
  const day = String((index % 5) + 1).padStart(2, '0');
  const salesmanIdx = index % 3;
  const routeIdx = index % 4;
  const statuses: VisitRecord['status'][] = ['visited', 'no_sale', 'skipped', 'open'];
  const status = statuses[index % statuses.length];
  return {
    id: `v_${padded}`,
    routeId: `route_${routeIdx}`,
    routeName: `Route ${routeIdx}`,
    routeDate: `2026-12-${day}`,
    shopId: `shop_${index % 40}`,
    shopName: `Shop ${index % 40}`,
    shopOwnerName: `Owner ${index % 40}`,
    shopArea: 'Bengaluru',
    shopLat: 12.97,
    shopLng: 77.59,
    sequenceNumber: (index % 20) + 1,
    salesmanUid: `salesman_${salesmanIdx}`,
    salesmanName: `Salesman ${salesmanIdx}`,
    status,
    checkInAtMs: status === 'skipped' ? null : 1000 + index,
    checkInLat: status === 'skipped' ? null : 12.97,
    checkInLng: status === 'skipped' ? null : 77.59,
    checkInAccuracyM: status === 'skipped' ? null : 10,
    checkInDistanceM: status === 'skipped' ? null : 15,
    checkOutAtMs: status === 'visited' || status === 'no_sale' ? 2000 + index : null,
    checkOutLat: status === 'visited' || status === 'no_sale' ? 12.97 : null,
    checkOutLng: status === 'visited' || status === 'no_sale' ? 77.59 : null,
    checkOutAccuracyM: status === 'visited' || status === 'no_sale' ? 10 : null,
    checkOutDistanceM: status === 'visited' || status === 'no_sale' ? 15 : null,
    flagged: index % 17 === 0,
    flagReasons: index % 17 === 0 ? ['poor_gps'] : [],
    flagReasonText: index % 17 === 0 ? 'Low GPS' : '',
    skipReason: status === 'skipped' ? 'Closed' : '',
    noSaleReason: status === 'no_sale' ? 'No stock needed' : '',
    remark: '',
    createdAtMs: 1000 + index,
    updatedAtMs: 2000 + index,
  };
}

function makeSale(index: number, visit: VisitRecord): SaleEntry {
  const saleAmount = fromPaise(10005 + (index % 97) * 135); // realistic decimals with paise
  const cashAmount = fromPaise(Math.floor(toPaise(saleAmount) * 0.4));
  const upiAmount = fromPaise(Math.floor(toPaise(saleAmount) * 0.35));
  const balanceAmount = fromPaise(toPaise(saleAmount) - toPaise(cashAmount) - toPaise(upiAmount));
  return {
    id: visit.id,
    visitId: visit.id,
    routeId: visit.routeId,
    routeName: visit.routeName,
    routeDate: visit.routeDate,
    shopId: visit.shopId,
    shopName: visit.shopName,
    shopArea: visit.shopArea,
    salesmanUid: visit.salesmanUid,
    salesmanName: visit.salesmanName,
    product: `SKU ${index % 12}`,
    quantity: (index % 5) + 1,
    saleAmount,
    cashAmount,
    upiAmount,
    balanceAmount,
    remark: '',
    extraRemark: '',
    createdAtMs: 2500 + index,
    updatedAtMs: 3000 + index,
  };
}

describe('cursor pagination for visits (>300) and saleEntries (>500)', () => {
  it('loads all 350 visits and 550 sale entries across pages with exact paise totals and zero duplicates', async () => {
    const allVisits = Array.from({ length: 550 }, (_, i) => makeVisit(i + 1));
    // First 350 visits only test verifies >300 visits; full 550 verifies >500 sales too!
    const visitsSubset = allVisits.slice(0, 350);
    const allSales = allVisits.map((v, i) => makeSale(i + 1, v));

    const expectedSalePaise = allSales.reduce((acc, s) => acc + toPaise(s.saleAmount), 0);
    const expectedCashPaise = allSales.reduce((acc, s) => acc + toPaise(s.cashAmount), 0);
    const expectedUpiPaise = allSales.reduce((acc, s) => acc + toPaise(s.upiAmount), 0);
    const expectedBalancePaise = allSales.reduce((acc, s) => acc + toPaise(s.balanceAmount), 0);

    const visitsPageResult = await fetchAllCursorPages<VisitRecord, string>({
      pageSize: 100,
      fetchPage: async (cursor, pageSize) => {
        const startIdx = cursor ? visitsSubset.findIndex((v) => v.id === cursor) + 1 : 0;
        const slice = visitsSubset.slice(startIdx, startIdx + pageSize);
        return {
          items: slice,
          lastCursor: slice.length > 0 ? slice[slice.length - 1].id : null,
          hasMore: startIdx + slice.length < visitsSubset.length,
        };
      },
    });
    assert.equal(visitsPageResult.items.length, 350);
    assert.equal(visitsPageResult.pagesFetched, 4);
    assert.equal(visitsPageResult.truncated, false);

    // Full 550 visits + 550 sales with intentionally overlapping cursor page to prove dedupe
    const fullVisitsRes = await fetchAllCursorPages<VisitRecord, number>({
      pageSize: 120,
      fetchPage: async (cursor, pageSize) => {
        const startIdx = cursor === null ? 0 : Math.max(0, cursor - 2); // deliberate 2-doc overlap
        const slice = allVisits.slice(startIdx, startIdx + pageSize);
        const nextCursor = startIdx + slice.length;
        return {
          items: slice,
          lastCursor: slice.length > 0 ? nextCursor : null,
          hasMore: nextCursor < allVisits.length,
        };
      },
    });
    const fullSalesRes = await fetchAllCursorPages<SaleEntry, number>({
      pageSize: 120,
      fetchPage: async (cursor, pageSize) => {
        const startIdx = cursor === null ? 0 : cursor;
        const slice = allSales.slice(startIdx, startIdx + pageSize);
        const nextCursor = startIdx + slice.length;
        return {
          items: slice,
          lastCursor: slice.length > 0 ? nextCursor : null,
          hasMore: nextCursor < allSales.length,
        };
      },
    });

    assert.equal(fullVisitsRes.items.length, 550);
    assert.equal(fullSalesRes.items.length, 550);
    assert.equal(fullSalesRes.truncated, false);

    const salesByVisitId: Record<string, SaleEntry> = {};
    for (const s of fullSalesRes.items) salesByVisitId[s.visitId] = s;

    const rows = buildSheetRows(fullVisitsRes.items, salesByVisitId);
    assert.equal(rows.length, 550);

    const sheetTotals = computeSheetTotals(rows);
    const closeout = buildDailyCloseoutSummary(rows);

    assert.equal(toPaise(sheetTotals.saleAmount), expectedSalePaise);
    assert.equal(toPaise(sheetTotals.cashAmount), expectedCashPaise);
    assert.equal(toPaise(sheetTotals.upiAmount), expectedUpiPaise);
    assert.equal(toPaise(sheetTotals.balanceAmount), expectedBalancePaise);
    assert.equal(toPaise(closeout.totalSale), expectedSalePaise);
    assert.equal(toPaise(closeout.totalCash), expectedCashPaise);
    assert.equal(toPaise(closeout.totalUpi), expectedUpiPaise);
    assert.equal(toPaise(closeout.totalBalance), expectedBalancePaise);

    // Filtered salesman subset must reconcile exactly
    const s1Rows = rows.filter((r) => r.salesmanUid === 'salesman_1');
    const s1ExpectedPaise = allSales
      .filter((s) => s.salesmanUid === 'salesman_1')
      .reduce((acc, s) => acc + toPaise(s.saleAmount), 0);
    assert.equal(toPaise(computeSheetTotals(s1Rows).saleAmount), s1ExpectedPaise);

    // Legacy record missing routeDate still retained via documentId pagination
    const legacyRows = buildSheetRows(
      [{ ...makeVisit(999), routeDate: '' }],
      {},
    );
    assert.equal(legacyRows.length, 1);
  });

  it('flags truncated=true when maxPages safety limit is reached', async () => {
    const items = Array.from({ length: 25 }, (_, i) => makeVisit(i + 1));
    const res = await fetchAllCursorPages<VisitRecord, number>({
      pageSize: 5,
      maxPages: 2,
      fetchPage: async (cursor, pageSize) => {
        const start = cursor ?? 0;
        const slice = items.slice(start, start + pageSize);
        return {
          items: slice,
          lastCursor: start + slice.length,
          hasMore: start + slice.length < items.length,
        };
      },
    });
    assert.equal(res.truncated, true);
    assert.equal(res.items.length, 10);
    assert.equal(res.pagesFetched, 2);
  });

  it('guards against stuck cursors without looping infinitely', async () => {
    const one = makeVisit(1);
    const res = await fetchAllCursorPages<VisitRecord, string>({
      pageSize: 1,
      maxPages: 5,
      fetchPage: async () => ({
        items: [one],
        lastCursor: 'same_cursor',
        hasMore: true,
      }),
    });
    assert.equal(res.truncated, true);
    assert.equal(res.pagesFetched, 2);
    assert.equal(res.items.length, 1);
  });

  it('merges paginated records with newer live listener deltas by id', () => {
    const older = makeVisit(1);
    older.updatedAtMs = 1000;
    older.remark = 'Old';

    const unchanged = makeVisit(2);
    unchanged.updatedAtMs = 1500;

    const liveUpdate = makeVisit(1);
    liveUpdate.updatedAtMs = 5000;
    liveUpdate.remark = 'Fresh live update';

    const liveBrandNew = makeVisit(3);
    liveBrandNew.updatedAtMs = 6000;

    const merged = mergeRecordsById([older, unchanged], [liveUpdate, liveBrandNew]);
    assert.equal(merged.length, 3);
    assert.equal(merged[0].id, 'v_0003');
    const updatedOne = merged.find((v) => v.id === 'v_0001')!;
    assert.equal(updatedOne.remark, 'Fresh live update');
  });
});
