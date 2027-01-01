/**
 * Firestore Security Rules Emulator Test Suite for Karavali Field (Phase 1 + Phase 2 + Phase 3)
 *
 * Requires Java (JRE/JDK 11+) and @firebase/rules-unit-testing:
 *   npm i -D @firebase/rules-unit-testing
 *   firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"
 */
import test from 'node:test';
import fs from 'node:fs';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  collection,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-karavali-feild';
const ADMIN_EMAIL = 'admin.test@karavali-field.invalid';
const SMALL_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

function makeShopDoc(overrides = {}) {
  return {
    id: 'shop_one',
    clientId: 'shop_one',
    shopName: 'Sri Lakshmi Mart',
    ownerName: 'Manjunath Gowda',
    organizationId: 'org_karavali_default',
    phone: '9845012345',
    floorUnit: 'Shop 4',
    street: 'ITPL Main Road',
    area: 'Whitefield',
    landmark: 'Near Metro',
    town: 'Bengaluru',
    pinCode: '560066',
    lat: 12.9854,
    lng: 77.7524,
    gpsAccuracyM: 12,
    addressStatus: 'manual',
    photoUrl: 'firestore:shopPhotos/shop_one',
    status: 'active',
    createdByUid: 'salesman_1',
    createdByName: 'Ravi Kumar',
    createdByRole: 'salesman',
    approvedByUid: '',
    rejectionReason: '',
    assignedSalesmanUids: [],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makePhotoDoc(overrides = {}) {
  return {
    organizationId: 'org_karavali_default',
    shopId: 'shop_one',
    ownerUid: 'salesman_1',
    mimeType: 'image/jpeg',
    dataUrl: SMALL_JPEG_DATA_URL,
    sizeBytes: 128,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeRouteDoc(overrides = {}) {
  return {
    id: 'route_east',
    organizationId: 'org_karavali_default',
    name: 'Monday - Whitefield',
    salesmanUid: 'salesman_2',
    salesmanName: 'Suresh Rao',
    shopIds: ['shop_admin_assigned'],
    weekdays: [1, 4],
    repeat: 'weekly',
    startDate: '2026-12-07',
    createdByUid: 'admin_1',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function getIndiaDateString(nowMs = Date.now()) {
  const ist = new Date(nowMs + 19800 * 1000);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ist.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function makeVisitDoc(overrides = {}) {
  return {
    id: 'v_today_aaa11111bbb22222',
    organizationId: 'org_karavali_default',
    routeId: 'route_east',
    routeName: 'Monday - Whitefield',
    routeDate: getIndiaDateString(),
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    shopOwnerName: 'Prakash Hegde',
    shopArea: 'Whitefield',
    shopLat: 12.9854,
    shopLng: 77.7524,
    sequenceNumber: 1,
    salesmanUid: 'salesman_2',
    salesmanName: 'Suresh Rao',
    status: 'open',
    checkInAt: serverTimestamp(),
    checkInLat: 12.9698,
    checkInLng: 77.75,
    checkInAccuracyM: 10,
    checkInDistanceM: 8,
    checkOutAt: null,
    checkOutLat: null,
    checkOutLng: null,
    checkOutAccuracyM: null,
    checkOutDistanceM: null,
    flagged: false,
    flagReasons: [],
    flagReasonText: '',
    skipReason: '',
    noSaleReason: '',
    remark: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

function makeSaleDoc(overrides = {}) {
  return {
    id: 'v_today_aaa11111bbb22222',
    organizationId: 'org_karavali_default',
    visitId: 'v_today_aaa11111bbb22222',
    routeId: 'route_east',
    routeName: 'Monday - Whitefield',
    routeDate: getIndiaDateString(),
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    shopArea: 'Whitefield',
    salesmanUid: 'salesman_2',
    salesmanName: 'Suresh Rao',
    product: 'Sunflower Oil 1L',
    quantity: 4,
    saleAmount: 4000,
    cashAmount: 1500,
    upiAmount: 1500,
    balanceAmount: 1000,
    remark: 'Delivered',
    extraRemark: 'Balance next week',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    ...overrides,
  };
}

let testEnv;

test.before(async () => {
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    throw new Error(
      'FIRESTORE_EMULATOR_HOST is not set. Run via: firebase emulators:exec --only firestore "node --test firestore.rules.test.mjs"',
    );
  }
  const rulesText = fs.readFileSync('firestore.rules', 'utf8');
  if (!rulesText || rulesText.trim().length < 100 || !rulesText.includes("rules_version = '2'")) {
    throw new Error('firestore.rules could not be loaded or appears invalid/empty.');
  }
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules: rulesText,
    },
  });
});

test.after(async () => {
  await testEnv?.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();

    await setDoc(doc(db, 'admins', 'admin_1'), {
      uid: 'admin_1',
      email: ADMIN_EMAIL,
      grantedAt: now,
    });
    await setDoc(doc(db, 'users', 'admin_1'), {
      uid: 'admin_1',
      email: ADMIN_EMAIL,
      displayName: 'Admin Owner',
      phone: '9900011122',
      role: 'admin',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'users', 'pending_1'), {
      uid: 'pending_1',
      email: 'pending@example.com',
      displayName: 'Pending User',
      phone: '',
      role: 'salesman',
      active: false,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'users', 'disabled_1'), {
      uid: 'disabled_1',
      email: 'disabled@example.com',
      displayName: 'Disabled User',
      phone: '',
      role: 'salesman',
      active: false,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'users', 'salesman_1'), {
      uid: 'salesman_1',
      email: 'sales1@example.com',
      displayName: 'Ravi Kumar',
      phone: '9845000001',
      role: 'salesman',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'users', 'salesman_2'), {
      uid: 'salesman_2',
      email: 'sales2@example.com',
      displayName: 'Suresh Rao',
      phone: '9845000002',
      role: 'salesman',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'shops', 'shop_one'), makeShopDoc());
    await setDoc(doc(db, 'shopPhotos', 'shop_one'), makePhotoDoc());

    // Approved shop owned by admin, currently assigned to salesman_2 via route_east
    await setDoc(doc(db, 'shops', 'shop_admin_assigned'), makeShopDoc({
      id: 'shop_admin_assigned',
      clientId: 'shop_admin_assigned',
      shopName: 'Admin Approved Shop',
      createdByUid: 'admin_1',
      createdByName: 'Admin Owner',
      createdByRole: 'admin',
      status: 'approved',
      approvedByUid: 'admin_1',
      photoUrl: 'firestore:shopPhotos/shop_admin_assigned',
      assignedSalesmanUids: ['salesman_2'],
    }));
    await setDoc(doc(db, 'shopPhotos', 'shop_admin_assigned'), makePhotoDoc({
      shopId: 'shop_admin_assigned',
      ownerUid: 'admin_1',
    }));
    await setDoc(doc(db, 'routes', 'route_east'), makeRouteDoc());
  });
});

test('new non-admin user create requires salesman role, active=false, matching email', async () => {
  const newDb = testEnv.authenticatedContext('new_user', {
    email: 'new@example.com',
    email_verified: true,
  }).firestore();

  await assertFails(setDoc(doc(newDb, 'users', 'new_user'), {
    uid: 'new_user',
    email: 'new@example.com',
    displayName: 'New User',
    phone: '',
    role: 'admin',
    active: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));

  await assertFails(setDoc(doc(newDb, 'users', 'new_user'), {
    uid: 'new_user',
    email: 'new@example.com',
    displayName: 'New User',
    phone: '',
    role: 'salesman',
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));

  await assertSucceeds(setDoc(doc(newDb, 'users', 'new_user'), {
    uid: 'new_user',
    email: 'new@example.com',
    displayName: 'New User',
    phone: '',
    role: 'salesman',
    active: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
});

test('pending and disabled users cannot read routes, visits, activeVisits, shops, or shopPhotos', async () => {
  for (const [uid, email] of [
    ['pending_1', 'pending@example.com'],
    ['disabled_1', 'disabled@example.com'],
  ]) {
    const db = testEnv.authenticatedContext(uid, { email, email_verified: true }).firestore();
    await assertFails(getDoc(doc(db, 'shops', 'shop_one')));
    await assertFails(getDoc(doc(db, 'shopPhotos', 'shop_one')));
    await assertFails(getDoc(doc(db, 'routes', 'route_east')));
    await assertFails(getDocs(query(collection(db, 'routes'), where('salesmanUid', '==', uid))));
    await assertFails(getDocs(query(collection(db, 'visits'), where('salesmanUid', '==', uid))));
    await assertFails(getDoc(doc(db, 'activeVisits', uid)));
  }
});

test('salesman can read own shops and shops/photos on currently assigned routes only', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();

  // salesman_2 IS assigned to shop_admin_assigned via route_east
  await assertSucceeds(getDoc(doc(s2Db, 'shops', 'shop_admin_assigned')));
  await assertSucceeds(getDoc(doc(s2Db, 'shopPhotos', 'shop_admin_assigned')));
  await assertSucceeds(getDocs(query(
    collection(s2Db, 'shops'),
    where('organizationId', '==', 'org_karavali_default'),
    where('assignedSalesmanUids', 'array-contains', 'salesman_2'),
  )));
  await assertSucceeds(getDoc(doc(s2Db, 'routes', 'route_east')));

  // salesman_2 CANNOT read salesman_1's unassigned shop or photo
  await assertFails(getDoc(doc(s2Db, 'shops', 'shop_one')));
  await assertFails(getDoc(doc(s2Db, 'shopPhotos', 'shop_one')));

  // salesman_1 CANNOT read route_east or admin shop not assigned to them
  await assertFails(getDoc(doc(s1Db, 'routes', 'route_east')));
  await assertFails(getDoc(doc(s1Db, 'shops', 'shop_admin_assigned')));
  await assertFails(getDoc(doc(s1Db, 'shopPhotos', 'shop_admin_assigned')));

  // salesman_2 CANNOT modify assignedSalesmanUids or edit routes
  await assertFails(updateDoc(doc(s2Db, 'routes', 'route_east'), {
    name: 'Tampered Route',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(deleteDoc(doc(s2Db, 'routes', 'route_east')));
  await assertFails(updateDoc(doc(s2Db, 'shops', 'shop_admin_assigned'), {
    assignedSalesmanUids: ['salesman_1', 'salesman_2'],
    updatedAt: serverTimestamp(),
  }));
});

test('salesman can edit own approved shop and photo (no status change, no others) and log is admin-only', async () => {
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const adminDb = testEnv.authenticatedContext('admin_1', {
    email: ADMIN_EMAIL,
    email_verified: true,
    role: 'admin',
  }).firestore();

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'shops', 'shop_s1_approved'), makeShopDoc({
      id: 'shop_s1_approved',
      clientId: 'shop_s1_approved',
      createdByUid: 'salesman_1',
      status: 'approved',
      approvedByUid: 'admin_1',
      photoUrl: '',
      remarks: '',
    }));
  });

  // Owner CAN add photo and edit details/remarks/location on approved shop
  await assertSucceeds(updateDoc(doc(s1Db, 'shops', 'shop_s1_approved'), {
    remarks: 'Open early at 6:30am',
    lat: 12.986,
    photoUrl: 'firestore:shopPhotos/shop_s1_approved',
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(setDoc(doc(s1Db, 'shopPhotos', 'shop_s1_approved'), makePhotoDoc({
    shopId: 'shop_s1_approved',
    ownerUid: 'salesman_1',
  })));

  // Owner CANNOT change status on approved shop
  await assertFails(updateDoc(doc(s1Db, 'shops', 'shop_s1_approved'), {
    status: 'rejected',
    updatedAt: serverTimestamp(),
  }));

  // Other salesman CANNOT edit salesman_1's shop or photo
  await assertFails(updateDoc(doc(s2Db, 'shops', 'shop_s1_approved'), {
    remarks: 'Tampered',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(s2Db, 'shopPhotos', 'shop_s1_approved'), {
    dataUrl: SMALL_JPEG_DATA_URL,
    sizeBytes: 128,
    updatedAt: serverTimestamp(),
  }));

  // Owner can append shopChangeLogs, cannot read/update/delete; admin can read
  await assertSucceeds(setDoc(doc(s1Db, 'shopChangeLogs', 'slog_001'), {
    id: 'slog_001',
    organizationId: 'org_karavali_default',
    shopId: 'shop_s1_approved',
    shopName: 'Sri Lakshmi Mart',
    changedByUid: 'salesman_1',
    changedByName: 'Ravi Kumar',
    changedByRole: 'salesman',
    changes: [{ field: 'remarks', oldValue: '', newValue: 'Open early at 6:30am' }],
    changedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(s1Db, 'shopChangeLogs', 'slog_001')));
  await assertFails(updateDoc(doc(adminDb, 'shopChangeLogs', 'slog_001'), {
    shopName: 'Edited log',
  }));
  await assertFails(deleteDoc(doc(adminDb, 'shopChangeLogs', 'slog_001')));
  await assertSucceeds(getDoc(doc(adminDb, 'shopChangeLogs', 'slog_001')));
});

test('visits enforce server timestamps, one open visit lock, reasons, and cross-salesman isolation', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();
  const adminDb = testEnv.authenticatedContext('admin_1', {
    email: ADMIN_EMAIL,
    email_verified: true,
    role: 'admin',
  }).firestore();

  const visitId = 'v_20261228_aaa11111bbb22222';
  const secondVisitId = 'v_20261228_ccc33333ddd44444';

  // Fake client timestamp must fail
  const fakeBatch = writeBatch(s2Db);
  fakeBatch.set(doc(s2Db, 'visits', visitId), makeVisitDoc({
    id: visitId,
    checkInAt: Timestamp.fromMillis(Date.now() - 86_400_000),
  }));
  fakeBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    organizationId: 'org_karavali_default',
    salesmanUid: 'salesman_2',
    visitId,
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertFails(fakeBatch.commit());

  // Flagged visit without reason must fail
  const missingFlagReasonBatch = writeBatch(s2Db);
  missingFlagReasonBatch.set(doc(s2Db, 'visits', visitId), makeVisitDoc({
    id: visitId,
    flagged: true,
    flagReasons: ['far_from_shop'],
    flagReasonText: '',
  }));
  missingFlagReasonBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    organizationId: 'org_karavali_default',
    salesmanUid: 'salesman_2',
    visitId,
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertFails(missingFlagReasonBatch.commit());

  // Valid atomic check-in succeeds
  const checkInBatch = writeBatch(s2Db);
  checkInBatch.set(doc(s2Db, 'visits', visitId), makeVisitDoc({ id: visitId }));
  checkInBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    organizationId: 'org_karavali_default',
    salesmanUid: 'salesman_2',
    visitId,
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertSucceeds(checkInBatch.commit());

  // Second concurrent open visit must fail (activeVisits update is false)
  const secondBatch = writeBatch(s2Db);
  secondBatch.set(doc(s2Db, 'visits', secondVisitId), makeVisitDoc({ id: secondVisitId }));
  secondBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    organizationId: 'org_karavali_default',
    salesmanUid: 'salesman_2',
    visitId: secondVisitId,
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertFails(secondBatch.commit());

  // Salesman cannot delete activeVisits lock directly without checking out the visit
  await assertFails(deleteDoc(doc(s2Db, 'activeVisits', 'salesman_2')));

  // Other salesman cannot read or tamper with salesman_2's visit
  await assertFails(getDoc(doc(s1Db, 'visits', visitId)));
  await assertFails(updateDoc(doc(s1Db, 'visits', visitId), {
    remark: 'Tampered',
    updatedAt: serverTimestamp(),
  }));

  // Valid atomic check-out clears lock and records server checkOutAt
  const checkOutBatch = writeBatch(s2Db);
  checkOutBatch.update(doc(s2Db, 'visits', visitId), {
    status: 'no_sale',
    checkOutAt: serverTimestamp(),
    checkOutLat: 12.9698,
    checkOutLng: 77.75,
    checkOutAccuracyM: 11,
    checkOutDistanceM: 10,
    noSaleReason: 'Owner was out',
    remark: 'Will revisit Thursday',
    updatedAt: serverTimestamp(),
  });
  checkOutBatch.delete(doc(s2Db, 'activeVisits', 'salesman_2'));
  await assertSucceeds(checkOutBatch.commit());

  // Salesman cannot modify closed visit
  await assertFails(updateDoc(doc(s2Db, 'visits', visitId), {
    remark: 'Edited after checkout',
    updatedAt: serverTimestamp(),
  }));

  // Admin can read visit and manage routes
  await assertSucceeds(getDoc(doc(adminDb, 'visits', visitId)));
  await assertSucceeds(updateDoc(doc(adminDb, 'routes', 'route_east'), {
    name: 'Monday - Whitefield Updated',
    updatedAt: serverTimestamp(),
  }));
});

test('visits reject wrong IST date and mismatched shop coordinates', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();

  const wrongDateBatch = writeBatch(s2Db);
  wrongDateBatch.set(doc(s2Db, 'visits', 'v_wrong_date_01'), makeVisitDoc({
    id: 'v_wrong_date_01',
    routeDate: '2020-01-01',
  }));
  wrongDateBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    salesmanUid: 'salesman_2',
    visitId: 'v_wrong_date_01',
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertFails(wrongDateBatch.commit());

  const wrongCoordBatch = writeBatch(s2Db);
  wrongCoordBatch.set(doc(s2Db, 'visits', 'v_wrong_coord_01'), makeVisitDoc({
    id: 'v_wrong_coord_01',
    shopLat: 12.1111,
    shopLng: 77.1111,
  }));
  wrongCoordBatch.set(doc(s2Db, 'activeVisits', 'salesman_2'), {
    salesmanUid: 'salesman_2',
    visitId: 'v_wrong_coord_01',
    routeId: 'route_east',
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    startedAt: serverTimestamp(),
  });
  await assertFails(wrongCoordBatch.commit());
});

test('saleEntries enforce balance, no negatives/overpayment, same-day IST edit window, and cross-salesman isolation', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();
  const adminDb = testEnv.authenticatedContext('admin_1', {
    email: ADMIN_EMAIL,
    email_verified: true,
    role: 'admin',
  }).firestore();

  const todayVisitId = 'v_today_aaa11111bbb22222';
  const pastVisitId = 'v_past_aaa11111bbb22222';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'visits', todayVisitId), makeVisitDoc({ id: todayVisitId }));
    await setDoc(doc(db, 'visits', pastVisitId), makeVisitDoc({
      id: pastVisitId,
      routeDate: '2025-01-10',
      status: 'visited',
      checkOutAt: serverTimestamp(),
    }));
    await setDoc(doc(db, 'saleEntries', pastVisitId), makeSaleDoc({
      id: pastVisitId,
      visitId: pastVisitId,
      routeDate: '2025-01-10',
    }));
  });

  // Negative amount denied
  await assertFails(setDoc(doc(s2Db, 'saleEntries', todayVisitId), makeSaleDoc({
    cashAmount: -10,
    balanceAmount: 2510,
  })));

  // Overpayment denied
  await assertFails(setDoc(doc(s2Db, 'saleEntries', todayVisitId), makeSaleDoc({
    saleAmount: 1000,
    cashAmount: 600,
    upiAmount: 500,
    balanceAmount: 0,
  })));

  // Wrong balance denied
  await assertFails(setDoc(doc(s2Db, 'saleEntries', todayVisitId), makeSaleDoc({
    saleAmount: 1000,
    cashAmount: 400,
    upiAmount: 200,
    balanceAmount: 300,
  })));

  // Valid same-day create and update by salesman_2
  await assertSucceeds(setDoc(doc(s2Db, 'saleEntries', todayVisitId), makeSaleDoc()));
  await assertSucceeds(updateDoc(doc(s2Db, 'saleEntries', todayVisitId), {
    upiAmount: 2000,
    balanceAmount: 500,
    updatedAt: serverTimestamp(),
  }));

  // Other salesman cannot read or edit
  await assertFails(getDoc(doc(s1Db, 'saleEntries', todayVisitId)));
  await assertFails(updateDoc(doc(s1Db, 'saleEntries', todayVisitId), {
    remark: 'Tampered',
    updatedAt: serverTimestamp(),
  }));

  // Past-day entry: salesman DENIED, admin ALLOWED
  await assertFails(updateDoc(doc(s2Db, 'saleEntries', pastVisitId), {
    remark: 'Late edit',
    updatedAt: serverTimestamp(),
  }));
  await assertSucceeds(updateDoc(doc(adminDb, 'saleEntries', pastVisitId), {
    remark: 'Admin adjusted',
    updatedAt: serverTimestamp(),
  }));

  // Sale change log: owner can append same-day, cannot read; admin reads
  await assertSucceeds(setDoc(doc(s2Db, 'saleChangeLogs', 'salelog_001'), {
    id: 'salelog_001',
    organizationId: 'org_karavali_default',
    saleId: todayVisitId,
    visitId: todayVisitId,
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    changedByUid: 'salesman_2',
    changedByName: 'Suresh Rao',
    changedByRole: 'salesman',
    changes: [{ field: 'balanceAmount', oldValue: '1000', newValue: '500' }],
    changedAt: serverTimestamp(),
  }));
  await assertFails(getDoc(doc(s2Db, 'saleChangeLogs', 'salelog_001')));
  await assertSucceeds(getDoc(doc(adminDb, 'saleChangeLogs', 'salelog_001')));
});

test('Phase 4: unauthenticated users are denied across all collections', async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthDb, 'users', 'salesman_1')));
  await assertFails(getDoc(doc(unauthDb, 'shops', 'shop_one')));
  await assertFails(getDoc(doc(unauthDb, 'shopPhotos', 'shop_one')));
  await assertFails(getDoc(doc(unauthDb, 'routes', 'route_east')));
  await assertFails(getDoc(doc(unauthDb, 'visits', 'v_any_001')));
  await assertFails(getDoc(doc(unauthDb, 'saleEntries', 'v_any_001')));
  await assertFails(getDoc(doc(unauthDb, 'shopChangeLogs', 'slog_001')));
  await assertFails(getDoc(doc(unauthDb, 'saleChangeLogs', 'salelog_001')));
  await assertFails(setDoc(doc(unauthDb, 'shops', 'shop_anon'), makeShopDoc({ id: 'shop_anon', clientId: 'shop_anon' })));
});

