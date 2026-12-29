import test from 'node:test';
import assert from 'node:assert/strict';
import type {
  Account,
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  ExpenseRecord,
  JournalEntry,
  Party,
  PurchaseDocument,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes';
import {
  calculateDocumentTotals,
  determineTaxDirection,
  makePartySnapshot,
  makeSellerSnapshot,
} from './billing';
import {
  computeBalanceSheet,
  computeCashFlow,
  computeProfitAndLoss,
  computeTrialBalance,
  STARTER_ACCOUNTS,
} from './accounting';
import {
  BUSINESS_SCHEMA_VERSION,
  InMemoryTxStore,
  makeStockBalanceId,
  postCashTransferTx,
  postCreditNoteTx,
  postDebitNoteTx,
  postExpenseTx,
  postPaymentTx,
  postPurchaseBillTx,
  postSalesInvoiceTx,
  postStockAdjustmentTx,
  postStockTransferTx,
  reconcileStockBalancesFromLedger,
  reverseJournalTx,
  TransactionDomainError,
  type StockBalanceRecord,
} from './businessTransactions';
import {
  assertPaymentProjectionOnlyPatch,
  assertValidStatusTransition,
  canDeleteDocument,
  canEditDocumentBody,
  canTransitionStatus,
} from './lifecycle';
import {
  assertWritesAllowedForEnv,
  EnvironmentBlockedError,
  FORBIDDEN_FIREBASE_PROJECT_ID,
  resolveBusinessEnvironment,
} from './businessEnv';

function makeSettings(overrides: Partial<BusinessSettings> = {}): BusinessSettings {
  return {
    id: 'default',
    businessName: 'Karavali Field',
    legalName: 'Karavali Field Distribution Pvt. Ltd.',
    gstin: '29AABCK1234F1Z5',
    gstRegistered: true,
    stateCode: '29',
    stateName: 'Karnataka',
    addressLine1: '100 Feet Rd, Indiranagar',
    city: 'Bengaluru',
    pinCode: '560038',
    phone: '9845011223',
    email: 'accounts@example.com',
    fyStartMonth: 4,
    invoicePrefix: 'KF',
    quotationPrefix: 'QT',
    orderPrefix: 'SO',
    challanPrefix: 'DC',
    creditNotePrefix: 'CN',
    purchaseOrderPrefix: 'PO',
    receiptPrefix: 'GR',
    billPrefix: 'PB',
    debitNotePrefix: 'DN',
    invoiceTerms: '',
    invoiceFooter: '',
    bankDetails: '',
    upiId: '',
    allowNegativeStock: false,
    roundOffEnabled: true,
    updatedAtMs: 1_766_000_000_000,
    ...overrides,
  };
}

function makeWarehouse(id: string, name: string): Warehouse {
  return {
    id,
    name,
    code: id.toUpperCase(),
    address: 'Bengaluru',
    isDefault: id === 'wh_main',
    active: true,
    createdAtMs: 1_766_000_000_000,
    updatedAtMs: 1_766_000_000_000,
  };
}

function makeParty(id: string, type: Party['type'], name: string, stateCode = '29'): Party {
  return {
    id,
    type,
    name,
    contactPerson: '',
    phone: '9845000001',
    email: '',
    gstin: '',
    billingAddress: 'Bengaluru',
    shippingAddress: 'Bengaluru',
    city: 'Bengaluru',
    pinCode: '560038',
    stateCode,
    stateName: stateCode === '29' ? 'Karnataka' : 'Tamil Nadu',
    creditDays: 15,
    creditLimitPaise: 5_000_000,
    openingBalancePaise: 0,
    openingBalanceSide: 'dr',
    notes: '',
    active: true,
    createdAtMs: 1_766_000_000_000,
    updatedAtMs: 1_766_000_000_000,
  };
}

function makeItem(id: string, name: string, sellPaise: number, costPaise: number, gstRatePct = 5): BusinessItem {
  return {
    id,
    kind: 'product',
    name,
    sku: id.toUpperCase(),
    barcode: '',
    unit: 'tin',
    hsnSac: '1512',
    category: 'Edible Oil',
    gstClassification: 'taxable',
    gstRatePct,
    sellingPricePaise: sellPaise,
    purchaseCostPaise: costPaise,
    trackStock: true,
    minStock: 2,
    defaultWarehouseId: 'wh_main',
    active: true,
    createdAtMs: 1_766_000_000_000,
    updatedAtMs: 1_766_000_000_000,
  };
}

function makeCashAcc(id: string, kind: CashBankAccount['kind'], name: string): CashBankAccount {
  return {
    id,
    name,
    kind,
    accountNumberMasked: kind === 'cash' ? '' : 'XXXX1234',
    ifsc: kind === 'bank' ? 'HDFC0000123' : '',
    openingBalancePaise: 0,
    ledgerAccountId: kind === 'cash' ? 'acc_cash' : 'acc_bank',
    active: true,
    createdAtMs: 1_766_000_000_000,
    updatedAtMs: 1_766_000_000_000,
  };
}

function seedOpeningStock(
  store: InMemoryTxStore,
  item: BusinessItem,
  wh: Warehouse,
  qty: number,
  unitCostPaise: number,
  date = '2026-12-01',
) {
  const val = Math.round(qty * unitCostPaise);
  const move: StockMovement = {
    id: `sm_open_${item.id}_${wh.id}`,
    itemId: item.id,
    itemName: item.name,
    sku: item.sku,
    warehouseId: wh.id,
    warehouseName: wh.name,
    movementType: 'opening',
    movementDate: date,
    qtyDelta: qty,
    unitCostPaise,
    valueDeltaPaise: val,
    refDocType: 'opening',
    refDocId: 'open',
    refDocNumber: 'OPEN',
    reason: 'Opening stock',
    createdByUid: 'admin_1',
    createdAtMs: 1_766_000_000_000,
  };
  store.seed('stockMovements', move.id, move);
  store.seed('stockBalances', makeStockBalanceId(item.id, wh.id), {
    id: makeStockBalanceId(item.id, wh.id),
    schemaVersion: BUSINESS_SCHEMA_VERSION,
    itemId: item.id,
    warehouseId: wh.id,
    qtyOnHand: qty,
    avgUnitCostPaise: unitCostPaise,
    totalValuePaise: val,
    lastMovementId: move.id,
    updatedAtMs: 1_766_000_000_000,
    updatedByUid: 'admin_1',
  } satisfies StockBalanceRecord);
}

function makeDraftInvoice(
  id: string,
  settings: BusinessSettings,
  party: Party,
  wh: Warehouse,
  lines: Array<{ item: BusinessItem; qty: number }>,
  docDate = '2026-12-28',
  dueDate = '2027-01-12',
): SalesDocument {
  const taxDir = determineTaxDirection(settings.stateCode, party.stateCode, settings.gstRegistered);
  const totals = calculateDocumentTotals(
    lines.map((l, idx) => ({
      lineId: `l_${idx}`,
      itemId: l.item.id,
      name: l.item.name,
      sku: l.item.sku,
      hsnSac: l.item.hsnSac,
      unit: l.item.unit,
      qty: l.qty,
      unitPricePaise: l.item.sellingPricePaise,
      gstClassification: l.item.gstClassification,
      gstRatePct: l.item.gstRatePct,
      trackStock: l.item.trackStock,
    })),
    { taxDirection: taxDir, priceMode: 'exclusive', roundOffEnabled: settings.roundOffEnabled },
  );
  return {
    id,
    docType: 'invoice',
    docNumber: '',
    financialYear: '2026-27',
    docDate,
    dueDate,
    status: 'draft',
    partyId: party.id,
    partySnapshot: makePartySnapshot(party),
    sellerSnapshot: makeSellerSnapshot(settings),
    placeOfSupplyCode: party.stateCode,
    placeOfSupplyName: party.stateName,
    taxDirection: taxDir,
    priceMode: 'exclusive',
    warehouseId: wh.id,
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
    notes: '',
    createdByUid: 'admin_1',
    createdAtMs: 1_766_500_000_000,
    updatedAtMs: 1_766_500_000_000,
  };
}

function makeDraftBill(
  id: string,
  settings: BusinessSettings,
  supplier: Party,
  wh: Warehouse,
  supplierInvoiceNo: string,
  lines: Array<{ item: BusinessItem; qty: number; unitCostPaise: number }>,
  docDate = '2026-12-10',
  stockAlreadyReceived = false,
): PurchaseDocument {
  const taxDir = determineTaxDirection(settings.stateCode, supplier.stateCode, settings.gstRegistered);
  const totals = calculateDocumentTotals(
    lines.map((l, idx) => ({
      lineId: `pl_${idx}`,
      itemId: l.item.id,
      name: l.item.name,
      sku: l.item.sku,
      hsnSac: l.item.hsnSac,
      unit: l.item.unit,
      qty: l.qty,
      unitPricePaise: l.unitCostPaise,
      gstClassification: l.item.gstClassification,
      gstRatePct: l.item.gstRatePct,
      trackStock: l.item.trackStock,
    })),
    { taxDirection: taxDir, priceMode: 'exclusive', roundOffEnabled: settings.roundOffEnabled },
  );
  return {
    id,
    docType: 'purchase_bill',
    docNumber: '',
    supplierInvoiceNo,
    supplierInvoiceKey: '',
    financialYear: '2026-27',
    docDate,
    dueDate: '2026-12-25',
    status: 'draft',
    partyId: supplier.id,
    partySnapshot: makePartySnapshot(supplier),
    taxDirection: taxDir,
    priceMode: 'exclusive',
    warehouseId: wh.id,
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
    notes: '',
    stockAlreadyReceived,
    createdByUid: 'admin_1',
    createdAtMs: 1_766_200_000_000,
    updatedAtMs: 1_766_200_000_000,
  };
}

test('Phase 5.1: concurrent final-unit stock sales allow only one winner and prevent oversell', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings({ allowNegativeStock: false });
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const custA = makeParty('cust_a', 'customer', 'Shop A');
  const custB = makeParty('cust_b', 'customer', 'Shop B');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 15000, 12000, 5);
  seedOpeningStock(store, oil, wh, 6, 12000);

  const [r1, r2] = await Promise.allSettled([
    postSalesInvoiceTx(store, {
      invoiceDraft: makeDraftInvoice('inv_race_a', settings, custA, wh, [{ item: oil, qty: 4 }]),
      settings,
      warehouse: wh,
      itemFallbackCosts: { oil_1l: 12000 },
      idempotencyKey: 'inv_race_a',
      actorUid: 'admin_1',
      actorName: 'Admin',
    }),
    postSalesInvoiceTx(store, {
      invoiceDraft: makeDraftInvoice('inv_race_b', settings, custB, wh, [{ item: oil, qty: 4 }]),
      settings,
      warehouse: wh,
      itemFallbackCosts: { oil_1l: 12000 },
      idempotencyKey: 'inv_race_b',
      actorUid: 'admin_1',
      actorName: 'Admin',
    }),
  ]);

  const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
  const rejected = [r1, r2].filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.ok((rejected[0] as PromiseRejectedResult).reason instanceof TransactionDomainError);
  assert.equal((rejected[0] as PromiseRejectedResult).reason.code, 'insufficient_stock');

  // Exactly 2 units remain, 1 posted invoice, 1 journal, projection matches ledger
  const bal = store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('oil_1l', 'wh_main'));
  assert.equal(bal?.qtyOnHand, 2);
  assert.equal(store.list('salesDocuments').length, 1);
  assert.equal(store.list('journalEntries').length, 1);
  const rec = reconcileStockBalancesFromLedger(store.list('stockMovements'), store.list('stockBalances'));
  assert.equal(rec.reconciled, true);
});

