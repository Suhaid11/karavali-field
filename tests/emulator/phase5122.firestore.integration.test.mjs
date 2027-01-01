/**
 * Phase 5.12.2 — Real Cloud Firestore + Firebase Auth Emulator Transaction Integration Suite.
 *
 * Exercises the ACTUAL production server stack:
 * - Real Firebase Auth Emulator (`FIREBASE_AUTH_EMULATOR_HOST`)
 * - Real Cloud Firestore Emulator (`FIRESTORE_EMULATOR_HOST`)
 * - Real `firebase-admin` Firestore SDK (`createAdminFirestoreTxRunner` + `db.runTransaction`)
 * - Real Express server (`createTrustedApiApp` with ZERO in-memory mocks!)
 * - Real `trustedPostingService.ts`, `salesmanReadService.ts`, `authMiddleware.ts`
 *
 * Strictly restricted to `demo-karavali-feild` (fails closed on any live project).
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import {
  ALLOWED_EMULATOR_PROJECT_ID,
  evaluateTrustedServerEnv,
  getTrustedAdminAuth,
  getTrustedAdminFirestore,
  shutdownTrustedAdminApp,
} from '../../src/server/firebaseAdmin.ts';
import { createTrustedApiApp } from '../../src/server/trustedApp.ts';
import { makeStockBalanceId } from '../../src/utils/businessTransactions.ts';
import { makeSalesmanWarehouseId } from '../../src/utils/distributorOps.ts';

async function clearFirestoreEmulator(projectId, firestoreHost) {
  const res = await fetch(
    `http://${firestoreHost}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Firestore emulator: ${res.status}`);
  }
}

async function clearAuthEmulator(projectId, authHost) {
  const res = await fetch(
    `http://${authHost}/emulator/v1/projects/${projectId}/accounts`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Auth emulator: ${res.status}`);
  }
}

async function signInWithEmulatorPassword(authHost, email, password) {
  const res = await fetch(
    `http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-emulator-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const data = await res.json();
  if (!res.ok || !data.idToken) {
    throw new Error(`Emulator sign-in failed for ${email}: ${JSON.stringify(data)}`);
  }
  return data.idToken;
}

async function jsonRequest(baseUrl, reqPath, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const resp = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await resp.json().catch(() => ({}));
  return { status: resp.status, json };
}

function assertNoAdminCostFields(payload) {
  const serialized = JSON.stringify(payload);
  for (const forbidden of ['purchaseCostPaise', 'avgUnitCostPaise', 'unitCostPaise', 'valueDeltaPaise', 'grossMargin']) {
    assert.equal(
      serialized.includes(forbidden),
      false,
      `Forbidden Admin cost field "${forbidden}" leaked into Salesman API response`,
    );
  }
}

test('Phase 5.12.2: Real Firestore Emulator Transactions, Concurrency, Idempotency Persistence, Offline Restart Replay & RBAC', async () => {
  const envEval = evaluateTrustedServerEnv(process.env);
  assert.equal(
    envEval.enabled,
    true,
    `Emulator environment must be active for real Firestore integration suite: ${envEval.reasonMessage}`,
  );
  assert.equal(envEval.mode, 'emulator');
  assert.equal(envEval.projectId, ALLOWED_EMULATOR_PROJECT_ID);
  assert.ok(envEval.firestoreEmulatorHost);
  assert.ok(envEval.authEmulatorHost);

  await clearFirestoreEmulator(ALLOWED_EMULATOR_PROJECT_ID, envEval.firestoreEmulatorHost);
  await clearAuthEmulator(ALLOWED_EMULATOR_PROJECT_ID, envEval.authEmulatorHost);

  const adminAuth = getTrustedAdminAuth(process.env);
  const db = getTrustedAdminFirestore(process.env);
  const org1 = 'org_karavali_default';
  const org2 = 'org_other_distributor';
  const now = 1767260000000;

  // Create real Firebase Auth Emulator accounts
  const createAccount = async (email, displayName, role, orgId) => {
    const rec = await adminAuth.createUser({
      email,
      password: 'TestPassword!123',
      emailVerified: true,
      displayName,
    });
    if (role) {
      await adminAuth.setCustomUserClaims(rec.uid, { role, organizationId: orgId });
    }
    const token = await signInWithEmulatorPassword(envEval.authEmulatorHost, email, 'TestPassword!123');
    return { uid: rec.uid, token };
  };

  const admin1 = await createAccount('admin1@karavali.invalid', 'Karavali Admin 1', 'admin', org1);
  const adminOrg2 = await createAccount('admin2@other.invalid', 'Other Org Admin', 'admin', org2);
  const sm1 = await createAccount('sm1@karavali.invalid', 'Salesman One', 'salesman', org1);
  const sm2 = await createAccount('sm2@karavali.invalid', 'Salesman Two', 'salesman', org1);
  const smPending = await createAccount('pending@karavali.invalid', 'Pending Recruit', null, org1);
  const smSuspended = await createAccount('suspended@karavali.invalid', 'Suspended User', 'salesman', org1);
  const smRejected = await createAccount('rejected@karavali.invalid', 'Rejected User', null, org1);

  const sm1WhId = makeSalesmanWarehouseId(sm1.uid);
  const sm2WhId = makeSalesmanWarehouseId(sm2.uid);

  // Seed real Firestore documents in the Firestore Emulator
  await Promise.all([
    db.collection('admins').doc(admin1.uid).set({
      uid: admin1.uid, email: 'admin1@karavali.invalid', active: true, organizationId: org1,
    }),
    db.collection('users').doc(admin1.uid).set({
      uid: admin1.uid, email: 'admin1@karavali.invalid', displayName: 'Karavali Admin 1', role: 'admin', active: true, accountStatus: 'active', organizationId: org1,
    }),
    db.collection('admins').doc(adminOrg2.uid).set({
      uid: adminOrg2.uid, email: 'admin2@other.invalid', active: true, organizationId: org2,
    }),
    db.collection('users').doc(adminOrg2.uid).set({
      uid: adminOrg2.uid, email: 'admin2@other.invalid', displayName: 'Other Org Admin', role: 'admin', active: true, accountStatus: 'active', organizationId: org2,
    }),
    db.collection('users').doc(sm1.uid).set({
      uid: sm1.uid, email: 'sm1@karavali.invalid', displayName: 'Salesman One', role: 'salesman', active: true, accountStatus: 'active', organizationId: org1, assignedRouteIds: ['route_bunder'],
    }),
    db.collection('users').doc(sm2.uid).set({
      uid: sm2.uid, email: 'sm2@karavali.invalid', displayName: 'Salesman Two', role: 'salesman', active: true, accountStatus: 'active', organizationId: org1, assignedRouteIds: ['route_udupi'],
    }),
    db.collection('users').doc(smPending.uid).set({
      uid: smPending.uid, email: 'pending@karavali.invalid', displayName: 'Pending Recruit', role: 'pending', active: false, accountStatus: 'pending_approval', organizationId: org1,
    }),
    db.collection('users').doc(smSuspended.uid).set({
      uid: smSuspended.uid, email: 'suspended@karavali.invalid', displayName: 'Suspended User', role: 'salesman', active: false, accountStatus: 'suspended', organizationId: org1,
    }),
    db.collection('users').doc(smRejected.uid).set({
      uid: smRejected.uid, email: 'rejected@karavali.invalid', displayName: 'Rejected User', role: 'pending', active: false, accountStatus: 'rejected', organizationId: org1,
    }),
    db.collection('businessSettings').doc('default').set({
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
    }),
    db.collection('warehouses').doc('wh_main').set({
      id: 'wh_main', organizationId: org1, name: 'Main Godown', code: 'MAIN', address: 'Mangaluru', isDefault: true, kind: 'main', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('warehouses').doc('wh_quarantine').set({
      id: 'wh_quarantine', organizationId: org1, name: 'Damaged / Quarantine', code: 'DMG', address: 'Mangaluru', isDefault: false, kind: 'quarantine', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('warehouses').doc(sm1WhId).set({
      id: sm1WhId, organizationId: org1, name: 'Salesman One Van', code: 'SM1', address: 'Van', isDefault: false, kind: 'salesman', assignedSalesmanUid: sm1.uid, assignedSalesmanName: 'Salesman One', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('warehouses').doc(sm2WhId).set({
      id: sm2WhId, organizationId: org1, name: 'Salesman Two Van', code: 'SM2', address: 'Van', isDefault: false, kind: 'salesman', assignedSalesmanUid: sm2.uid, assignedSalesmanName: 'Salesman Two', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('routes').doc('route_bunder').set({
      id: 'route_bunder', organizationId: org1, name: 'Bunder Beat', salesmanUid: sm1.uid, salesmanName: 'Salesman One', shopIds: ['shop_bunder_1'], weekdays: [1], repeat: 'weekly', startDate: '2026-12-01', createdByUid: admin1.uid, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('shops').doc('shop_bunder_1').set({
      id: 'shop_bunder_1', clientId: 'shop_bunder_1', organizationId: org1, shopName: 'Coastal Kirana Mart', ownerName: 'Dinesh', phone: '9845111111', floorUnit: '', street: 'Car Street', area: 'Bunder', landmark: '', town: 'Mangaluru', pinCode: '575001', lat: 12.87, lng: 74.84, gpsAccuracyM: 8, addressStatus: 'manual', photoUrl: '', routeId: 'route_bunder', status: 'approved', createdByUid: admin1.uid, createdByName: 'Karavali Admin 1', createdByRole: 'admin', approvedByUid: admin1.uid, rejectionReason: '', createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('parties').doc('party_coastal_1').set({
      id: 'party_coastal_1', organizationId: org1, type: 'customer', name: 'Coastal Kirana Mart', contactPerson: 'Dinesh', phone: '9845111111', email: '', gstin: '', billingAddress: 'Car Street', shippingAddress: 'Car Street', city: 'Mangaluru', pinCode: '575001', stateCode: '29', stateName: 'Karnataka', creditLimitPaise: 5000000, creditDays: 14, openingBalancePaise: 0, openingBalanceType: 'dr', linkedShopId: 'shop_bunder_1', notes: '', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('items').doc('item_oil').set({
      id: 'item_oil', organizationId: org1, kind: 'product', name: 'Karavali Coconut Oil 1L', sku: 'COIL-1L', barcode: '', unit: 'BTL', hsnSac: '1513', category: 'Oil', gstClassification: 'taxable', gstRatePct: 5, sellingPricePaise: 20000, purchaseCostPaise: 14500, defaultDiscountPct: 0, priceTaxMode: 'exclusive', trackStock: true, minStock: 5, defaultWarehouseId: 'wh_main', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('items').doc('item_coffee').set({
      id: 'item_coffee', organizationId: org1, kind: 'product', name: 'Chikmagalur Filter Coffee 500g', sku: 'COFF-500', barcode: '', unit: 'PKT', hsnSac: '0901', category: 'Beverages', gstClassification: 'taxable', gstRatePct: 12, sellingPricePaise: 30000, purchaseCostPaise: 21000, defaultDiscountPct: 0, priceTaxMode: 'exclusive', trackStock: true, minStock: 5, defaultWarehouseId: 'wh_main', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('cashBankAccounts').doc('acc_cash').set({
      id: 'acc_cash', organizationId: org1, name: 'Field Cash', kind: 'cash', accountNumberMasked: '', ifsc: '', openingBalancePaise: 0, ledgerAccountId: '1010', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('cashBankAccounts').doc('acc_upi').set({
      id: 'acc_upi', organizationId: org1, name: 'Karavali UPI', kind: 'upi', accountNumberMasked: 'karavali@upi', ifsc: '', openingBalancePaise: 0, ledgerAccountId: '1020', active: true, createdAtMs: now, updatedAtMs: now,
    }),
    db.collection('stockBalances').doc(makeStockBalanceId('item_oil', 'wh_main')).set({
      id: makeStockBalanceId('item_oil', 'wh_main'), schemaVersion: 1, itemId: 'item_oil', warehouseId: 'wh_main', qtyOnHand: 50, avgUnitCostPaise: 14500, totalValuePaise: 725000, lastMovementId: 'seed_1', updatedAtMs: now, updatedByUid: admin1.uid,
    }),
    db.collection('stockBalances').doc(makeStockBalanceId('item_coffee', 'wh_main')).set({
      id: makeStockBalanceId('item_coffee', 'wh_main'), schemaVersion: 1, itemId: 'item_coffee', warehouseId: 'wh_main', qtyOnHand: 30, avgUnitCostPaise: 21000, totalValuePaise: 630000, lastMovementId: 'seed_2', updatedAtMs: now, updatedByUid: admin1.uid,
    }),
  ]);

  // Mount real Express app wired DIRECTLY to Firebase Admin Auth + Firestore Emulator (NO mocks!)
  const startAppInstance = async () => {
    const app = createTrustedApiApp({ env: process.env, rateLimitMaxPerMinute: 600 });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    return { server, baseUrl };
  };

  let { server, baseUrl } = await startAppInstance();

  try {
    // 1. Permissions: Pending, Suspended, Rejected users blocked from reads & writes (403)
    for (const [label, user] of [
      ['pending', smPending],
      ['suspended', smSuspended],
      ['rejected', smRejected],
    ]) {
      const cat = await jsonRequest(baseUrl, '/api/business/salesman/catalog', { token: user.token });
      assert.equal(cat.status, 403, `${label} user must be rejected from catalog`);
      const post = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
        method: 'POST',
        token: user.token,
        body: { operation: 'sales_invoice', idempotencyKey: `blocked_${label}`, payload: {} },
      });
      assert.equal(post.status, 403, `${label} user must be rejected from commit`);
    }

    // 2. Permissions: Salesman cannot allocate stock to themselves; cross-org Admin cannot allocate org1 stock
    const selfAlloc = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: { operation: 'stock_allocation', idempotencyKey: 'self_alloc_1', payload: { itemId: 'item_oil', salesmanUid: sm1.uid, qty: 5 } },
    });
    assert.equal(selfAlloc.status, 403);

    const crossOrgAlloc = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: adminOrg2.token,
      body: { operation: 'stock_allocation', idempotencyKey: 'cross_org_alloc_1', payload: { itemId: 'item_oil', salesmanUid: sm1.uid, qty: 5 } },
    });
    assert.equal(crossOrgAlloc.status, 403);

    // 3. Real Firestore Transaction: Admin allocates 10 Oil + 6 Coffee to Salesman 1
    const allocOil = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: admin1.token,
      body: {
        operation: 'stock_allocation',
        idempotencyKey: 'emu_alloc_oil_1',
        payload: { itemId: 'item_oil', salesmanUid: sm1.uid, qty: 10, movementDate: '2027-01-01' },
      },
    });
    assert.equal(allocOil.status, 201);

    const allocCoffee = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: admin1.token,
      body: {
        operation: 'stock_allocation',
        idempotencyKey: 'emu_alloc_coffee_1',
        payload: { itemId: 'item_coffee', salesmanUid: sm1.uid, qty: 6, movementDate: '2027-01-01' },
      },
    });
    assert.equal(allocCoffee.status, 201);

    // Verify real Firestore balances after allocation
    const mainOilBal = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', 'wh_main')).get()).data();
    const sm1OilBal = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    assert.equal(mainOilBal.qtyOnHand, 40);
    assert.equal(sm1OilBal.qtyOnHand, 10);

    // Salesman reads catalog & my-stock -> sees exact allocated stock + ZERO Admin cost fields
    const sm1Catalog = await jsonRequest(baseUrl, '/api/business/salesman/catalog', { token: sm1.token });
    assert.equal(sm1Catalog.status, 200);
    assertNoAdminCostFields(sm1Catalog.json);
    assert.equal(sm1Catalog.json.items.find((i) => i.id === 'item_oil')?.availableQtyInMyWarehouse, 10);

    const sm1Stock = await jsonRequest(baseUrl, '/api/business/salesman/my-stock?date=2027-01-01', { token: sm1.token });
    assert.equal(sm1Stock.status, 200);
    assertNoAdminCostFields(sm1Stock.json);
    assert.equal(sm1Stock.json.stock.find((s) => s.itemId === 'item_oil')?.qtyOnHand, 10);

    // Salesman 2 cannot read Salesman 1's stock or sales
    const sm2Snooping = await jsonRequest(baseUrl, `/api/business/salesman/my-sales?salesmanUid=${sm1.uid}`, { token: sm2.token });
    assert.equal(sm2Snooping.status, 403);

    // 4. Real Firestore Transaction: Multi-line GST invoice with Cash + UPI + Credit balance
    // Line 1: 3 Oil @ 200.00 + 5% GST = 600 + 30 = 630.00 (63000 paise)
    // Line 2: 2 Coffee @ 300.00 + 12% GST = 600 + 72 = 672.00 (67200 paise)
    // Grand total = 1302.00 (130200 paise); Cash 500.00 + UPI 400.00 => Credit balance 402.00 (40200 paise)
    const invPayload = {
      shopId: 'shop_bunder_1',
      routeId: 'route_bunder',
      docDate: '2027-01-01',
      lines: [
        { itemId: 'item_oil', qty: 3, discountPct: 0 },
        { itemId: 'item_coffee', qty: 2, discountPct: 0 },
      ],
      initialPayments: [
        { mode: 'cash', accountId: 'acc_cash', amountPaise: 50000, reference: 'CASH-1' },
        { mode: 'upi', accountId: 'acc_upi', amountPaise: 40000, reference: 'UTR998877' },
      ],
    };

    const invRes = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: { operation: 'sales_invoice', idempotencyKey: 'emu_inv_multi_001', payload: invPayload },
    });
    assert.equal(invRes.status, 201, `Expected 201, got ${invRes.status}: ${JSON.stringify(invRes.json)}`);
    assert.equal(invRes.json.idempotentReplay, false);
    assert.equal(invRes.json.authoritativeGrandTotalPaise, 130200);
    assert.equal(invRes.json.paymentIds.length, 2);

    // Verify persisted Firestore invoice, payments, journals, stockBalances, and idempotencyKeys
    const committedInvSnap = await db.collection('salesDocuments').doc(invRes.json.docId).get();
    assert.equal(committedInvSnap.exists, true);
    const committedInv = committedInvSnap.data();
    assert.equal(committedInv.grandTotalPaise, 130200);
    assert.equal(committedInv.paidPaise, 90000);
    assert.equal(committedInv.balancePaise, 40200);
    assert.equal(committedInv.organizationId, org1);

    const journalSnap = await db.collection('journalEntries').doc(invRes.json.journalId).get();
    assert.equal(journalSnap.exists, true);
    const totalDr = journalSnap.data().lines.reduce((s, l) => s + l.debitPaise, 0);
    const totalCr = journalSnap.data().lines.reduce((s, l) => s + l.creditPaise, 0);
    assert.equal(totalDr, totalCr, 'Persisted Firestore journal entry must be balanced');

    const oilAfterInv = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    const coffeeAfterInv = (await db.collection('stockBalances').doc(makeStockBalanceId('item_coffee', sm1WhId)).get()).data();
    assert.equal(oilAfterInv.qtyOnHand, 7);
    assert.equal(coffeeAfterInv.qtyOnHand, 4);

    // Both Admin and Salesman see identical committed invoice
    const sm1Sales = await jsonRequest(baseUrl, '/api/business/salesman/my-sales', { token: sm1.token });
    const adminSales = await jsonRequest(baseUrl, `/api/business/salesman/my-sales?salesmanUid=${sm1.uid}`, { token: admin1.token });
    assert.equal(sm1Sales.status, 200);
    assert.equal(adminSales.status, 200);
    assertNoAdminCostFields(sm1Sales.json);
    assert.equal(sm1Sales.json.documents[0].id, invRes.json.docId);
    assert.equal(adminSales.json.documents[0].id, invRes.json.docId);

    // 5. Idempotency: Same key + different payload -> 409 IDEMPOTENCY_CONFLICT
    const conflictRes = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: {
        operation: 'sales_invoice',
        idempotencyKey: 'emu_inv_multi_001',
        payload: { ...invPayload, lines: [{ itemId: 'item_oil', qty: 5, discountPct: 0 }] },
      },
    });
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.json.code, 'IDEMPOTENCY_CONFLICT');

    // 6. Idempotency: Restart Express server completely and retry same key -> safe replay from Firestore!
    await new Promise((resolve) => server.close(resolve));
    ({ server, baseUrl } = await startAppInstance());

    const replayAfterRestart = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: { operation: 'sales_invoice', idempotencyKey: 'emu_inv_multi_001', payload: invPayload },
    });
    assert.equal(replayAfterRestart.status, 200);
    assert.equal(replayAfterRestart.json.idempotentReplay, true);
    assert.equal(replayAfterRestart.json.docId, invRes.json.docId);
    assert.equal(replayAfterRestart.json.docNumber, invRes.json.docNumber);

    // Stock was NOT deducted twice after restart replay
    const oilAfterReplay = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    assert.equal(oilAfterReplay.qtyOnHand, 7);

    // 7. Concurrent duplicate submission with SAME idempotency key against REAL Firestore Emulator
    const dupPayload = {
      shopId: 'shop_bunder_1',
      routeId: 'route_bunder',
      docDate: '2027-01-01',
      lines: [{ itemId: 'item_oil', qty: 2, discountPct: 0 }],
    };
    const [dupA, dupB] = await Promise.all([
      jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
        method: 'POST',
        token: sm1.token,
        body: { operation: 'sales_invoice', idempotencyKey: 'emu_concurrent_dup_1', payload: dupPayload },
      }),
      jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
        method: 'POST',
        token: sm1.token,
        body: { operation: 'sales_invoice', idempotencyKey: 'emu_concurrent_dup_1', payload: dupPayload },
      }),
    ]);
    assert.ok([200, 201].includes(dupA.status), `dupA unexpected status ${dupA.status}: ${JSON.stringify(dupA.json)}`);
    assert.ok([200, 201].includes(dupB.status), `dupB unexpected status ${dupB.status}: ${JSON.stringify(dupB.json)}`);
    assert.equal(dupA.json.docId, dupB.json.docId);
    assert.equal(dupA.json.docNumber, dupB.json.docNumber);
    // Oil went from 7 -> 5 (deducted ONCE, never twice!)
    const oilAfterDup = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    assert.equal(oilAfterDup.qtyOnHand, 5);

    // 8. Concurrent stock contention against REAL Firestore Emulator (5 Oil left; two concurrent requests for 4 Oil each!)
    const racePayload = {
      shopId: 'shop_bunder_1',
      routeId: 'route_bunder',
      docDate: '2027-01-01',
      lines: [{ itemId: 'item_oil', qty: 4, discountPct: 0 }],
    };
    const [race1, race2] = await Promise.all([
      jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
        method: 'POST',
        token: sm1.token,
        body: { operation: 'sales_invoice', idempotencyKey: 'emu_race_a', payload: racePayload },
      }),
      jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
        method: 'POST',
        token: sm1.token,
        body: { operation: 'sales_invoice', idempotencyKey: 'emu_race_b', payload: racePayload },
      }),
    ]);
    const raceStatuses = [race1.status, race2.status].sort((a, b) => a - b);
    assert.deepEqual(
      raceStatuses,
      [201, 422],
      `Exactly one concurrent invoice must succeed (201) and one must fail cleanly (422 INSUFFICIENT_STOCK), got ${JSON.stringify([race1, race2])}`,
    );
    const oilAfterRace = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    assert.equal(oilAfterRace.qtyOnHand, 1, 'Zero overselling: 5 - 4 = 1 Oil remaining');

    // Verify no partial invoice document was written for the failed race contender
    const allSalesSnaps = await db.collection('salesDocuments').get();
    assert.equal(allSalesSnaps.size, 3, 'Exactly 3 committed invoices exist (multi + dup + 1 race winner); zero partial docs');

    // 9. Credit note (saleable customer return of 1 Coffee back to Salesman van)
    const cnRes = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: {
        operation: 'credit_note',
        idempotencyKey: 'emu_cn_1',
        payload: {
          originalInvoiceId: invRes.json.docId,
          docDate: '2027-01-01',
          returnCondition: 'saleable',
          returnReason: 'Customer returned 1 unopened packet',
          lines: [{ itemId: 'item_coffee', qty: 1 }],
        },
      },
    });
    assert.equal(cnRes.status, 201, `Credit note failed: ${JSON.stringify(cnRes.json)}`);
    const coffeeAfterCn = (await db.collection('stockBalances').doc(makeStockBalanceId('item_coffee', sm1WhId)).get()).data();
    assert.equal(coffeeAfterCn.qtyOnHand, 5, 'Saleable credit note restores 1 Coffee to salesman van (4 + 1 = 5)');

    // 10. Unsold stock return (1 remaining Oil returned from Salesman van -> Main Godown)
    const retRes = await jsonRequest(baseUrl, '/api/business/trusted-post/commit', {
      method: 'POST',
      token: sm1.token,
      body: {
        operation: 'unsold_stock_return',
        idempotencyKey: 'emu_unsold_oil_1',
        payload: { itemId: 'item_oil', qty: 1, movementDate: '2027-01-01' },
      },
    });
    assert.equal(retRes.status, 201, `Unsold return failed: ${JSON.stringify(retRes.json)}`);
    const sm1OilFinal = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', sm1WhId)).get()).data();
    const mainOilFinal = (await db.collection('stockBalances').doc(makeStockBalanceId('item_oil', 'wh_main')).get()).data();
    assert.equal(sm1OilFinal.qtyOnHand, 0);
    assert.equal(mainOilFinal.qtyOnHand, 41);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    await shutdownTrustedAdminApp();
  }
});
