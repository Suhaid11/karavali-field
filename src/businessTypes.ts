export type GstClassification = 'taxable' | 'exempt' | 'nil_rated' | 'non_gst';
export type TaxDirection = 'intra_state' | 'inter_state' | 'exempt';
export type PriceTaxMode = 'exclusive' | 'inclusive';
export type PartyType = 'customer' | 'supplier' | 'both';
export type ItemKind = 'product' | 'service';
export type PaymentMode = 'cash' | 'upi' | 'bank' | 'cheque' | 'card';

export type SalesDocType =
  | 'quotation'
  | 'sales_order'
  | 'delivery_challan'
  | 'invoice'
  | 'credit_note';

export type PurchaseDocType =
  | 'purchase_order'
  | 'purchase_receipt'
  | 'purchase_bill'
  | 'debit_note';

export type DocStatus = 'draft' | 'posted' | 'cancelled' | 'converted';

export interface IndianStateOption {
  code: string;
  name: string;
}

export const INDIAN_STATES: IndianStateOption[] = [
  { code: '29', name: 'Karnataka' },
  { code: '27', name: 'Maharashtra' },
  { code: '33', name: 'Tamil Nadu' },
  { code: '32', name: 'Kerala' },
  { code: '36', name: 'Telangana' },
  { code: '37', name: 'Andhra Pradesh' },
  { code: '30', name: 'Goa' },
  { code: '24', name: 'Gujarat' },
  { code: '07', name: 'Delhi' },
  { code: '09', name: 'Uttar Pradesh' },
  { code: '06', name: 'Haryana' },
  { code: '08', name: 'Rajasthan' },
  { code: '19', name: 'West Bengal' },
  { code: '23', name: 'Madhya Pradesh' },
  { code: '34', name: 'Puducherry' },
];

export interface BusinessSettings {
  id: 'default';
  organizationId?: string;
  businessName: string;
  legalName: string;
  gstin: string;
  gstRegistered: boolean;
  stateCode: string;
  stateName: string;
  addressLine1: string;
  city: string;
  pinCode: string;
  phone: string;
  email: string;
  /** India standard FY starts April (4) */
  fyStartMonth: number;
  invoicePrefix: string;
  quotationPrefix: string;
  orderPrefix: string;
  challanPrefix: string;
  creditNotePrefix: string;
  purchaseOrderPrefix: string;
  receiptPrefix: string;
  billPrefix: string;
  debitNotePrefix: string;
  invoiceTerms: string;
  invoiceFooter: string;
  bankDetails: string;
  upiId: string;
  allowNegativeStock: boolean;
  /** Maximum percentage discount a salesman may apply without Admin override (0-100) */
  maxSalesmanDiscountPct?: number;
  roundOffEnabled: boolean;
  updatedAtMs: number;
}

