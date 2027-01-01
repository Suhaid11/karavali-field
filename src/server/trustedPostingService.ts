/**
 * Phase 5.6 — Trusted Server-Side Posting Service.
 *
 * Enforces an explicit allowlist of financial/inventory operations (NEVER arbitrary collection writes),
 * derives actor identity & role strictly from verified Firebase Auth tokens, loads authoritative
 * master data/stock/settings from Firestore, recalculates all GST/totals/discounts server-side,
 * and delegates atomic commits to the shared pure `*Tx` functions in `src/utils/businessTransactions.ts`.
 */

import type {
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  DocLineItem,
  ExpenseRecord,
  Party,
  PaymentMode,
  PriceTaxMode,
  PurchaseDocument,
  ReturnStockCondition,
  SalesDocument,
  Warehouse,
} from '../businessTypes.ts';
import type { RoutePlan, Shop } from '../types.ts';
import {
  calculateDocumentTotals,
  determineTaxDirection,
  getIndianFinancialYear,
  makePartySnapshot,
  makeSellerSnapshot,
} from '../utils/billing.ts';
import { makeSupplierInvoiceKey } from '../utils/inventory.ts';
import {
  computePayloadHash,
  postCashTransferTx,
  postCreditNoteTx,
  postDebitNoteTx,
  postExpenseTx,
  postOpeningStockTx,
  postPaymentTx,
  postPurchaseBillTx,
  postSalesInvoiceTx,
  postStockAdjustmentTx,
  postStockTransferTx,
  reverseJournalTx,
  sanitizeIdempotencyDocId,
  TransactionDomainError,
  type TxPostingResult,
  type TxRunner,
} from '../utils/businessTransactions.ts';
import {
  computePriorReturnedQtyByItem,
  findOrCreateSalesmanWarehouse,
  getMainWarehouse,
  getQuarantineWarehouse,
  makeSalesmanWarehouseId,
  validateSalesmanDiscountLimit,
} from '../utils/distributorOps.ts';
import { getIndiaDateString } from '../utils/routes.ts';
import { recordBelongsToOrganization } from '../utils/organization.ts';
import type { KaravaliActor } from './authMiddleware.ts';
import type { ServerDataReader } from './firebaseAdmin.ts';

export const ALLOWED_TRUSTED_OPERATIONS = [
  'opening_stock',
  'sales_invoice',
  'purchase_bill',
  'credit_note',
  'debit_note',
  'payment',
  'expense',
  'cash_transfer',
  'stock_adjustment',
  'stock_allocation',
  'unsold_stock_return',
  'journal_reversal',
] as const;

export type TrustedOperation = (typeof ALLOWED_TRUSTED_OPERATIONS)[number];

export class TrustedApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'TrustedApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface TrustedCommitEnvelope {
  operation: TrustedOperation;
  idempotencyKey: string;
  payload: Record<string, unknown>;
}

export interface TrustedCommitResponse {
  ok: true;
  operation: TrustedOperation;
  idempotentReplay: boolean;
  docId: string;
  docNumber: string;
  journalId?: string;
  paymentIds?: string[];
  paymentNumbers?: string[];
  authoritativeGrandTotalPaise?: number;
  actorUid: string;
  actorRole: KaravaliActor['role'];
}

function asNonEmptyString(val: unknown, field: string): string {
  if (typeof val !== 'string' || !val.trim()) {
    throw new TrustedApiError(400, 'VALIDATION_ERROR', `${field} must be a non-empty string.`);
  }
  return val.trim();
}

function asPositiveNumber(val: unknown, field: string): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || val <= 0) {
    throw new TrustedApiError(400, 'VALIDATION_ERROR', `${field} must be a positive number.`);
  }
  return val;
}

function asNonNegativeInt(val: unknown, field: string): number {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < 0) {
    throw new TrustedApiError(400, 'VALIDATION_ERROR', `${field} must be a non-negative integer.`);
  }
  return val;
}

function asIsoDate(val: unknown, fallback: string): string {
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    return val.trim();
  }
  return fallback;
}

function assertAdmin(actor: KaravaliActor, operation: TrustedOperation): void {
  if (actor.role !== 'admin') {
    throw new TrustedApiError(
      403,
      'ROLE_FORBIDDEN',
      `Operation "${operation}" requires Admin privileges.`,
    );
  }
}

function assertSameOrganization(
  actor: KaravaliActor,
  recordOrgId: unknown,
  entityLabel: string,
): void {
  if (!recordBelongsToOrganization(recordOrgId, actor.organizationId)) {
    throw new TrustedApiError(
      403,
      'ORGANIZATION_MISMATCH',
      `${entityLabel} belongs to a different organisation and cannot be accessed.`,
    );
  }
}

async function loadSettings(reader: ServerDataReader): Promise<BusinessSettings> {
  const settings = await reader.getDoc<BusinessSettings>('businessSettings', 'default');
  if (!settings) {
    throw new TrustedApiError(422, 'SETTINGS_NOT_CONFIGURED', 'Business settings (businessSettings/default) are not initialized.');
  }
  return settings;
}

async function loadItemFallbackCosts(
  reader: ServerDataReader,
  actor?: KaravaliActor,
): Promise<{
  itemsById: Map<string, BusinessItem>;
  fallbackCosts: Record<string, number>;
}> {
  const items = await reader.listCollection<BusinessItem>('items', 2000);
  const itemsById = new Map<string, BusinessItem>();
  const fallbackCosts: Record<string, number> = {};
  for (const item of items) {
    if (actor && !recordBelongsToOrganization(item.organizationId, actor.organizationId)) {
      continue;
    }
    itemsById.set(item.id, item);
    fallbackCosts[item.id] = item.purchaseCostPaise ?? 0;
  }
  return { itemsById, fallbackCosts };
}

function mapTransactionError(err: unknown): TrustedApiError {
  if (err instanceof TrustedApiError) {
    return err;
  }
  if (err instanceof TransactionDomainError) {
    switch (err.code) {
      case 'idempotency_conflict':
      case 'duplicate_supplier_bill':
      case 'duplicate_opening_stock':
      case 'already_reversed':
        return new TrustedApiError(409, err.code.toUpperCase(), err.message);
      case 'not_found':
        return new TrustedApiError(404, 'NOT_FOUND', err.message);
      case 'insufficient_stock':
      case 'overpayment':
      case 'invalid_allocation':
      case 'invalid_return_qty':
      case 'over_return_blocked':
      case 'invalid_status':
      case 'cannot_reverse_reversal':
      case 'same_account_transfer':
      case 'same_warehouse_transfer':
      case 'non_stock_item':
      case 'invalid_amount':
        return new TrustedApiError(422, err.code.toUpperCase(), err.message);
    }
  }
  if (err instanceof Error && /Invalid status transition/i.test(err.message)) {
    return new TrustedApiError(422, 'INVALID_STATUS_TRANSITION', err.message);
  }
  return new TrustedApiError(500, 'INTERNAL_POSTING_ERROR', 'Trusted transaction failed unexpectedly.');
}

