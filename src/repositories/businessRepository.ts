import type { BusinessDataset } from '../data/sampleBusinessData';
import type { BusinessEnvInfo } from '../utils/businessEnv';
import type {
  BusinessAuditLog,
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  ExpenseRecord,
  JournalEntry,
  Party,
  PaymentRecord,
  PurchaseDocument,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes';
import type {
  StockBalanceRecord,
  StockReconciliationReport,
  TxPostingResult,
} from '../utils/businessTransactions';

export interface PageResult<T> {
  items: T[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface BusinessRepository {
  readonly env: BusinessEnvInfo;

  loadFullDataset(): Promise<BusinessDataset>;
  resetSampleDataset(): Promise<BusinessDataset>;
  commitDatasetChange(prev: BusinessDataset, next: BusinessDataset, actorUid: string): Promise<void>;

  saveSettings(settings: BusinessSettings, actorUid: string): Promise<void>;
  saveParty(party: Party, actorUid: string): Promise<void>;
  saveItem(item: BusinessItem, actorUid: string): Promise<void>;
  saveWarehouse(warehouse: Warehouse, actorUid: string): Promise<void>;
  saveCashBankAccount(account: CashBankAccount, actorUid: string): Promise<void>;

  listSalesDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<SalesDocument>>;
  listPurchaseDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PurchaseDocument>>;
  listPaymentsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PaymentRecord>>;
  listStockMovementsPage(pageSize: number, cursor?: string | null): Promise<PageResult<StockMovement>>;
  listJournalsPage(pageSize: number, cursor?: string | null): Promise<PageResult<JournalEntry>>;
  listAuditLogsPage(pageSize: number, cursor?: string | null): Promise<PageResult<BusinessAuditLog>>;
  listStockBalances(): Promise<StockBalanceRecord[]>;

  postSalesInvoice(params: {
    invoiceDraft: SalesDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    itemFallbackCosts: Record<string, number>;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postPurchaseBill(params: {
    billDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postCreditNote(params: {
    creditNoteDraft: SalesDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    quarantineWarehouse?: Warehouse;
    priorReturnedQtyByItem?: Record<string, number>;
    itemFallbackCosts: Record<string, number>;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postDebitNote(params: {
    debitNoteDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postPayment(params: {
    id: string;
    direction: 'in' | 'out';
    paymentDate: string;
    party: Party;
    mode: PaymentRecord['mode'];
    account: CashBankAccount;
    reference: string;
    amountPaise: number;
    allocations: Array<{ docId: string; docKind: 'sales_invoice' | 'purchase_bill'; amountPaise: number }>;
    notes: string;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postExpense(params: {
    expense: ExpenseRecord;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postCashTransfer(params: {
    id: string;
    transferDate: string;
    fromAccount: CashBankAccount;
    toAccount: CashBankAccount;
    amountPaise: number;
    reference: string;
    notes: string;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postOpeningStock(params: {
    id: string;
    item: BusinessItem;
    warehouse: Warehouse;
    qty: number;
    unitCostPaise: number;
    movementDate: string;
    reason?: string;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postStockAdjustment(params: {
    id: string;
    item: BusinessItem;
    warehouse: Warehouse;
    qtyDelta: number;
    unitCostPaise: number;
    movementDate: string;
    reason: string;
    allowNegativeStock: boolean;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  postStockTransfer(params: {
    transferPairId: string;
    item: BusinessItem;
    fromWarehouse: Warehouse;
    toWarehouse: Warehouse;
    qty: number;
    movementDate: string;
    reason: string;
    allowNegativeStock: boolean;
    idempotencyKey: string;
    actorUid: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  reverseJournal(params: {
    originalJournalId: string;
    reversalDate: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult>;

  reconcileStock(): Promise<StockReconciliationReport>;
}

