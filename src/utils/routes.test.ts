import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeAssignedSalesmanUidsByShop,
  computeRouteDistanceM,
  evaluateVisitGpsFlag,
  getIndiaDateString,
  getWeekdayForDateString,
  isRouteScheduledOnDate,
  makeVisitId,
  moveItemInList,
  optimiseRouteOrder,
  summarizeRouteProgress,
} from './routes';
import type { Shop, VisitRecord } from '../types';

function makeShop(id: string, lat: number, lng: number): Shop {
  return {
    id,
    clientId: id,
    shopName: id,
    ownerName: 'Owner',
    phone: '9845000000',
    floorUnit: '',
    street: '',
    area: 'Bengaluru',
    landmark: '',
    town: 'Bengaluru',
    pinCode: '560001',
    lat,
    lng,
    gpsAccuracyM: 10,
    addressStatus: 'manual',
    photoUrl: '',
    status: 'approved',
    createdByUid: 'admin',
    createdByName: 'Admin',
    createdByRole: 'admin',
    approvedByUid: 'admin',
    rejectionReason: '',
    createdAtMs: 0,
    updatedAtMs: 0,
  };
}

test('getIndiaDateString uses Asia/Kolkata UTC+5:30 boundary', () => {
  // 2026-12-27 20:00 UTC is 2026-12-28 01:30 IST
  const utcEvening = Date.UTC(2026, 11, 27, 20, 0, 0);
  assert.equal(getIndiaDateString(utcEvening), '2026-12-28');
  assert.equal(getWeekdayForDateString('2026-12-28'), 1); // Monday
});

test('isRouteScheduledOnDate handles weekly, fortnightly, and monthly repeats', () => {
  const start = '2026-12-07'; // Monday, 1st Monday of Dec 2026

  // Weekly Mon & Thu
  const weekly = { startDate: start, weekdays: [1, 4], repeat: 'weekly' as const };
  assert.equal(isRouteScheduledOnDate(weekly, '2026-12-06'), false); // before start
  assert.equal(isRouteScheduledOnDate(weekly, '2026-12-07'), true);  // Mon week 0
  assert.equal(isRouteScheduledOnDate(weekly, '2026-12-10'), true);  // Thu week 0
  assert.equal(isRouteScheduledOnDate(weekly, '2026-12-14'), true);  // Mon week 1
  assert.equal(isRouteScheduledOnDate(weekly, '2026-12-15'), false); // Tue

  // Fortnightly Mon & Thu
  const fortnightly = { startDate: start, weekdays: [1, 4], repeat: 'fortnightly' as const };
  assert.equal(isRouteScheduledOnDate(fortnightly, '2026-12-07'), true);  // week 0
  assert.equal(isRouteScheduledOnDate(fortnightly, '2026-12-10'), true);  // week 0
  assert.equal(isRouteScheduledOnDate(fortnightly, '2026-12-14'), false); // week 1
  assert.equal(isRouteScheduledOnDate(fortnightly, '2026-12-21'), true);  // week 2

  // Monthly: 1st Monday of each month (Dec 7 -> Jan 4)
  const monthly = { startDate: start, weekdays: [1], repeat: 'monthly' as const };
  assert.equal(isRouteScheduledOnDate(monthly, '2026-12-07'), true);  // 1st Mon Dec
  assert.equal(isRouteScheduledOnDate(monthly, '2026-12-14'), false); // 2nd Mon Dec
  assert.equal(isRouteScheduledOnDate(monthly, '2027-01-04'), true);  // 1st Mon Jan
  assert.equal(isRouteScheduledOnDate(monthly, '2027-01-11'), false); // 2nd Mon Jan
});

