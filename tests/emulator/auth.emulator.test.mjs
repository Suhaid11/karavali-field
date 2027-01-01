/**
 * Phase 5.6 / 5.12 — REAL Firebase Auth Emulator + `firebase-admin` Token Verification Suite.
 *
 * Runs live against the REAL Firebase Auth Emulator (`demo-karavali-feild` on 127.0.0.1)
 * WITHOUT requiring Java!
 *
 * Verifies:
 * 1. Real Auth Emulator user creation (Admin A, Admin B, Salesman A, Salesman B, Pending Salesman,
 *    Rejected Salesman, Suspended Salesman, Other-Org User, Conflict User)
 * 2. Real Auth Emulator custom claims (`{ role, organizationId }`)
 * 3. Real Auth Emulator REST `signInWithPassword` -> real Firebase Auth Emulator ID tokens
 * 4. Real `firebase-admin/auth` `verifyIdToken(token, checkRevoked=true)` inside Express middleware
 * 5. Pending / Rejected / Suspended / Other-Org users fail closed with HTTP 403
 * 6. Admin B approves Pending Salesman via `POST /api/admin/users/provision` -> claims set ->
 *    fresh sign-in succeeds on `/api/admin/auth-status` (proving multi-Admin equal provisioning parity!)
 * 7. Admin A revokes Admin B via `POST /api/admin/users/provision` -> real `revokeRefreshTokens`
 *    invalidates Admin B's prior token (`401 AUTH_TOKEN_REVOKED`)
 * 8. Real disabled user (`updateUser({ disabled: true })`) -> HTTP 401 AUTH_USER_DISABLED
 * 9. Real role mismatch (custom claim vs authoritative directory) -> HTTP 403 ROLE_CONFLICT
 * 10. Real Express trusted commit & scoped Salesman read APIs with real Auth Emulator ID tokens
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
const ORG_1 = 'org_karavali_default';
const ORG_2 = 'org_other_distributor';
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
  store.seed('admins', uids.adminA, { uid: uids.adminA, email: 'admin.test@karavali-field.invalid', active: true, organizationId: ORG_1 });
  store.seed('users', uids.adminA, {
    uid: uids.adminA,
    email: 'admin.test@karavali-field.invalid',
    name: 'Auth Emulator Admin A',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1,
  });
  store.seed('admins', uids.adminB, { uid: uids.adminB, email: 'admin-b.test@karavali-field.invalid', active: true, organizationId: ORG_1 });
  store.seed('users', uids.adminB, {
    uid: uids.adminB,
    email: 'admin-b.test@karavali-field.invalid',
    name: 'Auth Emulator Admin B',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1,
  });
  store.seed('users', uids.salesmanA, {
    uid: uids.salesmanA,
    email: 'salesman-a.test@karavali-field.invalid',
    name: 'Salesman A Emulator',
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1,
    assignedRouteIds: ['route_a'],
  });
  store.seed('users', uids.salesmanB, {
    uid: uids.salesmanB,
    email: 'salesman-b.test@karavali-field.invalid',
    name: 'Salesman B Emulator',
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1,
    assignedRouteIds: ['route_b'],
  });
  store.seed('users', uids.pendingSalesman, {
    uid: uids.pendingSalesman,
    email: 'pending-sales.test@karavali-field.invalid',
    name: 'Pending Salesman',
    role: 'salesman',
    active: false,
    accountStatus: 'pending_approval',
    organizationId: ORG_1,
  });
  store.seed('users', uids.rejectedSalesman, {
    uid: uids.rejectedSalesman,
    email: 'rejected-sales.test@karavali-field.invalid',
    name: 'Rejected Salesman',
    role: 'salesman',
    active: false,
    accountStatus: 'rejected',
    rejectionReason: 'Not part of team',
    organizationId: ORG_1,
  });
  store.seed('users', uids.suspendedSalesman, {
    uid: uids.suspendedSalesman,
    email: 'suspended-sales.test@karavali-field.invalid',
    name: 'Suspended Salesman',
    role: 'salesman',
    active: false,
    accountStatus: 'suspended',
    organizationId: ORG_1,
  });
  store.seed('users', uids.otherOrgUser, {
    uid: uids.otherOrgUser,
    email: 'other-org.test@karavali-field.invalid',
    name: 'Other Org User',
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1, // Claim says ORG_2 -> ORGANIZATION_MISMATCH
  });
  store.seed('users', uids.conflict, {
    uid: uids.conflict,
    email: 'conflict.test@karavali-field.invalid',
    name: 'Conflict User',
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_1,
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

test('REAL Firebase Auth Emulator: verifies multi-Admin parity, Salesman approval lifecycle, token revocation, disabled accounts, role conflicts, and scoped APIs', async () => {
  const adminApp = initializeApp({ projectId: PROJECT_ID }, `auth-emu-test-${Date.now()}`);
  const adminAuth = getAuth(adminApp);

  try {
    // 1. Create synthetic test users in REAL Firebase Auth Emulator
    const adminA = await adminAuth.createUser({
      email: 'admin.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Auth Emulator Admin A',
    });
    await adminAuth.setCustomUserClaims(adminA.uid, { role: 'admin', organizationId: ORG_1 });

    const adminB = await adminAuth.createUser({
      email: 'admin-b.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Auth Emulator Admin B',
    });
    await adminAuth.setCustomUserClaims(adminB.uid, { role: 'admin', organizationId: ORG_1 });

    const salesmanA = await adminAuth.createUser({
      email: 'salesman-a.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Salesman A Emulator',
    });
    await adminAuth.setCustomUserClaims(salesmanA.uid, { role: 'salesman', organizationId: ORG_1 });

    const salesmanB = await adminAuth.createUser({
      email: 'salesman-b.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Salesman B Emulator',
    });
    await adminAuth.setCustomUserClaims(salesmanB.uid, { role: 'salesman', organizationId: ORG_1 });

    const pendingSalesman = await adminAuth.createUser({
      email: 'pending-sales.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Pending Salesman',
    });

    const rejectedSalesman = await adminAuth.createUser({
      email: 'rejected-sales.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Rejected Salesman',
    });

    const suspendedSalesman = await adminAuth.createUser({
      email: 'suspended-sales.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Suspended Salesman',
    });

    const otherOrgUser = await adminAuth.createUser({
      email: 'other-org.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Other Org User',
    });
    await adminAuth.setCustomUserClaims(otherOrgUser.uid, { role: 'salesman', organizationId: ORG_2 });

    const conflictUser = await adminAuth.createUser({
      email: 'conflict.test@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'Conflict User',
    });
    // Token claims admin, but Firestore users/{uid} says salesman -> MUST fail closed with 403 ROLE_CONFLICT
    await adminAuth.setCustomUserClaims(conflictUser.uid, { role: 'admin', organizationId: ORG_1 });

    // Brand-new Auth users with NO Firestore users/{uid} profile yet (simulates delight10415@gmail.com incident)
    const brandNewGoogle1 = await adminAuth.createUser({
      email: 'new-google-1@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'New Google User One',
    });
    const brandNewGoogle2 = await adminAuth.createUser({
      email: 'new-google-2@karavali-field.invalid',
      password: 'TestPassword!123',
      emailVerified: true,
      displayName: 'New Google User Two',
    });

    const store = seedDirectoryStore({
      adminA: adminA.uid,
      adminB: adminB.uid,
      salesmanA: salesmanA.uid,
      salesmanB: salesmanB.uid,
      pendingSalesman: pendingSalesman.uid,
      rejectedSalesman: rejectedSalesman.uid,
      suspendedSalesman: suspendedSalesman.uid,
      otherOrgUser: otherOrgUser.uid,
      conflict: conflictUser.uid,
    });

    const app = createTrustedApiApp({
      env: {
        KARAVALI_ADMIN_PROVISIONING_MODE: 'emulator',
        KARAVALI_TRUSTED_POST_MODE: 'emulator',
      },
      tokenVerifier: {
        verifyIdToken: (token, checkRevoked = true) => adminAuth.verifyIdToken(token, checkRevoked),
      },
      authProvisioner: {
        getUser: (uid) => adminAuth.getUser(uid),
        getUserByEmail: (email) => adminAuth.getUserByEmail(email),
        setCustomUserClaims: (uid, claims) => adminAuth.setCustomUserClaims(uid, claims),
        revokeRefreshTokens: (uid) => adminAuth.revokeRefreshTokens(uid),
      },
      txRunner: store,
      dataReader: {
        getDoc: async (col, id) => store.peek(col, id),
        listCollection: async (col, max = 1000) => store.list(col).slice(0, max),
        setDoc: async (col, id, data) => store.seed(col, id, data),
        deleteDoc: async (col, id) => store.delete(col, id),
      },
    });

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      // 2. Obtain REAL Firebase Auth Emulator ID tokens
      const adminAToken = await signInWithEmulatorPassword('admin.test@karavali-field.invalid', 'TestPassword!123');
      const adminBToken = await signInWithEmulatorPassword('admin-b.test@karavali-field.invalid', 'TestPassword!123');
      const smAToken = await signInWithEmulatorPassword('salesman-a.test@karavali-field.invalid', 'TestPassword!123');
      const smBToken = await signInWithEmulatorPassword('salesman-b.test@karavali-field.invalid', 'TestPassword!123');
      const pendingToken = await signInWithEmulatorPassword('pending-sales.test@karavali-field.invalid', 'TestPassword!123');
      const rejectedToken = await signInWithEmulatorPassword('rejected-sales.test@karavali-field.invalid', 'TestPassword!123');
      const suspendedToken = await signInWithEmulatorPassword('suspended-sales.test@karavali-field.invalid', 'TestPassword!123');
      const otherOrgToken = await signInWithEmulatorPassword('other-org.test@karavali-field.invalid', 'TestPassword!123');
      const conflictToken = await signInWithEmulatorPassword('conflict.test@karavali-field.invalid', 'TestPassword!123');
      const newGoogle1Token = await signInWithEmulatorPassword('new-google-1@karavali-field.invalid', 'TestPassword!123');
      const newGoogle2Token = await signInWithEmulatorPassword('new-google-2@karavali-field.invalid', 'TestPassword!123');

      // 2b. POST /api/auth/bootstrap: brand-new Google users with missing Firestore profiles
      // MUST bootstrap safely into pending_approval, ignore spoofed client role/org, and be idempotent
      const boot1Resp = await fetch(`${baseUrl}/api/auth/bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newGoogle1Token}`,
        },
        body: JSON.stringify({ role: 'admin', active: true, organizationId: 'org_spoofed' }),
      });
      assert.equal(boot1Resp.status, 201);
      const boot1Json = await boot1Resp.json();
      assert.equal(boot1Json.created, true);
      assert.equal(boot1Json.state, 'pending_approval');
      assert.equal(boot1Json.profile.role, 'pending');
      assert.equal(boot1Json.profile.active, false);
      assert.equal(boot1Json.profile.organizationId, ORG_1);
      assert.equal(store.peek('users', brandNewGoogle1.uid)?.accountStatus, 'pending_approval');

      // Repeated call by brandNewGoogle1 is idempotent (200, created: false, zero duplicates)
      const boot1RepeatResp = await fetch(`${baseUrl}/api/auth/bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newGoogle1Token}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(boot1RepeatResp.status, 200);
      const boot1RepeatJson = await boot1RepeatResp.json();
      assert.equal(boot1RepeatJson.created, false);
      assert.equal(boot1RepeatJson.state, 'pending_approval');

      // Second brand-new Google user bootstraps cleanly too
      const boot2Resp = await fetch(`${baseUrl}/api/auth/bootstrap`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${newGoogle2Token}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(boot2Resp.status, 201);
      const boot2Json = await boot2Resp.json();
      assert.equal(boot2Json.state, 'pending_approval');
      assert.equal(store.peek('users', brandNewGoogle2.uid)?.email, 'new-google-2@karavali-field.invalid');

      // Existing Admin, Suspended, Rejected, and Other-Org users calling /api/auth/bootstrap
      // MUST preserve exact role/status and NEVER overwrite Admin/suspended/rejected state
      for (const [label, tok, expectedState] of [
        ['adminA', adminAToken, 'authorized_admin'],
        ['suspended', suspendedToken, 'suspended'],
        ['rejected', rejectedToken, 'rejected'],
        ['other-org', otherOrgToken, 'access_denied'],
      ]) {
        const resp = await fetch(`${baseUrl}/api/auth/bootstrap`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${tok}`,
          },
          body: JSON.stringify({}),
        });
        assert.equal(resp.status, 200, `Expected 200 bootstrap for ${label}`);
        const json = await resp.json();
        assert.equal(json.state, expectedState, `Expected state ${expectedState} for ${label}`);
      }

      // 3. Pending, Rejected, Suspended, and Other-Org users fail closed with 403
      for (const [label, tok, expectedCode] of [
        ['pending', pendingToken, 'USER_INACTIVE_OR_PENDING'],
        ['rejected', rejectedToken, 'USER_INACTIVE_OR_PENDING'],
        ['suspended', suspendedToken, 'USER_INACTIVE_OR_PENDING'],
        ['other-org', otherOrgToken, 'ORGANIZATION_MISMATCH'],
      ]) {
        const resp = await fetch(`${baseUrl}/api/admin/auth-status`, {
          headers: { Authorization: `Bearer ${tok}` },
        });
        assert.equal(resp.status, 403, `Expected 403 for ${label} user`);
        const body = await resp.json();
        assert.equal(body.code, expectedCode, `Expected ${expectedCode} for ${label} user`);
      }

      // 4. Salesman A CANNOT call Admin provisioning endpoint (403 ROLE_FORBIDDEN)
      const smProvResp = await fetch(`${baseUrl}/api/admin/users/provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${smAToken}`,
        },
        body: JSON.stringify({ targetUid: pendingSalesman.uid, role: 'salesman', accountStatus: 'active' }),
      });
      assert.equal(smProvResp.status, 403);

      // 5. Admin B (equal second Admin) approves Pending Salesman via server provisioning -> sets claims & activates
      const approveResp = await fetch(`${baseUrl}/api/admin/users/provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminBToken}`,
        },
        body: JSON.stringify({ targetUid: pendingSalesman.uid, role: 'salesman', accountStatus: 'active' }),
      });
      assert.equal(approveResp.status, 200);
      const approveJson = await approveResp.json();
      assert.equal(approveJson.accountStatus, 'active');
      assert.equal(approveJson.active, true);
      assert.deepEqual(approveJson.customClaimsSet, { role: 'salesman', organizationId: ORG_1 });

      // Approved Salesman signs in for fresh token and passes `/api/admin/auth-status`
      const approvedFreshToken = await signInWithEmulatorPassword('pending-sales.test@karavali-field.invalid', 'TestPassword!123');
      const approvedStatusResp = await fetch(`${baseUrl}/api/admin/auth-status`, {
        headers: { Authorization: `Bearer ${approvedFreshToken}` },
      });
      assert.equal(approvedStatusResp.status, 200);
      const approvedStatusJson = await approvedStatusResp.json();
      assert.equal(approvedStatusJson.role, 'salesman');
      assert.equal(approvedStatusJson.organizationId, ORG_1);

      // 6. Admin A posts opening stock via real Express endpoint
      const openResp = await fetch(`${baseUrl}/api/business/trusted-post/commit`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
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
      assert.equal(openJson.actorUid, adminA.uid);

      // 7. Salesman A reads safe catalog (no purchaseCostPaise!)
      const catResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smAToken}` },
      });
      assert.equal(catResp.status, 200);
      const catText = await catResp.text();
      assert.equal(catText.includes('purchaseCostPaise'), false);
      assert.equal(catText.includes('11850'), false);

      // 8. Salesman B spoofing Salesman A's UID -> 403 CROSS_SALESMAN_ACCESS_DENIED
      const spoofResp = await fetch(
        `${baseUrl}/api/business/salesman/my-stock?salesmanUid=${encodeURIComponent(salesmanA.uid)}`,
        { headers: { Authorization: `Bearer ${smBToken}` } },
      );
      assert.equal(spoofResp.status, 403);

      // 9. Role conflict user (token=admin, directory=salesman) -> 403 ROLE_CONFLICT
      const conflictResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${conflictToken}` },
      });
      assert.equal(conflictResp.status, 403);
      const conflictJson = await conflictResp.json();
      assert.equal(conflictJson.code, 'ROLE_CONFLICT');

      // 10. Admin A revokes Admin B -> real `revokeRefreshTokens` invalidates Admin B's prior token (401 AUTH_TOKEN_REVOKED)
      await new Promise((r) => setTimeout(r, 1100)); // Ensure revocation timestamp > token auth_time second
      const revokeAdminBResp = await fetch(`${baseUrl}/api/admin/users/provision`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({ targetUid: adminB.uid, role: 'salesman', accountStatus: 'active' }),
      });
      assert.equal(revokeAdminBResp.status, 200);
      const revokeAdminBJson = await revokeAdminBResp.json();
      assert.equal(revokeAdminBJson.refreshTokensRevoked, true);

      const revokedAdminBResp = await fetch(`${baseUrl}/api/admin/auth-status`, {
        headers: { Authorization: `Bearer ${adminBToken}` },
      });
      assert.equal(revokedAdminBResp.status, 401);
      const revokedAdminBJson = await revokedAdminBResp.json();
      assert.equal(revokedAdminBJson.code, 'AUTH_TOKEN_REVOKED');

      // 11. Disable Salesman A -> rejected with 401 AUTH_USER_DISABLED!
      await adminAuth.updateUser(salesmanA.uid, { disabled: true });
      const disabledResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: `Bearer ${smAToken}` },
      });
      assert.equal(disabledResp.status, 401);
      const disabledJson = await disabledResp.json();
      assert.equal(disabledJson.code, 'AUTH_USER_DISABLED');

      // 12. Garbage token -> 401 AUTH_TOKEN_INVALID
      const badResp = await fetch(`${baseUrl}/api/business/salesman/catalog`, {
        headers: { Authorization: 'Bearer invalid.jwt.signature_payload_12345' },
      });
      assert.equal(badResp.status, 401);
      const badJson = await badResp.json();
      assert.equal(badJson.code, 'AUTH_TOKEN_INVALID');

      // 13. Phase 5.12.1 Production-flags decoupling check with REAL Auth Emulator ID token:
      // KARAVALI_ADMIN_PROVISIONING_MODE=disabled + KARAVALI_TRUSTED_POST_MODE=live_disabled
      // -> POST /api/auth/bootstrap STILL WORKS (201 role:'pending'), while Admin provisioning & financial commit stay 503!
      const prodBrandNew = await adminAuth.createUser({
        email: 'prod-decoupled-new@karavali-field.invalid',
        password: 'TestPassword!123',
        emailVerified: true,
        displayName: 'Prod Decoupled Google User',
      });
      const prodBrandNewToken = await signInWithEmulatorPassword(
        'prod-decoupled-new@karavali-field.invalid',
        'TestPassword!123',
      );
      const prodStore = new InMemoryTxStore();
      const prodFlagsApp = createTrustedApiApp({
        env: {
          KARAVALI_ADMIN_PROVISIONING_MODE: 'disabled',
          KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
          KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'karavali-feild-route',
        },
        tokenVerifier: {
          verifyIdToken: (token, checkRevoked = true) => adminAuth.verifyIdToken(token, checkRevoked),
        },
        dataReader: {
          getDoc: async (col, id) => prodStore.peek(col, id),
          listCollection: async (col, max = 1000) => prodStore.list(col).slice(0, max),
          setDoc: async (col, id, data) => prodStore.seed(col, id, data),
          deleteDoc: async (col, id) => prodStore.delete(col, id),
        },
      });
      const prodServer = http.createServer(prodFlagsApp);
      await new Promise((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
      const prodBaseUrl = `http://127.0.0.1:${prodServer.address().port}`;
      try {
        const prodBootResp = await fetch(`${prodBaseUrl}/api/auth/bootstrap`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${prodBrandNewToken}`,
          },
          body: JSON.stringify({ role: 'admin', active: true }),
        });
        assert.equal(prodBootResp.status, 201);
        const prodBootJson = await prodBootResp.json();
        assert.equal(prodBootJson.created, true);
        assert.equal(prodBootJson.state, 'pending_approval');
        assert.equal(prodBootJson.profile.role, 'pending');
        assert.equal(prodBootJson.profile.active, false);
        assert.equal(prodStore.peek('users', prodBrandNew.uid)?.role, 'pending');

        const prodProvResp = await fetch(`${prodBaseUrl}/api/admin/users/provision`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminAToken}`,
          },
          body: JSON.stringify({ targetUid: prodBrandNew.uid, role: 'admin', accountStatus: 'active' }),
        });
        assert.equal(prodProvResp.status, 503);
        const prodProvJson = await prodProvResp.json();
        assert.equal(prodProvJson.code, 'ADMIN_PROVISIONING_UNAVAILABLE');

        const prodCommitResp = await fetch(`${prodBaseUrl}/api/business/trusted-post/commit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${adminAToken}`,
          },
          body: JSON.stringify({ operation: 'opening_stock', idempotencyKey: 'blocked_1', payload: {} }),
        });
        assert.equal(prodCommitResp.status, 503);
      } finally {
        await new Promise((resolve) => prodServer.close(resolve));
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    await deleteApp(adminApp);
  }
});
