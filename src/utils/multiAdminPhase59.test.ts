import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  DEFAULT_ORGANIZATION_ID,
  isShopActiveForDisplay,
  isValidOrganizationId,
  normalizeShopStatusForDisplay,
  recordBelongsToOrganization,
  resolveAuthoritativeOrganizationId,
} from './organization.ts';
import {
  classifyFirestoreError,
  diagnoseAdminProvisioning,
  sanitizeDiagnosticsPayload,
} from './firestoreDiagnostics.ts';
import {
  provisionOrganizationUser,
  type AdminAuthProvisioner,
  type FirebaseAuthUserRecord,
} from '../server/adminProvisioningService.ts';
import { createTrustedApiApp } from '../server/trustedApp.ts';
import type { ServerDataReader } from '../server/firebaseAdmin.ts';
import type { KaravaliActor, TokenVerifier } from '../server/authMiddleware.ts';
import { getSalesmanCatalog, getSalesmanMyStock } from '../server/salesmanReadService.ts';
import { makeSalesmanWarehouseId } from './distributorOps.ts';
// @ts-ignore — JS script module verified directly in unit suite
import { assertSafeMigrationTarget, inspectCollectionDocs } from '../../scripts/migrate-org-and-shops.mjs';

function createMemoryStore(initial: Record<string, Record<string, Record<string, unknown>>>) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  for (const [col, docs] of Object.entries(initial)) {
    const map = new Map<string, Record<string, unknown>>();
    for (const [id, data] of Object.entries(docs)) {
      map.set(id, structuredClone(data));
    }
    collections.set(col, map);
  }

  const reader: ServerDataReader = {
    async getDoc<T>(col: string, id: string): Promise<T | null> {
      const val = collections.get(col)?.get(id);
      return val ? (structuredClone(val) as T) : null;
    },
    async listCollection<T>(col: string): Promise<T[]> {
      const map = collections.get(col);
      if (!map) return [];
      return Array.from(map.values()).map((v) => structuredClone(v) as T);
    },
    async setDoc<T = Record<string, unknown>>(col: string, id: string, data: T): Promise<void> {
      if (!collections.has(col)) collections.set(col, new Map());
      collections.get(col)!.set(id, structuredClone(data as Record<string, unknown>));
    },
    async deleteDoc(col: string, id: string): Promise<void> {
      collections.get(col)?.delete(id);
    },
  };

  return { collections, reader };
}

function createMemoryAuthProvisioner(users: FirebaseAuthUserRecord[]) {
  const byUid = new Map<string, FirebaseAuthUserRecord>();
  for (const u of users) byUid.set(u.uid, structuredClone(u));

  const provisioner: AdminAuthProvisioner = {
    async getUser(uid: string) {
      const found = byUid.get(uid);
      if (!found) throw new Error('auth/user-not-found');
      return structuredClone(found);
    },
    async getUserByEmail(email: string) {
      const lower = email.toLowerCase();
      for (const u of byUid.values()) {
        if (u.email?.toLowerCase() === lower) return structuredClone(u);
      }
      throw new Error('auth/user-not-found');
    },
    async setCustomUserClaims(uid: string, claims: Record<string, unknown> | null) {
      const existing = byUid.get(uid);
      if (!existing) throw new Error('auth/user-not-found');
      existing.customClaims = claims ? { ...claims } : {};
    },
  };

  return { byUid, provisioner };
}

