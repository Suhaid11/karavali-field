import {
  collection,
  doc,
  documentId,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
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
import {
  assertWritesAllowedForEnv,
  EnvironmentBlockedError,
  type BusinessEnvInfo,
} from '../utils/businessEnv';
import {
  BUSINESS_SCHEMA_VERSION,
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
  type StockBalanceRecord,
  type StockReconciliationReport,
  type TxAdapter,
  type TxPostingResult,
  type TxRunner,
} from '../utils/businessTransactions';

export type BusinessLoadErrorCode =
  | 'emulator_unavailable'
  | 'emulator_empty'
  | 'permission_denied'
  | 'auth_expired'
  | 'missing_index'
  | 'unknown';

export class BusinessLoadError extends Error {
  readonly code: BusinessLoadErrorCode;
  constructor(code: BusinessLoadErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = 'BusinessLoadError';
    this.code = code;
    if (options && 'cause' in options) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

export function classifyFirestoreLoadError(
  err: unknown,
  env: Pick<BusinessEnvInfo, 'mode' | 'projectId' | 'emulatorHost'>,
): BusinessLoadError {
  if (err instanceof BusinessLoadError) return err;
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
  const msg = err instanceof Error ? err.message : String(err);
  const combined = `${code} ${msg}`.toLowerCase();

  if (code === 'permission-denied' || combined.includes('permission_denied') || combined.includes('permission-denied') || combined.includes('missing or insufficient permissions')) {
    return new BusinessLoadError(
      'permission_denied',
      `Permission denied reading ${env.mode} (${env.projectId}). Verify custom role claim, active admins/{uid}, users/{uid}, and organisation ID. No fallback to Preview data was performed.`,
      { cause: err },
    );
  }
  if (code === 'unauthenticated' || combined.includes('token expired') || combined.includes('unauthenticated')) {
    return new BusinessLoadError(
      'auth_expired',
      `Authentication session expired while reading ${env.mode} (${env.projectId}). Click Refresh Permissions or sign in again.`,
      { cause: err },
    );
  }
  if (code === 'failed-precondition' && (combined.includes('index') || combined.includes('requires an index'))) {
    return new BusinessLoadError(
      'missing_index',
      `Firestore composite index required for ${env.mode} (${env.projectId}). Deploy firestore.indexes.json.`,
      { cause: err },
    );
  }
  if (
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    code === 'failed-precondition' ||
    combined.includes('offline') ||
    combined.includes('could not reach') ||
    combined.includes('network') ||
    combined.includes('cors') ||
    combined.includes('failed to fetch') ||
    combined.includes('timed out') ||
    combined.includes('unreachable')
  ) {
    return new BusinessLoadError(
      'emulator_unavailable',
      `Firestore unreachable at ${env.emulatorHost ?? env.projectId} (${env.mode}). No silent fallback to Preview data was performed.`,
      { cause: err },
    );
  }
  return new BusinessLoadError(
    'unknown',
    msg || `Unexpected error loading ${env.mode} (${env.projectId}).`,
    { cause: err },
  );
}

export class CommitBypassBlockedError extends Error {
  readonly collection: string;
  readonly docId: string;
  constructor(collection: string, docId: string, message: string) {
    super(message);
    this.name = 'CommitBypassBlockedError';
    this.collection = collection;
    this.docId = docId;
  }
}

function diffRows<T extends { id: string }>(
  prevRows: T[],
  nextRows: T[],
): { created: T[]; updated: T[]; prevById: Map<string, T> } {
  const prevMap = new Map<string, string>();
  const prevById = new Map<string, T>();
  for (const r of prevRows) {
    prevMap.set(r.id, JSON.stringify(r));
    prevById.set(r.id, r);
  }
  const created: T[] = [];
  const updated: T[] = [];
  for (const r of nextRows) {
    const prevJson = prevMap.get(r.id);
    if (prevJson === undefined) {
      created.push(r);
    } else if (prevJson !== JSON.stringify(r)) {
      updated.push(r);
    }
  }
  return { created, updated, prevById };
}

/**
 * Restricts generic `commitDatasetChange()` calls in Firestore/Emulator mode strictly
 * to legitimate draft documents and master data. Blocks bypassing the atomic posting
 * methods (`postSalesInvoice`, `postPurchaseBill`, `postCreditNote`, `postDebitNote`,
 * `postPayment`, `postExpense`, `postCashTransfer`, `postStockAdjustment`,
 * `postStockTransfer`, `reverseJournal`).
 */
export function assertEmulatorCommitAllowed(
  prev: BusinessDataset,
  next: BusinessDataset,
): void {
  // 1. Sales documents: only draft creation or draft->draft edits allowed
  const salesDiff = diffRows(prev.salesDocs, next.salesDocs);
  for (const doc of salesDiff.created) {
    if (doc.status !== 'draft') {
      throw new CommitBypassBlockedError(
        'salesDocuments',
        doc.id,
        `Cannot create non-draft salesDocument (${doc.status}) via commitDatasetChange. Use postSalesInvoice/postCreditNote.`,
      );
    }
  }
  for (const doc of salesDiff.updated) {
    const before = salesDiff.prevById.get(doc.id);
    if (!before || before.status !== 'draft' || doc.status !== 'draft') {
      throw new CommitBypassBlockedError(
        'salesDocuments',
        doc.id,
        `Cannot post or modify non-draft salesDocument (${before?.status} -> ${doc.status}) via commitDatasetChange.`,
      );
    }
  }

  // 2. Purchase documents: only draft creation or draft->draft edits allowed
  const purchDiff = diffRows(prev.purchaseDocs, next.purchaseDocs);
  for (const doc of purchDiff.created) {
    if (doc.status !== 'draft') {
      throw new CommitBypassBlockedError(
        'purchaseDocuments',
        doc.id,
        `Cannot create non-draft purchaseDocument (${doc.status}) via commitDatasetChange. Use postPurchaseBill/postDebitNote.`,
      );
    }
  }
  for (const doc of purchDiff.updated) {
    const before = purchDiff.prevById.get(doc.id);
    if (!before || before.status !== 'draft' || doc.status !== 'draft') {
      throw new CommitBypassBlockedError(
        'purchaseDocuments',
        doc.id,
        `Cannot post or modify non-draft purchaseDocument (${before?.status} -> ${doc.status}) via commitDatasetChange.`,
      );
    }
  }

  // 3. Official financial ledgers & projections are strictly forbidden via generic commit
  const blockedLedgers: Array<[string, Array<{ id: string }>, Array<{ id: string }>]> = [
    ['payments', prev.payments, next.payments],
    ['expenses', prev.expenses, next.expenses],
    ['cashBankTransfers', prev.transfers, next.transfers],
    ['stockMovements', prev.stockMovements, next.stockMovements],
    ['journalEntries', prev.journals, next.journals],
    ['documentSequences', prev.sequences, next.sequences],
    ['businessAuditLogs', prev.auditLogs, next.auditLogs],
  ];
  for (const [colName, pRows, nRows] of blockedLedgers) {
    const d = diffRows(pRows, nRows);
    const first = d.created[0] ?? d.updated[0];
    if (first) {
      throw new CommitBypassBlockedError(
        colName,
        first.id,
        `Cannot write to "${colName}" via generic commitDatasetChange. Use the dedicated atomic repository transaction method.`,
      );
    }
  }
}

/**
 * Firestore adapter for the Karavali Field Business Suite.
 *
 * SAFETY GUARD: Every write checks `assertWritesAllowedForEnv(this.env)`.
 * While release gates remain open, live production writes to `karavali-feild`
 * remain strictly blocked and `kinetic-surface-v4flp` is permanently rejected.
 * Only isolated local Emulator mode permits Firestore writes.
 */
export class FirestoreBusinessRepository implements BusinessRepository {
  readonly env: BusinessEnvInfo;
  readonly organizationId: string;
  private readonly firestore: Firestore;

  constructor(firestore: Firestore, env: BusinessEnvInfo, organizationId = 'org_karavali_default') {
    this.firestore = firestore;
    this.env = env;
    this.organizationId = organizationId.trim() || 'org_karavali_default';
  }

  private static stripUndefinedForFirestore(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((v) => FirestoreBusinessRepository.stripUndefinedForFirestore(v));
    }
    if (value && typeof value === 'object') {
      const proto = Object.getPrototypeOf(value);
      if (proto !== Object.prototype && proto !== null) {
        return value;
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (v !== undefined) {
          out[k] = FirestoreBusinessRepository.stripUndefinedForFirestore(v);
        }
      }
      return out;
    }
    return value;
  }

  private createTxRunner(): TxRunner {
    return {
      runTransaction: async <R,>(fn: (tx: TxAdapter) => Promise<R>): Promise<R> => {
        assertWritesAllowedForEnv(this.env);
        return runTransaction(this.firestore, async (fsTx) => {
          const adapter: TxAdapter = {
            get: async <T,>(colName: string, id: string): Promise<T | null> => {
              const snap = await fsTx.get(doc(this.firestore, colName, id));
              return snap.exists() ? (snap.data() as T) : null;
            },
            set: async <T,>(colName: string, id: string, data: T): Promise<void> => {
              const rec = FirestoreBusinessRepository.stripUndefinedForFirestore(data) as Record<string, unknown>;
              const actorUid =
                typeof rec.updatedByUid === 'string' && rec.updatedByUid
                  ? rec.updatedByUid
                  : typeof rec.createdByUid === 'string' && rec.createdByUid
                    ? rec.createdByUid
                    : '';
              fsTx.set(doc(this.firestore, colName, id), {
                ...rec,
                organizationId:
                  typeof rec.organizationId === 'string' && rec.organizationId.trim()
                    ? rec.organizationId.trim()
                    : this.organizationId,
                schemaVersion: BUSINESS_SCHEMA_VERSION,
                ...(actorUid && !rec.createdByUid ? { createdByUid: actorUid } : {}),
                ...(actorUid && !rec.updatedByUid ? { updatedByUid: actorUid } : {}),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            },
            update: async (colName: string, id: string, patch: Record<string, unknown>): Promise<void> => {
              const cleanPatch = FirestoreBusinessRepository.stripUndefinedForFirestore(patch) as Record<string, unknown>;
              fsTx.update(doc(this.firestore, colName, id), {
                ...cleanPatch,
                updatedAt: serverTimestamp(),
              });
            },
          };
          return fn(adapter);
        });
      },
    };
  }

  private async fetchPage<T extends { id: string }>(
    colName: string,
    pageSize: number,
    cursor?: string | null,
  ): Promise<PageResult<T>> {
    const safeSize = Math.max(1, Math.min(pageSize, 100));
    const colRef = collection(this.firestore, colName);
    const q = cursor
      ? query(
          colRef,
          where('organizationId', '==', this.organizationId),
          orderBy(documentId()),
          startAfter(cursor),
          limit(safeSize + 1),
        )
      : query(
          colRef,
          where('organizationId', '==', this.organizationId),
          orderBy(documentId()),
          limit(safeSize + 1),
        );
    const snap = await getDocsFromServer(q);
    const hasMore = snap.docs.length > safeSize;
    const slice = hasMore ? snap.docs.slice(0, safeSize) : snap.docs;
    const items = slice.map((d) => ({ ...(d.data() as T), id: d.id }));
    return {
      items,
      hasMore,
      nextCursor: hasMore && slice.length > 0 ? slice[slice.length - 1].id : null,
    };
  }

  private async fetchAllBounded<T extends { id: string }>(
    colName: string,
    pageSize = 100,
    maxPages = 20,
  ): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < maxPages; i++) {
      const page: PageResult<T> = await this.fetchPage<T>(colName, pageSize, cursor);
      out.push(...page.items);
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    }
    return out;
  }

  async loadFullDataset(): Promise<BusinessDataset> {
    try {
      const [
        settingsList,
        parties,
        items,
        warehouses,
        salesDocs,
        purchaseDocs,
        payments,
        expenses,
        cashBankAccounts,
        transfers,
        stockMovements,
        accounts,
        journals,
        sequences,
        auditLogs,
      ] = await Promise.all([
        this.fetchAllBounded<BusinessSettings>('businessSettings', 10, 1),
        this.fetchAllBounded<Party>('parties'),
        this.fetchAllBounded<BusinessItem>('items'),
        this.fetchAllBounded<Warehouse>('warehouses'),
        this.fetchAllBounded<SalesDocument>('salesDocuments'),
        this.fetchAllBounded<PurchaseDocument>('purchaseDocuments'),
        this.fetchAllBounded<PaymentRecord>('payments'),
        this.fetchAllBounded('expenses'),
        this.fetchAllBounded<CashBankAccount>('cashBankAccounts'),
        this.fetchAllBounded('cashBankTransfers'),
        this.fetchAllBounded<StockMovement>('stockMovements'),
        this.fetchAllBounded('accounts'),
        this.fetchAllBounded<JournalEntry>('journalEntries'),
        this.fetchAllBounded('documentSequences'),
        this.fetchAllBounded<BusinessAuditLog>('businessAuditLogs'),
      ]);

      if (!settingsList[0]) {
        throw new BusinessLoadError(
          'emulator_empty',
          `No businessSettings document found in ${this.env.mode} (${this.env.projectId}). Preview data is never silently imported into Emulator mode.`,
        );
      }

      return {
        settings: settingsList[0],
        parties,
        items,
        warehouses,
        salesDocs,
        purchaseDocs,
        payments,
        expenses: expenses as BusinessDataset['expenses'],
        cashBankAccounts,
        transfers: transfers as BusinessDataset['transfers'],
        stockMovements,
        accounts: accounts as BusinessDataset['accounts'],
        journals,
        sequences: sequences as BusinessDataset['sequences'],
        auditLogs,
      };
    } catch (err) {
      throw classifyFirestoreLoadError(err, this.env);
    }
  }

  async resetSampleDataset(): Promise<BusinessDataset> {
    throw new EnvironmentBlockedError(
      'live_writes_disabled',
      'Resetting sample data is restricted to Preview data (local). Use an isolated Emulator script to reseed Emulator data.',
    );
  }

  private async upsertDoc<T extends { id: string }>(
    colName: string,
    record: T,
    isCreate: boolean,
    actorUid: string,
  ): Promise<void> {
    const ref = doc(this.firestore, colName, record.id);
    const recWithOrg = record as T & { organizationId?: string };
    const orgId =
      typeof recWithOrg.organizationId === 'string' && recWithOrg.organizationId.trim()
        ? recWithOrg.organizationId.trim()
        : this.organizationId;
    if (isCreate) {
      await setDoc(ref, {
        ...record,
        organizationId: orgId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...record,
        organizationId: orgId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        updatedByUid: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  async commitDatasetChange(
    prev: BusinessDataset,
    next: BusinessDataset,
    actorUid: string,
  ): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    assertEmulatorCommitAllowed(prev, next);
    const writes: Promise<void>[] = [];

    if (JSON.stringify(prev.settings) !== JSON.stringify(next.settings)) {
      writes.push(this.upsertDoc('businessSettings', next.settings, false, actorUid));
    }

    // Only master data and verified draft documents may be persisted via generic dataset commit.
    const allowedPairs: Array<[string, Array<{ id: string }>, Array<{ id: string }>]> = [
      ['parties', prev.parties, next.parties],
      ['items', prev.items, next.items],
      ['warehouses', prev.warehouses, next.warehouses],
      ['cashBankAccounts', prev.cashBankAccounts, next.cashBankAccounts],
      ['accounts', prev.accounts, next.accounts],
      ['salesDocuments', prev.salesDocs, next.salesDocs],
      ['purchaseDocuments', prev.purchaseDocs, next.purchaseDocs],
    ];
    for (const [colName, pRows, nRows] of allowedPairs) {
      const { created, updated } = diffRows(pRows, nRows);
      for (const r of created) writes.push(this.upsertDoc(colName, r, true, actorUid));
      for (const r of updated) writes.push(this.upsertDoc(colName, r, false, actorUid));
    }

    await Promise.all(writes);
  }

  async saveSettings(settings: BusinessSettings, actorUid: string): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    await this.upsertDoc('businessSettings', settings, true, actorUid);
  }

  async saveParty(party: Party, actorUid: string): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    await this.upsertDoc('parties', party, true, actorUid);
  }

  async saveItem(item: BusinessItem, actorUid: string): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    await this.upsertDoc('items', item, true, actorUid);
  }

  async saveWarehouse(warehouse: Warehouse, actorUid: string): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    await this.upsertDoc('warehouses', warehouse, true, actorUid);
  }

  async saveCashBankAccount(account: CashBankAccount, actorUid: string): Promise<void> {
    assertWritesAllowedForEnv(this.env);
    await this.upsertDoc('cashBankAccounts', account, true, actorUid);
  }

  listSalesDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<SalesDocument>> {
    return this.fetchPage<SalesDocument>('salesDocuments', pageSize, cursor);
  }

  listPurchaseDocsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PurchaseDocument>> {
    return this.fetchPage<PurchaseDocument>('purchaseDocuments', pageSize, cursor);
  }

  listPaymentsPage(pageSize: number, cursor?: string | null): Promise<PageResult<PaymentRecord>> {
    return this.fetchPage<PaymentRecord>('payments', pageSize, cursor);
  }

  listStockMovementsPage(pageSize: number, cursor?: string | null): Promise<PageResult<StockMovement>> {
    return this.fetchPage<StockMovement>('stockMovements', pageSize, cursor);
  }

  listJournalsPage(pageSize: number, cursor?: string | null): Promise<PageResult<JournalEntry>> {
    return this.fetchPage<JournalEntry>('journalEntries', pageSize, cursor);
  }

  listAuditLogsPage(pageSize: number, cursor?: string | null): Promise<PageResult<BusinessAuditLog>> {
    return this.fetchPage<BusinessAuditLog>('businessAuditLogs', pageSize, cursor);
  }

  listStockBalances(): Promise<StockBalanceRecord[]> {
    return this.fetchAllBounded<StockBalanceRecord>('stockBalances');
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
    return postSalesInvoiceTx(this.createTxRunner(), params);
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
    return postPurchaseBillTx(this.createTxRunner(), params);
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
    return postCreditNoteTx(this.createTxRunner(), params);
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
    return postDebitNoteTx(this.createTxRunner(), params);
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
    return postPaymentTx(this.createTxRunner(), params);
  }

  postExpense(params: {
    expense: ExpenseRecord;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return postExpenseTx(this.createTxRunner(), params);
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
    return postCashTransferTx(this.createTxRunner(), params);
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
    return postOpeningStockTx(this.createTxRunner(), params);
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
    return postStockAdjustmentTx(this.createTxRunner(), params);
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
    return postStockTransferTx(this.createTxRunner(), params);
  }

  reverseJournal(params: {
    originalJournalId: string;
    reversalDate: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  }): Promise<TxPostingResult> {
    return reverseJournalTx(this.createTxRunner(), params);
  }

  async reconcileStock(): Promise<StockReconciliationReport> {
    const [moves, balances] = await Promise.all([
      this.fetchAllBounded<StockMovement>('stockMovements'),
      this.listStockBalances(),
    ]);
    return reconcileStockBalancesFromLedger(moves, balances);
  }
}
