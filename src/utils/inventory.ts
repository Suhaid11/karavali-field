import type {
  BusinessItem,
  PurchaseDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes.ts';

export interface StockPosition {
  itemId: string;
  warehouseId: string;
  qtyOnHand: number;
  avgUnitCostPaise: number;
  totalValuePaise: number;
}

export interface ItemStockSummary {
  itemId: string;
  itemName: string;
  sku: string;
  unit: string;
  minStock: number;
  totalQty: number;
  avgUnitCostPaise: number;
  totalValuePaise: number;
  stockStatus: 'ok' | 'low' | 'out';
  byWarehouse: StockPosition[];
}

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
}

/**
 * Computes moving weighted average stock positions strictly from the append-only StockMovement ledger.
 * No blind stock-qty overwrites anywhere.
 */
export function computeStockPositions(movements: StockMovement[]): StockPosition[] {
  const ordered = [...movements].sort((a, b) => {
    if (a.movementDate !== b.movementDate) return a.movementDate.localeCompare(b.movementDate);
    return a.createdAtMs - b.createdAtMs;
  });

  const map = new Map<string, StockPosition>();
  for (const m of ordered) {
    const key = `${m.itemId}::${m.warehouseId}`;
    let pos = map.get(key);
    if (!pos) {
      pos = {
        itemId: m.itemId,
        warehouseId: m.warehouseId,
        qtyOnHand: 0,
        avgUnitCostPaise: 0,
        totalValuePaise: 0,
      };
      map.set(key, pos);
    }

    const delta = roundQty(m.qtyDelta);
    if (delta > 0) {
      const inValue = m.valueDeltaPaise !== 0 ? m.valueDeltaPaise : Math.round(delta * m.unitCostPaise);
      const nextQty = roundQty(pos.qtyOnHand + delta);
      const nextValue = Math.max(0, pos.totalValuePaise + inValue);
      pos.qtyOnHand = nextQty;
      pos.totalValuePaise = nextValue;
      pos.avgUnitCostPaise = nextQty > 0 ? Math.round(nextValue / nextQty) : 0;
    } else if (delta < 0) {
      const outQty = Math.abs(delta);
      const costToUse = pos.avgUnitCostPaise > 0 ? pos.avgUnitCostPaise : m.unitCostPaise;
      const outValue =
        m.movementType === 'purchase_return' && m.valueDeltaPaise < 0
          ? Math.abs(m.valueDeltaPaise)
          : Math.round(outQty * costToUse);
      const nextQty = roundQty(pos.qtyOnHand - outQty);
      pos.qtyOnHand = nextQty;
      pos.totalValuePaise = nextQty <= 0 ? 0 : Math.max(0, pos.totalValuePaise - outValue);
      pos.avgUnitCostPaise = nextQty > 0 ? Math.round(pos.totalValuePaise / nextQty) : pos.avgUnitCostPaise;
    }
  }
  return Array.from(map.values());
}

export function getItemStockQty(
  movements: StockMovement[],
  itemId: string,
  warehouseId?: string,
): number {
  const positions = computeStockPositions(movements);
  let total = 0;
  for (const p of positions) {
    if (p.itemId !== itemId) continue;
    if (warehouseId && p.warehouseId !== warehouseId) continue;
    total += p.qtyOnHand;
  }
  return roundQty(total);
}

export function getItemAvgCostPaise(
  movements: StockMovement[],
  itemId: string,
  warehouseId: string,
  fallbackCostPaise: number = 0,
): number {
  const positions = computeStockPositions(movements);
  const found = positions.find((p) => p.itemId === itemId && p.warehouseId === warehouseId);
  if (found && found.avgUnitCostPaise > 0) return found.avgUnitCostPaise;
  return Math.max(0, Math.round(fallbackCostPaise));
}

export function buildItemStockSummaries(
  items: BusinessItem[],
  movements: StockMovement[],
): ItemStockSummary[] {
  const positions = computeStockPositions(movements);
  return items
    .filter((i) => i.trackStock && i.kind === 'product')
    .map((item) => {
      const byWarehouse = positions.filter((p) => p.itemId === item.id);
      const totalQty = roundQty(byWarehouse.reduce((acc, p) => acc + p.qtyOnHand, 0));
      const totalValuePaise = byWarehouse.reduce((acc, p) => acc + p.totalValuePaise, 0);
      const avgUnitCostPaise =
        totalQty > 0 ? Math.round(totalValuePaise / totalQty) : item.purchaseCostPaise;
      const stockStatus: 'ok' | 'low' | 'out' =
        totalQty <= 0 ? 'out' : totalQty <= item.minStock ? 'low' : 'ok';

      return {
        itemId: item.id,
        itemName: item.name,
        sku: item.sku,
        unit: item.unit,
        minStock: item.minStock,
        totalQty,
        avgUnitCostPaise,
        totalValuePaise,
        stockStatus,
        byWarehouse,
      };
    });
}

