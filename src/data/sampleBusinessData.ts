import type {
  Account,
  BusinessAuditLog,
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  CashBankTransfer,
  DocumentSequence,
  ExpenseRecord,
  JournalEntry,
  Party,
  PaymentRecord,
  PurchaseDocument,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes';
import {
  allocateNextDocumentNumber,
  calculateDocumentTotals,
  determineTaxDirection,
  getIndianFinancialYear,
  makePartySnapshot,
  makeSellerSnapshot,
} from '../utils/billing';
import {
  buildExpenseJournal,
  buildPaymentJournal,
  buildPurchaseBillJournal,
  buildSalesInvoiceJournal,
  STARTER_ACCOUNTS,
} from '../utils/accounting';
import { makeSupplierInvoiceKey } from '../utils/inventory';
import { shiftIstDate } from '../utils/analytics';
import { getIndiaDateString } from '../utils/routes';

export interface BusinessDataset {
  settings: BusinessSettings;
  parties: Party[];
  items: BusinessItem[];
  warehouses: Warehouse[];
  salesDocs: SalesDocument[];
  purchaseDocs: PurchaseDocument[];
  payments: PaymentRecord[];
  expenses: ExpenseRecord[];
  cashBankAccounts: CashBankAccount[];
  transfers: CashBankTransfer[];
  stockMovements: StockMovement[];
  accounts: Account[];
  journals: JournalEntry[];
  sequences: DocumentSequence[];
  auditLogs: BusinessAuditLog[];
}

export const DEFAULT_EMPTY_BUSINESS_SETTINGS: BusinessSettings = {
  id: 'default',
  businessName: 'Karavali Field',
  legalName: '',
  gstRegistered: true,
  gstin: '',
  stateCode: '29',
  stateName: 'Karnataka',
  addressLine1: '',
  city: 'Bengaluru',
  pinCode: '',
  phone: '',
  email: '',
  fyStartMonth: 4,
  invoicePrefix: 'KF',
  quotationPrefix: 'QT',
  orderPrefix: 'SO',
  challanPrefix: 'DC',
  creditNotePrefix: 'CN',
  purchaseOrderPrefix: 'PO',
  receiptPrefix: 'GRN',
  billPrefix: 'PB',
  debitNotePrefix: 'DN',
  bankDetails: '',
  upiId: '',
  invoiceTerms: '1. Goods once sold will be taken back only against an approved Credit Note.\n2. Subject to local jurisdiction.',
  invoiceFooter: 'Thank you for your business.',
  allowNegativeStock: false,
  maxSalesmanDiscountPct: 10,
  roundOffEnabled: true,
  updatedAtMs: Date.now(),
};

/**
 * Clean, empty operational BusinessDataset with zero synthetic parties, items, invoices,
 * purchases, payments, expenses, stock movements, or journals.
 * Retains only required structural accounts (Chart of Accounts with zero opening balances),
 * Main Warehouse, Quarantine / Damaged location, and empty Cash/UPI/Bank accounts.
 */
export function createEmptyBusinessDataset(nowMs: number = Date.now()): BusinessDataset {
  const warehouses: Warehouse[] = [
    {
      id: 'wh_main',
      name: 'Main Warehouse',
      code: 'MAIN',
      address: '',
      isDefault: true,
      kind: 'main',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
    {
      id: 'wh_quarantine',
      name: 'Quarantine / Damaged Stock',
      code: 'QRN',
      address: '',
      isDefault: false,
      kind: 'quarantine',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  ];

  const cashBankAccounts: CashBankAccount[] = [
    {
      id: 'cb_cash',
      name: 'Cash in Hand',
      kind: 'cash',
      accountNumberMasked: '',
      ifsc: '',
      ledgerAccountId: 'acc_cash',
      openingBalancePaise: 0,
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
    {
      id: 'cb_upi',
      name: 'UPI Account',
      kind: 'upi',
      accountNumberMasked: '',
      ifsc: '',
      ledgerAccountId: 'acc_bank',
      openingBalancePaise: 0,
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
    {
      id: 'cb_bank',
      name: 'Bank Account',
      kind: 'bank',
      accountNumberMasked: '',
      ifsc: '',
      ledgerAccountId: 'acc_bank',
      openingBalancePaise: 0,
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    },
  ];

  return {
    settings: { ...DEFAULT_EMPTY_BUSINESS_SETTINGS, updatedAtMs: nowMs },
    parties: [],
    items: [],
    warehouses,
    salesDocs: [],
    purchaseDocs: [],
    payments: [],
    expenses: [],
    cashBankAccounts,
    transfers: [],
    stockMovements: [],
    accounts: STARTER_ACCOUNTS.map((a) => ({ ...a, openingDebitPaise: 0, openingCreditPaise: 0 })),
    journals: [],
    sequences: [],
    auditLogs: [],
  };
}

/**
 * Isolated test fixture dataset ONLY — never auto-seeded into operational screens.
 */
export function createSampleBusinessDataset(nowMs: number = Date.now()): BusinessDataset {
  const today = getIndiaDateString(nowMs);
  const fy = getIndianFinancialYear(today);
  const d = (daysAgo: number) => shiftIstDate(today, -daysAgo);

  const settings: BusinessSettings = {
    id: 'default',
    businessName: 'Karavali Field',
    legalName: 'Karavali Field Distribution Pvt. Ltd.',
    gstin: '29AABCK1234F1Z5',
    gstRegistered: true,
    stateCode: '29',
    stateName: 'Karnataka',
    addressLine1: 'No. 42, 100 Feet Road, Indiranagar',
    city: 'Bengaluru',
    pinCode: '560038',
    phone: '+91 98450 11223',
    email: 'accounts@karavalifield.local',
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
    invoiceTerms: '1. Goods once sold will be taken back only with approved Credit Note.\n2. Subject to Bengaluru jurisdiction.\n3. Please clear overdue balance before next beat visit.',
    invoiceFooter: 'Thank you for partnering with Karavali Field — Every galli. Every rupee.',
    bankDetails: 'HDFC Bank · Indiranagar Branch · A/c 50200012345678 · IFSC HDFC0000123',
    upiId: 'karavalifield@hdfcbank',
    allowNegativeStock: false,
    roundOffEnabled: true,
    updatedAtMs: nowMs,
  };

  const sellerSnap = makeSellerSnapshot(settings);

  const warehouses: Warehouse[] = [
    {
      id: 'wh_main',
      name: 'Indiranagar Main Godown',
      code: 'IND-01',
      address: '100 Feet Road, Indiranagar, Bengaluru 560038',
      isDefault: true,
      active: true,
      createdAtMs: nowMs - 86400000 * 30,
      updatedAtMs: nowMs - 86400000 * 30,
    },
    {
      id: 'wh_south',
      name: 'Electronic City Hub',
      code: 'EC-02',
      address: 'Phase 1 Industrial Layout, Electronic City, Bengaluru 560100',
      isDefault: false,
      active: true,
      createdAtMs: nowMs - 86400000 * 25,
      updatedAtMs: nowMs - 86400000 * 25,
    },
  ];

  const parties: Party[] = [
    {
      id: 'party_lakshmi',
      type: 'customer',
      name: 'Sri Lakshmi Provision Mart',
      contactPerson: 'Prakash Hegde',
      phone: '9845123401',
      email: '',
      gstin: '29AAPCS1122K1Z3',
      billingAddress: 'Shop 4, ITPL Main Road, Whitefield',
      shippingAddress: 'Shop 4, ITPL Main Road, Whitefield',
      city: 'Bengaluru',
      pinCode: '560066',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 15,
      creditLimitPaise: 5000000,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      linkedShopId: 'shop_blr_whitefield',
      notes: 'Weekly Tuesday & Friday beat',
      active: true,
      createdAtMs: nowMs - 86400000 * 20,
      updatedAtMs: nowMs - 86400000 * 20,
    },
    {
      id: 'party_neeladri',
      type: 'customer',
      name: 'Neeladri Super Store',
      contactPerson: 'Suresh Babu',
      phone: '9448221102',
      email: '',
      gstin: '',
      billingAddress: 'No. 18, Neeladri Road, Phase 1',
      shippingAddress: 'No. 18, Neeladri Road, Phase 1',
      city: 'Bengaluru',
      pinCode: '560100',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 7,
      creditLimitPaise: 3000000,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      linkedShopId: 'shop_blr_ecity',
      notes: 'Prefers UPI receipts',
      active: true,
      createdAtMs: nowMs - 86400000 * 18,
      updatedAtMs: nowMs - 86400000 * 18,
    },
    {
      id: 'party_northgate',
      type: 'customer',
      name: 'North Gate Traders',
      contactPerson: 'Deepak Rao',
      phone: '9900445503',
      email: '',
      gstin: '27AADCN9988M1Z9',
      billingAddress: '16th A Cross, Yelahanka New Town',
      shippingAddress: 'Pune Branch Warehouse (Inter-state)',
      city: 'Pune',
      pinCode: '411001',
      stateCode: '27',
      stateName: 'Maharashtra',
      creditDays: 30,
      creditLimitPaise: 10000000,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      linkedShopId: 'shop_blr_yelahanka',
      notes: 'Inter-state billing demo party (IGST)',
      active: true,
      createdAtMs: nowMs - 86400000 * 15,
      updatedAtMs: nowMs - 86400000 * 15,
    },
    {
      id: 'party_kaveri_sup',
      type: 'supplier',
      name: 'Kaveri Wholesale Agro Foods',
      contactPerson: 'Ramesh Shetty',
      phone: '9844099887',
      email: 'billing@kaveriagro.local',
      gstin: '29AAACK5544P1Z2',
      billingAddress: 'APMC Yard, Yeshwanthpur',
      shippingAddress: 'APMC Yard, Yeshwanthpur',
      city: 'Bengaluru',
      pinCode: '560022',
      stateCode: '29',
      stateName: 'Karnataka',
      creditDays: 21,
      creditLimitPaise: 0,
      openingBalancePaise: 0,
      openingBalanceSide: 'cr',
      notes: 'Primary edible oil & staples supplier',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
  ];

  const items: BusinessItem[] = [
    {
      id: 'item_oil_1l',
      kind: 'product',
      name: 'Sunflower Oil 1L Box (12 Pouches)',
      sku: 'KF-OIL-1L',
      barcode: '890100100101',
      unit: 'Box',
      hsnSac: '1512',
      category: 'Edible Oil',
      gstClassification: 'taxable',
      gstRatePct: 5,
      sellingPricePaise: 144000,
      purchaseCostPaise: 118000,
      trackStock: true,
      minStock: 15,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
    {
      id: 'item_rice_25kg',
      kind: 'product',
      name: 'Sona Masoori Rice 25kg Bag',
      sku: 'KF-RIC-25',
      barcode: '890100100202',
      unit: 'Bag',
      hsnSac: '1006',
      category: 'Grains',
      gstClassification: 'taxable',
      gstRatePct: 5,
      sellingPricePaise: 165000,
      purchaseCostPaise: 138000,
      trackStock: true,
      minStock: 12,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
    {
      id: 'item_tea_500g',
      kind: 'product',
      name: 'Filter Tea Gold 500g Carton',
      sku: 'KF-TEA-500',
      barcode: '890100100303',
      unit: 'Carton',
      hsnSac: '0902',
      category: 'Beverages',
      gstClassification: 'taxable',
      gstRatePct: 12,
      sellingPricePaise: 96000,
      purchaseCostPaise: 75000,
      trackStock: true,
      minStock: 10,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
    {
      id: 'item_soap_pack',
      kind: 'product',
      name: 'Neem Bath Soap Pack (24 pcs)',
      sku: 'KF-SOP-24',
      barcode: '890100100404',
      unit: 'Case',
      hsnSac: '3401',
      category: 'Personal Care',
      gstClassification: 'taxable',
      gstRatePct: 18,
      sellingPricePaise: 72000,
      purchaseCostPaise: 54000,
      trackStock: true,
      minStock: 20,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
    {
      id: 'item_delivery_fee',
      kind: 'service',
      name: 'Express Delivery Charge',
      sku: 'KF-SRV-DEL',
      barcode: '',
      unit: 'Trip',
      hsnSac: '9968',
      category: 'Services',
      gstClassification: 'taxable',
      gstRatePct: 18,
      sellingPricePaise: 25000,
      purchaseCostPaise: 0,
      trackStock: false,
      minStock: 0,
      defaultWarehouseId: 'wh_main',
      active: true,
      createdAtMs: nowMs - 86400000 * 28,
      updatedAtMs: nowMs - 86400000 * 28,
    },
  ];

  const cashBankAccounts: CashBankAccount[] = [
    {
      id: 'cb_cash',
      name: 'Cash Drawer — Indiranagar',
      kind: 'cash',
      accountNumberMasked: 'CASH-01',
      ifsc: '',
      openingBalancePaise: 2500000,
      ledgerAccountId: 'acc_cash',
      active: true,
      createdAtMs: nowMs - 86400000 * 30,
      updatedAtMs: nowMs - 86400000 * 30,
    },
    {
      id: 'cb_bank',
      name: 'HDFC Current Account',
      kind: 'bank',
      accountNumberMasked: 'XXXX5678',
      ifsc: 'HDFC0000123',
      openingBalancePaise: 15000000,
      ledgerAccountId: 'acc_bank',
      active: true,
      createdAtMs: nowMs - 86400000 * 30,
      updatedAtMs: nowMs - 86400000 * 30,
    },
    {
      id: 'cb_upi',
      name: 'HDFC Merchant UPI',
      kind: 'upi',
      accountNumberMasked: 'karavalifield@hdfcbank',
      ifsc: '',
      openingBalancePaise: 0,
      ledgerAccountId: 'acc_bank',
      active: true,
      createdAtMs: nowMs - 86400000 * 30,
      updatedAtMs: nowMs - 86400000 * 30,
    },
  ];

  let sequences: DocumentSequence[] = [];
  const nextSeq = (docType: string, prefix: string) => {
    const r = allocateNextDocumentNumber(sequences, docType, prefix, fy, nowMs);
    sequences = r.updatedSequences;
    return r.nextNumber;
  };

  // Initial stock movements from a posted Purchase Bill
  const sup = parties[3];
  const pbLinesCalc = calculateDocumentTotals(
    [
      { lineId: 'pl1', itemId: 'item_oil_1l', name: items[0].name, sku: items[0].sku, hsnSac: items[0].hsnSac, unit: items[0].unit, qty: 40, unitPricePaise: 118000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true },
      { lineId: 'pl2', itemId: 'item_rice_25kg', name: items[1].name, sku: items[1].sku, hsnSac: items[1].hsnSac, unit: items[1].unit, qty: 30, unitPricePaise: 138000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true },
      { lineId: 'pl3', itemId: 'item_tea_500g', name: items[2].name, sku: items[2].sku, hsnSac: items[2].hsnSac, unit: items[2].unit, qty: 20, unitPricePaise: 75000, gstClassification: 'taxable', gstRatePct: 12, trackStock: true },
      { lineId: 'pl4', itemId: 'item_soap_pack', name: items[3].name, sku: items[3].sku, hsnSac: items[3].hsnSac, unit: items[3].unit, qty: 18, unitPricePaise: 54000, gstClassification: 'taxable', gstRatePct: 18, trackStock: true },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );

  const pbNumber = nextSeq('purchase_bill', settings.billPrefix);
  const pb1: PurchaseDocument = {
    id: 'pb_sample_1',
    docType: 'purchase_bill',
    docNumber: pbNumber,
    supplierInvoiceNo: 'KAF/26-27/884',
    supplierInvoiceKey: makeSupplierInvoiceKey(sup.id, 'KAF/26-27/884', fy),
    financialYear: fy,
    docDate: d(12),
    dueDate: d(-9),
    status: 'posted',
    partyId: sup.id,
    partySnapshot: makePartySnapshot(sup),
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: 'wh_main',
    ...pbLinesCalc,
    paidPaise: 6000000,
    balancePaise: pbLinesCalc.grandTotalPaise - 6000000,
    notes: 'Monthly replenishment stock inward',
    stockAlreadyReceived: false,
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 12,
    updatedAtMs: nowMs - 86400000 * 12,
    postedAtMs: nowMs - 86400000 * 12,
  };

  const stockMovements: StockMovement[] = pb1.lines.map((l, idx) => ({
    id: `sm_pb1_${idx}`,
    itemId: l.itemId,
    itemName: l.name,
    sku: l.sku,
    warehouseId: 'wh_main',
    warehouseName: 'Indiranagar Main Godown',
    movementType: 'purchase_bill',
    movementDate: pb1.docDate,
    qtyDelta: l.qty,
    unitCostPaise: l.unitPricePaise,
    valueDeltaPaise: l.qty * l.unitPricePaise,
    refDocType: 'purchase_bill',
    refDocId: pb1.id,
    refDocNumber: pb1.docNumber,
    reason: 'Supplier bill stock-in',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 12 + idx,
  }));

  // Sample Invoice 1 (Intra-state, partially paid)
  const inv1Calc = calculateDocumentTotals(
    [
      { lineId: 'sl1', itemId: 'item_oil_1l', name: items[0].name, sku: items[0].sku, hsnSac: items[0].hsnSac, unit: items[0].unit, qty: 8, unitPricePaise: 144000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true },
      { lineId: 'sl2', itemId: 'item_rice_25kg', name: items[1].name, sku: items[1].sku, hsnSac: items[1].hsnSac, unit: items[1].unit, qty: 6, unitPricePaise: 165000, gstClassification: 'taxable', gstRatePct: 5, trackStock: true },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  const inv1No = nextSeq('invoice', settings.invoicePrefix);
  const inv1: SalesDocument = {
    id: 'inv_sample_1',
    docType: 'invoice',
    docNumber: inv1No,
    financialYear: fy,
    docDate: d(5),
    dueDate: d(-10),
    status: 'posted',
    partyId: parties[0].id,
    partySnapshot: makePartySnapshot(parties[0]),
    sellerSnapshot: sellerSnap,
    placeOfSupplyCode: '29',
    placeOfSupplyName: 'Karnataka',
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: 'wh_main',
    ...inv1Calc,
    paidPaise: 1500000,
    balancePaise: inv1Calc.grandTotalPaise - 1500000,
    notes: 'Regular Whitefield beat delivery',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 5,
    updatedAtMs: nowMs - 86400000 * 5,
    postedAtMs: nowMs - 86400000 * 5,
  };
  const inv1Cogs = 8 * 118000 + 6 * 138000;
  inv1.lines.forEach((l, idx) => {
    const cost = l.itemId === 'item_oil_1l' ? 118000 : 138000;
    stockMovements.push({
      id: `sm_inv1_${idx}`,
      itemId: l.itemId,
      itemName: l.name,
      sku: l.sku,
      warehouseId: 'wh_main',
      warehouseName: 'Indiranagar Main Godown',
      movementType: 'sale_invoice',
      movementDate: inv1.docDate,
      qtyDelta: -l.qty,
      unitCostPaise: cost,
      valueDeltaPaise: -(l.qty * cost),
      refDocType: 'sales_invoice',
      refDocId: inv1.id,
      refDocNumber: inv1.docNumber,
      reason: 'Invoice outward',
      createdByUid: 'preview-admin-1',
      createdAtMs: nowMs - 86400000 * 5 + idx,
    });
  });

  // Sample Invoice 2 (Inter-state IGST, overdue for ageing chart)
  const dir2 = determineTaxDirection(settings.stateCode, parties[2].stateCode, true);
  const inv2Calc = calculateDocumentTotals(
    [
      { lineId: 'sl21', itemId: 'item_tea_500g', name: items[2].name, sku: items[2].sku, hsnSac: items[2].hsnSac, unit: items[2].unit, qty: 10, unitPricePaise: 96000, gstClassification: 'taxable', gstRatePct: 12, trackStock: true },
      { lineId: 'sl22', itemId: 'item_soap_pack', name: items[3].name, sku: items[3].sku, hsnSac: items[3].hsnSac, unit: items[3].unit, qty: 6, unitPricePaise: 72000, gstClassification: 'taxable', gstRatePct: 18, trackStock: true },
    ],
    { taxDirection: dir2, priceMode: 'exclusive', roundOffEnabled: true },
  );
  const inv2No = nextSeq('invoice', settings.invoicePrefix);
  const inv2: SalesDocument = {
    id: 'inv_sample_2',
    docType: 'invoice',
    docNumber: inv2No,
    financialYear: fy,
    docDate: d(38),
    dueDate: d(8), // Overdue 8 days -> 1-30 bucket
    status: 'posted',
    partyId: parties[2].id,
    partySnapshot: makePartySnapshot(parties[2]),
    sellerSnapshot: sellerSnap,
    placeOfSupplyCode: '27',
    placeOfSupplyName: 'Maharashtra',
    taxDirection: dir2,
    priceMode: 'exclusive',
    warehouseId: 'wh_main',
    ...inv2Calc,
    paidPaise: 0,
    balancePaise: inv2Calc.grandTotalPaise,
    notes: 'Inter-state dispatch (IGST)',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 38,
    updatedAtMs: nowMs - 86400000 * 38,
    postedAtMs: nowMs - 86400000 * 38,
  };
  const inv2Cogs = 10 * 75000 + 6 * 54000;
  inv2.lines.forEach((l, idx) => {
    const cost = l.itemId === 'item_tea_500g' ? 75000 : 54000;
    stockMovements.push({
      id: `sm_inv2_${idx}`,
      itemId: l.itemId,
      itemName: l.name,
      sku: l.sku,
      warehouseId: 'wh_main',
      warehouseName: 'Indiranagar Main Godown',
      movementType: 'sale_invoice',
      movementDate: inv2.docDate,
      qtyDelta: -l.qty,
      unitCostPaise: cost,
      valueDeltaPaise: -(l.qty * cost),
      refDocType: 'sales_invoice',
      refDocId: inv2.id,
      refDocNumber: inv2.docNumber,
      reason: 'Invoice outward',
      createdByUid: 'preview-admin-1',
      createdAtMs: nowMs - 86400000 * 38 + idx,
    });
  });

  // Sample Quotation (draft, ready to convert)
  const qtCalc = calculateDocumentTotals(
    [
      { lineId: 'ql1', itemId: 'item_oil_1l', name: items[0].name, sku: items[0].sku, hsnSac: items[0].hsnSac, unit: items[0].unit, qty: 12, unitPricePaise: 142000, discountPct: 2, gstClassification: 'taxable', gstRatePct: 5, trackStock: true },
    ],
    { taxDirection: 'intra_state', priceMode: 'exclusive', roundOffEnabled: true },
  );
  const qtNo = nextSeq('quotation', settings.quotationPrefix);
  const qt1: SalesDocument = {
    id: 'qt_sample_1',
    docType: 'quotation',
    docNumber: qtNo,
    financialYear: fy,
    docDate: d(1),
    dueDate: d(-6),
    status: 'draft',
    partyId: parties[1].id,
    partySnapshot: makePartySnapshot(parties[1]),
    sellerSnapshot: sellerSnap,
    placeOfSupplyCode: '29',
    placeOfSupplyName: 'Karnataka',
    taxDirection: 'intra_state',
    priceMode: 'exclusive',
    warehouseId: 'wh_main',
    ...qtCalc,
    paidPaise: 0,
    balancePaise: qtCalc.grandTotalPaise,
    notes: 'Festival bulk estimate',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000,
    updatedAtMs: nowMs - 86400000,
  };

  // Payments
  const payIn: PaymentRecord = {
    id: 'pay_sample_in_1',
    direction: 'in',
    paymentNumber: nextSeq('payment_in', 'RC'),
    financialYear: fy,
    paymentDate: d(3),
    partyId: parties[0].id,
    partyName: parties[0].name,
    mode: 'upi',
    accountId: 'cb_upi',
    accountName: 'HDFC Merchant UPI',
    reference: 'UPI432198765432',
    amountPaise: 1500000,
    allocatedPaise: 1500000,
    unallocatedAdvancePaise: 0,
    allocations: [{ docId: inv1.id, docNumber: inv1.docNumber, docKind: 'sales_invoice', amountPaise: 1500000 }],
    idempotencyKey: 'seed_pay_in_1',
    notes: 'Partial UPI collection against Whitefield invoice',
    status: 'posted',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 3,
  };

  const payOut: PaymentRecord = {
    id: 'pay_sample_out_1',
    direction: 'out',
    paymentNumber: nextSeq('payment_out', 'PV'),
    financialYear: fy,
    paymentDate: d(9),
    partyId: sup.id,
    partyName: sup.name,
    mode: 'bank',
    accountId: 'cb_bank',
    accountName: 'HDFC Current Account',
    reference: 'NEFT88776655',
    amountPaise: 6000000,
    allocatedPaise: 6000000,
    unallocatedAdvancePaise: 0,
    allocations: [{ docId: pb1.id, docNumber: pb1.docNumber, docKind: 'purchase_bill', amountPaise: 6000000 }],
    idempotencyKey: 'seed_pay_out_1',
    notes: 'Supplier settlement NEFT',
    status: 'posted',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 9,
  };

  // Expenses
  const exp1: ExpenseRecord = {
    id: 'exp_sample_1',
    kind: 'expense',
    entryNumber: nextSeq('expense', 'EX'),
    financialYear: fy,
    entryDate: d(4),
    category: 'Delivery Fuel & Logistics',
    partyName: 'IndianOil Indiranagar',
    accountId: 'cb_cash',
    accountName: 'Cash Drawer — Indiranagar',
    paymentMode: 'cash',
    taxablePaise: 220000,
    gstRatePct: 0,
    taxDirection: 'exempt',
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    totalPaise: 220000,
    reference: 'BILL-FUEL-44',
    notes: 'Weekly van diesel for East beat',
    status: 'posted',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 4,
  };

  const exp2: ExpenseRecord = {
    id: 'exp_sample_2',
    kind: 'expense',
    entryNumber: nextSeq('expense', 'EX'),
    financialYear: fy,
    entryDate: d(2),
    category: 'Godown Electricity & Utilities',
    partyName: 'BESCOM',
    accountId: 'cb_bank',
    accountName: 'HDFC Current Account',
    paymentMode: 'bank',
    taxablePaise: 145000,
    gstRatePct: 0,
    taxDirection: 'exempt',
    cgstPaise: 0,
    sgstPaise: 0,
    igstPaise: 0,
    totalPaise: 145000,
    reference: 'BESCOM-1226',
    notes: 'Indiranagar godown monthly bill',
    status: 'posted',
    createdByUid: 'preview-admin-1',
    createdAtMs: nowMs - 86400000 * 2,
  };

  // Balanced Double-Entry Journals
  const journals: JournalEntry[] = [
    buildPurchaseBillJournal(pb1, nextSeq('journal', 'JE'), 'preview-admin-1', pb1.createdAtMs),
    buildSalesInvoiceJournal(inv1, inv1Cogs, nextSeq('journal', 'JE'), 'preview-admin-1', inv1.createdAtMs),
    buildSalesInvoiceJournal(inv2, inv2Cogs, nextSeq('journal', 'JE'), 'preview-admin-1', inv2.createdAtMs),
    buildPaymentJournal(payIn, nextSeq('journal', 'JE'), 'preview-admin-1', payIn.createdAtMs),
    buildPaymentJournal(payOut, nextSeq('journal', 'JE'), 'preview-admin-1', payOut.createdAtMs),
    buildExpenseJournal(exp1, nextSeq('journal', 'JE'), 'preview-admin-1', exp1.createdAtMs),
    buildExpenseJournal(exp2, nextSeq('journal', 'JE'), 'preview-admin-1', exp2.createdAtMs),
  ];

  // Opening capital matches bank + cash opening balances cleanly
  const accounts: Account[] = STARTER_ACCOUNTS.map((a) => {
    if (a.id === 'acc_cash') return { ...a, openingDebitPaise: 2500000 };
    if (a.id === 'acc_bank') return { ...a, openingDebitPaise: 15000000 };
    if (a.id === 'acc_capital') return { ...a, openingCreditPaise: 17500000 };
    return { ...a };
  });

  const auditLogs: BusinessAuditLog[] = [
    {
      id: 'bal_seed_1',
      entityType: 'system',
      entityId: 'phase5_seed',
      action: 'initialize',
      summary: 'Initialized sample Karavali Field Business Suite dataset in preview storage.',
      actorUid: 'preview-admin-1',
      actorName: 'Mohd Suhaid',
      createdAtMs: nowMs,
    },
  ];

  return {
    settings,
    parties,
    items,
    warehouses,
    salesDocs: [inv1, inv2, qt1],
    purchaseDocs: [pb1],
    payments: [payIn, payOut],
    expenses: [exp1, exp2],
    cashBankAccounts,
    transfers: [],
    stockMovements,
    accounts,
    journals,
    sequences,
    auditLogs,
  };
}
