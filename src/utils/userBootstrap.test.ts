import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

import { bootstrapAuthenticatedUser } from '../server/userBootstrapService.ts';
import { evaluateUserBootstrapEnv } from '../server/firebaseAdmin.ts';
import { createTrustedApiApp } from '../server/trustedApp.ts';
import { InMemoryTxStore } from './businessTransactions.ts';
import {
  classifyReconciliationEntry,
  maskEmailForSafeReport,
} from '../../scripts/reconcile-auth-users.mjs';

function makeDataReader(store: InMemoryTxStore) {
  return {
    getDoc: async <T = Record<string, unknown>>(col: string, id: string) =>
      store.peek(col, id) as T | null,
    listCollection: async <T = Record<string, unknown>>(col: string, max = 1000) =>
      store.list(col).slice(0, max) as T[],
    setDoc: async <T = Record<string, unknown>>(col: string, id: string, data: T) => {
      store.seed(col, id, data as Record<string, unknown>);
    },
    deleteDoc: async (col: string, id: string) => {
      store.delete(col, id);
    },
  };
}

test('bootstrapAuthenticatedUser creates safe pending profiles for two brand-new Google users idempotently without duplicates', async () => {
  const store = new InMemoryTxStore();
  const dataReader = makeDataReader(store);

  // New Google user #1
  const firstCall = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_delight_1',
      email: 'delight10415@gmail.com',
      email_verified: true,
      name: 'Delight Field',
      firebase: { sign_in_provider: 'google.com' },
    },
    dataReader,
    nowMs: 1_767_170_000_000,
  });

  assert.equal(firstCall.ok, true);
  assert.equal(firstCall.created, true);
  assert.equal(firstCall.state, 'pending_approval');
  assert.equal(firstCall.profile.role, 'pending');
  assert.equal(firstCall.profile.active, false);
  assert.equal(firstCall.profile.accountStatus, 'pending_approval');
  assert.equal(firstCall.profile.organizationId, 'org_karavali_default');

  // Re-login by same pending user -> idempotent, zero duplicate profiles, updates lastLoginAt
  const secondCall = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_delight_1',
      email: 'delight10415@gmail.com',
      email_verified: true,
      name: 'Delight Field',
    },
    dataReader,
    nowMs: 1_767_170_060_000,
  });
  assert.equal(secondCall.created, false);
  assert.equal(secondCall.state, 'pending_approval');
  assert.equal(store.list('users').length, 1);

  // New Google user #2 -> also created safely in pending_approval
  const user2Call = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_google_2',
      email: 'second.recruit@gmail.com',
      email_verified: true,
      name: 'Second Recruit',
    },
    dataReader,
    nowMs: 1_767_170_120_000,
  });
  assert.equal(user2Call.created, true);
  assert.equal(user2Call.state, 'pending_approval');
  assert.equal(store.list('users').length, 2);
});

