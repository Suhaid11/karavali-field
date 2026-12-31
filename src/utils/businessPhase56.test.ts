/**
 * Phase 5.6 — Automated Unit, Server Boundary, RBAC, Trusted Posting, Salesman Read Model,
 * and Quotation Draft Lifecycle Test Suite.
 *
 * NOTE ON TEST LAYER HONESTY:
 * This suite runs in Node.js with `InMemoryTxStore` + a real Express HTTP server + injected
 * TokenVerifier (NOT real Cloud Firestore Emulator). Real Firebase Auth Emulator token verification
 * runs separately in `tests/emulator/auth.emulator.test.mjs`; real Cloud Firestore Emulator
 * transactions run in `tests/emulator/trusted.server.e2e.test.mjs` (requires JDK 25+).
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import type {
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  JournalEntry,
  Party,
  PaymentRecord,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes';
import type { RoutePlan, Shop } from '../types';
import {
  evaluateTrustedServerEnv,
  type ServerDataReader,
} from '../server/firebaseAdmin';
import type { TokenVerifier, VerifiedFirebaseToken } from '../server/authMiddleware';
import { createTrustedApiApp, type SafeApiAuditEntry } from '../server/trustedApp';
import {
  InMemoryTxStore,
  makeStockBalanceId,
  postSalesInvoiceTx,
  reconcileStockBalancesFromLedger,
  type StockBalanceRecord,
} from './businessTransactions';
import { makeSalesmanWarehouseId } from './distributorOps';
import { calculateDocumentTotals, makePartySnapshot, makeSellerSnapshot } from './billing';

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

function seedFixtureStore(): InMemoryTxStore {
  const store = new InMemoryTxStore();
  const now = 1766970000000;

  // Users & Admins (synthetic non-production identities only)
  store.seed('admins', 'uid_admin', { uid: 'uid_admin', email: 'admin.test@karavali-field.invalid' });
  store.seed('users', 'uid_admin', {
    uid: 'uid_admin',
    email: 'admin.test@karavali-field.invalid',
    name: 'Admin Tester',
    role: 'admin',
    active: true,
  });
  store.seed('users', 'uid_salesman_a', {
    uid: 'uid_salesman_a',
    email: 'salesman-a.test@karavali-field.invalid',
    name: 'Arjun Test',
    role: 'salesman',
    active: true,
    assignedRouteIds: ['route_a'],
  });
  store.seed('users', 'uid_salesman_b', {
    uid: 'uid_salesman_b',
    email: 'salesman-b.test@karavali-field.invalid',
    name: 'Nagaraj Test',
    role: 'salesman',
    active: true,
    assignedRouteIds: ['route_b'],
  });
  store.seed('users', 'uid_pending', {
    uid: 'uid_pending',
    email: 'pending.test@karavali-field.invalid',
    name: 'Pending User',
    role: 'salesman',
    active: false,
    status: 'pending',
  });
  store.seed('users', 'uid_conflict', {
    uid: 'uid_conflict',
    email: 'conflict.test@karavali-field.invalid',
    name: 'Conflict User',
    role: 'salesman',
    active: true,
  });

  // Business Settings
  const settings: BusinessSettings = {
    id: 'default',
    businessName: 'Karavali Traders Test',
    legalName: 'Karavali Traders Test LLP',
    gstin: '29AABCK1234F1Z5',
    gstRegistered: true,
    stateCode: '29',
    stateName: 'Karnataka',
    addressLine1: 'Bunder Road',
    city: 'Mangaluru',
    pinCode: '575001',
    phone: '9845000000',
    email: 'billing@karavali-field.invalid',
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

  // Warehouses (Main, Salesman A, Salesman B, Quarantine)
  const warehouses: Warehouse[] = [
    {
      id: 'wh_main',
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
      id: makeSalesmanWarehouseId('uid_salesman_a'),
      name: 'Arjun Test (Field Stock)',
      code: 'SM-AT',
      address: 'Field custody',
      isDefault: false,
      kind: 'salesman',
      assignedSalesmanUid: 'uid_salesman_a',
      assignedSalesmanName: 'Arjun Test',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: makeSalesmanWarehouseId('uid_salesman_b'),
      name: 'Nagaraj Test (Field Stock)',
      code: 'SM-NT',
      address: 'Field custody',
      isDefault: false,
      kind: 'salesman',
      assignedSalesmanUid: 'uid_salesman_b',
      assignedSalesmanName: 'Nagaraj Test',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'wh_quarantine',
      name: 'Damaged / Quarantine',
      code: 'QUAR',
      address: 'Mangaluru',
      isDefault: false,
      kind: 'quarantine',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const w of warehouses) store.seed('warehouses', w.id, w);

  // Routes & Shops
  const routeA: RoutePlan = {
    id: 'route_a',
    name: 'Mangaluru Central',
    salesmanUid: 'uid_salesman_a',
    salesmanName: 'Arjun Test',
    shopIds: ['shop_a1'],
    weekdays: [1],
    repeat: 'weekly',
    startDate: '2026-12-01',
    createdByUid: 'uid_admin',
    createdAtMs: now,
    updatedAtMs: now,
  };
  const routeB: RoutePlan = {
    id: 'route_b',
    name: 'Udupi North',
    salesmanUid: 'uid_salesman_b',
    salesmanName: 'Nagaraj Test',
    shopIds: ['shop_b1'],
    weekdays: [2],
    repeat: 'weekly',
    startDate: '2026-12-01',
    createdByUid: 'uid_admin',
    createdAtMs: now,
    updatedAtMs: now,
  };
  store.seed('routes', routeA.id, routeA);
  store.seed('routes', routeB.id, routeB);

  const shopA1: Shop = {
    id: 'shop_a1',
    clientId: 'shop_a1',
    shopName: 'Lakshmi Kirana',
    ownerName: 'Ramesh',
    phone: '9845001111',
    floorUnit: '',
    street: 'Car Street',
    area: 'Mangaluru',
    landmark: '',
    town: 'Mangaluru',
    pinCode: '575001',
    lat: 12.87,
    lng: 74.84,
    gpsAccuracyM: 10,
    addressStatus: 'manual',
    photoUrl: '',
    routeId: 'route_a',
    status: 'approved',
    createdByUid: 'uid_admin',
    createdByName: 'Admin Tester',
    createdByRole: 'admin',
    approvedByUid: 'uid_admin',
    rejectionReason: '',
    createdAtMs: now,
    updatedAtMs: now,
  };
  const shopB1: Shop = {
    id: 'shop_b1',
    clientId: 'shop_b1',
    shopName: 'Udupi Supermart',
    ownerName: 'Suresh',
    phone: '9845002222',
    floorUnit: '',
    street: 'Kunjibettu',
    area: 'Udupi',
    landmark: '',
    town: 'Udupi',
    pinCode: '576102',
    lat: 13.34,
    lng: 74.74,
    gpsAccuracyM: 10,
    addressStatus: 'manual',
    photoUrl: '',
    routeId: 'route_b',
    status: 'approved',
    createdByUid: 'uid_admin',
    createdByName: 'Admin Tester',
    createdByRole: 'admin',
    approvedByUid: 'uid_admin',
    rejectionReason: '',
    createdAtMs: now,
    updatedAtMs: now,
  };
  store.seed('shops', shopA1.id, shopA1);
  store.seed('shops', shopB1.id, shopB1);

  // Parties (Customers + Supplier)
  const parties: Party[] = [
    {
      id: 'party_cust_a',
      type: 'customer',
      name: 'Lakshmi Kirana',
      contactPerson: 'Ramesh',
      phone: '9845001111',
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
      linkedShopId: 'shop_a1',
      notes: '',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'party_cust_b',
      type: 'customer',
      name: 'Udupi Supermart',
      contactPerson: 'Suresh',
      phone: '9845002222',
      email: '',
      gstin: '',
      billingAddress: 'Kunjibettu',
      shippingAddress: 'Kunjibettu',
      city: 'Udupi',
      pinCode: '576102',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 7,
      creditLimitPaise: 5000000,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      linkedShopId: 'shop_b1',
      notes: '',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'party_sup_1',
      type: 'supplier',
      name: 'Coastal Agro Mills',
      contactPerson: 'Mahesh',
      phone: '9845003333',
      email: '',
      gstin: '29AABCC9999K1Z2',
      billingAddress: 'Baikampady',
      shippingAddress: 'Baikampady',
      city: 'Mangaluru',
      pinCode: '575011',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 15,
      creditLimitPaise: 0,
      openingBalancePaise: 0,
      openingBalanceSide: 'cr',
      notes: '',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const p of parties) store.seed('parties', p.id, p);

  // Items (includes sensitive purchaseCostPaise that MUST NEVER leak to Salesmen)
  const items: BusinessItem[] = [
    {
      id: 'item_oil',
      kind: 'product',
      name: 'Sunflower Oil 1L',
      sku: 'OIL-1L',
      barcode: '890123456001',
      unit: 'BTL',
      hsnSac: '1512',
      category: 'Oils',
      gstClassification: 'taxable',
      gstRatePct: 5,
      sellingPricePaise: 15000, // ₹150.00
      purchaseCostPaise: 11850, // ₹118.50 — SENSITIVE ADMIN-ONLY COST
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
      id: 'item_rice',
      kind: 'product',
      name: 'Sona Masoori Rice 25kg',
      sku: 'RICE-25',
      barcode: '890123456002',
      unit: 'BAG',
      hsnSac: '1006',
      category: 'Grains',
      gstClassification: 'exempt',
      gstRatePct: 0,
      sellingPricePaise: 120000, // ₹1200.00
      purchaseCostPaise: 99500, // ₹995.00 — SENSITIVE ADMIN-ONLY COST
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

  // Cash / UPI / Bank accounts
  const accounts: CashBankAccount[] = [
    {
      id: 'acc_cash',
      name: 'Cash Drawer',
      kind: 'cash',
      accountNumberMasked: '',
      ifsc: '',
      openingBalancePaise: 500000,
      ledgerAccountId: '1010',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'acc_upi',
      name: 'SBI Business UPI',
      kind: 'upi',
      accountNumberMasked: '****4421',
      ifsc: 'SBIN0001234',
      openingBalancePaise: 1000000,
      ledgerAccountId: '1020',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
    {
      id: 'acc_bank',
      name: 'HDFC Current A/c',
      kind: 'bank',
      accountNumberMasked: '****8890',
      ifsc: 'HDFC0001122',
      openingBalancePaise: 2500000,
      ledgerAccountId: '1020',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    },
  ];
  for (const acc of accounts) store.seed('cashBankAccounts', acc.id, acc);

  return store;
}

function createMockTokenVerifier(): TokenVerifier {
  const tokenMap: Record<string, VerifiedFirebaseToken> = {
    'valid-admin-token-0000001': { uid: 'uid_admin', email: 'admin.test@karavali-field.invalid', role: 'admin' },
    'valid-salesman-a-token-01': { uid: 'uid_salesman_a', email: 'salesman-a.test@karavali-field.invalid', role: 'salesman' },
    'valid-salesman-b-token-02': { uid: 'uid_salesman_b', email: 'salesman-b.test@karavali-field.invalid', role: 'salesman' },
    'valid-pending-token-00003': { uid: 'uid_pending', email: 'pending.test@karavali-field.invalid', role: 'salesman' },
    'valid-conflict-token-0004': { uid: 'uid_conflict', email: 'conflict.test@karavali-field.invalid', role: 'admin' },
    'valid-unknown-token-00005': { uid: 'uid_ghost', email: 'ghost.test@karavali-field.invalid' },
  };
  return {
    async verifyIdToken(token: string) {
      if (token === 'revoked-token-000000000001') {
        const err = new Error('ID token has been revoked.') as Error & { code: string };
        err.code = 'auth/id-token-revoked';
        throw err;
      }
      if (token === 'expired-token-000000000001') {
        const err = new Error('ID token has expired.') as Error & { code: string };
        err.code = 'auth/id-token-expired';
        throw err;
      }
      if (token === 'disabled-token-00000000001') {
        const err = new Error('User record is disabled.') as Error & { code: string };
        err.code = 'auth/user-disabled';
        throw err;
      }
      const matched = tokenMap[token];
      if (!matched) {
        const err = new Error('Invalid token signature.') as Error & { code: string };
        err.code = 'auth/argument-error';
        throw err;
      }
      return matched;
    },
  };
}

async function startTestServer(app: ReturnType<typeof createTrustedApiApp>): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function reqJson(
  baseUrl: string,
  method: 'GET' | 'POST',
  path: string,
  options: { token?: string; body?: unknown; contentType?: string; origin?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.origin) headers.Origin = options.origin;
  if (method === 'POST') {
    headers['Content-Type'] = options.contentType ?? 'application/json';
  }
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: options.body !== undefined ? (typeof options.body === 'string' ? options.body : JSON.stringify(options.body)) : undefined,
  });
  const text = await resp.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: resp.status, json, rawText: text };
}

test('Phase 5.6 Env Guard: fail-closed matrix blocks production, forbidden project, remote hosts, and missing emulators', () => {
  assert.equal(evaluateTrustedServerEnv({}).enabled, false);
  assert.equal(evaluateTrustedServerEnv({}).reasonCode, 'MODE_NOT_ENABLED');

  // Production project karavali-feild ALWAYS hard-blocked
  const prodRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'karavali-feild',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  });
  assert.equal(prodRes.enabled, false);
  assert.equal(prodRes.reasonCode, 'PRODUCTION_PROJECT_BLOCKED');

  // Forbidden project kinetic-surface-v4flp ALWAYS hard-blocked
  const forbiddenRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    GCLOUD_PROJECT: 'kinetic-surface-v4flp',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  });
  assert.equal(forbiddenRes.enabled, false);
  assert.equal(forbiddenRes.reasonCode, 'FORBIDDEN_PROJECT_BLOCKED');

  // Remote host blocked
  const remoteRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    FIRESTORE_EMULATOR_HOST: '10.0.0.5:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  });
  assert.equal(remoteRes.enabled, false);
  assert.equal(remoteRes.reasonCode, 'INVALID_FIRESTORE_EMULATOR_HOST');

  // Protocol prefix in Auth emulator host blocked
  const protoRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: 'http://127.0.0.1:9099',
  });
  assert.equal(protoRes.enabled, false);
  assert.equal(protoRes.reasonCode, 'INVALID_AUTH_EMULATOR_HOST');

  // GOOGLE_APPLICATION_CREDENTIALS blocked in emulator mode
  const credRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    GOOGLE_APPLICATION_CREDENTIALS: '/tmp/fake-key.json',
  });
  assert.equal(credRes.enabled, false);
  assert.equal(credRes.reasonCode, 'PRODUCTION_CREDENTIALS_BLOCKED');

  // Verified local demo-karavali-feild passes
  const okRes = evaluateTrustedServerEnv({
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
    FIRESTORE_EMULATOR_HOST: '127.0.0.1:8085',
    FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
  });
  assert.equal(okRes.enabled, true);
  assert.equal(okRes.projectId, 'demo-karavali-feild');
});

test('Phase 5.6 Fail-Closed Default Server: commit and salesman read APIs return HTTP 503 when disabled', async () => {
  const app = createTrustedApiApp({ env: {} });
  const srv = await startTestServer(app);
  try {
    const health = await reqJson(srv.baseUrl, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.trustedPostingCommitEnabled, false);

    const commitRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      body: { operation: 'sales_invoice', idempotencyKey: 'k1', payload: {} },
    });
    assert.equal(commitRes.status, 503);
    assert.equal(commitRes.json.code, 'TRUSTED_POSTING_UNAVAILABLE');

    const readRes = await reqJson(srv.baseUrl, 'GET', '/api/business/salesman/catalog');
    assert.equal(readRes.status, 503);
    assert.equal(readRes.json.code, 'TRUSTED_POSTING_UNAVAILABLE');
  } finally {
    await srv.close();
  }
});

test('Phase 5.6 Auth & RBAC Middleware: rejects missing, malformed, invalid, expired, revoked, disabled, pending, unknown, and role-conflicting tokens', async () => {
  const store = seedFixtureStore();
  const auditLogs: SafeApiAuditEntry[] = [];
  const app = createTrustedApiApp({
    tokenVerifier: createMockTokenVerifier(),
    txRunner: store,
    dataReader: createInMemoryDataReader(store),
    onSafeAuditLog: (e) => auditLogs.push(e),
  });
  const srv = await startTestServer(app);

  try {
    const cases: Array<{ label: string; token?: string; expectedStatus: number; expectedCode: string }> = [
      { label: 'missing token', token: undefined, expectedStatus: 401, expectedCode: 'AUTH_TOKEN_MISSING' },
      { label: 'short malformed token', token: 'short', expectedStatus: 401, expectedCode: 'AUTH_TOKEN_MALFORMED' },
      { label: 'invalid signature', token: 'forged-token-0000000000001', expectedStatus: 401, expectedCode: 'AUTH_TOKEN_INVALID' },
      { label: 'expired token', token: 'expired-token-000000000001', expectedStatus: 401, expectedCode: 'AUTH_TOKEN_EXPIRED' },
      { label: 'revoked token', token: 'revoked-token-000000000001', expectedStatus: 401, expectedCode: 'AUTH_TOKEN_REVOKED' },
      { label: 'disabled user', token: 'disabled-token-00000000001', expectedStatus: 401, expectedCode: 'AUTH_USER_DISABLED' },
      { label: 'pending/inactive user', token: 'valid-pending-token-00003', expectedStatus: 403, expectedCode: 'USER_INACTIVE_OR_PENDING' },
      { label: 'unknown user profile', token: 'valid-unknown-token-00005', expectedStatus: 403, expectedCode: 'USER_NOT_FOUND' },
      { label: 'role claim conflict (token=admin vs firestore=salesman)', token: 'valid-conflict-token-0004', expectedStatus: 403, expectedCode: 'ROLE_CONFLICT' },
    ];

    for (const c of cases) {
      const res = await reqJson(srv.baseUrl, 'GET', '/api/business/salesman/catalog', { token: c.token });
      assert.equal(res.status, c.expectedStatus, `${c.label}: expected ${c.expectedStatus}, got ${res.status}`);
      assert.equal(res.json.code, c.expectedCode, `${c.label}: expected ${c.expectedCode}, got ${String(res.json.code)}`);
    }

    // Also verify non-JSON content-type rejected with 415 and disallowed Origin rejected with 403
    const badCt = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: 'valid-admin-token-0000001',
      contentType: 'text/plain',
      body: 'not json',
    });
    assert.equal(badCt.status, 415);

    const badOrigin = await reqJson(srv.baseUrl, 'GET', '/api/business/salesman/catalog', {
      token: 'valid-salesman-a-token-01',
      origin: 'https://evil-attacker.example',
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.json.code, 'ORIGIN_NOT_ALLOWED');

    // Phase 5.7 strict Admin checks: claim + admins/{uid} + active admin users/{uid} must ALL hold
    store.seed('users', 'uid_admin_nodir', {
      uid: 'uid_admin_nodir',
      email: 'admin-nodir@karavali-field.invalid',
      name: 'Admin No Dir',
      role: 'admin',
      active: true,
    });
    store.seed('admins', 'uid_admin_noclaim', { uid: 'uid_admin_noclaim', email: 'admin-noclaim@karavali-field.invalid' });
    store.seed('users', 'uid_admin_noclaim', {
      uid: 'uid_admin_noclaim',
      email: 'admin-noclaim@karavali-field.invalid',
      name: 'Admin No Claim',
      role: 'admin',
      active: true,
    });
    store.seed('admins', 'uid_admin_inactive', { uid: 'uid_admin_inactive', email: 'admin-inactive@karavali-field.invalid' });
    store.seed('users', 'uid_admin_inactive', {
      uid: 'uid_admin_inactive',
      email: 'admin-inactive@karavali-field.invalid',
      name: 'Inactive Admin',
      role: 'admin',
      active: false,
    });
    store.seed('admins', 'uid_admin_orphan', { uid: 'uid_admin_orphan', email: 'admin-orphan@karavali-field.invalid' });

    const strictApp = createTrustedApiApp({
      tokenVerifier: {
        async verifyIdToken(token: string) {
          if (token === 'admin-nodir-token-000001') return { uid: 'uid_admin_nodir', role: 'admin' };
          if (token === 'admin-noclaim-token-0001') return { uid: 'uid_admin_noclaim' };
          if (token === 'admin-inactive-token-001') return { uid: 'uid_admin_inactive', role: 'admin' };
          if (token === 'admin-orphan-token-00001') return { uid: 'uid_admin_orphan', role: 'admin' };
          throw new Error('bad token');
        },
      },
      txRunner: store,
      dataReader: createInMemoryDataReader(store),
    });
    const strictSrv = await startTestServer(strictApp);
    try {
      const r1 = await reqJson(strictSrv.baseUrl, 'GET', '/api/business/salesman/catalog', { token: 'admin-nodir-token-000001' });
      assert.equal(r1.status, 403);
      assert.equal(r1.json.code, 'ROLE_CONFLICT');

      const r2 = await reqJson(strictSrv.baseUrl, 'GET', '/api/business/salesman/catalog', { token: 'admin-noclaim-token-0001' });
      assert.equal(r2.status, 403);
      assert.equal(r2.json.code, 'ROLE_CONFLICT');

      const r3 = await reqJson(strictSrv.baseUrl, 'GET', '/api/business/salesman/catalog', { token: 'admin-inactive-token-001' });
      assert.equal(r3.status, 403);
      assert.equal(r3.json.code, 'USER_INACTIVE_OR_PENDING');

      const r4 = await reqJson(strictSrv.baseUrl, 'GET', '/api/business/salesman/catalog', { token: 'admin-orphan-token-00001' });
      assert.equal(r4.status, 403);
      assert.equal(r4.json.code, 'USER_NOT_FOUND');
    } finally {
      await strictSrv.close();
    }

    // Audit entries never expose tokens
    assert.ok(auditLogs.length >= cases.length);
    assert.equal(JSON.stringify(auditLogs).includes('valid-admin-token'), false);
  } finally {
    await srv.close();
  }
});

test('Phase 5.6 End-to-End Trusted Posting Lifecycle: all 12 allowlisted operations, atomic split payment, tamper rejection, cross-salesman isolation, and balanced GL', async () => {
  const store = seedFixtureStore();
  const app = createTrustedApiApp({
    tokenVerifier: createMockTokenVerifier(),
    txRunner: store,
    dataReader: createInMemoryDataReader(store),
  });
  const srv = await startTestServer(app);
  const ADMIN = 'valid-admin-token-0000001';
  const SM_A = 'valid-salesman-a-token-01';
  const SM_B = 'valid-salesman-b-token-02';

  try {
    // 1. Opening stock (Admin succeeds; Salesman forbidden)
    const smOpen = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'opening_stock',
        idempotencyKey: 'open_sm_denied',
        payload: { itemId: 'item_oil', warehouseId: 'wh_main', qty: 50, unitCostPaise: 11850 },
      },
    });
    assert.equal(smOpen.status, 403);

    const adminOpen = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'opening_stock',
        idempotencyKey: 'open_oil_main_1',
        payload: { itemId: 'item_oil', warehouseId: 'wh_main', qty: 50, unitCostPaise: 11850, movementDate: '2026-12-29' },
      },
    });
    assert.equal(adminOpen.status, 201);
    assert.equal(adminOpen.json.ok, true);

    // 2. Purchase bill (Admin adds +20 units to Main Warehouse)
    const pbRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'purchase_bill',
        idempotencyKey: 'pb_001',
        payload: {
          partyId: 'party_sup_1',
          warehouseId: 'wh_main',
          supplierInvoiceNo: 'SUP-INV-2026-01',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 20, unitPricePaise: 12000 }],
        },
      },
    });
    assert.equal(pbRes.status, 201);

    // 3. Purchase return / Debit note (Admin returns 5 units to supplier)
    const dnRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'debit_note',
        idempotencyKey: 'dn_001',
        payload: {
          partyId: 'party_sup_1',
          warehouseId: 'wh_main',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 5, unitPricePaise: 12000 }],
        },
      },
    });
    assert.equal(dnRes.status, 201);
    // Main warehouse now has 50 + 20 - 5 = 65 units

    // 4. Stock allocation (Admin allocates 20 units to Salesman A, 10 to Salesman B)
    const allocA = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'stock_allocation',
        idempotencyKey: 'alloc_a_1',
        payload: { itemId: 'item_oil', salesmanUid: 'uid_salesman_a', qty: 20, movementDate: '2026-12-29' },
      },
    });
    assert.equal(allocA.status, 201);

    const allocB = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'stock_allocation',
        idempotencyKey: 'alloc_b_1',
        payload: { itemId: 'item_oil', salesmanUid: 'uid_salesman_b', qty: 10, movementDate: '2026-12-29' },
      },
    });
    assert.equal(allocB.status, 201);

    // 5. Tamper attacks by Salesman A MUST ALL FAIL:
    // 5a. Price spoofing (1 paise instead of 15000)
    const tamperPrice = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_tamper_price',
        payload: {
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          lines: [{ itemId: 'item_oil', qty: 2, unitPricePaise: 1, discountPct: 0 }],
        },
      },
    });
    assert.equal(tamperPrice.status, 422);
    assert.equal(tamperPrice.json.code, 'PRICE_TAMPER_BLOCKED');

    // 5b. Discount above 5% salesman cap
    const tamperDisc = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_tamper_disc',
        payload: {
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          lines: [{ itemId: 'item_oil', qty: 2, discountPct: 20 }],
        },
      },
    });
    assert.equal(tamperDisc.status, 422);
    assert.equal(tamperDisc.json.code, 'DISCOUNT_POLICY_VIOLATION');

    // 5c. Billing from Main Warehouse or Salesman B's warehouse
    const tamperWh = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_tamper_wh',
        payload: {
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          warehouseId: makeSalesmanWarehouseId('uid_salesman_b'),
          lines: [{ itemId: 'item_oil', qty: 1 }],
        },
      },
    });
    assert.equal(tamperWh.status, 403);
    assert.equal(tamperWh.json.code, 'WAREHOUSE_OWNERSHIP_VIOLATION');

    // 5d. Billing a shop on Salesman B's route
    const tamperShop = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_tamper_shop',
        payload: {
          partyId: 'party_cust_b',
          shopId: 'shop_b1',
          lines: [{ itemId: 'item_oil', qty: 1 }],
        },
      },
    });
    assert.equal(tamperShop.status, 403);
    assert.equal(tamperShop.json.code, 'SHOP_NOT_PERMITTED');

    // 5e. Tampered claimedGrandTotalPaise
    const tamperTotal = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_tamper_total',
        payload: {
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          claimedGrandTotalPaise: 100,
          lines: [{ itemId: 'item_oil', qty: 2 }],
        },
      },
    });
    assert.equal(tamperTotal.status, 422);
    assert.equal(tamperTotal.json.code, 'TAMPER_DETECTED');

    // 6. Valid Salesman A invoice (qty 5 @ ₹150 + 5% GST = ₹787.50 -> ₹788.00 = 78800 paise)
    //    WITH atomic Cash (₹300) + UPI (₹200) split payment in ONE transaction!
    //    Also passes spoofed `salesmanUid: 'uid_salesman_b'` — server MUST ignore and attribute to `uid_salesman_a`!
    const invA = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_sm_a_001',
        payload: {
          id: 'inv_a_1',
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          salesmanUid: 'uid_salesman_b', // SPOOFED — MUST BE IGNORED
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 5, discountPct: 0 }],
          initialPayments: [
            { id: 'pay_a_cash_1', mode: 'cash', accountId: 'acc_cash', amountPaise: 30000, reference: 'CASH-1' },
            { id: 'pay_a_upi_1', mode: 'upi', accountId: 'acc_upi', amountPaise: 20000, reference: 'UTR12345' },
          ],
        },
      },
    });
    assert.equal(invA.status, 201);
    assert.equal(invA.json.authoritativeGrandTotalPaise, 78800);
    assert.equal((invA.json.paymentIds as string[]).length, 2);

    const savedInvA = store.peek<SalesDocument>('salesDocuments', 'inv_a_1');
    assert.ok(savedInvA);
    assert.equal(savedInvA.salesmanUid, 'uid_salesman_a'); // derived from token!
    assert.equal(savedInvA.paidPaise, 50000);
    assert.equal(savedInvA.balancePaise, 28800);
    assert.equal(savedInvA.status, 'partially_paid');

    // Replay same idempotencyKey -> returns 200 idempotentReplay: true with zero duplicate writes!
    const replayInvA = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_sm_a_001',
        payload: {
          id: 'inv_a_1',
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 5, discountPct: 0 }],
          initialPayments: [
            { id: 'pay_a_cash_1', mode: 'cash', accountId: 'acc_cash', amountPaise: 30000, reference: 'CASH-1' },
            { id: 'pay_a_upi_1', mode: 'upi', accountId: 'acc_upi', amountPaise: 20000, reference: 'UTR12345' },
          ],
        },
      },
    });
    assert.equal(replayInvA.status, 200);
    assert.equal(replayInvA.json.idempotentReplay, true);

    // Same idempotencyKey with different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictInvA = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'inv_sm_a_001',
        payload: {
          id: 'inv_a_1',
          partyId: 'party_cust_a',
          shopId: 'shop_a1',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 3, discountPct: 0 }],
        },
      },
    });
    assert.equal(conflictInvA.status, 409);
    assert.equal(conflictInvA.json.code, 'IDEMPOTENCY_CONFLICT');

    // 7. Follow-up payment by Salesman A settles remaining ₹288; Salesman B cannot collect against A's invoice!
    const smBPayOnA = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_B,
      body: {
        operation: 'payment',
        idempotencyKey: 'pay_b_hijack',
        payload: {
          direction: 'in',
          partyId: 'party_cust_a',
          accountId: 'acc_cash',
          mode: 'cash',
          amountPaise: 10000,
          allocations: [{ docId: 'inv_a_1', docKind: 'sales_invoice', amountPaise: 10000 }],
        },
      },
    });
    assert.equal(smBPayOnA.status, 403);

    const smASettle = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'payment',
        idempotencyKey: 'pay_a_settle_1',
        payload: {
          direction: 'in',
          partyId: 'party_cust_a',
          accountId: 'acc_cash',
          mode: 'cash',
          amountPaise: 28800,
          allocations: [{ docId: 'inv_a_1', docKind: 'sales_invoice', amountPaise: 28800 }],
        },
      },
    });
    assert.equal(smASettle.status, 201);
    assert.equal(store.peek<SalesDocument>('salesDocuments', 'inv_a_1')?.status, 'paid');

    // 8. Customer returns (Credit Notes): 1 saleable -> Salesman A stock; 1 damaged -> Quarantine; 4 more -> OVER_RETURN_BLOCKED!
    const cnSaleable = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'credit_note',
        idempotencyKey: 'cn_a_saleable_1',
        payload: {
          originalInvoiceId: 'inv_a_1',
          returnCondition: 'saleable',
          restockOnReturn: true,
          returnReason: 'Unopened bottle',
          lines: [{ itemId: 'item_oil', qty: 1 }],
        },
      },
    });
    assert.equal(cnSaleable.status, 201);

    const cnDamaged = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'credit_note',
        idempotencyKey: 'cn_a_damaged_1',
        payload: {
          originalInvoiceId: 'inv_a_1',
          returnCondition: 'damaged',
          returnReason: 'Leaking cap',
          lines: [{ itemId: 'item_oil', qty: 1 }],
        },
      },
    });
    assert.equal(cnDamaged.status, 201);

    const cnOverReturn = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'credit_note',
        idempotencyKey: 'cn_a_over_1',
        payload: {
          originalInvoiceId: 'inv_a_1',
          returnCondition: 'saleable',
          lines: [{ itemId: 'item_oil', qty: 4 }], // Only 3 remaining of 5!
        },
      },
    });
    assert.equal(cnOverReturn.status, 422);
    assert.equal(cnOverReturn.json.code, 'OVER_RETURN_BLOCKED');

    // Verify Salesman A stock = 20 - 5 + 1 = 16 (damaged went to wh_quarantine = 1, NOT saleable!)
    assert.equal(
      store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('item_oil', makeSalesmanWarehouseId('uid_salesman_a')))?.qtyOnHand,
      16,
    );
    assert.equal(
      store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('item_oil', 'wh_quarantine'))?.qtyOnHand,
      1,
    );

    // 9. Unsold stock return (Salesman A returns 6 unsold units to Main; Salesman B cannot touch A's warehouse)
    const smBHijackReturn = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_B,
      body: {
        operation: 'unsold_stock_return',
        idempotencyKey: 'unsold_hijack',
        payload: { itemId: 'item_oil', fromWarehouseId: makeSalesmanWarehouseId('uid_salesman_a'), qty: 2 },
      },
    });
    assert.equal(smBHijackReturn.status, 403);

    const smAUnsold = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: SM_A,
      body: {
        operation: 'unsold_stock_return',
        idempotencyKey: 'unsold_a_1',
        payload: { itemId: 'item_oil', qty: 6, movementDate: '2026-12-29' },
      },
    });
    assert.equal(smAUnsold.status, 201);
    assert.equal(
      store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('item_oil', makeSalesmanWarehouseId('uid_salesman_a')))?.qtyOnHand,
      10,
    );

    // 10. Expense, Cash Transfer, Stock Adjustment, and Journal Reversal (Admin only)
    const expRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'expense',
        idempotencyKey: 'exp_1',
        payload: { category: 'Fuel', accountId: 'acc_cash', amountPaise: 50000, entryDate: '2026-12-29' },
      },
    });
    assert.equal(expRes.status, 201);

    const trfRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'cash_transfer',
        idempotencyKey: 'trf_1',
        payload: { fromAccountId: 'acc_cash', toAccountId: 'acc_bank', amountPaise: 20000, transferDate: '2026-12-29' },
      },
    });
    assert.equal(trfRes.status, 201);

    const adjRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'stock_adjustment',
        idempotencyKey: 'adj_1',
        payload: { itemId: 'item_oil', warehouseId: 'wh_main', qtyDelta: -1, reason: 'Broken in godown', movementDate: '2026-12-29' },
      },
    });
    assert.equal(adjRes.status, 201);

    const revRes = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'journal_reversal',
        idempotencyKey: 'rev_exp_1',
        payload: { originalJournalId: expRes.json.journalId, reversalDate: '2026-12-29' },
      },
    });
    assert.equal(revRes.status, 201);

    // Second reversal of same journal -> 409 ALREADY_REVERSED
    const revDup = await reqJson(srv.baseUrl, 'POST', '/api/business/trusted-post/commit', {
      token: ADMIN,
      body: {
        operation: 'journal_reversal',
        idempotencyKey: 'rev_exp_2',
        payload: { originalJournalId: expRes.json.journalId, reversalDate: '2026-12-29' },
      },
    });
    assert.equal(revDup.status, 409);

    // 11. Verify EVERY journal in the ledger is balanced and stockBalances reconciles 100% with stockMovements!
    const journals = store.list<JournalEntry>('journalEntries');
    assert.ok(journals.length >= 8);
    for (const je of journals) {
      assert.equal(je.totalDebitPaise, je.totalCreditPaise, `Journal ${je.entryNumber} must balance`);
    }
    const recon = reconcileStockBalancesFromLedger(
      store.list<StockMovement>('stockMovements'),
      store.list<StockBalanceRecord>('stockBalances'),
    );
    assert.equal(recon.mismatches.length, 0, `Stock reconciliation failed: ${JSON.stringify(recon.mismatches)}`);

    // 12. Verify ALL 5 Scoped Salesman Read APIs: zero cost leakage, zero cross-salesman leakage!
    const endpoints = [
      '/api/business/salesman/catalog',
      '/api/business/salesman/my-stock?date=2026-12-29',
      '/api/business/salesman/my-sales?limit=20',
      '/api/business/salesman/shop-history',
      '/api/business/salesman/daily-summary?date=2026-12-29',
    ];
    for (const ep of endpoints) {
      const rA = await reqJson(srv.baseUrl, 'GET', ep, { token: SM_A });
      assert.equal(rA.status, 200, `${ep} failed for Salesman A`);
      // Sensitive fields MUST NEVER appear in any Salesman response!
      for (const forbidden of ['purchaseCostPaise', 'avgUnitCostPaise', 'totalValuePaise', 'unitCostPaise', 'valueDeltaPaise', '11850', '99500']) {
        assert.equal(rA.rawText.includes(forbidden), false, `SENSITIVE LEAK: "${forbidden}" appeared in ${ep}`);
      }
      // Salesman B spoofing `?salesmanUid=uid_salesman_a` MUST BE DENIED (403)!
      const sep = ep.includes('?') ? '&' : '?';
      const rSpoof = await reqJson(srv.baseUrl, 'GET', `${ep}${sep}salesmanUid=uid_salesman_a`, { token: SM_B });
      assert.equal(rSpoof.status, 403, `Spoofing salesmanUid on ${ep} must return 403`);
      assert.equal(rSpoof.json.code, 'CROSS_SALESMAN_ACCESS_DENIED');
    }

    // Salesman B's own my-sales MUST have 0 documents (cannot see Salesman A's invoice or credit notes!)
    const rBSales = await reqJson(srv.baseUrl, 'GET', '/api/business/salesman/my-sales', { token: SM_B });
    assert.equal(rBSales.status, 200);
    assert.equal(rBSales.json.totalDocuments, 0);

    // Salesman A cannot read Salesman B's shop history
    const rAShopB = await reqJson(srv.baseUrl, 'GET', '/api/business/salesman/shop-history?shopId=shop_b1', { token: SM_A });
    assert.equal(rAShopB.status, 403);
  } finally {
    await srv.close();
  }
});

test('Phase 5.6 Quotation Draft Lifecycle: create/edit draft consumes zero sequence; atomic conversion blocks duplicate conversion and rolls back on failure', async () => {
  const store = seedFixtureStore();
  const settings = store.peek<BusinessSettings>('businessSettings', 'default')!;
  const party = store.peek<Party>('parties', 'party_cust_a')!;
  const whMain = store.peek<Warehouse>('warehouses', 'wh_main')!;
  const itemOil = store.peek<BusinessItem>('items', 'item_oil')!;

  // Seed stock in Main Warehouse (5 units)
  store.seed('stockBalances', makeStockBalanceId('item_oil', 'wh_main'), {
    id: makeStockBalanceId('item_oil', 'wh_main'),
    schemaVersion: 1,
    itemId: 'item_oil',
    warehouseId: 'wh_main',
    qtyOnHand: 5,
    avgUnitCostPaise: 11850,
    totalValuePaise: 59250,
    lastMovementId: 'sm_seed_1',
    updatedAtMs: Date.now(),
    updatedByUid: 'uid_admin',
  });

  // 1. Save Quotation Draft (docNumber: '', status: 'draft') -> ZERO sequence docs consumed!
  const totals = calculateDocumentTotals(
    [
      {
        lineId: 'l1',
        itemId: itemOil.id,
        name: itemOil.name,
        sku: itemOil.sku,
        hsnSac: itemOil.hsnSac,
        unit: itemOil.unit,
        qty: 3,
        unitPricePaise: itemOil.sellingPricePaise,
        discountPct: 0,
        gstClassification: itemOil.gstClassification,
        gstRatePct: itemOil.gstRatePct,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', invoiceDiscountPaise: 0, roundOffEnabled: true },
  );

  const qtDraft: SalesDocument = {
    id: 'qt_draft_001',
    docType: 'quotation',
    docNumber: '',
    financialYear: '2026-27',
    docDate: '2026-12-29',
    dueDate: '2027-01-05',
    status: 'draft',
    partyId: party.id,
    partySnapshot: makePartySnapshot(party),
    sellerSnapshot: makeSellerSnapshot(settings),
    placeOfSupplyCode: '29',
    placeOfSupplyName: 'Karnataka',
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: whMain.id,
    lines: totals.lines,
    subtotalPaise: totals.subtotalPaise,
    lineDiscountPaise: totals.lineDiscountPaise,
    invoiceDiscountPaise: 0,
    taxableTotalPaise: totals.taxableTotalPaise,
    cgstTotalPaise: totals.cgstTotalPaise,
    sgstTotalPaise: totals.sgstTotalPaise,
    igstTotalPaise: totals.igstTotalPaise,
    taxTotalPaise: totals.taxTotalPaise,
    roundOffPaise: totals.roundOffPaise,
    grandTotalPaise: totals.grandTotalPaise,
    paidPaise: 0,
    balancePaise: totals.grandTotalPaise,
    notes: 'Draft quotation v1',
    createdByUid: 'uid_admin',
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
  store.seed('salesDocuments', qtDraft.id, qtDraft);
  assert.equal(store.list('documentSequences').length, 0);

  // 2. Failed conversion attempt (qty 10 > 5 available) -> leaves draft untouched & zero sequences consumed!
  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: {
          ...qtDraft,
          id: 'inv_fail_conv',
          docType: 'invoice',
          convertedFromId: qtDraft.id,
          convertedFromType: 'quotation',
          lines: [{ ...qtDraft.lines[0], qty: 10 }],
        },
        settings,
        warehouse: whMain,
        itemFallbackCosts: { item_oil: 11850 },
        idempotencyKey: 'conv_fail_1',
        actorUid: 'uid_admin',
        actorName: 'Admin Tester',
      }),
    /Insufficient stock/,
  );
  assert.equal(store.peek<SalesDocument>('salesDocuments', qtDraft.id)?.status, 'draft');
  assert.equal(store.list('documentSequences').length, 0);

  // 3. Valid atomic conversion -> posts invoice KF/26-27/0001 AND marks quotation 'converted' atomically!
  const convRes = await postSalesInvoiceTx(store, {
    invoiceDraft: {
      ...qtDraft,
      id: 'inv_conv_001',
      docType: 'invoice',
      convertedFromId: qtDraft.id,
      convertedFromType: 'quotation',
    },
    settings,
    warehouse: whMain,
    itemFallbackCosts: { item_oil: 11850 },
    idempotencyKey: 'conv_ok_1',
    actorUid: 'uid_admin',
    actorName: 'Admin Tester',
  });
  assert.equal(convRes.idempotentReplay, false);
  assert.match(convRes.docNumber, /^KF\/26-27\/0001$/);
  const updatedQt = store.peek<SalesDocument>('salesDocuments', qtDraft.id);
  assert.equal(updatedQt?.status, 'converted');
  assert.equal(updatedQt?.convertedToId, 'inv_conv_001');

  // 4. Duplicate conversion attempt with a NEW idempotency key -> BLOCKED (invalid_status)!
  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: {
          ...qtDraft,
          id: 'inv_conv_dup_002',
          docType: 'invoice',
          convertedFromId: qtDraft.id,
          convertedFromType: 'quotation',
        },
        settings,
        warehouse: whMain,
        itemFallbackCosts: { item_oil: 11850 },
        idempotencyKey: 'conv_dup_2',
        actorUid: 'uid_admin',
        actorName: 'Admin Tester',
      }),
    /already been converted/,
  );
});
