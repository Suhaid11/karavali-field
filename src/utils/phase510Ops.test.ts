import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  ALL_28_COLLECTIONS as INVENTORY_28,
  assertSafeInventoryProject,
  classifyLegacyDocument,
  formatComparisonMarkdown,
  summarizeCollectionInventory,
} from '../../scripts/inventory-live-projects.mjs';
import {
  ALL_28_COLLECTIONS as EMU_MIGRATE_28,
  DOMAIN_25_COLLECTIONS,
  SYSTEM_AND_EPHEMERAL_3_COLLECTIONS,
  assertSafeMigrationTarget,
} from '../../scripts/migrate-org-and-shops.mjs';
import {
  ALLOWED_PRODUCTION_MIGRATION_PROJECT,
  assertProductionMigrationPolicy,
  buildProductionBackfillPlan,
  computeDocumentSha256,
} from '../../scripts/migrate-org-production.mjs';
import {
  ALLOWED_ADMIN_PROVISION_PROJECT,
  MAX_UIDS_PER_RUN,
  assertAdminProvisionPolicy,
  buildAdminProvisionDocPayloads,
  mergeAdminCustomClaims,
} from '../../scripts/provision-live-admins.mjs';
import {
  computeAssignedSalesmanUidsByShop,
  getRouteAssignedSalesmanUids,
  isSalesmanAssignedToRoute,
} from './routes';

test('Phase 5.10: all 28 firestore.rules collections exactly match inventory and migration registries', () => {
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');
  const ruleCollections = Array.from(rulesText.matchAll(/match \/([a-zA-Z0-9_]+)\/\{[^}]+\}/g))
    .map((m) => m[1])
    .filter((c) => c !== 'databases')
    .sort();

  assert.equal(ruleCollections.length, 28);
  assert.deepEqual([...INVENTORY_28].sort(), ruleCollections);
  assert.deepEqual([...EMU_MIGRATE_28].sort(), ruleCollections);
  assert.equal(DOMAIN_25_COLLECTIONS.length, 25);
  assert.deepEqual([...SYSTEM_AND_EPHEMERAL_3_COLLECTIONS].sort(), [
    'activeVisits',
    'idempotencyKeys',
    'migrationManifests',
  ]);
});

test('Phase 5.10: inventory script blocks forbidden project and classifies all 5 legacy doc categories', () => {
  assert.throws(() => assertSafeInventoryProject('kinetic-surface-v4flp'), /FORBIDDEN_PROJECT_BLOCKED/);
  assert.equal(assertSafeInventoryProject('karavali-feild'), 'karavali-feild');
  assert.equal(assertSafeInventoryProject('karavali-feild-route'), 'karavali-feild-route');

  assert.equal(
    classifyLegacyDocument('shops', 's1', { organizationId: 'org_karavali_default', status: 'active' }).category,
    'already_tagged_default_org',
  );
  assert.equal(
    classifyLegacyDocument('shops', 's2', { organizationId: 'org_other', status: 'active' }).category,
    'tagged_other_org',
  );
  assert.equal(
    classifyLegacyDocument('shops', 's3', { status: 'approved', createdByUid: 'u1' }).category,
    'legacy_untagged_attributable',
  );
  assert.equal(
    classifyLegacyDocument('shops', 's4', { status: 'mystery_status' }).category,
    'ownership_uncertain',
  );
  assert.equal(
    classifyLegacyDocument('shops', 's5', { status: 'active', ownerUid: 'u1', createdByUid: 'u2' }).category,
    'ownership_uncertain',
  );
  assert.equal(
    classifyLegacyDocument('activeVisits', 'u1', { salesmanUid: 'u1' }).category,
    'system_or_ephemeral',
  );

  const summary = summarizeCollectionInventory('shops', [
    { id: 's1', data: { organizationId: 'org_karavali_default', status: 'active', routeId: 'r1' } },
    { id: 's2', data: { status: 'approved', assignedSalesmanUids: ['u1'] } },
    { id: 's3', data: { status: 'bad_status' } },
  ]);
  assert.equal(summary.categories.already_tagged_default_org, 1);
  assert.equal(summary.categories.legacy_untagged_attributable, 1);
  assert.equal(summary.categories.ownership_uncertain, 1);
  assert.equal(summary.shopBreakdown?.missingRouteAndSalesmen, 1);

  const md = formatComparisonMarkdown(
    {
      projectId: 'karavali-feild',
      targetOrganizationId: 'org_karavali_default',
      totals: { scannedDocs: 3, legacy_untagged_attributable: 1, ownership_uncertain: 1 },
      collections: [summary],
    },
    {
      projectId: 'karavali-feild-route',
      targetOrganizationId: 'org_karavali_default',
      totals: { scannedDocs: 0, legacy_untagged_attributable: 0, ownership_uncertain: 0 },
      collections: [],
    },
  );
  assert.match(md, /karavali-feild vs karavali-feild-route/);
  assert.match(md, /PII Redacted: YES/);
});

