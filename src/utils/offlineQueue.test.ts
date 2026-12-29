import { beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Shop } from '../types';
import {
  acquireSyncLock,
  BASE_RETRY_DELAY_MS,
  clearSyncedForUserOnLogout,
  computeBackoffMs,
  enqueueOperation,
  getOperationsForUser,
  getReadyOperations,
  hasVersionConflict,
  loadOfflineOperations,
  makeIdempotencyKey,
  markAllFailedForRetry,
  markOperationRetryNow,
  MAX_AUTO_RETRIES,
  MAX_RETRY_DELAY_MS,
  OFFLINE_OPS_KEY,
  OFFLINE_QUEUE_KEY,
  releaseSyncLock,
  saveStoredJsonSafe,
  summarizeQueueForUser,
  SYNC_LOCK_STALE_MS,
  updateOperationState,
  type ShopUpsertPayload,
} from './offlineQueue';

class MemoryStorage {
  private map = new Map<string, string>();
  throwQuota = false;

  get length(): number {
    return this.map.size;
  }

  clear(): void {
    this.map.clear();
  }

  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  setItem(key: string, value: string): void {
    if (this.throwQuota) {
      const err = new Error('Quota exceeded');
      err.name = 'QuotaExceededError';
      throw err;
    }
    this.map.set(key, String(value));
  }

  removeItem(key: string): void {
    this.map.delete(key);
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
}

let storage: MemoryStorage;

function installMockLocalStorage() {
  storage = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    value: storage,
    writable: true,
    configurable: true,
  });
}

function makeShop(overrides: Partial<Shop> = {}): Shop {
  return {
    id: 'shop_1',
    clientId: 'client_1',
    shopName: 'Kaveri Stores',
    ownerName: 'Mahesh',
    phone: '9845001122',
    floorUnit: '',
    street: '100 Feet Road',
    area: 'Indiranagar',
    landmark: 'CMH Signal',
    town: 'Bengaluru',
    pinCode: '560038',
    lat: 12.9784,
    lng: 77.6408,
    gpsAccuracyM: 12,
    addressStatus: 'manual',
    photoUrl: '',
    remarks: '',
    status: 'pending_approval',
    createdByUid: 'user_a',
    createdByName: 'Arjun',
    createdByRole: 'salesman',
    approvedByUid: '',
    rejectionReason: '',
    createdAtMs: 1000,
    updatedAtMs: 1000,
    ...overrides,
  };
}

