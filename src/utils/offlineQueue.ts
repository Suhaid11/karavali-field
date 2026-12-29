import type { RoutePlan, SaleEntryDraft, Shop, VisitFlagReason, VisitRecord } from '../types';

const OFFLINE_QUEUE_KEY = 'beatadda_offline_shops_v1';
const LEGACY_OFFLINE_QUEUE_KEY = 'karavali_offline_shops_v1';
const OFFLINE_OPS_KEY = 'beatadda_offline_ops_v2';
const SYNC_LOCK_KEY = 'beatadda_sync_lock_v1';
const LAST_SYNC_KEY = 'beatadda_last_sync_ms_v1';

const PREVIEW_SHOPS_KEY = 'beatadda_preview_shops_v1';
const PREVIEW_USERS_KEY = 'beatadda_preview_users_v1';
const PREVIEW_ROUTES_KEY = 'beatadda_preview_routes_v1';
const PREVIEW_VISITS_KEY = 'beatadda_preview_visits_v1';
const PREVIEW_ACTIVE_VISITS_KEY = 'beatadda_preview_active_visits_v1';
const PREVIEW_SALES_KEY = 'beatadda_preview_sales_v1';
const PREVIEW_SHOP_LOGS_KEY = 'beatadda_preview_shop_logs_v1';
const PREVIEW_SALE_LOGS_KEY = 'beatadda_preview_sale_logs_v1';
const LANG_KEY = 'beatadda_lang_v1';
const LEGACY_LANG_KEY = 'karavali_lang_v1';

export const OFFLINE_QUEUE_SCHEMA_VERSION = 2;
export const SYNC_LOCK_STALE_MS = 30_000;
export const BASE_RETRY_DELAY_MS = 5_000;
export const MAX_RETRY_DELAY_MS = 5 * 60_000;
export const MAX_AUTO_RETRIES = 5;

export type QueuedOpType = 'shop_upsert' | 'visit_action' | 'sale_upsert';
export type QueuedOpState = 'pending' | 'syncing' | 'synced' | 'failed' | 'requires_attention';

export interface ShopUpsertPayload {
  clientId: string;
  shop: Shop;
  isEdit: boolean;
  localPhotoDataUrl?: string;
}

export interface VisitActionPayload {
  mode: 'checkin' | 'checkout' | 'skip';
  route: Pick<RoutePlan, 'id' | 'name' | 'salesmanUid' | 'salesmanName'>;
  shop: Pick<Shop, 'id' | 'shopName' | 'ownerName' | 'area' | 'town' | 'lat' | 'lng'>;
  sequenceNumber: number;
  visitId: string;
  routeDate: string;
  existingVisit: VisitRecord | null;
  outcome?: 'visited' | 'no_sale';
  gps: {
    lat: number | null;
    lng: number | null;
    accuracyM: number | null;
    distanceM: number | null;
    flagged: boolean;
    reasons: VisitFlagReason[];
  };
  flagReasonText: string;
  skipReason: string;
  noSaleReason: string;
  remark: string;
}

export interface SaleUpsertPayload {
  visit: VisitRecord;
  saleId: string;
  isEdit: boolean;
  draft: SaleEntryDraft & { balanceAmount: number };
}

export interface QueuedOperation<T = ShopUpsertPayload | VisitActionPayload | SaleUpsertPayload> {
  opId: string;
  idempotencyKey: string;
  ownerUid: string;
  type: QueuedOpType;
  targetId: string;
  schemaVersion: number;
  state: QueuedOpState;
  retryCount: number;
  nextRetryAtMs: number;
  lastError: string;
  conflictReason?: string;
  baseUpdatedAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
  payload: T;
}

/** Legacy v1 shape retained for compatibility during migration. */
export interface QueuedShopMutation {
  clientId: string;
  shop: Shop;
  localPhotoDataUrl?: string;
  queuedAtMs: number;
}

export interface QueueSaveResult {
  ok: boolean;
  quotaExceeded: boolean;
  error?: string;
}

export function makeIdempotencyKey(type: QueuedOpType, ownerUid: string, targetId: string, qualifier = ''): string {
  const suffix = qualifier ? `:${qualifier}` : '';
  return `${type}:${ownerUid}:${targetId}${suffix}`;
}

