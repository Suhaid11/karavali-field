import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildItemStockSummaries,
  buildTransferMovements,
  checkOutboundStockAllowed,
  computeStockPositions,
  getItemAvgCostPaise,
  getItemStockQty,
  isDuplicateSupplierBill,
  makeSupplierInvoiceKey,
  shouldPostStockOnPurchaseBill,
} from './inventory';
import type { BusinessItem, PurchaseDocument, StockMovement, Warehouse } from '../businessTypes';

const oilItem: BusinessItem = {
  id: 'item_oil',
  kind: 'product',
  name: 'Sunflower Oil 1L',
  sku: 'OIL-1L',
  barcode: '8901234567890',
  unit: 'Box',
  hsnSac: '1512',
  category: 'Edible Oil',
  gstClassification: 'taxable',
  gstRatePct: 5,
  sellingPricePaise: 120000,
  purchaseCostPaise: 100000,
  trackStock: true,
  minStock: 10,
  defaultWarehouseId: 'wh_main',
  active: true,
  createdAtMs: 1,
  updatedAtMs: 1,
};

const whMain: Warehouse = {
  id: 'wh_main',
  name: 'Main Godown',
  code: 'MAIN',
  address: 'Indiranagar',
  isDefault: true,
  active: true,
  createdAtMs: 1,
  updatedAtMs: 1,
};

const whSouth: Warehouse = {
  id: 'wh_south',
  name: 'South Hub',
  code: 'STH',
  address: 'JP Nagar',
  isDefault: false,
  active: true,
  createdAtMs: 1,
  updatedAtMs: 1,
};

test('moving weighted average updates cleanly across purchases and outbound sales', () => {
  const moves: StockMovement[] = [
    {
      id: 'm1', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
      warehouseId: 'wh_main', warehouseName: 'Main',
      movementType: 'purchase_bill', movementDate: '2026-12-01',
      qtyDelta: 10, unitCostPaise: 10000, valueDeltaPaise: 100000,
      refDocType: 'purchase_bill', refDocId: 'pb1', refDocNumber: 'PB/1',
      reason: '', createdByUid: 'a', createdAtMs: 100,
    },
    {
      id: 'm2', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
      warehouseId: 'wh_main', warehouseName: 'Main',
      movementType: 'purchase_bill', movementDate: '2026-12-02',
      qtyDelta: 10, unitCostPaise: 12000, valueDeltaPaise: 120000,
      refDocType: 'purchase_bill', refDocId: 'pb2', refDocNumber: 'PB/2',
      reason: '', createdByUid: 'a', createdAtMs: 200,
    },
    {
      id: 'm3', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
      warehouseId: 'wh_main', warehouseName: 'Main',
      movementType: 'sale_invoice', movementDate: '2026-12-03',
      qtyDelta: -5, unitCostPaise: 11000, valueDeltaPaise: -55000,
      refDocType: 'sales_invoice', refDocId: 'inv1', refDocNumber: 'INV/1',
      reason: '', createdByUid: 'a', createdAtMs: 300,
    },
  ];

  const [pos] = computeStockPositions(moves);
  assert.equal(pos.qtyOnHand, 15);
  assert.equal(pos.avgUnitCostPaise, 11000);
  assert.equal(pos.totalValuePaise, 165000);
  assert.equal(getItemAvgCostPaise(moves, 'item_oil', 'wh_main'), 11000);
});

test('negative stock is blocked by default and allowed only when explicitly enabled', () => {
  const moves: StockMovement[] = [
    {
      id: 'm1', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
      warehouseId: 'wh_main', warehouseName: 'Main',
      movementType: 'opening', movementDate: '2026-12-01',
      qtyDelta: 4, unitCostPaise: 10000, valueDeltaPaise: 40000,
      refDocType: 'opening', refDocId: 'op1', refDocNumber: 'OP/1',
      reason: '', createdByUid: 'a', createdAtMs: 100,
    },
  ];

  const blocked = checkOutboundStockAllowed(moves, oilItem, 'wh_main', 6, false);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.availableQty, 4);
  assert.equal(blocked.shortfallQty, 2);

  const allowed = checkOutboundStockAllowed(moves, oilItem, 'wh_main', 6, true);
  assert.equal(allowed.allowed, true);
});

test('inter-warehouse transfer creates paired equal-and-opposite movements preserving total stock', () => {
  const [outMove, inMove] = buildTransferMovements({
    transferPairId: 'tr1',
    item: oilItem,
    fromWarehouse: whMain,
    toWarehouse: whSouth,
    qty: 5,
    unitCostPaise: 10000,
    movementDate: '2026-12-10',
    reason: 'Rebalance',
    actorUid: 'admin',
    nowMs: 500,
  });

  const opening: StockMovement = {
    id: 'm0', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
    warehouseId: 'wh_main', warehouseName: 'Main',
    movementType: 'opening', movementDate: '2026-12-01',
    qtyDelta: 12, unitCostPaise: 10000, valueDeltaPaise: 120000,
    refDocType: 'opening', refDocId: 'op', refDocNumber: 'OP',
    reason: '', createdByUid: 'admin', createdAtMs: 100,
  };
  const all = [opening, outMove, inMove];
  assert.equal(getItemStockQty(all, 'item_oil', 'wh_main'), 7);
  assert.equal(getItemStockQty(all, 'item_oil', 'wh_south'), 5);
  assert.equal(getItemStockQty(all, 'item_oil'), 12);

  const [summary] = buildItemStockSummaries([oilItem], all);
  assert.equal(summary.stockStatus, 'ok');
});

test('low-stock summary and purchase bill duplicate/double-stock guards work', () => {
  const moves: StockMovement[] = [
    {
      id: 'm1', itemId: 'item_oil', itemName: 'Oil', sku: 'OIL-1L',
      warehouseId: 'wh_main', warehouseName: 'Main',
      movementType: 'opening', movementDate: '2026-12-01',
      qtyDelta: 5, unitCostPaise: 10000, valueDeltaPaise: 50000,
      refDocType: 'opening', refDocId: 'op', refDocNumber: 'OP',
      reason: '', createdByUid: 'admin', createdAtMs: 100,
    },
  ];
  const [summary] = buildItemStockSummaries([oilItem], moves);
  assert.equal(summary.stockStatus, 'low');

  const key = makeSupplierInvoiceKey('sup1', 'INV 001', '2026-27');
  const existing = {
    id: 'pb1',
    docType: 'purchase_bill',
    status: 'posted',
    supplierInvoiceKey: key,
    stockAlreadyReceived: true,
  } as PurchaseDocument;
  assert.equal(isDuplicateSupplierBill([existing], 'sup1', 'inv001', '2026-27'), true);
  assert.equal(isDuplicateSupplierBill([existing], 'sup1', 'inv002', '2026-27'), false);
  assert.equal(shouldPostStockOnPurchaseBill(existing), false);
  assert.equal(shouldPostStockOnPurchaseBill({ ...existing, stockAlreadyReceived: false }), true);
});
