import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import type {
  BusinessItem,
  JournalEntry,
  Party,
  PaymentRecord,
  PurchaseDocument,
  SalesDocument,
  StockMovement,
} from '../businessTypes';
import type { Shop } from '../types';
import { createEmptyBusinessDataset, createSampleBusinessDataset } from '../data/sampleBusinessData';
import {
  SAMPLE_ROUTES,
  SAMPLE_SALES,
  SAMPLE_SALE_LOGS,
  SAMPLE_SHOP_LOGS,
  SAMPLE_SHOPS,
  SAMPLE_VISITS,
} from '../data/sampleData';
import { countSyntheticRecords, runSafeSampleDataCleanup } from './sampleDataCleanup';
import {
  autoMapColumns,
  buildBlankTemplateCsv,
  buildBlankTemplateWorkbook,
  parseSpreadsheetBuffer,
  validateAndPrepareImport,
} from './masterDataImport';
import {
  InMemoryTxStore,
  postCreditNoteTx,
  postDebitNoteTx,
  postOpeningStockTx,
  postPaymentTx,
  postPurchaseBillTx,
  postSalesInvoiceTx,
  postStockTransferTx,
  TransactionDomainError,
} from './businessTransactions';
import {
  calculateDocumentTotals,
  determineTaxDirection,
  makePartySnapshot,
  makeSellerSnapshot,
} from './billing';
import {
  buildDistributorSalesReport,
  buildSalesmanStockReconciliation,
  buildStockCustodyMatrix,
  computePriorReturnedQtyByItem,
  findOrCreateSalesmanWarehouse,
  getMainWarehouse,
  getQuarantineWarehouse,
  validateSalesmanDiscountLimit,
} from './distributorOps';
import { validateShopDraft } from './validation';
import { validateTrustedSalesInvoicePayload } from './trustedPostingValidator';
import { getItemStockQty } from './inventory';

const ACTOR = { uid: 'admin_test', name: 'Test Admin' };
const SALESMAN = { uid: 'sm_ravi', name: 'Ravi Kumar' };