export function computeBackoffMs(retryCount: number): number {
  const clamped = Math.max(0, Math.min(retryCount, 8));
  return Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** clamped);
}

export function hasVersionConflict(
  serverUpdatedAtMs: number | null | undefined,
  baseUpdatedAtMs: number | null | undefined,
): boolean {
  if (!serverUpdatedAtMs || !baseUpdatedAtMs) return false;
  return serverUpdatedAtMs > baseUpdatedAtMs + 1_000;
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const code = 'code' in err ? Number((err as { code?: unknown }).code) : 0;
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014
  );
}

export function saveStoredJsonSafe<T>(key: string, value: T): QueueSaveResult {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return { ok: true, quotaExceeded: false };
  } catch (err) {
    const quota = isQuotaError(err);
    return {
      ok: false,
      quotaExceeded: quota,
      error: quota
        ? 'Device storage is full. Connect to the internet to sync saved records before adding more photos.'
        : err instanceof Error
          ? err.message
          : 'Could not save to local device storage.',
    };
  }
}

function migrateLegacyShopQueue(): QueuedOperation[] {
  try {
    const raw =
      localStorage.getItem(OFFLINE_QUEUE_KEY) || localStorage.getItem(LEGACY_OFFLINE_QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const migrated: QueuedOperation<ShopUpsertPayload>[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const legacy = item as Partial<QueuedShopMutation>;
      if (!legacy.clientId || !legacy.shop) continue;
      const ownerUid = legacy.shop.createdByUid || '';
      const ts = Number(legacy.queuedAtMs) || Date.now();
      migrated.push({
        opId: `op_mig_${legacy.clientId}`,
        idempotencyKey: makeIdempotencyKey('shop_upsert', ownerUid, legacy.clientId),
        ownerUid,
        type: 'shop_upsert',
        targetId: legacy.clientId,
        schemaVersion: OFFLINE_QUEUE_SCHEMA_VERSION,
        state: 'pending',
        retryCount: 0,
        nextRetryAtMs: 0,
        lastError: '',
        baseUpdatedAtMs: undefined,
        createdAtMs: ts,
        updatedAtMs: ts,
        payload: {
          clientId: legacy.clientId,
          shop: legacy.shop,
          isEdit: false,
          localPhotoDataUrl: legacy.localPhotoDataUrl,
        },
      });
    }
    return migrated;
  } catch {
    return [];
  }
}

export function loadOfflineOperations(): QueuedOperation[] {
  try {
    const rawV2 = localStorage.getItem(OFFLINE_OPS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (op): op is QueuedOperation =>
            Boolean(op && typeof op === 'object' && op.opId && op.idempotencyKey && op.type && op.targetId),
        );
      }
    }
  } catch {
    // Fall through to legacy migration
  }
  const migrated = migrateLegacyShopQueue();
  if (migrated.length > 0) {
    saveOfflineOperations(migrated);
  }
  return migrated;
}

export function saveOfflineOperations(ops: QueuedOperation[]): QueueSaveResult {
  // Trim already-synced operations beyond the latest 20 to conserve localStorage quota
  const synced = ops
    .filter((o) => o.state === 'synced')
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, 20);
  const active = ops.filter((o) => o.state !== 'synced');
  const next = [...active, ...synced];
  const res = saveStoredJsonSafe(OFFLINE_OPS_KEY, next);
  if (res.ok) {
    try {
      localStorage.removeItem(LEGACY_OFFLINE_QUEUE_KEY);
      localStorage.removeItem(OFFLINE_QUEUE_KEY);
    } catch {
      // ignore cleanup errors
    }
  }
  return res;
}

