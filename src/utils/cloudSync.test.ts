/**
 * Automated Unit & API Sync Tests — Incident B:
 * Gated Live Trusted Posting Guard (`karavali-feild-route`), Cross-Org Isolation,
 * Admin Stock Allocation, Scoped Salesman Reads (Zero Admin Cost Exposure),
 * Atomic GST Invoice + Multi-Mode Payments, Idempotency Replay, Concurrency Protection,
 * Unsold Stock Return, Cloud Sync Status Resolver, and Offline Invoice Draft Queue v2.
 *
 * NOTE ON TEST LAYER HONESTY:
 * Express HTTP & transaction tests below run against `InMemoryTxStore` + injected
 * `TokenVerifier` (NOT live Cloud Firestore). Live `karavali-feild-route` posting remains
 * fail-closed (`KARAVALI_TRUSTED_POST_MODE=live_disabled`) until owner approval.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import type {
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  Party,
  Warehouse,
} from '../businessTypes';
import type { RoutePlan, Shop } from '../types';
import type { TokenVerifier, VerifiedFirebaseToken } from '../server/authMiddleware';
import {
  evaluateTrustedServerEnv,
  type ServerDataReader,
} from '../server/firebaseAdmin';
import { createTrustedApiApp } from '../server/trustedApp';
import {
  InMemoryTxStore,
  makeStockBalanceId,
  type StockBalanceRecord,
} from './businessTransactions';
import { makeSalesmanWarehouseId } from './distributorOps';
import {
  buildCloudSalesmanDataset,
  loadOfflineInvoiceDrafts,
  OFFLINE_BIZ_DRAFTS_KEY,
  removeOfflineInvoiceDraft,
  resolveCloudSyncStatus,
  syncOfflineInvoiceDrafts,
  upsertOfflineInvoiceDraft,
  type OfflineInvoiceDraft,
} from './salesmanCloudSync';
import type { ServerCapabilitiesResponse } from './trustedApiClient';
import { TrustedClientRequestError } from './trustedApiClient';

function createInMemoryDataReader(store: InMemoryTxStore): ServerDataReader {
  return {
    async getDoc<T = Record<string, unknown>>(col: string, id: string): Promise<T | null> {
      return store.peek<T>(col, id);
    },
    async listCollection<T = Record<string, unknown>>(col: string, maxLimit = 1000): Promise<T[]> {
      return store.list<T>(col).slice(0, maxLimit);
    },
    async setDoc<T = Record<string, unknown>>(col: string, id: string, data: T): Promise<void> {
      store.seed(col, id, data);
    },
  };
}

function seedCloudSyncFixture(): InMemoryTxStore {
  const store = new InMemoryTxStore();
  const now = 1767200000000;
  const org1 = 'org_karavali_default';
  const org2 = 'org_other_distributor';

  // Users in org1 and org2
  store.seed('admins', 'uid_admin_org1', {
    uid: 'uid_admin_org1',
    email: 'admin1@karavali.invalid',
    organizationId: org1,
  });
  store.seed('users', 'uid_admin_org1', {
    uid: 'uid_admin_org1',
    email: 'admin1@karavali.invalid',
    name: 'Karavali Admin',
    role: 'admin',
    active: true,
    organizationId: org1,
  });

  store.seed('admins', 'uid_admin_org2', {
    uid: 'uid_admin_org2',
    email: 'admin2@other.invalid',
    organizationId: org2,
  });
  store.seed('users', 'uid_admin_org2', {
    uid: 'uid_admin_org2',
    email: 'admin2@other.invalid',
    name: 'Other Org Admin',
    role: 'admin',
    active: true,
    organizationId: org2,
  });

  store.seed('users', 'uid_sm_1', {
    uid: 'uid_sm_1',
    email: 'sm1@karavali.invalid',
    name: 'Mohammed Suhaid Test',
    role: 'salesman',
    active: true,
    organizationId: org1,
    assignedRouteIds: ['route_mangaluru'],
  });
  store.seed('users', 'uid_sm_2', {
    uid: 'uid_sm_2',
    email: 'sm2@karavali.invalid',
    name: 'Ramesh Test',
    role: 'salesman',
    active: true,
    organizationId: org1,
    assignedRouteIds: ['route_udupi'],
  });

  const settings: BusinessSettings = {
    id: 'default',
    businessName: 'Karavali Field Distributors',
    legalName: 'Karavali Field Distributors LLP',
    gstin: '29AABCK1234F1Z5',
    gstRegistered: true,
    stateCode: '29',
    stateName: 'Karnataka',
    addressLine1: 'Bunder Road',
    city: 'Mangaluru',
    pinCode: '575001',
    phone: '9845000000',
    email: 'billing@karavali.invalid',
    fyStartMonth: 4,
    invoicePrefix: 'KF',
    quotationPrefix: 'QT',
    orderPrefix: 'SO',
    challanPrefix: 'DC',
    creditNotePrefix: 'CN',
    purchaseOrderPrefix: 'PO',
    receiptPrefix: 'GRN',
    billPrefix: 'PB',
    debitNotePrefix: 'DN',
    invoiceTerms: 'Net 7 days',
    invoiceFooter: 'Thank you',
    bankDetails: 'SBI Mangaluru',
    upiId: 'karavali@upi',
    allowNegativeStock: false,
    maxSalesmanDiscountPct: 5,
    roundOffEnabled: true,
    updatedAtMs: now,
  };
  store.seed('businessSettings', 'default', settings);

  const warehouses: Warehouse[] = [
    {
      id: 'wh_main',
      organizationId: org1,
      name: 'Main Godown',
      code: 'MAIN',
      address: 'Mangaluru',
      isDefault: true,
      kind: 'main',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: makeSalesmanWarehouseId('uid_sm_1'),
      organizationId: org1,
      name: 'Mohammed Suhaid Test (Field Stock)',
      code: 'SM-MS',
      address: 'Field van',
      isDefault: false,
      kind: 'salesman',
      assignedSalesmanUid: 'uid_sm_1',
      assignedSalesmanName: 'Mohammed Suhaid Test',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: makeSalesmanWarehouseId('uid_sm_2'),
      organizationId: org1,
      name: 'Ramesh Test (Field Stock)',
      code: 'SM-RT',
      address: 'Field van',
      isDefault: false,
      kind: 'salesman',
      assignedSalesmanUid: 'uid_sm_2',
      assignedSalesmanName: 'Ramesh Test',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const w of warehouses) store.seed('warehouses', w.id, w);

  const route: RoutePlan = {
    id: 'route_mangaluru',
    organizationId: org1,
    name: 'Mangaluru Bunder Beat',
    salesmanUid: 'uid_sm_1',
    salesmanName: 'Mohammed Suhaid Test',
    shopIds: ['shop_bunder_1'],
    weekdays: [1],
    repeat: 'weekly',
    startDate: '2026-12-01',
    createdByUid: 'uid_admin_org1',
    createdAtMs: now,
    updatedAtMs: now,
  };
  store.seed('routes', route.id, route);

  const shop: Shop = {
    id: 'shop_bunder_1',
    clientId: 'shop_bunder_1',
    organizationId: org1,
    shopName: 'Coastal Kirana Mart',
    ownerName: 'Dinesh',
    phone: '9845111111',
    floorUnit: '',
    street: 'Car Street',
    area: 'Bunder',
    landmark: '',
    town: 'Mangaluru',
    pinCode: '575001',
    lat: 12.87,
    lng: 74.84,
    gpsAccuracyM: 8,
    addressStatus: 'manual',
    photoUrl: '',
    routeId: 'route_mangaluru',
    status: 'approved',
    createdByUid: 'uid_admin_org1',
    createdByName: 'Karavali Admin',
    createdByRole: 'admin',
    approvedByUid: 'uid_admin_org1',
    rejectionReason: '',
    createdAtMs: now,
    updatedAtMs: now,
  };
  store.seed('shops', shop.id, shop);

  const customer: Party = {
    id: 'party_coastal_1',
    organizationId: org1,
    type: 'customer',
    name: 'Coastal Kirana Mart',
    contactPerson: 'Dinesh',
    phone: '9845111111',
    email: '',
    gstin: '',
    billingAddress: 'Car Street',
    shippingAddress: 'Car Street',
    city: 'Mangaluru',
    pinCode: '575001',
    stateCode: '29',
    stateName: 'Karnataka',
    creditDays: 7,
    creditLimitPaise: 5000000,
    openingBalancePaise: 0,
    openingBalanceSide: 'dr',
    linkedShopId: 'shop_bunder_1',
    notes: '',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  };
  store.seed('parties', customer.id, customer);

  const items: BusinessItem[] = [
    {
      id: 'item_coconut_oil',
      organizationId: org1,
      kind: 'product',
      name: 'Karavali Coconut Oil 1L',
      sku: 'COIL-1L',
      barcode: '8901234567890',
      unit: 'BTL',
      hsnSac: '15131900',
      category: 'Edible Oil',
      gstClassification: 'taxable',
      gstRatePct: 5,
      sellingPricePaise: 20000, // ₹200.00
      purchaseCostPaise: 14500, // Sensitive Admin cost — MUST NEVER leak to Salesman
      defaultDiscountPct: 0,
      priceTaxMode: 'exclusive',
      trackStock: true,
      minStock: 10,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'item_jaggery',
      organizationId: org1,
      kind: 'product',
      name: 'Organic Jaggery 1Kg',
      sku: 'JAG-1KG',
      barcode: '8901234567891',
      unit: 'PKT',
      hsnSac: '17011310',
      category: 'Groceries',
      gstClassification: 'taxable',
      gstRatePct: 12,
      sellingPricePaise: 10000, // ₹100.00
      purchaseCostPaise: 7200, // Sensitive Admin cost — MUST NEVER leak to Salesman
      defaultDiscountPct: 0,
      priceTaxMode: 'exclusive',
      trackStock: true,
      minStock: 5,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const it of items) store.seed('items', it.id, it);

  const accounts: CashBankAccount[] = [
    {
      id: 'acc_cash',
      organizationId: org1,
      name: 'Cash in Hand',
      kind: 'cash',
      accountNumberMasked: '',
      ifsc: '',
      openingBalancePaise: 0,
      ledgerAccountId: '1010',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'acc_upi',
      organizationId: org1,
      name: 'Karavali UPI',
      kind: 'upi',
      accountNumberMasked: 'karavali@upi',
      ifsc: '',
      openingBalancePaise: 0,
      ledgerAccountId: '1020',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const a of accounts) store.seed('cashBankAccounts', a.id, a);

  // Seed opening stock in Main Godown (wh_main)
  const balOil: StockBalanceRecord = {
    schemaVersion: 1,
    id: makeStockBalanceId('item_coconut_oil', 'wh_main'),
    itemId: 'item_coconut_oil',
    warehouseId: 'wh_main',
    qtyOnHand: 50,
    avgUnitCostPaise: 14500,
    totalValuePaise: 50 * 14500,
    lastMovementId: 'seed_oil',
    updatedByUid: 'uid_admin_org1',
    updatedAtMs: now,
  };
  const balJag: StockBalanceRecord = {
    schemaVersion: 1,
    id: makeStockBalanceId('item_jaggery', 'wh_main'),
    itemId: 'item_jaggery',
    warehouseId: 'wh_main',
    qtyOnHand: 30,
    avgUnitCostPaise: 7200,
    totalValuePaise: 30 * 7200,
    lastMovementId: 'seed_jag',
    updatedByUid: 'uid_admin_org1',
    updatedAtMs: now,
  };
  store.seed('stockBalances', balOil.id, balOil);
  store.seed('stockBalances', balJag.id, balJag);

  return store;
}

const TOK_ADMIN_ORG1 = 'valid-token-admin-org1-00001';
const TOK_ADMIN_ORG2 = 'valid-token-admin-org2-00002';
const TOK_SM_1 = 'valid-token-salesman-1-00003';
const TOK_SM_2 = 'valid-token-salesman-2-00004';

const TEST_TOKENS: Record<string, VerifiedFirebaseToken> = {
  [TOK_ADMIN_ORG1]: {
    uid: 'uid_admin_org1',
    email: 'admin1@karavali.invalid',
    email_verified: true,
    name: 'Karavali Admin',
    role: 'admin',
    organizationId: 'org_karavali_default',
  },
  [TOK_ADMIN_ORG2]: {
    uid: 'uid_admin_org2',
    email: 'admin2@other.invalid',
    email_verified: true,
    name: 'Other Org Admin',
    role: 'admin',
    organizationId: 'org_other_distributor',
  },
  [TOK_SM_1]: {
    uid: 'uid_sm_1',
    email: 'sm1@karavali.invalid',
    email_verified: true,
    name: 'Mohammed Suhaid Test',
    role: 'salesman',
    organizationId: 'org_karavali_default',
  },
  [TOK_SM_2]: {
    uid: 'uid_sm_2',
    email: 'sm2@karavali.invalid',
    email_verified: true,
    name: 'Ramesh Test',
    role: 'salesman',
    organizationId: 'org_karavali_default',
  },
};

const testTokenVerifier: TokenVerifier = {
  async verifyIdToken(idToken: string): Promise<VerifiedFirebaseToken> {
    const found = TEST_TOKENS[idToken];
    if (!found) {
      throw Object.assign(new Error('Invalid token'), { code: 'auth/argument-error' });
    }
    return found;
  },
};

async function startHttpApp(app: ReturnType<typeof createTrustedApiApp>) {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('evaluateTrustedServerEnv enforces strict gated live_enabled for karavali-feild-route and blocks forbidden/legacy/emulator leaks', () => {
  // Default fail-closed
  const def = evaluateTrustedServerEnv({});
  assert.equal(def.enabled, false);
  assert.equal(def.mode, 'disabled');
  assert.equal(def.reasonCode, 'MODE_NOT_ENABLED');

  const explicitDisabled = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
    FIREBASE_PROJECT_ID: 'karavali-feild-route',
  });
  assert.equal(explicitDisabled.enabled, false);

  // Explicitly enabled live mode on karavali-feild-route
  const liveOk = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
    KARAVALI_TRUSTED_POST_PROJECT_ID: 'karavali-feild-route',
  });
  assert.equal(liveOk.enabled, true);
  assert.equal(liveOk.mode, 'live_enabled');
  assert.equal(liveOk.projectId, 'karavali-feild-route');
  assert.equal(liveOk.reasonCode, 'READY_LIVE_TRUSTED_POSTING');

  // Hard-blocks forbidden project
  const forbidden = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
    KARAVALI_TRUSTED_POST_PROJECT_ID: 'kinetic-surface-v4flp',
  });
  assert.equal(forbidden.enabled, false);
  assert.equal(forbidden.reasonCode, 'FORBIDDEN_PROJECT_BLOCKED');

  // Hard-blocks legacy read-only project
  const legacy = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
    KARAVALI_TRUSTED_POST_PROJECT_ID: 'karavali-feild',
  });
  assert.equal(legacy.enabled, false);
  assert.equal(legacy.reasonCode, 'LEGACY_PROJECT_BLOCKED');

  // Blocks emulator env var leaks in live mode
  const emuLeak = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
    KARAVALI_TRUSTED_POST_PROJECT_ID: 'karavali-feild-route',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
  });
  assert.equal(emuLeak.enabled, false);
  assert.equal(emuLeak.reasonCode, 'EMULATOR_HOST_IN_LIVE_MODE');

  // Preserves emulator mode for demo-karavali-feild
  const emuOk = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  });
  assert.equal(emuOk.enabled, true);
  assert.equal(emuOk.mode, 'emulator');
  assert.equal(emuOk.reasonCode, 'READY_EMULATOR');
});

test('Full trusted sync workflow: Admin stock_allocation -> Salesman scoped read (zero cost exposure) -> Multi-line GST invoice with Cash+UPI+Credit -> Idempotency replay -> Concurrency guard -> Unsold stock return', async () => {
  const store = seedCloudSyncFixture();
  const app = createTrustedApiApp({
    env: {
      KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
      KARAVALI_TRUSTED_POST_PROJECT_ID: 'karavali-feild-route',
    },
    tokenVerifier: testTokenVerifier,
    dataReader: createInMemoryDataReader(store),
    txRunner: store,
  });
  const srv = await startHttpApp(app);

  try {
    // 1. /api/health & /readyz honestly report live_enabled capability
    const healthResp = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as Record<string, unknown>;
    assert.equal(healthJson.trustedPostingCommitEnabled, true);
    assert.equal(healthJson.trustedPostingMode, 'live_enabled');
    assert.equal(healthJson.trustedPostingProjectId, 'karavali-feild-route');
    assert.equal(healthJson.trustedPostingStatus, 'live_trusted_posting_active');

    // 2. Cross-org Admin cannot allocate org1 stock (403)
    const crossOrgAlloc = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_ADMIN_ORG2}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operation: 'stock_allocation',
        idempotencyKey: 'alloc_cross_org_1',
        payload: {
          salesmanUid: 'uid_sm_1',
          itemId: 'item_coconut_oil',
          sourceWarehouseId: 'wh_main',
          qty: 5,
          movementDate: '2027-01-01',
        },
      }),
    });
    assert.equal(crossOrgAlloc.status, 403);

    // 3. Salesman cannot self-allocate stock (403)
    const selfAlloc = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_SM_1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operation: 'stock_allocation',
        idempotencyKey: 'alloc_self_1',
        payload: {
          salesmanUid: 'uid_sm_1',
          itemId: 'item_coconut_oil',
          sourceWarehouseId: 'wh_main',
          qty: 5,
          movementDate: '2027-01-01',
        },
      }),
    });
    assert.equal(selfAlloc.status, 403);

    // 4. Org1 Admin allocates 10 bottles of Coconut Oil + 6 packets of Jaggery to uid_sm_1
    for (const alloc of [
      { key: 'alloc_oil_10', itemId: 'item_coconut_oil', qty: 10 },
      { key: 'alloc_jag_6', itemId: 'item_jaggery', qty: 6 },
    ]) {
      const resp = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOK_ADMIN_ORG1}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          operation: 'stock_allocation',
          idempotencyKey: alloc.key,
          payload: {
            salesmanUid: 'uid_sm_1',
            itemId: alloc.itemId,
            sourceWarehouseId: 'wh_main',
            qty: alloc.qty,
            movementDate: '2027-01-01',
            notes: 'Morning van load',
          },
        }),
      });
      assert.equal(resp.status, 201);
    }

    // Verify Main Godown decreased & Salesman van increased
    const mainOil = store.peek<StockBalanceRecord>(
      'stockBalances',
      makeStockBalanceId('item_coconut_oil', 'wh_main'),
    );
    const vanOil = store.peek<StockBalanceRecord>(
      'stockBalances',
      makeStockBalanceId('item_coconut_oil', makeSalesmanWarehouseId('uid_sm_1')),
    );
    assert.equal(mainOil?.qtyOnHand, 40);
    assert.equal(vanOil?.qtyOnHand, 10);

    // 5. Salesman scoped read endpoints expose allocated stock with ZERO Admin cost fields
    const [catResp, stockResp, salesBeforeResp] = await Promise.all([
      fetch(`${srv.baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${TOK_SM_1}` },
      }),
      fetch(`${srv.baseUrl}/api/business/salesman/my-stock`, {
        headers: { Authorization: `Bearer ${TOK_SM_1}` },
      }),
      fetch(`${srv.baseUrl}/api/business/salesman/my-sales`, {
        headers: { Authorization: `Bearer ${TOK_SM_1}` },
      }),
    ]);
    assert.equal(catResp.status, 200);
    assert.equal(stockResp.status, 200);
    assert.equal(salesBeforeResp.status, 200);

    const catText = await catResp.text();
    const stockText = await stockResp.text();
    const salesBeforeText = await salesBeforeResp.text();

    for (const forbiddenField of [
      'purchaseCostPaise',
      'avgUnitCostPaise',
      'unitCostPaise',
      'valueDeltaPaise',
      '14500',
    ]) {
      assert.equal(catText.includes(forbiddenField), false, `catalog must not leak ${forbiddenField}`);
      assert.equal(stockText.includes(forbiddenField), false, `my-stock must not leak ${forbiddenField}`);
      assert.equal(
        salesBeforeText.includes(forbiddenField),
        false,
        `my-sales must not leak ${forbiddenField}`,
      );
    }

    const catJson = JSON.parse(catText);
    const stockJson = JSON.parse(stockText);
    const salesBeforeJson = JSON.parse(salesBeforeText);
    const oilCat = catJson.items.find((i: { id: string }) => i.id === 'item_coconut_oil');
    assert.equal(oilCat.availableQtyInMyWarehouse, 10);

    // Pure dataset mapper also guarantees zero Admin cost fields
    const ds = buildCloudSalesmanDataset({
      catalog: catJson,
      myStock: stockJson,
      mySales: salesBeforeJson,
      actorUid: 'uid_sm_1',
      actorName: 'Mohammed Suhaid Test',
    });
    assert.equal(ds.items.every((i) => i.purchaseCostPaise === 0), true);
    assert.equal(ds.stockMovements.every((m) => m.unitCostPaise === 0 && m.valueDeltaPaise === 0), true);

    // 6. Salesman submits multi-line GST invoice with Cash + UPI + Credit split
    //    (including tampered client grandTotalPaise: 1 to prove server recomputes authoritatively!)
    //    Line 1: 4 x ₹200 + 5% GST = ₹840 (84000 paise)
    //    Line 2: 2 x ₹100 + 12% GST = ₹224 (22400 paise)
    //    Expected authoritative grandTotalPaise = 106400 (₹1064.00)
    //    Split payment: Cash ₹500 (50000) + UPI ₹300 (30000) + Credit balance ₹264 (26400)
    const invoicePayload = {
      operation: 'sales_invoice',
      idempotencyKey: 'inv_sm1_idem_001',
      payload: {
        shopId: 'shop_bunder_1',
        routeId: 'route_mangaluru',
        warehouseId: makeSalesmanWarehouseId('uid_sm_1'),
        docDate: '2027-01-01',
        invoiceDiscountPct: 0,
        grandTotalPaise: 1, // Tampered client field — server MUST ignore & recompute
        notes: 'Delivered at shop',
        lines: [
          { itemId: 'item_coconut_oil', qty: 4, discountPct: 0 },
          { itemId: 'item_jaggery', qty: 2, discountPct: 0 },
        ],
        initialPayments: [
          { mode: 'cash', accountId: 'acc_cash', amountPaise: 50000, reference: '' },
          { mode: 'upi', accountId: 'acc_upi', amountPaise: 30000, reference: 'UTR12345' },
        ],
      },
    };

    const invResp1 = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_SM_1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(invoicePayload),
    });
    assert.equal(invResp1.status, 201);
    const invJson1 = (await invResp1.json()) as {
      ok: true;
      docId: string;
      docNumber: string;
      idempotentReplay: boolean;
      authoritativeGrandTotalPaise: number;
      paymentIds: string[];
    };
    assert.equal(invJson1.ok, true);
    assert.equal(invJson1.idempotentReplay, false);
    assert.equal(invJson1.authoritativeGrandTotalPaise, 106400);
    assert.equal(invJson1.paymentIds.length, 2);

    // Van stock decreased accurately: oil 10 -> 6, jaggery 6 -> 4
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_coconut_oil', makeSalesmanWarehouseId('uid_sm_1')),
      )?.qtyOnHand,
      6,
    );
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_jaggery', makeSalesmanWarehouseId('uid_sm_1')),
      )?.qtyOnHand,
      4,
    );

    // 7. Duplicate retry with identical idempotencyKey returns replay with ZERO double deduction
    const invResp2 = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_SM_1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(invoicePayload),
    });
    assert.equal(invResp2.status, 200);
    const invJson2 = (await invResp2.json()) as {
      docId: string;
      docNumber: string;
      idempotentReplay: boolean;
    };
    assert.equal(invJson2.idempotentReplay, true);
    assert.equal(invJson2.docId, invJson1.docId);
    assert.equal(invJson2.docNumber, invJson1.docNumber);
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_coconut_oil', makeSalesmanWarehouseId('uid_sm_1')),
      )?.qtyOnHand,
      6,
    );

    // 8. Concurrent invoice submissions against remaining 6 oil bottles (each requesting 4 -> total 8 > 6):
    //    Exactly one succeeds and one is rejected with 422; stock never goes negative!
    const makeConcurrentInv = (key: string) =>
      fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${TOK_SM_1}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          operation: 'sales_invoice',
          idempotencyKey: key,
          payload: {
            shopId: 'shop_bunder_1',
            routeId: 'route_mangaluru',
            warehouseId: makeSalesmanWarehouseId('uid_sm_1'),
            docDate: '2027-01-01',
            lines: [{ itemId: 'item_coconut_oil', qty: 4, discountPct: 0 }],
          },
        }),
      });

    const [c1, c2] = await Promise.all([
      makeConcurrentInv('inv_concurrent_a'),
      makeConcurrentInv('inv_concurrent_b'),
    ]);
    const statuses = [c1.status, c2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [201, 422]);
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_coconut_oil', makeSalesmanWarehouseId('uid_sm_1')),
      )?.qtyOnHand,
      2,
    );

    // 9. Salesman 2 cannot return Salesman 1's van stock (403)
    const crossSmReturn = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_SM_2}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operation: 'unsold_stock_return',
        idempotencyKey: 'ret_cross_sm_1',
        payload: {
          itemId: 'item_coconut_oil',
          fromWarehouseId: makeSalesmanWarehouseId('uid_sm_1'),
          qty: 2,
          movementDate: '2027-01-01',
        },
      }),
    });
    assert.equal(crossSmReturn.status, 403);

    // 10. Salesman 1 returns remaining 2 unsold Coconut Oil bottles to Main Godown
    const retOk = await fetch(`${srv.baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOK_SM_1}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        operation: 'unsold_stock_return',
        idempotencyKey: 'ret_sm1_oil_2',
        payload: {
          itemId: 'item_coconut_oil',
          fromWarehouseId: makeSalesmanWarehouseId('uid_sm_1'),
          qty: 2,
          movementDate: '2027-01-01',
          reason: 'End-of-day return',
        },
      }),
    });
    assert.equal(retOk.status, 201);
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_coconut_oil', makeSalesmanWarehouseId('uid_sm_1')),
      )?.qtyOnHand,
      0,
    );
    assert.equal(
      store.peek<StockBalanceRecord>(
        'stockBalances',
        makeStockBalanceId('item_coconut_oil', 'wh_main'),
      )?.qtyOnHand,
      42,
    );
  } finally {
    await srv.close();
  }
});

test('resolveCloudSyncStatus enforces strict Part 6 truthfulness invariants', () => {
  const liveCaps: ServerCapabilitiesResponse = {
    ok: true,
    trustedPostingCommitEnabled: true,
    trustedPostingMode: 'live_enabled',
    trustedPostingProjectId: 'karavali-feild-route',
    trustedPostingStatus: 'live_trusted_posting_active',
    adminProvisioningEnabled: false,
    adminProvisioningMode: 'disabled',
    userBootstrapEnabled: true,
    userBootstrapMode: 'live_bootstrap',
  };
  const disabledCaps: ServerCapabilitiesResponse = {
    ...liveCaps,
    trustedPostingCommitEnabled: false,
    trustedPostingMode: 'disabled',
    trustedPostingStatus: 'fail_closed:MODE_NOT_ENABLED',
  };

  // Preview mode -> never cloud_posting_available
  assert.equal(
    resolveCloudSyncStatus({
      authMode: 'preview',
      isOnline: true,
      firebaseProjectId: 'karavali-feild-route',
      capabilities: liveCaps,
      cloudReadVerified: true,
      cloudReadError: null,
      pendingDraftCount: 0,
      rejectedDraftCount: 0,
    }).kind,
    'preview_local',
  );

  // Disabled backend -> cloud_posting_disabled (honest)
  const disabledStatus = resolveCloudSyncStatus({
    authMode: 'firebase',
    isOnline: true,
    firebaseProjectId: 'karavali-feild-route',
    capabilities: disabledCaps,
    cloudReadVerified: false,
    cloudReadError: null,
    pendingDraftCount: 0,
    rejectedDraftCount: 0,
  });
  assert.equal(disabledStatus.kind, 'cloud_posting_disabled');
  assert.equal(disabledStatus.title, 'Cloud Posting Disabled');

  // Offline -> cloud_offline_draft_mode
  assert.equal(
    resolveCloudSyncStatus({
      authMode: 'firebase',
      isOnline: false,
      firebaseProjectId: 'karavali-feild-route',
      capabilities: liveCaps,
      cloudReadVerified: true,
      cloudReadError: null,
      pendingDraftCount: 2,
      rejectedDraftCount: 0,
    }).kind,
    'cloud_offline_draft_mode',
  );

  // Online + liveCaps, but cloudReadVerified is false -> cloud_service_unavailable (NEVER claims available or synced!)
  const errStatus = resolveCloudSyncStatus({
    authMode: 'firebase',
    isOnline: true,
    firebaseProjectId: 'karavali-feild-route',
    capabilities: liveCaps,
    cloudReadVerified: false,
    cloudReadError: '503 timeout',
    pendingDraftCount: 0,
    rejectedDraftCount: 0,
  });
  assert.equal(errStatus.kind, 'cloud_service_unavailable');
  assert.equal(errStatus.title, 'Cloud Service Unavailable');

  // All 4 gates pass -> cloud_posting_available (NEVER globally claims "Synced with Cloud Firestore")
  const okStatus = resolveCloudSyncStatus({
    authMode: 'firebase',
    isOnline: true,
    firebaseProjectId: 'karavali-feild-route',
    capabilities: liveCaps,
    cloudReadVerified: true,
    cloudReadError: null,
    pendingDraftCount: 0,
    rejectedDraftCount: 0,
  });
  assert.equal(okStatus.kind, 'cloud_posting_available');
  assert.match(okStatus.title, /^Cloud Posting Available/);
  assert.equal(okStatus.title.includes('Synced with'), false);
  assert.equal(okStatus.canCommitCloud, true);
  assert.equal(okStatus.usingPreviewFallback, false);
});

test('syncOfflineInvoiceDrafts transitions drafts cleanly across syncing, synced, rejected (422), and failed_retry (503) while preserving idempotencyKey', async () => {
  const baseDraft = (id: string, key: string): OfflineInvoiceDraft => ({
    draftId: id,
    idempotencyKey: key,
    ownerUid: 'uid_sm_1',
    organizationId: 'org_karavali_default',
    shopId: 'shop_bunder_1',
    shopName: 'Coastal Kirana Mart',
    routeId: 'route_mangaluru',
    warehouseId: makeSalesmanWarehouseId('uid_sm_1'),
    docDate: '2027-01-01',
    invoiceDiscountPct: 0,
    notes: '',
    lines: [
      {
        itemId: 'item_coconut_oil',
        itemName: 'Karavali Coconut Oil 1L',
        sku: 'COIL-1L',
        unit: 'BTL',
        qty: 2,
        unitPricePaise: 20000,
        discountPct: 0,
      },
    ],
    initialPayments: [],
    estimatedGrandTotalPaise: 42000,
    state: 'awaiting_sync',
    retryCount: 0,
    lastError: '',
    createdAtMs: 1767200000000,
    updatedAtMs: 1767200000000,
  });

  const drafts = [
    baseDraft('draft_ok', 'idem_ok_1'),
    baseDraft('draft_rej', 'idem_rej_2'),
    baseDraft('draft_net', 'idem_net_3'),
  ];

  const statesByDraft = new Map<string, OfflineInvoiceDraft['state'][]>();
  const usedKeys: string[] = [];

  const summary = await syncOfflineInvoiceDrafts({
    drafts,
    commitFn: async (env) => {
      usedKeys.push(env.idempotencyKey);
      if (env.idempotencyKey === 'idem_ok_1') {
        return {
          ok: true,
          operation: 'sales_invoice',
          idempotentReplay: false,
          docId: 'doc_cloud_1',
          docNumber: 'KF-2026-27-0001',
        };
      }
      if (env.idempotencyKey === 'idem_rej_2') {
        throw new TrustedClientRequestError(422, 'INSUFFICIENT_STOCK', 'Insufficient van stock');
      }
      throw new TrustedClientRequestError(503, 'TRUSTED_POSTING_UNAVAILABLE', 'Temporary outage');
    },
    onDraftUpdated: (d) => {
      const list = statesByDraft.get(d.draftId) ?? [];
      list.push(d.state);
      statesByDraft.set(d.draftId, list);
    },
  });

  assert.deepEqual(usedKeys, ['idem_ok_1', 'idem_rej_2', 'idem_net_3']);
  assert.equal(summary.syncedCount, 1);
  assert.equal(summary.rejectedCount, 1);
  assert.equal(summary.failedCount, 1);
  assert.deepEqual(statesByDraft.get('draft_ok'), ['syncing', 'synced']);
  assert.deepEqual(statesByDraft.get('draft_rej'), ['syncing', 'rejected']);
  assert.deepEqual(statesByDraft.get('draft_net'), ['syncing', 'failed_retry']);
});

test('Phase 5.12.2: canonical env contract rejects KARAVALI_ADMIN_PROJECT_ID for live financial posting', () => {
  const wrongVar = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'live_enabled',
    KARAVALI_ADMIN_PROJECT_ID: 'karavali-feild-route',
  });
  assert.equal(wrongVar.enabled, false);
  assert.equal(wrongVar.reasonCode, 'PROJECT_NOT_ALLOWED');
});

test('Phase 5.12.2: Offline Queue v2 isolates drafts by ownerUid + organizationId, strips secrets, preserves drafts across sign-out, and deduplicates reconnect sync', async () => {
  // Lightweight in-memory localStorage mock for Node test environment
  const backing = new Map<string, string>();
  const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
  (globalThis as { localStorage?: Storage }).localStorage = {
    get length() {
      return backing.size;
    },
    clear: () => backing.clear(),
    getItem: (k: string) => backing.get(k) ?? null,
    key: (i: number) => Array.from(backing.keys())[i] ?? null,
    removeItem: (k: string) => backing.delete(k),
    setItem: (k: string, v: string) => {
      backing.set(k, v);
    },
  };

  try {
    const draftA = {
      draftId: 'draft_user_a',
      idempotencyKey: 'idem_shared_device_1',
      ownerUid: 'uid_sm_1',
      organizationId: 'org_karavali_default',
      shopId: 'shop_bunder_1',
      shopName: 'Coastal Kirana Mart',
      warehouseId: makeSalesmanWarehouseId('uid_sm_1'),
      docDate: '2027-01-01',
      invoiceDiscountPct: 0,
      notes: 'Offline bill A',
      lines: [
        {
          itemId: 'item_coconut_oil',
          itemName: 'Karavali Coconut Oil 1L',
          sku: 'COIL-1L',
          unit: 'BTL',
          qty: 1,
          unitPricePaise: 20000,
          discountPct: 0,
        },
      ],
      initialPayments: [],
      estimatedGrandTotalPaise: 21000,
      state: 'awaiting_sync' as const,
      retryCount: 0,
      lastError: '',
      createdAtMs: 1767200000000,
      updatedAtMs: 1767200000000,
      // Attempt to inject a forbidden secret field — must be stripped on save!
      accessToken: 'SHOULD_NEVER_BE_STORED_SECRET',
    } as unknown as OfflineInvoiceDraft;

    const draftB: OfflineInvoiceDraft = {
      ...draftA,
      draftId: 'draft_user_b',
      idempotencyKey: 'idem_shared_device_2',
      ownerUid: 'uid_sm_2',
      organizationId: 'org_karavali_default',
      warehouseId: makeSalesmanWarehouseId('uid_sm_2'),
    };

    const draftOtherOrg: OfflineInvoiceDraft = {
      ...draftA,
      draftId: 'draft_other_org',
      idempotencyKey: 'idem_shared_device_3',
      ownerUid: 'uid_sm_1',
      organizationId: 'org_other_distributor',
    };

    upsertOfflineInvoiceDraft(draftA);
    upsertOfflineInvoiceDraft(draftB);
    upsertOfflineInvoiceDraft(draftOtherOrg);

    // 1. Secret field was stripped before persistence
    const rawStored = backing.get(OFFLINE_BIZ_DRAFTS_KEY) || '';
    assert.equal(rawStored.includes('SHOULD_NEVER_BE_STORED_SECRET'), false);

    // 2. User B cannot see User A's or other org's drafts; User A org1 sees only org1
    const userADrafts = loadOfflineInvoiceDrafts('uid_sm_1', 'org_karavali_default');
    const userBDrafts = loadOfflineInvoiceDrafts('uid_sm_2', 'org_karavali_default');
    assert.equal(userADrafts.length, 1);
    assert.equal(userADrafts[0].draftId, 'draft_user_a');
    assert.equal(userBDrafts.length, 1);
    assert.equal(userBDrafts[0].draftId, 'draft_user_b');

    // 3. User B trying to delete User A's draft is a no-op (User A's draft preserved across sign-out!)
    removeOfflineInvoiceDraft('draft_user_a', 'uid_sm_2', 'org_karavali_default');
    assert.equal(loadOfflineInvoiceDrafts('uid_sm_1', 'org_karavali_default').length, 1);

    // 4. Syncing with User B's expectedOwnerUid skips User A's draft completely
    const submittedKeys: string[] = [];
    const crossSummary = await syncOfflineInvoiceDrafts({
      drafts: [userADrafts[0]],
      expectedOwnerUid: 'uid_sm_2',
      expectedOrganizationId: 'org_karavali_default',
      getActiveOwnerUid: () => 'uid_sm_2',
      commitFn: async (env) => {
        submittedKeys.push(env.idempotencyKey);
        return {
          ok: true,
          operation: 'sales_invoice',
          idempotentReplay: false,
          docId: 'should_not_commit',
          docNumber: 'NOPE',
        };
      },
      onDraftUpdated: () => {},
    });
    assert.equal(crossSummary.syncedCount, 0);
    assert.equal(crossSummary.skippedCount, 1);
    assert.equal(submittedKeys.length, 0);

    // 5. Concurrent reconnect calls for User A submit idem_shared_device_1 ONCE (deduplicated)
    let commitCalls = 0;
    const [r1, r2] = await Promise.all([
      syncOfflineInvoiceDrafts({
        drafts: [userADrafts[0]],
        expectedOwnerUid: 'uid_sm_1',
        expectedOrganizationId: 'org_karavali_default',
        getActiveOwnerUid: () => 'uid_sm_1',
        commitFn: async () => {
          commitCalls += 1;
          await new Promise((r) => setTimeout(r, 20));
          return {
            ok: true,
            operation: 'sales_invoice',
            idempotentReplay: false,
            docId: 'inv_confirmed_1',
            docNumber: 'KF-2026-27-0009',
          };
        },
        onDraftUpdated: (d) => {
          upsertOfflineInvoiceDraft(d);
        },
      }),
      syncOfflineInvoiceDrafts({
        drafts: [userADrafts[0]],
        expectedOwnerUid: 'uid_sm_1',
        expectedOrganizationId: 'org_karavali_default',
        getActiveOwnerUid: () => 'uid_sm_1',
        commitFn: async () => {
          commitCalls += 1;
          return {
            ok: true,
            operation: 'sales_invoice',
            idempotentReplay: false,
            docId: 'inv_confirmed_dup',
            docNumber: 'KF-2026-27-0010',
          };
        },
        onDraftUpdated: () => {},
      }),
    ]);
    assert.equal(commitCalls, 1, 'Concurrent reconnect sync must deduplicate by idempotencyKey');
    assert.equal(r1.syncedCount + r2.syncedCount, 1);
    assert.equal(r1.skippedCount + r2.skippedCount, 1);
    const reloadedA = loadOfflineInvoiceDrafts('uid_sm_1', 'org_karavali_default');
    assert.equal(reloadedA[0].state, 'synced');
    assert.equal(reloadedA[0].serverDocNumber, 'KF-2026-27-0009');
  } finally {
    if (prevStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    } else {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  }
});

