/**
 * Phase 5.6 — Scoped Authenticated Salesman Read APIs (Safe Read Models).
 *
 * Closes the Phase 5.5 Salesman read-permission gap without weakening Firestore rules:
 * - All 18 Business collections remain Admin-only in Firestore rules.
 * - Authenticated Salesmen read strictly through server-filtered endpoints.
 * - `salesmanUid` is ALWAYS derived from the verified Firebase Auth token (`actor.uid`).
 * - Conflicting query parameters (`?salesmanUid=other`) are rejected with HTTP 403 for non-admins.
 * - Responses return explicit SAFE DTOs that NEVER include `purchaseCostPaise`, `avgUnitCostPaise`,
 *   `totalValuePaise`, `unitCostPaise`, `valueDeltaPaise`, supplier bills, journals, or other salesmen's data.
 */

import type {
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  Party,
  PaymentRecord,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes.ts';
import type { RoutePlan, Shop } from '../types.ts';
import type { StockBalanceRecord } from '../utils/businessTransactions.ts';
import {
  buildDistributorSalesReport,
  buildSalesmanStockReconciliation,
  makeSalesmanWarehouseId,
  type SalesmanStockReconciliationRow,
} from '../utils/distributorOps.ts';
import { getIndiaDateString } from '../utils/routes.ts';
import { recordBelongsToOrganization } from '../utils/organization.ts';
import type { KaravaliActor } from './authMiddleware.ts';
import type { ServerDataReader } from './firebaseAdmin.ts';
import { TrustedApiError } from './trustedPostingService.ts';

export interface SafeSalesmanCatalogItem {
  id: string;
  kind: BusinessItem['kind'];
  name: string;
  sku: string;
  barcode: string;
  unit: string;
  hsnSac: string;
  category: string;
  gstClassification: BusinessItem['gstClassification'];
  gstRatePct: number;
  sellingPricePaise: number;
  defaultDiscountPct: number;
  priceTaxMode: 'exclusive' | 'inclusive';
  trackStock: boolean;
  minStock: number;
  availableQtyInMyWarehouse: number;
}

export interface SafeSalesmanAccount {
  id: string;
  name: string;
  kind: CashBankAccount['kind'];
  accountNumberMasked: string;
}

export interface SafeSalesmanMovement {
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
}

export interface SafeSalesmanDocument {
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
}

export interface SafeSalesmanPayment {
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
}

function resolveTargetSalesmanUid(actor: KaravaliActor, querySalesmanUid?: unknown): string {
  const requested = typeof querySalesmanUid === 'string' && querySalesmanUid.trim() ? querySalesmanUid.trim() : undefined;
  if (actor.role === 'salesman') {
    if (requested && requested !== actor.uid) {
      throw new TrustedApiError(
        403,
        'CROSS_SALESMAN_ACCESS_DENIED',
        'Salesman cannot query another salesman’s stock, sales, or summaries.',
      );
    }
    return actor.uid;
  }
  return requested || actor.uid;
}

function clampLimit(raw: unknown, defaultLimit = 50, maxLimit = 200): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : defaultLimit;
  if (!Number.isFinite(n) || n < 1) return defaultLimit;
  return Math.min(Math.floor(n), maxLimit);
}

function clampOffset(raw: unknown): number {
  const n = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : 0;
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

export async function getSalesmanCatalog(
  reader: ServerDataReader,
  actor: KaravaliActor,
  query: Record<string, unknown> = {},
) {
  const targetUid = resolveTargetSalesmanUid(actor, query.salesmanUid);
  const myWhId = makeSalesmanWarehouseId(targetUid);
  const [settings, items, balances, accounts, warehouse] = await Promise.all([
    reader.getDoc<BusinessSettings>('businessSettings', 'default'),
    reader.listCollection<BusinessItem>('items', 1000),
    reader.listCollection<StockBalanceRecord>('stockBalances', 2000),
    reader.listCollection<CashBankAccount>('cashBankAccounts', 100),
    reader.getDoc<Warehouse>('warehouses', myWhId),
  ]);

  const orgItems = items.filter((i) => recordBelongsToOrganization(i.organizationId, actor.organizationId));
  const orgBalances = balances.filter((b) =>
    recordBelongsToOrganization((b as { organizationId?: string }).organizationId, actor.organizationId),
  );
  const orgAccounts = accounts.filter((a) => recordBelongsToOrganization(a.organizationId, actor.organizationId));
  const orgWarehouse =
    warehouse && recordBelongsToOrganization(warehouse.organizationId, actor.organizationId) ? warehouse : null;

  const qtyByItem = new Map<string, number>();
  for (const b of orgBalances) {
    if (b.warehouseId === myWhId) {
      qtyByItem.set(b.itemId, b.qtyOnHand);
    }
  }

  const safeItems: SafeSalesmanCatalogItem[] = orgItems
    .filter((i) => i.active)
    .map((i) => ({
      id: i.id,
      kind: i.kind,
      name: i.name,
      sku: i.sku,
      barcode: i.barcode,
      unit: i.unit,
      hsnSac: i.hsnSac,
      category: i.category,
      gstClassification: i.gstClassification,
      gstRatePct: i.gstRatePct,
      sellingPricePaise: i.sellingPricePaise,
      defaultDiscountPct: i.defaultDiscountPct ?? 0,
      priceTaxMode: i.priceTaxMode ?? 'exclusive',
      trackStock: i.trackStock,
      minStock: i.minStock,
      availableQtyInMyWarehouse: qtyByItem.get(i.id) ?? 0,
    }));

  const safeAccounts: SafeSalesmanAccount[] = orgAccounts
    .filter((a) => a.active)
    .map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      accountNumberMasked: a.accountNumberMasked,
    }));

  return {
    ok: true as const,
    salesmanUid: targetUid,
    organizationId: actor.organizationId,
    warehouse: orgWarehouse
      ? { id: orgWarehouse.id, name: orgWarehouse.name, code: orgWarehouse.code }
      : null,
    policy: {
      maxSalesmanDiscountPct: settings?.maxSalesmanDiscountPct ?? 5,
      gstRegistered: settings?.gstRegistered ?? true,
      sellerStateCode: settings?.stateCode ?? '29',
      roundOffEnabled: settings?.roundOffEnabled ?? true,
    },
    items: safeItems,
    accounts: safeAccounts,
  };
}

