import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPhotonConfigured,
  parsePhotonResponse,
  searchLocalShopsAndTiles,
  searchPhotonPlaces,
} from './geocoding';
import type { Shop } from '../types';

const sampleShop: Shop = {
  id: 'sh1',
  clientId: 'sh1',
  shopName: 'Lakshmi Provisions',
  ownerName: 'Ramesh',
  phone: '9845011122',
  floorUnit: '',
  street: '80 Feet Road',
  area: 'Indiranagar',
  landmark: '',
  town: 'Bengaluru',
  pinCode: '560038',
  lat: 12.9784,
  lng: 77.6408,
  gpsAccuracyM: 8,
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

test('isPhotonConfigured detects empty vs configured URL', () => {
  assert.equal(isPhotonConfigured(''), false);
  assert.equal(isPhotonConfigured('   '), false);
  assert.equal(isPhotonConfigured('https://photon.internal'), true);
});

test('searchLocalShopsAndTiles finds shops and loaded OpenFreeMap tile features with zero network calls', () => {
  const tiles = [
    { sourceLayer: 'transportation_name' as const, name: '100 Feet Road', featureClass: 'primary', lat: 12.975, lng: 77.641 },
    { sourceLayer: 'place' as const, name: 'Yelahanka', featureClass: 'suburb', lat: 13.1007, lng: 77.5963 },
    { sourceLayer: 'poi' as const, name: 'Hebbal Flyover Park', featureClass: 'park', lat: 13.0358, lng: 77.597 },
  ];

  const shopHits = searchLocalShopsAndTiles('lakshmi', [sampleShop], tiles);
  assert.equal(shopHits.length, 1);
  assert.equal(shopHits[0].source, 'shop');
  assert.equal(shopHits[0].shopId, 'sh1');

  const placeHits = searchLocalShopsAndTiles('yelahanka', [sampleShop], tiles);
  assert.equal(placeHits.length, 1);
  assert.equal(placeHits[0].source, 'map_tile');
  assert.equal(placeHits[0].label, 'Yelahanka');

  assert.deepEqual(searchLocalShopsAndTiles('a', [sampleShop], tiles), []);
});

test('parsePhotonResponse parses valid GeoJSON features and skips invalid entries', () => {
  const parsed = parsePhotonResponse({
    features: [
      {
        geometry: { coordinates: [77.5946, 12.9716] },
        properties: { osm_type: 'N', osm_id: 42, name: 'MG Road', city: 'Bengaluru', postcode: '560001' },
      },
      {
        geometry: { coordinates: [999, 12.9] },
        properties: { name: 'Bad Coords' },
      },
    ],
  });
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].source, 'photon');
  assert.equal(parsed[0].label, 'MG Road');
  assert.equal(parsed[0].lat, 12.9716);
  assert.equal(parsed[0].lng, 77.5946);
});

test('searchPhotonPlaces biases query around Bengaluru center (12.9716, 77.5946)', async () => {
  let calledUrl = '';
  const mockFetch = (async (input: string | URL | Request) => {
    calledUrl = String(input);
    return new Response(
      JSON.stringify({
        features: [
          {
            geometry: { coordinates: [77.674, 12.912] },
            properties: { osm_type: 'W', osm_id: 7, name: 'Sarjapur Road', city: 'Bengaluru' },
          },
        ],
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const hits = await searchPhotonPlaces('Sarjapur', {
    baseUrl: 'https://photon.internal',
    fetchImpl: mockFetch,
  });
  assert.equal(hits.length, 1);
  assert.match(calledUrl, /https:\/\/photon\.internal\/api\?q=Sarjapur/);
  assert.match(calledUrl, /lat=12\.9716/);
  assert.match(calledUrl, /lon=77\.5946/);
});