export function enqueueOperation<T extends ShopUpsertPayload | VisitActionPayload | SaleUpsertPayload>(
  input: {
    opId: string;
    idempotencyKey: string;
    ownerUid: string;
    type: QueuedOpType;
    targetId: string;
    baseUpdatedAtMs?: number;
    payload: T;
    nowMs?: number;
  },
): { ops: QueuedOperation[]; saveResult: QueueSaveResult } {
  const now = input.nowMs ?? Date.now();
  const current = loadOfflineOperations();
  // Dedupe strictly by idempotencyKey + ownerUid so retries/double-taps never duplicate
  const existing = current.find(
    (x) => x.idempotencyKey === input.idempotencyKey && x.ownerUid === input.ownerUid,
  );
  const nextOp: QueuedOperation<T> = {
    opId: existing ? existing.opId : input.opId,
    idempotencyKey: input.idempotencyKey,
    ownerUid: input.ownerUid,
    type: input.type,
    targetId: input.targetId,
    schemaVersion: OFFLINE_QUEUE_SCHEMA_VERSION,
    state: 'pending',
    retryCount: 0,
    nextRetryAtMs: 0,
    lastError: '',
    baseUpdatedAtMs: input.baseUpdatedAtMs ?? existing?.baseUpdatedAtMs,
    createdAtMs: existing ? existing.createdAtMs : now,
    updatedAtMs: now,
    payload: input.payload,
  };
  const filtered = current.filter(
    (x) => !(x.idempotencyKey === input.idempotencyKey && x.ownerUid === input.ownerUid),
  );
  const next = [nextOp, ...filtered];
  const saveResult = saveOfflineOperations(next);
  return { ops: saveResult.ok ? next : current, saveResult };
}

export function updateOperationState(
  opId: string,
  patch: Partial<Pick<QueuedOperation, 'state' | 'retryCount' | 'nextRetryAtMs' | 'lastError' | 'conflictReason' | 'updatedAtMs'>>,
): QueuedOperation[] {
  const now = patch.updatedAtMs ?? Date.now();
  const next = loadOfflineOperations().map((op) =>
    op.opId === opId ? { ...op, ...patch, updatedAtMs: now } : op,
  );
  saveOfflineOperations(next);
  return next;
}

export function markOperationRetryNow(opId: string): QueuedOperation[] {
  return updateOperationState(opId, {
    state: 'pending',
    nextRetryAtMs: 0,
    lastError: '',
    conflictReason: undefined,
  });
}

export function markAllFailedForRetry(ownerUid: string): QueuedOperation[] {
  const now = Date.now();
  const next = loadOfflineOperations().map((op) =>
    op.ownerUid === ownerUid && (op.state === 'failed' || op.state === 'requires_attention')
      ? { ...op, state: 'pending' as QueuedOpState, nextRetryAtMs: 0, lastError: '', updatedAtMs: now }
      : op,
  );
  saveOfflineOperations(next);
  return next;
}

export function removeOperation(opId: string): QueuedOperation[] {
  const next = loadOfflineOperations().filter((op) => op.opId !== opId);
  saveOfflineOperations(next);
  return next;
}

export function getOperationsForUser(ownerUid: string, ops: QueuedOperation[] = loadOfflineOperations()): QueuedOperation[] {
  return ops.filter((op) => op.ownerUid === ownerUid);
}

export function summarizeQueueForUser(
  ownerUid: string,
  ops: QueuedOperation[] = loadOfflineOperations(),
): {
  totalUnsynced: number;
  pending: number;
  syncing: number;
  failed: number;
  requiresAttention: number;
  synced: number;
} {
  let pending = 0;
  let syncing = 0;
  let failed = 0;
  let requiresAttention = 0;
  let synced = 0;
  for (const op of ops) {
    if (op.ownerUid !== ownerUid) continue;
    if (op.state === 'pending') pending++;
    else if (op.state === 'syncing') syncing++;
    else if (op.state === 'failed') failed++;
    else if (op.state === 'requires_attention') requiresAttention++;
    else if (op.state === 'synced') synced++;
  }
  return {
    totalUnsynced: pending + syncing + failed + requiresAttention,
    pending,
    syncing,
    failed,
    requiresAttention,
    synced,
  };
}

export function getReadyOperations(
  ownerUid: string,
  nowMs: number = Date.now(),
  ops: QueuedOperation[] = loadOfflineOperations(),
): QueuedOperation[] {
  return ops
    .filter((op) => {
      if (op.ownerUid !== ownerUid) return false;
      if (op.state === 'pending') return op.nextRetryAtMs <= nowMs;
      if (op.state === 'failed') return op.retryCount < MAX_AUTO_RETRIES && op.nextRetryAtMs <= nowMs;
      return false;
    })
    .sort((a, b) => a.createdAtMs - b.createdAtMs);
}