export async function getSalesmanMyStock(
  reader: ServerDataReader,
  actor: KaravaliActor,
  query: Record<string, unknown> = {},
) {
  const targetUid = resolveTargetSalesmanUid(actor, query.salesmanUid);
  const myWhId = makeSalesmanWarehouseId(targetUid);
  const date = typeof query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.date)
    ? query.date
    : getIndiaDateString();
  const limit = clampLimit(query.limit, 100, 200);

  const [warehouse, items, balances, movements] = await Promise.all([
    reader.getDoc<Warehouse>('warehouses', myWhId),
    reader.listCollection<BusinessItem>('items', 1000),
    reader.listCollection<StockBalanceRecord>('stockBalances', 2000),
    reader.listCollection<StockMovement>('stockMovements', 3000),
  ]);

  const orgItems = items.filter((i) => recordBelongsToOrganization(i.organizationId, actor.organizationId));
  const ownBalances = balances.filter(
    (b) =>
      b.warehouseId === myWhId &&
      recordBelongsToOrganization((b as { organizationId?: string }).organizationId, actor.organizationId),
  );
  const itemMap = new Map(orgItems.map((i) => [i.id, i]));
  const stockSummary = ownBalances.map((b) => {
    const it = itemMap.get(b.itemId);
    return {
      itemId: b.itemId,
      itemName: it?.name ?? b.itemId,
      sku: it?.sku ?? '',
      unit: it?.unit ?? 'PCS',
      qtyOnHand: b.qtyOnHand,
      sellingPricePaise: it?.sellingPricePaise ?? 0,
      updatedAtMs: b.updatedAtMs,
    };
  });

  const ownMovementsRaw = movements
    .filter(
      (m) =>
        m.warehouseId === myWhId &&
        recordBelongsToOrganization(m.organizationId, actor.organizationId),
    )
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const safeMovements: SafeSalesmanMovement[] = ownMovementsRaw.slice(0, limit).map((m) => ({
    id: m.id,
    itemId: m.itemId,
    itemName: m.itemName,
    sku: m.sku,
    movementType: m.movementType,
    movementDate: m.movementDate,
    qtyDelta: m.qtyDelta,
    refDocType: m.refDocType,
    refDocNumber: m.refDocNumber,
    condition: m.condition,
    reason: m.reason,
    createdAtMs: m.createdAtMs,
  }));

  const orgWarehouse =
    warehouse && recordBelongsToOrganization(warehouse.organizationId, actor.organizationId)
      ? warehouse
      : null;

  const reconciliation: SalesmanStockReconciliationRow[] = buildSalesmanStockReconciliation({
    items: orgItems,
    salesmanWarehouseId: myWhId,
    movements: ownMovementsRaw,
    date,
  });

  return {
    ok: true as const,
    salesmanUid: targetUid,
    date,
    warehouse: orgWarehouse
      ? { id: orgWarehouse.id, name: orgWarehouse.name, code: orgWarehouse.code }
      : null,
    stock: stockSummary,
    movements: safeMovements,
    totalMovements: ownMovementsRaw.length,
    reconciliation,
  };
}

