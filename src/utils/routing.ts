import type { Shop } from '../types';
import { isValidCoordinates } from './geo';

export type RoutingProvider = 'valhalla' | 'osrm' | 'none';

export interface RoutingConfig {
  provider: RoutingProvider;
  baseUrl: string;
}

export interface RoadRouteResult {
  provider: 'valhalla' | 'osrm';
  distanceM: number;
  durationSec: number;
  /** GeoJSON [lng, lat] road-network coordinates */
  geometry: [number, number][];
}

export interface RoadOptimisationResult {
  orderedShopIds: string[];
  distanceM: number;
  durationSec: number | null;
  provider: 'valhalla' | 'osrm';
}

export interface RoadRoutingUnavailable {
  ok: false;
  reason: 'not_configured' | 'insufficient_stops' | 'invalid_coordinates' | 'service_error';
  message: string;
}

export interface RoadRoutingSuccess<T> {
  ok: true;
  data: T;
}

export type RoadRoutingOutcome<T> = RoadRoutingSuccess<T> | RoadRoutingUnavailable;

function normalizeBaseUrl(raw: string | undefined): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

function getEnvValue(key: 'VITE_VALHALLA_URL' | 'VITE_OSRM_URL'): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    if (metaEnv && typeof metaEnv[key] === 'string') return metaEnv[key] || '';
  } catch {
    // Running outside Vite (e.g., node:test)
  }
  return '';
}

/**
 * Resolves an explicitly configured, self-hosted road-routing engine.
 * Deliberately never falls back to public demonstration endpoints with no SLA.
 */
export function getRoutingConfig(overrides?: {
  valhallaUrl?: string;
  osrmUrl?: string;
}): RoutingConfig {
  const valhallaUrl = normalizeBaseUrl(
    overrides?.valhallaUrl !== undefined ? overrides.valhallaUrl : getEnvValue('VITE_VALHALLA_URL'),
  );
  if (valhallaUrl) {
    return { provider: 'valhalla', baseUrl: valhallaUrl };
  }
  const osrmUrl = normalizeBaseUrl(
    overrides?.osrmUrl !== undefined ? overrides.osrmUrl : getEnvValue('VITE_OSRM_URL'),
  );
  if (osrmUrl) {
    return { provider: 'osrm', baseUrl: osrmUrl };
  }
  return { provider: 'none', baseUrl: '' };
}

/**
 * Decodes a Valhalla precision-6 (or OSRM precision-5) encoded polyline into GeoJSON [lng, lat] pairs.
 */
export function decodeEncodedPolyline(encoded: string, precision = 6): [number, number][] {
  if (!encoded) return [];
  const factor = Math.pow(10, precision);
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    coords.push([Number((lng / factor).toFixed(6)), Number((lat / factor).toFixed(6))]);
  }
  return coords;
}

/**
 * Orders stops using a real road-distance matrix (in metres or seconds).
 * Always keeps index 0 fixed as start; optionally keeps the last index fixed as end.
 */
export function orderIndicesByMatrix(
  matrix: number[][],
  keepLastFixed = false,
): { order: number[]; totalCost: number } {
  const n = matrix.length;
  if (n <= 1) return { order: n === 1 ? [0] : [], totalCost: 0 };
  if (n === 2) return { order: [0, 1], totalCost: finiteCost(matrix[0]?.[1]) };

  const endIdx = keepLastFixed ? n - 1 : -1;
  const remaining = new Set<number>();
  for (let i = 1; i < n; i++) {
    if (i !== endIdx) remaining.add(i);
  }

  const order: number[] = [0];
  let totalCost = 0;

  while (remaining.size > 0) {
    const current = order[order.length - 1];
    let best = -1;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const candidate of remaining) {
      const c = finiteCost(matrix[current]?.[candidate]);
      if (c < bestCost) {
        bestCost = c;
        best = candidate;
      }
    }
    if (best < 0) {
      const fallback = remaining.values().next().value as number;
      order.push(fallback);
      remaining.delete(fallback);
    } else {
      order.push(best);
      totalCost += bestCost;
      remaining.delete(best);
    }
  }

  if (endIdx >= 0) {
    const last = order[order.length - 1];
    totalCost += finiteCost(matrix[last]?.[endIdx]);
    order.push(endIdx);
  }

  return { order, totalCost };
}