/**
 * Cross-tab mutex stored in localStorage with automatic stale-lock expiration.
 */
export function acquireSyncLock(holderId: string, nowMs: number = Date.now()): boolean {
  try {
    const raw = localStorage.getItem(SYNC_LOCK_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { holderId?: string; acquiredAtMs?: number };
      const age = nowMs - Number(parsed.acquiredAtMs || 0);
      if (parsed.holderId && parsed.holderId !== holderId && age >= 0 && age < SYNC_LOCK_STALE_MS) {
        return false;
      }
    }
    localStorage.setItem(SYNC_LOCK_KEY, JSON.stringify({ holderId, acquiredAtMs: nowMs }));
    return true;
  } catch {
    return true;
  }
}

export function releaseSyncLock(holderId: string): void {
  try {
    const raw = localStorage.getItem(SYNC_LOCK_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { holderId?: string };
    if (!parsed.holderId || parsed.holderId === holderId) {
      localStorage.removeItem(SYNC_LOCK_KEY);
    }
  } catch {
    // ignore
  }
}

export function recordLastSyncMs(ms: number = Date.now()): void {
  saveStoredJson(LAST_SYNC_KEY, ms);
}

export function loadLastSyncMs(): number | null {
  const val = loadStoredJson<number | null>(LAST_SYNC_KEY, null);
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

/** Legacy shop-only helpers preserved for compatibility with existing callers/tests. */
export function loadOfflineShopQueue(): QueuedShopMutation[] {
  return loadOfflineOperations()
    .filter(
      (op): op is QueuedOperation<ShopUpsertPayload> =>
        op.type === 'shop_upsert' && op.state !== 'synced',
    )
    .map((op) => ({
      clientId: op.payload.clientId,
      shop: op.payload.shop,
      localPhotoDataUrl: op.payload.localPhotoDataUrl,
      queuedAtMs: op.createdAtMs,
    }));
}

export function enqueueOfflineShop(item: QueuedShopMutation): QueuedShopMutation[] {
  const ownerUid = item.shop.createdByUid || '';
  enqueueOperation<ShopUpsertPayload>({
    opId: `op_shop_${item.clientId}`,
    idempotencyKey: makeIdempotencyKey('shop_upsert', ownerUid, item.clientId),
    ownerUid,
    type: 'shop_upsert',
    targetId: item.clientId,
    payload: {
      clientId: item.clientId,
      shop: item.shop,
      isEdit: false,
      localPhotoDataUrl: item.localPhotoDataUrl,
    },
    nowMs: item.queuedAtMs,
  });
  return loadOfflineShopQueue();
}

export function dequeueOfflineShop(clientId: string): QueuedShopMutation[] {
  const current = loadOfflineOperations();
  const next = current.filter((op) => !(op.type === 'shop_upsert' && op.targetId === clientId));
  saveOfflineOperations(next);
  return loadOfflineShopQueue();
}

/**
 * Clears synced operation history and sync lock for a user on logout,
 * while preserving unsynced operations tagged with ownerUid so field work is never silently lost.
 */
export function clearSyncedForUserOnLogout(ownerUid: string): void {
  const next = loadOfflineOperations().filter(
    (op) => !(op.ownerUid === ownerUid && op.state === 'synced'),
  );
  saveOfflineOperations(next);
  try {
    localStorage.removeItem(SYNC_LOCK_KEY);
  } catch {
    // ignore
  }
}

export function loadStoredJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveStoredJson<T>(key: string, value: T): void {
  const res = saveStoredJsonSafe(key, value);
  if (!res.ok) {
    console.warn(`Could not save "${key}":`, res.error);
  }
}

export {
  OFFLINE_OPS_KEY,
  OFFLINE_QUEUE_KEY,
  PREVIEW_SHOPS_KEY,
  PREVIEW_USERS_KEY,
  PREVIEW_ROUTES_KEY,
  PREVIEW_VISITS_KEY,
  PREVIEW_ACTIVE_VISITS_KEY,
  PREVIEW_SALES_KEY,
  PREVIEW_SHOP_LOGS_KEY,
  PREVIEW_SALE_LOGS_KEY,
  LANG_KEY,
  LEGACY_LANG_KEY,
};
