/**
 * Phase 5.5 Distributor Operations Domain Logic
 *
 * Pure, integer-paise functions for:
 * - Salesman stock location management (reusing unified Warehouse + StockMovement ledger)
 * - Inventory Custody Matrix (Main Warehouse | Salesman A | Salesman B | Quarantine | Total)
 * - Salesman Stock Breakdown & End-of-Day Stock Reconciliation (with explicit variance reporting)
 * - Salesman Discount Limit Policy Validation
 * - Customer Return Eligible Quantity Calculation
 * - Reconciled Salesman `My Sales` & Admin Consolidated Daily Sales / Collections Reports
 */
import type {
  BusinessItem,
  PaymentRecord,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes.ts';
import type { AppUser, RoutePlan, Shop } from '../types.ts';
import { computeStockPositions } from './inventory.ts';

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
}

export function makeSalesmanWarehouseId(salesmanUid: string): string {
  const safe = salesmanUid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48);
  return `wh_sm_${safe}`;
}

/**
 * Returns existing salesman stock Warehouse or constructs a deterministic one
 * reusing the existing unified Warehouse + StockMovement architecture (no second stock ledger).
 */
export function findOrCreateSalesmanWarehouse(
  warehouses: Warehouse[],
  salesmanUid: string,
  salesmanName: string,
  nowMs: number = Date.now(),
): { warehouse: Warehouse; created: boolean } {
  const targetId = makeSalesmanWarehouseId(salesmanUid);
  const existing = warehouses.find(
    (w) =>
      w.id === targetId ||
      (w.kind === 'salesman' && w.assignedSalesmanUid === salesmanUid),
  );
  if (existing) {
    return { warehouse: existing, created: false };
  }
  const initials = salesmanName
    .trim()
    .split(/\s+/)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 4) || 'SM';

  const warehouse: Warehouse = {
    id: targetId,
    name: `${salesmanName.trim() || 'Salesman'} (Field Stock)`,
    code: `SM-${initials}`,
    address: 'Salesman field custody',
    isDefault: false,
    kind: 'salesman',
    assignedSalesmanUid: salesmanUid,
    assignedSalesmanName: salesmanName.trim() || salesmanUid,
    active: true,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
  return { warehouse, created: true };
}

export function getMainWarehouse(warehouses: Warehouse[]): Warehouse | undefined {
  return (
    warehouses.find((w) => w.kind === 'main' && w.active) ??
    warehouses.find((w) => w.isDefault && w.active) ??
    warehouses.find((w) => w.kind !== 'salesman' && w.kind !== 'quarantine' && w.active) ??
    warehouses[0]
  );
}

export function getQuarantineWarehouse(warehouses: Warehouse[]): Warehouse | undefined {
  return warehouses.find((w) => w.kind === 'quarantine' && w.active);
}

export interface CustodyMatrixRow {
  itemId: string;
  itemName: string;
  sku: string;
  unit: string;
  minStock: number;
  byWarehouseId: Record<string, number>;
  mainQty: number;
  salesmanTotalQty: number;
  quarantineQty: number;
  totalQty: number;
}

/**
 * Builds the Inventory Custody Matrix strictly from the append-only StockMovement ledger.
 * Columns: Item | Main Warehouse | Salesman A | Salesman B | ... | Quarantine | Total.
 */