test('bootstrapAuthenticatedUser preserves existing Admin 1, Admin 2, active Salesman, suspended, and rejected profiles without overwriting roles/statuses', async () => {
  const store = new InMemoryTxStore();
  const dataReader = makeDataReader(store);
  const created = new Date('2026-12-01T09:00:00.000Z');

  store.seed('users', 'uid_admin_1', {
    uid: 'uid_admin_1',
    email: 'suhaid.dev@gmail.com',
    displayName: 'Mohammed Suhed',
    phone: '',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: 'org_karavali_default',
    createdAt: created,
  });
  store.seed('admins', 'uid_admin_1', {
    uid: 'uid_admin_1',
    email: 'suhaid.dev@gmail.com',
    active: true,
    organizationId: 'org_karavali_default',
  });

  store.seed('users', 'uid_admin_2', {
    uid: 'uid_admin_2',
    email: 'admin2@karavali.invalid',
    displayName: 'Second Admin',
    phone: '',
    role: 'admin',
    active: true,
    accountStatus: 'active',
    organizationId: 'org_karavali_default',
    createdAt: created,
  });
  store.seed('admins', 'uid_admin_2', {
    uid: 'uid_admin_2',
    email: 'admin2@karavali.invalid',
    active: true,
    organizationId: 'org_karavali_default',
  });

  store.seed('users', 'uid_sales_1', {
    uid: 'uid_sales_1',
    email: 'sales1@karavali.invalid',
    displayName: 'Active Salesman',
    phone: '9845000001',
    role: 'salesman',
    active: true,
    accountStatus: 'active',
    organizationId: 'org_karavali_default',
    createdAt: created,
  });

  store.seed('users', 'uid_susp_1', {
    uid: 'uid_susp_1',
    email: 'susp@karavali.invalid',
    displayName: 'Suspended User',
    phone: '',
    role: 'salesman',
    active: false,
    accountStatus: 'suspended',
    organizationId: 'org_karavali_default',
    createdAt: created,
  });

  store.seed('users', 'uid_rej_1', {
    uid: 'uid_rej_1',
    email: 'rej@karavali.invalid',
    displayName: 'Rejected User',
    phone: '',
    role: 'salesman',
    active: false,
    accountStatus: 'rejected',
    rejectionReason: 'Unknown applicant',
    organizationId: 'org_karavali_default',
    createdAt: created,
  });

  // Existing Admin 1
  const a1 = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_admin_1',
      email: 'suhaid.dev@gmail.com',
      email_verified: true,
      role: 'admin',
      organizationId: 'org_karavali_default',
    },
    dataReader,
  });
  assert.equal(a1.state, 'authorized_admin');
  assert.equal(a1.profile.role, 'admin');
  assert.equal(a1.profile.active, true);

  // Existing Admin 2 (equal authority)
  const a2 = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_admin_2',
      email: 'admin2@karavali.invalid',
      email_verified: true,
      role: 'admin',
      organizationId: 'org_karavali_default',
    },
    dataReader,
  });
  assert.equal(a2.state, 'authorized_admin');
  assert.equal(a2.profile.role, 'admin');

  // Active Salesman
  const s1 = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_sales_1',
      email: 'sales1@karavali.invalid',
      email_verified: true,
      role: 'salesman',
      organizationId: 'org_karavali_default',
    },
    dataReader,
  });
  assert.equal(s1.state, 'authorized_salesman');
  assert.equal(s1.profile.active, true);

  // Suspended user MUST stay suspended
  const susp = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_susp_1',
      email: 'susp@karavali.invalid',
      email_verified: true,
    },
    dataReader,
  });
  assert.equal(susp.state, 'suspended');
  assert.equal(store.peek('users', 'uid_susp_1')?.accountStatus, 'suspended');

  // Rejected user MUST stay rejected with rejectionReason preserved
  const rej = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_rej_1',
      email: 'rej@karavali.invalid',
      email_verified: true,
    },
    dataReader,
  });
  assert.equal(rej.state, 'rejected');
  assert.equal(rej.profile.rejectionReason, 'Unknown applicant');
  assert.equal(store.peek('users', 'uid_rej_1')?.accountStatus, 'rejected');
});

test('bootstrapAuthenticatedUser denies cross-org mismatch, unverified email, and disabled accounts', async () => {
  const store = new InMemoryTxStore();
  const dataReader = makeDataReader(store);

  // Cross-org token on missing profile -> access_denied and zero profile created
  const crossOrg = await bootstrapAuthenticatedUser({
    decoded: {
      uid: 'uid_other_org',
      email: 'outsider@other.invalid',
      email_verified: true,
      organizationId: 'org_other_distributor',
    },
    dataReader,
  });
  assert.equal(crossOrg.state, 'access_denied');
  assert.equal(crossOrg.created, false);
  assert.equal(store.peek('users', 'uid_other_org'), null);

  // Unverified email -> throws 403
  await assert.rejects(
    () =>
      bootstrapAuthenticatedUser({
        decoded: {
          uid: 'uid_unverified',
          email: 'unverified@example.invalid',
          email_verified: false,
        },
        dataReader,
      }),
    /verified email/i,
  );

  // Disabled account -> throws 401
  await assert.rejects(
    () =>
      bootstrapAuthenticatedUser({
        decoded: {
          uid: 'uid_disabled',
          email: 'disabled@example.invalid',
          email_verified: true,
          disabled: true,
        },
        dataReader,
      }),
    /disabled/i,
  );
});