test('Phase 5.1: multi-line same-item oversell inside a single invoice is blocked', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings();
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const cust = makeParty('cust_a', 'customer', 'Shop A');
  const item = makeItem('rice_5kg', 'Sona Rice 5kg', 35000, 28000, 5);
  seedOpeningStock(store, item, wh, 5, 28000);

  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: makeDraftInvoice('inv_dup_line', settings, cust, wh, [
          { item, qty: 3 },
          { item, qty: 3 },
        ]),
        settings,
        warehouse: wh,
        itemFallbackCosts: { rice_5kg: 28000 },
        idempotencyKey: 'inv_dup_line',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'insufficient_stock',
  );
  assert.equal(store.list('salesDocuments').length, 0);
  assert.equal(store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('rice_5kg', 'wh_main'))?.qtyOnHand, 5);
});

test('Phase 5.1: idempotency retry & forced conflict loop produce exactly one invoice, sequence, movement, and journal', async () => {
  const store = new InMemoryTxStore();
  store.forcedConflictsRemaining = 2; // simulate 2 transaction contention retries
  const settings = makeSettings();
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const cust = makeParty('cust_a', 'customer', 'Shop A');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 15000, 12000, 5);
  seedOpeningStock(store, oil, wh, 10, 12000);

  const draft = makeDraftInvoice('inv_retry_1', settings, cust, wh, [{ item: oil, qty: 2 }]);
  const first = await postSalesInvoiceTx(store, {
    invoiceDraft: draft,
    settings,
    warehouse: wh,
    itemFallbackCosts: { oil_1l: 12000 },
    idempotencyKey: 'idem_inv_retry_1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });
  assert.equal(first.idempotentReplay, false);
  assert.equal(first.docNumber, 'KF/26-27/0001');
  assert.equal(store.attemptCount, 3); // 2 retries + 1 commit

  // Duplicate retry after simulated timeout returns existing doc with zero extra side effects
  const replay = await postSalesInvoiceTx(store, {
    invoiceDraft: draft,
    settings,
    warehouse: wh,
    itemFallbackCosts: { oil_1l: 12000 },
    idempotencyKey: 'idem_inv_retry_1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.docId, first.docId);
  assert.equal(replay.docNumber, 'KF/26-27/0001');
  assert.equal(store.list('salesDocuments').length, 1);
  assert.equal(store.list('journalEntries').length, 1);
  assert.equal(store.list('stockMovements').length, 2); // opening + 1 sale out
  assert.equal(store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('oil_1l', 'wh_main'))?.qtyOnHand, 8);
});

test('Phase 5.1: simultaneous FY invoice numbering assigns strictly unique sequential numbers', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings();
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const cust = makeParty('cust_a', 'customer', 'Shop A');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 15000, 12000, 5);
  seedOpeningStock(store, oil, wh, 100, 12000);

  const results = await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      postSalesInvoiceTx(store, {
        invoiceDraft: makeDraftInvoice(`inv_seq_${n}`, settings, cust, wh, [{ item: oil, qty: 1 }]),
        settings,
        warehouse: wh,
        itemFallbackCosts: { oil_1l: 12000 },
        idempotencyKey: `idem_seq_${n}`,
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    ),
  );

  const numbers = results.map((r) => r.docNumber).sort();
  assert.deepEqual(numbers, [
    'KF/26-27/0001',
    'KF/26-27/0002',
    'KF/26-27/0003',
    'KF/26-27/0004',
    'KF/26-27/0005',
  ]);
});