test('Phase 5.10: production migration script strictly locks --apply to karavali-feild-route with confirm-project and allowlist', () => {
  assert.equal(ALLOWED_PRODUCTION_MIGRATION_PROJECT, 'karavali-feild-route');

  // Hard-block forbidden project even on dry-run
  assert.throws(
    () =>
      assertProductionMigrationPolicy({
        projectId: 'kinetic-surface-v4flp',
        confirmProject: '',
        apply: false,
        collections: ['shops'],
      }),
    /FORBIDDEN_PROJECT_BLOCKED/,
  );

  // Hard-block Emulator project from production script
  assert.throws(
    () =>
      assertProductionMigrationPolicy({
        projectId: 'demo-karavali-feild',
        confirmProject: '',
        apply: false,
        collections: ['shops'],
      }),
    /EMULATOR_PROJECT_USE_EMULATOR_SCRIPT/,
  );

  // Hard-block legacy live project `karavali-feild` on --apply
  assert.throws(
    () =>
      assertProductionMigrationPolicy({
        projectId: 'karavali-feild',
        confirmProject: 'karavali-feild',
        apply: true,
        collections: ['shops'],
      }),
    /LEGACY_PROJECT_READ_ONLY/,
  );

  // Require matching --confirm-project=karavali-feild-route on --apply
  assert.throws(
    () =>
      assertProductionMigrationPolicy({
        projectId: 'karavali-feild-route',
        confirmProject: 'wrong',
        apply: true,
        collections: ['shops'],
      }),
    /CONFIRM_PROJECT_MISMATCH/,
  );

  // Block system collections unless explicitly opted in
  assert.throws(
    () =>
      assertProductionMigrationPolicy({
        projectId: 'karavali-feild-route',
        confirmProject: 'karavali-feild-route',
        apply: true,
        collections: ['shops', 'idempotencyKeys'],
      }),
    /SYSTEM_COLLECTION_BLOCKED/,
  );

  // Allow dry-run or confirmed --apply on karavali-feild-route with valid allowlist
  const approved = assertProductionMigrationPolicy({
    projectId: 'karavali-feild-route',
    confirmProject: 'karavali-feild-route',
    apply: true,
    collections: ['shops', 'routes', 'users', 'admins'],
  });
  assert.deepEqual(approved.collections, ['shops', 'routes', 'users', 'admins']);

  // Emulator script remains strictly Emulator-only on --apply
  assert.throws(
    () =>
      assertSafeMigrationTarget({
        projectId: 'karavali-feild-route',
        apply: true,
        emulatorHost: '127.0.0.1:8080',
      }),
    /LIVE_MIGRATION_BLOCKED/,
  );

  // Idempotent backfill planning & deterministic SHA-256 hashing
  const h1 = computeDocumentSha256({ b: 2, a: 1 });
  const h2 = computeDocumentSha256({ a: 1, b: 2 });
  assert.equal(h1, h2);
  assert.equal(h1.length, 64);

  const untaggedPlan = buildProductionBackfillPlan('shops', 's1', { status: 'approved', shopName: 'X' });
  assert.equal(untaggedPlan.action, 'update');
  assert.deepEqual(untaggedPlan.patch, { organizationId: 'org_karavali_default' });

  const alreadyTaggedPlan = buildProductionBackfillPlan('shops', 's1', {
    organizationId: 'org_karavali_default',
    status: 'active',
  });
  assert.equal(alreadyTaggedPlan.action, 'skip');

  const otherOrgPlan = buildProductionBackfillPlan('shops', 's2', {
    organizationId: 'org_other',
    status: 'approved',
  });
  assert.equal(otherOrgPlan.action, 'skip');

  const uncertainPlan = buildProductionBackfillPlan('shops', 's3', {
    status: 'corrupted_unknown',
  });
  assert.equal(uncertainPlan.action, 'skip');
});

