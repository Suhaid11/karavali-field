import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSafePhotoUrl,
  isShopPhotoRef,
  makeShopPhotoRef,
  sanitizeShopDraftForSave,
  validateShopDraft,
} from './validation';
import type { ShopDraft } from '../types';

const validDraft: ShopDraft = {
  clientId: 'shop_abc123',
  shopName: 'Whitefield Provision Mart',
  ownerName: 'Manjunath Gowda',
  phone: '9845012345',
  floorUnit: 'Shop 4, Ground Floor',
  street: 'ITPL Main Road',
  area: 'Whitefield',
  landmark: 'Opposite Metro Pillar 112',
  town: 'Bengaluru',
  pinCode: '560066',
  lat: 12.9854,
  lng: 77.7524,
  gpsAccuracyM: 14,
  addressStatus: 'manual',
  photoUrl: 'firestore:shopPhotos/shop_abc123',
};

test('validateShopDraft accepts valid Bengaluru shop entry', () => {
  assert.deepEqual(validateShopDraft(validDraft), {});
});

test('validateShopDraft accepts minimal mobile shop entry (only name, pin, and route)', () => {
  assert.deepEqual(
    validateShopDraft(
      {
        ...validDraft,
        ownerName: '',
        phone: '',
        street: '',
        area: '',
        pinCode: '',
        routeId: 'route_1',
      },
      { requireRoute: true },
    ),
    {},
  );
});

test('validateShopDraft catches missing name, short owner, invalid phone, bad PIN, missing GPS, and missing route', () => {
  const errors = validateShopDraft(
    {
      ...validDraft,
      shopName: 'A',
      ownerName: 'X',
      phone: '12345',
      pinCode: '5600',
      lat: 0,
      lng: 0,
      routeId: '',
    },
    { requireRoute: true },
  );
  assert.equal(errors.shopName, 'required_shop_name');
  assert.equal(errors.ownerName, 'required_owner_name');
  assert.equal(errors.phone, 'invalid_phone');
  assert.equal(errors.pinCode, 'invalid_pin');
  assert.equal(errors.location, 'required_location');
  assert.equal(errors.routeId, 'required_route');
});

test('sanitizeShopDraftForSave trims and bounds floorUnit, landmark, and coords cleanly', () => {
  const sanitized = sanitizeShopDraftForSave({
    ...validDraft,
    shopName: '  Whitefield Provision Mart  ',
    floorUnit: `  ${'A'.repeat(100)}  `,
    landmark: `  ${'B'.repeat(160)}  `,
    pinCode: '560-066',
    lat: 12.9854123456,
    lng: 77.7524987654,
  });
  assert.equal(sanitized.shopName, 'Whitefield Provision Mart');
  assert.equal(sanitized.floorUnit.length, 80);
  assert.equal(sanitized.landmark.length, 140);
  assert.equal(sanitized.pinCode, '560066');
  assert.equal(sanitized.lat, 12.985412);
  assert.equal(sanitized.lng, 77.752499);
});

test('isSafePhotoUrl rejects removed /api/photos paths, javascript, and unknown schemes', () => {
  assert.equal(isSafePhotoUrl('/api/photos/1234.jpg'), false);
  assert.equal(isSafePhotoUrl('data:image/jpeg;base64,abc'), true);
  assert.equal(isSafePhotoUrl('data:image/png;base64,abc'), true);
  assert.equal(isSafePhotoUrl('https://example.com/photo.jpg'), true);
  assert.equal(isSafePhotoUrl('javascript:alert(1)'), false);
  assert.equal(isSafePhotoUrl('data:text/html,<script>'), false);
});

test('makeShopPhotoRef and isShopPhotoRef round-trip Firestore photo references', () => {
  const ref = makeShopPhotoRef('shop_123');
  assert.equal(ref, 'firestore:shopPhotos/shop_123');
  assert.equal(isShopPhotoRef(ref), true);
  assert.equal(isShopPhotoRef('data:image/jpeg;base64,abc'), false);
  assert.equal(isShopPhotoRef(''), false);
});