test('Phase 5.1: duplicate supplier bill guard and stockAlreadyReceived prevent double counting', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings();
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const sup = makeParty('sup_1', 'supplier', 'Metro Wholesale');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 15000, 12000, 5);

  const bill1 = makeDraftBill('pb_1', settings, sup, wh, 'SUP-001', [{ item: oil, qty: 10, unitCostPaise: 12000 }]);
  await postPurchaseBillTx(store, {
    billDraft: bill1,
    settings,
    warehouse: wh,
    idempotencyKey: 'idem_pb_1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // Duplicate supplier invoice number for same supplier + FY rejected
  const dupBill = makeDraftBill('pb_2', settings, sup, wh, 'sup-001', [{ item: oil, qty: 5, unitCostPaise: 12000 }]);
  await assert.rejects(
    () =>
      postPurchaseBillTx(store, {
        billDraft: dupBill,
        settings,
        warehouse: wh,
        idempotencyKey: 'idem_pb_2',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'duplicate_supplier_bill',
  );

  // Bill converted from GRN (stockAlreadyReceived=true) does NOT double stock-in
  const billNoStock = makeDraftBill('pb_3', settings, sup, wh, 'SUP-002', [{ item: oil, qty: 5, unitCostPaise: 12500 }], '2026-12-11', true);
  await postPurchaseBillTx(store, {
    billDraft: billNoStock,
    settings,
    warehouse: wh,
    idempotencyKey: 'idem_pb_3',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });
  assert.equal(store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('oil_1l', 'wh_main'))?.qtyOnHand, 10);
});

test('Phase 5.1: full 21-scenario accounting & inventory cycle reconciles TB, P&L, BS, Cash Flow, and stock ledger', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings();
  const whMain = makeWarehouse('wh_main', 'Indiranagar Main');
  const whSouth = makeWarehouse('wh_south', 'EC Hub');
  const cust = makeParty('cust_1', 'customer', 'Sri Lakshmi Mart');
  const sup = makeParty('sup_1', 'supplier', 'Kaveri Foods');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 20000, 12000, 5);
  const cashAcc = makeCashAcc('cb_cash', 'cash', 'Main Cash');
  const bankAcc = makeCashAcc('cb_bank', 'bank', 'HDFC Current');

  // 1. Opening balances: Capital Cr ₹1,00,000, Cash Dr ₹40,000, Bank Dr ₹60,000
  const accounts: Account[] = STARTER_ACCOUNTS.map((a) => {
    if (a.id === 'acc_capital') return { ...a, openingCreditPaise: 10_000_000 };
    if (a.id === 'acc_cash') return { ...a, openingDebitPaise: 4_000_000 };
    if (a.id === 'acc_bank') return { ...a, openingDebitPaise: 6_000_000 };
    return { ...a };
  });

  // 2. Purchase bill (20 units @ ₹120 = ₹2,400 + 5% GST ₹120 = ₹2,520)
  await postPurchaseBillTx(store, {
    billDraft: makeDraftBill('pb_c1', settings, sup, whMain, 'KF-SUP-101', [{ item: oil, qty: 20, unitCostPaise: 12000 }], '2026-12-02'),
    settings,
    warehouse: whMain,
    idempotencyKey: 'idem_c_pb1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // 3. Purchase return / Debit note (2 units @ ₹120)
  const dnTotals = calculateDocumentTotals(
    [{ lineId: 'dn1', itemId: oil.id, name: oil.name, sku: oil.sku, hsnSac: oil.hsnSac, unit: oil.unit, qty: 2, unitPricePaise: 12000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true }],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  await postDebitNoteTx(store, {
    debitNoteDraft: {
      id: 'dn_c1', docType: 'debit_note', docNumber: '', supplierInvoiceNo: '', supplierInvoiceKey: '',
      financialYear: '2026-27', docDate: '2026-12-03', dueDate: '2026-12-03', status: 'draft',
      partyId: sup.id, partySnapshot: makePartySnapshot(sup), taxDirection: 'intra_state', priceMode: 'exclusive',
      warehouseId: whMain.id, ...dnTotals, paidPaise: 0, balancePaise: dnTotals.grandTotalPaise,
      notes: 'Damaged tins', createdByUid: 'admin_1', createdAtMs: 1_766_100_000_000, updatedAtMs: 1_766_100_000_000,
    },
    settings,
    warehouse: whMain,
    idempotencyKey: 'idem_c_dn1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // 4. Warehouse transfer (4 units from Main -> South)
  await postStockTransferTx(store, {
    transferPairId: 'tr_wh_c1',
    item: oil,
    fromWarehouse: whMain,
    toWarehouse: whSouth,
    qty: 4,
    movementDate: '2026-12-04',
    reason: 'Rebalance EC Hub',
    allowNegativeStock: false,
    idempotencyKey: 'idem_c_tr1',
    actorUid: 'admin_1',
  });

  // 5. Credit Sales Invoice (10 units @ ₹200 = ₹2,000 + 5% GST ₹100 = ₹2,100)
  const invRes = await postSalesInvoiceTx(store, {
    invoiceDraft: makeDraftInvoice('inv_c1', settings, cust, whMain, [{ item: oil, qty: 10 }], '2026-12-05'),
    settings,
    warehouse: whMain,
    itemFallbackCosts: { oil_1l: 12000 },
    idempotencyKey: 'idem_c_inv1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // 6. Partial payment + customer advance (₹2,500 received, ₹1,000 allocated to inv_c1, ₹1,500 advance)
  const pay1 = await postPaymentTx(store, {
    id: 'pay_in_1', direction: 'in', paymentDate: '2026-12-06', party: cust,
    mode: 'upi', account: bankAcc, reference: 'UTR123456', amountPaise: 250000,
    allocations: [{ docId: invRes.docId, docKind: 'sales_invoice', amountPaise: 100000 }],
    notes: 'Partial + advance', idempotencyKey: 'idem_c_pay1', actorUid: 'admin_1', actorName: 'Admin',
  });
  assert.equal(store.peek<SalesDocument>('salesDocuments', 'inv_c1')?.balancePaise, 110000);
  assert.equal(store.peek<SalesDocument>('salesDocuments', 'inv_c1')?.status, 'partially_paid');

  // 7. Duplicate payment retry returns replay without double-allocating
  const payReplay = await postPaymentTx(store, {
    id: 'pay_in_1', direction: 'in', paymentDate: '2026-12-06', party: cust,
    mode: 'upi', account: bankAcc, reference: 'UTR123456', amountPaise: 250000,
    allocations: [{ docId: invRes.docId, docKind: 'sales_invoice', amountPaise: 100000 }],
    notes: 'Partial + advance', idempotencyKey: 'idem_c_pay1', actorUid: 'admin_1', actorName: 'Admin',
  });
  assert.equal(payReplay.idempotentReplay, true);
  assert.equal(payReplay.docNumber, pay1.docNumber);

  // 8. Concurrent overpayment attempt beyond remaining ₹1,100 balance fails
  await assert.rejects(
    () =>
      postPaymentTx(store, {
        id: 'pay_over', direction: 'in', paymentDate: '2026-12-06', party: cust,
        mode: 'cash', account: cashAcc, reference: '', amountPaise: 150000,
        allocations: [{ docId: invRes.docId, docKind: 'sales_invoice', amountPaise: 150000 }],
        notes: 'Too high', idempotencyKey: 'idem_c_over', actorUid: 'admin_1', actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'overpayment',
  );

  // 9. Final remaining payment closes invoice to 'paid'
  await postPaymentTx(store, {
    id: 'pay_in_2', direction: 'in', paymentDate: '2026-12-07', party: cust,
    mode: 'cash', account: cashAcc, reference: '', amountPaise: 110000,
    allocations: [{ docId: invRes.docId, docKind: 'sales_invoice', amountPaise: 110000 }],
    notes: 'Final settlement', idempotencyKey: 'idem_c_pay2', actorUid: 'admin_1', actorName: 'Admin',
  });
  assert.equal(store.peek<SalesDocument>('salesDocuments', 'inv_c1')?.status, 'paid');

  // 10. Supplier payment + advance (₹3,000 paid, ₹2,000 allocated to pb_c1, ₹1,000 advance)
  await postPaymentTx(store, {
    id: 'pay_out_1', direction: 'out', paymentDate: '2026-12-08', party: sup,
    mode: 'bank', account: bankAcc, reference: 'NEFT888', amountPaise: 300000,
    allocations: [{ docId: 'pb_c1', docKind: 'purchase_bill', amountPaise: 200000 }],
    notes: 'Partial + supplier advance', idempotencyKey: 'idem_c_pout1', actorUid: 'admin_1', actorName: 'Admin',
  });

  // 11. Credit Note with restock (1 unit @ ₹200)
  const cnTotals = calculateDocumentTotals(
    [{ lineId: 'cn1', itemId: oil.id, name: oil.name, sku: oil.sku, hsnSac: oil.hsnSac, unit: oil.unit, qty: 1, unitPricePaise: 20000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true }],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  await postCreditNoteTx(store, {
    creditNoteDraft: {
      id: 'cn_c1', docType: 'credit_note', docNumber: '', financialYear: '2026-27',
      docDate: '2026-12-09', dueDate: '2026-12-09', status: 'draft',
      partyId: cust.id, partySnapshot: makePartySnapshot(cust), sellerSnapshot: makeSellerSnapshot(settings),
      placeOfSupplyCode: '29', placeOfSupplyName: 'Karnataka', taxDirection: 'intra_state', priceMode: 'exclusive',
      warehouseId: whMain.id, ...cnTotals, paidPaise: 0, balancePaise: cnTotals.grandTotalPaise,
      originalInvoiceId: 'inv_c1', restockOnReturn: true, notes: 'Return 1 tin',
      createdByUid: 'admin_1', createdAtMs: 1_766_300_000_000, updatedAtMs: 1_766_300_000_000,
    },
    settings,
    warehouse: whMain,
    itemFallbackCosts: { oil_1l: 12000 },
    idempotencyKey: 'idem_c_cn1',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // 12. Operating Expense & Other Income
  const exp: ExpenseRecord = {
    id: 'exp_c1', kind: 'expense', entryNumber: '', financialYear: '2026-27', entryDate: '2026-12-10',
    category: 'Diesel', partyName: 'HP Petrol', accountId: cashAcc.id, accountName: cashAcc.name,
    paymentMode: 'cash', taxablePaise: 50000, gstRatePct: 0, taxDirection: 'exempt',
    cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 50000, reference: '', notes: '',
    status: 'posted', createdByUid: 'admin_1', createdAtMs: 1_766_350_000_000,
  };
  await postExpenseTx(store, { expense: exp, idempotencyKey: 'idem_c_exp1', actorUid: 'admin_1', actorName: 'Admin' });
  const inc: ExpenseRecord = {
    id: 'inc_c1', kind: 'other_income', entryNumber: '', financialYear: '2026-27', entryDate: '2026-12-10',
    category: 'Scrap Sale', partyName: 'Recycler', accountId: cashAcc.id, accountName: cashAcc.name,
    paymentMode: 'cash', taxablePaise: 15000, gstRatePct: 0, taxDirection: 'exempt',
    cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 15000, reference: '', notes: '',
    status: 'posted', createdByUid: 'admin_1', createdAtMs: 1_766_360_000_000,
  };
  await postExpenseTx(store, { expense: inc, idempotencyKey: 'idem_c_inc1', actorUid: 'admin_1', actorName: 'Admin' });

  // 13. Stock Adjustment (-1 unit damaged)
  await postStockAdjustmentTx(store, {
    id: 'adj_c1', item: oil, warehouse: whMain, qtyDelta: -1, unitCostPaise: 12000,
    movementDate: '2026-12-11', reason: 'Leakage', allowNegativeStock: false,
    idempotencyKey: 'idem_c_adj1', actorUid: 'admin_1', actorName: 'Admin',
  });

  // 14. Cash / Bank Transfer (₹5,000 Cash -> Bank)
  await postCashTransferTx(store, {
    id: 'ctr_c1', transferDate: '2026-12-12', fromAccount: cashAcc, toAccount: bankAcc,
    amountPaise: 500000, reference: 'DEP-1', notes: 'Cash deposit',
    idempotencyKey: 'idem_c_ctr1', actorUid: 'admin_1', actorName: 'Admin',
  });

  // 15. Journal Reversal + double-reversal block + reversal-of-reversal block
  const revRes = await reverseJournalTx(store, {
    originalJournalId: 'je_exp_exp_c1',
    reversalDate: '2026-12-13',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });
  await assert.rejects(
    () => reverseJournalTx(store, { originalJournalId: 'je_exp_exp_c1', reversalDate: '2026-12-13', actorUid: 'admin_1', actorName: 'Admin' }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'already_reversed',
  );
  await assert.rejects(
    () => reverseJournalTx(store, { originalJournalId: revRes.docId, reversalDate: '2026-12-13', actorUid: 'admin_1', actorName: 'Admin' }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'cannot_reverse_reversal',
  );

  // RECONCILE ALL FINANCIAL REPORTS & STOCK
  const journals = store.list<JournalEntry>('journalEntries');
  const tb = computeTrialBalance(accounts, journals);
  const pnl = computeProfitAndLoss(accounts, journals);
  const bs = computeBalanceSheet(accounts, journals);
  const cf = computeCashFlow(journals);
  const stockCheck = reconcileStockBalancesFromLedger(
    store.list<StockMovement>('stockMovements'),
    store.list<StockBalanceRecord>('stockBalances'),
  );

  assert.equal(tb.balanced, true, `TB out of balance: Dr=${tb.totalDebitPaise}, Cr=${tb.totalCreditPaise}`);
  assert.equal(bs.balanced, true, `BS out of balance: A=${bs.totalAssetsPaise}, E+L=${bs.totalEquityAndLiabilitiesPaise}`);
  assert.equal(stockCheck.reconciled, true, `Stock mismatches: ${JSON.stringify(stockCheck.mismatches)}`);

  // Expense reversed => operatingExpensesPaise must be 0
  assert.equal(pnl.operatingExpensesPaise, 0);
  // Net sales: 10 sold - 1 returned = 9 units * ₹200 = ₹1,800 (180000 paise)
  assert.equal(pnl.netSalesPaise, 180000);
  // Other income: ₹150 (15000 paise)
  assert.equal(pnl.otherIncomePaise, 15000);
  // Stock count: 20 - 2 (DN) - 10 (inv) + 1 (CN) - 1 (adj) = 8 total (4 Main + 4 South)
  const mainBal = store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('oil_1l', 'wh_main'));
  const southBal = store.peek<StockBalanceRecord>('stockBalances', makeStockBalanceId('oil_1l', 'wh_south'));
  assert.equal(mainBal?.qtyOnHand, 4);
  assert.equal(southBal?.qtyOnHand, 4);
  assert.equal(cf.netCashFlowPaise, 250000 + 110000 - 300000 + 15000); // exp reversed!
});

test('Phase 5.1: lifecycle guard and environment isolation block illegal mutations and forbidden projects', () => {
  assert.equal(canTransitionStatus('draft', 'posted'), true);
  assert.equal(canTransitionStatus('posted', 'draft'), false);
  assert.equal(canTransitionStatus('cancelled', 'posted'), false);
  assert.equal(canEditDocumentBody('draft'), true);
  assert.equal(canEditDocumentBody('posted'), false);
  assert.equal(canDeleteDocument('draft'), true);
  assert.equal(canDeleteDocument('posted'), false);
  assert.throws(() => assertValidStatusTransition('paid', 'draft', 'invoice'));
  assert.doesNotThrow(() => assertPaymentProjectionOnlyPatch(['paidPaise', 'balancePaise', 'status', 'updatedAt']));
  assert.throws(() => assertPaymentProjectionOnlyPatch(['grandTotalPaise', 'paidPaise']));

  // Forbidden project always blocked
  assert.throws(
    () => resolveBusinessEnvironment({ projectId: FORBIDDEN_FIREBASE_PROJECT_ID }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'forbidden_project',
  );
  // Live writes blocked while release gates open
  const liveBlocked = resolveBusinessEnvironment({ useEmulator: false, liveWritesApproved: false });
  assert.equal(liveBlocked.mode, 'live_disabled');
  assert.throws(
    () => assertWritesAllowedForEnv(liveBlocked),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'live_writes_disabled',
  );
  // Emulator mode isolated and allowed
  const emu = resolveBusinessEnvironment({ useEmulator: true, emulatorHost: '127.0.0.1:8080' });
  assert.equal(emu.mode, 'emulator');
  assert.ok(emu.projectId.startsWith('demo-'));
  assert.doesNotThrow(() => assertWritesAllowedForEnv(emu));
});

test('Phase 5.2: reusing an idempotencyKey with a changed payload or different opType throws idempotency_conflict', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings();
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const cust = makeParty('cust_a', 'customer', 'Shop A');
  const sup = makeParty('sup_a', 'supplier', 'Supplier A');
  const oil = makeItem('oil_1l', 'Sunflower Oil 1L', 15000, 12000, 5);
  const cashAcc = makeCashAcc('cb_cash', 'cash', 'Main Cash');
  seedOpeningStock(store, oil, wh, 50, 12000);

  // 1. Post sales invoice with shared key
  await postSalesInvoiceTx(store, {
    invoiceDraft: makeDraftInvoice('inv_idem_a', settings, cust, wh, [{ item: oil, qty: 2 }]),
    settings,
    warehouse: wh,
    itemFallbackCosts: { oil_1l: 12000 },
    idempotencyKey: 'shared_idem_inv',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });

  // Same key, changed qty/payload -> must reject
  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: makeDraftInvoice('inv_idem_a', settings, cust, wh, [{ item: oil, qty: 3 }]),
        settings,
        warehouse: wh,
        itemFallbackCosts: { oil_1l: 12000 },
        idempotencyKey: 'shared_idem_inv',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'idempotency_conflict',
  );

  // Same key, different opType (purchase_bill) -> must reject
  await assert.rejects(
    () =>
      postPurchaseBillTx(store, {
        billDraft: makeDraftBill('pb_idem_x', settings, sup, wh, 'SUP-IDEM-1', [{ item: oil, qty: 2, unitCostPaise: 12000 }]),
        settings,
        warehouse: wh,
        idempotencyKey: 'shared_idem_inv',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'idempotency_conflict',
  );

  // 2. Purchase bill key conflict on changed payload
  await postPurchaseBillTx(store, {
    billDraft: makeDraftBill('pb_idem_1', settings, sup, wh, 'SUP-IDEM-2', [{ item: oil, qty: 5, unitCostPaise: 12000 }]),
    settings,
    warehouse: wh,
    idempotencyKey: 'shared_idem_pb',
    actorUid: 'admin_1',
    actorName: 'Admin',
  });
  await assert.rejects(
    () =>
      postPurchaseBillTx(store, {
        billDraft: makeDraftBill('pb_idem_1', settings, sup, wh, 'SUP-IDEM-2', [{ item: oil, qty: 7, unitCostPaise: 12000 }]),
        settings,
        warehouse: wh,
        idempotencyKey: 'shared_idem_pb',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'idempotency_conflict',
  );

  // 3. Payment key conflict on changed amountPaise
  await postPaymentTx(store, {
    id: 'pay_idem_1', direction: 'in', paymentDate: '2026-12-15', party: cust,
    mode: 'cash', account: cashAcc, reference: '', amountPaise: 10000, allocations: [],
    notes: 'Advance', idempotencyKey: 'shared_idem_pay', actorUid: 'admin_1', actorName: 'Admin',
  });
  await assert.rejects(
    () =>
      postPaymentTx(store, {
        id: 'pay_idem_1', direction: 'in', paymentDate: '2026-12-15', party: cust,
        mode: 'cash', account: cashAcc, reference: '', amountPaise: 20000, allocations: [],
        notes: 'Tampered advance', idempotencyKey: 'shared_idem_pay', actorUid: 'admin_1', actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'idempotency_conflict',
  );
});

test('Phase 5.2: stockBalances writes carry createdByUid/updatedByUid and failed tx consumes zero sequence numbers', async () => {
  const store = new InMemoryTxStore();
  const settings = makeSettings({ allowNegativeStock: false });
  const wh = makeWarehouse('wh_main', 'Main Godown');
  const cust = makeParty('cust_a', 'customer', 'Shop A');
  const sup = makeParty('sup_a', 'supplier', 'Supplier A');
  const oil = makeItem('oil_new', 'Groundnut Oil 1L', 25000, 18000, 5);

  // Failed invoice on zero stock must NOT create or bump documentSequences
  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: makeDraftInvoice('inv_fail_seq', settings, cust, wh, [{ item: oil, qty: 1 }]),
        settings,
        warehouse: wh,
        itemFallbackCosts: { oil_new: 18000 },
        idempotencyKey: 'idem_fail_seq',
        actorUid: 'admin_1',
        actorName: 'Admin',
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'insufficient_stock',
  );
  assert.equal(store.list('documentSequences').length, 0);

  // New stockBalance created by purchase bill must include createdByUid & updatedByUid
  await postPurchaseBillTx(store, {
    billDraft: makeDraftBill('pb_meta_1', settings, sup, wh, 'SUP-META-1', [{ item: oil, qty: 4, unitCostPaise: 18000 }]),
    settings,
    warehouse: wh,
    idempotencyKey: 'idem_pb_meta_1',
    actorUid: 'admin_meta',
    actorName: 'Admin Meta',
  });
  const createdBal = store.peek<StockBalanceRecord & { createdByUid?: string }>('stockBalances', makeStockBalanceId('oil_new', 'wh_main'));
  assert.equal(createdBal?.createdByUid, 'admin_meta');
  assert.equal(createdBal?.updatedByUid, 'admin_meta');

  // Subsequent invoice updates balance without erasing createdByUid
  const invRes = await postSalesInvoiceTx(store, {
    invoiceDraft: makeDraftInvoice('inv_meta_1', settings, cust, wh, [{ item: oil, qty: 1 }]),
    settings,
    warehouse: wh,
    itemFallbackCosts: { oil_new: 18000 },
    idempotencyKey: 'idem_inv_meta_1',
    actorUid: 'admin_2',
    actorName: 'Admin Two',
  });
  assert.equal(invRes.docNumber, 'KF/26-27/0001'); // first sequence number, zero gap from failed tx!
  const updatedBal = store.peek<StockBalanceRecord & { createdByUid?: string }>('stockBalances', makeStockBalanceId('oil_new', 'wh_main'));
  assert.equal(updatedBal?.createdByUid, 'admin_meta');
  assert.equal(updatedBal?.updatedByUid, 'admin_2');
  assert.equal(updatedBal?.qtyOnHand, 3);
});