export function buildStockCustodyMatrix(
  items: BusinessItem[],
  warehouses: Warehouse[],
  movements: StockMovement[],
): CustodyMatrixRow[] {
  const positions = computeStockPositions(movements);
  const posMap = new Map<string, number>();
  for (const p of positions) {
    posMap.set(`${p.itemId}::${p.warehouseId}`, roundQty(p.qtyOnHand));
  }

  const mainIds = new Set(
    warehouses
      .filter((w) => w.kind === 'main' || (!w.kind && w.isDefault) || (w.kind !== 'salesman' && w.kind !== 'quarantine'))
      .map((w) => w.id),
  );
  const salesmanIds = new Set(warehouses.filter((w) => w.kind === 'salesman').map((w) => w.id));
  const quarantineIds = new Set(warehouses.filter((w) => w.kind === 'quarantine').map((w) => w.id));

  return items
    .filter((i) => i.trackStock && i.kind === 'product' && i.active)
    .map((item) => {
      const byWarehouseId: Record<string, number> = {};
      let mainQty = 0;
      let salesmanTotalQty = 0;
      let quarantineQty = 0;

      for (const wh of warehouses) {
        const qty = posMap.get(`${item.id}::${wh.id}`) ?? 0;
        byWarehouseId[wh.id] = qty;
        if (salesmanIds.has(wh.id)) salesmanTotalQty += qty;
        else if (quarantineIds.has(wh.id)) quarantineQty += qty;
        else if (mainIds.has(wh.id)) mainQty += qty;
      }

      const totalQty = roundQty(mainQty + salesmanTotalQty + quarantineQty);
      return {
        itemId: item.id,
        itemName: item.name,
        sku: item.sku,
        unit: item.unit,
        minStock: item.minStock,
        byWarehouseId,
        mainQty: roundQty(mainQty),
        salesmanTotalQty: roundQty(salesmanTotalQty),
        quarantineQty: roundQty(quarantineQty),
        totalQty,
      };
    });
}

export interface SalesmanStockReconciliationRow {
  itemId: string;
  itemName: string;
  sku: string;
  unit: string;
  openingQty: number;
  receivedQty: number;
  soldQty: number;
  customerReturnQty: number;
  unsoldReturnQty: number;
  damagedOrAdjustedQty: number;
  expectedClosingQty: number;
  actualClosingQty: number | null;
  varianceQty: number | null;
}

/**
 * Computes end-of-day salesman stock reconciliation rows for a given date (or cumulative up to date).
 * Never silently forces expected === actual; computes explicit variance = actual - expected.
 */
export function buildSalesmanStockReconciliation(params: {
  items: BusinessItem[];
  salesmanWarehouseId: string;
  movements: StockMovement[];
  date: string; // YYYY-MM-DD (IST)
  actualCountsByItemId?: Record<string, number | undefined>;
}): SalesmanStockReconciliationRow[] {
  const { items, salesmanWarehouseId, movements, date, actualCountsByItemId = {} } = params;
  const whMoves = movements.filter((m) => m.warehouseId === salesmanWarehouseId);

  const rows: SalesmanStockReconciliationRow[] = [];

  for (const item of items) {
    if (!item.trackStock || item.kind !== 'product') continue;
    const itemMoves = whMoves.filter((m) => m.itemId === item.id);
    if (itemMoves.length === 0 && actualCountsByItemId[item.id] === undefined) continue;

    let openingQty = 0;
    let receivedQty = 0;
    let soldQty = 0;
    let customerReturnQty = 0;
    let unsoldReturnQty = 0;
    let damagedOrAdjustedQty = 0;

    for (const m of itemMoves) {
      if (m.movementDate < date) {
        openingQty += m.qtyDelta;
        continue;
      }
      if (m.movementDate > date) continue;

      switch (m.movementType) {
        case 'opening':
          openingQty += m.qtyDelta;
          break;
        case 'transfer_in':
        case 'purchase_bill':
        case 'purchase_receipt':
          receivedQty += m.qtyDelta;
          break;
        case 'sale_invoice':
          soldQty += Math.abs(m.qtyDelta);
          break;
        case 'sale_return':
          customerReturnQty += m.qtyDelta;
          break;
        case 'transfer_out':
          unsoldReturnQty += Math.abs(m.qtyDelta);
          break;
        case 'adjustment_in':
        case 'adjustment_out':
        case 'purchase_return':
          damagedOrAdjustedQty += m.qtyDelta;
          break;
      }
    }

    const expectedClosingQty = roundQty(
      openingQty + receivedQty - soldQty + customerReturnQty - unsoldReturnQty + damagedOrAdjustedQty,
    );
    const rawActual = actualCountsByItemId[item.id];
    const actualClosingQty = rawActual !== undefined && Number.isFinite(rawActual) ? roundQty(rawActual) : null;
    const varianceQty = actualClosingQty !== null ? roundQty(actualClosingQty - expectedClosingQty) : null;

    rows.push({
      itemId: item.id,
      itemName: item.name,
      sku: item.sku,
      unit: item.unit,
      openingQty: roundQty(openingQty),
      receivedQty: roundQty(receivedQty),
      soldQty: roundQty(soldQty),
      customerReturnQty: roundQty(customerReturnQty),
      unsoldReturnQty: roundQty(unsoldReturnQty),
      damagedOrAdjustedQty: roundQty(damagedOrAdjustedQty),
      expectedClosingQty,
      actualClosingQty,
      varianceQty,
    });
  }

  return rows;
}

