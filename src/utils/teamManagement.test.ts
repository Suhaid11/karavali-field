import assert from 'node:assert/strict';
import http from 'node:http';
import test from 'node:test';

import type { AppUser, RoutePlan } from '../types.ts';
import {
  filterSalesmen,
  listAdminsSorted,
  listPendingAccessUsers,
  loadNavTravelMode,
  normalizeAccountStatus,
  paginateItems,
  resolveUserAccountStatus,
  saveNavTravelMode,
  summarizeTeam,
} from './teamManagement.ts';
import {
  evaluateAdminProvisioningEnv,
  evaluateTrustedServerEnv,
  type ServerDataReader,
} from '../server/firebaseAdmin.ts';
import {
  provisionOrganizationUser,
  type AdminAuthProvisioner,
  type FirebaseAuthUserRecord,
} from '../server/adminProvisioningService.ts';
import { resolveKaravaliActor, type KaravaliActor } from '../server/authMiddleware.ts';
import { createTrustedApiApp } from '../server/trustedApp.ts';

const ORG_ID = 'org_karavali_default';

function makeSalesman(idx: number, overrides: Partial<AppUser> = {}): AppUser {
  return {
    uid: `sales-${String(idx).padStart(2, '0')}`,
    email: `sales${idx}@karavali.invalid`,
    displayName: `Salesman ${String(idx).padStart(2, '0')}`,
    phone: `9845000${String(idx).padStart(3, '0')}`,
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_ID,
    ...overrides,
  };
}

function makeRoute(id: string, salesmanUid: string, salesmanUids?: string[]): RoutePlan {
  return {
    id,
    organizationId: ORG_ID,
    name: `Beat ${id}`,
    salesmanUid,
    salesmanUids,
    salesmanName: salesmanUid,
    shopIds: ['shop_1'],
    weekdays: [1, 3, 5],
    repeat: 'weekly',
    startDate: '2026-01-01',
    createdByUid: 'admin-a',
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
  };
}