function makeTestItem(overrides: Partial<BusinessItem> = {}): BusinessItem {
  return {
    id: 'item_coffee_500g',
    kind: 'product',
    name: 'Filter Coffee 500g',
    sku: 'COF-500',
    barcode: '8901234567890',
    unit: 'pack',
    hsnSac: '09012110',
    category: 'Beverages',
    gstClassification: 'taxable',
    gstRatePct: 5,
    sellingPricePaise: 25000, // ₹250
    purchaseCostPaise: 18000, // ₹180 (Admin only)
    defaultDiscountPct: 0,
    priceTaxMode: 'exclusive',
    trackStock: true,
    minStock: 10,
    defaultWarehouseId: 'wh_main',
    active: true,
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

function makeTestParty(overrides: Partial<Party> = {}): Party {
  return {
    id: 'party_shop_1',
    type: 'customer',
    name: 'Shree Ganesh Stores',
    contactPerson: 'Ganesh',
    phone: '9845098450',
    email: '',
    gstin: '',
    billingAddress: 'Indiranagar 100ft Rd',
    shippingAddress: '',
    city: 'Bengaluru',
    pinCode: '560038',
    stateCode: '29',
    stateName: 'Karnataka',
    creditDays: 7,
    creditLimitPaise: 1000000,
    openingBalancePaise: 0,
    openingBalanceSide: 'dr',
    notes: '',
    active: true,
    createdAtMs: 1700000000000,
    updatedAtMs: 1700000000000,
    ...overrides,
  };
}

test('Phase 5.5: createEmptyBusinessDataset starts cleanly with zero synthetic operational records', () => {
  const ds = createEmptyBusinessDataset();
  assert.equal(ds.parties.length, 0);
  assert.equal(ds.items.length, 0);
  assert.equal(ds.salesDocs.length, 0);
  assert.equal(ds.purchaseDocs.length, 0);
  assert.equal(ds.payments.length, 0);
  assert.equal(ds.expenses.length, 0);
  assert.equal(ds.stockMovements.length, 0);
  assert.equal(ds.journals.length, 0);
  assert.equal(ds.sequences.length, 0);
  assert.equal(ds.auditLogs.length, 0);
  assert.ok(getMainWarehouse(ds.warehouses));
  assert.ok(getQuarantineWarehouse(ds.warehouses));
  assert.ok(ds.accounts.length > 0);
  assert.ok(ds.cashBankAccounts.length > 0);
});

test('Phase 5.5: Safe sample data cleanup removes verified synthetic records and preserves 100% of user records', () => {
  const sampleBiz = createSampleBusinessDataset();
  const userShop: Shop = {
    ...SAMPLE_SHOPS[0],
    id: 'shop_user_real_01',
    clientId: 'shop_user_real_01',
    shopName: 'Real User Kirana',
  };
  const userItem = makeTestItem({ id: 'item_user_real_01', name: 'Real User Coffee' });
  const userParty = makeTestParty({ id: 'party_user_real_01', name: 'Real User Party' });

  const bizWithUser = {
    ...sampleBiz,
    items: [...sampleBiz.items, userItem],
    parties: [...sampleBiz.parties, userParty],
  };
  const fieldWithUser = {
    shops: [...SAMPLE_SHOPS, userShop],
    routes: [...SAMPLE_ROUTES],
    visits: [...SAMPLE_VISITS],
    sales: [...SAMPLE_SALES],
    shopLogs: [...SAMPLE_SHOP_LOGS],
    saleLogs: [...SAMPLE_SALE_LOGS],
  };

  const preCount = countSyntheticRecords(fieldWithUser, bizWithUser);
  assert.ok(preCount.totalSynthetic > 20);

  const result = runSafeSampleDataCleanup(fieldWithUser, bizWithUser);
  assert.equal(result.manifest.productionTouched, false);
  assert.equal(result.manifest.storageKeysPreserved, true);
  assert.ok(result.snapshot.snapshotId.startsWith('snap_'));
  assert.ok(result.manifest.totalRemovedSynthetic >= preCount.totalSynthetic);

  // User-created records 100% preserved
  assert.equal(result.cleanedField.shops.length, 1);
  assert.equal(result.cleanedField.shops[0].id, 'shop_user_real_01');
  assert.equal(result.cleanedBusiness.items.length, 1);
  assert.equal(result.cleanedBusiness.items[0].id, 'item_user_real_01');
  assert.equal(result.cleanedBusiness.parties.length, 1);
  assert.equal(result.cleanedBusiness.parties[0].id, 'party_user_real_01');

  // Re-running cleanup finds zero synthetic records remaining
  const postCount = countSyntheticRecords(result.cleanedField, result.cleanedBusiness);
  assert.equal(postCount.totalSynthetic, 0);
});

test('Phase 5.5: Blank Excel & CSV master data templates contain headers ONLY (zero sample rows) and bulk import validates duplicates', () => {
  for (const kind of ['customers', 'suppliers', 'parties', 'items', 'opening_stock'] as const) {
    const wb = buildBlankTemplateWorkbook(kind);
    const sheet = wb.Sheets['Template'];
    const aoa = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1 });
    assert.equal(aoa.length, 1, `Template ${kind} must have strictly 1 header row and 0 sample rows`);

    const csv = buildBlankTemplateCsv(kind);
    const lines = csv.trim().split('\n');
    assert.equal(lines.length, 1, `CSV template ${kind} must have strictly 1 header row`);
  }

  // Test bulk item import parsing + validation + duplicate SKU blocking
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['Product Name*', 'Unit*', 'Selling Rate (INR)*', 'GST Classification*', 'GST Rate %*', 'SKU', 'Purchase Cost (INR)'],
    ['Coorg Coffee 500g', 'pack', '250', 'taxable', '5', 'COF-500', '180'],
    ['Duplicate SKU Item', 'pack', '120', 'taxable', '5', 'COF-500', '90'],
    ['Bad GST Rate Item', 'pcs', '100', 'taxable', '17', 'BAD-17', '60'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'Template');
  const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
  const parsed = parseSpreadsheetBuffer(buf);
  const columnMapping = autoMapColumns('items', parsed.headers);
  const ds = createEmptyBusinessDataset();
  const preview = validateAndPrepareImport({
    kind: 'items',
    rows: parsed.rows,
    columnMapping,
    existingParties: ds.parties,
    existingItems: ds.items,
    warehouses: ds.warehouses,
    defaultDate: '2026-12-29',
  });

  assert.equal(preview.validCount, 1);
  assert.equal(preview.errorCount, 2);
  assert.equal(preview.itemsToCreate.length, 1);
  assert.equal(preview.itemsToCreate[0].sellingPricePaise, 25000);
  assert.equal(preview.itemsToCreate[0].purchaseCostPaise, 18000);
});

