import type { BusinessDataset } from '../data/sampleBusinessData';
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
import type { BusinessRepository, PageResult } from './businessRepository';
import { resolveBusinessEnvironment, type BusinessEnvInfo } from '../utils/businessEnv';
import {
  loadBusinessDataset,
  resetSampleBusinessDataset,
  saveBusinessDataset,
} from '../utils/businessStore';
import { computeStockPositions } from '../utils/inventory';
import {
  BUSINESS_SCHEMA_VERSION,
  InMemoryTxStore,
  makeStockBalanceId,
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
  reconcileStockBalancesFromLedger,
  reverseJournalTx,
  sanitizeIdempotencyDocId,
  type StockBalanceRecord,
  type StockReconciliationReport,
  type TxPostingResult,
} from '../utils/businessTransactions';

function paginateArray<T extends { id: string }>(
  items: T[],
  pageSize: number,
  cursor?: string | null,
): PageResult<T> {
  const safeSize = Math.max(1, Math.min(pageSize, 200));
  let start = 0;
  if (cursor) {
    const idx = items.findIndex((x) => x.id === cursor);
    if (idx >= 0) start = idx + 1;
  }
  const slice = items.slice(start, start + safeSize);
  const hasMore = start + safeSize < items.length;
  return {
    items: slice,
    hasMore,
    nextCursor: hasMore && slice.length > 0 ? slice[slice.length - 1].id : null,
  };
}

function deriveStockBalancesFromMovements(movements: StockMovement[]): StockBalanceRecord[] {
  return computeStockPositions(movements).map((pos) => {
    const last = [...movements]
      .filter((m) => m.itemId === pos.itemId && m.warehouseId === pos.warehouseId)
      .sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
    return {
      id: makeStockBalanceId(pos.itemId, pos.warehouseId),
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      itemId: pos.itemId,
      warehouseId: pos.warehouseId,
      qtyOnHand: pos.qtyOnHand,
      avgUnitCostPaise: pos.avgUnitCostPaise,
      totalValuePaise: pos.totalValuePaise,
      lastMovementId: last?.id ?? '',
      updatedAtMs: last?.createdAtMs ?? Date.now(),
      updatedByUid: last?.createdByUid ?? 'preview',
    };
  });
}

/**
 * Local Preview repository adapter preserving all existing `beatadda_preview_biz_*` keys intact.
 * Never writes to Firestore.
 */
export class PreviewBusinessRepository implements BusinessRepository {
  readonly env: BusinessEnvInfo;
  // Keeps in-memory idempotencyKeys scoped to Preview session without adding new localStorage keys
  private readonly sessionIdempotency = new Map<string, unknown>();

  constructor() {
    this.env = resolveBusinessEnvironment({ useEmulator: false });
  }

  private async runPreviewTx(
    fn: (store: InMemoryTxStore) => Promise<TxPostingResult>,
  ): Promise<TxPostingResult> {
    const ds = loadBusinessDataset();
    const store = new InMemoryTxStore();
    for (const seq of ds.sequences) store.seed('documentSequences', seq.id, seq);
    for (const doc of ds.salesDocs) store.seed('salesDocuments', doc.id, doc);
    for (const doc of ds.purchaseDocs) store.seed('purchaseDocuments', doc.id, doc);
    for (const pay of ds.payments) store.seed('payments', pay.id, pay);
    for (const exp of ds.expenses) store.seed('expenses', exp.id, exp);
    for (const tr of ds.transfers) store.seed('cashBankTransfers', tr.id, tr);
    for (const move of ds.stockMovements) store.seed('stockMovements', move.id, move);
    for (const bal of deriveStockBalancesFromMovements(ds.stockMovements)) {
      store.seed('stockBalances', bal.id, bal);
    }
    for (const je of ds.journals) store.seed('journalEntries', je.id, je);
    for (const aud of ds.auditLogs) store.seed('businessAuditLogs', aud.id, aud);
    // Re-hydrate deterministic opening stock & duplicate supplier invoice guards across reloads
    for (const move of ds.stockMovements) {
      if (move.movementType === 'opening') {
        const guardId = sanitizeIdempotencyDocId(`open_${move.itemId}_${move.warehouseId}`);
        store.seed('idempotencyKeys', guardId, {
          id: guardId,
          key: `open_${move.itemId}_${move.warehouseId}`,
          opType: 'opening_stock',
          resultDocId: move.id,
          resultDocNumber: move.refDocNumber ?? move.id,
          createdByUid: move.createdByUid,
          createdAtMs: move.createdAtMs,
        });
      }
    }
    for (const bill of ds.purchaseDocs) {
      if (bill.docType === 'purchase_bill' && bill.status !== 'draft' && bill.supplierInvoiceKey) {
        const guardId = sanitizeIdempotencyDocId(`supinv_${bill.supplierInvoiceKey}`);
        store.seed('idempotencyKeys', guardId, {
          id: guardId,
          key: `supinv_${bill.supplierInvoiceKey}`,
          opType: 'purchase_bill',
          resultDocId: bill.id,
          resultDocNumber: bill.docNumber,
          createdByUid: bill.createdByUid,
          createdAtMs: bill.postedAtMs ?? bill.createdAtMs,
        });
      }
    }
    for (const [k, v] of this.sessionIdempotency.entries()) {
      store.seed('idempotencyKeys', k, v);
    }

    const result = await fn(store);
    if (!result.idempotentReplay) {
      for (const rec of store.list<{ id: string }>('idempotencyKeys')) {
        this.sessionIdempotency.set(rec.id, rec);
      }
      saveBusinessDataset({
        ...ds,
        sequences: store.list('documentSequences'),
        salesDocs: store.list('salesDocuments'),
        purchaseDocs: store.list('purchaseDocuments'),
        payments: store.list('payments'),
        expenses: store.list('expenses'),
        transfers: store.list('cashBankTransfers'),
        stockMovements: store.list('stockMovements'),
        journals: store.list('journalEntries'),
        auditLogs: store.list('businessAuditLogs'),
      });
    }
    return result;
  }