/**
 * Validates that a salesman's line/invoice discount complies with Admin-configured maxSalesmanDiscountPct.
 */
export function validateSalesmanDiscountLimit(params: {
  role: 'admin' | 'salesman';
  maxSalesmanDiscountPct: number;
  lines: Array<{ name: string; qty: number; unitPricePaise: number; discountPct: number; discountFlatPaise?: number }>;
  invoiceDiscountPct?: number;
  invoiceDiscountPaise?: number;
  subtotalPaise?: number;
}): { valid: boolean; reason?: string } {
  if (params.role === 'admin') return { valid: true };
  const limit = Math.max(0, Math.min(100, params.maxSalesmanDiscountPct ?? 0));

  for (const line of params.lines) {
    const gross = Math.round(line.qty * line.unitPricePaise);
    const effectiveLinePct =
      line.discountPct > 0
        ? line.discountPct
        : gross > 0 && (line.discountFlatPaise ?? 0) > 0
          ? ((line.discountFlatPaise ?? 0) / gross) * 100
          : 0;
    if (effectiveLinePct > limit + 0.001) {
      return {
        valid: false,
        reason: `Discount on ${line.name} (${effectiveLinePct.toFixed(1)}%) exceeds your allowed limit of ${limit}%. Ask Admin for approval.`,
      };
    }
  }

  if ((params.invoiceDiscountPct ?? 0) > limit + 0.001) {
    return {
      valid: false,
      reason: `Invoice discount (${params.invoiceDiscountPct}%) exceeds your allowed limit of ${limit}%.`,
    };
  }
  if (params.subtotalPaise && params.subtotalPaise > 0 && (params.invoiceDiscountPaise ?? 0) > 0) {
    const pct = ((params.invoiceDiscountPaise ?? 0) / params.subtotalPaise) * 100;
    if (pct > limit + 0.001) {
      return {
        valid: false,
        reason: `Invoice discount (${pct.toFixed(1)}%) exceeds your allowed limit of ${limit}%.`,
      };
    }
  }

  return { valid: true };
}

/**
 * Computes prior returned quantities per itemId across all posted credit notes referencing an original invoice.
 */
export function computePriorReturnedQtyByItem(
  salesDocs: SalesDocument[],
  originalInvoiceId: string,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const doc of salesDocs) {
    if (
      doc.docType === 'credit_note' &&
      doc.status === 'posted' &&
      doc.originalInvoiceId === originalInvoiceId
    ) {
      for (const l of doc.lines) {
        map[l.itemId] = roundQty((map[l.itemId] ?? 0) + l.qty);
      }
    }
  }
  return map;
}

export interface ProductSalesSummaryRow {
  itemId: string;
  itemName: string;
  sku: string;
  unit: string;
  qtySold: number;
  qtyReturned: number;
  netQty: number;
  grossAmountPaise: number;
  discountPaise: number;
  gstPaise: number;
  netSalesPaise: number;
  invoiceIds: string[];
}

export interface ShopSalesSummaryRow {
  partyId: string;
  shopId?: string;
  shopName: string;
  routeName: string;
  invoiceCount: number;
  invoicedPaise: number;
  returnsPaise: number;
  netSalesPaise: number;
  cashCollectedPaise: number;
  upiCollectedPaise: number;
  bankCollectedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
  invoiceIds: string[];
}