test('optimiseRouteOrder uses nearest neighbour straight-line distance', () => {
  const mgRoad = makeShop('mg_road', 12.9756, 77.6066);
  const whitefield = makeShop('whitefield', 12.9698, 77.7500);
  const indiranagar = makeShop('indiranagar', 12.9784, 77.6408);
  const koramangala = makeShop('koramangala', 12.9352, 77.6245);

  const scrambled = [mgRoad, whitefield, indiranagar, koramangala];
  const optimised = optimiseRouteOrder(scrambled);
  assert.deepEqual(optimised, ['mg_road', 'indiranagar', 'koramangala', 'whitefield']);

  const origDist = computeRouteDistanceM(scrambled);
  const optDist = computeRouteDistanceM([mgRoad, indiranagar, koramangala, whitefield]);
  assert.ok(optDist < origDist);

  // Keeping final stop fixed (koramangala stays last)
  const fixedOrder = optimiseRouteOrder([mgRoad, whitefield, indiranagar, koramangala], undefined, true);
  assert.equal(fixedOrder[0], 'mg_road');
  assert.equal(fixedOrder[fixedOrder.length - 1], 'koramangala');
});

test('moveItemInList reorders cleanly without mutating original array', () => {
  const orig = ['a', 'b', 'c'];
  assert.deepEqual(moveItemInList(orig, 2, 0), ['c', 'a', 'b']);
  assert.deepEqual(orig, ['a', 'b', 'c']);
});

test('evaluateVisitGpsFlag flags >100m distance and >20m accuracy', () => {
  assert.deepEqual(evaluateVisitGpsFlag(45, 10, 'checkin'), {
    farFromShop: false,
    poorGps: false,
    flagged: false,
    reasons: [],
  });
  assert.deepEqual(evaluateVisitGpsFlag(150, 12, 'checkin'), {
    farFromShop: true,
    poorGps: false,
    flagged: true,
    reasons: ['far_from_shop'],
  });
  assert.deepEqual(evaluateVisitGpsFlag(20, 35, 'checkout'), {
    farFromShop: false,
    poorGps: true,
    flagged: true,
    reasons: ['checkout_poor_gps'],
  });
  assert.deepEqual(evaluateVisitGpsFlag(250, 50, 'checkin'), {
    farFromShop: true,
    poorGps: true,
    flagged: true,
    reasons: ['far_from_shop', 'poor_gps'],
  });
});

test('computeAssignedSalesmanUidsByShop tracks active assignments and clears removed shops', () => {
  const map = computeAssignedSalesmanUidsByShop(
    [
      { salesmanUid: 's1', shopIds: ['a', 'b'] },
      { salesmanUid: 's2', shopIds: ['b', 'c'] },
      { salesmanUid: 's1', shopIds: ['b'] },
    ],
    ['a', 'b', 'c', 'removed'],
  );
  assert.deepEqual(map, {
    a: ['s1'],
    b: ['s1', 's2'],
    c: ['s2'],
    removed: [],
  });
});

test('makeVisitId produces deterministic valid Firestore IDs', () => {
  const id1 = makeVisitId('route_east', '2026-12-28', 'shop_1');
  const id2 = makeVisitId('route_east', '2026-12-28', 'shop_1');
  const id3 = makeVisitId('route_east', '2026-12-28', 'shop_2');
  assert.equal(id1, id2);
  assert.notEqual(id1, id3);
  assert.match(id1, /^[a-zA-Z0-9_-]{1,64}$/);
});

test('summarizeRouteProgress counts visited, no_sale, skipped, open, pending, and flagged', () => {
  const mk = (status: VisitRecord['status'], flagged = false) => ({ status, flagged } as VisitRecord);
  const s = summarizeRouteProgress(['1', '2', '3', '4', '5'], {
    '1': mk('visited', false),
    '2': mk('no_sale', true),
    '3': mk('skipped', false),
    '4': mk('open', true),
  });
  assert.deepEqual(s, {
    total: 5,
    done: 3,
    visited: 1,
    noSale: 1,
    skipped: 1,
    open: 1,
    pending: 1,
    flagged: 2,
  });
});
