import type { NearbyDuplicate, Shop } from '../types.ts';

export const GPS_RETRY_ACCURACY_THRESHOLD_M = 20;
export const GPS_WATCH_DURATION_MS = 15000;
export const GPS_EXCELLENT_ACCURACY_M = 8;
export const DUPLICATE_RADIUS_HIGH_M = 100;
export const DUPLICATE_RADIUS_WARN_M = 250;

export const BENGALURU_CENTER = { lat: 12.9716, lng: 77.5946 };

/**
 * Operational Bengaluru viewing & warning extent (rectangular WGS84 envelope).
 * Note: This is NOT an official BBMP ward, Greater Bengaluru Authority (GBA), or
 * metropolitan administrative boundary. Map panning outside this box remains
 * unrestricted wherever OpenFreeMap vector tiles exist.
 */
export const GREATER_BENGALURU_BOUNDS = {
  south: 12.74,
  north: 13.21,
  west: 77.38,
  east: 77.84,
};

export function isWithinBengaluru(lat: number, lng: number): boolean {
  if (!isValidCoordinates(lat, lng) || (lat === 0 && lng === 0)) return false;
  return (
    lat >= GREATER_BENGALURU_BOUNDS.south &&
    lat <= GREATER_BENGALURU_BOUNDS.north &&
    lng >= GREATER_BENGALURU_BOUNDS.west &&
    lng <= GREATER_BENGALURU_BOUNDS.east
  );
}

export function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

/**
 * Returns great-circle distance in metres between two WGS84 coordinates.
 */
export function haversineDistanceM(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export function needsGpsRetry(accuracyM: number): boolean {
  if (!Number.isFinite(accuracyM) || accuracyM <= 0) return true;
  return accuracyM > GPS_RETRY_ACCURACY_THRESHOLD_M;
}

export function formatDistance(metres: number): string {
  if (!Number.isFinite(metres) || metres < 0) return '—';
  if (metres < 1000) return `${Math.round(metres)} m`;
  return `${(metres / 1000).toFixed(2)} km`;
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function normalizeShopName(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\u0c80-\u0cff\u0900-\u097f\s]/g, ' ')
    .replace(/\b(store|stores|shop|general|traders|supermarket|mart|provision|provisions|kirana|sri|shree|new)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function areNamesSimilar(a: string, b: string): boolean {
  const na = normalizeShopName(a);
  const nb = normalizeShopName(b);
  if (!na || !nb || na.length < 3 || nb.length < 3) return false;
  if (na === nb) return true;
  if (na.includes(nb) || nb.includes(na)) return true;

  const tokensA = new Set(na.split(' ').filter((t) => t.length >= 3));
  const tokensB = new Set(nb.split(' ').filter((t) => t.length >= 3));
  if (tokensA.size === 0 || tokensB.size === 0) return false;
  let overlap = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) overlap++;
  }
  const minSize = Math.min(tokensA.size, tokensB.size);
  return overlap / minSize >= 0.7;
}

export function findNearbyDuplicates(
  candidate: {
    id?: string;
    shopName: string;
    phone: string;
    lat: number;
    lng: number;
  },
  existingShops: Shop[],
): NearbyDuplicate[] {
  const cPhone = normalizePhone(candidate.phone);
  const hasCoords =
    isValidCoordinates(candidate.lat, candidate.lng) &&
    !(candidate.lat === 0 && candidate.lng === 0);
  const matches: NearbyDuplicate[] = [];

  for (const shop of existingShops) {
    if (candidate.id && shop.id === candidate.id) continue;
    const shopHasCoords =
      isValidCoordinates(shop.lat, shop.lng) && !(shop.lat === 0 && shop.lng === 0);
    const distanceM =
      hasCoords && shopHasCoords
        ? haversineDistanceM(candidate.lat, candidate.lng, shop.lat, shop.lng)
        : Number.POSITIVE_INFINITY;

    const reasons: ('nearby' | 'phone' | 'name')[] = [];
    if (distanceM <= DUPLICATE_RADIUS_WARN_M) {
      reasons.push('nearby');
    }
    const sPhone = normalizePhone(shop.phone);
    if (cPhone.length >= 10 && sPhone.length >= 10 && cPhone === sPhone) {
      reasons.push('phone');
    }
    if (distanceM <= 1500 && areNamesSimilar(candidate.shopName, shop.shopName)) {
      reasons.push('name');
    } else if (!reasons.includes('phone') && normalizeShopName(candidate.shopName).length >= 5) {
      const na = normalizeShopName(candidate.shopName);
      const nb = normalizeShopName(shop.shopName);
      if (na && nb && na === nb) {
        reasons.push('name');
      }
    }

    if (reasons.length > 0) {
      const severity: 'high' | 'warn' =
        reasons.includes('phone') || distanceM <= DUPLICATE_RADIUS_HIGH_M
          ? 'high'
          : 'warn';
      matches.push({
        shop,
        distanceM: Number.isFinite(distanceM) ? distanceM : -1,
        reasons,
        severity,
      });
    }
  }

  return matches.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'high' ? -1 : 1;
    const da = a.distanceM < 0 ? 1e9 : a.distanceM;
    const db = b.distanceM < 0 ? 1e9 : b.distanceM;
    return da - db;
  });
}