export interface SalesmanPerformanceRow {
  salesmanUid: string;
  salesmanName: string;
  invoiceCount: number;
  creditNoteCount: number;
  invoicedSalesPaise: number;
  returnsPaise: number;
  netSalesPaise: number;
  cashCollectedPaise: number;
  upiCollectedPaise: number;
  bankCollectedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
  discountTotalPaise: number;
  gstTotalPaise: number;
}

export interface DistributorSalesReport {
  fromDate: string;
  toDate: string;
  invoiceCount: number;
  creditNoteCount: number;
  invoicedSalesPaise: number;
  returnsPaise: number;
  netSalesPaise: number;
  cashCollectedPaise: number;
  upiCollectedPaise: number;
  bankCollectedPaise: number;
  totalCollectedPaise: number;
  outstandingPaise: number;
  discountTotalPaise: number;
  gstTotalPaise: number;
  invoices: SalesDocument[];
  creditNotes: SalesDocument[];
  byProduct: ProductSalesSummaryRow[];
  byShop: ShopSalesSummaryRow[];
  bySalesman: SalesmanPerformanceRow[];
}

/**
 * Reconciled Distributor Sales & Collections Report derived strictly from posted SalesDocuments & Payments.
 * Used identically for Salesman `My Sales` (filtered to logged-in salesmanUid) and Admin Consolidated Dashboard.
 */