test('Phase 4: saleEntries create is rejected on skipped visits', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const skippedVisitId = 'v_today_skipped_0001';

  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'visits', skippedVisitId), makeVisitDoc({
      id: skippedVisitId,
      status: 'skipped',
      checkInAt: null,
      checkInLat: null,
      checkInLng: null,
      checkInAccuracyM: null,
      checkInDistanceM: null,
      skipReason: 'Shop closed',
    }));
  });

  await assertFails(setDoc(doc(s2Db, 'saleEntries', skippedVisitId), makeSaleDoc({
    id: skippedVisitId,
    visitId: skippedVisitId,
  })));
});

test('Phase 4: salesmen cannot self-promote, flip active flag, forge audit logs, or write invalid shop coordinates', async () => {
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();
  const pendingDb = testEnv.authenticatedContext('pending_1', {
    email: 'pending@example.com',
    email_verified: true,
  }).firestore();

  // Cannot escalate role or flip active flag on update
  await assertFails(updateDoc(doc(s1Db, 'users', 'salesman_1'), {
    role: 'admin',
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(pendingDb, 'users', 'pending_1'), {
    active: true,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(s1Db, 'admins', 'salesman_1'), {
    uid: 'salesman_1',
    email: 'sales1@example.com',
    grantedAt: serverTimestamp(),
  }));

  // Cannot forge changedByRole or changedByUid in shopChangeLogs
  await assertFails(setDoc(doc(s1Db, 'shopChangeLogs', 'slog_forged_role'), {
    id: 'slog_forged_role',
    shopId: 'shop_one',
    shopName: 'Sri Lakshmi Mart',
    changedByUid: 'salesman_1',
    changedByName: 'Ravi Kumar',
    changedByRole: 'admin',
    changes: [{ field: 'remarks', oldValue: '', newValue: 'Forged' }],
    changedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(s1Db, 'shopChangeLogs', 'slog_forged_uid'), {
    id: 'slog_forged_uid',
    shopId: 'shop_one',
    shopName: 'Sri Lakshmi Mart',
    changedByUid: 'admin_1',
    changedByName: 'Admin Owner',
    changedByRole: 'salesman',
    changes: [{ field: 'remarks', oldValue: '', newValue: 'Forged' }],
    changedAt: serverTimestamp(),
  }));

  // Invalid shop coordinates must be rejected
  await assertFails(setDoc(doc(s1Db, 'shops', 'shop_bad_coords'), makeShopDoc({
    id: 'shop_bad_coords',
    clientId: 'shop_bad_coords',
    lat: 99.5,
    lng: 77.75,
    photoUrl: '',
  })));
});

test('Phase 4: IST date helper matches midnight UTC+5:30 boundary', () => {
  // 2026-12-27T18:29:59Z === 2026-12-27 23:59:59 IST
  const beforeMidnightIst = Date.parse('2026-12-27T18:29:59Z');
  // 2026-12-27T18:30:00Z === 2026-12-28 00:00:00 IST
  const atMidnightIst = Date.parse('2026-12-27T18:30:00Z');
  if (getIndiaDateString(beforeMidnightIst) !== '2026-12-27') {
    throw new Error('Expected 2026-12-27 just before IST midnight');
  }
  if (getIndiaDateString(atMidnightIst) !== '2026-12-28') {
    throw new Error('Expected 2026-12-28 at IST midnight');
  }
});

test('Phase 4.1: blocks non-admin admin/user/log listing, route writes, forged ownership, and invalid visit transitions', async () => {
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();

  // Non-admins cannot list admins, users, shopChangeLogs, or saleChangeLogs
  await assertFails(getDocs(collection(s1Db, 'admins')));
  await assertFails(getDocs(collection(s1Db, 'users')));
  await assertFails(getDocs(collection(s1Db, 'shopChangeLogs')));
  await assertFails(getDocs(collection(s1Db, 'saleChangeLogs')));

  // Non-admin cannot create routes
  await assertFails(setDoc(doc(s1Db, 'routes', 'route_unauthorized'), makeRouteDoc({
    id: 'route_unauthorized',
    salesmanUid: 'salesman_1',
    createdByUid: 'salesman_1',
  })));

  // Forged createdByUid on shop creation denied
  await assertFails(setDoc(doc(s1Db, 'shops', 'shop_forged_owner'), makeShopDoc({
    id: 'shop_forged_owner',
    clientId: 'shop_forged_owner',
    createdByUid: 'salesman_2',
    photoUrl: '',
  })));

  // Forged ownerUid on shopPhoto creation denied
  await assertFails(setDoc(doc(s1Db, 'shopPhotos', 'shop_one'), makePhotoDoc({
    shopId: 'shop_one',
    ownerUid: 'salesman_2',
  })));

  // Seed closed/skipped visits and past visit for transition + audit checks
  const closedVisitId = 'v_closed_transition_01';
  const skippedVisitId = 'v_skipped_transition_01';
  const pastVisitId = 'v_past_salelog_01';
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'visits', closedVisitId), makeVisitDoc({
      id: closedVisitId,
      status: 'visited',
      checkOutAt: serverTimestamp(),
      checkOutLat: 12.9698,
      checkOutLng: 77.75,
      checkOutAccuracyM: 10,
      checkOutDistanceM: 8,
    }));
    await setDoc(doc(db, 'visits', skippedVisitId), makeVisitDoc({
      id: skippedVisitId,
      status: 'skipped',
      checkInAt: null,
      checkInLat: null,
      checkInLng: null,
      checkInAccuracyM: null,
      checkInDistanceM: null,
      skipReason: 'Closed',
    }));
    await setDoc(doc(db, 'visits', pastVisitId), makeVisitDoc({
      id: pastVisitId,
      routeDate: '2025-01-10',
      status: 'visited',
      checkOutAt: serverTimestamp(),
    }));
  });

  // Invalid visit transitions: visited -> open and skipped -> visited denied for salesman
  await assertFails(updateDoc(doc(s2Db, 'visits', closedVisitId), {
    status: 'open',
    checkOutAt: null,
    updatedAt: serverTimestamp(),
  }));
  await assertFails(updateDoc(doc(s2Db, 'visits', skippedVisitId), {
    status: 'visited',
    checkOutAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));

  // Valid saleEntry create on visited (not skipped) visit succeeds
  await assertSucceeds(setDoc(doc(s2Db, 'saleEntries', closedVisitId), makeSaleDoc({
    id: closedVisitId,
    visitId: closedVisitId,
  })));

  // Forged saleChangeLog (past day or forged role/uid) denied
  await assertFails(setDoc(doc(s2Db, 'saleChangeLogs', 'salelog_past_denied'), {
    id: 'salelog_past_denied',
    saleId: pastVisitId,
    visitId: pastVisitId,
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    changedByUid: 'salesman_2',
    changedByName: 'Suresh Rao',
    changedByRole: 'salesman',
    changes: [{ field: 'remark', oldValue: '', newValue: 'Late' }],
    changedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(s2Db, 'saleChangeLogs', 'salelog_forged_role'), {
    id: 'salelog_forged_role',
    saleId: closedVisitId,
    visitId: closedVisitId,
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    changedByUid: 'salesman_2',
    changedByName: 'Suresh Rao',
    changedByRole: 'admin',
    changes: [{ field: 'remark', oldValue: '', newValue: 'Role spoof' }],
    changedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(s2Db, 'saleChangeLogs', 'salelog_forged_uid'), {
    id: 'salelog_forged_uid',
    saleId: closedVisitId,
    visitId: closedVisitId,
    shopId: 'shop_admin_assigned',
    shopName: 'Admin Approved Shop',
    changedByUid: 'admin_1',
    changedByName: 'Admin Owner',
    changedByRole: 'salesman',
    changes: [{ field: 'remark', oldValue: '', newValue: 'Uid spoof' }],
    changedAt: serverTimestamp(),
  }));
});

test('Phase 4.1: unauthenticated writes denied across all writable collections', async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(setDoc(doc(unauthDb, 'users', 'anon'), {
    uid: 'anon',
    email: 'anon@example.com',
    displayName: 'Anon',
    phone: '',
    role: 'salesman',
    active: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }));
  await assertFails(setDoc(doc(unauthDb, 'routes', 'r_anon'), makeRouteDoc({ id: 'r_anon' })));
  await assertFails(setDoc(doc(unauthDb, 'visits', 'v_anon'), makeVisitDoc({ id: 'v_anon' })));
  await assertFails(setDoc(doc(unauthDb, 'saleEntries', 'v_anon'), makeSaleDoc({ id: 'v_anon', visitId: 'v_anon' })));
});

// ------------------------------------------------------------------
// Phase 5.1 Business Suite Security Rules Tests
// ------------------------------------------------------------------
const BIZ_COLLECTIONS = [
  'businessSettings', 'parties', 'items', 'warehouses', 'salesDocuments',
  'purchaseDocuments', 'payments', 'expenses', 'cashBankAccounts',
  'cashBankTransfers', 'stockMovements', 'stockBalances', 'accounts',
  'journalEntries', 'documentSequences', 'idempotencyKeys',
  'businessAuditLogs', 'migrationManifests',
];

test('Phase 5.1: unauthenticated, pending, disabled, and salesmen denied across all 18 Business collections', async () => {
  const contexts = [
    testEnv.unauthenticatedContext().firestore(),
    testEnv.authenticatedContext('pending_1', { email: 'pending@example.com', email_verified: true }).firestore(),
    testEnv.authenticatedContext('disabled_1', { email: 'disabled@example.com', email_verified: true }).firestore(),
    testEnv.authenticatedContext('salesman_1', { email: 'sales1@example.com', email_verified: true }).firestore(),
    testEnv.authenticatedContext('salesman_2', { email: 'sales2@example.com', email_verified: true }).firestore(),
  ];

  for (const ctxDb of contexts) {
    for (const col of BIZ_COLLECTIONS) {
      await assertFails(getDoc(doc(ctxDb, col, 'doc_1')));
      await assertFails(getDocs(collection(ctxDb, col)));
      await assertFails(setDoc(doc(ctxDb, col, 'doc_1'), {
        id: 'doc_1',
        schemaVersion: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdByUid: 'salesman_1',
        updatedByUid: 'salesman_1',
      }));
    }
  }
});

test('Phase 5.6: direct client writes to authoritative ledger collections denied for BOTH Admin and Salesman; Admin limited to drafts only', async () => {
  const adminDb = testEnv.authenticatedContext('admin_1', {
    email: ADMIN_EMAIL,
    email_verified: true,
    role: 'admin',
  }).firestore();

  // Direct client writes to ALL authoritative ledger/sequence/audit collections DENIED even for Admin
  const SERVER_ONLY_COLLECTIONS = [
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
  for (const col of SERVER_ONLY_COLLECTIONS) {
    await assertFails(
      setDoc(doc(adminDb, col, 'direct_client_write_1'), {
        id: 'direct_client_write_1',
        schemaVersion: 1,
        createdAt: serverTimestamp(),
        createdByUid: 'admin_1',
      }),
    );
  }

  // Admin client CAN create and edit a quotation/invoice DRAFT (status == 'draft', docNumber == '')
  await assertSucceeds(
    setDoc(doc(adminDb, 'salesDocuments', 'qt_draft_1'), {
      id: 'qt_draft_1',
      schemaVersion: 1,
      docType: 'quotation',
      docNumber: '',
      docDate: '2026-12-29',
      status: 'draft',
      grandTotalPaise: 50000,
      paidPaise: 0,
      balancePaise: 50000,
      lines: [{ itemId: 'i1', qty: 1 }],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin_1',
      updatedByUid: 'admin_1',
    }),
  );
  await assertSucceeds(
    updateDoc(doc(adminDb, 'salesDocuments', 'qt_draft_1'), {
      grandTotalPaise: 60000,
      balancePaise: 60000,
      updatedAt: serverTimestamp(),
      updatedByUid: 'admin_1',
    }),
  );

  // Admin client CANNOT promote a draft directly to 'posted' (must go via trusted server Admin SDK!)
  await assertFails(
    updateDoc(doc(adminDb, 'salesDocuments', 'qt_draft_1'), {
      status: 'posted',
      docNumber: 'KF/26-27/0001',
      updatedAt: serverTimestamp(),
      updatedByUid: 'admin_1',
    }),
  );

  // Admin client CANNOT directly create a 'posted' invoice or credit note
  await assertFails(
    setDoc(doc(adminDb, 'salesDocuments', 'inv_direct_posted'), {
      id: 'inv_direct_posted',
      schemaVersion: 1,
      docType: 'invoice',
      docNumber: 'KF/26-27/0001',
      docDate: '2026-12-29',
      status: 'posted',
      grandTotalPaise: 50000,
      paidPaise: 0,
      balancePaise: 50000,
      lines: [{ itemId: 'i1', qty: 1 }],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin_1',
      updatedByUid: 'admin_1',
    }),
  );
  await assertFails(deleteDoc(doc(adminDb, 'salesDocuments', 'qt_draft_1')));

  // Admin CAN still manage master data (items, warehouses, parties, cashBankAccounts)
  await assertSucceeds(
    setDoc(doc(adminDb, 'items', 'item_master_1'), {
      id: 'item_master_1',
      schemaVersion: 1,
      kind: 'product',
      name: 'Sunflower Oil 1L',
      sellingPricePaise: 15000,
      purchaseCostPaise: 12000,
      trackStock: true,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdByUid: 'admin_1',
      updatedByUid: 'admin_1',
    }),
  );
});

test('Phase 5.5: Salesman can create minimal active shop on own permitted route, cannot attach to another salesman route', async () => {
  const s2Db = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
  }).firestore();
  const s1Db = testEnv.authenticatedContext('salesman_1', {
    email: 'sales1@example.com',
    email_verified: true,
  }).firestore();

  const minimalShopOnOwnRoute = {
    id: 'shop_p55_own_route_1',
    organizationId: 'org_karavali_default',
    clientId: 'shop_p55_own_route_1',
    shopName: 'Kolar Milk & Kirana',
    ownerName: '',
    phone: '',
    floorUnit: '',
    street: '',
    area: 'Whitefield',
    landmark: '',
    town: 'Bengaluru',
    pinCode: '',
    lat: 12.9712,
    lng: 77.7511,
    gpsAccuracyM: 12,
    addressStatus: 'manual',
    photoUrl: '',
    remarks: '',
    routeId: 'route_east',
    status: 'active',
    createdByUid: 'salesman_2',
    createdByName: 'Suresh Rao',
    createdByRole: 'salesman',
    approvedByUid: '',
    rejectionReason: '',
    assignedSalesmanUids: ['salesman_2'],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  // Salesman 2 creates minimal active shop on their own route (route_east) + appends stop
  const ownBatch = writeBatch(s2Db);
  ownBatch.set(doc(s2Db, 'shops', 'shop_p55_own_route_1'), minimalShopOnOwnRoute);
  ownBatch.update(doc(s2Db, 'routes', 'route_east'), {
    shopIds: ['shop_admin_assigned', 'shop_p55_own_route_1'],
    updatedAt: serverTimestamp(),
  });
  await assertSucceeds(ownBatch.commit());

  // Salesman 1 CANNOT create an active shop on salesman_2's route_east
  await assertFails(
    setDoc(doc(s1Db, 'shops', 'shop_p55_forged_1'), {
      ...minimalShopOnOwnRoute,
      id: 'shop_p55_forged_1',
      clientId: 'shop_p55_forged_1',
      createdByUid: 'salesman_1',
      approvedByUid: 'salesman_1',
      assignedSalesmanUids: ['salesman_1'],
    }),
  );

  // Salesman 2 CANNOT remove existing shops or rename their route
  await assertFails(
    updateDoc(doc(s2Db, 'routes', 'route_east'), {
      name: 'Hijacked Route',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(s2Db, 'routes', 'route_east'), {
      shopIds: ['shop_p55_own_route_1'],
      updatedAt: serverTimestamp(),
    }),
  );
});

test('Phase 5.7 Security Matrix: strict isAdmin() AND policy (claim + admins/{uid} + active admin users/{uid}) fails closed on stale claims, missing directory, inactive admins, and conflicts', async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();

    // Seed a business item to test Admin read boundary
    await setDoc(doc(db, 'items', 'item_sec_check'), {
      id: 'item_sec_check',
      schemaVersion: 1,
      kind: 'product',
      name: 'Security Check Item',
      sellingPricePaise: 10000,
      purchaseCostPaise: 8000,
      trackStock: true,
      active: true,
      createdAt: now,
      updatedAt: now,
      createdByUid: 'admin_1',
      updatedByUid: 'admin_1',
    });

    // Case 2 fixture: user with users/{uid}.role='admin' active=true, token claim role='admin', but NO admins/{uid} doc
    await setDoc(doc(db, 'users', 'admin_no_dir'), {
      uid: 'admin_no_dir',
      email: 'admin-nodir@karavali-field.invalid',
      displayName: 'Admin Missing Dir',
      phone: '',
      role: 'admin',
      active: true,
      createdAt: now,
      updatedAt: now,
    });

    // Case 3 fixture: admins/{uid} + active admin user doc, tested WITHOUT role='admin' claim
    await setDoc(doc(db, 'admins', 'admin_no_claim'), {
      uid: 'admin_no_claim',
      email: 'admin-noclaim@karavali-field.invalid',
      grantedAt: now,
    });
    await setDoc(doc(db, 'users', 'admin_no_claim'), {
      uid: 'admin_no_claim',
      email: 'admin-noclaim@karavali-field.invalid',
      displayName: 'Admin Missing Claim',
      phone: '',
      role: 'admin',
      active: true,
      createdAt: now,
      updatedAt: now,
    });

    // Case 4 fixture: disabled/inactive Admin (active: false) even WITH admins/{uid} + admin claim
    await setDoc(doc(db, 'admins', 'admin_inactive'), {
      uid: 'admin_inactive',
      email: 'admin-inactive@karavali-field.invalid',
      grantedAt: now,
    });
    await setDoc(doc(db, 'users', 'admin_inactive'), {
      uid: 'admin_inactive',
      email: 'admin-inactive@karavali-field.invalid',
      displayName: 'Inactive Admin',
      phone: '',
      role: 'admin',
      active: false,
      createdAt: now,
      updatedAt: now,
    });

    // Case 5 fixture: role conflict (admins/{uid} exists, but users/{uid}.role == 'salesman')
    await setDoc(doc(db, 'admins', 'admin_conflict'), {
      uid: 'admin_conflict',
      email: 'admin-conflict@karavali-field.invalid',
      grantedAt: now,
    });
    await setDoc(doc(db, 'users', 'admin_conflict'), {
      uid: 'admin_conflict',
      email: 'admin-conflict@karavali-field.invalid',
      displayName: 'Conflicted User',
      phone: '',
      role: 'salesman',
      active: true,
      createdAt: now,
      updatedAt: now,
    });

    // Case 6 fixture: revoked/demoted Admin (admins/{uid} deleted, users/{uid}.role == 'salesman', stale token role == 'admin')
    await setDoc(doc(db, 'users', 'admin_demoted'), {
      uid: 'admin_demoted',
      email: 'admin-demoted@karavali-field.invalid',
      displayName: 'Demoted Admin',
      phone: '',
      role: 'salesman',
      active: true,
      createdAt: now,
      updatedAt: now,
    });
  });

  // 1. Valid Admin (claim + admins/{uid} + active admin users/{uid}) -> ALLOW
  const validAdminDb = testEnv.authenticatedContext('admin_1', {
    email: ADMIN_EMAIL,
    email_verified: true,
    role: 'admin',
  }).firestore();
  await assertSucceeds(getDoc(doc(validAdminDb, 'items', 'item_sec_check')));
  await assertSucceeds(getDoc(doc(validAdminDb, 'shops', 'shop_one')));

  // 2. Admin claim WITHOUT admins/{uid} directory record -> DENY (even on Field shops!)
  const noDirDb = testEnv.authenticatedContext('admin_no_dir', {
    email: 'admin-nodir@karavali-field.invalid',
    email_verified: true,
    role: 'admin',
  }).firestore();
  await assertFails(getDoc(doc(noDirDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(noDirDb, 'shops', 'shop_one')));

  // 3. admins/{uid} directory record WITHOUT valid role='admin' claim -> DENY
  const noClaimDb = testEnv.authenticatedContext('admin_no_claim', {
    email: 'admin-noclaim@karavali-field.invalid',
    email_verified: true,
  }).firestore();
  await assertFails(getDoc(doc(noClaimDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(noClaimDb, 'shops', 'shop_one')));

  // 4. Disabled / inactive Admin (active: false) -> DENY everywhere
  const inactiveAdminDb = testEnv.authenticatedContext('admin_inactive', {
    email: 'admin-inactive@karavali-field.invalid',
    email_verified: true,
    role: 'admin',
  }).firestore();
  await assertFails(getDoc(doc(inactiveAdminDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(inactiveAdminDb, 'shops', 'shop_one')));

  // 5. Role conflict (admins/{uid} + users/{uid}.role=='salesman') -> DENY with either claim
  const conflictAsAdminDb = testEnv.authenticatedContext('admin_conflict', {
    email: 'admin-conflict@karavali-field.invalid',
    email_verified: true,
    role: 'admin',
  }).firestore();
  const conflictAsSalesmanDb = testEnv.authenticatedContext('admin_conflict', {
    email: 'admin-conflict@karavali-field.invalid',
    email_verified: true,
    role: 'salesman',
  }).firestore();
  await assertFails(getDoc(doc(conflictAsAdminDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(conflictAsSalesmanDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(conflictAsSalesmanDb, 'shops', 'shop_one')));

  // 6. Revoked / demoted Admin with stale role='admin' claim -> DENY on both Admin and Field collections
  const demotedDb = testEnv.authenticatedContext('admin_demoted', {
    email: 'admin-demoted@karavali-field.invalid',
    email_verified: true,
    role: 'admin',
  }).firestore();
  await assertFails(getDoc(doc(demotedDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(demotedDb, 'shops', 'shop_one')));

  // 7. Normal active Salesman -> DENY Admin business collection, ALLOW own assigned Field shop
  const salesmanDb = testEnv.authenticatedContext('salesman_2', {
    email: 'sales2@example.com',
    email_verified: true,
    role: 'salesman',
  }).firestore();
  await assertFails(getDoc(doc(salesmanDb, 'items', 'item_sec_check')));
  await assertSucceeds(getDoc(doc(salesmanDb, 'shops', 'shop_admin_assigned')));

  // 8. Unauthenticated user -> DENY everywhere
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(getDoc(doc(unauthDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(unauthDb, 'shops', 'shop_admin_assigned')));

  // 9. Bootstrap admin email (verified, no custom claim yet) -> ALLOW admin read & self-bootstrap
  const bootstrapAdminDb = testEnv.authenticatedContext('bootstrap_owner_uid', {
    email: 'suhaid.dev@gmail.com',
    email_verified: true,
  }).firestore();
  await assertSucceeds(getDoc(doc(bootstrapAdminDb, 'items', 'item_sec_check')));
  await assertSucceeds(getDoc(doc(bootstrapAdminDb, 'shops', 'shop_one')));
  await assertSucceeds(
    setDoc(doc(bootstrapAdminDb, 'users', 'bootstrap_owner_uid'), {
      uid: 'bootstrap_owner_uid',
      email: 'suhaid.dev@gmail.com',
      displayName: 'Suhaid',
      phone: '',
      role: 'admin',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  await assertSucceeds(
    setDoc(doc(bootstrapAdminDb, 'admins', 'bootstrap_owner_uid'), {
      uid: 'bootstrap_owner_uid',
      email: 'suhaid.dev@gmail.com',
      grantedAt: serverTimestamp(),
    }),
  );

  // 10. Unverified token claiming bootstrap admin email -> DENY everywhere
  const unverifiedBootstrapDb = testEnv.authenticatedContext('unverified_owner_uid', {
    email: 'suhaid.dev@gmail.com',
    email_verified: false,
  }).firestore();
  await assertFails(getDoc(doc(unverifiedBootstrapDb, 'items', 'item_sec_check')));
  await assertFails(getDoc(doc(unverifiedBootstrapDb, 'shops', 'shop_one')));
});

test('Phase 5.12.1: unassigned pending registration, legacy Phase 5.10 fallback, self-escalation denial, pending data isolation, and multi-Admin org visibility', async () => {
  // 1. Brand-new verified Google user creates own unassigned pending profile (Phase 5.12.1 schema) -> ALLOW
  const newUserDb = testEnv.authenticatedContext('google_pending_new_1', {
    email: 'delight.test@karavali-field.invalid',
    email_verified: true,
  }).firestore();
  await assertSucceeds(
    setDoc(doc(newUserDb, 'users', 'google_pending_new_1'), {
      uid: 'google_pending_new_1',
      email: 'delight.test@karavali-field.invalid',
      displayName: 'Delight New User',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      authProvider: 'google.com',
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // 2. Brand-new verified Google user creates legacy Phase 5.10 minimal profile (salesman, active: false, no accountStatus) -> ALLOW
  const legacyUserDb = testEnv.authenticatedContext('google_pending_legacy_1', {
    email: 'legacy.pending@karavali-field.invalid',
    email_verified: true,
  }).firestore();
  await assertSucceeds(
    setDoc(doc(legacyUserDb, 'users', 'google_pending_legacy_1'), {
      uid: 'google_pending_legacy_1',
      email: 'legacy.pending@karavali-field.invalid',
      displayName: 'Legacy Pending User',
      phone: '',
      role: 'salesman',
      active: false,
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // 3. Self-registration attack vectors MUST ALL FAIL
  const attackerDb = testEnv.authenticatedContext('attacker_pending_1', {
    email: 'attacker@karavali-field.invalid',
    email_verified: true,
  }).firestore();
  // 3a. Cannot create another UID's profile
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'some_other_uid'), {
      uid: 'some_other_uid',
      email: 'attacker@karavali-field.invalid',
      displayName: 'Spoof UID',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  // 3b. Cannot self-create with role: 'admin'
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'attacker_pending_1'), {
      uid: 'attacker_pending_1',
      email: 'attacker@karavali-field.invalid',
      displayName: 'Fake Admin',
      phone: '',
      role: 'admin',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  // 3c. Cannot self-create with active: true (even as role: 'pending' or 'salesman')
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'attacker_pending_1'), {
      uid: 'attacker_pending_1',
      email: 'attacker@karavali-field.invalid',
      displayName: 'Self Active Pending',
      phone: '',
      role: 'pending',
      active: true,
      accountStatus: 'active',
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  // 3d. Cannot self-create with mismatched email, forged orgId, or forged approvedByUid
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'attacker_pending_1'), {
      uid: 'attacker_pending_1',
      email: 'other@karavali-field.invalid',
      displayName: 'Email Mismatch',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'attacker_pending_1'), {
      uid: 'attacker_pending_1',
      email: 'attacker@karavali-field.invalid',
      displayName: 'Org Spoof',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_other_distributor',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    setDoc(doc(attackerDb, 'users', 'attacker_pending_1'), {
      uid: 'attacker_pending_1',
      email: 'attacker@karavali-field.invalid',
      displayName: 'Forged Approval',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      approvedByUid: 'admin_1',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  // 3e. Unverified email CANNOT self-create
  const unverifiedDb = testEnv.authenticatedContext('unverified_pending_1', {
    email: 'unverified@karavali-field.invalid',
    email_verified: false,
  }).firestore();
  await assertFails(
    setDoc(doc(unverifiedDb, 'users', 'unverified_pending_1'), {
      uid: 'unverified_pending_1',
      email: 'unverified@karavali-field.invalid',
      displayName: 'Unverified',
      phone: '',
      role: 'pending',
      active: false,
      accountStatus: 'pending_approval',
      organizationId: 'org_karavali_default',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );

  // 4. Owner self-update: displayName/phone/lastLoginAt ALLOWED; role/active/accountStatus/organizationId DENIED
  await assertSucceeds(
    updateDoc(doc(newUserDb, 'users', 'google_pending_new_1'), {
      displayName: 'Delight Updated',
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(newUserDb, 'users', 'google_pending_new_1'), {
      role: 'salesman',
      active: true,
      accountStatus: 'active',
      updatedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(newUserDb, 'users', 'google_pending_new_1'), {
      organizationId: 'org_other_distributor',
      updatedAt: serverTimestamp(),
    }),
  );

  // 5. Pending user has ZERO access to any operational/field/business collection or team user list
  await assertFails(getDoc(doc(newUserDb, 'shops', 'shop_one')));
  await assertFails(getDocs(collection(newUserDb, 'shops')));
  await assertFails(getDocs(collection(newUserDb, 'routes')));
  await assertFails(getDocs(collection(newUserDb, 'visits')));
  await assertFails(getDocs(collection(newUserDb, 'saleEntries')));
  await assertFails(getDoc(doc(newUserDb, 'items', 'item_sec_check')));
  await assertFails(getDocs(collection(newUserDb, 'salesDocuments')));
  await assertFails(getDocs(collection(newUserDb, 'users')));

  // 6. Multi-Admin same-org visibility: Admin 2 can read both new pending profiles, Admin 1, and approve pending -> salesman
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const now = serverTimestamp();
    await setDoc(doc(db, 'users', 'admin_second_org1'), {
      uid: 'admin_second_org1',
      email: 'admin2@karavali-field.invalid',
      displayName: 'Second Admin',
      phone: '',
      role: 'admin',
      active: true,
      accountStatus: 'active',
      organizationId: 'org_karavali_default',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin_second_org1'), {
      uid: 'admin_second_org1',
      email: 'admin2@karavali-field.invalid',
      organizationId: 'org_karavali_default',
      active: true,
      grantedAt: now,
    });
    await setDoc(doc(db, 'users', 'admin_other_org'), {
      uid: 'admin_other_org',
      email: 'admin@other-org.invalid',
      displayName: 'Other Org Admin',
      phone: '',
      role: 'admin',
      active: true,
      accountStatus: 'active',
      organizationId: 'org_other_distributor',
      createdAt: now,
      updatedAt: now,
    });
    await setDoc(doc(db, 'admins', 'admin_other_org'), {
      uid: 'admin_other_org',
      email: 'admin@other-org.invalid',
      organizationId: 'org_other_distributor',
      active: true,
      grantedAt: now,
    });
  });

  const admin2Db = testEnv.authenticatedContext('admin_second_org1', {
    email: 'admin2@karavali-field.invalid',
    email_verified: true,
    role: 'admin',
    organizationId: 'org_karavali_default',
  }).firestore();
  await assertSucceeds(getDoc(doc(admin2Db, 'users', 'google_pending_new_1')));
  await assertSucceeds(getDoc(doc(admin2Db, 'users', 'google_pending_legacy_1')));
  // Admin 2 cannot set role: 'pending' with active: true (enforced by isValidUserProfile invariant)
  await assertFails(
    updateDoc(doc(admin2Db, 'users', 'google_pending_new_1'), {
      role: 'pending',
      active: true,
      updatedAt: serverTimestamp(),
    }),
  );
  // Admin 2 CAN assign pending user to active Field Salesman
  await assertSucceeds(
    updateDoc(doc(admin2Db, 'users', 'google_pending_new_1'), {
      role: 'salesman',
      active: true,
      accountStatus: 'active',
      approvedByUid: 'admin_second_org1',
      approvedAt: serverTimestamp(),
      updatedByUid: 'admin_second_org1',
      updatedAt: serverTimestamp(),
    }),
  );

  // Cross-org Admin DENIED reading or modifying org_karavali_default pending user
  const otherOrgAdminDb = testEnv.authenticatedContext('admin_other_org', {
    email: 'admin@other-org.invalid',
    email_verified: true,
    role: 'admin',
    organizationId: 'org_other_distributor',
  }).firestore();
  await assertFails(getDoc(doc(otherOrgAdminDb, 'users', 'google_pending_new_1')));
  await assertFails(getDoc(doc(otherOrgAdminDb, 'users', 'google_pending_legacy_1')));
});




