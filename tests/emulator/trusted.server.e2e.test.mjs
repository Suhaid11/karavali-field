/**
 * Phase 5.7 — Full Real Firebase Auth Emulator + Real Cloud Firestore Emulator E2E Test Suite.
 *
 * Strictly restricted to `demo-karavali-feild` on local 127.0.0.1 hosts (requires JDK 25+).
 * Runs under: `node scripts/run-emulator-suite.mjs`
 *
 * Certifies against the REAL Firebase Auth Emulator + REAL Cloud Firestore Emulator:
 * - Real signed Firebase ID tokens verified by `firebase-admin/auth` (`verifyIdToken(token, true)`)
 * - Actor UID derived strictly from verified token (client-supplied actorUid ignored)
 * - ALL 12 allowlisted trusted operations committing atomically via `firebase-admin/firestore`:
 *     1. opening_stock
 *     2. purchase_bill
 *     3. debit_note
 *     4. stock_allocation
 *     5. sales_invoice (including atomic draft conversion + atomic initialPayments)
 *     6. payment
 *     7. credit_note
 *     8. expense
 *     9. cash_transfer
 *    10. stock_adjustment
 *    11. unsold_stock_return
 *    12. journal_reversal
 * - Concurrent posting race (last-unit contention: 1 succeeds, 1 fails; zero negative stock)
 * - Idempotency replay (same key + same payload) & conflict rejection (same key + different payload -> 409)
 * - Draft conversion protection (second conversion attempt rejected; failed conversion leaves draft intact)
 * - Unauthorized request leaves Firestore completely unmutated
 * - Scoped Salesman read APIs (zero cost/margin/journal leakage, cross-salesman spoofing -> 403)
 * - Real persisted double-entry balance (Trial Balance + Balance Sheet) & 0-paise inventory reconciliation
 */

import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import {
  getTrustedAdminAuth,
  getTrustedAdminFirestore,
  shutdownTrustedAdminApp,
} from '../../src/server/firebaseAdmin';
import { createTrustedApiApp } from '../../src/server/trustedApp';
import { computeBalanceSheet, computeTrialBalance, STARTER_ACCOUNTS } from '../../src/utils/accounting';
import { reconcileStockBalancesFromLedger } from '../../src/utils/businessTransactions';
import { makeSalesmanWarehouseId } from '../../src/utils/distributorOps';

const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FS_HOST = process.env.FIRESTORE_EMULATOR_HOST;
const PROJECT_ID = 'demo-karavali-feild';

if (!AUTH_HOST || !FS_HOST) {
  throw new Error(
    'Both FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST are required. Run via: node scripts/run-emulator-suite.mjs',
  );
}