function finiteCost(val: unknown): number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0 ? val : Number.POSITIVE_INFINITY;
}

function hasValidShopCoords(shop: Pick<Shop, 'lat' | 'lng'>): boolean {
  return isValidCoordinates(shop.lat, shop.lng) && !(shop.lat === 0 && shop.lng === 0);
}

/**
 * Fetches a real multi-stop road route from an operator-configured Valhalla or OSRM server.
 * Never fabricates a straight-line fallback claiming to be a road route.
 */
export async function fetchRoadRoute(
  orderedShops: Pick<Shop, 'id' | 'lat' | 'lng'>[],
  config: RoutingConfig = getRoutingConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<RoadRoutingOutcome<RoadRouteResult>> {
  if (config.provider === 'none' || !config.baseUrl) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'No road-routing server (Valhalla or OSRM) is configured.',
    };
  }
  if (orderedShops.length < 2) {
    return {
      ok: false,
      reason: 'insufficient_stops',
      message: 'Select at least 2 stops to calculate a road route.',
    };
  }
  if (orderedShops.some((s) => !hasValidShopCoords(s))) {
    return {
      ok: false,
      reason: 'invalid_coordinates',
      message: 'One or more stops are missing valid coordinates.',
    };
  }

  try {
    if (config.provider === 'valhalla') {
      const res = await fetchImpl(`${config.baseUrl}/route`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          locations: orderedShops.map((s) => ({ lat: s.lat, lon: s.lng })),
          costing: 'auto',
          units: 'kilometers',
        }),
      });
      if (!res.ok) {
        return { ok: false, reason: 'service_error', message: `Valhalla returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as {
        trip?: {
          summary?: { length?: number; time?: number };
          legs?: { shape?: string }[];
        };
      };
      const legs = json.trip?.legs || [];
      const geometry: [number, number][] = [];
      for (const leg of legs) {
        if (!leg.shape) continue;
        const pts = decodeEncodedPolyline(leg.shape, 6);
        if (geometry.length > 0 && pts.length > 0) geometry.push(...pts.slice(1));
        else geometry.push(...pts);
      }
      if (geometry.length < 2) {
        return { ok: false, reason: 'service_error', message: 'Valhalla returned no route geometry.' };
      }
      return {
        ok: true,
        data: {
          provider: 'valhalla',
          distanceM: Math.round((json.trip?.summary?.length || 0) * 1000),
          durationSec: Math.round(json.trip?.summary?.time || 0),
          geometry,
        },
      };
    }

    // OSRM
    const coordParam = orderedShops.map((s) => `${s.lng.toFixed(6)},${s.lat.toFixed(6)}`).join(';');
    const res = await fetchImpl(
      `${config.baseUrl}/route/v1/driving/${coordParam}?overview=full&geometries=geojson`,
    );
    if (!res.ok) {
      return { ok: false, reason: 'service_error', message: `OSRM returned HTTP ${res.status}.` };
    }
    const json = (await res.json()) as {
      code?: string;
      routes?: {
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: [number, number][] };
      }[];
    };
    const route = json.routes?.[0];
    const coords = route?.geometry?.coordinates || [];
    if (json.code !== 'Ok' || coords.length < 2) {
      return { ok: false, reason: 'service_error', message: 'OSRM returned no valid road route.' };
    }
    return {
      ok: true,
      data: {
        provider: 'osrm',
        distanceM: Math.round(route?.distance || 0),
        durationSec: Math.round(route?.duration || 0),
        geometry: coords,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'service_error',
      message: err instanceof Error ? err.message : 'Road-routing service unreachable.',
    };
  }
}

/**
 * Optimises stop order using a real road-distance matrix from Valhalla (/sources_to_targets)
 * or OSRM (/table). Never silently substitutes straight-line distance.
 */
export async function optimiseStopsByRoadMatrix(
  orderedShops: Pick<Shop, 'id' | 'lat' | 'lng'>[],
  keepLastFixed = false,
  config: RoutingConfig = getRoutingConfig(),
  fetchImpl: typeof fetch = fetch,
): Promise<RoadRoutingOutcome<RoadOptimisationResult>> {
  if (config.provider === 'none' || !config.baseUrl) {
    return {
      ok: false,
      reason: 'not_configured',
      message: 'No road-routing server (Valhalla or OSRM) is configured.',
    };
  }
  if (orderedShops.length < 2) {
    return {
      ok: false,
      reason: 'insufficient_stops',
      message: 'Select at least 2 stops to optimise.',
    };
  }
  if (orderedShops.some((s) => !hasValidShopCoords(s))) {
    return {
      ok: false,
      reason: 'invalid_coordinates',
      message: 'One or more stops are missing valid coordinates.',
    };
  }

  try {
    let distMatrix: number[][] = [];
    let durMatrix: number[][] | null = null;

    if (config.provider === 'valhalla') {
      const locs = orderedShops.map((s) => ({ lat: s.lat, lon: s.lng }));
      const res = await fetchImpl(`${config.baseUrl}/sources_to_targets`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sources: locs, targets: locs, costing: 'auto', units: 'kilometers' }),
      });
      if (!res.ok) {
        return { ok: false, reason: 'service_error', message: `Valhalla matrix returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as {
        sources_to_targets?: { distance?: number; time?: number }[][];
      };
      const rows = json.sources_to_targets;
      if (!rows || rows.length !== orderedShops.length) {
        return { ok: false, reason: 'service_error', message: 'Valhalla returned an incomplete matrix.' };
      }
      distMatrix = rows.map((row) => row.map((cell) => Math.round((cell.distance ?? Number.POSITIVE_INFINITY) * 1000)));
      durMatrix = rows.map((row) => row.map((cell) => Math.round(cell.time ?? Number.POSITIVE_INFINITY)));
    } else {
      const coordParam = orderedShops.map((s) => `${s.lng.toFixed(6)},${s.lat.toFixed(6)}`).join(';');
      const res = await fetchImpl(
        `${config.baseUrl}/table/v1/driving/${coordParam}?annotations=distance,duration`,
      );
      if (!res.ok) {
        return { ok: false, reason: 'service_error', message: `OSRM table returned HTTP ${res.status}.` };
      }
      const json = (await res.json()) as {
        code?: string;
        distances?: (number | null)[][];
        durations?: (number | null)[][];
      };
      if (json.code !== 'Ok' || !json.distances || json.distances.length !== orderedShops.length) {
        return { ok: false, reason: 'service_error', message: 'OSRM returned an incomplete distance matrix.' };
      }
      distMatrix = json.distances.map((row) =>
        row.map((val) => (typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : Number.POSITIVE_INFINITY)),
      );
      if (json.durations && json.durations.length === orderedShops.length) {
        durMatrix = json.durations.map((row) =>
          row.map((val) => (typeof val === 'number' && Number.isFinite(val) ? Math.round(val) : Number.POSITIVE_INFINITY)),
        );
      }
    }

    const { order, totalCost } = orderIndicesByMatrix(distMatrix, keepLastFixed);
    let totalDuration: number | null = null;
    if (durMatrix) {
      let sum = 0;
      let valid = true;
      for (let i = 1; i < order.length; i++) {
        const seg = durMatrix[order[i - 1]]?.[order[i]];
        if (!Number.isFinite(seg)) {
          valid = false;
          break;
        }
        sum += seg;
      }
      if (valid) totalDuration = Math.round(sum);
    }

    return {
      ok: true,
      data: {
        orderedShopIds: order.map((idx) => orderedShops[idx].id),
        distanceM: Number.isFinite(totalCost) ? Math.round(totalCost) : 0,
        durationSec: totalDuration,
        provider: config.provider,
      },
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'service_error',
      message: err instanceof Error ? err.message : 'Road-routing matrix request failed.',
    };
  }
}

export function formatDurationCompact(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return '—';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}