export function checkOutboundStockAllowed(
  movements: StockMovement[],
  item: BusinessItem,
  warehouseId: string,
  requestedQty: number,
  allowNegativeStock: boolean,
): { allowed: boolean; availableQty: number; shortfallQty: number } {
  if (!item.trackStock || item.kind === 'service' || allowNegativeStock) {
    return { allowed: true, availableQty: getItemStockQty(movements, item.id, warehouseId), shortfallQty: 0 };
  }
  const availableQty = getItemStockQty(movements, item.id, warehouseId);
  const req = roundQty(requestedQty);
  if (req <= availableQty) {
    return { allowed: true, availableQty, shortfallQty: 0 };
  }
  return { allowed: false, availableQty, shortfallQty: roundQty(req - availableQty) };
}

export function buildTransferMovements(params: {
  transferPairId: string;
  item: BusinessItem;
  fromWarehouse: Warehouse;
  toWarehouse: Warehouse;
  qty: number;
  unitCostPaise: number;
  movementDate: string;
  reason: string;
  actorUid: string;
  nowMs?: number;
}): [StockMovement, StockMovement] {
  const nowMs = params.nowMs ?? Date.now();
  const qty = roundQty(Math.abs(params.qty));
  const valuePaise = Math.round(qty * params.unitCostPaise);
  const outMove: StockMovement = {
    id: `sm_${params.transferPairId}_out`,
    itemId: params.item.id,
    itemName: params.item.name,
    sku: params.item.sku,
    warehouseId: params.fromWarehouse.id,
    warehouseName: params.fromWarehouse.name,
    movementType: 'transfer_out',
    movementDate: params.movementDate,
    qtyDelta: -qty,
    unitCostPaise: params.unitCostPaise,
    valueDeltaPaise: -valuePaise,
    refDocType: 'stock_transfer',
    refDocId: params.transferPairId,
    refDocNumber: params.transferPairId,
    transferPairId: params.transferPairId,
    reason: params.reason || `Transfer to ${params.toWarehouse.name}`,
    createdByUid: params.actorUid,
    createdAtMs: nowMs,
  };
  const inMove: StockMovement = {
    id: `sm_${params.transferPairId}_in`,
    itemId: params.item.id,
    itemName: params.item.name,
    sku: params.item.sku,
    warehouseId: params.toWarehouse.id,
    warehouseName: params.toWarehouse.name,
    movementType: 'transfer_in',
    movementDate: params.movementDate,
    qtyDelta: qty,
    unitCostPaise: params.unitCostPaise,
    valueDeltaPaise: valuePaise,
    refDocType: 'stock_transfer',
    refDocId: params.transferPairId,
    refDocNumber: params.transferPairId,
    transferPairId: params.transferPairId,
    reason: params.reason || `Transfer from ${params.fromWarehouse.name}`,
    createdByUid: params.actorUid,
    createdAtMs: nowMs + 1,
  };
  return [outMove, inMove];
}

export function makeSupplierInvoiceKey(
  partyId: string,
  supplierInvoiceNo: string,
  financialYear: string,
): string {
  const normInv = supplierInvoiceNo.trim().toUpperCase().replace(/\s+/g, '');
  if (!normInv) return '';
  return `${partyId}::${normInv}::${financialYear}`;
}

export function isDuplicateSupplierBill(
  purchaseDocs: PurchaseDocument[],
  partyId: string,
  supplierInvoiceNo: string,
  financialYear: string,
  excludeDocId?: string,
): boolean {
  const key = makeSupplierInvoiceKey(partyId, supplierInvoiceNo, financialYear);
  if (!key) return false;
  return purchaseDocs.some(
    (d) =>
      d.id !== excludeDocId &&
      d.docType === 'purchase_bill' &&
      d.status !== 'cancelled' &&
      d.supplierInvoiceKey === key,
  );
}

/**
 * Ensures converting a purchase receipt into a purchase bill never double-counts stock in.
 */
export function shouldPostStockOnPurchaseBill(bill: PurchaseDocument): boolean {
  return !bill.stockAlreadyReceived;
}
