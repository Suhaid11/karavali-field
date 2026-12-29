import type { Shop } from '../types';
import { BENGALURU_CENTER, isValidCoordinates, type TileFeatureCandidate } from './geo';

export type PlaceSearchSource = 'shop' | 'map_tile' | 'photon';

export interface PlaceSearchResult {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
  source: PlaceSearchSource;
  shopId?: string;
}

function getPhotonBaseUrl(override?: string): string {
  if (override !== undefined) return override.trim().replace(/\/+$/, '');
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    return (metaEnv?.VITE_PHOTON_URL || '').trim().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function isPhotonConfigured(override?: string): boolean {
  return getPhotonBaseUrl(override).length > 0;
}

/**
 * Searches registered shops and already-loaded OpenFreeMap vector tile features locally.
 * Zero external requests, zero Nominatim calls, zero rate limits, zero locality allowlists.
 */
export function searchLocalShopsAndTiles(
  query: string,
  shops: Shop[],
  tileCandidates: TileFeatureCandidate[],
  limit = 8,
): PlaceSearchResult[] {
  const q = query.trim().toLowerCase();
  if (q.length < 2) return [];

  const results: PlaceSearchResult[] = [];
  const seen = new Set<string>();

  for (const shop of shops) {
    if (!isValidCoordinates(shop.lat, shop.lng)) continue;
    const hay = `${shop.shopName} ${shop.ownerName} ${shop.street} ${shop.area} ${shop.landmark || ''} ${shop.town} ${shop.pinCode}`.toLowerCase();
    if (!hay.includes(q)) continue;
    const key = `shop:${shop.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      id: key,
      label: shop.shopName,
      subtitle: [shop.area || shop.town, shop.ownerName].filter(Boolean).join(' · '),
      lat: shop.lat,
      lng: shop.lng,
      source: 'shop',
      shopId: shop.id,
    });
    if (results.length >= limit) return results;
  }

  for (const feat of tileCandidates) {
    const name = (feat.name || '').trim();
    if (!name || !isValidCoordinates(feat.lat, feat.lng)) continue;
    if (!name.toLowerCase().includes(q)) continue;
    const key = `tile:${feat.sourceLayer}:${name.toLowerCase()}:${Math.round(feat.lat * 100)}:${Math.round(feat.lng * 100)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const kindLabel =
      feat.sourceLayer === 'transportation_name'
        ? 'Road'
        : feat.sourceLayer === 'poi'
          ? 'Landmark / POI'
          : feat.featureClass
            ? feat.featureClass.replace(/_/g, ' ')
            : 'Place';
    results.push({
      id: key,
      label: name,
      subtitle: kindLabel,
      lat: feat.lat,
      lng: feat.lng,
      source: 'map_tile',
    });
    if (results.length >= limit) return results;
  }

  return results;
}

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    state?: string;
    postcode?: string;
  };
}

export function parsePhotonResponse(json: unknown, limit = 6): PlaceSearchResult[] {
  const features = (json as { features?: PhotonFeature[] } | null)?.features;
  if (!Array.isArray(features)) return [];

  const out: PlaceSearchResult[] = [];
  for (let i = 0; i < features.length && out.length < limit; i++) {
    const f = features[i];
    const coords = f.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) continue;
    const lng = Number(coords[0]);
    const lat = Number(coords[1]);
    if (!isValidCoordinates(lat, lng)) continue;

    const p = f.properties || {};
    const primary = [p.name, [p.housenumber, p.street].filter(Boolean).join(' ')].filter(Boolean)[0] || '';
    if (!primary) continue;
    const subtitle = [p.street !== primary ? p.street : '', p.district, p.city, p.postcode]
      .filter(Boolean)
      .join(', ');

    out.push({
      id: `photon:${p.osm_type || 'x'}:${p.osm_id || i}`,
      label: primary,
      subtitle: subtitle || p.state || '',
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      source: 'photon',
    });
  }
  return out;
}

/**
 * Queries an operator-configured self-hosted Photon geocoder biased to Bengaluru (12.9716, 77.5946).
 * Deliberately does NOT fall back to Nominatim or any public demo endpoint without operator config.
 */
export async function searchPhotonPlaces(
  query: string,
  options?: {
    baseUrl?: string;
    biasLat?: number;
    biasLng?: number;
    limit?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<PlaceSearchResult[]> {
  const baseUrl = getPhotonBaseUrl(options?.baseUrl);
  const q = query.trim();
  if (!baseUrl || q.length < 2) return [];

  const lat = options?.biasLat ?? BENGALURU_CENTER.lat;
  const lng = options?.biasLng ?? BENGALURU_CENTER.lng;
  const limit = options?.limit ?? 6;
  const fetchFn = options?.fetchImpl ?? fetch;

  const url = `${baseUrl}/api?q=${encodeURIComponent(q)}&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&limit=${limit}`;
  const res = await fetchFn(url);
  if (!res.ok) {
    throw new Error(`Photon search returned HTTP ${res.status}.`);
  }
  const json = await res.json();
  return parsePhotonResponse(json, limit);
}
