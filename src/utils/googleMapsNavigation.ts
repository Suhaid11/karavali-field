/**
 * Phase 5.12 — Google Maps External Navigation URL Utility.
 *
 * Uses official free universal Google Maps URLs (`https://www.google.com/maps/dir/?api=1&...`)
 * with ZERO Google Maps SDKs, ZERO API keys, and ZERO paid routing dependencies.
 *
 * Coordinate order discipline (WGS84):
 *  - GeoJSON / MapLibre GL JS: `[longitude, latitude]`
 *  - Google Maps URL `destination`: `latitude,longitude`
 *
 * Never mutates stored coordinates and never silently swaps invalid lat/lng values.
 */

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export type GoogleMapsTravelMode = 'driving' | 'walking' | 'bicycling' | 'two-wheeler';

export interface NavigationOptions {
  travelMode?: GoogleMapsTravelMode;
  /**
   * Default `false`: rejects `(0, 0)` ("Null Island") as an uninitialized GPS coordinate
   * unless deliberately allowed by the caller.
   */
  allowNullIsland?: boolean;
}

export interface LatLngLike {
  lat?: number | null;
  lng?: number | null;
}

export interface LatitudeLongitudeLike {
  latitude?: number | null;
  longitude?: number | null;
}

export interface GeoJsonPointLike {
  type: 'Point';
  coordinates: readonly number[];
}

export type CoordinateInput =
  | Coordinates
  | LatLngLike
  | LatitudeLongitudeLike
  | GeoJsonPointLike
  | null
  | undefined;

export const LOCATION_UNAVAILABLE_MESSAGE =
  "Location unavailable — add or update the shop's GPS position first.";

export const GOOGLE_MAPS_NAV_LABEL = 'Navigate with Google Maps';

const ALLOWED_TRAVEL_MODES: ReadonlySet<GoogleMapsTravelMode> = new Set([
  'driving',
  'walking',
  'bicycling',
  'two-wheeler',
]);

/**
 * Validates WGS84 latitude and longitude strictly without swapping values.
 */
export function validateCoordinates(
  coordinates: Coordinates | null | undefined,
  options: Pick<NavigationOptions, 'allowNullIsland'> = {},
): Coordinates {
  if (!coordinates || typeof coordinates !== 'object') {
    throw new Error('INVALID_DESTINATION_COORDINATES');
  }
  const { latitude, longitude } = coordinates;
  if (
    typeof latitude !== 'number' ||
    typeof longitude !== 'number' ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    throw new Error('INVALID_DESTINATION_COORDINATES');
  }
  if (!options.allowNullIsland && latitude === 0 && longitude === 0) {
    throw new Error('INVALID_DESTINATION_COORDINATES');
  }
  return { latitude, longitude };
}

/**
 * Converts a GeoJSON / MapLibre position (`[longitude, latitude]`) into `{ latitude, longitude }`.
 * Never assumes latitude comes first in GeoJSON.
 */
export function fromGeoJsonPosition(
  position: readonly number[] | null | undefined,
  options: Pick<NavigationOptions, 'allowNullIsland'> = {},
): Coordinates {
  if (!Array.isArray(position) || position.length < 2) {
    throw new Error('INVALID_DESTINATION_COORDINATES');
  }
  const [longitude, latitude] = position;
  return validateCoordinates({ latitude, longitude }, options);
}

/**
 * Converts a Firestore GeoPoint (`{ latitude, longitude }`) into validated `{ latitude, longitude }`.
 */
export function fromFirestoreGeoPoint(
  geoPoint: LatitudeLongitudeLike | null | undefined,
  options: Pick<NavigationOptions, 'allowNullIsland'> = {},
): Coordinates {
  if (!geoPoint || typeof geoPoint !== 'object') {
    throw new Error('INVALID_DESTINATION_COORDINATES');
  }
  return validateCoordinates(
    {
      latitude: geoPoint.latitude as number,
      longitude: geoPoint.longitude as number,
    },
    options,
  );
}

/**
 * Extracts validated WGS84 `{ latitude, longitude }` from any supported coordinate representation:
 * - `{ lat, lng }` (Karavali Field Shop schema)
 * - `{ latitude, longitude }` (Firestore GeoPoint / Coordinates)
 * - `{ type: 'Point', coordinates: [lng, lat] }` (GeoJSON Point)
 *
 * Returns `null` if coordinates are missing, null, or invalid (never mutates input).
 */
export function extractCoordinates(
  input: CoordinateInput,
  options: Pick<NavigationOptions, 'allowNullIsland'> = {},
): Coordinates | null {
  if (!input || typeof input !== 'object') return null;

  try {
    if ('type' in input && input.type === 'Point' && 'coordinates' in input) {
      return fromGeoJsonPosition(input.coordinates, options);
    }
    if ('latitude' in input && 'longitude' in input) {
      return fromFirestoreGeoPoint(input, options);
    }
    if ('lat' in input && 'lng' in input) {
      return validateCoordinates(
        {
          latitude: input.lat as number,
          longitude: input.lng as number,
        },
        options,
      );
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Builds an official Google Maps Directions URL with turn-by-turn navigation intent:
 * `https://www.google.com/maps/dir/?api=1&destination=<lat>%2C<lng>&travelmode=driving&dir_action=navigate`
 *
 * - Omits `origin` so Google Maps uses the user's current GPS position when available.
 * - Preserves exact coordinate precision without rounding away digits or mutating input.
 * - Embeds ZERO API keys and requires ZERO paid Google Maps APIs.
 */
export function buildGoogleMapsDirectionsUrl(
  coordinates: Coordinates,
  options: NavigationOptions = {},
): string {
  const valid = validateCoordinates(coordinates, {
    allowNullIsland: options.allowNullIsland,
  });

  const travelMode: GoogleMapsTravelMode =
    options.travelMode && ALLOWED_TRAVEL_MODES.has(options.travelMode)
      ? options.travelMode
      : 'driving';

  const encodedLat = encodeURIComponent(String(valid.latitude));
  const encodedLng = encodeURIComponent(String(valid.longitude));
  const encodedMode = encodeURIComponent(travelMode);

  return `https://www.google.com/maps/dir/?api=1&destination=${encodedLat},${encodedLng}&travelmode=${encodedMode}&dir_action=navigate`;
}

export type GoogleMapsUrlResult =
  | { ok: true; url: string; coordinates: Coordinates }
  | { ok: false; reason: string };

/**
 * Non-throwing convenience wrapper for UI components accepting Shop `{ lat, lng }`,
 * Firestore GeoPoint, or GeoJSON Point inputs.
 */
export function tryBuildGoogleMapsDirectionsUrl(
  input: CoordinateInput,
  options: NavigationOptions = {},
): GoogleMapsUrlResult {
  const coords = extractCoordinates(input, {
    allowNullIsland: options.allowNullIsland,
  });
  if (!coords) {
    return { ok: false, reason: LOCATION_UNAVAILABLE_MESSAGE };
  }
  return {
    ok: true,
    url: buildGoogleMapsDirectionsUrl(coords, options),
    coordinates: coords,
  };
}