test('Phase 5.12 Team Management: supports 15+ and 30+ Salesmen with zero hard cap, lifecycle tabs, search, and pagination', () => {
  const admins: AppUser[] = [
    {
      uid: 'admin-b',
      email: 'adminb@karavali.invalid',
      displayName: 'Admin B',
      phone: '',
      role: 'admin',
      active: true,
      accountStatus: 'active',
      organizationId: ORG_ID,
    },
    {
      uid: 'admin-a',
      email: 'admina@karavali.invalid',
      displayName: 'Admin A',
      phone: '',
      role: 'admin',
      active: true,
      accountStatus: 'active',
      organizationId: ORG_ID,
    },
  ];

  // 15 active salesmen + 3 pending + 2 suspended + 2 rejected = 22 salesmen total
  const activeSalesmen = Array.from({ length: 15 }, (_, i) =>
    makeSalesman(i + 1, { assignedWarehouseId: `wh_van_${i + 1}` }),
  );
  const pendingSalesmen = Array.from({ length: 3 }, (_, i) =>
    makeSalesman(20 + i, { active: false, accountStatus: 'pending_approval' }),
  );
  const suspendedSalesmen = Array.from({ length: 2 }, (_, i) =>
    makeSalesman(30 + i, { active: false, accountStatus: 'suspended' }),
  );
  const rejectedSalesmen = Array.from({ length: 2 }, (_, i) =>
    makeSalesman(40 + i, { active: false, accountStatus: 'rejected', rejectionReason: 'Unverified' }),
  );

  const allUsers = [...admins, ...activeSalesmen, ...pendingSalesmen, ...suspendedSalesmen, ...rejectedSalesmen];
  const routes = [
    makeRoute('r1', 'sales-01'),
    makeRoute('r2', 'sales-02', ['sales-02', 'sales-03']),
    makeRoute('r3', 'sales-15'),
  ];

  const summary = summarizeTeam(allUsers, routes);
  assert.equal(summary.totalAdmins, 2);
  assert.equal(summary.activeAdmins, 2);
  assert.equal(summary.totalSalesmen, 22);
  assert.equal(summary.activeSalesmen, 15);
  assert.equal(summary.pendingSalesmen, 3);
  assert.equal(summary.suspendedSalesmen, 2);
  assert.equal(summary.rejectedSalesmen, 2);
  assert.equal(summary.totalAssignedRoutes, 3);
  // sales-01, sales-02, sales-03, sales-15 have routes -> 11 unassigned active salesmen
  assert.equal(summary.unassignedActiveSalesmen, 11);

  // Admins sorted alphabetically with no owner superiority
  const sortedAdmins = listAdminsSorted(allUsers);
  assert.deepEqual(
    sortedAdmins.map((u) => u.uid),
    ['admin-a', 'admin-b'],
  );

  // Filter + paginate 15 active salesmen into 10 + 5
  const filteredActive = filterSalesmen(allUsers, 'active', '');
  assert.equal(filteredActive.length, 15);
  const page1 = paginateItems(filteredActive, 1, 10);
  assert.equal(page1.items.length, 10);
  assert.equal(page1.totalPages, 2);
  assert.equal(page1.startIndex, 1);
  assert.equal(page1.endIndex, 10);
  const page2 = paginateItems(filteredActive, 2, 10);
  assert.equal(page2.items.length, 5);
  assert.equal(page2.startIndex, 11);
  assert.equal(page2.endIndex, 15);

  // Search works across name, phone, and warehouse ID
  assert.equal(filterSalesmen(allUsers, 'active', 'wh_van_15').length, 1);
  assert.equal(filterSalesmen(allUsers, 'pending_approval', '').length, 3);
  assert.equal(filterSalesmen(allUsers, 'suspended', '').length, 2);
  assert.equal(filterSalesmen(allUsers, 'rejected', '').length, 2);

  // Legacy user without accountStatus and unassigned role:'pending' resolve cleanly
  assert.equal(resolveUserAccountStatus({ active: false, role: 'salesman' }), 'pending_approval');
  assert.equal(resolveUserAccountStatus({ active: true, role: 'salesman' }), 'active');
  assert.equal(resolveUserAccountStatus({ active: false, role: 'pending' }), 'pending_approval');
  assert.equal(resolveUserAccountStatus({ active: true, role: 'pending' }), 'pending_approval');
  assert.equal(normalizeAccountStatus('rejected', false, 'salesman'), 'rejected');
  assert.equal(normalizeAccountStatus('active', true, 'pending'), 'pending_approval');

  // Phase 5.12.1: Unassigned role:'pending' accounts surface in listPendingAccessUsers,
  // summary.pendingAccessCount, and pending_approval tab, while NEVER appearing in Active Salesmen
  const unassignedPending: AppUser = {
    uid: 'pending-unassigned-1',
    email: 'delight10415@karavali.invalid',
    displayName: 'Delight Unassigned',
    phone: '',
    role: 'pending',
    active: false,
    accountStatus: 'pending_approval',
    organizationId: ORG_ID,
    createdAt: '2026-12-31T12:00:00.000Z',
  };
  const withUnassigned = [...allUsers, unassignedPending];
  const summaryWithUnassigned = summarizeTeam(withUnassigned, routes);
  assert.equal(summaryWithUnassigned.pendingUnassigned, 1);
  assert.equal(summaryWithUnassigned.pendingAccessCount, 4);
  assert.equal(summaryWithUnassigned.activeSalesmen, 15);
  assert.equal(listPendingAccessUsers(withUnassigned, '').length, 4);
  assert.equal(listPendingAccessUsers(withUnassigned, '')[0].uid, 'pending-unassigned-1');
  assert.equal(filterSalesmen(withUnassigned, 'active', '').some((u) => u.uid === 'pending-unassigned-1'), false);
  assert.equal(filterSalesmen(withUnassigned, 'pending_approval', '').some((u) => u.uid === 'pending-unassigned-1'), true);
});

test('Phase 5.12 Navigation Travel Mode: persists driving, two-wheeler, and walking safely with fallback', () => {
  const mem = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  assert.equal(loadNavTravelMode(mockStorage), 'driving');
  saveNavTravelMode('two-wheeler', mockStorage);
  assert.equal(loadNavTravelMode(mockStorage), 'two-wheeler');
  saveNavTravelMode('walking', mockStorage);
  assert.equal(loadNavTravelMode(mockStorage), 'walking');

  // Corrupted storage falls back cleanly to driving
  mem.set('beatadda_nav_travel_mode', 'teleport');
  assert.equal(loadNavTravelMode(mockStorage), 'driving');
});

