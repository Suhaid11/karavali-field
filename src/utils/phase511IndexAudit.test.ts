import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assertAdminProvisionPolicy } from '../../scripts/provision-live-admins.mjs';

interface FirestoreIndexField {
  fieldPath: string;
  order?: 'ASCENDING' | 'DESCENDING';
  arrayConfig?: 'CONTAINS';
}

interface FirestoreIndexDef {
  collectionGroup: string;
  queryScope: string;
  fields: FirestoreIndexField[];
}

interface FirestoreIndexesFile {
  indexes: FirestoreIndexDef[];
  fieldOverrides: unknown[];
}

test('Phase 5.11: firestore.indexes.json contains exactly 22 valid multi-field composite indexes with zero redundant single-field+__name__ definitions', () => {
  const parsed = JSON.parse(fs.readFileSync('firestore.indexes.json', 'utf8')) as FirestoreIndexesFile;
  assert.ok(Array.isArray(parsed.indexes), 'indexes must be an array');
  assert.equal(parsed.indexes.length, 22, 'Phase 5.11 expects exactly 22 composite indexes after removing the 6 redundant single-field+__name__ entries');
  assert.deepEqual(parsed.fieldOverrides, [], 'No single-field index exemptions may disable automatic single-field indexes');

  const seenSignatures = new Set<string>();

  for (const idx of parsed.indexes) {
    assert.equal(idx.queryScope, 'COLLECTION', `Expected COLLECTION scope on ${idx.collectionGroup}`);
    assert.ok(Array.isArray(idx.fields) && idx.fields.length >= 2, `Composite index on ${idx.collectionGroup} must have at least 2 fields`);

    const nonNameFields = idx.fields.filter((f) => f.fieldPath !== '__name__');
    assert.ok(
      nonNameFields.length >= 2,
      `Redundant single-field + __name__ index detected on ${idx.collectionGroup}: ${JSON.stringify(idx.fields)}`,
    );

    for (const field of idx.fields) {
      const hasOrder = field.order === 'ASCENDING' || field.order === 'DESCENDING';
      const hasArray = field.arrayConfig === 'CONTAINS';
      assert.ok(
        (hasOrder && !hasArray) || (!hasOrder && hasArray),
        `Invalid field config in ${idx.collectionGroup}: ${JSON.stringify(field)}`,
      );
    }

    const sig = `${idx.collectionGroup}::${idx.queryScope}::${idx.fields
      .map((f) => `${f.fieldPath}:${f.order ?? f.arrayConfig}`)
      .join('|')}`;
    assert.equal(seenSignatures.has(sig), false, `Duplicate composite index detected: ${sig}`);
    seenSignatures.add(sig);
  }

  // Verify all 8 actively executed client compound queries in src/App.tsx have exact backing composite indexes
  const requiredActiveCompositeIndexes = [
    'shops::COLLECTION::organizationId:ASCENDING|createdByUid:ASCENDING',
    'shops::COLLECTION::organizationId:ASCENDING|assignedSalesmanUids:CONTAINS',
    'routes::COLLECTION::organizationId:ASCENDING|salesmanUid:ASCENDING',
    'routes::COLLECTION::organizationId:ASCENDING|salesmanUids:CONTAINS',
    'visits::COLLECTION::organizationId:ASCENDING|salesmanUid:ASCENDING|__name__:ASCENDING',
    'saleEntries::COLLECTION::organizationId:ASCENDING|salesmanUid:ASCENDING|__name__:ASCENDING',
    'shopChangeLogs::COLLECTION::organizationId:ASCENDING|shopId:ASCENDING',
    'saleChangeLogs::COLLECTION::organizationId:ASCENDING|saleId:ASCENDING',
  ];

  for (const requiredSig of requiredActiveCompositeIndexes) {
    assert.equal(seenSignatures.has(requiredSig), true, `Missing required active composite index: ${requiredSig}`);
  }
});

test('Phase 5.11: firestore.rules has zero unused helper functions and none of the 4 removed dead helpers', () => {
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');

  const removedDeadHelpers = [
    'hasValidBizImmutableMeta',
    'isPosInt',
    'isBizDocStatus',
    'isPaymentProjectionOnlyUpdate',
  ];
  for (const fn of removedDeadHelpers) {
    assert.equal(
      new RegExp(`\\bfunction\\s+${fn}\\b`).test(rulesText),
      false,
      `Removed dead helper function "${fn}" must not exist in firestore.rules`,
    );
  }

  const declared = Array.from(rulesText.matchAll(/\bfunction\s+([a-zA-Z0-9_]+)\s*\(/g)).map((m) => m[1]);
  assert.ok(declared.length > 0, 'Expected helper functions in firestore.rules');

  for (const fnName of declared) {
    const matches = rulesText.match(new RegExp(`\\b${fnName}\\s*\\(`, 'g')) ?? [];
    assert.ok(
      matches.length >= 2,
      `Unused helper function detected in firestore.rules: "${fnName}" (occurrences: ${matches.length})`,
    );
  }
});

test('Phase 5.11: environment boundaries and browser Firebase project remain locked to safe defaults', () => {
  const envExample = fs.readFileSync('.env.example', 'utf8');
  assert.match(envExample, /^KARAVALI_EMULATOR_PROJECT_ID="?demo-karavali-feild"?$/m);
  assert.match(envExample, /^EMO_PROJECT_ID="?demo-karavali-feild"?$/m);
  assert.match(envExample, /^KARAVALI_TRUSTED_POST_MODE="?live_disabled"?$/m);

  const firebaseTs = fs.readFileSync('src/firebase.ts', 'utf8');
  assert.match(firebaseTs, /projectId:\s*'karavali-feild-route'/);
  assert.match(firebaseTs, /authDomain:\s*'karavali-feild-route\.firebaseapp\.com'/);
  assert.match(firebaseTs, /FORBIDDEN_FIREBASE_PROJECT_ID\s*=\s*'kinetic-surface-v4flp'/);
  assert.equal(/kinetic-surface-v4flp\.firebaseapp\.com/.test(firebaseTs), false);
  assert.equal(/karavali-feild\.firebaseapp\.com/.test(firebaseTs), false);
});

test('Phase 5.11: provision-live-admins.mjs enforces distinct operator actor unless self-bootstrap is explicitly acknowledged', () => {
  // Default distinct operator (`cli_owner_adc`) succeeds cleanly
  const defaultPolicy = assertAdminProvisionPolicy({
    projectId: 'karavali-feild-route',
    confirmProject: 'karavali-feild-route',
    uids: ['uid_admin_1', 'uid_admin_2'],
    apply: true,
  });
  assert.equal(defaultPolicy.actorUid, 'cli_owner_adc');

  // Accidentally passing one of the target UIDs as --actor-uid is blocked by default
  assert.throws(
    () =>
      assertAdminProvisionPolicy({
        projectId: 'karavali-feild-route',
        confirmProject: 'karavali-feild-route',
        uids: ['uid_admin_1', 'uid_admin_2'],
        actorUid: 'uid_admin_1',
        apply: true,
      }),
    /SELF_ACTOR_REQUIRES_EXPLICIT_ACK/,
  );

  // Explicit --allow-self-bootstrap override works when intentionally acknowledged
  const explicitSelf = assertAdminProvisionPolicy({
    projectId: 'karavali-feild-route',
    confirmProject: 'karavali-feild-route',
    uids: ['uid_admin_1'],
    actorUid: 'uid_admin_1',
    allowSelfBootstrap: true,
    apply: true,
  });
  assert.equal(explicitSelf.actorUid, 'uid_admin_1');
});