test('Phase 5.9 org helpers: authoritative org resolution fails closed on mismatch', () => {
  assert.equal(isValidOrganizationId(DEFAULT_ORGANIZATION_ID), true);
  assert.equal(isValidOrganizationId('bad org!'), false);

  const ok = resolveAuthoritativeOrganizationId({
    userDocOrgId: 'org_alpha',
    adminDocOrgId: 'org_alpha',
    tokenClaimOrgId: 'org_alpha',
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.organizationId, 'org_alpha');

  const mismatch = resolveAuthoritativeOrganizationId({
    userDocOrgId: 'org_alpha',
    adminDocOrgId: 'org_beta',
    tokenClaimOrgId: 'org_alpha',
  });
  assert.equal(mismatch.ok, false);

  // Strict org isolation with backward-compatible legacy default
  assert.equal(recordBelongsToOrganization('org_alpha', 'org_alpha'), true);
  assert.equal(recordBelongsToOrganization('org_beta', 'org_alpha'), false);
  assert.equal(recordBelongsToOrganization(undefined, DEFAULT_ORGANIZATION_ID), true);
  assert.equal(recordBelongsToOrganization(undefined, 'org_beta'), false);
});

test('Phase 5.9 shop visibility: instant active shops & legacy pending_approval/approved never hidden', () => {
  assert.equal(isShopActiveForDisplay({ status: 'active' }), true);
  assert.equal(isShopActiveForDisplay({ status: 'approved' }), true);
  assert.equal(isShopActiveForDisplay({ status: 'pending_approval' }), true);
  assert.equal(isShopActiveForDisplay({ status: 'inactive' }), false);
  assert.equal(isShopActiveForDisplay({ status: 'rejected' }), false);

  assert.equal(normalizeShopStatusForDisplay('pending_approval'), 'active');
  assert.equal(normalizeShopStatusForDisplay('approved'), 'active');
  assert.equal(normalizeShopStatusForDisplay('inactive'), 'inactive');
});

test('Phase 5.9 diagnostics: classifies all required Firestore/Auth/Project/Index/Network/503 error states', () => {
  assert.equal(
    classifyFirestoreError(
      { code: 'permission-denied', message: 'Missing or insufficient permissions' },
      { expectedProjectId: 'karavali-feild-route', actualProjectId: 'karavali-feild-route' },
    ).state,
    'permission_denied',
  );
  assert.equal(
    classifyFirestoreError({ code: 'unauthenticated', message: 'Token expired' }).state,
    'auth_expired',
  );
  assert.equal(
    classifyFirestoreError({ code: 'failed-precondition', message: 'The query requires an index' }).state,
    'missing_index',
  );
  assert.equal(
    classifyFirestoreError(
      { code: 'unavailable', message: 'Could not reach Cloud Firestore backend' },
      { isOffline: true },
    ).state,
    'network_unavailable',
  );
  assert.equal(
    classifyFirestoreError(
      { code: 'TRUSTED_POSTING_UNAVAILABLE', message: 'live_disabled' },
      { httpStatus: 503 },
    ).state,
    'trusted_server_unavailable',
  );
  assert.equal(
    classifyFirestoreError(new Error('org'), {
      expectedProjectId: 'karavali-feild-route',
      actualProjectId: 'karavali-feild',
    }).state,
    'wrong_project',
  );
  assert.equal(
    classifyFirestoreError({ code: 'ORGANIZATION_MISMATCH', message: 'Organisation mismatch' }).state,
    'org_membership_missing',
  );
});

test('Phase 5.9 diagnostics: reports every incomplete Admin provisioning condition clearly', () => {
  // Missing custom claim (the exact Phase 5.7 bug!)
  const missingClaim = diagnoseAdminProvisioning({
    uid: 'admin-b',
    email: 'adminb@example.com',
    emailVerified: true,
    tokenClaimRole: null,
    userDoc: { role: 'admin', active: true, organizationId: 'org_karavali_default' },
    adminDoc: { uid: 'admin-b', active: true, organizationId: 'org_karavali_default' },
  });
  assert.equal(missingClaim.isFullyProvisionedAdmin, false);
  assert.equal(missingClaim.resolvedRole, 'unprovisioned');
  assert.ok(missingClaim.issues.some((i) => i.code === 'missing_custom_claim'));

  // Inactive admins/{uid} record
  const inactiveAdmin = diagnoseAdminProvisioning({
    uid: 'admin-b',
    email: 'adminb@example.com',
    emailVerified: true,
    tokenClaimRole: 'admin',
    userDoc: { role: 'admin', active: true, organizationId: 'org_karavali_default' },
    adminDoc: { uid: 'admin-b', active: false, organizationId: 'org_karavali_default' },
  });
  assert.equal(inactiveAdmin.isFullyProvisionedAdmin, false);
  assert.ok(inactiveAdmin.issues.some((i) => i.code === 'inactive_admin_record'));

  // Org mismatch
  const orgMismatch = diagnoseAdminProvisioning({
    uid: 'admin-b',
    email: 'adminb@example.com',
    emailVerified: true,
    tokenClaimRole: 'admin',
    tokenClaimOrgId: 'org_other',
    userDoc: { role: 'admin', active: true, organizationId: 'org_karavali_default' },
    adminDoc: { uid: 'admin-b', active: true, organizationId: 'org_karavali_default' },
  });
  assert.equal(orgMismatch.isFullyProvisionedAdmin, false);
  assert.ok(orgMismatch.issues.some((i) => i.code === 'organization_mismatch'));

  // Fully provisioned Admin B succeeds
  const validAdmin = diagnoseAdminProvisioning({
    uid: 'admin-b',
    email: 'adminb@example.com',
    emailVerified: true,
    tokenClaimRole: 'admin',
    tokenClaimOrgId: 'org_karavali_default',
    userDoc: { role: 'admin', active: true, organizationId: 'org_karavali_default' },
    adminDoc: { uid: 'admin-b', active: true, organizationId: 'org_karavali_default' },
  });
  assert.equal(validAdmin.isFullyProvisionedAdmin, true);
  assert.equal(validAdmin.resolvedRole, 'admin');
  assert.equal(validAdmin.issues.length, 0);
});

test('Phase 5.9 secret redaction: diagnostics sanitizer strips API keys and tokens', () => {
  const sanitized = sanitizeDiagnosticsPayload({
    projectId: 'karavali-feild-route',
    apiKey: 'AIzaSySecretKey123456',
    idToken: 'eyJhbGciOiJSUzI1NiJ9.payload.sig',
    nested: { refreshToken: 'rt_123', role: 'admin' },
  }) as Record<string, unknown>;
  assert.equal(sanitized.projectId, 'karavali-feild-route');
  assert.equal('apiKey' in sanitized, false);
  assert.equal('idToken' in sanitized, false);
  assert.equal('refreshToken' in (sanitized.nested as Record<string, unknown>), false);
  assert.equal((sanitized.nested as Record<string, unknown>).role, 'admin');
});

test('Phase 5.9 server Admin provisioning: Admin A promotes Admin B with claim + admins/{uid} + users/{uid}, blocks self-demotion & cross-org', async () => {
  const { collections, reader } = createMemoryStore({
    users: {
      'admin-a': {
        uid: 'admin-a',
        email: 'admina@karavali.in',
        displayName: 'Admin A',
        role: 'admin',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'user-b': {
        uid: 'user-b',
        email: 'adminb@karavali.in',
        displayName: 'Admin B',
        role: 'salesman',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'other-org-user': {
        uid: 'other-org-user',
        email: 'other@other.in',
        displayName: 'Other Org',
        role: 'salesman',
        active: true,
        organizationId: 'org_other',
      },
    },
    admins: {
      'admin-a': {
        uid: 'admin-a',
        email: 'admina@karavali.in',
        organizationId: 'org_karavali_default',
        active: true,
      },
    },
  });

  const { byUid, provisioner } = createMemoryAuthProvisioner([
    {
      uid: 'admin-a',
      email: 'admina@karavali.in',
      emailVerified: true,
      customClaims: { role: 'admin', organizationId: 'org_karavali_default' },
    },
    { uid: 'user-b', email: 'adminb@karavali.in', emailVerified: true, customClaims: {} },
    { uid: 'other-org-user', email: 'other@other.in', emailVerified: true, customClaims: {} },
  ]);

  const actor: KaravaliActor = {
    uid: 'admin-a',
    email: 'admina@karavali.in',
    displayName: 'Admin A',
    role: 'admin',
    organizationId: 'org_karavali_default',
    active: true,
  };

  // Promote user-b to admin
  const result = await provisionOrganizationUser({
    actor,
    authProvisioner: provisioner,
    dataReader: reader,
    payload: { targetUid: 'user-b', role: 'admin', active: true },
  });
  assert.equal(result.targetUid, 'user-b');
  assert.equal(result.role, 'admin');
  assert.equal(result.organizationId, 'org_karavali_default');
  assert.equal(result.tokenRefreshRequired, true);
  assert.equal(byUid.get('user-b')?.customClaims?.role, 'admin');
  assert.equal(byUid.get('user-b')?.customClaims?.organizationId, 'org_karavali_default');
  assert.equal(collections.get('admins')?.get('user-b')?.active, true);
  assert.equal(collections.get('users')?.get('user-b')?.role, 'admin');

  // Block self-demotion
  await assert.rejects(
    () =>
      provisionOrganizationUser({
        actor,
        authProvisioner: provisioner,
        dataReader: reader,
        payload: { targetUid: 'admin-a', role: 'salesman', active: true },
      }),
    (err: unknown) => (err as { code?: string }).code === 'SELF_MODIFICATION_BLOCKED',
  );

  // Block cross-org provisioning
  await assert.rejects(
    () =>
      provisionOrganizationUser({
        actor,
        authProvisioner: provisioner,
        dataReader: reader,
        payload: { targetUid: 'other-org-user', role: 'admin', active: true },
      }),
    (err: unknown) => (err as { code?: string }).code === 'CROSS_ORG_MODIFICATION_DENIED',
  );

  // Demote user-b cleanly removes admins/{uid} and sets claim role: salesman
  await provisionOrganizationUser({
    actor,
    authProvisioner: provisioner,
    dataReader: reader,
    payload: { targetUid: 'user-b', role: 'salesman', active: true },
  });
  assert.equal(byUid.get('user-b')?.customClaims?.role, 'salesman');
  assert.equal(collections.get('admins')?.has('user-b'), false);
});

test('Phase 5.9 Express API: /api/admin/users/provision rejects unauthenticated & salesman callers, allows active Admin', async () => {
  const { reader } = createMemoryStore({
    users: {
      'admin-a': {
        uid: 'admin-a',
        email: 'a@k.in',
        displayName: 'Admin A',
        role: 'admin',
        active: true,
        organizationId: 'org_karavali_default',
      },
      'sales-1': {
        uid: 'sales-1',
        email: 's@k.in',
        displayName: 'Sales 1',
        role: 'salesman',
        active: true,
        organizationId: 'org_karavali_default',
      },
    },
    admins: {
      'admin-a': {
        uid: 'admin-a',
        email: 'a@k.in',
        organizationId: 'org_karavali_default',
        active: true,
      },
    },
  });
  const { provisioner } = createMemoryAuthProvisioner([
    { uid: 'admin-a', email: 'a@k.in', emailVerified: true, customClaims: { role: 'admin' } },
    { uid: 'sales-1', email: 's@k.in', emailVerified: true, customClaims: {} },
  ]);

  const tokenVerifier: TokenVerifier = {
    async verifyIdToken(token: string) {
      if (token === 'admin-token-valid-1234567890') {
        return {
          uid: 'admin-a',
          email: 'a@k.in',
          role: 'admin',
          organizationId: 'org_karavali_default',
        };
      }
      if (token === 'sales-token-valid-1234567890') {
        return {
          uid: 'sales-1',
          email: 's@k.in',
          role: 'salesman',
          organizationId: 'org_karavali_default',
        };
      }
      throw new Error('invalid token');
    },
  };

  const app = createTrustedApiApp({
    env: {
      KARAVALI_TRUSTED_POST_MODE: 'emulator',
      KARAVALI_EMULATOR_PROJECT_ID: 'demo-karavali-feild',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    },
    tokenVerifier,
    dataReader: reader,
    authProvisioner: provisioner,
    txRunner: {
      runTransaction: async () => {
        throw new Error('unused');
      },
    },
  });

  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  try {
    // Unauthenticated -> 401
    const r401 = await fetch(`http://127.0.0.1:${port}/api/admin/users/provision`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetUid: 'sales-1', role: 'admin', active: true }),
    });
    assert.equal(r401.status, 401);

    // Salesman trying to promote self -> 403
    const r403 = await fetch(`http://127.0.0.1:${port}/api/admin/users/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer sales-token-valid-1234567890',
      },
      body: JSON.stringify({ targetUid: 'sales-1', role: 'admin', active: true }),
    });
    assert.equal(r403.status, 403);

    // Active Admin promoting sales-1 -> 200
    const r200 = await fetch(`http://127.0.0.1:${port}/api/admin/users/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer admin-token-valid-1234567890',
      },
      body: JSON.stringify({ targetUid: 'sales-1', role: 'admin', active: true }),
    });
    assert.equal(r200.status, 200);
    const body = (await r200.json()) as {
      ok: boolean;
      role: string;
      organizationId: string;
      tokenRefreshRequired: boolean;
    };
    assert.equal(body.ok, true);
    assert.equal(body.role, 'admin');
    assert.equal(body.organizationId, 'org_karavali_default');
    assert.equal(body.tokenRefreshRequired, true);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('Phase 5.9 Salesman read service enforces strict organisation isolation and strips purchase cost', async () => {
  const { reader } = createMemoryStore({
    items: {
      'item-1': {
        id: 'item-1',
        organizationId: 'org_karavali_default',
        sku: 'SKU1',
        name: 'Org1 Oil',
        unit: 'L',
        sellingPricePaise: 12000,
        purchaseCostPaise: 8500,
        gstRatePct: 5,
        active: true,
        trackStock: true,
      },
      'item-other': {
        id: 'item-other',
        organizationId: 'org_other',
        sku: 'SKU2',
        name: 'Org2 Oil',
        unit: 'L',
        sellingPricePaise: 15000,
        purchaseCostPaise: 9000,
        gstRatePct: 5,
        active: true,
        trackStock: true,
      },
    },
    warehouses: {
      [makeSalesmanWarehouseId('sales-1')]: {
        id: makeSalesmanWarehouseId('sales-1'),
        code: 'VAN-1',
        organizationId: 'org_karavali_default',
        name: 'Van 1',
        assignedSalesmanUid: 'sales-1',
        active: true,
      },
      'van-other': {
        id: 'van-other',
        code: 'VAN-OTHER',
        organizationId: 'org_other',
        name: 'Other Van',
        assignedSalesmanUid: 'sales-1',
        active: true,
      },
    },
    stockBalances: {
      [`${makeSalesmanWarehouseId('sales-1')}__item-1`]: {
        id: `${makeSalesmanWarehouseId('sales-1')}__item-1`,
        organizationId: 'org_karavali_default',
        warehouseId: makeSalesmanWarehouseId('sales-1'),
        itemId: 'item-1',
        qtyOnHand: 10,
      },
    },
  });

  const actor: KaravaliActor = {
    uid: 'sales-1',
    email: 's@k.in',
    displayName: 'Sales 1',
    role: 'salesman',
    organizationId: 'org_karavali_default',
    active: true,
  };

  const catalog = await getSalesmanCatalog(reader, actor);
  assert.equal(catalog.items.length, 1);
  assert.equal(catalog.items[0].id, 'item-1');
  assert.equal('purchaseCostPaise' in catalog.items[0], false);

  const stock = await getSalesmanMyStock(reader, actor);
  assert.equal(stock.warehouse?.id, makeSalesmanWarehouseId('sales-1'));
  assert.equal(stock.stock.length, 1);
});

test('Phase 5.9 migration safety guard: blocks forbidden & live projects from --apply and summarizes schema inventory', () => {
  // Forbidden project always blocked
  assert.throws(
    () =>
      assertSafeMigrationTarget({
        projectId: 'kinetic-surface-v4flp',
        apply: false,
        emulatorHost: undefined,
      }),
    /FORBIDDEN_PROJECT_BLOCKED/,
  );

  // Live production projects hard-blocked from --apply
  assert.throws(
    () =>
      assertSafeMigrationTarget({
        projectId: 'karavali-feild-route',
        apply: true,
        emulatorHost: '127.0.0.1:8080',
      }),
    /LIVE_MIGRATION_BLOCKED/,
  );
  assert.throws(
    () =>
      assertSafeMigrationTarget({
        projectId: 'karavali-feild',
        apply: true,
        emulatorHost: '127.0.0.1:8080',
      }),
    /LIVE_MIGRATION_BLOCKED/,
  );

  // Emulator without FIRESTORE_EMULATOR_HOST blocked from --apply
  assert.throws(
    () =>
      assertSafeMigrationTarget({
        projectId: 'demo-karavali-feild',
        apply: true,
        emulatorHost: undefined,
      }),
    /EMULATOR_HOST_REQUIRED/,
  );

  // Emulator with FIRESTORE_EMULATOR_HOST allowed
  assert.doesNotThrow(() =>
    assertSafeMigrationTarget({
      projectId: 'demo-karavali-feild',
      apply: true,
      emulatorHost: '127.0.0.1:8080',
    }),
  );

  // Inventory accurately counts missing orgId, legacy pending/approved shops, and active shops
  const summary = inspectCollectionDocs('shops', [
    { id: 's1', data: { name: 'Legacy Pending', status: 'pending_approval', routeId: 'r1' } },
    {
      id: 's2',
      data: {
        name: 'Active Org Shop',
        status: 'active',
        organizationId: 'org_karavali_default',
        routeId: 'r1',
      },
    },
    { id: 's3', data: { name: 'Legacy Approved', status: 'approved' } },
  ]);
  assert.equal(summary.totalDocs, 3);
  assert.equal(summary.missingOrgId, 2);
  assert.equal(summary.shopStatuses?.legacyPendingApproval, 1);
  assert.equal(summary.shopStatuses?.legacyApproved, 1);
  assert.equal(summary.shopStatuses?.active, 1);
  assert.equal(summary.shopsMissingRouteRef, 1);
});