async function assertSalesmanShopPermission(
  reader: ServerDataReader,
  actor: KaravaliActor,
  shopId: string | undefined,
): Promise<Shop | null> {
  if (!shopId) return null;
  const shop = await reader.getDoc<Shop>('shops', shopId);
  if (!shop) {
    throw new TrustedApiError(404, 'SHOP_NOT_FOUND', `Shop ${shopId} does not exist.`);
  }
  assertSameOrganization(actor, shop.organizationId, `Shop ${shopId}`);
  if (actor.role === 'admin') return shop;

  const routes = await reader.listCollection<RoutePlan>('routes', 500);
  const ownedRouteIds = new Set<string>(actor.assignedRouteIds ?? []);
  for (const r of routes) {
    if (
      r.salesmanUid === actor.uid &&
      recordBelongsToOrganization(r.organizationId, actor.organizationId)
    ) {
      ownedRouteIds.add(r.id);
    }
  }
  const shopOnOwnedRoute = Boolean(shop.routeId && ownedRouteIds.has(shop.routeId));
  const shopCreatedByActor = shop.createdByUid === actor.uid;
  if (!shopOnOwnedRoute && !shopCreatedByActor) {
    throw new TrustedApiError(
      403,
      'SHOP_NOT_PERMITTED',
      'Salesman is not authorized to bill a shop outside assigned routes.',
    );
  }
  return shop;
}