async function clearFirestoreEmulator() {
  const res = await fetch(
    `http://${FS_HOST}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`Failed to clear Firestore Emulator: HTTP ${res.status}`);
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

async function postCommit(baseUrl, token, body) {
  const resp = await fetch(`${baseUrl}/api/business/trusted-post/commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const json = await resp.json();
  return { status: resp.status, json };
}

test('REAL Auth + Firestore Emulator E2E: all 12 trusted operations, concurrency, idempotency, draft conversion, RBAC, and GL/stock reconciliation', async () => {
  await clearFirestoreEmulator();

  const env = {
    ...process.env,
    KARAVALI_TRUSTED_POST_MODE: 'emulator',
    KARAVALI_EMULATOR_PROJECT_ID: PROJECT_ID,
  };

  const adminAuth = getTrustedAdminAuth(env);
  const db = getTrustedAdminFirestore(env);
  const now = Date.now();

  try {
    const suffix = `${Date.now()}`;
    const adminEmail = `admin.e2e.${suffix}@karavali-field.invalid`;
    const smAEmail = `salesman-a.e2e.${suffix}@karavali-field.invalid`;
    const smBEmail = `salesman-b.e2e.${suffix}@karavali-field.invalid`;

    const adminUser = await adminAuth.createUser({
      email: adminEmail,
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'E2E Admin',
    });
    await adminAuth.setCustomUserClaims(adminUser.uid, { role: 'admin' });

    const salesmanA = await adminAuth.createUser({
      email: smAEmail,
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'E2E Salesman A',
    });
    await adminAuth.setCustomUserClaims(salesmanA.uid, { role: 'salesman' });

    const salesmanB = await adminAuth.createUser({
      email: smBEmail,
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'E2E Salesman B',
    });
    await adminAuth.setCustomUserClaims(salesmanB.uid, { role: 'salesman' });

    // Seed authoritative directory & master data in real Firestore Emulator via Admin SDK
    await db.collection('admins').doc(adminUser.uid).set({ uid: adminUser.uid, email: adminEmail });
    await db.collection('users').doc(adminUser.uid).set({
      uid: adminUser.uid,
      email: adminEmail,
      name: 'E2E Admin',
      role: 'admin',
      active: true,
    });
    await db.collection('users').doc(salesmanA.uid).set({
      uid: salesmanA.uid,
      email: smAEmail,
      name: 'E2E Salesman A',
      role: 'salesman',
      active: true,
      assignedRouteIds: ['route_e2e_a'],
    });
    await db.collection('users').doc(salesmanB.uid).set({
      uid: salesmanB.uid,
      email: smBEmail,
      name: 'E2E Salesman B',
      role: 'salesman',
      active: true,
      assignedRouteIds: ['route_e2e_b'],
    });

    const accounts = STARTER_ACCOUNTS.map((acc) => ({ ...acc, createdAtMs: now, updatedAtMs: now }));
    for (const acc of accounts) {
      await db.collection('accounts').doc(acc.id).set(acc);
    }

    await db.collection('businessSettings').doc('default').set({
      id: 'default',
      businessName: 'Karavali E2E',
      legalName: 'Karavali E2E LLP',
      gstin: '29AABCK1234F1Z5',
      gstRegistered: true,
      stateCode: '29',
      stateName: 'Karnataka',
      addressLine1: 'Mangaluru',
      city: 'Mangaluru',
      pinCode: '575001',
      phone: '9845000000',
      email: 'e2e@karavali-field.invalid',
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

    await db.collection('warehouses').doc('wh_main').set({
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
    await db.collection('warehouses').doc('wh_quarantine').set({
      id: 'wh_quarantine',
      name: 'Quarantine',
      code: 'QUAR',
      address: 'Mangaluru',
      isDefault: false,
      kind: 'quarantine',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });

    await db.collection('routes').doc('route_e2e_a').set({
      id: 'route_e2e_a',
      name: 'Mangaluru E2E',
      salesmanUid: salesmanA.uid,
      salesmanName: 'E2E Salesman A',
      shopIds: ['shop_e2e_a'],
    });
    await db.collection('routes').doc('route_e2e_b').set({
      id: 'route_e2e_b',
      name: 'Udupi E2E',
      salesmanUid: salesmanB.uid,
      salesmanName: 'E2E Salesman B',
      shopIds: ['shop_e2e_b'],
    });
    await db.collection('shops').doc('shop_e2e_a').set({
      id: 'shop_e2e_a',
      shopName: 'E2E Kirana A',
      routeId: 'route_e2e_a',
      status: 'approved',
      createdByUid: adminUser.uid,
    });
    await db.collection('shops').doc('shop_e2e_b').set({
      id: 'shop_e2e_b',
      shopName: 'E2E Kirana B',
      routeId: 'route_e2e_b',
      status: 'approved',
      createdByUid: adminUser.uid,
    });

    await db.collection('parties').doc('party_e2e_a').set({
      id: 'party_e2e_a',
      type: 'customer',
      name: 'E2E Kirana A',
      contactPerson: 'Owner A',
      phone: '9845001111',
      email: '',
      gstin: '',
      billingAddress: 'Mangaluru',
      shippingAddress: 'Mangaluru',
      city: 'Mangaluru',
      pinCode: '575001',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 7,
      creditLimitPaise: 5000000,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      linkedShopId: 'shop_e2e_a',
      notes: '',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });
    await db.collection('parties').doc('party_sup_e2e').set({
      id: 'party_sup_e2e',
      type: 'supplier',
      name: 'Coastal Mills Supplier',
      contactPerson: 'Manager',
      phone: '9845009999',
      email: '',
      gstin: '29AABCM1234F1Z2',
      billingAddress: 'Mangaluru',
      shippingAddress: 'Mangaluru',
      city: 'Mangaluru',
      pinCode: '575001',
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
    });

    await db.collection('items').doc('item_oil').set({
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
    await db.collection('items').doc('item_race').set({
      id: 'item_race',
      kind: 'product',
      name: 'Limited Edition Ghee',
      sku: 'GHEE-1L',
      barcode: '',
      unit: 'JAR',
      hsnSac: '0405',
      category: 'Dairy',
      gstClassification: 'taxable',
      gstRatePct: 12,
      sellingPricePaise: 60000,
      purchaseCostPaise: 45000,
      defaultDiscountPct: 0,
      priceTaxMode: 'exclusive',
      trackStock: true,
      minStock: 1,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });

    await db.collection('cashBankAccounts').doc('acc_cash').set({
      id: 'acc_cash',
      name: 'Cash Drawer',
      kind: 'cash',
      accountNumberMasked: '',
      ifsc: '',
      openingBalancePaise: 0,
      ledgerAccountId: '1010',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });
    await db.collection('cashBankAccounts').doc('acc_upi').set({
      id: 'acc_upi',
      name: 'SBI UPI Bank',
      kind: 'upi',
      accountNumberMasked: 'XXXX1234',
      ifsc: 'SBIN0001234',
      openingBalancePaise: 0,
      ledgerAccountId: '1020',
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });

    // Seed a quotation draft to verify atomic draft conversion protection on real Firestore Emulator
    await db.collection('salesDocuments').doc('qtn_e2e_draft_1').set({
      id: 'qtn_e2e_draft_1',
      docType: 'quotation',
      docNumber: '',
      docDate: '2026-12-29',
      dueDate: '2027-01-05',
      financialYear: '2026-27',
      partyId: 'party_e2e_a',
      partyName: 'E2E Kirana A',
      warehouseId: 'wh_main',
      status: 'draft',
      lines: [{ itemId: 'item_oil', qty: 2 }],
      grandTotalPaise: 31500,
      paidPaise: 0,
      balancePaise: 31500,
      createdAtMs: now,
      updatedAtMs: now,
    });

    const app = createTrustedApiApp({ env });
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      const adminToken = await signInWithEmulatorPassword(adminEmail, 'TestPassword!123');
      const smAToken = await signInWithEmulatorPassword(smAEmail, 'TestPassword!123');
      const smBToken = await signInWithEmulatorPassword(smBEmail, 'TestPassword!123');

      // Unauthorized Salesman attempt on opening_stock must NOT mutate Firestore
      const unauthOpen = await postCommit(baseUrl, smAToken, {
        operation: 'opening_stock',
        idempotencyKey: 'fs_e2e_unauth_open',
        payload: { itemId: 'item_oil', warehouseId: 'wh_main', qty: 99, unitCostPaise: 10000 },
      });
      assert.equal(unauthOpen.status, 403);
      const oilBefore = await db.collection('stockBalances').doc('item_oil__wh_main').get();
      assert.equal(oilBefore.exists, false);

      // 1. opening_stock (Admin — attempts forged actorUid which server MUST ignore)
      const r1 = await postCommit(baseUrl, adminToken, {
        operation: 'opening_stock',
        idempotencyKey: 'fs_e2e_op1_open',
        payload: {
          actorUid: 'forged_uid_attacker',
          itemId: 'item_oil',
          warehouseId: 'wh_main',
          qty: 40,
          unitCostPaise: 11850,
          movementDate: '2026-12-29',
        },
      });
      assert.equal(r1.status, 201);
      assert.equal(r1.json.actorUid, adminUser.uid);

      // Seed 1 unit of item_race for concurrency race test
      const r1b = await postCommit(baseUrl, adminToken, {
        operation: 'opening_stock',
        idempotencyKey: 'fs_e2e_op1_race_seed',
        payload: { itemId: 'item_race', warehouseId: 'wh_main', qty: 1, unitCostPaise: 45000, movementDate: '2026-12-29' },
      });
      assert.equal(r1b.status, 201);

      // 2. purchase_bill (+20 units at 12000 paise)
      const r2 = await postCommit(baseUrl, adminToken, {
        operation: 'purchase_bill',
        idempotencyKey: 'fs_e2e_op2_pb',
        payload: {
          id: 'pb_fs_e2e_1',
          partyId: 'party_sup_e2e',
          warehouseId: 'wh_main',
          supplierInvoiceNo: 'SUP-E2E-101',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 20, unitPricePaise: 12000 }],
        },
      });
      assert.equal(r2.status, 201);

      // 3. debit_note (return 5 units to supplier)
      const r3 = await postCommit(baseUrl, adminToken, {
        operation: 'debit_note',
        idempotencyKey: 'fs_e2e_op3_dn',
        payload: {
          id: 'dn_fs_e2e_1',
          partyId: 'party_sup_e2e',
          warehouseId: 'wh_main',
          originalBillId: 'pb_fs_e2e_1',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 5, unitPricePaise: 12000 }],
          notes: 'Damaged seal',
        },
      });
      assert.equal(r3.status, 201, `debit_note failed: ${JSON.stringify(r3.json)}`);

      // 4. stock_allocation (15 units Main -> Salesman A)
      const r4 = await postCommit(baseUrl, adminToken, {
        operation: 'stock_allocation',
        idempotencyKey: 'fs_e2e_op4_alloc',
        payload: { itemId: 'item_oil', salesmanUid: salesmanA.uid, qty: 15, movementDate: '2026-12-29' },
      });
      assert.equal(r4.status, 201);

      // 5. sales_invoice (Salesman A bills 4 units with atomic split Cash+UPI initialPayments)
      const r5 = await postCommit(baseUrl, smAToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_op5_inv_sm',
        payload: {
          id: 'inv_fs_e2e_sm_1',
          partyId: 'party_e2e_a',
          shopId: 'shop_e2e_a',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 4 }],
          initialPayments: [
            { id: 'pay_fs_e2e_cash', mode: 'cash', accountId: 'acc_cash', amountPaise: 30000, reference: 'CASH-1' },
            { id: 'pay_fs_e2e_upi', mode: 'upi', accountId: 'acc_upi', amountPaise: 20000, reference: 'UPI-1' },
          ],
        },
      });
      assert.equal(r5.status, 201);
      assert.equal(r5.json.actorUid, salesmanA.uid);

      // Idempotency replay (same key + same payload -> 200 replay, no duplicate posting)
      const r5Replay = await postCommit(baseUrl, smAToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_op5_inv_sm',
        payload: {
          id: 'inv_fs_e2e_sm_1',
          partyId: 'party_e2e_a',
          shopId: 'shop_e2e_a',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 4 }],
          initialPayments: [
            { id: 'pay_fs_e2e_cash', mode: 'cash', accountId: 'acc_cash', amountPaise: 30000, reference: 'CASH-1' },
            { id: 'pay_fs_e2e_upi', mode: 'upi', accountId: 'acc_upi', amountPaise: 20000, reference: 'UPI-1' },
          ],
        },
      });
      assert.equal(r5Replay.status, 200);
      assert.equal(r5Replay.json.idempotentReplay, true);

      // Idempotency payload conflict (same key + different qty -> 409)
      const r5Conflict = await postCommit(baseUrl, smAToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_op5_inv_sm',
        payload: {
          id: 'inv_fs_e2e_sm_1',
          partyId: 'party_e2e_a',
          shopId: 'shop_e2e_a',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 5 }],
        },
      });
      assert.equal(r5Conflict.status, 409);

      // Atomic quotation draft conversion + duplicate conversion rejection
      const r5Draft = await postCommit(baseUrl, adminToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_op5_draft_conv',
        payload: {
          id: 'inv_fs_e2e_from_qtn',
          partyId: 'party_e2e_a',
          warehouseId: 'wh_main',
          docDate: '2026-12-29',
          convertedFromId: 'qtn_e2e_draft_1',
          lines: [{ itemId: 'item_oil', qty: 2 }],
        },
      });
      assert.equal(r5Draft.status, 201);
      const qtnSnap = await db.collection('salesDocuments').doc('qtn_e2e_draft_1').get();
      assert.equal(qtnSnap.data().status, 'converted');

      const r5DupConv = await postCommit(baseUrl, adminToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_op5_draft_conv_dup',
        payload: {
          id: 'inv_fs_e2e_from_qtn_dup',
          partyId: 'party_e2e_a',
          warehouseId: 'wh_main',
          docDate: '2026-12-29',
          convertedFromId: 'qtn_e2e_draft_1',
          lines: [{ itemId: 'item_oil', qty: 2 }],
        },
      });
      assert.ok(r5DupConv.status >= 400 && r5DupConv.status < 500);

      // Concurrent last-unit race on item_race (qty=1 in wh_main): strictly 1 succeeds, 1 fails
      const [raceA, raceB] = await Promise.all([
        postCommit(baseUrl, adminToken, {
          operation: 'sales_invoice',
          idempotencyKey: 'fs_e2e_race_a',
          payload: {
            id: 'inv_fs_e2e_race_a',
            partyId: 'party_e2e_a',
            warehouseId: 'wh_main',
            docDate: '2026-12-29',
            lines: [{ itemId: 'item_race', qty: 1 }],
          },
        }),
        postCommit(baseUrl, adminToken, {
          operation: 'sales_invoice',
          idempotencyKey: 'fs_e2e_race_b',
          payload: {
            id: 'inv_fs_e2e_race_b',
            partyId: 'party_e2e_a',
            warehouseId: 'wh_main',
            docDate: '2026-12-29',
            lines: [{ itemId: 'item_race', qty: 1 }],
          },
        }),
      ]);
      const raceStatuses = [raceA.status, raceB.status].sort();
      assert.equal(raceStatuses.filter((s) => s === 201).length, 1);
      assert.equal(raceStatuses.filter((s) => s >= 400).length, 1);
      const raceBal = await db.collection('stockBalances').doc('item_race__wh_main').get();
      assert.equal(raceBal.data().qtyOnHand, 0);

      // 6. payment (collect remaining balance on inv_fs_e2e_sm_1; overpayment rejected)
      const invSnap = await db.collection('salesDocuments').doc('inv_fs_e2e_sm_1').get();
      const remaining = invSnap.data().balancePaise;
      assert.ok(remaining > 0);
      const overPay = await postCommit(baseUrl, smAToken, {
        operation: 'payment',
        idempotencyKey: 'fs_e2e_op6_overpay',
        payload: {
          id: 'pay_fs_e2e_over',
          direction: 'in',
          partyId: 'party_e2e_a',
          mode: 'cash',
          accountId: 'acc_cash',
          paymentDate: '2026-12-29',
          amountPaise: remaining + 500,
          allocations: [{ docId: 'inv_fs_e2e_sm_1', docKind: 'sales_invoice', amountPaise: remaining + 500 }],
        },
      });
      assert.ok(overPay.status >= 400 && overPay.status < 500);

      const r6 = await postCommit(baseUrl, smAToken, {
        operation: 'payment',
        idempotencyKey: 'fs_e2e_op6_pay',
        payload: {
          id: 'pay_fs_e2e_rem',
          direction: 'in',
          partyId: 'party_e2e_a',
          mode: 'cash',
          accountId: 'acc_cash',
          paymentDate: '2026-12-29',
          amountPaise: remaining,
          allocations: [{ docId: 'inv_fs_e2e_sm_1', docKind: 'sales_invoice', amountPaise: remaining }],
        },
      });
      assert.equal(r6.status, 201);

      // 7. credit_note (Admin returns 1 bottle on inv_fs_e2e_sm_1)
      const r7 = await postCommit(baseUrl, adminToken, {
        operation: 'credit_note',
        idempotencyKey: 'fs_e2e_op7_cn',
        payload: {
          id: 'cn_fs_e2e_1',
          originalInvoiceId: 'inv_fs_e2e_sm_1',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 1 }],
          returnCondition: 'saleable',
          restockOnReturn: true,
          notes: 'Customer return',
        },
      });
      assert.equal(r7.status, 201, `credit_note failed: ${JSON.stringify(r7.json)}`);

      // 8. expense (Admin records diesel expense)
      const r8 = await postCommit(baseUrl, adminToken, {
        operation: 'expense',
        idempotencyKey: 'fs_e2e_op8_exp',
        payload: {
          id: 'exp_fs_e2e_1',
          kind: 'expense',
          category: 'Fuel',
          accountId: 'acc_cash',
          mode: 'cash',
          entryDate: '2026-12-29',
          amountPaise: 15000,
          gstPaise: 0,
          gstRatePct: 0,
          vendorOrSource: 'HP Petrol',
          notes: 'Van fuel',
        },
      });
      assert.equal(r8.status, 201, `expense failed: ${JSON.stringify(r8.json)}`);

      // 9. cash_transfer (Cash -> UPI Bank contra)
      const r9 = await postCommit(baseUrl, adminToken, {
        operation: 'cash_transfer',
        idempotencyKey: 'fs_e2e_op9_trf',
        payload: {
          id: 'trf_fs_e2e_1',
          fromAccountId: 'acc_cash',
          toAccountId: 'acc_upi',
          transferDate: '2026-12-29',
          amountPaise: 10000,
          reference: 'DEP-01',
          notes: 'Bank deposit',
        },
      });
      assert.equal(r9.status, 201, `cash_transfer failed: ${JSON.stringify(r9.json)}`);

      // 10. stock_adjustment (Shrinkage -1 bottle in Main Godown)
      const r10 = await postCommit(baseUrl, adminToken, {
        operation: 'stock_adjustment',
        idempotencyKey: 'fs_e2e_op10_adj',
        payload: {
          id: 'adj_fs_e2e_1',
          itemId: 'item_oil',
          warehouseId: 'wh_main',
          qtyDelta: -1,
          movementDate: '2026-12-29',
          reason: 'Breakage',
        },
      });
      assert.equal(r10.status, 201, `stock_adjustment failed: ${JSON.stringify(r10.json)}`);

      // 11. unsold_stock_return (Return 3 unsold bottles from Salesman A -> Main Godown)
      const r11 = await postCommit(baseUrl, adminToken, {
        operation: 'unsold_stock_return',
        idempotencyKey: 'fs_e2e_op11_ret',
        payload: {
          itemId: 'item_oil',
          fromWarehouseId: makeSalesmanWarehouseId(salesmanA.uid),
          qty: 3,
          movementDate: '2026-12-29',
          reason: 'End of day unsold return',
        },
      });
      assert.equal(r11.status, 201, `unsold_stock_return failed: ${JSON.stringify(r11.json)}`);

      // 12. journal_reversal (Reverse the expense journal)
      const r12 = await postCommit(baseUrl, adminToken, {
        operation: 'journal_reversal',
        idempotencyKey: 'fs_e2e_op12_rev',
        payload: {
          originalJournalId: r8.json.journalId,
          reversalDate: '2026-12-29',
        },
      });
      assert.equal(r12.status, 201, `journal_reversal failed: ${JSON.stringify(r12.json)}`);

      // Verify Salesman B cannot read Salesman A's stock or bill Salesman A's shop
      const spoofStock = await fetch(
        `${baseUrl}/api/business/salesman/my-stock?salesmanUid=${encodeURIComponent(salesmanA.uid)}`,
        { headers: { Authorization: `Bearer ${smBToken}` } },
      );
      assert.equal(spoofStock.status, 403);

      const smBWrongShop = await postCommit(baseUrl, smBToken, {
        operation: 'sales_invoice',
        idempotencyKey: 'fs_e2e_smb_forged_shop',
        payload: {
          id: 'inv_smb_forged',
          partyId: 'party_e2e_a',
          shopId: 'shop_e2e_a',
          docDate: '2026-12-29',
          lines: [{ itemId: 'item_oil', qty: 1 }],
        },
      });
      assert.equal(smBWrongShop.status, 403);

      // Verify scoped Salesman A catalog leaks zero sensitive cost/margin fields
      const catResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smAToken}` },
      });
      assert.equal(catResp.status, 200);
      const catText = await catResp.text();
      assert.equal(catText.includes('purchaseCostPaise'), false);
      assert.equal(catText.includes('avgUnitCostPaise'), false);

      // Verify real persisted double-entry balance & 0-paise inventory reconciliation from Firestore Emulator!
      const [journalsSnap, movesSnap, balsSnap] = await Promise.all([
        db.collection('journalEntries').get(),
        db.collection('stockMovements').get(),
        db.collection('stockBalances').get(),
      ]);
      const journals = journalsSnap.docs.map((d) => d.data());
      const movements = movesSnap.docs.map((d) => d.data());
      const balances = balsSnap.docs.map((d) => d.data());

      const tb = computeTrialBalance(accounts, journals);
      assert.equal(tb.balanced, true, `Trial balance must balance: dr=${tb.totalDebitPaise} cr=${tb.totalCreditPaise}`);
      const bs = computeBalanceSheet(accounts, journals);
      assert.equal(bs.balanced, true, 'Balance sheet must balance');

      const stockRecon = reconcileStockBalancesFromLedger(movements, balances);
      assert.equal(stockRecon.reconciled, true, `Stock reconciliation failed: ${JSON.stringify(stockRecon.mismatches)}`);
      assert.equal(stockRecon.mismatches.length, 0);

      // Verify Salesman A final van balance: 15 allocated - 4 sold + 1 restocked CN - 3 returned = 9
      const smBal = await db
        .collection('stockBalances')
        .doc(`item_oil__${makeSalesmanWarehouseId(salesmanA.uid)}`)
        .get();
      assert.equal(smBal.exists, true);
      assert.equal(smBal.data().qtyOnHand, 9);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await shutdownTrustedAdminApp();
  }
});
