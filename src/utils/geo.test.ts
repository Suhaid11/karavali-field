import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildNavigationLink,
  createCirclePolygonCoordinates,
  detectNavPlatform,
  findNearbyDuplicates,
  formatDistance,
  formatShopAddress,
  haversineDistanceM,
  isWithinBengaluru,
  needsGpsRetry,
  normalizePhone,
  pickNearestStreetAndArea,
} from './geo';
import type { Shop } from '../types';

const baseShop: Shop = {
  id: 'shop_1',
  clientId: 'client_1',
  shopName: 'Sri Lakshmi Super Mart',
  ownerName: 'Manjunath Gowda',
  phone: '9845123401',
  floorUnit: 'Ground Floor, Shop 2',
  street: 'ITPL Main Road',
  area: 'Whitefield',
  landmark: 'Near Hope Farm Signal',
  town: 'Bengaluru',
  pinCode: '560066',
  lat: 12.9854,
  lng: 77.7524,
  gpsAccuracyM: 12,
  addressStatus: 'manual',
  photoUrl: '',
  status: 'approved',
  createdByUid: 'u1',
  createdByName: 'Admin',
  createdByRole: 'admin',
  approvedByUid: 'u1',
  rejectionReason: '',
  createdAtMs: 1,
  updatedAtMs: 1,
};

test('haversineDistanceM calculates Bengaluru distances accurately', () => {
  assert.equal(haversineDistanceM(12.9716, 77.5946, 12.9716, 77.5946), 0);
  const dist = haversineDistanceM(12.9716, 77.5946, 12.9854, 77.7524);
  assert.ok(dist > 16000 && dist < 18500, `Expected ~17km, got ${dist}m`);
});

test('needsGpsRetry flags accuracy worse than 20 metres', () => {
  assert.equal(needsGpsRetry(8), false);
  assert.equal(needsGpsRetry(20), false);
  assert.equal(needsGpsRetry(21), true);
  assert.equal(needsGpsRetry(55), true);
  assert.equal(needsGpsRetry(0), true);
});

test('isWithinBengaluru accepts greater Bengaluru areas and flags outside pins', () => {
  assert.equal(isWithinBengaluru(12.9854, 77.7524), true);
  assert.equal(isWithinBengaluru(12.8452, 77.6602), true);
  assert.equal(isWithinBengaluru(13.1007, 77.5963), true);
  assert.equal(isWithinBengaluru(12.9081, 77.4848), true);
  assert.equal(isWithinBengaluru(12.9121, 77.6752), true);
  assert.equal(isWithinBengaluru(13.3409, 74.7519), false);
  assert.equal(isWithinBengaluru(0, 0), false);
});

test('normalizePhone strips +91 and leading 0 cleanly', () => {
  assert.equal(normalizePhone('+91 98451 23401'), '9845123401');
  assert.equal(normalizePhone('09845123401'), '9845123401');
  assert.equal(normalizePhone('98451-23401'), '9845123401');
});

test('findNearbyDuplicates flags close distance, same phone, and similar names', () => {
  const veryClose = findNearbyDuplicates(
    { shopName: 'Other Mart', phone: '9999988888', lat: 12.9857, lng: 77.7525 },
    [baseShop],
  );
  assert.equal(veryClose.length, 1);
  assert.equal(veryClose[0].severity, 'high');
  assert.ok(veryClose[0].reasons.includes('nearby'));

  const samePhoneNoCoords = findNearbyDuplicates(
    { shopName: 'Fresh Corner', phone: '+91 9845123401', lat: 0, lng: 0 },
    [baseShop],
  );
  assert.equal(samePhoneNoCoords.length, 1);
  assert.equal(samePhoneNoCoords[0].distanceM, -1);

  const ignoredSelf = findNearbyDuplicates(
    { id: 'shop_1', shopName: 'Sri Lakshmi Super Mart', phone: '9845123401', lat: 12.9854, lng: 77.7524 },
    [baseShop],
  );
  assert.equal(ignoredSelf.length, 0);
});

test('formatDistance, formatShopAddress, and native navigation links work across platforms', () => {
  assert.equal(formatDistance(85), '85 m');
  assert.equal(formatDistance(1450), '1.45 km');
  assert.equal(
    formatShopAddress({
      floorUnit: 'Ground Floor, Shop 2',
      street: 'ITPL Main Road',
      area: 'Whitefield',
      landmark: 'Hope Farm Signal',
      town: 'Bengaluru',
      pinCode: '560066',
    }),
    'Ground Floor, Shop 2, ITPL Main Road, Whitefield, Near Hope Farm Signal, Bengaluru - 560066',
  );

  assert.equal(detectNavPlatform('Mozilla/5.0 (Linux; Android 14; Pixel 8)'), 'android');
  assert.equal(detectNavPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X)'), 'ios');
  assert.equal(detectNavPlatform('Mozilla/5.0 (X11; Linux x86_64)'), 'desktop');

  const androidUrl = buildNavigationLink(12.9854, 77.7524, 'Lakshmi Mart', 'android');
  assert.ok(androidUrl.startsWith('geo:12.985400,77.752400?q='));

  const iosUrl = buildNavigationLink(12.9854, 77.7524, 'Lakshmi Mart', 'ios');
  assert.ok(iosUrl.startsWith('https://maps.apple.com/?'));

  const desktopUrl = buildNavigationLink(12.9854, 77.7524, 'Lakshmi Mart', 'desktop');
  assert.ok(desktopUrl.startsWith('https://www.openstreetmap.org/?mlat='));
});

test('createCirclePolygonCoordinates generates a closed geodesic ring', () => {
  const ring = createCirclePolygonCoordinates(12.9716, 77.5946, 25, 32);
  assert.equal(ring.length, 33);
  assert.deepEqual(ring[0], ring[ring.length - 1]);
  const distM = haversineDistanceM(12.9716, 77.5946, ring[0][1], ring[0][0]);
  assert.ok(distM >= 22 && distM <= 28, `Expected ~25m radius, got ${distM}m`);
});

test('pickNearestStreetAndArea extracts nearest road and local area from OpenFreeMap tiles', () => {
  const result = pickNearestStreetAndArea(
    [
      { sourceLayer: 'transportation_name', name: 'MG Road', lat: 12.9756, lng: 77.6066 },
      { sourceLayer: 'transportation_name', name: 'Residency Road', lat: 12.9715, lng: 77.5952 },
      { sourceLayer: 'place', name: 'India', featureClass: 'country', lat: 12.9716, lng: 77.5946 },
      { sourceLayer: 'place', name: 'Shanthala Nagar', featureClass: 'neighbourhood', lat: 12.9708, lng: 77.596 },
      { sourceLayer: 'place', name: 'Bengaluru', featureClass: 'city', lat: 12.9716, lng: 77.5946 },
    ],
    12.9716,
    77.5946,
  );
  assert.equal(result.street, 'Residency Road');
  assert.equal(result.area, 'Shanthala Nagar');
});