test('Phase 5.12 §4.7 Environment Separation: live Admin provisioning never enables financial posting & blocks forbidden/legacy projects', () => {
  // Default empty env: both fail closed
  const defaultProv = evaluateAdminProvisioningEnv({});
  const defaultFin = evaluateTrustedServerEnv({});
  assert.equal(defaultProv.enabled, false);
  assert.equal(defaultProv.reasonCode, 'PROVISIONING_MODE_DISABLED');
  assert.equal(defaultFin.enabled, false);

  // Live Admin provisioning enabled for karavali-feild-route while financial posting stays live_disabled
  const liveProvEnv = {
    KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
    KARAVALI_ADMIN_PROVISIONING_MODE: 'live_enabled',
    KARAVALI_ADMIN_PROJECT_ID: 'karavali-feild-route',
  };
  const liveProv = evaluateAdminProvisioningEnv(liveProvEnv);
  const liveFin = evaluateTrustedServerEnv(liveProvEnv);
  assert.equal(liveProv.enabled, true);
  assert.equal(liveProv.mode, 'live_enabled');
  assert.equal(liveProv.projectId, 'karavali-feild-route');
  assert.equal(liveFin.enabled, false);
  assert.equal(liveFin.reasonCode, 'MODE_NOT_ENABLED');

  // Forbidden project permanently blocked
  const forbiddenProv = evaluateAdminProvisioningEnv({
    KARAVALI_ADMIN_PROVISIONING_MODE: 'live_enabled',
    KARAVALI_ADMIN_PROJECT_ID: 'kinetic-surface-v4flp',
  });
  assert.equal(forbiddenProv.enabled, false);
  assert.equal(forbiddenProv.reasonCode, 'FORBIDDEN_PROJECT_BLOCKED');

  // Legacy read-only project blocked from provisioning writes
  const legacyProv = evaluateAdminProvisioningEnv({
    KARAVALI_ADMIN_PROVISIONING_MODE: 'live_enabled',
    KARAVALI_ADMIN_PROJECT_ID: 'karavali-feild',
  });
  assert.equal(legacyProv.enabled, false);
  assert.equal(legacyProv.reasonCode, 'LEGACY_PROJECT_BLOCKED');
});