describe('offlineQueue v2', () => {
  beforeEach(() => {
    installMockLocalStorage();
  });

  it('migrates legacy v1 beatadda_offline_shops_v1 queue into v2 schema', () => {
    const legacyShop = makeShop({ clientId: 'leg_1', createdByUid: 'salesman_1' });
    storage.setItem(
      OFFLINE_QUEUE_KEY,
      JSON.stringify([
        {
          clientId: 'leg_1',
          shop: legacyShop,
          localPhotoDataUrl: 'data:image/jpeg;base64,abc',
          queuedAtMs: 5000,
        },
      ]),
    );

    const ops = loadOfflineOperations();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].type, 'shop_upsert');
    assert.equal(ops[0].ownerUid, 'salesman_1');
    assert.equal(ops[0].targetId, 'leg_1');
    assert.equal(ops[0].schemaVersion, 2);
    assert.equal(ops[0].state, 'pending');
    assert.equal(storage.getItem(OFFLINE_QUEUE_KEY), null);
    assert.ok(storage.getItem(OFFLINE_OPS_KEY));
  });

  it('deduplicates repeated saves strictly by idempotencyKey and ownerUid', () => {
    const key = makeIdempotencyKey('shop_upsert', 'user_a', 'client_1');
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_1',
      idempotencyKey: key,
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 'client_1',
      payload: { clientId: 'client_1', shop: makeShop({ shopName: 'First Name' }), isEdit: false },
      nowMs: 1000,
    });
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_2',
      idempotencyKey: key,
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 'client_1',
      payload: { clientId: 'client_1', shop: makeShop({ shopName: 'Updated Name' }), isEdit: true },
      nowMs: 2000,
    });

    const ops = loadOfflineOperations();
    assert.equal(ops.length, 1);
    assert.equal(ops[0].opId, 'op_1');
    assert.equal((ops[0].payload as ShopUpsertPayload).shop.shopName, 'Updated Name');
    assert.equal(ops[0].createdAtMs, 1000);
    assert.equal(ops[0].updatedAtMs, 2000);
  });

  it('enforces strict ownerUid isolation on shared devices', () => {
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_a',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_a', 'c1'),
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 'c1',
      payload: { clientId: 'c1', shop: makeShop({ createdByUid: 'user_a' }), isEdit: false },
    });
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_b',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_b', 'c1'),
      ownerUid: 'user_b',
      type: 'shop_upsert',
      targetId: 'c1',
      payload: { clientId: 'c1', shop: makeShop({ createdByUid: 'user_b' }), isEdit: false },
    });

    assert.equal(getOperationsForUser('user_a').length, 1);
    assert.equal(getOperationsForUser('user_b').length, 1);
    assert.equal(getOperationsForUser('user_c').length, 0);
    assert.equal(summarizeQueueForUser('user_a').pending, 1);
    assert.equal(getReadyOperations('user_b').length, 1);
    assert.equal(getReadyOperations('user_b')[0].ownerUid, 'user_b');
  });

  it('computes capped exponential backoff delays', () => {
    assert.equal(computeBackoffMs(0), BASE_RETRY_DELAY_MS);
    assert.equal(computeBackoffMs(1), BASE_RETRY_DELAY_MS * 2);
    assert.equal(computeBackoffMs(2), BASE_RETRY_DELAY_MS * 4);
    assert.equal(computeBackoffMs(20), MAX_RETRY_DELAY_MS);
  });

  it('retains failed ops, stops auto-retry at MAX_AUTO_RETRIES, and allows manual retry', () => {
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_fail',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_a', 'c_fail'),
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 'c_fail',
      payload: { clientId: 'c_fail', shop: makeShop(), isEdit: false },
      nowMs: 1000,
    });

    updateOperationState('op_fail', {
      state: 'failed',
      retryCount: MAX_AUTO_RETRIES,
      nextRetryAtMs: 0,
      lastError: 'permission-denied',
    });
    assert.equal(getReadyOperations('user_a', 999999).length, 0);
    assert.equal(summarizeQueueForUser('user_a').failed, 1);

    markOperationRetryNow('op_fail');
    assert.equal(getReadyOperations('user_a', 999999).length, 1);
    assert.equal(summarizeQueueForUser('user_a').pending, 1);

    updateOperationState('op_fail', {
      state: 'requires_attention',
      conflictReason: 'Server copy is newer',
    });
    assert.equal(summarizeQueueForUser('user_a').requiresAttention, 1);
    markAllFailedForRetry('user_a');
    assert.equal(summarizeQueueForUser('user_a').pending, 1);
  });

  it('acquires, blocks concurrent tabs, expires stale locks, and releases sync mutex', () => {
    assert.equal(acquireSyncLock('tab_1', 1000), true);
    assert.equal(acquireSyncLock('tab_2', 5000), false);
    // Same holder can renew
    assert.equal(acquireSyncLock('tab_1', 6000), true);
    // Another holder can take over once stale
    assert.equal(acquireSyncLock('tab_2', 6000 + SYNC_LOCK_STALE_MS + 1), true);
    // Original tab cannot release tab_2's lock
    releaseSyncLock('tab_1');
    assert.equal(acquireSyncLock('tab_3', 6000 + SYNC_LOCK_STALE_MS + 100), false);
    // Correct holder releases cleanly
    releaseSyncLock('tab_2');
    assert.equal(acquireSyncLock('tab_3', 6000 + SYNC_LOCK_STALE_MS + 200), true);
  });

  it('detects version conflicts when server updatedAt is meaningfully newer', () => {
    assert.equal(hasVersionConflict(null, 1000), false);
    assert.equal(hasVersionConflict(1000, null), false);
    assert.equal(hasVersionConflict(1500, 1000), false);
    assert.equal(hasVersionConflict(2500, 1000), true);
  });

  it('reports localStorage quota errors cleanly without throwing', () => {
    storage.throwQuota = true;
    const res = saveStoredJsonSafe('test_key', { large: 'payload' });
    assert.equal(res.ok, false);
    assert.equal(res.quotaExceeded, true);
    assert.ok(res.error && res.error.toLowerCase().includes('storage is full'));
  });

  it('clears synced items on logout while preserving unsynced items tagged with ownerUid', () => {
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_synced',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_a', 's1'),
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 's1',
      payload: { clientId: 's1', shop: makeShop(), isEdit: false },
    });
    updateOperationState('op_synced', { state: 'synced' });

    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_unsynced',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_a', 's2'),
      ownerUid: 'user_a',
      type: 'shop_upsert',
      targetId: 's2',
      payload: { clientId: 's2', shop: makeShop({ clientId: 's2' }), isEdit: false },
    });
    enqueueOperation<ShopUpsertPayload>({
      opId: 'op_other_synced',
      idempotencyKey: makeIdempotencyKey('shop_upsert', 'user_b', 's3'),
      ownerUid: 'user_b',
      type: 'shop_upsert',
      targetId: 's3',
      payload: { clientId: 's3', shop: makeShop({ clientId: 's3', createdByUid: 'user_b' }), isEdit: false },
    });
    updateOperationState('op_other_synced', { state: 'synced' });

    acquireSyncLock('tab_1', 1000);
    clearSyncedForUserOnLogout('user_a');

    const remaining = loadOfflineOperations();
    assert.equal(remaining.some((o) => o.opId === 'op_synced'), false);
    assert.equal(remaining.some((o) => o.opId === 'op_unsynced'), true);
    assert.equal(remaining.some((o) => o.opId === 'op_other_synced'), true);
    // Lock cleared on logout
    assert.equal(acquireSyncLock('tab_2', 1100), true);
  });
});
