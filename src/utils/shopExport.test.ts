import assert from 'node:assert/strict';
import test from 'node:test';
import type { RoutePlan, Shop } from '../types';
import {
  buildRouteNamesByShopId,
  buildShopDirectoryCsv,
  buildShopExportFilename,
  escapeCsvCell,
  SHOP_CSV_HEADERS,
} from './shopExport';

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 'shop_1',
    clientId: 'shop_1',
    shopName: 'Sri Lakshmi Mart',
    ownerName: 'Manjunath Gowda',
    phone: '9845012345',
    floorUnit: 'Shop 4',
    street: 'ITPL Main Road',
    area: 'Whitefield',
    landmark: 'Near Metro',
    town: 'Bengaluru',
    pinCode: '560066',
    lat: 12.9854,
    lng: 77.7524,
    gpsAccuracyM: 12.4,
    addressStatus: 'manual',
    photoUrl: '',
    status: 'approved',
    createdByUid: 'admin_1',
    createdByName: 'Admin Owner',
    createdByRole: 'admin',
    approvedByUid: 'admin_1',
    rejectionReason: '',
    remarks: 'Opens at 7 AM',
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

function makeRoute(overrides: Partial<RoutePlan> = {}): RoutePlan {
  return {
    id: 'route_east',
    name: 'Monday - Whitefield',
    salesmanUid: 'salesman_1',
    salesmanName: 'Ravi Kumar',
    shopIds: ['shop_1'],
    weekdays: [1, 4],
    repeat: 'weekly',
    startDate: '2026-12-07',
    createdByUid: 'admin_1',
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

test('escapeCsvCell neutralizes formula injection and escapes quotes, commas, and newlines', () => {
  assert.equal(escapeCsvCell('=SUM(A1:A5)'), "'=SUM(A1:A5)");
  assert.equal(escapeCsvCell('+cmd|calc'), "'+cmd|calc");
  assert.equal(escapeCsvCell('-100'), "'-100");
  assert.equal(escapeCsvCell('@HYPERLINK("http://evil")'), '"\'@HYPERLINK(""http://evil"")"');
  assert.equal(escapeCsvCell('Shop, "Main" Road\nFloor 2'), '"Shop, ""Main"" Road\nFloor 2"');
  assert.equal(escapeCsvCell('ಶ್ರೀ ಲಕ್ಷ್ಮಿ ಮಾರ್ಟ್'), 'ಶ್ರೀ ಲಕ್ಷ್ಮಿ ಮಾರ್ಟ್');
});

test('buildShopDirectoryCsv outputs UTF-8 BOM, exact headers, route names, and safe rows', () => {
  const routes = [
    makeRoute({ id: 'route_1', name: 'Monday - Whitefield', shopIds: ['shop_1'] }),
    makeRoute({ id: 'route_2', name: 'Thursday - East', shopIds: ['shop_1'] }),
  ];
  const byShop = buildRouteNamesByShopId(routes);
  const shops = [
    makeShop({
      id: 'shop_1',
      shopName: 'Sri Lakshmi, "Fresh" Mart',
      remarks: '=HYPERLINK("http://bad.example")',
    }),
    makeShop({
      id: 'shop_2',
      shopName: 'ಕಾವೇರಿ ಸ್ಟೋರ್ಸ್',
      status: 'pending_approval',
      lat: 0,
      lng: 0,
      gpsAccuracyM: 0,
      routeId: 'route_2',
      remarks: '',
    }),
  ];

  const csv = buildShopDirectoryCsv(shops, byShop, { route_2: 'Thursday - East' });
  assert.equal(csv.startsWith('\uFEFF'), true);

  const lines = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], SHOP_CSV_HEADERS.join(','));

  // Row 1: escaped quotes/commas, combined route names, formula-neutralized remarks, OSM map link
  assert.match(lines[1], /^"Sri Lakshmi, ""Fresh"" Mart",Manjunath Gowda,9845012345,Approved,/);
  assert.match(lines[1], /Monday - Whitefield; Thursday - East/);
  assert.match(lines[1], /"'=HYPERLINK\(""http:\/\/bad\.example""\)"/);
  assert.match(lines[1], /https:\/\/www\.openstreetmap\.org\/\?mlat=12\.985400&mlon=77\.752400#map=17\/12\.985400\/77\.752400$/);

  // Row 2: Kannada shop name preserved, Pending Approval status, fallback routeId name, empty coords/remarks/map link
  assert.match(lines[2], /^ಕಾವೇರಿ ಸ್ಟೋರ್ಸ್,/);
  assert.match(lines[2], /,Pending Approval,/);
  assert.match(lines[2], /,Thursday - East,,,,,Admin Owner,admin,$/);
});

test('buildShopExportFilename reflects active status filter, search query slug, and IST date', () => {
  assert.equal(
    buildShopExportFilename('all', '', '2026-12-30'),
    'karavali-shops-all-2026-12-30.csv',
  );
  assert.equal(
    buildShopExportFilename('pending_approval', 'Whitefield Main!', '2026-12-30'),
    'karavali-shops-pending-whitefield-main-2026-12-30.csv',
  );
  assert.equal(
    buildShopExportFilename('approved', '   ', '2026-12-30'),
    'karavali-shops-approved-2026-12-30.csv',
  );
  assert.equal(
    buildShopExportFilename('rejected', 'A very long query string that exceeds twenty four characters', '2026-12-30'),
    'karavali-shops-rejected-a-very-long-query-string-2026-12-30.csv',
  );
});
