import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeEncodedPolyline,
  fetchRoadRoute,
  formatDurationCompact,
  getRoutingConfig,
  optimiseStopsByRoadMatrix,
  orderIndicesByMatrix,
} from './routing';

const stops = [
  { id: 's1', lat: 12.9716, lng: 77.5946 },
  { id: 's2', lat: 12.9784, lng: 77.6408 },
  { id: 's3', lat: 12.9352, lng: 77.6245 },
];

test('getRoutingConfig defaults to none and never uses hardcoded public demo endpoints', () => {
  assert.deepEqual(getRoutingConfig({ valhallaUrl: '', osrmUrl: '' }), {
    provider: 'none',
    baseUrl: '',
  });
  assert.deepEqual(getRoutingConfig({ valhallaUrl: 'https://valhalla.internal/', osrmUrl: '' }), {
    provider: 'valhalla',
    baseUrl: 'https://valhalla.internal',
  });
  assert.deepEqual(getRoutingConfig({ valhallaUrl: '', osrmUrl: 'https://osrm.internal///' }), {
    provider: 'osrm',
    baseUrl: 'https://osrm.internal',
  });
});

test('decodeEncodedPolyline decodes Valhalla precision-6 shape to [lng, lat]', () => {
  // Known precision-6 encoding of two points around Bengaluru
  const encode = (coords: [number, number][], precision = 6): string => {
    const factor = Math.pow(10, precision);
    let prevLat = 0;
    let prevLng = 0;
    let out = '';
    const encVal = (v: number) => {
      let n = v < 0 ? ~(v << 1) : v << 1;
      while (n >= 0x20) {
        out += String.fromCharCode((0x20 | (n & 0x1f)) + 63);
        n >>= 5;
      }
      out += String.fromCharCode(n + 63);
    };
    for (const [lat, lng] of coords) {
      const ilat = Math.round(lat * factor);
      const ilng = Math.round(lng * factor);
      encVal(ilat - prevLat);
      encVal(ilng - prevLng);
      prevLat = ilat;
      prevLng = ilng;
    }
    return out;
  };
  const encoded = encode([
    [12.9716, 77.5946],
    [12.9756, 77.6066],
  ]);
  assert.deepEqual(decodeEncodedPolyline(encoded, 6), [
    [77.5946, 12.9716],
    [77.6066, 12.9756],
  ]);
});

test('orderIndicesByMatrix keeps start fixed and respects keepLastFixed', () => {
  // 0->2 is shorter than 0->1, and 0->3 is even shorter
  const matrix = [
    [0, 5000, 2000, 1000],
    [5000, 0, 1500, 4000],
    [2000, 1500, 0, 3000],
    [1000, 4000, 3000, 0],
  ];
  const freeEnd = orderIndicesByMatrix(matrix, false);
  assert.deepEqual(freeEnd.order, [0, 3, 2, 1]);
  assert.equal(freeEnd.totalCost, 1000 + 3000 + 1500);

  const fixedEnd = orderIndicesByMatrix(matrix, true);
  assert.deepEqual(fixedEnd.order, [0, 2, 1, 3]);
  assert.equal(fixedEnd.totalCost, 2000 + 1500 + 4000);
});

test('fetchRoadRoute returns not_configured when no server is set and parses OSRM/Valhalla', async () => {
  const unconf = await fetchRoadRoute(stops, { provider: 'none', baseUrl: '' });
  assert.equal(unconf.ok, false);
  if (!unconf.ok) assert.equal(unconf.reason, 'not_configured');

  const osrmFetch = (async () =>
    new Response(
      JSON.stringify({
        code: 'Ok',
        routes: [
          {
            distance: 8420,
            duration: 1260,
            geometry: {
              coordinates: [
                [77.5946, 12.9716],
                [77.61, 12.96],
                [77.6408, 12.9784],
              ],
            },
          },
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const okRes = await fetchRoadRoute(stops, { provider: 'osrm', baseUrl: 'https://osrm.local' }, osrmFetch);
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.data.provider, 'osrm');
    assert.equal(okRes.data.distanceM, 8420);
    assert.equal(okRes.data.durationSec, 1260);
    assert.equal(okRes.data.geometry.length, 3);
  }
});

test('optimiseStopsByRoadMatrix handles not_configured, service failure, and OSRM table', async () => {
  const unconf = await optimiseStopsByRoadMatrix(stops, false, { provider: 'none', baseUrl: '' });
  assert.equal(unconf.ok, false);
  if (!unconf.ok) assert.equal(unconf.reason, 'not_configured');

  const failFetch = (async () => new Response('down', { status: 503 })) as typeof fetch;
  const failRes = await optimiseStopsByRoadMatrix(
    stops,
    false,
    { provider: 'osrm', baseUrl: 'https://osrm.local' },
    failFetch,
  );
  assert.equal(failRes.ok, false);
  if (!failRes.ok) assert.equal(failRes.reason, 'service_error');

  const tableFetch = (async () =>
    new Response(
      JSON.stringify({
        code: 'Ok',
        distances: [
          [0, 6000, 3000],
          [6000, 0, 2500],
          [3000, 2500, 0],
        ],
        durations: [
          [0, 900, 480],
          [900, 0, 420],
          [480, 420, 0],
        ],
      }),
      { status: 200 },
    )) as typeof fetch;

  const ok = await optimiseStopsByRoadMatrix(
    stops,
    false,
    { provider: 'osrm', baseUrl: 'https://osrm.local' },
    tableFetch,
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.deepEqual(ok.data.orderedShopIds, ['s1', 's3', 's2']);
    assert.equal(ok.data.distanceM, 5500);
    assert.equal(ok.data.durationSec, 900);
  }
});

test('formatDurationCompact renders minutes and hours cleanly', () => {
  assert.equal(formatDurationCompact(0), '—');
  assert.equal(formatDurationCompact(900), '15 min');
  assert.equal(formatDurationCompact(3600), '1h');
  assert.equal(formatDurationCompact(5400), '1h 30m');
});