export async function getSalesmanMySales(
  reader: ServerDataReader,
  actor: KaravaliActor,
  query: Record<string, unknown> = {},
) {
  const targetUid = resolveTargetSalesmanUid(actor, query.salesmanUid);
  const fromDate = typeof query.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate) ? query.fromDate : '';
  const toDate = typeof query.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate) ? query.toDate : '';
  const limit = clampLimit(query.limit, 50, 200);
  const offset = clampOffset(query.cursor ?? query.offset);

  const [allDocs, allPayments] = await Promise.all([
    reader.listCollection<SalesDocument>('salesDocuments', 3000),
    reader.listCollection<PaymentRecord>('payments', 3000),
  ]);

  const ownDocs = allDocs
    .filter((d) => {
      if (!recordBelongsToOrganization(d.organizationId, actor.organizationId)) return false;
      if (d.docType !== 'invoice' && d.docType !== 'credit_note') return false;
      if (d.status === 'draft') return false;
      const ownerUid = d.salesmanUid || d.createdByUid;
      if (ownerUid !== targetUid) return false;
      if (fromDate && d.docDate < fromDate) return false;
      if (toDate && d.docDate > toDate) return false;
      return true;
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const ownInvIds = new Set(ownDocs.filter((d) => d.docType === 'invoice').map((d) => d.id));
  const ownPayments = allPayments
    .filter((p) => {
      if (!recordBelongsToOrganization(p.organizationId, actor.organizationId)) return false;
      if (p.direction !== 'in' || p.status !== 'posted') return false;
      const matchesOwnInv = p.allocations.some((a) => a.docKind === 'sales_invoice' && ownInvIds.has(a.docId));
      const createdByOwn = p.createdByUid === targetUid && matchesOwnInv;
      if (!matchesOwnInv && !createdByOwn) return false;
      if (fromDate && p.paymentDate < fromDate) return false;
      if (toDate && p.paymentDate > toDate) return false;
      return true;
    })
    .sort((a, b) => b.createdAtMs - a.createdAtMs);

  const pagedDocs: SafeSalesmanDocument[] = ownDocs.slice(offset, offset + limit).map((d) => ({
    id: d.id,
    docType: d.docType,
    docNumber: d.docNumber,
    docDate: d.docDate,
    dueDate: d.dueDate,
    status: d.status,
    partyId: d.partyId,
    partyName: d.partySnapshot?.name ?? '',
    shopId: d.shopId,
    routeId: d.routeId,
    warehouseId: d.warehouseId,
    grandTotalPaise: d.grandTotalPaise,
    taxTotalPaise: d.taxTotalPaise,
    paidPaise: d.paidPaise,
    balancePaise: d.balancePaise,
    originalInvoiceId: d.originalInvoiceId,
    returnCondition: d.returnCondition,
    returnReason: d.returnReason,
    lines: d.lines.map((l) => ({
      itemId: l.itemId,
      name: l.name,
      sku: l.sku,
      unit: l.unit,
      qty: l.qty,
      unitPricePaise: l.unitPricePaise,
      discountPct: l.discountPct,
      gstRatePct: l.gstRatePct,
      lineTotalPaise: l.lineTotalPaise,
    })),
    createdAtMs: d.createdAtMs,
  }));

  const safePayments: SafeSalesmanPayment[] = ownPayments.slice(0, limit).map((p) => ({
    id: p.id,
    paymentNumber: p.paymentNumber,
    paymentDate: p.paymentDate,
    partyId: p.partyId,
    partyName: p.partyName,
    mode: p.mode,
    accountId: p.accountId,
    accountName: p.accountName,
    reference: p.reference,
    amountPaise: p.amountPaise,
    allocations: p.allocations,
    createdAtMs: p.createdAtMs,
  }));

  return {
    ok: true as const,
    salesmanUid: targetUid,
    totalDocuments: ownDocs.length,
    nextCursor: offset + limit < ownDocs.length ? String(offset + limit) : null,
    documents: pagedDocs,
    payments: safePayments,
  };
}

export async function getSalesmanShopHistory(
  reader: ServerDataReader,
  actor: KaravaliActor,
  query: Record<string, unknown> = {},
) {
  const targetUid = resolveTargetSalesmanUid(actor, query.salesmanUid);
  const requestedShopId = typeof query.shopId === 'string' && query.shopId.trim() ? query.shopId.trim() : undefined;

  const [routes, shops, parties, docs] = await Promise.all([
    reader.listCollection<RoutePlan>('routes', 500),
    reader.listCollection<Shop>('shops', 1000),
    reader.listCollection<Party>('parties', 1000),
    reader.listCollection<SalesDocument>('salesDocuments', 3000),
  ]);

  const orgRoutes = routes.filter((r) => recordBelongsToOrganization(r.organizationId, actor.organizationId));
  const orgShops = shops.filter((s) => recordBelongsToOrganization(s.organizationId, actor.organizationId));
  const orgParties = parties.filter((p) => recordBelongsToOrganization(p.organizationId, actor.organizationId));
  const orgDocs = docs.filter((d) => recordBelongsToOrganization(d.organizationId, actor.organizationId));

  const ownedRouteIds = new Set<string>(actor.assignedRouteIds ?? []);
  for (const r of orgRoutes) {
    if (r.salesmanUid === targetUid) ownedRouteIds.add(r.id);
  }

  const permittedShops = orgShops.filter(
    (s) => actor.role === 'admin' || (s.routeId && ownedRouteIds.has(s.routeId)) || s.createdByUid === targetUid,
  );
  const permittedShopIds = new Set(permittedShops.map((s) => s.id));

  if (requestedShopId && !permittedShopIds.has(requestedShopId)) {
    throw new TrustedApiError(403, 'SHOP_NOT_PERMITTED', 'You are not authorized to view history for this shop.');
  }

  const partyByShopId = new Map<string, Party>();
  for (const p of orgParties) {
    if (p.linkedShopId) partyByShopId.set(p.linkedShopId, p);
  }

  const filteredShops = requestedShopId
    ? permittedShops.filter((s) => s.id === requestedShopId)
    : permittedShops;

  const summaries = filteredShops.map((shop) => {
    const linkedParty = partyByShopId.get(shop.id);
    const shopDocs = orgDocs.filter((d) => {
      if (d.status === 'draft') return false;
      const ownerUid = d.salesmanUid || d.createdByUid;
      if (actor.role === 'salesman' && ownerUid !== targetUid) return false;
      return d.shopId === shop.id || (linkedParty && d.partyId === linkedParty.id);
    });
    const invoices = shopDocs.filter((d) => d.docType === 'invoice');
    const returns = shopDocs.filter((d) => d.docType === 'credit_note');
    return {
      shopId: shop.id,
      shopName: shop.shopName,
      routeId: shop.routeId ?? '',
      partyId: linkedParty?.id ?? null,
      invoiceCount: invoices.length,
      returnCount: returns.length,
      grossSalesPaise: invoices.reduce((s, d) => s + d.grandTotalPaise, 0),
      returnsPaise: returns.reduce((s, d) => s + d.grandTotalPaise, 0),
      collectedPaise: invoices.reduce((s, d) => s + d.paidPaise, 0),
      outstandingPaise: invoices.reduce((s, d) => s + d.balancePaise, 0),
      recentInvoices: invoices
        .sort((a, b) => b.createdAtMs - a.createdAtMs)
        .slice(0, 10)
        .map((d) => ({
          id: d.id,
          docNumber: d.docNumber,
          docDate: d.docDate,
          status: d.status,
          grandTotalPaise: d.grandTotalPaise,
          paidPaise: d.paidPaise,
          balancePaise: d.balancePaise,
        })),
    };
  });

  return {
    ok: true as const,
    salesmanUid: targetUid,
    shops: summaries,
  };
}

export async function getSalesmanDailySummary(
  reader: ServerDataReader,
  actor: KaravaliActor,
  query: Record<string, unknown> = {},
) {
  const targetUid = resolveTargetSalesmanUid(actor, query.salesmanUid);
  const date = typeof query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.date)
    ? query.date
    : getIndiaDateString();
  const fromDate = typeof query.fromDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.fromDate) ? query.fromDate : date;
  const toDate = typeof query.toDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(query.toDate) ? query.toDate : date;

  const [salesDocuments, payments] = await Promise.all([
    reader.listCollection<SalesDocument>('salesDocuments', 3000),
    reader.listCollection<PaymentRecord>('payments', 3000),
  ]);

  const orgSalesDocuments = salesDocuments.filter((d) =>
    recordBelongsToOrganization(d.organizationId, actor.organizationId),
  );
  const orgPayments = payments.filter((p) =>
    recordBelongsToOrganization(p.organizationId, actor.organizationId),
  );

  const report = buildDistributorSalesReport({
    salesDocs: orgSalesDocuments,
    payments: orgPayments,
    fromDate,
    toDate,
    salesmanUidFilter: targetUid,
  });

  return {
    ok: true as const,
    salesmanUid: targetUid,
    fromDate,
    toDate,
    summary: {
      invoiceCount: report.invoiceCount,
      creditNoteCount: report.creditNoteCount,
      grossSalesPaise: report.invoicedSalesPaise,
      returnsPaise: report.returnsPaise,
      netSalesPaise: report.netSalesPaise,
      cashCollectedPaise: report.cashCollectedPaise,
      upiCollectedPaise: report.upiCollectedPaise,
      bankCollectedPaise: report.bankCollectedPaise,
      totalCollectedPaise: report.totalCollectedPaise,
      creditOutstandingPaise: report.outstandingPaise,
      byProduct: report.byProduct,
      byShop: report.byShop,
    },
  };
}
