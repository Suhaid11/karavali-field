import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildGoogleMapsDirectionsUrl,
  extractCoordinates,
  fromFirestoreGeoPoint,
  fromGeoJsonPosition,
  LOCATION_UNAVAILABLE_MESSAGE,
  tryBuildGoogleMapsDirectionsUrl,
  validateCoordinates,
} from './googleMapsNavigation.ts';

// Representative Udupi / Manipal coastal Karnataka coordinates (WGS84)
const UDUPI_LAT = 13.3409;
const UDUPI_LNG = 74.7421;
const MANIPAL_LAT = 13.3525;
const MANIPAL_LNG = 74.7928;

test('buildGoogleMapsDirectionsUrl produces official free Google Maps URL with exact precision and zero API key or origin', () => {
  const url = buildGoogleMapsDirectionsUrl({ latitude: UDUPI_LAT, longitude: UDUPI_LNG });

  assert.equal(
    url,
    `https://www.google.com/maps/dir/?api=1&destination=${UDUPI_LAT},${UDUPI_LNG}&travelmode=driving&dir_action=navigate`,
  );

  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://www.google.com');
  assert.equal(parsed.pathname, '/maps/dir/');
  assert.equal(parsed.searchParams.get('api'), '1');
  assert.equal(parsed.searchParams.get('destination'), `${UDUPI_LAT},${UDUPI_LNG}`);
  assert.equal(parsed.searchParams.get('travelmode'), 'driving');
  assert.equal(parsed.searchParams.get('dir_action'), 'navigate');
  assert.equal(parsed.searchParams.has('origin'), false, 'origin must be omitted so Google Maps uses device GPS');
  assert.equal(parsed.searchParams.has('key'), false, 'zero Google API keys permitted');
  assert.equal(parsed.searchParams.has('apiKey'), false, 'zero Google API keys permitted');
});

test('buildGoogleMapsDirectionsUrl supports valid travelMode overrides without corrupting destination', () => {
  const twoWheelerUrl = buildGoogleMapsDirectionsUrl(
    { latitude: MANIPAL_LAT, longitude: MANIPAL_LNG },
    { travelMode: 'two-wheeler' },
  );
  const parsed = new URL(twoWheelerUrl);
  assert.equal(parsed.searchParams.get('destination'), `${MANIPAL_LAT},${MANIPAL_LNG}`);
  assert.equal(parsed.searchParams.get('travelmode'), 'two-wheeler');
  assert.equal(parsed.searchParams.get('dir_action'), 'navigate');
});

test('fromGeoJsonPosition converts [longitude, latitude] cleanly to { latitude, longitude } without mutating input', () => {
  const geoJsonPosition = Object.freeze([UDUPI_LNG, UDUPI_LAT]);
  const coords = fromGeoJsonPosition(geoJsonPosition);

  assert.deepEqual(coords, { latitude: UDUPI_LAT, longitude: UDUPI_LNG });
  assert.equal(geoJsonPosition[0], UDUPI_LNG);
  assert.equal(geoJsonPosition[1], UDUPI_LAT);

  const url = buildGoogleMapsDirectionsUrl(coords);
  assert.equal(
    url,
    `https://www.google.com/maps/dir/?api=1&destination=${UDUPI_LAT},${UDUPI_LNG}&travelmode=driving&dir_action=navigate`,
  );
});

test('fromFirestoreGeoPoint and extractCoordinates support { lat, lng }, Firestore GeoPoint, and GeoJSON Point', () => {
  const fromGeoPoint = fromFirestoreGeoPoint({ latitude: MANIPAL_LAT, longitude: MANIPAL_LNG });
  assert.deepEqual(fromGeoPoint, { latitude: MANIPAL_LAT, longitude: MANIPAL_LNG });

  const fromShopLatLng = extractCoordinates({ lat: UDUPI_LAT, lng: UDUPI_LNG });
  assert.deepEqual(fromShopLatLng, { latitude: UDUPI_LAT, longitude: UDUPI_LNG });

  const fromGeoJsonPoint = extractCoordinates({
    type: 'Point',
    coordinates: [MANIPAL_LNG, MANIPAL_LAT],
  });
  assert.deepEqual(fromGeoJsonPoint, { latitude: MANIPAL_LAT, longitude: MANIPAL_LNG });
});

test('validateCoordinates and tryBuildGoogleMapsDirectionsUrl reject invalid latitude, invalid longitude, missing coords, and (0, 0)', () => {
  const invalidCases = [
    null,
    undefined,
    { latitude: 90.0001, longitude: UDUPI_LNG },
    { latitude: -91, longitude: UDUPI_LNG },
    { latitude: UDUPI_LAT, longitude: 180.0001 },
    { latitude: UDUPI_LAT, longitude: -181 },
    { latitude: Number.NaN, longitude: UDUPI_LNG },
    { latitude: UDUPI_LAT, longitude: Number.POSITIVE_INFINITY },
    { latitude: 0, longitude: 0 },
  ];

  for (const bad of invalidCases) {
    assert.throws(
      () => validateCoordinates(bad as { latitude: number; longitude: number }),
      /INVALID_DESTINATION_COORDINATES/,
    );
    const result = tryBuildGoogleMapsDirectionsUrl(bad as { latitude: number; longitude: number });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, LOCATION_UNAVAILABLE_MESSAGE);
    }
  }

  // Never silently swap invalid latitude/longitude (e.g. passing lng=13.34, lat=74.74 is NOT swapped; lat=74.74 is valid, lat=95 is rejected)
  assert.throws(
    () => validateCoordinates({ latitude: 95, longitude: 13.3409 }),
    /INVALID_DESTINATION_COORDINATES/,
  );

  // Explicit opt-in allows (0, 0) only when requested
  const nullIslandUrl = buildGoogleMapsDirectionsUrl(
    { latitude: 0, longitude: 0 },
    { allowNullIsland: true },
  );
  assert.equal(
    nullIslandUrl,
    'https://www.google.com/maps/dir/?api=1&destination=0,0&travelmode=driving&dir_action=navigate',
  );
});