test('reconcile-auth-users read-only classifier accurately detects missing profiles, pending users, and healthy Admins', () => {
  const missing = classifyReconciliationEntry({
    authUser: { uid: 'Ej9n2fPk3mZlvkN5WwHZstiG', email: 'delight10415@gmail.com', customClaims: {} },
    userDoc: null,
    adminDoc: null,
  });
  assert.equal(missing.status, 'missing_user_profile');

  const okAdmin = classifyReconciliationEntry({
    authUser: {
      uid: 'LcY7gh79nANU4wcKrQZENml',
      email: 'suhaid.dev@gmail.com',
      customClaims: { role: 'admin', organizationId: 'org_karavali_default' },
    },
    userDoc: { role: 'admin', active: true, accountStatus: 'active', organizationId: 'org_karavali_default' },
    adminDoc: { active: true, organizationId: 'org_karavali_default' },
  });
  assert.equal(okAdmin.status, 'ok_admin');

  const pending = classifyReconciliationEntry({
    authUser: { uid: 'uid_p1', email: 'pending@example.com', customClaims: {} },
    userDoc: { role: 'pending', active: false, accountStatus: 'pending_approval', organizationId: 'org_karavali_default' },
    adminDoc: null,
  });
  assert.equal(pending.status, 'pending_approval');

  const legacyPending = classifyReconciliationEntry({
    authUser: { uid: 'uid_p2', email: 'legacy@example.com', customClaims: {} },
    userDoc: { role: 'salesman', active: false, organizationId: 'org_karavali_default' },
    adminDoc: null,
  });
  assert.equal(legacyPending.status, 'pending_approval');

  const pendingConflict = classifyReconciliationEntry({
    authUser: { uid: 'uid_conflict_p', email: 'conflict@example.com', customClaims: {} },
    userDoc: { role: 'pending', active: true, organizationId: 'org_karavali_default' },
    adminDoc: null,
  });
  assert.equal(pendingConflict.status, 'role_status_conflict');

  assert.equal(maskEmailForSafeReport('delight10415@gmail.com'), 'de***@gmail.com');
});

test('Phase 5.12.1: concurrent POST /api/auth/bootstrap calls for same UID serialize without duplicate profiles', async () => {
  const store = new InMemoryTxStore();
  const baseReader = makeDataReader(store);
  const slowReader = {
    ...baseReader,
    getDoc: async <T = Record<string, unknown>>(col: string, id: string) => {
      await new Promise((r) => setTimeout(r, 15));
      return baseReader.getDoc<T>(col, id);
    },
  };

  const [r1, r2, r3] = await Promise.all([
    bootstrapAuthenticatedUser({
      decoded: {
        uid: 'uid_concurrent_1',
        email: 'concurrent@karavali.invalid',
        email_verified: true,
        name: 'Concurrent User',
      },
      dataReader: slowReader,
      nowMs: 1_767_170_000_000,
    }),
    bootstrapAuthenticatedUser({
      decoded: {
        uid: 'uid_concurrent_1',
        email: 'concurrent@karavali.invalid',
        email_verified: true,
        name: 'Concurrent User',
      },
      dataReader: slowReader,
      nowMs: 1_767_170_001_000,
    }),
    bootstrapAuthenticatedUser({
      decoded: {
        uid: 'uid_concurrent_1',
        email: 'concurrent@karavali.invalid',
        email_verified: true,
        name: 'Concurrent User',
      },
      dataReader: slowReader,
      nowMs: 1_767_170_002_000,
    }),
  ]);

  const createdCount = [r1, r2, r3].filter((r) => r.created).length;
  assert.equal(createdCount, 1);
  assert.equal(store.list('users').length, 1);
  assert.equal(store.peek('users', 'uid_concurrent_1')?.role, 'pending');
  assert.equal(store.peek('users', 'uid_concurrent_1')?.active, false);
});