  async loadFullDataset(): Promise<BusinessDataset> {
    return loadBusinessDataset();
  }

  async resetSampleDataset(): Promise<BusinessDataset> {
    this.sessionIdempotency.clear();
    return resetSampleBusinessDataset();
  }

  async commitDatasetChange(_prev: BusinessDataset, next: BusinessDataset): Promise<void> {
    saveBusinessDataset(next);
  }

  async saveSettings(settings: BusinessSettings, _actorUid?: string): Promise<void> {
    const ds = loadBusinessDataset();
    saveBusinessDataset({ ...ds, settings });
  }

  async saveParty(party: Party, _actorUid?: string): Promise<void> {
    const ds = loadBusinessDataset();
    const exists = ds.parties.some((p) => p.id === party.id);
    const parties = exists ? ds.parties.map((p) => (p.id === party.id ? party : p)) : [party, ...ds.parties];
    saveBusinessDataset({ ...ds, parties });
  }

  async saveItem(item: BusinessItem, _actorUid?: string): Promise<void> {
    const ds = loadBusinessDataset();
    const exists = ds.items.some((i) => i.id === item.id);
    const items = exists ? ds.items.map((i) => (i.id === item.id ? item : i)) : [item, ...ds.items];
    saveBusinessDataset({ ...ds, items });
  }

  async saveWarehouse(warehouse: Warehouse, _actorUid?: string): Promise<void> {
    const ds = loadBusinessDataset();
    const exists = ds.warehouses.some((w) => w.id === warehouse.id);
    const warehouses = exists
      ? ds.warehouses.map((w) => (w.id === warehouse.id ? warehouse : w))
      : [...ds.warehouses, warehouse];
    saveBusinessDataset({ ...ds, warehouses });
  }

  async saveCashBankAccount(account: CashBankAccount, _actorUid?: string): Promise<void> {
    const ds = loadBusinessDataset();
    const exists = ds.cashBankAccounts.some((a) => a.id === account.id);
    const cashBankAccounts = exists
      ? ds.cashBankAccounts.map((a) => (a.id === account.id ? account : a))
      : [...ds.cashBankAccounts, account];
    saveBusinessDataset({ ...ds, cashBankAccounts });
  }

  async listSalesDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<SalesDocument>> {
    return paginateArray(loadBusinessDataset().salesDocs, pageSize, cursor);
  }

  async listPurchaseDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PurchaseDocument>> {
    return paginateArray(loadBusinessDataset().purchaseDocs, pageSize, cursor);
  }

  async listPaymentsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PaymentRecord>> {
    return paginateArray(loadBusinessDataset().payments, pageSize, cursor);
  }

  async listStockMovementsPage(pageSize: number, cursor?: string | null): Promise<PageResult<StockMovement>> {
    return paginateArray(loadBusinessDataset().stockMovements, pageSize, cursor);
  }

  async listJournalsPage(pageSize: number, cursor?: string | null): Promise<PageResult<JournalEntry>> {
    return paginateArray(loadBusinessDataset().journals, pageSize, cursor);
  }

  async listAuditLogsPage(pageSize: number, cursor?: string | null): Promise<PageResult<BusinessAuditLog>> {
    return paginateArray(loadBusinessDataset().auditLogs, pageSize, cursor);
  }

  async listStockBalances(): Promise<StockBalanceRecord[]> {
    return deriveStockBalancesFromMovements(loadBusinessDataset().stockMovements);
  }

  postSalesInvoice(params: {
    invoiceDraft: SalesDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    itemFallbackCosts: Record<string, number>;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postSalesInvoiceTx(store, params));
  }

  postPurchaseBill(params: {
    billDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postPurchaseBillTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postCreditNoteTx(store, params));
  }

  postDebitNote(params: {
    debitNoteDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postDebitNoteTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postPaymentTx(store, params));
  }

  postExpense(params: {
    expense: ExpenseRecord;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postExpenseTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postCashTransferTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postOpeningStockTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postStockAdjustmentTx(store, params));
  }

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
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => postStockTransferTx(store, params));
  }

  reverseJournal(params: {
    originalJournalId: string;
    reversalDate: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return this.runPreviewTx((store) => reverseJournalTx(store, params));
  }

  async reconcileStock(): Promise<StockReconciliationReport> {
    const ds = loadBusinessDataset();
    const balances = deriveStockBalancesFromMovements(ds.stockMovements);
    return reconcileStockBalancesFromLedger(ds.stockMovements, balances);
  }
}