export async function executeTrustedCommit(params: {
  runner: TxRunner;
  reader: ServerDataReader;
  actor: KaravaliActor;
  envelope: TrustedCommitEnvelope;
  nowMs?: number;
}): Promise<TrustedCommitResponse> {
  const { runner, reader, actor, envelope } = params;
  const nowMs = params.nowMs ?? Date.now();
  const todayIst = getIndiaDateString(nowMs);

  if (!envelope || typeof envelope !== 'object') {
    throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object.');
  }
  const op = envelope.operation;
  if (!ALLOWED_TRUSTED_OPERATIONS.includes(op)) {
    throw new TrustedApiError(
      400,
      'OPERATION_NOT_ALLOWED',
      `Operation "${String(op)}" is not in the trusted posting allowlist.`,
    );
  }
  const rawIdempotencyKey = asNonEmptyString(envelope.idempotencyKey, 'idempotencyKey');
  if (rawIdempotencyKey.length > 120) {
    throw new TrustedApiError(400, 'VALIDATION_ERROR', 'idempotencyKey must be at most 120 characters.');
  }
  // Scope idempotency keys strictly by verified organisation + actor UID so two organisations
  // or actors choosing identical client keys can never collide or leak committed doc IDs.
  const actorOrgScopeHash = computePayloadHash({
    organizationId: actor.organizationId,
    actorUid: actor.uid,
  });
  const idempotencyKey = `${actorOrgScopeHash}_${rawIdempotencyKey}`;
  const payload = (envelope.payload && typeof envelope.payload === 'object'
    ? envelope.payload
    : {}) as Record<string, unknown>;

  try {
    switch (op) {
      case 'opening_stock': {
        assertAdmin(actor, op);
        const itemId = asNonEmptyString(payload.itemId, 'payload.itemId');
        const warehouseId = asNonEmptyString(payload.warehouseId, 'payload.warehouseId');
        const qty = asPositiveNumber(payload.qty, 'payload.qty');
        const unitCostPaise = asNonNegativeInt(payload.unitCostPaise, 'payload.unitCostPaise');
        const movementDate = asIsoDate(payload.movementDate, todayIst);
        const item = await reader.getDoc<BusinessItem>('items', itemId);
        if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
        const warehouse = await reader.getDoc<Warehouse>('warehouses', warehouseId);
        if (!warehouse) throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${warehouseId} not found.`);

        const res = await postOpeningStockTx(runner, {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `open_${item.id}_${nowMs}`,
          item,
          warehouse,
          qty,
          unitCostPaise,
          movementDate,
          reason: typeof payload.reason === 'string' ? payload.reason.trim() : 'Opening stock',
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'sales_invoice': {
        const settings = await loadSettings(reader);
        const { itemsById, fallbackCosts } = await loadItemFallbackCosts(reader, actor);
        const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
        if (rawLines.length === 0 || rawLines.length > 100) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Invoice must contain 1 to 100 lines.');
        }

        const rawPartyId = typeof payload.partyId === 'string' ? payload.partyId.trim() : '';
        const rawShopId = typeof payload.shopId === 'string' ? payload.shopId.trim() : '';
        let party: Party | null = null;
        let shop: Shop | null = null;

        if (rawPartyId) {
          party = await reader.getDoc<Party>('parties', rawPartyId);
          if (!party) {
            throw new TrustedApiError(404, 'PARTY_NOT_FOUND', `Customer party ${rawPartyId} not found.`);
          }
          assertSameOrganization(actor, party.organizationId, `Party ${rawPartyId}`);
          const resolvedShopId = rawShopId || party.linkedShopId;
          shop = await assertSalesmanShopPermission(reader, actor, resolvedShopId);
        } else if (rawShopId) {
          shop = await assertSalesmanShopPermission(reader, actor, rawShopId);
          if (!shop) {
            throw new TrustedApiError(404, 'SHOP_NOT_FOUND', `Shop ${rawShopId} not found.`);
          }
          const allParties = await reader.listCollection<Party>('parties', 2000);
          party =
            allParties.find(
              (p) =>
                p.linkedShopId === shop!.id &&
                recordBelongsToOrganization(p.organizationId, actor.organizationId),
            ) ?? null;

          if (!party) {
            const canonicalPartyId = `party_shop_${shop.id}`;
            party = {
              id: canonicalPartyId,
              organizationId: actor.organizationId,
              type: 'customer',
              name: shop.shopName,
              contactPerson: shop.ownerName || shop.shopName,
              phone: shop.phone || '',
              email: '',
              gstin: '',
              billingAddress: [shop.floorUnit, shop.street, shop.area].filter(Boolean).join(', '),
              shippingAddress: [shop.floorUnit, shop.street, shop.area].filter(Boolean).join(', '),
              city: shop.town || settings.city || '',
              pinCode: shop.pinCode || '',
              stateCode: settings.stateCode || '29',
              stateName: settings.stateName || 'Karnataka',
              creditDays: 7,
              creditLimitPaise: 0,
              openingBalancePaise: 0,
              openingBalanceSide: 'dr',
              linkedShopId: shop.id,
              notes: 'Auto-linked from Karavali Field shop',
              active: true,
              createdAtMs: nowMs,
              updatedAtMs: nowMs,
            };
            if (reader.setDoc) {
              await reader.setDoc('parties', party.id, party);
            }
          }
        } else {
          throw new TrustedApiError(
            400,
            'VALIDATION_ERROR',
            'Either payload.partyId or payload.shopId is required for sales_invoice.',
          );
        }

        // Enforce warehouse ownership strictly:
        // - Salesman MUST bill exclusively from their own assigned salesman warehouse
        // - Admin may bill from any active warehouse
        const requestedWhId = typeof payload.warehouseId === 'string' ? payload.warehouseId.trim() : '';
        let warehouse: Warehouse | null = null;
        if (actor.role === 'salesman') {
          const expectedWhId = makeSalesmanWarehouseId(actor.uid);
          if (requestedWhId && requestedWhId !== expectedWhId) {
            throw new TrustedApiError(
              403,
              'WAREHOUSE_OWNERSHIP_VIOLATION',
              'Salesman may only bill from their own assigned field stock warehouse.',
            );
          }
          warehouse = await reader.getDoc<Warehouse>('warehouses', expectedWhId);
          if (!warehouse || warehouse.kind !== 'salesman' || warehouse.assignedSalesmanUid !== actor.uid) {
            throw new TrustedApiError(
              403,
              'SALESMAN_WAREHOUSE_MISSING',
              'Assigned salesman stock warehouse was not found for this account.',
            );
          }
        } else {
          const whId = asNonEmptyString(requestedWhId, 'payload.warehouseId');
          warehouse = await reader.getDoc<Warehouse>('warehouses', whId);
          if (!warehouse) {
            throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${whId} not found.`);
          }
        }
        assertSameOrganization(actor, warehouse.organizationId, `Warehouse ${warehouse.id}`);

        // Authoritatively reconstruct lines from Firestore item master (NEVER trust client prices/taxes/totals!)
        const serverLinesInput: Array<{
          lineId: string;
          itemId: string;
          name: string;
          sku: string;
          hsnSac: string;
          unit: string;
          qty: number;
          unitPricePaise: number;
          defaultUnitPricePaise: number;
          discountPct: number;
          gstClassification: BusinessItem['gstClassification'];
          gstRatePct: number;
          trackStock: boolean;
        }> = [];

        for (let i = 0; i < rawLines.length; i++) {
          const raw = rawLines[i] as Record<string, unknown>;
          const itemId = asNonEmptyString(raw.itemId, `lines[${i}].itemId`);
          const item = itemsById.get(itemId);
          if (!item || !item.active) {
            throw new TrustedApiError(422, 'ITEM_NOT_ACTIVE', `Item ${itemId} does not exist or is inactive.`);
          }
          const qty = asPositiveNumber(raw.qty, `lines[${i}].qty`);
          const discountPct = typeof raw.discountPct === 'number' && Number.isFinite(raw.discountPct) ? raw.discountPct : 0;
          if (discountPct < 0 || discountPct > 100) {
            throw new TrustedApiError(400, 'VALIDATION_ERROR', `lines[${i}].discountPct must be 0..100.`);
          }

          // Pricing policy: Salesman MUST use authoritative sellingPricePaise from Firestore (blocks price spoofing!)
          let authoritativePricePaise = item.sellingPricePaise;
          if (actor.role === 'salesman') {
            if (
              typeof raw.unitPricePaise === 'number' &&
              raw.unitPricePaise !== item.sellingPricePaise
            ) {
              throw new TrustedApiError(
                422,
                'PRICE_TAMPER_BLOCKED',
                `Salesman cannot override authoritative price for ${item.name} (expected ${item.sellingPricePaise} paise).`,
              );
            }
          } else if (typeof raw.unitPricePaise === 'number') {
            authoritativePricePaise = asNonNegativeInt(raw.unitPricePaise, `lines[${i}].unitPricePaise`);
          }

          serverLinesInput.push({
            lineId: `ln_${i + 1}`,
            itemId: item.id,
            name: item.name,
            sku: item.sku,
            hsnSac: item.hsnSac,
            unit: item.unit,
            qty,
            unitPricePaise: authoritativePricePaise,
            defaultUnitPricePaise: item.sellingPricePaise,
            discountPct,
            gstClassification: item.gstClassification,
            gstRatePct: item.gstRatePct,
            trackStock: item.trackStock && item.kind === 'product',
          });
        }

        const invoiceDiscountPct =
          typeof payload.invoiceDiscountPct === 'number' && Number.isFinite(payload.invoiceDiscountPct)
            ? payload.invoiceDiscountPct
            : 0;
        if (invoiceDiscountPct < 0 || invoiceDiscountPct > 100) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'invoiceDiscountPct must be 0..100.');
        }

        // Enforce salesman discount cap strictly server-side
        const discCheck = validateSalesmanDiscountLimit({
          role: actor.role,
          maxSalesmanDiscountPct: settings.maxSalesmanDiscountPct ?? 5,
          invoiceDiscountPct,
          lines: serverLinesInput.map((l) => ({
            name: l.name,
            qty: l.qty,
            unitPricePaise: l.unitPricePaise,
            discountPct: l.discountPct,
          })),
        });
        if (!discCheck.valid) {
          throw new TrustedApiError(
            422,
            'DISCOUNT_POLICY_VIOLATION',
            discCheck.reason || 'Discount exceeds maximum allowed limit.',
          );
        }

        const netAfterLineDisc = serverLinesInput.reduce((acc, ln) => {
          const gross = Math.round(ln.qty * ln.unitPricePaise);
          const lineDisc = Math.round((gross * ln.discountPct) / 100);
          return acc + Math.max(0, gross - lineDisc);
        }, 0);
        const invoiceDiscountPaise = Math.round((netAfterLineDisc * invoiceDiscountPct) / 100);

        const placeOfSupplyCode =
          typeof payload.placeOfSupplyCode === 'string' && payload.placeOfSupplyCode.trim()
            ? payload.placeOfSupplyCode.trim()
            : party.stateCode || settings.stateCode;
        const placeOfSupplyName =
          typeof payload.placeOfSupplyName === 'string' && payload.placeOfSupplyName.trim()
            ? payload.placeOfSupplyName.trim()
            : party.stateName || settings.stateName;
        const taxDirection = determineTaxDirection(settings.stateCode, placeOfSupplyCode, settings.gstRegistered);
        const priceMode: PriceTaxMode = payload.priceMode === 'inclusive' ? 'inclusive' : 'exclusive';

        const totals = calculateDocumentTotals(serverLinesInput, {
          taxDirection,
          priceMode,
          invoiceDiscountPaise,
          roundOffEnabled: settings.roundOffEnabled,
        });

        // Reject client total tampering explicitly if claimedGrandTotalPaise does not match authoritative calculation
        if (
          typeof payload.claimedGrandTotalPaise === 'number' &&
          payload.claimedGrandTotalPaise !== totals.grandTotalPaise
        ) {
          throw new TrustedApiError(
            422,
            'TAMPER_DETECTED',
            `Client grandTotal (${payload.claimedGrandTotalPaise}) does not match server authoritative total (${totals.grandTotalPaise}).`,
            { authoritativeGrandTotalPaise: totals.grandTotalPaise },
          );
        }

        // Validate optional atomic initial payments (Cash / UPI / Bank)
        const rawPayments = Array.isArray(payload.initialPayments) ? payload.initialPayments : [];
        const resolvedInitialPayments: Array<{
          id: string;
          mode: PaymentMode;
          account: CashBankAccount;
          amountPaise: number;
          reference: string;
          notes?: string;
        }> = [];
        for (let i = 0; i < rawPayments.length; i++) {
          const rp = rawPayments[i] as Record<string, unknown>;
          const amt = asNonNegativeInt(rp.amountPaise, `initialPayments[${i}].amountPaise`);
          if (amt === 0) continue;
          const mode = asNonEmptyString(rp.mode, `initialPayments[${i}].mode`) as PaymentMode;
          if (!['cash', 'upi', 'bank', 'cheque', 'card'].includes(mode)) {
            throw new TrustedApiError(400, 'VALIDATION_ERROR', `Unsupported payment mode "${mode}".`);
          }
          const accountId = asNonEmptyString(rp.accountId, `initialPayments[${i}].accountId`);
          const account = await reader.getDoc<CashBankAccount>('cashBankAccounts', accountId);
          if (!account || !account.active) {
            throw new TrustedApiError(422, 'ACCOUNT_NOT_FOUND', `Cash/Bank account ${accountId} not found or inactive.`);
          }
          assertSameOrganization(actor, account.organizationId, `Cash/Bank account ${accountId}`);
          const safeIdemPrefix = sanitizeIdempotencyDocId(idempotencyKey).slice(0, 48);
          resolvedInitialPayments.push({
            id: typeof rp.id === 'string' && rp.id.trim() ? rp.id.trim() : `pay_${safeIdemPrefix}_${i + 1}`,
            mode,
            account,
            amountPaise: amt,
            reference: typeof rp.reference === 'string' ? rp.reference.trim() : '',
            notes: typeof rp.notes === 'string' ? rp.notes.trim() : undefined,
          });
        }

        const docDate = asIsoDate(payload.docDate, todayIst);
        const dueDate = asIsoDate(payload.dueDate, docDate);
        const docId =
          typeof payload.id === 'string' && payload.id.trim()
            ? payload.id.trim()
            : `inv_${sanitizeIdempotencyDocId(idempotencyKey).slice(0, 60)}`;

        // Always derive salesman attribution from verified token for salesman actors
        const effectiveSalesmanUid =
          actor.role === 'salesman'
            ? actor.uid
            : typeof payload.salesmanUid === 'string' && payload.salesmanUid.trim()
              ? payload.salesmanUid.trim()
              : undefined;
        const effectiveSalesmanName =
          actor.role === 'salesman'
            ? actor.displayName
            : typeof payload.salesmanName === 'string' && payload.salesmanName.trim()
              ? payload.salesmanName.trim()
              : undefined;

        const invoiceDraft: SalesDocument = {
          id: docId,
          organizationId: actor.organizationId,
          docType: 'invoice',
          docNumber: '',
          financialYear: getIndianFinancialYear(docDate, settings.fyStartMonth),
          docDate,
          dueDate,
          status: 'draft',
          partyId: party.id,
          partySnapshot: makePartySnapshot(party),
          sellerSnapshot: makeSellerSnapshot(settings),
          placeOfSupplyCode,
          placeOfSupplyName,
          taxDirection,
          priceMode,
          warehouseId: warehouse.id,
          lines: totals.lines,
          subtotalPaise: totals.subtotalPaise,
          lineDiscountPaise: totals.lineDiscountPaise,
          invoiceDiscountPct,
          invoiceDiscountPaise: totals.invoiceDiscountPaise,
          taxableTotalPaise: totals.taxableTotalPaise,
          cgstTotalPaise: totals.cgstTotalPaise,
          sgstTotalPaise: totals.sgstTotalPaise,
          igstTotalPaise: totals.igstTotalPaise,
          taxTotalPaise: totals.taxTotalPaise,
          roundOffPaise: totals.roundOffPaise,
          grandTotalPaise: totals.grandTotalPaise,
          paidPaise: 0,
          balancePaise: totals.grandTotalPaise,
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          convertedFromId: typeof payload.convertedFromId === 'string' && payload.convertedFromId.trim() ? payload.convertedFromId.trim() : undefined,
          convertedFromType:
            payload.convertedFromType === 'quotation' ||
            payload.convertedFromType === 'sales_order' ||
            payload.convertedFromType === 'delivery_challan'
              ? payload.convertedFromType
              : undefined,
          salesmanUid: effectiveSalesmanUid,
          salesmanName: effectiveSalesmanName,
          routeId: shop?.routeId ?? (typeof payload.routeId === 'string' ? payload.routeId : undefined),
          shopId: shop?.id ?? (rawShopId || undefined),
          isPosSale: Boolean(payload.isPosSale),
          createdByUid: actor.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        const res = await postSalesInvoiceTx(runner, {
          invoiceDraft,
          settings,
          warehouse,
          itemFallbackCosts: fallbackCosts,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          initialPayments: resolvedInitialPayments,
          nowMs,
        });

        return {
          ok: true,
          operation: op,
          ...res,
          authoritativeGrandTotalPaise: totals.grandTotalPaise,
          actorUid: actor.uid,
          actorRole: actor.role,
        };
      }

      case 'purchase_bill': {
        assertAdmin(actor, op);
        const settings = await loadSettings(reader);
        const { itemsById } = await loadItemFallbackCosts(reader);
        const partyId = asNonEmptyString(payload.partyId, 'payload.partyId');
        const party = await reader.getDoc<Party>('parties', partyId);
        if (!party) throw new TrustedApiError(404, 'PARTY_NOT_FOUND', `Supplier party ${partyId} not found.`);
        const warehouseId = asNonEmptyString(payload.warehouseId, 'payload.warehouseId');
        const warehouse = await reader.getDoc<Warehouse>('warehouses', warehouseId);
        if (!warehouse) throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${warehouseId} not found.`);
        const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
        if (rawLines.length === 0 || rawLines.length > 100) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Purchase bill must contain 1 to 100 lines.');
        }

        const lineInputs = rawLines.map((rawObj, idx) => {
          const raw = rawObj as Record<string, unknown>;
          const itemId = asNonEmptyString(raw.itemId, `lines[${idx}].itemId`);
          const item = itemsById.get(itemId);
          if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
          const qty = asPositiveNumber(raw.qty, `lines[${idx}].qty`);
          const unitPricePaise =
            typeof raw.unitPricePaise === 'number'
              ? asNonNegativeInt(raw.unitPricePaise, `lines[${idx}].unitPricePaise`)
              : item.purchaseCostPaise;
          return {
            lineId: `pln_${idx + 1}`,
            itemId: item.id,
            name: item.name,
            sku: item.sku,
            hsnSac: item.hsnSac,
            unit: item.unit,
            qty,
            unitPricePaise,
            discountPct: typeof raw.discountPct === 'number' ? raw.discountPct : 0,
            gstClassification: item.gstClassification,
            gstRatePct: item.gstRatePct,
            trackStock: item.trackStock && item.kind === 'product',
          };
        });

        const taxDirection = determineTaxDirection(party.stateCode || settings.stateCode, settings.stateCode, settings.gstRegistered);
        const priceMode: PriceTaxMode = payload.priceMode === 'inclusive' ? 'inclusive' : 'exclusive';
        const totals = calculateDocumentTotals(lineInputs, {
          taxDirection,
          priceMode,
          invoiceDiscountPaise: asNonNegativeInt(payload.invoiceDiscountPaise ?? 0, 'invoiceDiscountPaise'),
          roundOffEnabled: settings.roundOffEnabled,
        });
        const docDate = asIsoDate(payload.docDate, todayIst);
        const dueDate = asIsoDate(payload.dueDate, docDate);
        const fy = getIndianFinancialYear(docDate, settings.fyStartMonth);
        const supplierInvoiceNo = typeof payload.supplierInvoiceNo === 'string' ? payload.supplierInvoiceNo.trim() : '';
        const billDraft: PurchaseDocument = {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `pb_${nowMs}`,
          docType: 'purchase_bill',
          docNumber: '',
          supplierInvoiceNo,
          supplierInvoiceKey: makeSupplierInvoiceKey(party.id, supplierInvoiceNo, fy),
          financialYear: fy,
          docDate,
          dueDate,
          status: 'draft',
          partyId: party.id,
          partySnapshot: makePartySnapshot(party),
          taxDirection,
          priceMode,
          warehouseId: warehouse.id,
          lines: totals.lines,
          subtotalPaise: totals.subtotalPaise,
          lineDiscountPaise: totals.lineDiscountPaise,
          invoiceDiscountPaise: totals.invoiceDiscountPaise,
          taxableTotalPaise: totals.taxableTotalPaise,
          cgstTotalPaise: totals.cgstTotalPaise,
          sgstTotalPaise: totals.sgstTotalPaise,
          igstTotalPaise: totals.igstTotalPaise,
          taxTotalPaise: totals.taxTotalPaise,
          roundOffPaise: totals.roundOffPaise,
          grandTotalPaise: totals.grandTotalPaise,
          paidPaise: 0,
          balancePaise: totals.grandTotalPaise,
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          stockAlreadyReceived: Boolean(payload.stockAlreadyReceived),
          createdByUid: actor.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        const res = await postPurchaseBillTx(runner, {
          billDraft,
          settings,
          warehouse,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return {
          ok: true,
          operation: op,
          ...res,
          authoritativeGrandTotalPaise: totals.grandTotalPaise,
          actorUid: actor.uid,
          actorRole: actor.role,
        };
      }

      case 'credit_note': {
        const settings = await loadSettings(reader);
        const { itemsById, fallbackCosts } = await loadItemFallbackCosts(reader);
        const originalInvoiceId = typeof payload.originalInvoiceId === 'string' ? payload.originalInvoiceId.trim() : '';
        let origInv: SalesDocument | null = null;
        if (originalInvoiceId) {
          origInv = await reader.getDoc<SalesDocument>('salesDocuments', originalInvoiceId);
          if (!origInv) {
            throw new TrustedApiError(404, 'ORIGINAL_INVOICE_NOT_FOUND', `Original invoice ${originalInvoiceId} not found.`);
          }
        }

        if (actor.role === 'salesman') {
          if (!origInv) {
            throw new TrustedApiError(403, 'ORIGINAL_INVOICE_REQUIRED', 'Salesman credit notes must reference an existing invoice.');
          }
          const ownerUid = origInv.salesmanUid || origInv.createdByUid;
          if (ownerUid !== actor.uid) {
            throw new TrustedApiError(403, 'CROSS_SALESMAN_FORBIDDEN', 'Salesman can only create returns against their own invoices.');
          }
        }

        const partyId = origInv ? origInv.partyId : asNonEmptyString(payload.partyId, 'payload.partyId');
        const party = await reader.getDoc<Party>('parties', partyId);
        if (!party) throw new TrustedApiError(404, 'PARTY_NOT_FOUND', `Customer party ${partyId} not found.`);

        const warehouses = await reader.listCollection<Warehouse>('warehouses', 200);
        const targetWhId =
          actor.role === 'salesman'
            ? makeSalesmanWarehouseId(actor.uid)
            : typeof payload.warehouseId === 'string' && payload.warehouseId.trim()
              ? payload.warehouseId.trim()
              : origInv?.warehouseId || getMainWarehouse(warehouses)?.id || '';
        const warehouse = warehouses.find((w) => w.id === targetWhId);
        if (!warehouse) throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${targetWhId} not found.`);

        const quarantineWarehouse = getQuarantineWarehouse(warehouses);
        const returnCondition: ReturnStockCondition =
          payload.returnCondition === 'damaged' ||
          payload.returnCondition === 'quarantine' ||
          payload.returnCondition === 'lost'
            ? payload.returnCondition
            : 'saleable';
        const restockOnReturn = returnCondition === 'saleable' ? payload.restockOnReturn !== false : false;

        const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
        if (rawLines.length === 0 || rawLines.length > 100) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Credit note must contain 1 to 100 lines.');
        }

        const origLinePriceByItem = new Map<string, number>();
        if (origInv) {
          for (const ol of origInv.lines) {
            origLinePriceByItem.set(ol.itemId, ol.unitPricePaise);
          }
        }

        const lineInputs = rawLines.map((rawObj, idx) => {
          const raw = rawObj as Record<string, unknown>;
          const itemId = asNonEmptyString(raw.itemId, `lines[${idx}].itemId`);
          const item = itemsById.get(itemId);
          if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
          const qty = asPositiveNumber(raw.qty, `lines[${idx}].qty`);
          const unitPricePaise = origLinePriceByItem.get(item.id) ?? item.sellingPricePaise;
          return {
            lineId: `cn_ln_${idx + 1}`,
            itemId: item.id,
            name: item.name,
            sku: item.sku,
            hsnSac: item.hsnSac,
            unit: item.unit,
            qty,
            unitPricePaise,
            discountPct: 0,
            gstClassification: item.gstClassification,
            gstRatePct: item.gstRatePct,
            trackStock: item.trackStock && item.kind === 'product',
          };
        });

        // Compute authoritative priorReturnedQtyByItem from all posted credit notes for this original invoice
        let priorReturnedQtyByItem: Record<string, number> | undefined;
        if (origInv) {
          const allSalesDocs = await reader.listCollection<SalesDocument>('salesDocuments', 3000);
          priorReturnedQtyByItem = computePriorReturnedQtyByItem(allSalesDocs, origInv.id);
        }

        const placeOfSupplyCode = origInv?.placeOfSupplyCode || party.stateCode || settings.stateCode;
        const placeOfSupplyName = origInv?.placeOfSupplyName || party.stateName || settings.stateName;
        const taxDirection = origInv?.taxDirection || determineTaxDirection(settings.stateCode, placeOfSupplyCode, settings.gstRegistered);
        const totals = calculateDocumentTotals(lineInputs, {
          taxDirection,
          priceMode: origInv?.priceMode || 'exclusive',
          invoiceDiscountPaise: 0,
          roundOffEnabled: settings.roundOffEnabled,
        });

        const docDate = asIsoDate(payload.docDate, todayIst);
        const creditNoteDraft: SalesDocument = {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `cn_${nowMs}`,
          docType: 'credit_note',
          docNumber: '',
          financialYear: getIndianFinancialYear(docDate, settings.fyStartMonth),
          docDate,
          dueDate: docDate,
          status: 'draft',
          partyId: party.id,
          partySnapshot: makePartySnapshot(party),
          sellerSnapshot: makeSellerSnapshot(settings),
          placeOfSupplyCode,
          placeOfSupplyName,
          taxDirection,
          priceMode: origInv?.priceMode || 'exclusive',
          warehouseId: warehouse.id,
          lines: totals.lines,
          subtotalPaise: totals.subtotalPaise,
          lineDiscountPaise: totals.lineDiscountPaise,
          invoiceDiscountPaise: totals.invoiceDiscountPaise,
          taxableTotalPaise: totals.taxableTotalPaise,
          cgstTotalPaise: totals.cgstTotalPaise,
          sgstTotalPaise: totals.sgstTotalPaise,
          igstTotalPaise: totals.igstTotalPaise,
          taxTotalPaise: totals.taxTotalPaise,
          roundOffPaise: totals.roundOffPaise,
          grandTotalPaise: totals.grandTotalPaise,
          paidPaise: 0,
          balancePaise: totals.grandTotalPaise,
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          originalInvoiceId: origInv?.id,
          restockOnReturn,
          returnCondition,
          returnReason: typeof payload.returnReason === 'string' ? payload.returnReason.trim() : '',
          salesmanUid: actor.role === 'salesman' ? actor.uid : origInv?.salesmanUid,
          salesmanName: actor.role === 'salesman' ? actor.displayName : origInv?.salesmanName,
          shopId: origInv?.shopId,
          createdByUid: actor.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        const res = await postCreditNoteTx(runner, {
          creditNoteDraft,
          settings,
          warehouse,
          quarantineWarehouse,
          priorReturnedQtyByItem,
          itemFallbackCosts: fallbackCosts,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return {
          ok: true,
          operation: op,
          ...res,
          authoritativeGrandTotalPaise: totals.grandTotalPaise,
          actorUid: actor.uid,
          actorRole: actor.role,
        };
      }

      case 'debit_note': {
        assertAdmin(actor, op);
        const settings = await loadSettings(reader);
        const { itemsById } = await loadItemFallbackCosts(reader);
        const partyId = asNonEmptyString(payload.partyId, 'payload.partyId');
        const party = await reader.getDoc<Party>('parties', partyId);
        if (!party) throw new TrustedApiError(404, 'PARTY_NOT_FOUND', `Supplier party ${partyId} not found.`);
        const warehouseId = asNonEmptyString(payload.warehouseId, 'payload.warehouseId');
        const warehouse = await reader.getDoc<Warehouse>('warehouses', warehouseId);
        if (!warehouse) throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${warehouseId} not found.`);
        const rawLines = Array.isArray(payload.lines) ? payload.lines : [];
        if (rawLines.length === 0 || rawLines.length > 100) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Debit note must contain 1 to 100 lines.');
        }

        const lineInputs = rawLines.map((rawObj, idx) => {
          const raw = rawObj as Record<string, unknown>;
          const itemId = asNonEmptyString(raw.itemId, `lines[${idx}].itemId`);
          const item = itemsById.get(itemId);
          if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
          const qty = asPositiveNumber(raw.qty, `lines[${idx}].qty`);
          const unitPricePaise =
            typeof raw.unitPricePaise === 'number'
              ? asNonNegativeInt(raw.unitPricePaise, `lines[${idx}].unitPricePaise`)
              : item.purchaseCostPaise;
          return {
            lineId: `dn_ln_${idx + 1}`,
            itemId: item.id,
            name: item.name,
            sku: item.sku,
            hsnSac: item.hsnSac,
            unit: item.unit,
            qty,
            unitPricePaise,
            discountPct: 0,
            gstClassification: item.gstClassification,
            gstRatePct: item.gstRatePct,
            trackStock: item.trackStock && item.kind === 'product',
          };
        });

        const taxDirection = determineTaxDirection(party.stateCode || settings.stateCode, settings.stateCode, settings.gstRegistered);
        const totals = calculateDocumentTotals(lineInputs, {
          taxDirection,
          priceMode: 'exclusive',
          invoiceDiscountPaise: 0,
          roundOffEnabled: settings.roundOffEnabled,
        });
        const docDate = asIsoDate(payload.docDate, todayIst);
        const fy = getIndianFinancialYear(docDate, settings.fyStartMonth);
        const supplierInvoiceNo = typeof payload.supplierInvoiceNo === 'string' ? payload.supplierInvoiceNo.trim() : '';
        const debitNoteDraft: PurchaseDocument = {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `dn_${nowMs}`,
          docType: 'debit_note',
          docNumber: '',
          supplierInvoiceNo,
          supplierInvoiceKey: makeSupplierInvoiceKey(party.id, supplierInvoiceNo, fy),
          financialYear: fy,
          docDate,
          dueDate: docDate,
          status: 'draft',
          partyId: party.id,
          partySnapshot: makePartySnapshot(party),
          taxDirection,
          priceMode: 'exclusive',
          warehouseId: warehouse.id,
          lines: totals.lines,
          subtotalPaise: totals.subtotalPaise,
          lineDiscountPaise: totals.lineDiscountPaise,
          invoiceDiscountPaise: totals.invoiceDiscountPaise,
          taxableTotalPaise: totals.taxableTotalPaise,
          cgstTotalPaise: totals.cgstTotalPaise,
          sgstTotalPaise: totals.sgstTotalPaise,
          igstTotalPaise: totals.igstTotalPaise,
          taxTotalPaise: totals.taxTotalPaise,
          roundOffPaise: totals.roundOffPaise,
          grandTotalPaise: totals.grandTotalPaise,
          paidPaise: 0,
          balancePaise: totals.grandTotalPaise,
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          originalBillId: typeof payload.originalBillId === 'string' ? payload.originalBillId.trim() : undefined,
          createdByUid: actor.uid,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        const res = await postDebitNoteTx(runner, {
          debitNoteDraft,
          settings,
          warehouse,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return {
          ok: true,
          operation: op,
          ...res,
          authoritativeGrandTotalPaise: totals.grandTotalPaise,
          actorUid: actor.uid,
          actorRole: actor.role,
        };
      }

      case 'payment': {
        const direction = payload.direction === 'out' ? 'out' : 'in';
        if (actor.role === 'salesman' && direction !== 'in') {
          throw new TrustedApiError(403, 'ROLE_FORBIDDEN', 'Salesman may only record inbound customer payments.');
        }

        const partyId = asNonEmptyString(payload.partyId, 'payload.partyId');
        const party = await reader.getDoc<Party>('parties', partyId);
        if (!party) throw new TrustedApiError(404, 'PARTY_NOT_FOUND', `Party ${partyId} not found.`);

        const accountId = asNonEmptyString(payload.accountId, 'payload.accountId');
        const account = await reader.getDoc<CashBankAccount>('cashBankAccounts', accountId);
        if (!account || !account.active) {
          throw new TrustedApiError(422, 'ACCOUNT_NOT_FOUND', `Cash/Bank account ${accountId} not found or inactive.`);
        }

        const mode = asNonEmptyString(payload.mode, 'payload.mode') as PaymentMode;
        if (!['cash', 'upi', 'bank', 'cheque', 'card'].includes(mode)) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', `Invalid payment mode "${mode}".`);
        }
        const amountPaise = asNonNegativeInt(payload.amountPaise, 'payload.amountPaise');
        if (amountPaise <= 0) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Payment amount must be positive.');
        }

        const rawAllocs = Array.isArray(payload.allocations) ? payload.allocations : [];
        const allocations: Array<{ docId: string; docKind: 'sales_invoice' | 'purchase_bill'; amountPaise: number }> = [];
        for (let i = 0; i < rawAllocs.length; i++) {
          const a = rawAllocs[i] as Record<string, unknown>;
          const docKind = a.docKind === 'purchase_bill' ? 'purchase_bill' : 'sales_invoice';
          const docId = asNonEmptyString(a.docId, `allocations[${i}].docId`);
          const allocAmt = asNonNegativeInt(a.amountPaise, `allocations[${i}].amountPaise`);
          if (actor.role === 'salesman') {
            if (docKind !== 'sales_invoice') {
              throw new TrustedApiError(403, 'ROLE_FORBIDDEN', 'Salesman cannot allocate payments to purchase bills.');
            }
            const inv = await reader.getDoc<SalesDocument>('salesDocuments', docId);
            if (!inv) throw new TrustedApiError(404, 'INVOICE_NOT_FOUND', `Invoice ${docId} not found.`);
            const ownerUid = inv.salesmanUid || inv.createdByUid;
            if (ownerUid !== actor.uid) {
              throw new TrustedApiError(403, 'CROSS_SALESMAN_FORBIDDEN', 'Salesman can only record collections against their own invoices.');
            }
          }
          allocations.push({ docId, docKind, amountPaise: allocAmt });
        }

        if (actor.role === 'salesman' && allocations.length === 0) {
          throw new TrustedApiError(403, 'ALLOCATION_REQUIRED', 'Salesman collections must be allocated to one of their own invoices.');
        }

        const res = await postPaymentTx(runner, {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `pay_${nowMs}`,
          direction,
          paymentDate: asIsoDate(payload.paymentDate, todayIst),
          party,
          mode,
          account,
          reference: typeof payload.reference === 'string' ? payload.reference.trim() : '',
          amountPaise,
          allocations,
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'expense': {
        assertAdmin(actor, op);
        const kind = payload.kind === 'other_income' ? 'other_income' : 'expense';
        const category = asNonEmptyString(payload.category, 'payload.category');
        const accountId = asNonEmptyString(payload.accountId, 'payload.accountId');
        const account = await reader.getDoc<CashBankAccount>('cashBankAccounts', accountId);
        if (!account || !account.active) {
          throw new TrustedApiError(422, 'ACCOUNT_NOT_FOUND', `Cash/Bank account ${accountId} not found.`);
        }
        const amountPaise = asNonNegativeInt(payload.amountPaise, 'payload.amountPaise');
        const gstPaise = asNonNegativeInt(payload.gstPaise ?? 0, 'payload.gstPaise');
        const totalPaise = amountPaise + gstPaise;
        if (totalPaise <= 0) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'Expense total must be positive.');
        }
        const entryDate = asIsoDate(payload.entryDate, todayIst);
        const halfGst = Math.floor(gstPaise / 2);
        const expense: ExpenseRecord = {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `exp_${nowMs}`,
          kind,
          entryNumber: '',
          financialYear: getIndianFinancialYear(entryDate),
          entryDate,
          category,
          partyName: typeof payload.vendorOrSource === 'string' ? payload.vendorOrSource.trim() : '',
          paymentMode: (typeof payload.mode === 'string' ? payload.mode : 'cash') as PaymentMode,
          accountId: account.id,
          accountName: account.name,
          taxablePaise: amountPaise,
          gstRatePct: typeof payload.gstRatePct === 'number' && Number.isFinite(payload.gstRatePct) ? payload.gstRatePct : 0,
          taxDirection: gstPaise > 0 ? 'intra_state' : 'exempt',
          cgstPaise: halfGst,
          sgstPaise: gstPaise - halfGst,
          igstPaise: 0,
          totalPaise,
          reference: typeof payload.reference === 'string' ? payload.reference.trim() : '',
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          status: 'posted',
          createdByUid: actor.uid,
          createdAtMs: nowMs,
        };
        const res = await postExpenseTx(runner, {
          expense,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'cash_transfer': {
        assertAdmin(actor, op);
        const fromAccountId = asNonEmptyString(payload.fromAccountId, 'payload.fromAccountId');
        const toAccountId = asNonEmptyString(payload.toAccountId, 'payload.toAccountId');
        const fromAccount = await reader.getDoc<CashBankAccount>('cashBankAccounts', fromAccountId);
        const toAccount = await reader.getDoc<CashBankAccount>('cashBankAccounts', toAccountId);
        if (!fromAccount || !toAccount) {
          throw new TrustedApiError(404, 'ACCOUNT_NOT_FOUND', 'Source or destination cash/bank account not found.');
        }
        const amountPaise = asNonNegativeInt(payload.amountPaise, 'payload.amountPaise');
        const res = await postCashTransferTx(runner, {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `trf_${nowMs}`,
          transferDate: asIsoDate(payload.transferDate, todayIst),
          fromAccount,
          toAccount,
          amountPaise,
          reference: typeof payload.reference === 'string' ? payload.reference.trim() : '',
          notes: typeof payload.notes === 'string' ? payload.notes.trim() : '',
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'stock_adjustment': {
        assertAdmin(actor, op);
        const settings = await loadSettings(reader);
        const itemId = asNonEmptyString(payload.itemId, 'payload.itemId');
        const warehouseId = asNonEmptyString(payload.warehouseId, 'payload.warehouseId');
        const reason = asNonEmptyString(payload.reason, 'payload.reason');
        if (typeof payload.qtyDelta !== 'number' || !Number.isFinite(payload.qtyDelta) || payload.qtyDelta === 0) {
          throw new TrustedApiError(400, 'VALIDATION_ERROR', 'payload.qtyDelta must be a non-zero number.');
        }
        const item = await reader.getDoc<BusinessItem>('items', itemId);
        if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
        const warehouse = await reader.getDoc<Warehouse>('warehouses', warehouseId);
        if (!warehouse) throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', `Warehouse ${warehouseId} not found.`);
        const unitCostPaise =
          typeof payload.unitCostPaise === 'number'
            ? asNonNegativeInt(payload.unitCostPaise, 'payload.unitCostPaise')
            : item.purchaseCostPaise;

        const res = await postStockAdjustmentTx(runner, {
          id: typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : `adj_${nowMs}`,
          item,
          warehouse,
          qtyDelta: payload.qtyDelta,
          unitCostPaise,
          movementDate: asIsoDate(payload.movementDate, todayIst),
          reason,
          allowNegativeStock: settings.allowNegativeStock,
          idempotencyKey,
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'stock_allocation': {
        assertAdmin(actor, op);
        const settings = await loadSettings(reader);
        const itemId = asNonEmptyString(payload.itemId, 'payload.itemId');
        const salesmanUid = asNonEmptyString(payload.salesmanUid, 'payload.salesmanUid');
        const qty = asPositiveNumber(payload.qty, 'payload.qty');
        const item = await reader.getDoc<BusinessItem>('items', itemId);
        if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
        if (!recordBelongsToOrganization(item.organizationId, actor.organizationId)) {
          throw new TrustedApiError(403, 'ORGANIZATION_MISMATCH', 'Cannot allocate an item from another organisation.');
        }

        const targetUser = await reader.getDoc<{
          name?: string;
          role?: string;
          active?: boolean;
          organizationId?: string;
        }>('users', salesmanUid);
        if (!targetUser || targetUser.active === false || targetUser.role !== 'salesman') {
          throw new TrustedApiError(422, 'INVALID_SALESMAN', `Active salesman ${salesmanUid} not found.`);
        }
        if (!recordBelongsToOrganization(targetUser.organizationId, actor.organizationId)) {
          throw new TrustedApiError(
            403,
            'ORGANIZATION_MISMATCH',
            'Cannot allocate stock to a salesman belonging to another organisation.',
          );
        }

        const warehouses = (await reader.listCollection<Warehouse>('warehouses', 200)).filter((w) =>
          recordBelongsToOrganization(w.organizationId, actor.organizationId),
        );
        const fromWhId = typeof payload.fromWarehouseId === 'string' && payload.fromWarehouseId.trim() ? payload.fromWarehouseId.trim() : '';
        const fromWarehouse = fromWhId
          ? warehouses.find((w) => w.id === fromWhId)
          : getMainWarehouse(warehouses);
        if (!fromWarehouse) {
          throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', 'Source main warehouse not found in your organisation.');
        }

        const { warehouse: toWarehouseRaw, created } = findOrCreateSalesmanWarehouse(
          warehouses,
          salesmanUid,
          targetUser.name || salesmanUid,
          nowMs,
        );
        const toWarehouse: Warehouse = {
          ...toWarehouseRaw,
          organizationId: toWarehouseRaw.organizationId || actor.organizationId,
        };
        if (created && reader.setDoc) {
          await reader.setDoc('warehouses', toWarehouse.id, toWarehouse);
        }

        const res = await postStockTransferTx(runner, {
          transferPairId:
            typeof payload.transferPairId === 'string' && payload.transferPairId.trim()
              ? payload.transferPairId.trim()
              : `alloc_${nowMs}`,
          item,
          fromWarehouse,
          toWarehouse,
          qty,
          movementDate: asIsoDate(payload.movementDate, todayIst),
          reason:
            typeof payload.reason === 'string' && payload.reason.trim()
              ? payload.reason.trim()
              : `Stock allocation to ${toWarehouse.name}`,
          allowNegativeStock: settings.allowNegativeStock,
          idempotencyKey,
          actorUid: actor.uid,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'unsold_stock_return': {
        const settings = await loadSettings(reader);
        const itemId = asNonEmptyString(payload.itemId, 'payload.itemId');
        const qty = asPositiveNumber(payload.qty, 'payload.qty');
        const item = await reader.getDoc<BusinessItem>('items', itemId);
        if (!item) throw new TrustedApiError(404, 'ITEM_NOT_FOUND', `Item ${itemId} not found.`);
        if (!recordBelongsToOrganization(item.organizationId, actor.organizationId)) {
          throw new TrustedApiError(403, 'ORGANIZATION_MISMATCH', 'Item does not belong to your organisation.');
        }

        const warehouses = (await reader.listCollection<Warehouse>('warehouses', 200)).filter((w) =>
          recordBelongsToOrganization(w.organizationId, actor.organizationId),
        );
        const mainWarehouse = getMainWarehouse(warehouses);
        if (!mainWarehouse) {
          throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', 'Main warehouse not found in your organisation.');
        }

        let fromWarehouse: Warehouse | undefined;
        if (actor.role === 'salesman') {
          const ownWhId = makeSalesmanWarehouseId(actor.uid);
          if (typeof payload.fromWarehouseId === 'string' && payload.fromWarehouseId.trim() && payload.fromWarehouseId.trim() !== ownWhId) {
            throw new TrustedApiError(
              403,
              'WAREHOUSE_OWNERSHIP_VIOLATION',
              'Salesman may only return unsold stock from their own assigned warehouse.',
            );
          }
          fromWarehouse = warehouses.find((w) => w.id === ownWhId && w.assignedSalesmanUid === actor.uid);
        } else {
          const requestedFrom = asNonEmptyString(payload.fromWarehouseId, 'payload.fromWarehouseId');
          fromWarehouse = warehouses.find((w) => w.id === requestedFrom && w.kind === 'salesman');
        }
        if (!fromWarehouse) {
          throw new TrustedApiError(404, 'WAREHOUSE_NOT_FOUND', 'Salesman source warehouse not found.');
        }

        const res = await postStockTransferTx(runner, {
          transferPairId:
            typeof payload.transferPairId === 'string' && payload.transferPairId.trim()
              ? payload.transferPairId.trim()
              : `ret_unsold_${nowMs}`,
          item,
          fromWarehouse,
          toWarehouse: mainWarehouse,
          qty,
          movementDate: asIsoDate(payload.movementDate, todayIst),
          reason:
            typeof payload.reason === 'string' && payload.reason.trim()
              ? payload.reason.trim()
              : `Unsold stock return from ${fromWarehouse.name}`,
          allowNegativeStock: settings.allowNegativeStock,
          idempotencyKey,
          actorUid: actor.uid,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }

      case 'journal_reversal': {
        assertAdmin(actor, op);
        const originalJournalId = asNonEmptyString(payload.originalJournalId, 'payload.originalJournalId');
        const res = await reverseJournalTx(runner, {
          originalJournalId,
          reversalDate: asIsoDate(payload.reversalDate, todayIst),
          actorUid: actor.uid,
          actorName: actor.displayName,
          nowMs,
        });
        return { ok: true, operation: op, ...res, actorUid: actor.uid, actorRole: actor.role };
      }
    }
  } catch (err) {
    throw mapTransactionError(err);
  }
}