test('Phase 5.10: production Admin provisioning CLI preserves unrelated claims and enforces 5-UID cap & project lock', () => {
  assert.equal(ALLOWED_ADMIN_PROVISION_PROJECT, 'karavali-feild-route');
  assert.equal(MAX_UIDS_PER_RUN, 5);

  assert.throws(
    () =>
      assertAdminProvisionPolicy({
        projectId: 'karavali-feild',
        confirmProject: 'karavali-feild',
        uids: ['uid_1'],
        apply: true,
      }),
    /LEGACY_PROJECT_READ_ONLY/,
  );

  assert.throws(
    () =>
      assertAdminProvisionPolicy({
        projectId: 'karavali-feild-route',
        confirmProject: 'karavali-feild-route',
        uids: ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'],
        apply: true,
      }),
    /MAX_UIDS_EXCEEDED/,
  );

  assert.throws(
    () =>
      assertAdminProvisionPolicy({
        projectId: 'karavali-feild-route',
        confirmProject: '',
        uids: ['uid_1'],
        apply: true,
      }),
    /CONFIRM_PROJECT_MISMATCH/,
  );

  // Preserves unrelated existing custom claims
  const merged = mergeAdminCustomClaims(
    { role: 'salesman', betaFlag: true, regionCode: 'KA-01' },
    'org_karavali_default',
  );
  assert.deepEqual(merged, {
    role: 'admin',
    organizationId: 'org_karavali_default',
    betaFlag: true,
    regionCode: 'KA-01',
  });

  // Merge doc payloads preserve phone & existing timestamps
  const { userPayload, adminPayload } = buildAdminProvisionDocPayloads({
    uid: 'uid_admin_1',
    authEmail: 'ADMIN@example.invalid',
    authDisplayName: 'Admin One',
    existingUserDoc: { phone: '9876543210', createdAt: 'EXISTING_TS' },
    existingAdminDoc: { grantedAt: 'EXISTING_GRANT_TS' },
    orgId: 'org_karavali_default',
    actorUid: 'owner_actor_1',
    nowValue: 'NOW_SENTINEL',
  });
  assert.equal(userPayload.phone, '9876543210');
  assert.equal('createdAt' in userPayload, false);
  assert.equal('grantedAt' in adminPayload, false);
  assert.equal(userPayload.role, 'admin');
  assert.equal(userPayload.active, true);
  assert.equal(adminPayload.active, true);
});

test('Phase 5.10: single-salesman and multi-salesman route assignment helpers work consistently', () => {
  const single = { salesmanUid: 's1', shopIds: ['shopA'] };
  const shared = { salesmanUid: 's1', salesmanUids: ['s2', 's1'], shopIds: ['shopB', 'shopA'] };

  assert.deepEqual(getRouteAssignedSalesmanUids(single), ['s1']);
  assert.deepEqual(getRouteAssignedSalesmanUids(shared), ['s1', 's2']);
  assert.equal(isSalesmanAssignedToRoute(shared, 's2'), true);
  assert.equal(isSalesmanAssignedToRoute(shared, 's3'), false);

  const map = computeAssignedSalesmanUidsByShop([single, shared], ['shopC']);
  assert.deepEqual(map, {
    shopA: ['s1', 's2'],
    shopB: ['s1', 's2'],
    shopC: [],
  });
});
