import type { RoutePlan, RouteRepeat, Shop, VisitFlagReason, VisitRecord } from '../types.ts';
import { haversineDistanceM, isValidCoordinates } from './geo.ts';

export const INDIA_TIMEZONE = 'Asia/Kolkata';
export const VISIT_MAX_DISTANCE_M = 100;
export const VISIT_MAX_ACCURACY_M = 20;

const WEEKDAY_KEYS = [0, 1, 2, 3, 4, 5, 6] as const;

/**
 * Returns YYYY-MM-DD in India time (Asia/Kolkata, UTC+5:30).
 */
export function getIndiaDateString(input: Date | number = new Date()): string {
  const date = typeof input === 'number' ? new Date(input) : input;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: INDIA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value || '1970';
  const month = parts.find((p) => p.type === 'month')?.value || '01';
  const day = parts.find((p) => p.type === 'day')?.value || '01';
  return `${year}-${month}-${day}`;
}

/**
 * Returns a human-readable date string in India time (e.g., "Mon, 28 Dec 2026").
 */
export function formatIndiaDateLabel(dateStr: string): string {
  const parsed = parseDateStringUtc(dateStr);
  if (!parsed) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

/**
 * Formats a epoch-ms timestamp in India time (e.g., "10:45 am").
 */
export function formatIndiaTime(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: INDIA_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(new Date(ms));
}

export function isValidDateString(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  return parseDateStringUtc(dateStr) !== null;
}

function parseDateStringUtc(dateStr: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const [yStr, mStr, dStr] = dateStr.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

/**
 * Returns 0 = Sun, 1 = Mon, ... 6 = Sat for a YYYY-MM-DD date string.
 */
export function getWeekdayForDateString(dateStr: string): number {
  const dt = parseDateStringUtc(dateStr);
  if (!dt) return -1;
  return dt.getUTCDay();
}

function getIsoWeekMondayMs(dt: Date): number {
  const day = dt.getUTCDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffFromMonday = day === 0 ? -6 : 1 - day;
  return dt.getTime() + diffFromMonday * 86_400_000;
}

function getWeekdayOccurrenceInMonth(dt: Date): number {
  return Math.floor((dt.getUTCDate() - 1) / 7);
}

/**
 * Determines whether a route runs on the given IST date (YYYY-MM-DD).
 * - weekly: every matching weekday on or after startDate
 * - fortnightly: every 2nd Monday-aligned week on matching weekdays
 * - monthly: same weekday-of-month occurrence as startDate (e.g. 2nd Tuesday)
 */
export function isRouteScheduledOnDate(
  route: Pick<RoutePlan, 'startDate' | 'weekdays' | 'repeat'>,
  targetDateStr: string,
): boolean {
  const startDt = parseDateStringUtc(route.startDate);
  const targetDt = parseDateStringUtc(targetDateStr);
  if (!startDt || !targetDt) return false;
  if (targetDt.getTime() < startDt.getTime()) return false;

  const targetWeekday = targetDt.getUTCDay();
  if (!route.weekdays.includes(targetWeekday)) return false;

  if (route.repeat === 'weekly') return true;

  if (route.repeat === 'fortnightly') {
    const startWeekMs = getIsoWeekMondayMs(startDt);
    const targetWeekMs = getIsoWeekMondayMs(targetDt);
    const weekDiff = Math.round((targetWeekMs - startWeekMs) / (7 * 86_400_000));
    return weekDiff >= 0 && weekDiff % 2 === 0;
  }

  if (route.repeat === 'monthly') {
    return getWeekdayOccurrenceInMonth(targetDt) === getWeekdayOccurrenceInMonth(startDt);
  }

  return false;
}

/**
 * Nearest-neighbour stop ordering using straight-line Haversine distance.
 * NOTE: This is NOT road-network routing; use src/utils/routing.ts when a
 * self-hosted Valhalla or OSRM server is configured.
 * Always keeps the first shop fixed (unless startPoint is provided) and
 * optionally keeps the last shop fixed when keepLastFixed is true.
 */
export function optimiseRouteOrder(
  orderedShops: Shop[],
  startPoint?: { lat: number; lng: number },
  keepLastFixed = false,
): string[] {
  if (orderedShops.length <= 2 && !startPoint) {
    return orderedShops.map((s) => s.id);
  }

  const valid = orderedShops.filter(
    (s) => isValidCoordinates(s.lat, s.lng) && !(s.lat === 0 && s.lng === 0),
  );
  const invalid = orderedShops.filter(
    (s) => !isValidCoordinates(s.lat, s.lng) || (s.lat === 0 && s.lng === 0),
  );

  if (valid.length === 0) {
    return orderedShops.map((s) => s.id);
  }

  const remaining = [...valid];
  const result: Shop[] = [];
  let fixedLast: Shop | null = null;

  if (keepLastFixed && remaining.length >= 2) {
    fixedLast = remaining.pop() || null;
  }

  if (startPoint && isValidCoordinates(startPoint.lat, startPoint.lng)) {
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineDistanceM(startPoint.lat, startPoint.lng, remaining[i].lat, remaining[i].lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    result.push(...remaining.splice(bestIdx, 1));
  } else {
    result.push(...remaining.splice(0, 1));
  }

  while (remaining.length > 0) {
    const current = result[result.length - 1];
    let bestIdx = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineDistanceM(current.lat, current.lng, remaining[i].lat, remaining[i].lng);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    result.push(...remaining.splice(bestIdx, 1));
  }

  if (fixedLast) {
    result.push(fixedLast);
  }

  return [...result.map((s) => s.id), ...invalid.map((s) => s.id)];
}

export function moveItemInList<T>(list: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function computeRouteDistanceM(orderedShops: Shop[]): number {
  let total = 0;
  for (let i = 1; i < orderedShops.length; i++) {
    const a = orderedShops[i - 1];
    const b = orderedShops[i];
    if (
      isValidCoordinates(a.lat, a.lng) &&
      isValidCoordinates(b.lat, b.lng) &&
      !(a.lat === 0 && a.lng === 0) &&
      !(b.lat === 0 && b.lng === 0)
    ) {
      total += haversineDistanceM(a.lat, a.lng, b.lat, b.lng);
    }
  }
  return Math.round(total);
}

/**
 * Evaluates whether a visit check-in or check-out needs a reason and admin flag.
 */
export function evaluateVisitGpsFlag(
  distanceM: number | null,
  accuracyM: number | null,
  phase: 'checkin' | 'checkout' = 'checkin',
): {
  farFromShop: boolean;
  poorGps: boolean;
  flagged: boolean;
  reasons: VisitFlagReason[];
} {
  const farFromShop = distanceM === null || !Number.isFinite(distanceM) || distanceM > VISIT_MAX_DISTANCE_M;
  const poorGps = accuracyM === null || !Number.isFinite(accuracyM) || accuracyM <= 0 || accuracyM > VISIT_MAX_ACCURACY_M;
  const reasons: VisitFlagReason[] = [];
  if (farFromShop) {
    reasons.push(phase === 'checkout' ? 'checkout_far_from_shop' : 'far_from_shop');
  }
  if (poorGps) {
    reasons.push(phase === 'checkout' ? 'checkout_poor_gps' : 'poor_gps');
  }
  return {
    farFromShop,
    poorGps,
    flagged: reasons.length > 0,
    reasons,
  };
}

/**
 * Returns deduplicated sorted salesman UIDs assigned to a route, supporting both
 * single-salesman (`salesmanUid`) and multi-salesman (`salesmanUids`) routes.
 */
export function getRouteAssignedSalesmanUids(
  route: Pick<RoutePlan, 'salesmanUid' | 'salesmanUids'>,
): string[] {
  const uids = new Set<string>();
  if (route.salesmanUid && route.salesmanUid.trim()) {
    uids.add(route.salesmanUid.trim());
  }
  if (Array.isArray(route.salesmanUids)) {
    for (const u of route.salesmanUids) {
      if (typeof u === 'string' && u.trim()) {
        uids.add(u.trim());
      }
    }
  }
  return Array.from(uids).sort();
}

export function isSalesmanAssignedToRoute(
  route: Pick<RoutePlan, 'salesmanUid' | 'salesmanUids'>,
  uid: string,
): boolean {
  if (!uid) return false;
  if (route.salesmanUid === uid) return true;
  return Array.isArray(route.salesmanUids) && route.salesmanUids.includes(uid);
}

/**
 * Computes deduplicated sorted assignedSalesmanUids for every shop referenced by routes
 * (plus any explicitly passed shopIds, which get [] if no longer on any route).
 */
export function computeAssignedSalesmanUidsByShop(
  routes: Pick<RoutePlan, 'salesmanUid' | 'salesmanUids' | 'shopIds'>[],
  extraShopIds: string[] = [],
): Record<string, string[]> {
  const map = new Map<string, Set<string>>();
  for (const id of extraShopIds) {
    if (id && !map.has(id)) map.set(id, new Set());
  }
  for (const route of routes) {
    const assignedUids = getRouteAssignedSalesmanUids(route);
    if (assignedUids.length === 0) continue;
    for (const shopId of route.shopIds) {
      if (!shopId) continue;
      let set = map.get(shopId);
      if (!set) {
        set = new Set();
        map.set(shopId, set);
      }
      for (const uid of assignedUids) {
        set.add(uid);
      }
    }
  }
  const out: Record<string, string[]> = {};
  for (const [shopId, uidSet] of map.entries()) {
    out[shopId] = Array.from(uidSet).sort();
  }
  return out;
}

export function sanitizeWeekdays(days: number[]): number[] {
  const valid = new Set<number>();
  for (const d of days) {
    if (Number.isInteger(d) && (WEEKDAY_KEYS as readonly number[]).includes(d)) {
      valid.add(d);
    }
  }
  return Array.from(valid).sort((a, b) => a - b);
}

/**
 * Builds a deterministic, valid Firestore document ID (<= 64 chars) per route+date+shop.
 */
export function makeVisitId(routeId: string, routeDate: string, shopId: string): string {
  const raw = `${routeId}|${routeDate}|${shopId}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const hex2 = (h2 >>> 0).toString(16).padStart(8, '0');
  const cleanDate = routeDate.replace(/[^0-9]/g, '').slice(0, 8);
  return `v_${cleanDate}_${hex1}${hex2}`;
}

export function summarizeRouteProgress(
  shopIds: string[],
  visitsByShopId: Record<string, VisitRecord | undefined>,
): {
  total: number;
  done: number;
  visited: number;
  noSale: number;
  skipped: number;
  open: number;
  pending: number;
  flagged: number;
} {
  let visited = 0;
  let noSale = 0;
  let skipped = 0;
  let open = 0;
  let pending = 0;
  let flagged = 0;
  for (const shopId of shopIds) {
    const v = visitsByShopId[shopId];
    if (!v) {
      pending++;
      continue;
    }
    if (v.flagged) flagged++;
    if (v.status === 'visited') visited++;
    else if (v.status === 'no_sale') noSale++;
    else if (v.status === 'skipped') skipped++;
    else if (v.status === 'open') open++;
    else pending++;
  }
  const total = shopIds.length;
  const done = visited + noSale + skipped;
  return { total, done, visited, noSale, skipped, open, pending, flagged };
}

export function isValidRepeat(value: unknown): value is RouteRepeat {
  return value === 'weekly' || value === 'fortnightly' || value === 'monthly';
}

export function getShopByIdMap(shops: Shop[]): Record<string, Shop> {
  const map: Record<string, Shop> = {};
  for (const s of shops) {
    map[s.id] = s;
  }
  return map;
}