export function buildDistributorSalesReport(params: {
  salesDocs: SalesDocument[];
  payments: PaymentRecord[];
  shops?: Shop[];
  routes?: RoutePlan[];
  users?: AppUser[];
  fromDate: string;
  toDate: string;
  salesmanUidFilter?: string;
  routeIdFilter?: string;
  shopIdFilter?: string;
  productIdFilter?: string;
  statusFilter?: 'all' | 'posted' | 'draft';
}): DistributorSalesReport {
  const {
    salesDocs,
    payments,
    routes = [],
    fromDate,
    toDate,
    salesmanUidFilter,
    routeIdFilter,
    shopIdFilter,
    productIdFilter,
    statusFilter = 'posted',
  } = params;

  const routeById = new Map(routes.map((r) => [r.id, r]));

  const matchingDocs = salesDocs.filter((d) => {
    if (d.docType !== 'invoice' && d.docType !== 'credit_note') return false;
    const statusStr = String(d.status);
    if (
      statusFilter === 'posted' &&
      (statusStr === 'draft' || statusStr === 'cancelled' || statusStr === 'converted')
    ) {
      return false;
    }
    if (statusFilter === 'draft' && d.status !== 'draft') return false;
    if (d.docDate < fromDate || d.docDate > toDate) return false;
    if (salesmanUidFilter && salesmanUidFilter !== 'all') {
      const uid = d.salesmanUid || d.createdByUid;
      if (uid !== salesmanUidFilter) return false;
    }
    if (routeIdFilter && routeIdFilter !== 'all' && d.routeId !== routeIdFilter) return false;
    if (shopIdFilter && shopIdFilter !== 'all' && d.shopId !== shopIdFilter && d.partyId !== shopIdFilter) {
      return false;
    }
    if (productIdFilter && productIdFilter !== 'all') {
      if (!d.lines.some((l) => l.itemId === productIdFilter)) return false;
    }
    return true;
  });

  const invoices = matchingDocs.filter((d) => d.docType === 'invoice');
  const creditNotes = matchingDocs.filter((d) => d.docType === 'credit_note');
  const invoiceIdSet = new Set(invoices.map((i) => i.id));

  // Attribute payment collections by invoice allocation
  const paidByInvoiceId = new Map<string, { cash: number; upi: number; bank: number }>();
  for (const pay of payments) {
    if (pay.direction !== 'in' || pay.status !== 'posted') continue;
    for (const alloc of pay.allocations) {
      if (alloc.docKind !== 'sales_invoice' || !invoiceIdSet.has(alloc.docId)) continue;
      const cur = paidByInvoiceId.get(alloc.docId) ?? { cash: 0, upi: 0, bank: 0 };
      if (pay.mode === 'cash') cur.cash += alloc.amountPaise;
      else if (pay.mode === 'upi') cur.upi += alloc.amountPaise;
      else cur.bank += alloc.amountPaise;
      paidByInvoiceId.set(alloc.docId, cur);
    }
  }

  let invoicedSalesPaise = 0;
  let returnsPaise = 0;
  let cashCollectedPaise = 0;
  let upiCollectedPaise = 0;
  let bankCollectedPaise = 0;
  let outstandingPaise = 0;
  let discountTotalPaise = 0;
  let gstTotalPaise = 0;

  const prodMap = new Map<string, ProductSalesSummaryRow>();
  const shopMap = new Map<string, ShopSalesSummaryRow>();
  const smMap = new Map<string, SalesmanPerformanceRow>();

  const getSmRow = (uid: string, name: string): SalesmanPerformanceRow => {
    let row = smMap.get(uid);
    if (!row) {
      row = {
        salesmanUid: uid,
        salesmanName: name || uid,
        invoiceCount: 0,
        creditNoteCount: 0,
        invoicedSalesPaise: 0,
        returnsPaise: 0,
        netSalesPaise: 0,
        cashCollectedPaise: 0,
        upiCollectedPaise: 0,
        bankCollectedPaise: 0,
        totalCollectedPaise: 0,
        outstandingPaise: 0,
        discountTotalPaise: 0,
        gstTotalPaise: 0,
      };
      smMap.set(uid, row);
    }
    return row;
  };

  const getShopRow = (doc: SalesDocument): ShopSalesSummaryRow => {
    const key = doc.shopId || doc.partyId;
    let row = shopMap.get(key);
    if (!row) {
      const rName = doc.routeName || (doc.routeId ? routeById.get(doc.routeId)?.name : '') || '—';
      row = {
        partyId: doc.partyId,
        shopId: doc.shopId,
        shopName: doc.partySnapshot.name,
        routeName: rName,
        invoiceCount: 0,
        invoicedPaise: 0,
        returnsPaise: 0,
        netSalesPaise: 0,
        cashCollectedPaise: 0,
        upiCollectedPaise: 0,
        bankCollectedPaise: 0,
        totalCollectedPaise: 0,
        outstandingPaise: 0,
        invoiceIds: [],
      };
      shopMap.set(key, row);
    }
    return row;
  };

  for (const inv of invoices) {
    const uid = inv.salesmanUid || inv.createdByUid || 'admin';
    const uname = inv.salesmanName || (uid === 'admin' ? 'Admin / Counter' : uid);
    const sm = getSmRow(uid, uname);
    const sh = getShopRow(inv);
    const coll = paidByInvoiceId.get(inv.id) ?? { cash: 0, upi: 0, bank: 0 };
    const docDisc = inv.lineDiscountPaise + inv.invoiceDiscountPaise;

    invoicedSalesPaise += inv.grandTotalPaise;
    cashCollectedPaise += coll.cash;
    upiCollectedPaise += coll.upi;
    bankCollectedPaise += coll.bank;
    outstandingPaise += inv.balancePaise;
    discountTotalPaise += docDisc;
    gstTotalPaise += inv.taxTotalPaise;

    sm.invoiceCount += 1;
    sm.invoicedSalesPaise += inv.grandTotalPaise;
    sm.cashCollectedPaise += coll.cash;
    sm.upiCollectedPaise += coll.upi;
    sm.bankCollectedPaise += coll.bank;
    sm.totalCollectedPaise += coll.cash + coll.upi + coll.bank;
    sm.outstandingPaise += inv.balancePaise;
    sm.discountTotalPaise += docDisc;
    sm.gstTotalPaise += inv.taxTotalPaise;

    sh.invoiceCount += 1;
    sh.invoicedPaise += inv.grandTotalPaise;
    sh.cashCollectedPaise += coll.cash;
    sh.upiCollectedPaise += coll.upi;
    sh.bankCollectedPaise += coll.bank;
    sh.totalCollectedPaise += coll.cash + coll.upi + coll.bank;
    sh.outstandingPaise += inv.balancePaise;
    sh.invoiceIds.push(inv.id);

    for (const line of inv.lines) {
      if (productIdFilter && productIdFilter !== 'all' && line.itemId !== productIdFilter) continue;
      let p = prodMap.get(line.itemId);
      if (!p) {
        p = {
          itemId: line.itemId,
          itemName: line.name,
          sku: line.sku,
          unit: line.unit,
          qtySold: 0,
          qtyReturned: 0,
          netQty: 0,
          grossAmountPaise: 0,
          discountPaise: 0,
          gstPaise: 0,
          netSalesPaise: 0,
          invoiceIds: [],
        };
        prodMap.set(line.itemId, p);
      }
      p.qtySold = roundQty(p.qtySold + line.qty);
      p.grossAmountPaise += Math.round(line.qty * line.unitPricePaise);
      p.discountPaise += Math.round((line.qty * line.unitPricePaise * line.discountPct) / 100) + line.discountFlatPaise;
      p.gstPaise += line.totalTaxPaise;
      p.netSalesPaise += line.lineTotalPaise;
      if (!p.invoiceIds.includes(inv.id)) p.invoiceIds.push(inv.id);
    }
  }

  for (const cn of creditNotes) {
    const uid = cn.salesmanUid || cn.createdByUid || 'admin';
    const uname = cn.salesmanName || (uid === 'admin' ? 'Admin / Counter' : uid);
    const sm = getSmRow(uid, uname);
    const sh = getShopRow(cn);

    returnsPaise += cn.grandTotalPaise;
    gstTotalPaise -= cn.taxTotalPaise;

    sm.creditNoteCount += 1;
    sm.returnsPaise += cn.grandTotalPaise;
    sm.gstTotalPaise -= cn.taxTotalPaise;

    sh.returnsPaise += cn.grandTotalPaise;

    for (const line of cn.lines) {
      if (productIdFilter && productIdFilter !== 'all' && line.itemId !== productIdFilter) continue;
      let p = prodMap.get(line.itemId);
      if (!p) {
        p = {
          itemId: line.itemId,
          itemName: line.name,
          sku: line.sku,
          unit: line.unit,
          qtySold: 0,
          qtyReturned: 0,
          netQty: 0,
          grossAmountPaise: 0,
          discountPaise: 0,
          gstPaise: 0,
          netSalesPaise: 0,
          invoiceIds: [],
        };
        prodMap.set(line.itemId, p);
      }
      p.qtyReturned = roundQty(p.qtyReturned + line.qty);
      p.gstPaise -= line.totalTaxPaise;
      p.netSalesPaise -= line.lineTotalPaise;
    }
  }

  for (const p of prodMap.values()) {
    p.netQty = roundQty(p.qtySold - p.qtyReturned);
  }
  for (const sh of shopMap.values()) {
    sh.netSalesPaise = sh.invoicedPaise - sh.returnsPaise;
  }
  for (const sm of smMap.values()) {
    sm.netSalesPaise = sm.invoicedSalesPaise - sm.returnsPaise;
  }

  return {
    fromDate,
    toDate,
    invoiceCount: invoices.length,
    creditNoteCount: creditNotes.length,
    invoicedSalesPaise,
    returnsPaise,
    netSalesPaise: invoicedSalesPaise - returnsPaise,
    cashCollectedPaise,
    upiCollectedPaise,
    bankCollectedPaise,
    totalCollectedPaise: cashCollectedPaise + upiCollectedPaise + bankCollectedPaise,
    outstandingPaise,
    discountTotalPaise,
    gstTotalPaise,
    invoices,
    creditNotes,
    byProduct: Array.from(prodMap.values()).sort((a, b) => b.netSalesPaise - a.netSalesPaise),
    byShop: Array.from(shopMap.values()).sort((a, b) => b.netSalesPaise - a.netSalesPaise),
    bySalesman: Array.from(smMap.values()).sort((a, b) => b.netSalesPaise - a.netSalesPaise),
  };
}
