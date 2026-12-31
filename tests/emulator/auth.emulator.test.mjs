/**
 * Phase 5.6 — REAL Firebase Auth Emulator + `firebase-admin` Token Verification Suite.
 *
 * Runs live against the REAL Firebase Auth Emulator (`demo-karavali-feild` on 127.0.0.1)
 * WITHOUT requiring Java!
 *
 * Verifies:
 * 1. Real Auth Emulator user creation (synthetic Admin, Salesman A, Salesman B, Disabled, Conflict)
 * 2. Real Auth Emulator custom claims (`admin` / `salesman` / conflicting claim)
 * 3. Real Auth Emulator REST `signInWithPassword` -> real Firebase Auth Emulator ID tokens
 * 4. Real `firebase-admin/auth` `verifyIdToken(token, checkRevoked=true)` inside Express middleware
 * 5. Real token revocation (`revokeRefreshTokens`) -> HTTP 401 AUTH_TOKEN_REVOKED
 * 6. Real disabled user (`updateUser({ disabled: true })`) -> HTTP 401 AUTH_USER_DISABLED
 * 7. Real role mismatch (custom claim vs authoritative directory) -> HTTP 403 ROLE_CONFLICT
 * 8. Real Express trusted commit & scoped Salesman read APIs with real Auth Emulator ID tokens
 *
 * NOTE: Because Cloud Firestore Emulator requires JDK 25+ (absent in this container),
 * the data backing layer in THIS standalone `--auth-only` suite uses `InMemoryTxStore`.
 * Full real Auth Emulator + real Cloud Firestore Emulator E2E runs in `tests/emulator/trusted.server.e2e.test.mjs`.
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

import { createTrustedApiApp } from '../../src/server/trustedApp';
import { InMemoryTxStore } from '../../src/utils/businessTransactions';
import { makeSalesmanWarehouseId } from '../../src/utils/distributorOps';

const PROJECT_ID = 'demo-karavali-feild';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;

if (!AUTH_HOST) {
  throw new Error(
    'FIREBASE_AUTH_EMULATOR_HOST is not set. Run via: node scripts/run-emulator-suite.mjs --auth-only',
  );
}

async function signInWithEmulatorPassword(email, password) {
  const url = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-emulator-api-key`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const data = await resp.json();
  if (!resp.ok || !data.idToken) {
    throw new Error(`Auth Emulator signIn failed for ${email}: ${JSON.stringify(data)}`);
  }
  return data.idToken;
}

function seedDirectoryStore(uids) {
  const store = new InMemoryTxStore();
  const now = Date.now();
  store.seed('admins', uids.admin, { uid: uids.admin, email: 'admin.test@karavali-field.invalid' });
  store.seed('users', uids.admin, {
    uid: uids.admin,
    email: 'admin.test@karavali-field.invalid',
    name: 'Auth Emulator Admin',
    role: 'admin',
    active: true,
  });
  store.seed('users', uids.salesmanA, {
    uid: uids.salesmanA,
    email: 'salesman-a.test@karavali-field.invalid',
    name: 'Salesman A Emulator',
    role: 'salesman',
    active: true,
    assignedRouteIds: ['route_a'],
  });
  store.seed('users', uids.salesmanB, {
    uid: uids.salesmanB,
    email: 'salesman-b.test@karavali-field.invalid',
    name: 'Salesman B Emulator',
    role: 'salesman',
    active: true,
    assignedRouteIds: ['route_b'],
  });
  store.seed('users', uids.conflict, {
    uid: uids.conflict,
    email: 'conflict.test@karavali-field.invalid',
    name: 'Conflict User',
    role: 'salesman',
    active: true,
  });
  store.seed('businessSettings', 'default', {
    id: 'default',
    businessName: 'Karavali Auth Test',
    legalName: 'Karavali Auth Test',
    gstin: '29AABCK1234F1Z5',
    gstRegistered: true,
    stateCode: '29',
    stateName: 'Karnataka',
    addressLine1: 'Mangaluru',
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
    invoiceTerms: '',
    invoiceFooter: '',
    bankDetails: '',
    upiId: '',
    allowNegativeStock: false,
    maxSalesmanDiscountPct: 5,
    roundOffEnabled: true,
    updatedAtMs: now,
  });
  store.seed('warehouses', 'wh_main', {
    id: 'wh_main',
    name: 'Main Godown',
    code: 'MAIN',
    address: 'Mangaluru',
    isDefault: true,
    kind: 'main',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  });
  store.seed('warehouses', makeSalesmanWarehouseId(uids.salesmanA), {
    id: makeSalesmanWarehouseId(uids.salesmanA),
    name: 'Salesman A Field Stock',
    code: 'SM-A',
    address: 'Field',
    isDefault: false,
    kind: 'salesman',
    assignedSalesmanUid: uids.salesmanA,
    assignedSalesmanName: 'Salesman A Emulator',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  });
  store.seed('items', 'item_oil', {
    id: 'item_oil',
    kind: 'product',
    name: 'Sunflower Oil 1L',
    sku: 'OIL-1L',
    barcode: '',
    unit: 'BTL',
    hsnSac: '1512',
    category: 'Oils',
    gstClassification: 'taxable',
    gstRatePct: 5,
    sellingPricePaise: 15000,
    purchaseCostPaise: 11850,
    defaultDiscountPct: 0,
    priceTaxMode: 'exclusive',
    trackStock: true,
    minStock: 5,
    defaultWarehouseId: 'wh_main',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  });
  return store;
}

test('REAL Firebase Auth Emulator: verifies real ID tokens, revocation, disabled accounts, role conflicts, and scoped APIs', async () => {
  const adminApp = initializeApp({ projectId: PROJECT_ID }, `auth-emu-test-${Date.now()}`);
  const adminAuth = getAuth(adminApp);

  try {
    // 1. Create synthetic test users in REAL Firebase Auth Emulator
    const adminUser = await adminAuth.createUser({
      email: 'admin.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Auth Emulator Admin',
    });
    await adminAuth.setCustomUserClaims(adminUser.uid, { role: 'admin' });

    const salesmanA = await adminAuth.createUser({
      email: 'salesman-a.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Salesman A Emulator',
    });
    await adminAuth.setCustomUserClaims(salesmanA.uid, { role: 'salesman' });

    const salesmanB = await adminAuth.createUser({
      email: 'salesman-b.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Salesman B Emulator',
    });
    await adminAuth.setCustomUserClaims(salesmanB.uid, { role: 'salesman' });

    const conflictUser = await adminAuth.createUser({
      email: 'conflict.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Conflict User',
    });
    // Token claims admin, but Firestore users/{uid} says salesman -> MUST fail closed with 403 ROLE_CONFLICT
    await adminAuth.setCustomUserClaims(conflictUser.uid, { role: 'admin' });

    const store = seedDirectoryStore({
      admin: adminUser.uid,
      salesmanA: salesmanA.uid,
      salesmanB: salesmanB.uid,
      conflict: conflictUser.uid,
    });

    const app = createTrustedApiApp({
      tokenVerifier: {
        verifyIdToken: (token, checkRevoked = true) => adminAuth.verifyIdToken(token, checkRevoked),
      },
      txRunner: store,
      dataReader: {
        getDoc: async (col, id) => store.peek(col, id),
        listCollection: async (col, max = 1000) => store.list(col).slice(0, max),
        setDoc: async (col, id, data) => store.seed(col, id, data),
      },
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 2. Obtain REAL Firebase Auth Emulator ID tokens
      const adminToken = await signInWithEmulatorPassword('admin.test@karavali-field.invalid', 'TestPassword!123');
      const smAToken = await signInWithEmulatorPassword('salesman-a.test@karavali-field.invalid', 'TestPassword!123');
      const smBToken = await signInWithEmulatorPassword('salesman-b.test@karavali-field.invalid', 'TestPassword!123');
      const conflictToken = await signInWithEmulatorPassword('conflict.test@karavali-field.invalid', 'TestPassword!123');

      // 3. Admin token posts opening stock via real Express endpoint
      const openResp = await fetch(`${baseUrl}/api/business/trusted-post/commit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          operation: 'opening_stock',
          idempotencyKey: 'emu_auth_open_1',
          payload: { itemId: 'item_oil', warehouseId: 'wh_main', qty: 30, unitCostPaise: 11850 },
        }),
      });
      assert.equal(openResp.status, 201);
      const openJson = await openResp.json();
      assert.equal(openJson.ok, true);
      assert.equal(openJson.actorUid, adminUser.uid);

      // 4. Salesman A token reads safe catalog (no purchaseCostPaise!)
      const catResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smAToken}` },
      });
      assert.equal(catResp.status, 200);
      const catText = await catResp.text();
      assert.equal(catText.includes('purchaseCostPaise'), false);
      assert.equal(catText.includes('11850'), false);

      // 5. Salesman B spoofing Salesman A's UID -> 403 CROSS_SALESMAN_ACCESS_DENIED
      const spoofResp = await fetch(
        `${baseUrl}/api/business/salesman/my-stock?salesmanUid=${encodeURIComponent(salesmanA.uid)}`,
        { headers: { Authorization: `Bearer ${smBToken}` } },
      );
      assert.equal(spoofResp.status, 403);

      // 6. Role conflict user (token=admin, directory=salesman) -> 403 ROLE_CONFLICT
      const conflictResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${conflictToken}` },
      });
      assert.equal(conflictResp.status, 403);
      const conflictJson = await conflictResp.json();
      assert.equal(conflictJson.code, 'ROLE_CONFLICT');

      // 7. Revoke Salesman B's refresh tokens -> existing token rejected with 401 AUTH_TOKEN_REVOKED!
      await new Promise((r) => setTimeout(r, 1100)); // Ensure revocation timestamp > token auth_time second
      await adminAuth.revokeRefreshTokens(salesmanB.uid);
      const revokedResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smBToken}` },
      });
      assert.equal(revokedResp.status, 401);
      const revokedJson = await revokedResp.json();
      assert.equal(revokedJson.code, 'AUTH_TOKEN_REVOKED');

      // 8. Disable Salesman A -> rejected with 401 AUTH_USER_DISABLED!
      await adminAuth.updateUser(salesmanA.uid, { disabled: true });
      const disabledResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smAToken}` },
      });
      assert.equal(disabledResp.status, 401);
      const disabledJson = await disabledResp.json();
      assert.equal(disabledJson.code, 'AUTH_USER_DISABLED');

      // 9. Garbage token -> 401 AUTH_TOKEN_INVALID
      const badResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: 'Bearer invalid.jwt.signature_payload_12345' },
      });
      assert.equal(badResp.status, 401);
      const badJson = await badResp.json();
      assert.equal(badJson.code, 'AUTH_TOKEN_INVALID');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await deleteApp(adminApp);
  }
});