export function formatShopAddress(shop: {
  floorUnit?: string;
  street?: string;
  area?: string;
  landmark?: string;
  town?: string;
  pinCode?: string;
}): string {
  const parts = [
    shop.floorUnit,
    shop.street,
    shop.area,
    shop.landmark ? `Near ${shop.landmark.trim()}` : '',
    shop.town,
  ].filter((p) => p && p.trim().length > 0);
  const base = parts.join(', ');
  if (shop.pinCode && shop.pinCode.trim().length > 0) {
    return base ? `${base} - ${shop.pinCode.trim()}` : shop.pinCode.trim();
  }
  return base;
}

export type NavPlatform = 'android' | 'ios' | 'desktop';

export function detectNavPlatform(userAgent?: string): NavPlatform {
  const ua =
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent
        : '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

/**
 * Opens the shop pin directly in the phone's map app without using Google Maps APIs or keys.
 * - Android: geo: URI (opens user's default installed map app)
 * - iOS: Apple Maps universal link
 * - Desktop: OpenStreetMap pin link
 */
export function buildNavigationLink(
  lat: number,
  lng: number,
  label = '',
  platform: NavPlatform = detectNavPlatform(),
): string {
  const coords = `${lat.toFixed(6)},${lng.toFixed(6)}`;
  const cleanLabel = label.trim().slice(0, 60);
  if (platform === 'android') {
    const query = cleanLabel
      ? `${coords}(${encodeURIComponent(cleanLabel)})`
      : coords;
    return `geo:${coords}?q=${query}`;
  }
  if (platform === 'ios') {
    const qParam = cleanLabel ? `&q=${encodeURIComponent(cleanLabel)}` : '';
    return `https://maps.apple.com/?ll=${encodeURIComponent(coords)}&daddr=${encodeURIComponent(coords)}${qParam}`;
  }
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=17/${lat.toFixed(6)}/${lng.toFixed(6)}`;
}

/**
 * Generates a geodesic polygon ring in GeoJSON [lng, lat] coordinates for a GPS accuracy circle.
 */
export function createCirclePolygonCoordinates(
  lat: number,
  lng: number,
  radiusM: number,
  steps = 48,
): [number, number][] {
  const clampedR = Math.max(1, Math.min(radiusM, 500));
  const latDegPerM = 1 / 111320;
  const lngDegPerM = 1 / (111320 * Math.max(0.01, Math.cos((lat * Math.PI) / 180)));
  const coords: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * Math.PI * 2;
    const nextLng = lng + Math.cos(angle) * clampedR * lngDegPerM;
    const nextLat = lat + Math.sin(angle) * clampedR * latDegPerM;
    coords.push([Number(nextLng.toFixed(6)), Number(nextLat.toFixed(6))]);
  }
  return coords;
}

export interface TileFeatureCandidate {
  sourceLayer: string;
  name: string;
  featureClass?: string;
  lat: number;
  lng: number;
}

const AREA_CLASS_PRIORITY: Record<string, number> = {
  neighbourhood: 1,
  quarter: 2,
  suburb: 3,
  village: 4,
  town: 5,
  city_district: 6,
};

/**
 * Picks the nearest street name (`transportation_name`) and best local area (`place`)
 * from already-loaded OpenFreeMap vector tile features.
 */
export function pickNearestStreetAndArea(
  candidates: TileFeatureCandidate[],
  pinLat: number,
  pinLng: number,
): { street: string; area: string } {
  let bestStreet = '';
  let bestStreetDist = 350; // metres

  let bestArea = '';
  let bestAreaScore = Number.POSITIVE_INFINITY;

  for (const item of candidates) {
    const cleanName = (item.name || '').trim();
    if (!cleanName || cleanName.length < 2) continue;
    if (!isValidCoordinates(item.lat, item.lng)) continue;

    const dist = haversineDistanceM(pinLat, pinLng, item.lat, item.lng);

    if (item.sourceLayer === 'transportation_name') {
      if (dist < bestStreetDist) {
        bestStreetDist = dist;
        bestStreet = cleanName.slice(0, 160);
      }
      continue;
    }

    if (item.sourceLayer === 'place') {
      const cls = (item.featureClass || '').toLowerCase();
      const priority = AREA_CLASS_PRIORITY[cls];
      if (!priority) continue; // skip whole-city/state/country labels like "India"
      if (dist > 3500) continue;
      // Favor more granular labels (neighbourhood/quarter/suburb) unless much farther away
      const score = dist + (priority - 1) * 180;
      if (score < bestAreaScore) {
        bestAreaScore = score;
        bestArea = cleanName.slice(0, 120);
      }
    }
  }

  return { street: bestStreet, area: bestArea };
}