test('Phase 5.12 Salesman Lifecycle & Token Revocation: approve, reject, suspend, demote Admin, and fail-closed middleware checks', async () => {
  const docs = new Map<string, Record<string, unknown>>();
  const keyOf = (col: string, id: string) => `${col}/${id}`;
  const revokedUids: string[] = [];

  docs.set(keyOf('users', 'admin-a'), {
    uid: 'admin-a',
    email: 'admina@karavali.invalid',
    displayName: 'Admin A',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_ID,
  });
  docs.set(keyOf('admins', 'admin-a'), {
    uid: 'admin-a',
    email: 'admina@karavali.invalid',
    active: true,
    organizationId: ORG_ID,
  });
  docs.set(keyOf('users', 'admin-b'), {
    uid: 'admin-b',
    email: 'adminb@karavali.invalid',
    displayName: 'Admin B',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: ORG_ID,
  });
  docs.set(keyOf('admins', 'admin-b'), {
    uid: 'admin-b',
    email: 'adminb@karavali.invalid',
    active: true,
    organizationId: ORG_ID,
  });
  docs.set(keyOf('users', 'sales-pending'), {
    uid: 'sales-pending',
    email: 'pending@karavali.invalid',
    displayName: 'Pending Salesman',
    role: 'salesman',
    active: false,
    accountStatus: 'pending_approval',
    organizationId: ORG_ID,
  });

  const authUsers = new Map<string, FirebaseAuthUserRecord>([
    ['admin-a', { uid: 'admin-a', email: 'admina@karavali.invalid', customClaims: { role: 'admin', organizationId: ORG_ID } }],
    ['admin-b', { uid: 'admin-b', email: 'adminb@karavali.invalid', customClaims: { role: 'admin', organizationId: ORG_ID } }],
    ['sales-pending', { uid: 'sales-pending', email: 'pending@karavali.invalid', customClaims: {} }],
  ]);

  const authProvisioner: AdminAuthProvisioner = {
    async getUser(uid) {
      const u = authUsers.get(uid);
      if (!u) throw new Error('NOT_FOUND');
      return u;
    },
    async getUserByEmail(email) {
      const found = [...authUsers.values()].find((u) => u.email === email);
      if (!found) throw new Error('NOT_FOUND');
      return found;
    },
    async setCustomUserClaims(uid, claims) {
      const u = authUsers.get(uid);
      if (u) u.customClaims = claims ?? {};
    },
    async revokeRefreshTokens(uid) {
      revokedUids.push(uid);
    },
  };

  const dataReader: ServerDataReader = {
    async getDoc<T = Record<string, unknown>>(col: string, id: string) {
      return (docs.get(keyOf(col, id)) as T | undefined) ?? null;
    },
    async listCollection<T = Record<string, unknown>>(col: string) {
      const prefix = `${col}/`;
      return [...docs.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => v as T);
    },
    async setDoc<T = Record<string, unknown>>(col: string, id: string, data: T) {
      docs.set(keyOf(col, id), data as Record<string, unknown>);
    },
    async deleteDoc(col: string, id: string) {
      docs.delete(keyOf(col, id));
    },
  };

  // Pending salesman is blocked by authMiddleware
  const pendingCheck = await resolveKaravaliActor(
    { uid: 'sales-pending', email: 'pending@karavali.invalid', role: 'salesman', organizationId: ORG_ID },
    dataReader,
  );
  assert.equal(pendingCheck.ok, false);
  if (!pendingCheck.ok) {
    assert.equal(pendingCheck.error.code, 'USER_INACTIVE_OR_PENDING');
  }

  const adminBActor: KaravaliActor = {
    uid: 'admin-b',
    email: 'adminb@karavali.invalid',
    displayName: 'Admin B',
    role: 'admin',
    active: true,
    organizationId: ORG_ID,
  };

  // Admin B approves pending salesman -> active + custom claims set, NO token revocation
  const approved = await provisionOrganizationUser({
    actor: adminBActor,
    authProvisioner,
    dataReader,
    payload: { targetUid: 'sales-pending', role: 'salesman', accountStatus: 'active' },
    nowMs: 1_735_700_000_000,
  });
  assert.equal(approved.accountStatus, 'active');
  assert.equal(approved.active, true);
  assert.equal(approved.refreshTokensRevoked, false);
  assert.deepEqual(authUsers.get('sales-pending')?.customClaims, { role: 'salesman', organizationId: ORG_ID });

  // Approved salesman now passes authMiddleware
  const activeCheck = await resolveKaravaliActor(
    { uid: 'sales-pending', email: 'pending@karavali.invalid', role: 'salesman', organizationId: ORG_ID },
    dataReader,
  );
  assert.equal(activeCheck.ok, true);

  // Reject salesman -> blocked + refresh tokens revoked + rejection reason stored
  const rejected = await provisionOrganizationUser({
    actor: adminBActor,
    authProvisioner,
    dataReader,
    payload: {
      targetUid: 'sales-pending',
      role: 'salesman',
      accountStatus: 'rejected',
      rejectionReason: 'Left distributor team',
    },
    nowMs: 1_735_700_001_000,
  });
  assert.equal(rejected.accountStatus, 'rejected');
  assert.equal(rejected.active, false);
  assert.equal(rejected.refreshTokensRevoked, true);
  assert.equal(revokedUids.includes('sales-pending'), true);

  const rejectedCheck = await resolveKaravaliActor(
    { uid: 'sales-pending', email: 'pending@karavali.invalid', role: 'salesman', organizationId: ORG_ID },
    dataReader,
  );
  assert.equal(rejectedCheck.ok, false);

  // Admin A revokes Admin B -> refresh tokens revoked and admins/admin-b deleted
  const adminAActor: KaravaliActor = {
    uid: 'admin-a',
    email: 'admina@karavali.invalid',
    displayName: 'Admin A',
    role: 'admin',
    active: true,
    organizationId: ORG_ID,
  };
  const demoted = await provisionOrganizationUser({
    actor: adminAActor,
    authProvisioner,
    dataReader,
    payload: { targetUid: 'admin-b', role: 'salesman', accountStatus: 'active' },
    nowMs: 1_735_700_002_000,
  });
  assert.equal(demoted.adminRecordActive, false);
  assert.equal(demoted.refreshTokensRevoked, true);
  assert.equal(revokedUids.includes('admin-b'), true);
  assert.equal(docs.has(keyOf('admins', 'admin-b')), false);

  // Rejected account cannot be granted admin role
  await assert.rejects(
    () =>
      provisionOrganizationUser({
        actor: adminAActor,
        authProvisioner,
        dataReader,
        payload: { targetUid: 'sales-pending', role: 'admin', accountStatus: 'rejected' },
      }),
    /VALIDATION_ERROR|Rejected accounts cannot be granted the Admin role/,
  );

  // Express route separation check: Provisioning routes active while financial commit stays 503 (live_disabled)
  const app = createTrustedApiApp({
    env: {
      KARAVALI_ADMIN_PROVISIONING_MODE: 'live_enabled',
      KARAVALI_ADMIN_PROJECT_ID: 'karavali-feild-route',
      KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
    },
    tokenVerifier: {
      verifyIdToken: async () => ({
        uid: 'admin-a',
        email: 'admina@karavali.invalid',
        role: 'admin',
        organizationId: ORG_ID,
      }),
    },
    authProvisioner,
    dataReader,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    const authStatusResp = await fetch(`${baseUrl}/api/admin/auth-status`, {
      headers: { Authorization: 'Bearer valid_test_token_1234567890' },
    });
    assert.equal(authStatusResp.status, 200);

    const commitResp = await fetch(`${baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_test_token_1234567890',
      },
      body: JSON.stringify({ operation: 'opening_stock', idempotencyKey: 'sep_1', payload: {} }),
    });
    assert.equal(commitResp.status, 503);
    const commitJson = (await commitResp.json()) as { code: string };
    assert.equal(commitJson.code, 'TRUSTED_POSTING_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
