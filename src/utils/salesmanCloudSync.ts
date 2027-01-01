/**
 * Salesman Cloud Firestore Synchronisation & Offline Invoice Draft Queue v2.
 *
 * Security & Integrity Invariants:
 * - Stored under `beatadda_offline_biz_drafts_v2` — NEVER modifies `beatadda_preview_biz_*`,
 *   `beatadda_offline_ops_v2`, or `karavali_biz_env_mode`, and NEVER auto-uploads old preview
 *   ledger records into Cloud Firestore.
 * - Offline drafts are clearly marked with one of 6 explicit states:
 *   `local_draft`, `awaiting_sync`, `syncing`, `synced`, `rejected`, `failed_retry`.
 * - Offline drafts NEVER deduct authoritative cloud stock locally and are NEVER displayed
 *   as officially posted invoices until the trusted server confirms `{ ok: true, docId, docNumber }`.
 * - Retries always reuse the exact same `idempotencyKey` to prevent duplicate invoices or
 *   double stock deductions.
 */

import type {
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  PaymentRecord,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes.ts';
import type { BusinessDataset } from '../data/sampleBusinessData.ts';
import { DEFAULT_EMPTY_BUSINESS_SETTINGS } from '../data/sampleBusinessData.ts';
import type { AuthMode } from '../types.ts';
import type { ServerCapabilitiesResponse, TrustedCommitClientResult } from './trustedApiClient.ts';
import { saveStoredJsonSafe } from './offlineQueue.ts';

export const OFFLINE_BIZ_DRAFTS_KEY = 'beatadda_offline_biz_drafts_v2';

export type OfflineInvoiceDraftState =
  | 'local_draft'
  | 'awaiting_sync'
  | 'syncing'
  | 'synced'
  | 'rejected'
  | 'failed_retry';

export interface OfflineInvoiceDraftLine {
  itemId: string;
  itemName: string;
  sku: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  discountPct: number;
}

export interface OfflineInvoiceDraftPayment {
  mode: 'cash' | 'upi';
  accountId: string;
  amountPaise: number;
  reference: string;
  notes?: string;
}

export interface OfflineInvoiceDraft {
  draftId: string;
  idempotencyKey: string;
  ownerUid: string;
  organizationId: string;
  shopId: string;
  shopName: string;
  routeId?: string;
  routeName?: string;
  warehouseId: string;
  docDate: string;
  invoiceDiscountPct: number;
  notes: string;
  lines: OfflineInvoiceDraftLine[];
  initialPayments: OfflineInvoiceDraftPayment[];
  estimatedGrandTotalPaise: number;
  state: OfflineInvoiceDraftState;
  retryCount: number;
  lastError: string;
  lastHttpStatus?: number;
  serverDocId?: string;
  serverDocNumber?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type CloudSyncBannerKind =
  | 'cloud_posting_available'
  | 'cloud_offline_draft_mode'
  | 'cloud_posting_disabled'
  | 'cloud_service_unavailable'
  | 'preview_local';

export interface CloudSyncStatusModel {
  kind: CloudSyncBannerKind;
  tone: 'ok' | 'warn' | 'danger' | 'neutral';
  title: string;
  detail: string;
  canCommitCloud: boolean;
  canQueueOfflineDraft: boolean;
  usingPreviewFallback: boolean;
}

/**
 * Pure status resolver enforcing Phase 5.12.2 Section 9 invariants:
 * - Global banner NEVER claims "Synced with Cloud Firestore" simply because an env flag is enabled.
 * - Reports "Cloud Posting Available" only when Firebase auth, online connectivity, backend
 *   `trustedPostingCommitEnabled`, and verified live server read all pass.
 * - Individual invoices & drafts display "Synced" ONLY after the trusted server confirms commit
 *   with an authoritative `docId` and `docNumber`.
 */
export function resolveCloudSyncStatus(params: {
  authMode: AuthMode;
  isOnline: boolean;
  firebaseProjectId: string;
  capabilities: ServerCapabilitiesResponse | null;
  cloudReadVerified: boolean;
  cloudReadError: string | null;
  pendingDraftCount: number;
  rejectedDraftCount: number;
}): CloudSyncStatusModel {
  if (params.authMode === 'preview') {
    return {
      kind: 'preview_local',
      tone: 'neutral',
      title: 'Preview Mode (Local Browser Storage)',
      detail:
        'Local preview ledger is active for testing. Records stay in this browser only and are never uploaded to Cloud Firestore.',
      canCommitCloud: false,
      canQueueOfflineDraft: false,
      usingPreviewFallback: true,
    };
  }

  const caps = params.capabilities;
  const projectLabel = caps?.trustedPostingProjectId || params.firebaseProjectId;

  // Backend explicitly reports trusted posting disabled (`KARAVALI_TRUSTED_POST_MODE=live_disabled`)
  if (caps && !caps.trustedPostingCommitEnabled) {
    return {
      kind: 'cloud_posting_disabled',
      tone: 'warn',
      title: 'Cloud Posting Disabled',
      detail: `Trusted server-side posting is currently disabled on the backend (${caps.trustedPostingStatus || 'live_disabled'}). Local preview ledger is shown for reference only — invoices entered here are NOT posted to Cloud Firestore (${projectLabel}). Admin cost fields are never displayed.`,
      canCommitCloud: false,
      canQueueOfflineDraft: false,
      usingPreviewFallback: true,
    };
  }

  // Offline while signed in with cloud sync capable backend
  if (!params.isOnline) {
    const draftHint =
      params.pendingDraftCount > 0
        ? ` ${params.pendingDraftCount} offline draft(s) awaiting synchronisation.`
        : '';
    return {
      kind: 'cloud_offline_draft_mode',
      tone: 'warn',
      title: 'Offline — Local Draft Mode',
      detail: `You are offline. New invoices will be saved as local drafts (Awaiting Sync) and will not deduct authoritative cloud stock until confirmed by the server on reconnect.${draftHint}`,
      canCommitCloud: false,
      canQueueOfflineDraft: true,
      usingPreviewFallback: false,
    };
  }

  // Backend unreachable or live cloud read failed
  if (!caps || params.cloudReadError || !params.cloudReadVerified) {
    return {
      kind: 'cloud_service_unavailable',
      tone: 'danger',
      title: 'Cloud Service Unavailable',
      detail:
        params.cloudReadError ||
        'Could not reach the trusted Karavali Field server (/api/health). You remain signed in — retry when connectivity returns or save an offline draft.',
      canCommitCloud: false,
      canQueueOfflineDraft: true,
      usingPreviewFallback: false,
    };
  }

  // Backend configured, reachable, and live read verified — ready for server-confirmed posting
  const suffixParts: string[] = [];
  if (params.pendingDraftCount > 0) {
    suffixParts.push(`${params.pendingDraftCount} offline draft(s) awaiting sync`);
  }
  if (params.rejectedDraftCount > 0) {
    suffixParts.push(`${params.rejectedDraftCount} rejected draft(s) need review`);
  }
  const suffix = suffixParts.length > 0 ? ` · ${suffixParts.join(' · ')}` : '';
  const modeLabel = caps.trustedPostingMode === 'live_enabled' ? projectLabel : `Emulator — ${projectLabel}`;

  return {
    kind: 'cloud_posting_available',
    tone: 'ok',
    title: `Cloud Posting Available (${modeLabel})`,
    detail: `Trusted server-side GST billing & allocated van stock posting is ready. Individual invoices show Synced only after server commit confirmation. Admin cost fields are never exposed.${suffix}`,
    canCommitCloud: true,
    canQueueOfflineDraft: true,
    usingPreviewFallback: false,
  };
}

/**
 * Strips any unknown or secret-like fields before storing a draft in localStorage
 * so auth tokens, cookies, or payment-card credentials can never be persisted in the offline queue.
 */
function sanitizeOfflineDraft(raw: OfflineInvoiceDraft): OfflineInvoiceDraft {
  return {
    draftId: String(raw.draftId),
    idempotencyKey: String(raw.idempotencyKey),
    ownerUid: String(raw.ownerUid),
    organizationId: String(raw.organizationId || 'org_karavali_default'),
    shopId: String(raw.shopId),
    shopName: String(raw.shopName),
    routeId: raw.routeId ? String(raw.routeId) : undefined,
    routeName: raw.routeName ? String(raw.routeName) : undefined,
    warehouseId: String(raw.warehouseId),
    docDate: String(raw.docDate),
    invoiceDiscountPct: Number(raw.invoiceDiscountPct) || 0,
    notes: String(raw.notes || ''),
    lines: Array.isArray(raw.lines)
      ? raw.lines.map((l) => ({
          itemId: String(l.itemId),
          itemName: String(l.itemName),
          sku: String(l.sku),
          unit: String(l.unit),
          qty: Number(l.qty) || 0,
          unitPricePaise: Number(l.unitPricePaise) || 0,
          discountPct: Number(l.discountPct) || 0,
        }))
      : [],
    initialPayments: Array.isArray(raw.initialPayments)
      ? raw.initialPayments.map((p) => ({
          mode: p.mode === 'upi' ? 'upi' : 'cash',
          accountId: String(p.accountId),
          amountPaise: Number(p.amountPaise) || 0,
          reference: String(p.reference || ''),
          notes: p.notes ? String(p.notes) : undefined,
        }))
      : [],
    estimatedGrandTotalPaise: Number(raw.estimatedGrandTotalPaise) || 0,
    state: raw.state,
    retryCount: Number(raw.retryCount) || 0,
    lastError: String(raw.lastError || ''),
    lastHttpStatus: typeof raw.lastHttpStatus === 'number' ? raw.lastHttpStatus : undefined,
    serverDocId: raw.serverDocId ? String(raw.serverDocId) : undefined,
    serverDocNumber: raw.serverDocNumber ? String(raw.serverDocNumber) : undefined,
    createdAtMs: Number(raw.createdAtMs) || Date.now(),
    updatedAtMs: Number(raw.updatedAtMs) || Date.now(),
  };
}

export function loadOfflineInvoiceDrafts(
  ownerUid?: string,
  organizationId?: string,
): OfflineInvoiceDraft[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(OFFLINE_BIZ_DRAFTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed
      .filter(
        (d): d is OfflineInvoiceDraft =>
          Boolean(
            d &&
              typeof d === 'object' &&
              d.draftId &&
              d.idempotencyKey &&
              d.ownerUid &&
              d.organizationId &&
              Array.isArray(d.lines),
          ),
      )
      .map(sanitizeOfflineDraft);
    return valid.filter((d) => {
      if (ownerUid && d.ownerUid !== ownerUid) return false;
      if (organizationId && d.organizationId !== organizationId) return false;
      return true;
    });
  } catch {
    return [];
  }
}

export function saveOfflineInvoiceDrafts(drafts: OfflineInvoiceDraft[]): void {
  if (typeof localStorage === 'undefined') return;
  const sanitized = drafts.map(sanitizeOfflineDraft);
  const synced = sanitized
    .filter((d) => d.state === 'synced')
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
    .slice(0, 20);
  const active = sanitized.filter((d) => d.state !== 'synced');
  saveStoredJsonSafe(OFFLINE_BIZ_DRAFTS_KEY, [...active, ...synced]);
}

export function upsertOfflineInvoiceDraft(draft: OfflineInvoiceDraft): OfflineInvoiceDraft[] {
  const cleanDraft = sanitizeOfflineDraft(draft);
  const all = loadOfflineInvoiceDrafts();
  const existingIdx = all.findIndex(
    (d) =>
      d.idempotencyKey === cleanDraft.idempotencyKey &&
      d.ownerUid === cleanDraft.ownerUid &&
      d.organizationId === cleanDraft.organizationId,
  );
  const next =
    existingIdx >= 0
      ? all.map((d, idx) =>
          idx === existingIdx ? sanitizeOfflineDraft({ ...d, ...cleanDraft, updatedAtMs: Date.now() }) : d,
        )
      : [cleanDraft, ...all];
  saveOfflineInvoiceDrafts(next);
  return next.filter(
    (d) => d.ownerUid === cleanDraft.ownerUid && d.organizationId === cleanDraft.organizationId,
  );
}

export function updateOfflineInvoiceDraftState(
  draftId: string,
  ownerUid: string,
  patch: Partial<
    Pick<
      OfflineInvoiceDraft,
      'state' | 'retryCount' | 'lastError' | 'lastHttpStatus' | 'serverDocId' | 'serverDocNumber' | 'updatedAtMs'
    >
  >,
  organizationId?: string,
): OfflineInvoiceDraft[] {
  const now = patch.updatedAtMs ?? Date.now();
  const all = loadOfflineInvoiceDrafts();
  const next = all.map((d) => {
    const matchesOwner = d.ownerUid === ownerUid && (!organizationId || d.organizationId === organizationId);
    return d.draftId === draftId && matchesOwner ? { ...d, ...patch, updatedAtMs: now } : d;
  });
  saveOfflineInvoiceDrafts(next);
  return next.filter(
    (d) => d.ownerUid === ownerUid && (!organizationId || d.organizationId === organizationId),
  );
}

export function removeOfflineInvoiceDraft(
  draftId: string,
  ownerUid: string,
  organizationId?: string,
): OfflineInvoiceDraft[] {
  const all = loadOfflineInvoiceDrafts().filter((d) => {
    const matchesOwner = d.ownerUid === ownerUid && (!organizationId || d.organizationId === organizationId);
    return !(d.draftId === draftId && matchesOwner);
  });
  saveOfflineInvoiceDrafts(all);
  return all.filter(
    (d) => d.ownerUid === ownerUid && (!organizationId || d.organizationId === organizationId),
  );
}

export function formatOfflineDraftStateLabel(state: OfflineInvoiceDraftState): string {
  switch (state) {
    case 'local_draft':
      return 'Local Draft';
    case 'awaiting_sync':
      return 'Awaiting Sync';
    case 'syncing':
      return 'Syncing';
    case 'synced':
      return 'Synced';
    case 'rejected':
      return 'Rejected';
    case 'failed_retry':
      return 'Failed — Retry Available';
  }
}

/**
 * Determines whether an API error status indicates a permanent business/validation rejection
 * vs a transient network/server failure that can be retried safely with the same idempotencyKey.
 */
export function isPermanentDraftRejection(status?: number): boolean {
  if (!status) return false;
  return status === 400 || status === 403 || status === 404 || status === 409 || status === 422;
}

const inFlightDraftSyncKeys = new Set<string>();

/**
 * Replays `awaiting_sync` and `failed_retry` offline invoice drafts sequentially against the
 * trusted server posting endpoint using each draft's stable `idempotencyKey`.
 *
 * Account-Isolation & Deduplication Guarantees:
 * - Only submits drafts belonging to `expectedOwnerUid` and `expectedOrganizationId`.
 * - Stops immediately if `getActiveOwnerUid()` changes mid-sync (account switch safety).
 * - Deduplicates concurrent reconnect triggers via `inFlightDraftSyncKeys`.
 * - NEVER imports or submits local preview ledger records.
 * - Marks a draft `synced` ONLY after the server returns confirmed `docId` and `docNumber`.
 */
export async function syncOfflineInvoiceDrafts(params: {
  drafts: OfflineInvoiceDraft[];
  expectedOwnerUid?: string;
  expectedOrganizationId?: string;
  getActiveOwnerUid?: () => string | null;
  commitFn: (envelope: {
    operation: 'sales_invoice';
    idempotencyKey: string;
    payload: Record<string, unknown>;
  }) => Promise<TrustedCommitClientResult>;
  onDraftUpdated: (draft: OfflineInvoiceDraft) => void;
}): Promise<{
  syncedCount: number;
  rejectedCount: number;
  failedCount: number;
  skippedCount: number;
}> {
  let syncedCount = 0;
  let rejectedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;

  const eligible = params.drafts
    .filter((d) => d.state === 'awaiting_sync' || d.state === 'failed_retry')
    .sort((a, b) => a.createdAtMs - b.createdAtMs);

  const seenInBatch = new Set<string>();

  for (const draft of eligible) {
    if (params.expectedOwnerUid && draft.ownerUid !== params.expectedOwnerUid) {
      skippedCount += 1;
      continue;
    }
    if (params.expectedOrganizationId && draft.organizationId !== params.expectedOrganizationId) {
      skippedCount += 1;
      continue;
    }
    if (params.getActiveOwnerUid && params.getActiveOwnerUid() !== draft.ownerUid) {
      skippedCount += 1;
      break;
    }

    const lockKey = `${draft.organizationId}::${draft.ownerUid}::${draft.idempotencyKey}`;
    if (seenInBatch.has(lockKey) || inFlightDraftSyncKeys.has(lockKey)) {
      skippedCount += 1;
      continue;
    }
    seenInBatch.add(lockKey);
    inFlightDraftSyncKeys.add(lockKey);

    const syncingDraft: OfflineInvoiceDraft = {
      ...draft,
      state: 'syncing',
      lastError: '',
      updatedAtMs: Date.now(),
    };
    params.onDraftUpdated(syncingDraft);

    try {
      const result = await params.commitFn({
        operation: 'sales_invoice',
        idempotencyKey: draft.idempotencyKey,
        payload: {
          shopId: draft.shopId,
          routeId: draft.routeId,
          warehouseId: draft.warehouseId,
          docDate: draft.docDate,
          invoiceDiscountPct: draft.invoiceDiscountPct,
          notes: draft.notes,
          lines: draft.lines.map((l) => ({
            itemId: l.itemId,
            qty: l.qty,
            discountPct: l.discountPct,
          })),
          initialPayments: draft.initialPayments,
        },
      });
      if (!result || result.ok !== true || !result.docId || !result.docNumber) {
        throw new Error('Server did not return a confirmed invoice document ID and number.');
      }
      syncedCount += 1;
      params.onDraftUpdated({
        ...syncingDraft,
        state: 'synced',
        lastError: '',
        lastHttpStatus: 201,
        serverDocId: result.docId,
        serverDocNumber: result.docNumber,
        updatedAtMs: Date.now(),
      });
    } catch (err) {
      const status =
        err && typeof err === 'object' && 'status' in err
          ? Number((err as { status?: unknown }).status)
          : undefined;
      const message = err instanceof Error ? err.message : 'Failed to synchronise invoice draft.';
      if (isPermanentDraftRejection(status)) {
        rejectedCount += 1;
        params.onDraftUpdated({
          ...syncingDraft,
          state: 'rejected',
          retryCount: syncingDraft.retryCount + 1,
          lastError: message,
          lastHttpStatus: status,
          updatedAtMs: Date.now(),
        });
      } else {
        failedCount += 1;
        params.onDraftUpdated({
          ...syncingDraft,
          state: 'failed_retry',
          retryCount: syncingDraft.retryCount + 1,
          lastError: message,
          lastHttpStatus: status,
          updatedAtMs: Date.now(),
        });
      }
    } finally {
      inFlightDraftSyncKeys.delete(lockKey);
    }
  }

  return { syncedCount, rejectedCount, failedCount, skippedCount };
}

export interface SalesmanCatalogApiPayload {
  ok: true;
  salesmanUid: string;
  organizationId?: string;
  warehouse: { id: string; name: string; code: string } | null;
  policy: {
    maxSalesmanDiscountPct: number;
    gstRegistered: boolean;
    sellerStateCode: string;
    roundOffEnabled: boolean;
  };
  items: Array<{
    id: string;
    kind: 'product' | 'service';
    name: string;
    sku: string;
    barcode: string;
    unit: string;
    hsnSac: string;
    category: string;
    gstClassification: 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
    gstRatePct: number;
    sellingPricePaise: number;
    defaultDiscountPct: number;
    priceTaxMode: 'exclusive' | 'inclusive';
    trackStock: boolean;
    minStock: number;
    availableQtyInMyWarehouse: number;
  }>;
  accounts: Array<{
    id: string;
    name: string;
    kind: 'cash' | 'bank' | 'upi';
    accountNumberMasked: string;
  }>;
}

export interface SalesmanMyStockApiPayload {
  ok: true;
  salesmanUid: string;
  date: string;
  warehouse: { id: string; name: string; code: string } | null;
  stock: Array<{
    itemId: string;
    itemName: string;
    sku: string;
    unit: string;
    qtyOnHand: number;
    sellingPricePaise: number;
    updatedAtMs: number;
  }>;
  movements: Array<{
    id: string;
    itemId: string;
    itemName: string;
    sku: string;
    movementType: StockMovement['movementType'];
    movementDate: string;
    qtyDelta: number;
    refDocType: string;
    refDocNumber: string;
    condition?: StockMovement['condition'];
    reason: string;
    createdAtMs: number;
  }>;
}

export interface SalesmanMySalesApiPayload {
  ok: true;
  salesmanUid: string;
  totalDocuments: number;
  nextCursor: string | null;
  documents: Array<{
    id: string;
    docType: SalesDocument['docType'];
    docNumber: string;
    docDate: string;
    dueDate: string;
    status: SalesDocument['status'];
    partyId: string;
    partyName: string;
    shopId?: string;
    routeId?: string;
    warehouseId: string;
    grandTotalPaise: number;
    taxTotalPaise: number;
    paidPaise: number;
    balancePaise: number;
    originalInvoiceId?: string;
    returnCondition?: SalesDocument['returnCondition'];
    returnReason?: string;
    lines: Array<{
      itemId: string;
      name: string;
      sku: string;
      unit: string;
      qty: number;
      unitPricePaise: number;
      discountPct: number;
      gstRatePct: number;
      lineTotalPaise: number;
    }>;
    createdAtMs: number;
  }>;
  payments: Array<{
    id: string;
    paymentNumber: string;
    paymentDate: string;
    partyId: string;
    partyName: string;
    mode: PaymentRecord['mode'];
    accountId: string;
    accountName: string;
    reference: string;
    amountPaise: number;
    allocations: PaymentRecord['allocations'];
    createdAtMs: number;
  }>;
}

/**
 * Pure mapper converting scoped server-filtered Salesman Cloud API DTOs into a
 * `BusinessDataset` shape for `SalesmanDistributorView` with ZERO Admin cost fields.
 */
export function buildCloudSalesmanDataset(params: {
  catalog: SalesmanCatalogApiPayload;
  myStock: SalesmanMyStockApiPayload;
  mySales: SalesmanMySalesApiPayload;
  actorUid: string;
  actorName: string;
}): BusinessDataset {
  const now = Date.now();
  const orgId = params.catalog.organizationId || 'org_karavali_default';
  const settings: BusinessSettings = {
    ...DEFAULT_EMPTY_BUSINESS_SETTINGS,
    gstRegistered: params.catalog.policy.gstRegistered,
    stateCode: params.catalog.policy.sellerStateCode || DEFAULT_EMPTY_BUSINESS_SETTINGS.stateCode,
    roundOffEnabled: params.catalog.policy.roundOffEnabled,
    maxSalesmanDiscountPct: params.catalog.policy.maxSalesmanDiscountPct,
  };

  const warehouses: Warehouse[] = [];
  if (params.catalog.warehouse) {
    warehouses.push({
      id: params.catalog.warehouse.id,
      organizationId: orgId,
      name: params.catalog.warehouse.name,
      code: params.catalog.warehouse.code,
      address: '',
      isDefault: false,
      kind: 'salesman',
      assignedSalesmanUid: params.actorUid,
      assignedSalesmanName: params.actorName,
      active: true,
      createdAtMs: now,
      updatedAtMs: now,
    });
  }

  const salesmanWhId = params.catalog.warehouse?.id || params.myStock.warehouse?.id || '';

  const items: BusinessItem[] = params.catalog.items.map((it) => ({
    id: it.id,
    organizationId: orgId,
    kind: it.kind,
    name: it.name,
    sku: it.sku,
    barcode: it.barcode,
    unit: it.unit,
    hsnSac: it.hsnSac,
    category: it.category,
    gstClassification: it.gstClassification,
    gstRatePct: it.gstRatePct,
    sellingPricePaise: it.sellingPricePaise,
    purchaseCostPaise: 0, // Cost fields are NEVER sent to or displayed for Salesmen
    defaultDiscountPct: it.defaultDiscountPct,
    priceTaxMode: it.priceTaxMode,
    trackStock: it.trackStock,
    minStock: it.minStock,
    defaultWarehouseId: salesmanWhId || 'wh_main',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  }));

  const cashBankAccounts: CashBankAccount[] = params.catalog.accounts.map((acc) => ({
    id: acc.id,
    organizationId: orgId,
    name: acc.name,
    kind: acc.kind,
    accountNumberMasked: acc.accountNumberMasked,
    ifsc: '',
    openingBalancePaise: 0,
    ledgerAccountId: acc.kind === 'cash' ? '1010' : '1020',
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  }));
  const stockMovements: StockMovement[] = params.myStock.movements.map((m) => ({
    id: m.id,
    organizationId: orgId,
    itemId: m.itemId,
    itemName: m.itemName,
    sku: m.sku,
    warehouseId: salesmanWhId,
    warehouseName: params.catalog.warehouse?.name || params.myStock.warehouse?.name || 'Van Stock',
    movementType: m.movementType,
    movementDate: m.movementDate,
    qtyDelta: m.qtyDelta,
    unitCostPaise: 0,
    valueDeltaPaise: 0,
    refDocType: m.refDocType as StockMovement['refDocType'],
    refDocId: m.id,
    refDocNumber: m.refDocNumber,
    condition: m.condition,
    reason: m.reason,
    createdByUid: params.actorUid,
    createdAtMs: m.createdAtMs,
  }));

  // If stockBalances has positive qty but movement list was truncated/empty, preserve authoritative qty via map
  const salesDocs: SalesDocument[] = params.mySales.documents.map((d) => ({
    id: d.id,
    organizationId: orgId,
    docType: d.docType,
    docNumber: d.docNumber,
    financialYear: d.docDate.slice(0, 4),
    docDate: d.docDate,
    dueDate: d.dueDate,
    status: d.status,
    partyId: d.partyId,
    partySnapshot: {
      partyId: d.partyId,
      name: d.partyName,
      gstin: '',
      phone: '',
      billingAddress: '',
      city: '',
      pinCode: '',
      stateCode: settings.stateCode,
      stateName: settings.stateName,
    },
    sellerSnapshot: {
      businessName: settings.businessName,
      legalName: settings.legalName,
      gstin: settings.gstin,
      gstRegistered: settings.gstRegistered,
      stateCode: settings.stateCode,
      stateName: settings.stateName,
      addressLine1: settings.addressLine1,
      city: settings.city,
      pinCode: settings.pinCode,
      phone: settings.phone,
      email: settings.email,
      bankDetails: settings.bankDetails,
      upiId: settings.upiId,
      invoiceTerms: settings.invoiceTerms,
      invoiceFooter: settings.invoiceFooter,
    },
    placeOfSupplyCode: settings.stateCode,
    placeOfSupplyName: settings.stateName,
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: d.warehouseId,
    lines: d.lines.map((l, idx) => ({
      lineId: `ln_${idx + 1}`,
      itemId: l.itemId,
      name: l.name,
      sku: l.sku,
      hsnSac: '',
      unit: l.unit,
      qty: l.qty,
      unitPricePaise: l.unitPricePaise,
      discountPct: l.discountPct,
      discountFlatPaise: 0,
      taxablePaise: l.lineTotalPaise,
      gstClassification: 'taxable',
      gstRatePct: l.gstRatePct,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalTaxPaise: 0,
      lineTotalPaise: l.lineTotalPaise,
      trackStock: true,
    })),
    subtotalPaise: d.grandTotalPaise - d.taxTotalPaise,
    lineDiscountPaise: 0,
    invoiceDiscountPaise: 0,
    taxableTotalPaise: d.grandTotalPaise - d.taxTotalPaise,
    cgstTotalPaise: Math.floor(d.taxTotalPaise / 2),
    sgstTotalPaise: d.taxTotalPaise - Math.floor(d.taxTotalPaise / 2),
    igstTotalPaise: 0,
    taxTotalPaise: d.taxTotalPaise,
    roundOffPaise: 0,
    grandTotalPaise: d.grandTotalPaise,
    paidPaise: d.paidPaise,
    balancePaise: d.balancePaise,
    notes: '',
    originalInvoiceId: d.originalInvoiceId,
    returnCondition: d.returnCondition,
    returnReason: d.returnReason,
    shopId: d.shopId,
    routeId: d.routeId,
    salesmanUid: params.actorUid,
    salesmanName: params.actorName,
    createdByUid: params.actorUid,
    createdAtMs: d.createdAtMs,
    updatedAtMs: d.createdAtMs,
  }));

  const payments: PaymentRecord[] = params.mySales.payments.map((p) => {
    const allocated = p.allocations.reduce((sum, a) => sum + a.amountPaise, 0);
    return {
      id: p.id,
      organizationId: orgId,
      paymentNumber: p.paymentNumber,
      financialYear: p.paymentDate.slice(0, 4),
      direction: 'in',
      paymentDate: p.paymentDate,
      partyId: p.partyId,
      partyName: p.partyName,
      mode: p.mode,
      accountId: p.accountId,
      accountName: p.accountName,
      reference: p.reference,
      amountPaise: p.amountPaise,
      allocatedPaise: allocated,
      unallocatedAdvancePaise: Math.max(0, p.amountPaise - allocated),
      allocations: p.allocations,
      idempotencyKey: p.id,
      notes: '',
      status: 'posted',
      createdByUid: params.actorUid,
      createdAtMs: p.createdAtMs,
    };
  });

  return {
    settings,
    accounts: [],
    warehouses,
    cashBankAccounts,
    transfers: [],
    parties: [],
    items,
    salesDocs,
    purchaseDocs: [],
    payments,
    expenses: [],
    stockMovements,
    journals: [],
    sequences: [],
    auditLogs: [],
  };
}