test('Phase 5.5: Full distributor cycle — Opening Stock -> Purchase -> Salesman Allocation -> GST Billing -> Credit Notes (Saleable vs Damaged/Quarantine) -> Unsold Return -> EOD Reconciliation -> Daily Reports', async () => {
  const ds = createEmptyBusinessDataset();
  const item = makeTestItem();
  const customer = makeTestParty();
  const supplier = makeTestParty({
    id: 'party_sup_1',
    type: 'supplier',
    name: 'Malnad Roasters Pvt Ltd',
    gstin: '29AABCM1234F1Z5',
  });
  const mainWh = getMainWarehouse(ds.warehouses)!;
  const quarantineWh = getQuarantineWarehouse(ds.warehouses)!;
  const { warehouse: smWh } = findOrCreateSalesmanWarehouse(ds.warehouses, SALESMAN.uid, SALESMAN.name);

  const items = [item];
  const warehouses = [...ds.warehouses, smWh];
  const store = new InMemoryTxStore();

  const getMovements = () => store.list<StockMovement>('stockMovements');
  const getSalesDocs = () => store.list<SalesDocument>('salesDocuments');
  const getPayments = () => store.list<PaymentRecord>('payments');
  const getJournals = () => store.list<JournalEntry>('journalEntries');

  // 1. Opening Stock (+100 packs @ ₹180 = ₹18,000) into Main Warehouse
  const openRes = await postOpeningStockTx(store, {
    id: 'sm_open_coffee',
    item,
    warehouse: mainWh,
    qty: 100,
    unitCostPaise: 18000,
    movementDate: '2026-12-28',
    reason: 'Initial opening stock',
    idempotencyKey: 'open_key_1',
    actorUid: ACTOR.uid,
    actorName: ACTOR.name,
  });
  assert.equal(openRes.idempotentReplay, false);
  assert.equal(getItemStockQty(getMovements(), item.id, mainWh.id), 100);
  assert.equal(getJournals().length, 1);
  assert.equal(getJournals()[0].totalDebitPaise, 1800000);
  assert.equal(getJournals()[0].totalCreditPaise, 1800000);

  // Duplicate opening stock for same (item, warehouse) must be blocked!
  await assert.rejects(
    () =>
      postOpeningStockTx(store, {
        id: 'sm_open_coffee_dup',
        item,
        warehouse: mainWh,
        qty: 50,
        unitCostPaise: 18000,
        movementDate: '2026-12-28',
        idempotencyKey: 'open_key_2',
        actorUid: ACTOR.uid,
        actorName: ACTOR.name,
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'duplicate_opening_stock',
  );

  // 2. Purchase Bill (+50 packs @ ₹200 = ₹10,000 + 5% GST) into Main Warehouse -> Main=150
  const pbTotals = calculateDocumentTotals(
    [
      {
        lineId: 'pb_l1',
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        hsnSac: item.hsnSac,
        unit: item.unit,
        qty: 50,
        unitPricePaise: 20000,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  const pbDraft: PurchaseDocument = {
    id: 'pb_1',
    docType: 'purchase_bill',
    docNumber: '',
    supplierInvoiceNo: 'SUP-INV-9001',
    supplierInvoiceKey: 'sup_1|sup-inv-9001|2026-27',
    financialYear: '2026-27',
    docDate: '2026-12-28',
    dueDate: '2027-01-04',
    status: 'draft',
    partyId: supplier.id,
    partySnapshot: makePartySnapshot(supplier),
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: mainWh.id,
    lines: pbTotals.lines,
    subtotalPaise: pbTotals.subtotalPaise,
    lineDiscountPaise: pbTotals.lineDiscountPaise,
    invoiceDiscountPaise: pbTotals.invoiceDiscountPaise,
    taxableTotalPaise: pbTotals.taxableTotalPaise,
    cgstTotalPaise: pbTotals.cgstTotalPaise,
    sgstTotalPaise: pbTotals.sgstTotalPaise,
    igstTotalPaise: pbTotals.igstTotalPaise,
    taxTotalPaise: pbTotals.taxTotalPaise,
    roundOffPaise: pbTotals.roundOffPaise,
    grandTotalPaise: pbTotals.grandTotalPaise,
    paidPaise: 0,
    balancePaise: pbTotals.grandTotalPaise,
    notes: '',
    createdByUid: ACTOR.uid,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
  await postPurchaseBillTx(store, {
    billDraft: pbDraft,
    settings: ds.settings,
    warehouse: mainWh,
    idempotencyKey: 'pb_key_1',
    actorUid: ACTOR.uid,
    actorName: ACTOR.name,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, mainWh.id), 150);

  // Duplicate supplier invoice blocked
  await assert.rejects(
    () =>
      postPurchaseBillTx(store, {
        billDraft: { ...pbDraft, id: 'pb_1_dup' },
        settings: ds.settings,
        warehouse: mainWh,
        idempotencyKey: 'pb_key_2',
        actorUid: ACTOR.uid,
        actorName: ACTOR.name,
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'duplicate_supplier_bill',
  );

  // Purchase Return (Debit Note: -10 packs back to supplier) -> Main=140
  const dnTotals = calculateDocumentTotals(
    [
      {
        lineId: 'dn_l1',
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        hsnSac: item.hsnSac,
        unit: item.unit,
        qty: 10,
        unitPricePaise: 20000,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  await postDebitNoteTx(store, {
    debitNoteDraft: {
      ...pbDraft,
      id: 'dn_1',
      docType: 'debit_note',
      supplierInvoiceNo: 'SUP-DN-01',
      supplierInvoiceKey: 'sup_1|sup-dn-01|2026-27',
      lines: dnTotals.lines,
      subtotalPaise: dnTotals.subtotalPaise,
      lineDiscountPaise: dnTotals.lineDiscountPaise,
      invoiceDiscountPaise: dnTotals.invoiceDiscountPaise,
      taxableTotalPaise: dnTotals.taxableTotalPaise,
      cgstTotalPaise: dnTotals.cgstTotalPaise,
      sgstTotalPaise: dnTotals.sgstTotalPaise,
      igstTotalPaise: dnTotals.igstTotalPaise,
      taxTotalPaise: dnTotals.taxTotalPaise,
      roundOffPaise: dnTotals.roundOffPaise,
      grandTotalPaise: dnTotals.grandTotalPaise,
      balancePaise: dnTotals.grandTotalPaise,
    },
    settings: ds.settings,
    warehouse: mainWh,
    idempotencyKey: 'dn_key_1',
    actorUid: ACTOR.uid,
    actorName: ACTOR.name,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, mainWh.id), 140);

  // 3. Allocate 40 packs from Main Warehouse to Salesman Ravi -> Main=100, Ravi=40
  await postStockTransferTx(store, {
    transferPairId: 'alloc_1',
    item,
    fromWarehouse: mainWh,
    toWarehouse: smWh,
    qty: 40,
    movementDate: '2026-12-29',
    reason: 'Morning dispatch to Ravi',
    allowNegativeStock: false,
    idempotencyKey: 'alloc_key_1',
    actorUid: ACTOR.uid,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, mainWh.id), 100);
  assert.equal(getItemStockQty(getMovements(), item.id, smWh.id), 40);

  // Over-allocation (>100) blocked
  await assert.rejects(
    () =>
      postStockTransferTx(store, {
        transferPairId: 'alloc_too_much',
        item,
        fromWarehouse: mainWh,
        toWarehouse: smWh,
        qty: 101,
        movementDate: '2026-12-29',
        reason: 'Too much',
        allowNegativeStock: false,
        idempotencyKey: 'alloc_key_2',
        actorUid: ACTOR.uid,
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'insufficient_stock',
  );

  // 4. Salesman Discount Limit Check (max 15%: 10% allowed, 20% blocked for salesman, 20% allowed for admin)
  assert.equal(
    validateSalesmanDiscountLimit({
      role: 'salesman',
      maxSalesmanDiscountPct: 15,
      lines: [{ name: item.name, qty: 10, unitPricePaise: 25000, discountPct: 10 }],
    }).valid,
    true,
  );
  assert.equal(
    validateSalesmanDiscountLimit({
      role: 'salesman',
      maxSalesmanDiscountPct: 15,
      lines: [{ name: item.name, qty: 10, unitPricePaise: 25000, discountPct: 20 }],
    }).valid,
    false,
  );
  assert.equal(
    validateSalesmanDiscountLimit({
      role: 'admin',
      maxSalesmanDiscountPct: 15,
      lines: [{ name: item.name, qty: 10, unitPricePaise: 25000, discountPct: 20 }],
    }).valid,
    true,
  );

  // 5. Salesman sells 25 packs (10% discount) to customer -> Ravi stock becomes 15
  const invTotals = calculateDocumentTotals(
    [
      {
        lineId: 'inv_l1',
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        hsnSac: item.hsnSac,
        unit: item.unit,
        qty: 25,
        unitPricePaise: 25000,
        discountPct: 10,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  const invDraft: SalesDocument = {
    id: 'inv_sm_1',
    docType: 'invoice',
    docNumber: '',
    financialYear: '2026-27',
    docDate: '2026-12-29',
    dueDate: '2027-01-05',
    status: 'draft',
    partyId: customer.id,
    partySnapshot: makePartySnapshot(customer),
    sellerSnapshot: makeSellerSnapshot(ds.settings),
    placeOfSupplyCode: '29',
    placeOfSupplyName: 'Karnataka',
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: smWh.id,
    lines: invTotals.lines,
    subtotalPaise: invTotals.subtotalPaise,
    lineDiscountPaise: invTotals.lineDiscountPaise,
    invoiceDiscountPaise: invTotals.invoiceDiscountPaise,
    taxableTotalPaise: invTotals.taxableTotalPaise,
    cgstTotalPaise: invTotals.cgstTotalPaise,
    sgstTotalPaise: invTotals.sgstTotalPaise,
    igstTotalPaise: invTotals.igstTotalPaise,
    taxTotalPaise: invTotals.taxTotalPaise,
    roundOffPaise: invTotals.roundOffPaise,
    grandTotalPaise: invTotals.grandTotalPaise,
    paidPaise: 0,
    balancePaise: invTotals.grandTotalPaise,
    notes: '',
    salesmanUid: SALESMAN.uid,
    salesmanName: SALESMAN.name,
    createdByUid: SALESMAN.uid,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
  };
  const invRes = await postSalesInvoiceTx(store, {
    invoiceDraft: invDraft,
    settings: ds.settings,
    warehouse: smWh,
    itemFallbackCosts: { [item.id]: item.purchaseCostPaise },
    idempotencyKey: 'inv_sm_key_1',
    actorUid: SALESMAN.uid,
    actorName: SALESMAN.name,
  });
  assert.equal(invRes.idempotentReplay, false);
  assert.equal(getItemStockQty(getMovements(), item.id, smWh.id), 15);

  // Overselling from Salesman's stock (trying to sell 25 when only 15 left) MUST fail!
  await assert.rejects(
    () =>
      postSalesInvoiceTx(store, {
        invoiceDraft: { ...invDraft, id: 'inv_sm_oversell' },
        settings: ds.settings,
        warehouse: smWh,
        itemFallbackCosts: { [item.id]: item.purchaseCostPaise },
        idempotencyKey: 'inv_sm_key_oversell',
        actorUid: SALESMAN.uid,
        actorName: SALESMAN.name,
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'insufficient_stock',
  );

  // Split collections: ₹2,000 Cash + ₹2,000 UPI (remaining stays Credit/Outstanding)
  const cashAcc = ds.cashBankAccounts.find((a) => a.kind === 'cash')!;
  const upiAcc = ds.cashBankAccounts.find((a) => a.kind === 'upi')!;
  await postPaymentTx(store, {
    id: 'pay_sm_cash',
    direction: 'in',
    paymentDate: '2026-12-29',
    party: customer,
    mode: 'cash',
    account: cashAcc,
    reference: 'CASH-1',
    amountPaise: 200000,
    allocations: [{ docId: 'inv_sm_1', docKind: 'sales_invoice', amountPaise: 200000 }],
    notes: '',
    idempotencyKey: 'pay_cash_key_1',
    actorUid: SALESMAN.uid,
    actorName: SALESMAN.name,
  });
  await postPaymentTx(store, {
    id: 'pay_sm_upi',
    direction: 'in',
    paymentDate: '2026-12-29',
    party: customer,
    mode: 'upi',
    account: upiAcc,
    reference: 'UTR-12345',
    amountPaise: 200000,
    allocations: [{ docId: 'inv_sm_1', docKind: 'sales_invoice', amountPaise: 200000 }],
    notes: '',
    idempotencyKey: 'pay_upi_key_1',
    actorUid: SALESMAN.uid,
    actorName: SALESMAN.name,
  });

  // 6. Customer Sales Return (Credit Note):
  // (a) 3 packs SALEABLE -> restocks Ravi's warehouse (15 -> 18)
  const cnSaleableTotals = calculateDocumentTotals(
    [
      {
        lineId: 'cn1_l1',
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        hsnSac: item.hsnSac,
        unit: item.unit,
        qty: 3,
        unitPricePaise: 25000,
        discountPct: 10,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  await postCreditNoteTx(store, {
    creditNoteDraft: {
      ...invDraft,
      id: 'cn_saleable_1',
      docType: 'credit_note',
      originalInvoiceId: 'inv_sm_1',
      restockOnReturn: true,
      returnCondition: 'saleable',
      returnReason: 'Excess delivered',
      lines: cnSaleableTotals.lines,
      subtotalPaise: cnSaleableTotals.subtotalPaise,
      lineDiscountPaise: cnSaleableTotals.lineDiscountPaise,
      invoiceDiscountPaise: cnSaleableTotals.invoiceDiscountPaise,
      taxableTotalPaise: cnSaleableTotals.taxableTotalPaise,
      cgstTotalPaise: cnSaleableTotals.cgstTotalPaise,
      sgstTotalPaise: cnSaleableTotals.sgstTotalPaise,
      igstTotalPaise: cnSaleableTotals.igstTotalPaise,
      taxTotalPaise: cnSaleableTotals.taxTotalPaise,
      roundOffPaise: cnSaleableTotals.roundOffPaise,
      grandTotalPaise: cnSaleableTotals.grandTotalPaise,
      balancePaise: cnSaleableTotals.grandTotalPaise,
    },
    settings: ds.settings,
    warehouse: smWh,
    quarantineWarehouse: quarantineWh,
    priorReturnedQtyByItem: computePriorReturnedQtyByItem(getSalesDocs(), 'inv_sm_1'),
    itemFallbackCosts: { [item.id]: item.purchaseCostPaise },
    idempotencyKey: 'cn_key_1',
    actorUid: SALESMAN.uid,
    actorName: SALESMAN.name,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, smWh.id), 18);

  // (b) 2 packs DAMAGED -> routes to Quarantine Warehouse (smWh stays 18, quarantine becomes 2)
  const cnDamagedTotals = calculateDocumentTotals(
    [
      {
        lineId: 'cn2_l1',
        itemId: item.id,
        name: item.name,
        sku: item.sku,
        hsnSac: item.hsnSac,
        unit: item.unit,
        qty: 2,
        unitPricePaise: 25000,
        discountPct: 10,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
      },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  await postCreditNoteTx(store, {
    creditNoteDraft: {
      ...invDraft,
      id: 'cn_damaged_1',
      docType: 'credit_note',
      originalInvoiceId: 'inv_sm_1',
      restockOnReturn: false,
      returnCondition: 'damaged',
      returnReason: 'Torn pouch',
      lines: cnDamagedTotals.lines,
      subtotalPaise: cnDamagedTotals.subtotalPaise,
      lineDiscountPaise: cnDamagedTotals.lineDiscountPaise,
      invoiceDiscountPaise: cnDamagedTotals.invoiceDiscountPaise,
      taxableTotalPaise: cnDamagedTotals.taxableTotalPaise,
      cgstTotalPaise: cnDamagedTotals.cgstTotalPaise,
      sgstTotalPaise: cnDamagedTotals.sgstTotalPaise,
      igstTotalPaise: cnDamagedTotals.igstTotalPaise,
      taxTotalPaise: cnDamagedTotals.taxTotalPaise,
      roundOffPaise: cnDamagedTotals.roundOffPaise,
      grandTotalPaise: cnDamagedTotals.grandTotalPaise,
      balancePaise: cnDamagedTotals.grandTotalPaise,
    },
    settings: ds.settings,
    warehouse: smWh,
    quarantineWarehouse: quarantineWh,
    priorReturnedQtyByItem: computePriorReturnedQtyByItem(getSalesDocs(), 'inv_sm_1'),
    itemFallbackCosts: { [item.id]: item.purchaseCostPaise },
    idempotencyKey: 'cn_key_2',
    actorUid: SALESMAN.uid,
    actorName: SALESMAN.name,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, smWh.id), 18);
  assert.equal(getItemStockQty(getMovements(), item.id, quarantineWh.id), 2);

  // (c) Over-return blocked (invoiced 25, returned 5, trying to return 21 > 20 remaining)
  await assert.rejects(
    () =>
      postCreditNoteTx(store, {
        creditNoteDraft: {
          ...invDraft,
          id: 'cn_over_1',
          docType: 'credit_note',
          originalInvoiceId: 'inv_sm_1',
          returnCondition: 'saleable',
          returnReason: 'Too many',
          lines: [{ ...invDraft.lines[0], qty: 21 }],
        },
        settings: ds.settings,
        warehouse: smWh,
        quarantineWarehouse: quarantineWh,
        priorReturnedQtyByItem: computePriorReturnedQtyByItem(getSalesDocs(), 'inv_sm_1'),
        itemFallbackCosts: { [item.id]: item.purchaseCostPaise },
        idempotencyKey: 'cn_key_over',
        actorUid: SALESMAN.uid,
        actorName: SALESMAN.name,
      }),
    (err: unknown) => err instanceof TransactionDomainError && err.code === 'over_return_blocked',
  );

  // 7. Unsold Salesman Stock Return to Main Warehouse (10 packs physical transfer -> Ravi=8, Main=110)
  await postStockTransferTx(store, {
    transferPairId: 'unsold_ret_1',
    item,
    fromWarehouse: smWh,
    toWarehouse: mainWh,
    qty: 10,
    movementDate: '2026-12-29',
    reason: 'Unsold stock returned at EOD',
    allowNegativeStock: false,
    idempotencyKey: 'unsold_ret_key_1',
    actorUid: SALESMAN.uid,
  });
  assert.equal(getItemStockQty(getMovements(), item.id, smWh.id), 8);
  assert.equal(getItemStockQty(getMovements(), item.id, mainWh.id), 110);

  // 8. Custody Matrix check: Main 110 + Ravi 8 + Quarantine 2 = 120 total
  const matrix = buildStockCustodyMatrix(items, warehouses, getMovements());
  assert.equal(matrix.length, 1);
  assert.equal(matrix[0].mainQty, 110);
  assert.equal(matrix[0].salesmanTotalQty, 8);
  assert.equal(matrix[0].quarantineQty, 2);
  assert.equal(matrix[0].totalQty, 120);

  // 9. EOD Salesman Stock Reconciliation: 0 + 40 - 25 + 3 - 10 = 8 expected; actual 7 -> explicit -1 variance!
  const recon = buildSalesmanStockReconciliation({
    items,
    salesmanWarehouseId: smWh.id,
    movements: getMovements(),
    date: '2026-12-29',
    actualCountsByItemId: { [item.id]: 7 },
  });
  assert.equal(recon.length, 1);
  assert.equal(recon[0].openingQty, 0);
  assert.equal(recon[0].receivedQty, 40);
  assert.equal(recon[0].soldQty, 25);
  assert.equal(recon[0].customerReturnQty, 3);
  assert.equal(recon[0].unsoldReturnQty, 10);
  assert.equal(recon[0].expectedClosingQty, 8);
  assert.equal(recon[0].actualClosingQty, 7);
  assert.equal(recon[0].varianceQty, -1);

  // 10. Salesman My Sales & Admin Consolidated Daily Report reconciliation
  const smReport = buildDistributorSalesReport({
    salesDocs: getSalesDocs(),
    payments: getPayments(),
    fromDate: '2026-12-29',
    toDate: '2026-12-29',
    salesmanUidFilter: SALESMAN.uid,
  });
  assert.equal(smReport.invoiceCount, 1);
  assert.equal(smReport.creditNoteCount, 2);
  assert.equal(smReport.invoicedSalesPaise, invTotals.grandTotalPaise);
  assert.equal(smReport.returnsPaise, cnSaleableTotals.grandTotalPaise + cnDamagedTotals.grandTotalPaise);
  assert.equal(smReport.netSalesPaise, smReport.invoicedSalesPaise - smReport.returnsPaise);
  assert.equal(smReport.cashCollectedPaise, 200000);
  assert.equal(smReport.upiCollectedPaise, 200000);

  // Another salesman filter sees ZERO of Ravi's sales
  const otherReport = buildDistributorSalesReport({
    salesDocs: getSalesDocs(),
    payments: getPayments(),
    fromDate: '2026-12-29',
    toDate: '2026-12-29',
    salesmanUidFilter: 'sm_other',
  });
  assert.equal(otherReport.invoiceCount, 0);
  assert.equal(otherReport.invoicedSalesPaise, 0);
});

test('Phase 5.5: Minimal mobile Add Shop validation & Trusted Server-Side Posting Validator tamper detection', () => {
  const shopErrors = validateShopDraft(
    {
      clientId: 'shop_min_1',
      shopName: 'Udupi Traders',
      ownerName: '',
      phone: '',
      floorUnit: '',
      street: '',
      area: '',
      landmark: '',
      town: 'Bengaluru',
      pinCode: '',
      lat: 12.9716,
      lng: 77.5946,
      gpsAccuracyM: 10,
      addressStatus: 'manual',
      photoUrl: '',
      routeId: 'route_1',
    },
    { requireRoute: true },
  );
  assert.deepEqual(shopErrors, {});

  // Trusted server-side posting validator: valid inter-state IGST payload passes
  const validSrv = validateTrustedSalesInvoicePayload({
    actorRole: 'salesman',
    sellerStateCode: '29',
    buyerStateCode: '27', // Maharashtra -> IGST
    gstRegistered: true,
    maxSalesmanDiscountPct: 15,
    invoiceDiscountPct: 0,
    lines: [
      {
        itemId: 'item_1',
        name: 'Coffee 500g',
        unit: 'pack',
        qty: 4,
        unitPricePaise: 25000,
        discountPct: 10,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
        availableStockQty: 10,
      },
    ],
  });
  assert.equal(validSrv.ok, true);
  assert.equal(validSrv.tamperDetected, false);
  assert.equal(determineTaxDirection('29', '27', true), 'inter_state');
  assert.ok((validSrv.recalculated?.igstTotalPaise ?? 0) > 0);
  assert.equal(validSrv.recalculated?.cgstTotalPaise, 0);

  // Tampered grand total detected!
  const tamperedSrv = validateTrustedSalesInvoicePayload({
    actorRole: 'salesman',
    sellerStateCode: '29',
    buyerStateCode: '29',
    gstRegistered: true,
    maxSalesmanDiscountPct: 15,
    invoiceDiscountPct: 0,
    claimedGrandTotalPaise: 100, // Forged ₹1.00 total
    lines: [
      {
        itemId: 'item_1',
        name: 'Coffee 500g',
        unit: 'pack',
        qty: 4,
        unitPricePaise: 25000,
        discountPct: 0,
        gstClassification: 'taxable',
        gstRatePct: 5,
        trackStock: true,
        availableStockQty: 10,
      },
    ],
  });
  assert.equal(tamperedSrv.ok, false);
  assert.equal(tamperedSrv.tamperDetected, true);

  // Salesman discount policy violation detected!
  const discViolation = validateTrustedSalesInvoicePayload({
    actorRole: 'salesman',
    sellerStateCode: '29',
    buyerStateCode: '29',
    gstRegistered: true,
    maxSalesmanDiscountPct: 10,
    invoiceDiscountPct: 25,
    lines: [
      {
        itemId: 'item_1',
        name: 'Coffee 500g',
        unit: 'pack',
        qty: 2,
        unitPricePaise: 25000,
        discountPct: 0,
        gstClassification: 'taxable',
        gstRatePct: 5,
      },
    ],
  });
  assert.equal(discViolation.ok, false);
  assert.equal(discViolation.tamperDetected, true);
});
