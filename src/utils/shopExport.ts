import type { RoutePlan, Shop, ShopStatus } from '../types';
import { formatShopAddress } from './geo';
import { getIndiaDateString } from './routes';
import { sanitizeSpreadsheetCell } from './sales';

export type ShopDirectoryStatusFilter = 'all' | ShopStatus;

export const SHOP_CSV_HEADERS = [
  'Shop Name',
  'Owner Name',
  'Phone',
  'Status',
  'Area',
  'Town',
  'PIN Code',
  'Floor / Unit',
  'Street',
  'Landmark',
  'Full Address',
  'Route',
  'Latitude',
  'Longitude',
  'GPS Accuracy (m)',
  'Remarks',
  'Added By',
  'Added By Role',
  'Map Link',
] as const;

function formatStatusLabel(status: ShopStatus): string {
  switch (status) {
    case 'active':
      return 'Active';
    case 'inactive':
      return 'Inactive';
    case 'approved':
      return 'Approved';
    case 'pending_approval':
      return 'Pending Approval';
    case 'rejected':
      return 'Rejected';
    default:
      return String(status);
  }
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const safe = sanitizeSpreadsheetCell(value);
  const str = String(safe);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildShopMapLink(lat: number, lng: number): string {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return '';
  }
  const latStr = lat.toFixed(6);
  const lngStr = lng.toFixed(6);
  return `https://www.openstreetmap.org/?mlat=${latStr}&mlon=${lngStr}#map=17/${latStr}/${lngStr}`;
}

export function buildRouteNamesByShopId(routes: readonly RoutePlan[]): Record<string, string> {
  const byShopId: Record<string, string[]> = {};
  for (const route of routes) {
    const name = route.name?.trim();
    if (!name) continue;
    for (const shopId of route.shopIds || []) {
      if (!byShopId[shopId]) byShopId[shopId] = [];
      if (!byShopId[shopId].includes(name)) {
        byShopId[shopId].push(name);
      }
    }
  }
  const result: Record<string, string> = {};
  for (const [shopId, names] of Object.entries(byShopId)) {
    result[shopId] = names.join('; ');
  }
  return result;
}

/**
 * Generates an RFC-4180 UTF-8 CSV (with UTF-8 BOM for Excel multilingual compatibility)
 * from the currently filtered shop directory list, neutralizing spreadsheet formula injection.
 */
export function buildShopDirectoryCsv(
  shops: readonly Shop[],
  routeNamesByShopId: Record<string, string> = {},
  routeNamesByRouteId: Record<string, string> = {},
): string {
  const headerLine = SHOP_CSV_HEADERS.map((h) => escapeCsvCell(h)).join(',');
  const rows = shops.map((shop) => {
    const resolvedRoute =
      routeNamesByShopId[shop.id] ||
      (shop.routeId ? routeNamesByRouteId[shop.routeId] || '' : '');
    const latValid = Number.isFinite(shop.lat) && shop.lat >= -90 && shop.lat <= 90;
    const lngValid = Number.isFinite(shop.lng) && shop.lng >= -180 && shop.lng <= 180;
    const hasCoords = latValid && lngValid && !(shop.lat === 0 && shop.lng === 0);

    const cells: (string | number)[] = [
      shop.shopName || '',
      shop.ownerName || '',
      shop.phone || '',
      formatStatusLabel(shop.status),
      shop.area || '',
      shop.town || '',
      shop.pinCode || '',
      shop.floorUnit || '',
      shop.street || '',
      shop.landmark || '',
      formatShopAddress(shop),
      resolvedRoute,
      hasCoords ? Number(shop.lat.toFixed(6)) : '',
      hasCoords ? Number(shop.lng.toFixed(6)) : '',
      Number.isFinite(shop.gpsAccuracyM) && shop.gpsAccuracyM > 0
        ? Math.round(shop.gpsAccuracyM)
        : '',
      shop.remarks || '',
      shop.createdByName || '',
      shop.createdByRole || '',
      buildShopMapLink(shop.lat, shop.lng),
    ];

    return cells.map((cell) => escapeCsvCell(cell)).join(',');
  });

  return `\uFEFF${[headerLine, ...rows].join('\r\n')}\r\n`;
}

export function buildShopExportFilename(
  statusFilter: ShopDirectoryStatusFilter,
  searchQuery = '',
  dateStr: string = getIndiaDateString(),
): string {
  const statusSlug =
    statusFilter === 'pending_approval'
      ? 'pending'
      : statusFilter === 'active' ||
          statusFilter === 'inactive' ||
          statusFilter === 'approved' ||
          statusFilter === 'rejected'
        ? statusFilter
        : 'all';
  const querySlug = searchQuery
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getIndiaDateString();
  const parts = ['karavali-shops', statusSlug];
  if (querySlug) parts.push(querySlug);
  parts.push(safeDate);
  return `${parts.join('-')}.csv`;
}

export function downloadShopDirectoryCsv(
  shops: readonly Shop[],
  options: {
    statusFilter: ShopDirectoryStatusFilter;
    searchQuery?: string;
    routes?: readonly RoutePlan[];
    dateStr?: string;
  },
): { filename: string; rowCount: number } {
  const routes = options.routes || [];
  const routeNamesByShopId = buildRouteNamesByShopId(routes);
  const routeNamesByRouteId: Record<string, string> = {};
  for (const r of routes) {
    if (r.id && r.name) routeNamesByRouteId[r.id] = r.name.trim();
  }

  const csvContent = buildShopDirectoryCsv(shops, routeNamesByShopId, routeNamesByRouteId);
  const filename = buildShopExportFilename(
    options.statusFilter,
    options.searchQuery || '',
    options.dateStr,
  );

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { filename, rowCount: shops.length };
}