export interface Party {
  id: string;
  organizationId?: string;
  type: PartyType;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  gstin: string;
  billingAddress: string;
  shippingAddress: string;
  city: string;
  pinCode: string;
  stateCode: string;
  stateName: string;
  creditDays: number;
  creditLimitPaise: number;
  /** Positive = receivable from customer / payable to supplier per party type */
  openingBalancePaise: number;
  openingBalanceSide: 'dr' | 'cr';
  linkedShopId?: string;
  notes: string;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export type WarehouseKind = 'main' | 'salesman' | 'quarantine' | 'other';
export type ReturnStockCondition = 'saleable' | 'damaged' | 'quarantine' | 'lost';

export interface BusinessItem {
  id: string;
  organizationId?: string;
  kind: ItemKind;
  name: string;
  sku: string;
  barcode: string;
  unit: string;
  hsnSac: string;
  category: string;
  gstClassification: GstClassification;
  /** Whole percentage e.g. 0, 5, 12, 18, 28 */
  gstRatePct: number;
  sellingPricePaise: number;
  /** Admin-only — never exposed to salesmen */
  purchaseCostPaise: number;
  defaultDiscountPct?: number;
  priceTaxMode?: PriceTaxMode;
  trackStock: boolean;
  minStock: number;
  defaultWarehouseId: string;
  remarks?: string;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface Warehouse {
  id: string;
  organizationId?: string;
  name: string;
  code: string;
  address: string;
  isDefault: boolean;
  kind?: WarehouseKind;
  assignedSalesmanUid?: string;
  assignedSalesmanName?: string;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface DocLineItem {
  lineId: string;
  itemId: string;
  name: string;
  sku: string;
  hsnSac: string;
  unit: string;
  qty: number;
  unitPricePaise: number;
  defaultUnitPricePaise?: number;
  discountPct: number;
  discountFlatPaise: number;
  gstClassification: GstClassification;
  gstRatePct: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  lineTotalPaise: number;
  trackStock: boolean;
}

export interface SellerSnapshot {
  businessName: string;
  legalName: string;
  gstin: string;
  gstRegistered: boolean;
  stateCode: string;
  stateName: string;
  addressLine1: string;
  city: string;
  pinCode: string;
  phone: string;
  email: string;
  bankDetails: string;
  upiId: string;
  invoiceTerms: string;
  invoiceFooter: string;
}

export interface PartySnapshot {
  partyId: string;
  name: string;
  phone: string;
  gstin: string;
  billingAddress: string;
  city: string;
  pinCode: string;
  stateCode: string;
  stateName: string;
}

export interface SalesDocument {
  id: string;
  organizationId?: string;
  docType: SalesDocType;
  /** Blank for offline/unsynced drafts — assigned atomically online on posting */
  docNumber: string;
  financialYear: string;
  /** YYYY-MM-DD in India time (IST) */
  docDate: string;
  dueDate: string;
  status: DocStatus;
  partyId: string;
  partySnapshot: PartySnapshot;
  sellerSnapshot: SellerSnapshot;
  placeOfSupplyCode: string;
  placeOfSupplyName: string;
  taxDirection: TaxDirection;
  priceMode: PriceTaxMode;
  warehouseId: string;
  lines: DocLineItem[];
  subtotalPaise: number;
  lineDiscountPaise: number;
  invoiceDiscountPct?: number;
  invoiceDiscountPaise: number;
  taxableTotalPaise: number;
  cgstTotalPaise: number;
  sgstTotalPaise: number;
  igstTotalPaise: number;
  taxTotalPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  paidPaise: number;
  balancePaise: number;
  notes: string;
  convertedFromId?: string;
  convertedFromType?: SalesDocType;
  convertedToId?: string;
  originalInvoiceId?: string;
  restockOnReturn?: boolean;
  returnReason?: string;
  returnCondition?: ReturnStockCondition;
  /** Field sales integration links to prevent double counting */
  linkedVisitId?: string;
  linkedSaleEntryId?: string;
  salesmanUid?: string;
  salesmanName?: string;
  routeId?: string;
  routeName?: string;
  shopId?: string;
  offlineDraft?: boolean;
  isPosSale?: boolean;
  createdByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
  postedAtMs?: number;
}

export interface PurchaseDocument {
  id: string;
  organizationId?: string;
  docType: PurchaseDocType;
  docNumber: string;
  supplierInvoiceNo: string;
  /** Normalized supplierId|invoiceNo|fy for duplicate guard */
  supplierInvoiceKey: string;
  financialYear: string;
  docDate: string;
  dueDate: string;
  status: DocStatus;
  partyId: string;
  partySnapshot: PartySnapshot;
  taxDirection: TaxDirection;
  priceMode: PriceTaxMode;
  warehouseId: string;
  lines: DocLineItem[];
  subtotalPaise: number;
  lineDiscountPaise: number;
  invoiceDiscountPaise: number;
  taxableTotalPaise: number;
  cgstTotalPaise: number;
  sgstTotalPaise: number;
  igstTotalPaise: number;
  taxTotalPaise: number;
  roundOffPaise: number;
  grandTotalPaise: number;
  paidPaise: number;
  balancePaise: number;
  notes: string;
  convertedFromId?: string;
  convertedFromType?: PurchaseDocType;
  convertedToId?: string;
  originalBillId?: string;
  /** True if stock was already received via purchase_receipt so bill avoids double stock-in */
  stockAlreadyReceived?: boolean;
  createdByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
  postedAtMs?: number;
}

export interface PaymentAllocation {
  docId: string;
  docNumber: string;
  docKind: 'sales_invoice' | 'purchase_bill';
  amountPaise: number;
}

export interface PaymentRecord {
  id: string;
  organizationId?: string;
  direction: 'in' | 'out';
  paymentNumber: string;
  financialYear: string;
  paymentDate: string;
  partyId: string;
  partyName: string;
  mode: PaymentMode;
  accountId: string;
  accountName: string;
  reference: string;
  amountPaise: number;
  allocatedPaise: number;
  unallocatedAdvancePaise: number;
  allocations: PaymentAllocation[];
  idempotencyKey: string;
  notes: string;
  status: 'posted' | 'reversed';
  reversedById?: string;
  createdByUid: string;
  createdAtMs: number;
}

export interface CashBankAccount {
  id: string;
  organizationId?: string;
  name: string;
  kind: 'cash' | 'bank' | 'upi';
  accountNumberMasked: string;
  ifsc: string;
  openingBalancePaise: number;
  ledgerAccountId: string;
  active: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface CashBankTransfer {
  id: string;
  organizationId?: string;
  transferDate: string;
  fromAccountId: string;
  fromAccountName: string;
  toAccountId: string;
  toAccountName: string;
  amountPaise: number;
  reference: string;
  notes: string;
  createdByUid: string;
  createdAtMs: number;
}

export interface ExpenseRecord {
  id: string;
  organizationId?: string;
  kind: 'expense' | 'other_income';
  entryNumber: string;
  financialYear: string;
  entryDate: string;
  category: string;
  partyId?: string;
  partyName: string;
  accountId: string;
  accountName: string;
  paymentMode: PaymentMode;
  taxablePaise: number;
  gstRatePct: number;
  taxDirection: TaxDirection;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
  reference: string;
  notes: string;
  status: 'posted' | 'reversed';
  createdByUid: string;
  createdAtMs: number;
}

export type StockMovementType =
  | 'opening'
  | 'purchase_receipt'
  | 'purchase_bill'
  | 'sale_invoice'
  | 'sale_return'
  | 'purchase_return'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'transfer_out'
  | 'transfer_in';

export interface StockMovement {
  id: string;
  organizationId?: string;
  itemId: string;
  itemName: string;
  sku: string;
  warehouseId: string;
  warehouseName: string;
  movementType: StockMovementType;
  movementDate: string;
  /** Signed quantity: positive = stock in, negative = stock out */
  qtyDelta: number;
  unitCostPaise: number;
  /** Signed inventory value change in paise */
  valueDeltaPaise: number;
  refDocType: string;
  refDocId: string;
  refDocNumber: string;
  transferPairId?: string;
  condition?: ReturnStockCondition;
  reason: string;
  createdByUid: string;
  createdAtMs: number;
}

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface Account {
  id: string;
  organizationId?: string;
  code: string;
  name: string;
  type: AccountType;
  isSystem: boolean;
  openingDebitPaise: number;
  openingCreditPaise: number;
  active: boolean;
}

export interface JournalLine {
  accountId: string;
  accountCode: string;
  accountName: string;
  debitPaise: number;
  creditPaise: number;
  partyId?: string;
  memo?: string;
}

export interface JournalEntry {
  id: string;
  organizationId?: string;
  entryNumber: string;
  financialYear: string;
  entryDate: string;
  description: string;
  sourceType:
    | 'sales_invoice'
    | 'credit_note'
    | 'purchase_bill'
    | 'debit_note'
    | 'payment_in'
    | 'payment_out'
    | 'expense'
    | 'other_income'
    | 'opening_stock'
    | 'stock_adjustment'
    | 'cash_transfer'
    | 'manual'
    | 'reversal';
  sourceId: string;
  lines: JournalLine[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  status: 'posted' | 'reversed';
  reversalOfId?: string;
  reversedById?: string;
  createdByUid: string;
  createdAtMs: number;
}

export interface DocumentSequence {
  id: string;
  docType: string;
  financialYear: string;
  prefix: string;
  lastNumber: number;
  updatedAtMs: number;
}

export interface BusinessAuditLog {
  id: string;
  organizationId?: string;
  entityType: string;
  entityId: string;
  action: string;
  summary: string;
  actorUid: string;
  actorName: string;
  createdAtMs: number;
}

export type AgeingBucketKey = 'current' | 'days_1_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus';

export interface AgeingSummary {
  currentPaise: number;
  days1To30Paise: number;
  days31To60Paise: number;
  days61To90Paise: number;
  days90PlusPaise: number;
  totalPaise: number;
}
