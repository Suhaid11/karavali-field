/**
 * Phase 5.9 / 5.10 — Multi-Admin Shared Data Access, Multi-Salesman Route Assignment,
 * Org Isolation & Financial Security Certification Suite (Tests A–G).
 *
 * Requires Cloud Firestore Emulator (`demo-karavali-feild`, JDK 25+).
 * Wired into `scripts/run-emulator-suite.mjs` as Step 3/8.
 * Run standalone with:
 *   firebase emulators:exec --only firestore --project demo-karavali-feild "node --test tests/emulator/multiAdminPhase59.test.mjs"
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = process.env.EMO_PROJECT_ID || 'demo-karavali-feild';
const ORG_1 = 'org_karavali_default';
const ORG_2 = 'org_other_distributor';

let testEnv;

function makeShopDoc(id, overrides = {}) {
  return {
    id,
    organizationId: ORG_1,
    clientId: `client_${id}`,
    shopName: `Shop ${id}`,
    ownerName: 'Ramesh',
    phone: '9876543210',
    floorUnit: '',
    street: 'MG Road',
    area: 'Indiranagar',
    landmark: 'Metro',
    town: 'Bengaluru',
    pinCode: '560038',
    lat: 12.9716,
    lng: 77.5946,
    gpsAccuracyM: 12,
    addressStatus: 'resolved',
    photoUrl: '',
    remarks: '',
    status: 'active',
    createdByUid: 'admin-a',
    createdByName: 'Admin A',
    createdByRole: 'admin',
    approvedByUid: '',
    rejectionReason: '',
    assignedSalesmanUids: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeRouteDoc(id, overrides = {}) {
  return {
    id,
    organizationId: ORG_1,
    name: `Route ${id}`,
    salesmanUid: 'sales-a',
    salesmanName: 'Salesman A',
    shopIds: ['seed_shop_1'],
    weekdays: [1, 3, 5],
    repeat: 'weekly',
    startDate: '2026-01-01',
    createdByUid: 'admin-a',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

test.before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: fs.readFileSync('firestore.rules', 'utf8'),
    },
  });
});

test.after(async () => {
  if (testEnv) await testEnv.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();

    // Org 1: Admin A, Admin B, Inactive Admin, Salesman A, Salesman B, Salesman C
    await setDoc(doc(db, 'users', 'admin-a'), {
      uid: 'admin-a', email: 'admina@karavali.invalid', displayName: 'Admin A', phone: '',
      role: 'admin', active: true, organizationId: ORG_1, createdAt: now, updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin-a'), {
      uid: 'admin-a', email: 'admina@karavali.invalid', organizationId: ORG_1, active: true, grantedAt: now,
    });

    await setDoc(doc(db, 'users', 'admin-b'), {
      uid: 'admin-b', email: 'adminb@karavali.invalid', displayName: 'Admin B', phone: '',
      role: 'admin', active: true, organizationId: ORG_1, createdAt: now, updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin-b'), {
      uid: 'admin-b', email: 'adminb@karavali.invalid', organizationId: ORG_1, active: true, grantedAt: now,
    });

    await setDoc(doc(db, 'users', 'admin-inactive'), {
      uid: 'admin-inactive', email: 'inactive@karavali.invalid', displayName: 'Inactive Admin', phone: '',
      role: 'admin', active: false, organizationId: ORG_1, createdAt: now, updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin-inactive'), {
      uid: 'admin-inactive', email: 'inactive@karavali.invalid', organizationId: ORG_1, active: false, grantedAt: now,
    });

    for (const [uid, name] of [
      ['sales-a', 'Salesman A'],
      ['sales-b', 'Salesman B'],
      ['sales-c', 'Salesman C'],
    ]) {
      await setDoc(doc(db, 'users', uid), {
        uid, email: `${uid}@karavali.invalid`, displayName: name, phone: '',
        role: 'salesman', active: true, organizationId: ORG_1, createdAt: now, updatedAt: now,
      });
    }

    // Org 2: Isolated distributor Admin
    await setDoc(doc(db, 'users', 'admin-org2'), {
      uid: 'admin-org2', email: 'adminc@other.invalid', displayName: 'Admin Org 2', phone: '',
      role: 'admin', active: true, organizationId: ORG_2, createdAt: now, updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin-org2'), {
      uid: 'admin-org2', email: 'adminc@other.invalid', organizationId: ORG_2, active: true, grantedAt: now,
    });

    // Seed single-salesman routes and one multi-salesman shared route in ORG_1
    await setDoc(doc(db, 'routes', 'route_sales_a'), makeRouteDoc('route_sales_a', { salesmanUid: 'sales-a' }));
    await setDoc(doc(db, 'routes', 'route_sales_b'), makeRouteDoc('route_sales_b', { salesmanUid: 'sales-b', salesmanName: 'Salesman B' }));
    await setDoc(
      doc(db, 'routes', 'route_shared_ab'),
      makeRouteDoc('route_shared_ab', {
        salesmanUid: 'sales-a',
        salesmanUids: ['sales-a', 'sales-b'],
        salesmanName: 'Salesman A & B',
      }),
    );

    // Seed an activeVisit in ORG_1 to verify org-scoped activeVisits isolation
    await setDoc(doc(db, 'activeVisits', 'sales-a'), {
      organizationId: ORG_1,
      salesmanUid: 'sales-a',
      visitId: 'visit_seed_1',
      routeId: 'route_sales_a',
      shopId: 'seed_shop_1',
      shopName: 'Seed Shop 1',
      startedAt: now,
    });
  });
});

test('Test A & E: Admin A creates shop, item, and party -> Admin B immediately reads via org-scoped queries & updates them', async () => {
  const adminADb = testEnv.authenticatedContext('admin-a', {
    email: 'admina@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  // Admin A creates an active shop + Business Suite item & party
  await assertSucceeds(setDoc(doc(adminADb, 'shops', 'shop_from_admin_a'), makeShopDoc('shop_from_admin_a')));
  await assertSucceeds(
    setDoc(doc(adminADb, 'items', 'item_shared_1'), {
      id: 'item_shared_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      kind: 'product',
      name: 'Groundnut Oil 1L',
      sellingPricePaise: 18500,
      purchaseCostPaise: 15000,
      trackStock: true,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin-a',
      updatedByUid: 'admin-a',
    }),
  );

  // Admin B queries shared org shops, items (with orderBy documentId like FirestoreBusinessRepository), and activeVisits
  const shopSnap = await assertSucceeds(
    getDocs(query(collection(adminBDb, 'shops'), where('organizationId', '==', ORG_1))),
  );
  assert.equal(shopSnap.docs.some((d) => d.id === 'shop_from_admin_a'), true);

  const itemSnap = await assertSucceeds(
    getDocs(query(collection(adminBDb, 'items'), where('organizationId', '==', ORG_1), orderBy(documentId()))),
  );
  assert.equal(itemSnap.docs.some((d) => d.id === 'item_shared_1'), true);

  const activeVisitSnap = await assertSucceeds(
    getDocs(query(collection(adminBDb, 'activeVisits'), where('organizationId', '==', ORG_1))),
  );
  assert.equal(activeVisitSnap.docs.some((d) => d.id === 'sales-a'), true);

  // Admin B updates the shop created by Admin A
  await assertSucceeds(
    updateDoc(doc(adminBDb, 'shops', 'shop_from_admin_a'), {
      shopName: 'Updated by Admin B',
      updatedAt: serverTimestamp(),
    }),
  );
  const afterSnap = await assertSucceeds(getDoc(doc(adminADb, 'shops', 'shop_from_admin_a')));
  assert.equal(afterSnap.data()?.shopName, 'Updated by Admin B');
});

test('Test B1: Single-salesman route shop creation is immediately active, visible to Admins & creator, hidden from unassigned salesmen', async () => {
  const salesADb = testEnv.authenticatedContext('sales-a', {
    email: 'sales-a@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const salesBDb = testEnv.authenticatedContext('sales-b', {
    email: 'sales-b@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  await assertSucceeds(
    setDoc(
      doc(salesADb, 'shops', 'shop_from_sales_a'),
      makeShopDoc('shop_from_sales_a', {
        createdByUid: 'sales-a',
        createdByName: 'Salesman A',
        createdByRole: 'salesman',
        status: 'active',
        routeId: 'route_sales_a',
        assignedSalesmanUids: ['sales-a'],
      }),
    ),
  );

  // Salesman A cannot forge another salesman into assignedSalesmanUids on a single-salesman route
  await assertFails(
    setDoc(
      doc(salesADb, 'shops', 'shop_forged_coassign'),
      makeShopDoc('shop_forged_coassign', {
        createdByUid: 'sales-a',
        createdByName: 'Salesman A',
        createdByRole: 'salesman',
        status: 'active',
        routeId: 'route_sales_a',
        assignedSalesmanUids: ['sales-a', 'sales-b'],
      }),
    ),
  );

  const ownSnap = await assertSucceeds(getDoc(doc(salesADb, 'shops', 'shop_from_sales_a')));
  assert.equal(ownSnap.data()?.status, 'active');

  const adminSnap = await assertSucceeds(getDoc(doc(adminBDb, 'shops', 'shop_from_sales_a')));
  assert.equal(adminSnap.data()?.shopName, 'Shop shop_from_sales_a');

  await assertFails(getDoc(doc(salesBDb, 'shops', 'shop_from_sales_a')));
});

test('Test B2 (Phase 5.10 Part 6): Multi-salesman shared route shop creation is visible to Admins & co-assigned salesmen, denied to unassigned Salesman C', async () => {
  const salesADb = testEnv.authenticatedContext('sales-a', {
    email: 'sales-a@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const salesBDb = testEnv.authenticatedContext('sales-b', {
    email: 'sales-b@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const salesCDb = testEnv.authenticatedContext('sales-c', {
    email: 'sales-c@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  // Co-assigned Salesman B can query shared routes via array-contains salesmanUids
  const sharedRoutesSnap = await assertSucceeds(
    getDocs(
      query(
        collection(salesBDb, 'routes'),
        where('organizationId', '==', ORG_1),
        where('salesmanUids', 'array-contains', 'sales-b'),
      ),
    ),
  );
  assert.equal(sharedRoutesSnap.docs.some((d) => d.id === 'route_shared_ab'), true);

  // Salesman B (secondary on route_shared_ab) creates active shop + appends stop atomically
  const batch = writeBatch(salesBDb);
  batch.set(
    doc(salesBDb, 'shops', 'shop_on_shared_route'),
    makeShopDoc('shop_on_shared_route', {
      createdByUid: 'sales-b',
      createdByName: 'Salesman B',
      createdByRole: 'salesman',
      status: 'active',
      routeId: 'route_shared_ab',
      assignedSalesmanUids: ['sales-a', 'sales-b'],
    }),
  );
  batch.update(doc(salesBDb, 'routes', 'route_shared_ab'), {
    shopIds: ['seed_shop_1', 'shop_on_shared_route'],
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(batch.commit());

  // Visible immediately to Admin B, Salesman A (co-assigned), and Salesman B (creator)
  await assertSucceeds(getDoc(doc(adminBDb, 'shops', 'shop_on_shared_route')));
  await assertSucceeds(getDoc(doc(salesADb, 'shops', 'shop_on_shared_route')));
  await assertSucceeds(getDoc(doc(salesBDb, 'shops', 'shop_on_shared_route')));

  // Unassigned Salesman C CANNOT read the shared route, read the shop, or create a shop on route_shared_ab
  await assertFails(getDoc(doc(salesCDb, 'routes', 'route_shared_ab')));
  await assertFails(getDoc(doc(salesCDb, 'shops', 'shop_on_shared_route')));
  await assertFails(
    setDoc(
      doc(salesCDb, 'shops', 'shop_unassigned_c'),
      makeShopDoc('shop_unassigned_c', {
        createdByUid: 'sales-c',
        createdByName: 'Salesman C',
        createdByRole: 'salesman',
        status: 'active',
        routeId: 'route_shared_ab',
        assignedSalesmanUids: ['sales-a', 'sales-b', 'sales-c'],
      }),
    ),
  );

  // Salesman A CANNOT inject unassigned Salesman C into assignedSalesmanUids on shared route
  await assertFails(
    setDoc(
      doc(salesADb, 'shops', 'shop_injected_c'),
      makeShopDoc('shop_injected_c', {
        createdByUid: 'sales-a',
        createdByName: 'Salesman A',
        createdByRole: 'salesman',
        status: 'active',
        routeId: 'route_shared_ab',
        assignedSalesmanUids: ['sales-a', 'sales-b', 'sales-c'],
      }),
    ),
  );
});

test('Test C, D & G: Security matrix — cross-org isolation (incl. items & activeVisits), inactive/stale Admin denial, unassigned route, pending_approval rejected, and all 10 server-only ledgers locked', async () => {
  const adminADb = testEnv.authenticatedContext('admin-a', {
    email: 'admina@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();
  const adminOrg2Db = testEnv.authenticatedContext('admin-org2', {
    email: 'adminc@other.invalid', email_verified: true, role: 'admin', organizationId: ORG_2,
  }).firestore();
  const salesADb = testEnv.authenticatedContext('sales-a', {
    email: 'sales-a@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();
  const staleAdminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, // missing role: 'admin' claim
  }).firestore();
  const inactiveAdminDb = testEnv.authenticatedContext('admin-inactive', {
    email: 'inactive@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  await assertSucceeds(setDoc(doc(adminADb, 'shops', 'org1_shop'), makeShopDoc('org1_shop')));
  await assertSucceeds(
    setDoc(doc(adminADb, 'items', 'org1_item'), {
      id: 'org1_item',
      organizationId: ORG_1,
      schemaVersion: 1,
      kind: 'product',
      name: 'Org 1 Item',
      sellingPricePaise: 10000,
      purchaseCostPaise: 8000,
      trackStock: true,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin-a',
      updatedByUid: 'admin-a',
    }),
  );

  // Org 2 Admin CANNOT read Org 1 shops, items, or activeVisits (neither get nor list)
  await assertFails(getDoc(doc(adminOrg2Db, 'shops', 'org1_shop')));
  await assertFails(getDocs(query(collection(adminOrg2Db, 'shops'), where('organizationId', '==', ORG_1))));
  await assertFails(getDoc(doc(adminOrg2Db, 'items', 'org1_item')));
  await assertFails(getDocs(query(collection(adminOrg2Db, 'items'), where('organizationId', '==', ORG_1))));
  await assertFails(getDoc(doc(adminOrg2Db, 'activeVisits', 'sales-a')));
  await assertFails(getDocs(query(collection(adminOrg2Db, 'activeVisits'), where('organizationId', '==', ORG_1))));

  // Unfiltered Business Suite list query (missing organizationId filter) fails closed even for Admin A!
  await assertFails(getDocs(collection(adminADb, 'items')));

  // Salesman A CANNOT add shop on Salesman B's route or with pending_approval status
  await assertFails(
    setDoc(
      doc(salesADb, 'shops', 'bad_route_shop'),
      makeShopDoc('bad_route_shop', {
        createdByUid: 'sales-a',
        createdByName: 'Salesman A',
        createdByRole: 'salesman',
        status: 'active',
        routeId: 'route_sales_b',
        assignedSalesmanUids: ['sales-a'],
      }),
    ),
  );
  await assertFails(
    setDoc(
      doc(salesADb, 'shops', 'pending_shop'),
      makeShopDoc('pending_shop', {
        createdByUid: 'sales-a',
        createdByName: 'Salesman A',
        createdByRole: 'salesman',
        status: 'pending_approval',
        routeId: 'route_sales_a',
        assignedSalesmanUids: ['sales-a'],
      }),
    ),
  );

  // Stale-claim Admin B & Inactive Admin CANNOT read Org 1 shops
  await assertFails(getDocs(query(collection(staleAdminBDb, 'shops'), where('organizationId', '==', ORG_1))));
  await assertFails(getDocs(query(collection(inactiveAdminDb, 'shops'), where('organizationId', '==', ORG_1))));

  // Salesman A CANNOT escalate self to Admin
  await assertFails(
    updateDoc(doc(salesADb, 'users', 'sales-a'), {
      role: 'admin',
      updatedAt: serverTimestamp(),
    }),
  );

  // Direct client financial ledger writes remain strictly denied across ALL 10 server-only collections
  const serverOnlyCollections = [
    'payments',
    'expenses',
    'cashBankTransfers',
    'stockMovements',
    'stockBalances',
    'journalEntries',
    'documentSequences',
    'idempotencyKeys',
    'businessAuditLogs',
    'migrationManifests',
  ];
  for (const colName of serverOnlyCollections) {
    await assertFails(
      setDoc(doc(adminADb, colName, `forged_${colName}`), {
        id: `forged_${colName}`,
        organizationId: ORG_1,
        schemaVersion: 1,
        createdAt: serverTimestamp(),
        createdByUid: 'admin-a',
      }),
    );
  }
});

test('Test A2 (Phase 5.11): Admin B creates product -> Admin A sees it; Admin A creates route -> Admin B sees it', async () => {
  const adminADb = testEnv.authenticatedContext('admin-a', {
    email: 'admina@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  // Admin B creates a product in `items`
  await assertSucceeds(
    setDoc(doc(adminBDb, 'items', 'item_from_admin_b'), {
      id: 'item_from_admin_b',
      organizationId: ORG_1,
      schemaVersion: 1,
      kind: 'product',
      name: 'Sunflower Oil 5L',
      sellingPricePaise: 74500,
      purchaseCostPaise: 62000,
      trackStock: true,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin-b',
      updatedByUid: 'admin-b',
    }),
  );

  // Admin A immediately sees Admin B's product via org-scoped paginated Business Suite query
  const itemsForAdminA = await assertSucceeds(
    getDocs(query(collection(adminADb, 'items'), where('organizationId', '==', ORG_1), orderBy(documentId()))),
  );
  assert.equal(itemsForAdminA.docs.some((d) => d.id === 'item_from_admin_b'), true);

  // Admin A creates a new route
  await assertSucceeds(
    setDoc(
      doc(adminADb, 'routes', 'route_from_admin_a'),
      makeRouteDoc('route_from_admin_a', {
        name: 'Mangalore East Beat',
        salesmanUid: 'sales-a',
        createdByUid: 'admin-a',
      }),
    ),
  );

  // Admin B immediately sees Admin A's route via org-scoped route query
  const routesForAdminB = await assertSucceeds(
    getDocs(query(collection(adminBDb, 'routes'), where('organizationId', '==', ORG_1))),
  );
  assert.equal(routesForAdminB.docs.some((d) => d.id === 'route_from_admin_a'), true);
});

test('Test H (Phase 5.11 Workstream A): Verify all 6 removed single-field+__name__ queries and org-scoped compound index queries succeed in Firestore Emulator', async () => {
  // Seed documents for visits, saleEntries, change logs, and server-only ledgers (journalEntries, payments, stockMovements, businessAuditLogs)
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();

    await setDoc(doc(db, 'shops', 'idx_shop_1'), makeShopDoc('idx_shop_1', {
      createdByUid: 'sales-a',
      createdByRole: 'salesman',
      routeId: 'route_sales_a',
      assignedSalesmanUids: ['sales-a'],
    }));
    await setDoc(doc(db, 'visits', 'idx_visit_1'), {
      id: 'idx_visit_1',
      organizationId: ORG_1,
      salesmanUid: 'sales-a',
      salesmanName: 'Salesman A',
      routeId: 'route_sales_a',
      routeDate: '2026-12-31',
      shopId: 'idx_shop_1',
      shopName: 'Shop idx_shop_1',
      status: 'completed',
      startedAt: now,
      endedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'saleEntries', 'idx_sale_1'), {
      id: 'idx_sale_1',
      organizationId: ORG_1,
      salesmanUid: 'sales-a',
      salesmanName: 'Salesman A',
      visitId: 'idx_visit_1',
      routeId: 'route_sales_a',
      routeDate: '2026-12-31',
      shopId: 'idx_shop_1',
      shopName: 'Shop idx_shop_1',
      amount: 1250,
      paymentMode: 'cash',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'shopChangeLogs', 'idx_scl_1'), {
      id: 'idx_scl_1',
      organizationId: ORG_1,
      shopId: 'idx_shop_1',
      shopName: 'Shop idx_shop_1',
      changedByUid: 'admin-a',
      changedByName: 'Admin A',
      changedByRole: 'admin',
      changedAt: now,
      changes: [],
    });
    await setDoc(doc(db, 'saleChangeLogs', 'idx_salecl_1'), {
      id: 'idx_salecl_1',
      organizationId: ORG_1,
      saleId: 'idx_sale_1',
      shopName: 'Shop idx_shop_1',
      changedByUid: 'admin-a',
      changedByName: 'Admin A',
      changedByRole: 'admin',
      changedAt: now,
      changes: [],
    });
    await setDoc(doc(db, 'journalEntries', 'idx_je_1'), {
      id: 'idx_je_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      entryNumber: 'JE-0001',
      entryDate: '2026-12-31',
      reversalOfId: 'idx_je_orig',
      totalDebitPaise: 10000,
      totalCreditPaise: 10000,
      lines: [],
      createdAt: now,
      createdByUid: 'admin-a',
    });
    await setDoc(doc(db, 'salesDocuments', 'idx_sd_1'), {
      id: 'idx_sd_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      docType: 'invoice',
      docNumber: 'INV-0001',
      docDate: '2026-12-31',
      status: 'posted',
      partyId: 'party_1',
      createdAt: now,
      updatedAt: now,
      createdByUid: 'admin-a',
    });
    await setDoc(doc(db, 'payments', 'idx_pay_1'), {
      id: 'idx_pay_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      direction: 'in',
      partyId: 'party_1',
      paymentDate: '2026-12-31',
      amountPaise: 10000,
      createdAt: now,
      createdByUid: 'admin-a',
    });
    await setDoc(doc(db, 'stockMovements', 'idx_sm_1'), {
      id: 'idx_sm_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      itemId: 'item_1',
      warehouseId: 'wh_main',
      movementDate: '2026-12-31',
      qtyDelta: 10,
      createdAt: now,
      createdByUid: 'admin-a',
    });
    await setDoc(doc(db, 'businessAuditLogs', 'idx_bal_1'), {
      id: 'idx_bal_1',
      organizationId: ORG_1,
      schemaVersion: 1,
      entityType: 'sales_invoice',
      createdAt: now,
      createdByUid: 'admin-a',
    });
  });

  const adminADb = testEnv.authenticatedContext('admin-a', {
    email: 'admina@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();
  const salesADb = testEnv.authenticatedContext('sales-a', {
    email: 'sales-a@karavali.invalid', email_verified: true, role: 'salesman', organizationId: ORG_1,
  }).firestore();

  // 1. Verify Removed Index #1 & #3: Admin org-scoped visits & saleEntries paginated by documentId()
  const adminVisitsSnap = await assertSucceeds(
    getDocs(query(collection(adminADb, 'visits'), where('organizationId', '==', ORG_1), orderBy(documentId()))),
  );
  assert.equal(adminVisitsSnap.docs.some((d) => d.id === 'idx_visit_1'), true);

  const adminSalesSnap = await assertSucceeds(
    getDocs(query(collection(adminADb, 'saleEntries'), where('organizationId', '==', ORG_1), orderBy(documentId()))),
  );
  assert.equal(adminSalesSnap.docs.some((d) => d.id === 'idx_sale_1'), true);

  // 2. Verify Active Composite Indexes #1–#5, #7, #9, #11 (Field Ops compound queries)
  const salesOwnShops = await assertSucceeds(
    getDocs(query(collection(salesADb, 'shops'), where('organizationId', '==', ORG_1), where('createdByUid', '==', 'sales-a'))),
  );
  assert.equal(salesOwnShops.docs.some((d) => d.id === 'idx_shop_1'), true);

  const salesAssignedShops = await assertSucceeds(
    getDocs(query(collection(salesADb, 'shops'), where('organizationId', '==', ORG_1), where('assignedSalesmanUids', 'array-contains', 'sales-a'))),
  );
  assert.equal(salesAssignedShops.docs.some((d) => d.id === 'idx_shop_1'), true);

  const salesPrimaryRoutes = await assertSucceeds(
    getDocs(query(collection(salesADb, 'routes'), where('organizationId', '==', ORG_1), where('salesmanUid', '==', 'sales-a'))),
  );
  assert.equal(salesPrimaryRoutes.docs.some((d) => d.id === 'route_sales_a'), true);

  const salesVisitsPaged = await assertSucceeds(
    getDocs(query(collection(salesADb, 'visits'), where('organizationId', '==', ORG_1), where('salesmanUid', '==', 'sales-a'), orderBy(documentId()))),
  );
  assert.equal(salesVisitsPaged.docs.some((d) => d.id === 'idx_visit_1'), true);

  const salesEntriesPaged = await assertSucceeds(
    getDocs(query(collection(salesADb, 'saleEntries'), where('organizationId', '==', ORG_1), where('salesmanUid', '==', 'sales-a'), orderBy(documentId()))),
  );
  assert.equal(salesEntriesPaged.docs.some((d) => d.id === 'idx_sale_1'), true);

  const shopLogsSnap = await assertSucceeds(
    getDocs(query(collection(adminADb, 'shopChangeLogs'), where('organizationId', '==', ORG_1), where('shopId', '==', 'idx_shop_1'))),
  );
  assert.equal(shopLogsSnap.docs.some((d) => d.id === 'idx_scl_1'), true);

  const saleLogsSnap = await assertSucceeds(
    getDocs(query(collection(adminADb, 'saleChangeLogs'), where('organizationId', '==', ORG_1), where('saleId', '==', 'idx_sale_1'))),
  );
  assert.equal(saleLogsSnap.docs.some((d) => d.id === 'idx_salecl_1'), true);

  // 3. Verify Removed Index #2, #4, #5, #6 single-field + __name__ automatic index resolution (rules-disabled probe for legacy/server patterns)
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const vBySalesman = await getDocs(query(collection(db, 'visits'), where('salesmanUid', '==', 'sales-a'), orderBy(documentId())));
    assert.equal(vBySalesman.docs.some((d) => d.id === 'idx_visit_1'), true);

    const sBySalesman = await getDocs(query(collection(db, 'saleEntries'), where('salesmanUid', '==', 'sales-a'), orderBy(documentId())));
    assert.equal(sBySalesman.docs.some((d) => d.id === 'idx_sale_1'), true);

    const jeByDateDesc = await getDocs(query(collection(db, 'journalEntries'), orderBy('entryDate', 'desc'), orderBy(documentId(), 'desc')));
    assert.equal(jeByDateDesc.docs.some((d) => d.id === 'idx_je_1'), true);

    const jeByReversal = await getDocs(query(collection(db, 'journalEntries'), where('reversalOfId', '==', 'idx_je_orig'), orderBy(documentId())));
    assert.equal(jeByReversal.docs.some((d) => d.id === 'idx_je_1'), true);
  });

  // 4. Verify Business Suite org-scoped paginated reads (`where('organizationId','==',ORG_1) + orderBy(documentId())`)
  for (const [colName, expectedId] of [
    ['salesDocuments', 'idx_sd_1'],
    ['payments', 'idx_pay_1'],
    ['stockMovements', 'idx_sm_1'],
    ['journalEntries', 'idx_je_1'],
    ['businessAuditLogs', 'idx_bal_1'],
  ]) {
    const snap = await assertSucceeds(
      getDocs(query(collection(adminADb, colName), where('organizationId', '==', ORG_1), orderBy(documentId()))),
    );
    assert.equal(snap.docs.some((d) => d.id === expectedId), true, `Expected ${colName}/${expectedId}`);
  }
});

test('Phase 5.12 Full Multi-Admin Operational Parity: Admin B creates route, edits Admin A shop/item, and manages Salesman profile -> Admin A sees all updates', async () => {
  const adminADb = testEnv.authenticatedContext('admin-a', {
    email: 'admina@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid', email_verified: true, role: 'admin', organizationId: ORG_1,
  }).firestore();

  // Admin B creates a route -> Admin A reads it via org-scoped query
  await assertSucceeds(
    setDoc(
      doc(adminBDb, 'routes', 'route_created_by_admin_b'),
      makeRouteDoc('route_created_by_admin_b', {
        name: 'Udupi Coastal Beat (Admin B)',
        salesmanUid: 'sales-a',
        createdByUid: 'admin-b',
      }),
    ),
  );
  const routesSeenByA = await assertSucceeds(
    getDocs(query(collection(adminADb, 'routes'), where('organizationId', '==', ORG_1))),
  );
  assert.equal(routesSeenByA.docs.some((d) => d.id === 'route_created_by_admin_b'), true);

  // Admin A creates a product & shop -> Admin B edits both -> Admin A sees updated values
  await assertSucceeds(setDoc(doc(adminADb, 'shops', 'shop_parity_512'), makeShopDoc('shop_parity_512')));
  await assertSucceeds(
    updateDoc(doc(adminBDb, 'shops', 'shop_parity_512'), {
      shopName: 'Parity Edited by Admin B',
      updatedAt: serverTimestamp(),
    }),
  );
  const shopAfterB = await assertSucceeds(getDoc(doc(adminADb, 'shops', 'shop_parity_512')));
  assert.equal(shopAfterB.data()?.shopName, 'Parity Edited by Admin B');

  // Admin B updates Salesman user profile in ORG_1 -> Admin A sees update
  await assertSucceeds(
    updateDoc(doc(adminBDb, 'users', 'sales-a'), {
      phone: '9845099111',
      updatedAt: serverTimestamp(),
    }),
  );
  const salesAfterB = await assertSucceeds(getDoc(doc(adminADb, 'users', 'sales-a')));
  assert.equal(salesAfterB.data()?.phone, '9845099111');
});

test('Test I (Phase 5.12 Salesman Approval Lifecycle): Pending and Rejected Salesmen are blocked from org shops/routes and cannot self-approve', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();
    await setDoc(doc(db, 'users', 'sales-pending'), {
      uid: 'sales-pending',
      email: 'pending@karavali.invalid',
      displayName: 'Pending Salesman',
      phone: '',
      role: 'salesman',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: ORG_1,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'users', 'sales-rejected'), {
      uid: 'sales-rejected',
      email: 'rejected@karavali.invalid',
      displayName: 'Rejected Salesman',
      phone: '',
      role: 'salesman',
      active: false,
      accountStatus: 'rejected',
      rejectionReason: 'Unverified',
      organizationId: ORG_1,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'shops', 'seed_org1_shop'), makeShopDoc('seed_org1_shop'));
  });

  const pendingDb = testEnv.authenticatedContext('sales-pending', {
    email: 'pending@karavali.invalid',
    email_verified: true,
    role: 'salesman',
    organizationId: ORG_1,
  }).firestore();
  const rejectedDb = testEnv.authenticatedContext('sales-rejected', {
    email: 'rejected@karavali.invalid',
    email_verified: true,
    role: 'salesman',
    organizationId: ORG_1,
  }).firestore();
  const adminBDb = testEnv.authenticatedContext('admin-b', {
    email: 'adminb@karavali.invalid',
    email_verified: true,
    role: 'admin',
    organizationId: ORG_1,
  }).firestore();

  // Pending & Rejected salesmen can read own profile ONLY
  await assertSucceeds(getDoc(doc(pendingDb, 'users', 'sales-pending')));
  await assertSucceeds(getDoc(doc(rejectedDb, 'users', 'sales-rejected')));

  // Pending & Rejected salesmen CANNOT read shops, routes, or create shops
  await assertFails(getDoc(doc(pendingDb, 'shops', 'seed_org1_shop')));
  await assertFails(getDocs(query(collection(pendingDb, 'routes'), where('organizationId', '==', ORG_1))));
  await assertFails(getDoc(doc(rejectedDb, 'shops', 'seed_org1_shop')));
  await assertFails(
    setDoc(
      doc(pendingDb, 'shops', 'pending_forged_shop'),
      makeShopDoc('pending_forged_shop', {
        createdByUid: 'sales-pending',
        createdByName: 'Pending Salesman',
        createdByRole: 'salesman',
        routeId: 'route_sales_a',
        assignedSalesmanUids: ['sales-pending'],
      }),
    ),
  );

  // Pending salesman CANNOT approve themselves
  await assertFails(
    updateDoc(doc(pendingDb, 'users', 'sales-pending'), {
      active: true,
      accountStatus: 'active',
      updatedAt: serverTimestamp(),
    }),
  );

  // Admin B approves Pending Salesman -> succeeds cleanly
  await assertSucceeds(
    updateDoc(doc(adminBDb, 'users', 'sales-pending'), {
      active: true,
      accountStatus: 'active',
      approvedByUid: 'admin-b',
      approvedAt: serverTimestamp(),
      updatedByUid: 'admin-b',
      updatedAt: serverTimestamp(),
    }),
  );
});