test('Phase 5.12.2: /api/auth/bootstrap uses canonical KARAVALI_USER_BOOTSTRAP_PROJECT_ID and stays strictly isolated from Admin provisioning and financial posting', async () => {
  // Verify canonical env boundary rules first
  const prodBootstrapEnv = evaluateUserBootstrapEnv({
    KARAVALI_ADMIN_PROVISIONING_MODE: 'disabled',
    KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
    KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'karavali-feild-route',
  });
  assert.equal(prodBootstrapEnv.enabled, true);
  assert.equal(prodBootstrapEnv.mode, 'live_bootstrap');
  assert.equal(prodBootstrapEnv.projectId, 'karavali-feild-route');

  // Setting ONLY KARAVALI_ADMIN_PROJECT_ID must NOT implicitly enable user bootstrap
  const adminOnlyEnv = evaluateUserBootstrapEnv({
    KARAVALI_ADMIN_PROJECT_ID: 'karavali-feild-route',
  });
  assert.equal(adminOnlyEnv.enabled, false);
  assert.equal(adminOnlyEnv.reasonCode, 'PROJECT_NOT_ALLOWED');

  assert.equal(
    evaluateUserBootstrapEnv({ KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'kinetic-surface-v4flp' }).reasonCode,
    'FORBIDDEN_PROJECT_BLOCKED',
  );
  assert.equal(
    evaluateUserBootstrapEnv({ KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'karavali-feild' }).reasonCode,
    'LEGACY_PROJECT_BLOCKED',
  );
  assert.equal(
    evaluateUserBootstrapEnv({
      KARAVALI_USER_BOOTSTRAP_MODE: 'disabled',
      KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'karavali-feild-route',
    }).enabled,
    false,
  );

  // Spin up Express app with exact canonical production flags
  const store = new InMemoryTxStore();
  const dataReader = makeDataReader(store);
  const app = createTrustedApiApp({
    env: {
      KARAVALI_ADMIN_PROVISIONING_MODE: 'disabled',
      KARAVALI_TRUSTED_POST_MODE: 'live_disabled',
      KARAVALI_USER_BOOTSTRAP_PROJECT_ID: 'karavali-feild-route',
    },
    tokenVerifier: {
      verifyIdToken: async () => ({
        uid: 'uid_prod_new_google',
        email: 'new.user@karavali.invalid',
        email_verified: true,
        name: 'Production New Google User',
      }),
    },
    dataReader,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    // 1. Health reports exact decoupled capabilities
    const healthResp = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthResp.status, 200);
    const healthJson = (await healthResp.json()) as {
      userBootstrapEnabled: boolean;
      adminProvisioningEnabled: boolean;
      trustedPostingCommitEnabled: boolean;
    };
    assert.equal(healthJson.userBootstrapEnabled, true);
    assert.equal(healthJson.adminProvisioningEnabled, false);
    assert.equal(healthJson.trustedPostingCommitEnabled, false);

    // 2. POST /api/auth/bootstrap succeeds (201 -> then 200 on replay) with role: 'pending'
    const boot1 = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_prod_test_token_123456',
      },
      body: JSON.stringify({ role: 'admin', active: true }),
    });
    assert.equal(boot1.status, 201);
    const boot1Json = (await boot1.json()) as {
      created: boolean;
      state: string;
      profile: { role: string; active: boolean; accountStatus: string };
    };
    assert.equal(boot1Json.created, true);
    assert.equal(boot1Json.state, 'pending_approval');
    assert.equal(boot1Json.profile.role, 'pending');
    assert.equal(boot1Json.profile.active, false);
    assert.equal(boot1Json.profile.accountStatus, 'pending_approval');

    const boot2 = await fetch(`${baseUrl}/api/auth/bootstrap`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_prod_test_token_123456',
      },
      body: JSON.stringify({}),
    });
    assert.equal(boot2.status, 200);
    const boot2Json = (await boot2.json()) as { created: boolean };
    assert.equal(boot2Json.created, false);

    // 3. POST /api/admin/users/provision stays STRICTLY 503 ADMIN_PROVISIONING_UNAVAILABLE
    const provResp = await fetch(`${baseUrl}/api/admin/users/provision`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_prod_test_token_123456',
      },
      body: JSON.stringify({ targetUid: 'uid_prod_new_google', role: 'admin', accountStatus: 'active' }),
    });
    assert.equal(provResp.status, 503);
    const provJson = (await provResp.json()) as { code: string };
    assert.equal(provJson.code, 'ADMIN_PROVISIONING_UNAVAILABLE');

    // 4. POST /api/business/trusted-post/commit stays STRICTLY 503 TRUSTED_POSTING_UNAVAILABLE
    const commitResp = await fetch(`${baseUrl}/api/business/trusted-post/commit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_prod_test_token_123456',
      },
      body: JSON.stringify({ operation: 'opening_stock', idempotencyKey: 'k1', payload: {} }),
    });
    assert.equal(commitResp.status, 503);
    const commitJson = (await commitResp.json()) as { code: string };
    assert.equal(commitJson.code, 'TRUSTED_POSTING_UNAVAILABLE');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

