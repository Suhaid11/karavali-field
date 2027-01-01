import type {
  BusinessAuditLog,
  BusinessItem,
  BusinessSettings,
  CashBankAccount,
  CashBankTransfer,
  DocumentSequence,
  ExpenseRecord,
  JournalEntry,
  Party,
  PaymentAllocation,
  PaymentRecord,
  PurchaseDocument,
  SalesDocument,
  StockMovement,
  Warehouse,
} from '../businessTypes.ts';
import {
  formatDocumentNumber,
  getIndianFinancialYear,
  makeSequenceId,
} from './billing.ts';
import {
  buildBalancedJournal,
  buildCreditNoteJournal,
  buildDebitNoteJournal,
  buildExpenseJournal,
  buildOpeningStockJournal,
  buildPaymentJournal,
  buildPurchaseBillJournal,
  buildReversalJournal,
  buildSalesInvoiceJournal,
  buildStockAdjustmentJournal,
} from './accounting.ts';
import {
  computeStockPositions,
  makeSupplierInvoiceKey,
  shouldPostStockOnPurchaseBill,
} from './inventory.ts';
import {
  assertValidStatusTransition,
  computePaymentLifecycleStatus,
  type BusinessLifecycleStatus,
} from './lifecycle.ts';
import { getIndiaDateString } from './routes.ts';

export const BUSINESS_SCHEMA_VERSION = 1;

export interface StockBalanceRecord {
  id: string;
  schemaVersion: number;
  itemId: string;
  warehouseId: string;
  qtyOnHand: number;
  avgUnitCostPaise: number;
  totalValuePaise: number;
  lastMovementId: string;
  updatedAtMs: number;
  updatedByUid: string;
}

export interface IdempotencyRecord {
  id: string;
  key: string;
  opType:
    | 'sales_invoice'
    | 'credit_note'
    | 'purchase_bill'
    | 'debit_note'
    | 'payment_in'
    | 'payment_out'
    | 'expense'
    | 'other_income'
    | 'stock_adjustment'
    | 'stock_transfer'
    | 'opening_stock'
    | 'cash_transfer'
    | 'journal_reversal';
  payloadHash?: string;
  organizationId?: string;
  resultDocId: string;
  resultDocNumber: string;
  createdByUid: string;
  createdAtMs: number;
}

export interface TxAdapter {
  get<T = Record<string, unknown>>(collection: string, id: string): Promise<T | null>;
  set<T = Record<string, unknown>>(collection: string, id: string, data: T): Promise<void>;
  update(collection: string, id: string, patch: Record<string, unknown>): Promise<void>;
}

export interface TxRunner {
  runTransaction<R>(fn: (tx: TxAdapter) => Promise<R>): Promise<R>;
}

export interface TxPostingResult {
  idempotentReplay: boolean;
  docId: string;
  docNumber: string;
  journalId?: string;
}

export class TransactionDomainError extends Error {
  readonly code:
    | 'insufficient_stock'
    | 'duplicate_supplier_bill'
    | 'invalid_allocation'
    | 'overpayment'
    | 'already_reversed'
    | 'cannot_reverse_reversal'
    | 'invalid_amount'
    | 'not_found'
    | 'invalid_status'
    | 'same_account_transfer'
    | 'same_warehouse_transfer'
    | 'idempotency_conflict'
    | 'invalid_return_qty'
    | 'over_return_blocked'
    | 'non_stock_item'
    | 'duplicate_opening_stock';

  constructor(code: TransactionDomainError['code'], message: string) {
    super(message);
    this.name = 'TransactionDomainError';
    this.code = code;
  }
}

function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

/**
 * Deterministic, dependency-free digest (dual 32-bit FNV-1a) for idempotency
 * payload verification and migration manifest integrity checks.
 */
export function computePayloadHash(payload: unknown): string {
  const str = canonicalStringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((h1 >>> 0) % 251);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function assertIdempotencyMatch(
  existing: IdempotencyRecord,
  expectedOpType: IdempotencyRecord['opType'],
  expectedPayloadHash: string,
  key: string,
  expectedScope?: { actorUid?: string; organizationId?: string },
): void {
  if (existing.opType !== expectedOpType) {
    throw new TransactionDomainError(
      'idempotency_conflict',
      `Idempotency key "${key}" was already used for "${existing.opType}", not "${expectedOpType}".`,
    );
  }
  if (
    expectedScope?.organizationId &&
    existing.organizationId &&
    existing.organizationId !== expectedScope.organizationId
  ) {
    throw new TransactionDomainError(
      'idempotency_conflict',
      `Idempotency key "${key}" belongs to a different organisation.`,
    );
  }
  if (
    expectedScope?.actorUid &&
    existing.createdByUid &&
    existing.createdByUid !== expectedScope.actorUid
  ) {
    throw new TransactionDomainError(
      'idempotency_conflict',
      `Idempotency key "${key}" belongs to a different user.`,
    );
  }
  if (existing.payloadHash && existing.payloadHash !== expectedPayloadHash) {
    throw new TransactionDomainError(
      'idempotency_conflict',
      `Idempotency key "${key}" was already used with a different payload.`,
    );
  }
}

export function makeStockBalanceId(itemId: string, warehouseId: string): string {
  return `${itemId}__${warehouseId}`;
}

export function sanitizeIdempotencyDocId(key: string): string {
  const clean = key.replace(/[^A-Za-z0-9_-]/g, '_');
  if (clean.length <= 78) {
    return clean;
  }
  return `${clean.slice(0, 61)}_${computePayloadHash(key)}`;
}

function roundQty(val: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.round((val + Number.EPSILON) * 1000) / 1000;
}

function makeAudit(
  id: string,
  entityType: string,
  entityId: string,
  action: string,
  summary: string,
  actorUid: string,
  actorName: string,
  nowMs: number,
): BusinessAuditLog {
  return {
    id,
    entityType,
    entityId,
    action,
    summary,
    actorUid,
    actorName,
    createdAtMs: nowMs,
  };
}

function allocateNextSequence(
  existing: DocumentSequence | null,
  docType: string,
  prefix: string,
  fy: string,
  nowMs: number,
): { docNumber: string; nextSeq: DocumentSequence } {
  const seqId = makeSequenceId(docType, fy);
  const nextNumber = existing ? existing.lastNumber + 1 : 1;
  return {
    docNumber: formatDocumentNumber(prefix, fy, nextNumber),
    nextSeq: {
      id: seqId,
      docType,
      financialYear: fy,
      prefix,
      lastNumber: nextNumber,
      updatedAtMs: nowMs,
    },
  };
}

/**
 * In-memory serializable transaction runner used for deterministic unit tests,
 * simulated concurrent races, and retry-loop verification.
 * Deep-clones reads/writes so failed/retried attempts leave zero partial state.
 */
export class InMemoryTxStore implements TxRunner {
  private readonly cols = new Map<string, Map<string, unknown>>();
  private chain: Promise<void> = Promise.resolve();
  /** Optional conflict counter to force retry behavior in tests */
  public forcedConflictsRemaining = 0;
  public attemptCount = 0;

  private getCol(name: string): Map<string, unknown> {
    let col = this.cols.get(name);
    if (!col) {
      col = new Map<string, unknown>();
      this.cols.set(name, col);
    }
    return col;
  }

  seed(collection: string, id: string, data: unknown): void {
    this.getCol(collection).set(id, structuredClone(data));
  }

  delete(collection: string, id: string): void {
    this.getCol(collection).delete(id);
  }

  peek<T = Record<string, unknown>>(collection: string, id: string): T | null {
    const val = this.getCol(collection).get(id);
    return val === undefined ? null : (structuredClone(val) as T);
  }

  list<T = Record<string, unknown>>(collection: string): T[] {
    return Array.from(this.getCol(collection).values()).map((v) => structuredClone(v) as T);
  }

  async runTransaction<R>(fn: (tx: TxAdapter) => Promise<R>): Promise<R> {
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    const prev = this.chain;
    this.chain = prev.then(() => gate);
    await prev;

    try {
      while (true) {
        this.attemptCount += 1;
        const stagedWrites: Array<() => void> = [];
        let wrote = false;

        const tx: TxAdapter = {
          get: async <T,>(collection: string, id: string): Promise<T | null> => {
            if (wrote) {
              throw new Error(`Firestore transaction invariant violated: read (${collection}/${id}) after write.`);
            }
            const val = this.getCol(collection).get(id);
            return val === undefined ? null : (structuredClone(val) as T);
          },
          set: async <T,>(collection: string, id: string, data: T): Promise<void> => {
            wrote = true;
            const snap = structuredClone(data);
            stagedWrites.push(() => {
              this.getCol(collection).set(id, snap);
            });
          },
          update: async (collection: string, id: string, patch: Record<string, unknown>): Promise<void> => {
            wrote = true;
            const snapPatch = structuredClone(patch);
            stagedWrites.push(() => {
              const cur = this.getCol(collection).get(id);
              if (!cur || typeof cur !== 'object') {
                throw new Error(`Document not found for update: ${collection}/${id}`);
              }
              this.getCol(collection).set(id, { ...(cur as Record<string, unknown>), ...snapPatch });
            });
          },
        };

        const result = await fn(tx);
        if (this.forcedConflictsRemaining > 0) {
          this.forcedConflictsRemaining -= 1;
          continue; // discard stagedWrites and retry callback cleanly
        }
        for (const apply of stagedWrites) {
          apply();
        }
        return result;
      }
    } finally {
      release();
    }
  }
}

/**
 * Atomically posts a Sales Invoice:
 *  - All reads BEFORE writes
 *  - Idempotent via idempotencyKeys
 *  - Monotonic FY sequence allocation on posting only
 *  - Concurrency-safe stockBalance deduction + immutable stockMovement
 *  - Balanced double-entry journal (incl. COGS & Inventory) + audit log
 */
export async function postSalesInvoiceTx(
  runner: TxRunner,
  params: {
    invoiceDraft: SalesDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    itemFallbackCosts: Record<string, number>;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    /** Optional initial Cash/UPI/Bank payments committed atomically in the same transaction */
    initialPayments?: Array<{
      id: string;
      mode: PaymentRecord['mode'];
      account: CashBankAccount;
      amountPaise: number;
      reference: string;
      notes?: string;
    }>;
    nowMs?: number;
  },
): Promise<TxPostingResult & { paymentIds?: string[]; paymentNumbers?: string[] }> {
  const nowMs = params.nowMs ?? Date.now();
  const inv = params.invoiceDraft;
  const fy = getIndianFinancialYear(inv.docDate, params.settings.fyStartMonth);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const invSeqId = makeSequenceId('invoice', fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const payInSeqId = makeSequenceId('payment_in', fy);
  const initialPayments = (params.initialPayments ?? []).filter((p) => Math.round(p.amountPaise) > 0);
  const totalInitialPaidPaise = initialPayments.reduce((s, p) => s + Math.round(p.amountPaise), 0);
  if (totalInitialPaidPaise > inv.grandTotalPaise) {
    throw new TransactionDomainError(
      'overpayment',
      `Initial payment total (${totalInitialPaidPaise}) exceeds invoice grand total (${inv.grandTotalPaise}).`,
    );
  }
  const payloadHash = computePayloadHash({
    id: inv.id,
    partyId: inv.partyId,
    warehouseId: inv.warehouseId,
    docDate: inv.docDate,
    grandTotalPaise: inv.grandTotalPaise,
    convertedFromId: inv.convertedFromId ?? '',
    initialPayments: initialPayments.map((p) => ({ mode: p.mode, accountId: p.account.id, amountPaise: Math.round(p.amountPaise) })),
    lines: inv.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPricePaise: l.unitPricePaise })),
  });
  const todayIst = getIndiaDateString(nowMs);

  return runner.runTransaction(async (tx) => {
    // 1. ALL READS FIRST
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'sales_invoice', payloadHash, params.idempotencyKey, {
        actorUid: params.actorUid,
        organizationId: inv.organizationId,
      });
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }

    const existingDoc = await tx.get<SalesDocument>('salesDocuments', inv.id);
    if (existingDoc) {
      assertValidStatusTransition(existingDoc.status as BusinessLifecycleStatus, 'posted', 'sales invoice');
    }

    // Atomic source draft conversion guard (prevents duplicate quotation/order/challan conversion)
    let sourceDraft: SalesDocument | null = null;
    if (inv.convertedFromId && inv.convertedFromId !== inv.id) {
      sourceDraft = await tx.get<SalesDocument>('salesDocuments', inv.convertedFromId);
      if (sourceDraft) {
        if (sourceDraft.status === 'converted') {
          throw new TransactionDomainError(
            'invalid_status',
            `Source draft ${sourceDraft.id} has already been converted to an invoice.`,
          );
        }
        if (sourceDraft.status !== 'draft') {
          throw new TransactionDomainError(
            'invalid_status',
            `Source document ${sourceDraft.id} has status "${sourceDraft.status}" and cannot be converted.`,
          );
        }
      }
    }

    const invSeq = await tx.get<DocumentSequence>('documentSequences', invSeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);
    const payInSeq = initialPayments.length > 0 ? await tx.get<DocumentSequence>('documentSequences', payInSeqId) : null;

    const trackedLines = inv.lines.filter((l) => l.trackStock && l.qty > 0);
    const uniqueItemIds = Array.from(new Set(trackedLines.map((l) => l.itemId)));
    const balMap = new Map<string, StockBalanceRecord>();
    for (const itemId of uniqueItemIds) {
      const balId = makeStockBalanceId(itemId, inv.warehouseId);
      const bal = await tx.get<StockBalanceRecord>('stockBalances', balId);
      if (bal) balMap.set(itemId, bal);
    }

    // 2. VALIDATE STOCK & AGGREGATE QTY PER ITEM (prevents multi-line same-item oversell)
    const reqByItem = new Map<string, number>();
    for (const line of trackedLines) {
      reqByItem.set(line.itemId, roundQty((reqByItem.get(line.itemId) ?? 0) + line.qty));
    }

    for (const [itemId, reqQty] of reqByItem.entries()) {
      const curBal = balMap.get(itemId);
      const avail = curBal ? roundQty(curBal.qtyOnHand) : 0;
      if (!params.settings.allowNegativeStock && avail < reqQty) {
        throw new TransactionDomainError(
          'insufficient_stock',
          `Insufficient stock for ${itemId}: available ${avail}, requested ${reqQty}`,
        );
      }
    }

    // 3. COMPUTE NUMBERS, STOCK LEDGER, MWA PROJECTIONS & COGS
    const { docNumber, nextSeq: nextInvSeq } = allocateNextSequence(
      invSeq,
      'invoice',
      params.settings.invoicePrefix,
      fy,
      nowMs,
    );
    let currentJeSeq: DocumentSequence | null = jeSeq;
    const invJeAlloc = allocateNextSequence(currentJeSeq, 'journal', 'JE', fy, nowMs);
    const jeNumber = invJeAlloc.docNumber;
    currentJeSeq = invJeAlloc.nextSeq;

    const runningPos = new Map<string, { qty: number; value: number; avg: number }>();
    for (const itemId of uniqueItemIds) {
      const b = balMap.get(itemId);
      runningPos.set(itemId, {
        qty: b ? roundQty(b.qtyOnHand) : 0,
        value: b ? Math.max(0, b.totalValuePaise) : 0,
        avg: b ? Math.max(0, b.avgUnitCostPaise) : (params.itemFallbackCosts[itemId] ?? 0),
      });
    }

    const stockMoves: StockMovement[] = [];
    let totalCogsPaise = 0;

    trackedLines.forEach((line, idx) => {
      const pos = runningPos.get(line.itemId)!;
      const unitCost = pos.avg > 0 ? pos.avg : (params.itemFallbackCosts[line.itemId] ?? 0);
      const outQty = roundQty(line.qty);
      const outValue = Math.round(outQty * unitCost);
      const nextQty = roundQty(pos.qty - outQty);
      pos.qty = nextQty;
      pos.value = nextQty <= 0 ? 0 : Math.max(0, pos.value - outValue);
      pos.avg = nextQty > 0 ? Math.round(pos.value / nextQty) : pos.avg;
      totalCogsPaise += outValue;

      stockMoves.push({
        id: `sm_${inv.id}_${idx + 1}`,
        itemId: line.itemId,
        itemName: line.name,
        sku: line.sku,
        warehouseId: inv.warehouseId,
        warehouseName: params.warehouse.name,
        movementType: 'sale_invoice',
        movementDate: inv.docDate,
        qtyDelta: -outQty,
        unitCostPaise: unitCost,
        valueDeltaPaise: -outValue,
        refDocType: 'sales_invoice',
        refDocId: inv.id,
        refDocNumber: docNumber,
        reason: `Invoice ${docNumber}`,
        createdByUid: params.actorUid,
        createdAtMs: nowMs + idx,
      });
    });

    const finalPaidPaise = totalInitialPaidPaise;
    const finalBalancePaise = Math.max(0, inv.grandTotalPaise - finalPaidPaise);
    const finalInvStatus =
      finalPaidPaise > 0
        ? (computePaymentLifecycleStatus(inv.grandTotalPaise, finalPaidPaise, inv.dueDate, todayIst) as SalesDocument['status'])
        : 'posted';

    const postedInvoice: SalesDocument = {
      ...inv,
      docNumber,
      financialYear: fy,
      status: finalInvStatus,
      offlineDraft: false,
      paidPaise: finalPaidPaise,
      balancePaise: finalBalancePaise,
      postedAtMs: nowMs,
      updatedAtMs: nowMs,
      createdByUid: params.actorUid,
    };

    const journal = buildSalesInvoiceJournal(
      postedInvoice,
      totalCogsPaise,
      jeNumber,
      params.actorUid,
      nowMs,
    );

    // Optional atomic initial payments (Cash / UPI / Bank split collected at invoice time)
    let currentPaySeq: DocumentSequence | null = payInSeq;
    const paymentRecords: PaymentRecord[] = [];
    const paymentJournals: JournalEntry[] = [];
    initialPayments.forEach((p, idx) => {
      const amt = Math.round(p.amountPaise);
      const payAlloc = allocateNextSequence(currentPaySeq, 'payment_in', 'RCT', fy, nowMs + idx + 1);
      currentPaySeq = payAlloc.nextSeq;
      const pJeAlloc = allocateNextSequence(currentJeSeq, 'journal', 'JE', fy, nowMs + idx + 1);
      currentJeSeq = pJeAlloc.nextSeq;

      const payRec: PaymentRecord = {
        id: p.id,
        direction: 'in',
        paymentNumber: payAlloc.docNumber,
        financialYear: fy,
        paymentDate: inv.docDate,
        partyId: inv.partyId,
        partyName: inv.partySnapshot.name,
        mode: p.mode,
        accountId: p.account.id,
        accountName: p.account.name,
        reference: (p.reference || '').trim(),
        amountPaise: amt,
        allocatedPaise: amt,
        unallocatedAdvancePaise: 0,
        allocations: [
          {
            docId: postedInvoice.id,
            docNumber,
            docKind: 'sales_invoice',
            amountPaise: amt,
          },
        ],
        idempotencyKey: `${params.idempotencyKey}_pay_${idx + 1}`,
        notes: p.notes || `Collected with invoice ${docNumber}`,
        status: 'posted',
        createdByUid: params.actorUid,
        createdAtMs: nowMs + idx + 1,
      };
      paymentRecords.push(payRec);
      paymentJournals.push(buildPaymentJournal(payRec, pJeAlloc.docNumber, params.actorUid, nowMs + idx + 1));
    });

    const idemRecord: IdempotencyRecord = {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'sales_invoice',
      payloadHash,
      organizationId: inv.organizationId,
      resultDocId: postedInvoice.id,
      resultDocNumber: docNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    // 4. ALL WRITES LAST
    await tx.set('documentSequences', nextInvSeq.id, nextInvSeq);
    await tx.set('documentSequences', currentJeSeq.id, currentJeSeq);
    if (currentPaySeq) {
      await tx.set('documentSequences', currentPaySeq.id, currentPaySeq);
    }
    if (existingDoc) {
      await tx.update('salesDocuments', postedInvoice.id, {
        ...postedInvoice,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        idempotencyKey: params.idempotencyKey,
        updatedByUid: params.actorUid,
      });
    } else {
      await tx.set('salesDocuments', postedInvoice.id, {
        ...postedInvoice,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        idempotencyKey: params.idempotencyKey,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
      });
    }
    if (sourceDraft) {
      await tx.update('salesDocuments', sourceDraft.id, {
        status: 'converted',
        convertedToId: postedInvoice.id,
        updatedAtMs: nowMs,
        updatedByUid: params.actorUid,
      });
    }
    for (const move of stockMoves) {
      await tx.set('stockMovements', move.id, {
        ...move,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
      });
    }
    for (const [itemId, pos] of runningPos.entries()) {
      const balId = makeStockBalanceId(itemId, inv.warehouseId);
      const lastMove = [...stockMoves].reverse().find((m) => m.itemId === itemId);
      const existingBal = balMap.get(itemId);
      const balRec: StockBalanceRecord = {
        id: balId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        itemId,
        warehouseId: inv.warehouseId,
        qtyOnHand: pos.qty,
        avgUnitCostPaise: pos.avg,
        totalValuePaise: pos.value,
        lastMovementId: lastMove?.id ?? '',
        updatedAtMs: nowMs,
        updatedByUid: params.actorUid,
      };
      if (existingBal) {
        await tx.update('stockBalances', balId, { ...balRec });
      } else {
        await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
      }
    }
    await tx.set('journalEntries', journal.id, {
      ...journal,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
    });
    for (let i = 0; i < paymentRecords.length; i++) {
      const pr = paymentRecords[i];
      const pj = paymentJournals[i];
      await tx.set('payments', pr.id, {
        ...pr,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        createdByUid: params.actorUid,
        updatedByUid: params.actorUid,
      });
      await tx.set('journalEntries', pj.id, {
        ...pj,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
      });
      await tx.set(
        'businessAuditLogs',
        `aud_${pr.id}_post`,
        makeAudit(
          `aud_${pr.id}_post`,
          'payment_in',
          pr.id,
          'posted',
          `Posted payment_in ${pr.paymentNumber} (${pr.amountPaise} paise) with invoice ${docNumber}`,
          params.actorUid,
          params.actorName,
          nowMs + i + 1,
        ),
      );
    }
    await tx.set('idempotencyKeys', idemRecord.id, idemRecord);
    await tx.set(
      'businessAuditLogs',
      `aud_${inv.id}_post`,
      makeAudit(
        `aud_${inv.id}_post`,
        'sales_invoice',
        postedInvoice.id,
        'posted',
        `Posted invoice ${docNumber} for ${inv.partySnapshot.name} (${inv.grandTotalPaise} paise)`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return {
      idempotentReplay: false,
      docId: postedInvoice.id,
      docNumber,
      journalId: journal.id,
      paymentIds: paymentRecords.map((p) => p.id),
      paymentNumbers: paymentRecords.map((p) => p.paymentNumber),
    };
  });
}

/**
 * Atomically posts a Purchase Bill (with duplicate supplier invoice guard & anti-double-stock guard).
 */
export async function postPurchaseBillTx(
  runner: TxRunner,
  params: {
    billDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const bill = params.billDraft;
  const fy = getIndianFinancialYear(bill.docDate, params.settings.fyStartMonth);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const pbSeqId = makeSequenceId('purchase_bill', fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const supplierKey = makeSupplierInvoiceKey(bill.partyId, bill.supplierInvoiceNo, fy);
  const dupGuardId = supplierKey ? sanitizeIdempotencyDocId(`supinv_${supplierKey}`) : '';
  const payloadHash = computePayloadHash({
    id: bill.id,
    partyId: bill.partyId,
    warehouseId: bill.warehouseId,
    supplierInvoiceNo: bill.supplierInvoiceNo,
    docDate: bill.docDate,
    grandTotalPaise: bill.grandTotalPaise,
    stockAlreadyReceived: Boolean(bill.stockAlreadyReceived),
    lines: bill.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPricePaise: l.unitPricePaise })),
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'purchase_bill', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }

    if (dupGuardId) {
      const dupRec = await tx.get<IdempotencyRecord>('idempotencyKeys', dupGuardId);
      if (dupRec && dupRec.resultDocId !== bill.id) {
        throw new TransactionDomainError(
          'duplicate_supplier_bill',
          `Duplicate supplier invoice "${bill.supplierInvoiceNo}" already posted as ${dupRec.resultDocNumber}.`,
        );
      }
    }

    const pbSeq = await tx.get<DocumentSequence>('documentSequences', pbSeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    const shouldStockIn = shouldPostStockOnPurchaseBill(bill);
    const trackedLines = shouldStockIn ? bill.lines.filter((l) => l.trackStock && l.qty > 0) : [];
    const uniqueItemIds = Array.from(new Set(trackedLines.map((l) => l.itemId)));
    const balMap = new Map<string, StockBalanceRecord>();
    for (const itemId of uniqueItemIds) {
      const bal = await tx.get<StockBalanceRecord>('stockBalances', makeStockBalanceId(itemId, bill.warehouseId));
      if (bal) balMap.set(itemId, bal);
    }

    const { docNumber, nextSeq: nextPbSeq } = allocateNextSequence(
      pbSeq,
      'purchase_bill',
      params.settings.billPrefix,
      fy,
      nowMs,
    );
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(
      jeSeq,
      'journal',
      'JE',
      fy,
      nowMs,
    );

    const runningPos = new Map<string, { qty: number; value: number; avg: number }>();
    for (const itemId of uniqueItemIds) {
      const b = balMap.get(itemId);
      runningPos.set(itemId, {
        qty: b ? roundQty(b.qtyOnHand) : 0,
        value: b ? Math.max(0, b.totalValuePaise) : 0,
        avg: b ? Math.max(0, b.avgUnitCostPaise) : 0,
      });
    }

    const stockMoves: StockMovement[] = [];
    trackedLines.forEach((line, idx) => {
      const pos = runningPos.get(line.itemId)!;
      const inQty = roundQty(line.qty);
      // Inventory valuation uses taxable base (exclusive of claimable GST ITC)
      const inValue = line.taxablePaise;
      const unitCost = inQty > 0 ? Math.round(inValue / inQty) : line.unitPricePaise;
      const nextQty = roundQty(pos.qty + inQty);
      const nextValue = Math.max(0, pos.value + inValue);
      pos.qty = nextQty;
      pos.value = nextValue;
      pos.avg = nextQty > 0 ? Math.round(nextValue / nextQty) : unitCost;

      stockMoves.push({
        id: `sm_${bill.id}_${idx + 1}`,
        itemId: line.itemId,
        itemName: line.name,
        sku: line.sku,
        warehouseId: bill.warehouseId,
        warehouseName: params.warehouse.name,
        movementType: 'purchase_bill',
        movementDate: bill.docDate,
        qtyDelta: inQty,
        unitCostPaise: unitCost,
        valueDeltaPaise: inValue,
        refDocType: 'purchase_bill',
        refDocId: bill.id,
        refDocNumber: docNumber,
        reason: `Purchase Bill ${docNumber}`,
        createdByUid: params.actorUid,
        createdAtMs: nowMs + idx,
      });
    });

    const postedBill: PurchaseDocument = {
      ...bill,
      docNumber,
      supplierInvoiceKey: supplierKey,
      financialYear: fy,
      status: 'posted',
      paidPaise: 0,
      balancePaise: bill.grandTotalPaise,
      postedAtMs: nowMs,
      updatedAtMs: nowMs,
      createdByUid: params.actorUid,
    };

    const journal = buildPurchaseBillJournal(postedBill, jeNumber, params.actorUid, nowMs);
    const idemRecord: IdempotencyRecord = {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'purchase_bill',
      payloadHash,
      resultDocId: postedBill.id,
      resultDocNumber: docNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    await tx.set('documentSequences', nextPbSeq.id, nextPbSeq);
    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('purchaseDocuments', postedBill.id, {
      ...postedBill,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      idempotencyKey: params.idempotencyKey,
      createdByUid: params.actorUid,
      updatedByUid: params.actorUid,
    });
    for (const move of stockMoves) {
      await tx.set('stockMovements', move.id, { ...move, schemaVersion: BUSINESS_SCHEMA_VERSION });
    }
    for (const [itemId, pos] of runningPos.entries()) {
      const balId = makeStockBalanceId(itemId, bill.warehouseId);
      const lastMove = [...stockMoves].reverse().find((m) => m.itemId === itemId);
      const existingBal = balMap.get(itemId);
      const balRec: StockBalanceRecord = {
        id: balId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        itemId,
        warehouseId: bill.warehouseId,
        qtyOnHand: pos.qty,
        avgUnitCostPaise: pos.avg,
        totalValuePaise: pos.value,
        lastMovementId: lastMove?.id ?? '',
        updatedAtMs: nowMs,
        updatedByUid: params.actorUid,
      };
      if (existingBal) {
        await tx.update('stockBalances', balId, { ...balRec });
      } else {
        await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
      }
    }
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemRecord.id, idemRecord);
    if (dupGuardId) {
      await tx.set('idempotencyKeys', dupGuardId, {
        ...idemRecord,
        id: dupGuardId,
        key: `supinv_${supplierKey}`,
      });
    }
    await tx.set(
      'businessAuditLogs',
      `aud_${bill.id}_post`,
      makeAudit(
        `aud_${bill.id}_post`,
        'purchase_bill',
        postedBill.id,
        'posted',
        `Posted purchase bill ${docNumber} from ${bill.partySnapshot.name}`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return {
      idempotentReplay: false,
      docId: postedBill.id,
      docNumber,
      journalId: journal.id,
    };
  });
}

/**
 * Atomically posts a Sales Credit Note (with optional stock restock & COGS reversal).
 */
export async function postCreditNoteTx(
  runner: TxRunner,
  params: {
    creditNoteDraft: SalesDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    /** Optional quarantine/damaged warehouse for non-saleable customer returns */
    quarantineWarehouse?: Warehouse;
    /** Optional prior returned quantities per itemId for over-return validation against original invoice */
    priorReturnedQtyByItem?: Record<string, number>;
    itemFallbackCosts: Record<string, number>;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const note = params.creditNoteDraft;
  const fy = getIndianFinancialYear(note.docDate, params.settings.fyStartMonth);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const cnSeqId = makeSequenceId('credit_note', fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const condition = note.returnCondition ?? 'saleable';
  const payloadHash = computePayloadHash({
    id: note.id,
    partyId: note.partyId,
    warehouseId: note.warehouseId,
    docDate: note.docDate,
    originalInvoiceId: note.originalInvoiceId ?? '',
    restockOnReturn: Boolean(note.restockOnReturn),
    returnCondition: condition,
    grandTotalPaise: note.grandTotalPaise,
    lines: note.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPricePaise: l.unitPricePaise })),
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'credit_note', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }
    const cnSeq = await tx.get<DocumentSequence>('documentSequences', cnSeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    // Over-return protection when returning against a posted original invoice
    if (note.originalInvoiceId) {
      const origInv = await tx.get<SalesDocument>('salesDocuments', note.originalInvoiceId);
      if (origInv) {
        const origQtyByItem = new Map<string, number>();
        for (const l of origInv.lines) {
          origQtyByItem.set(l.itemId, roundQty((origQtyByItem.get(l.itemId) ?? 0) + l.qty));
        }
        const returnQtyByItem = new Map<string, number>();
        for (const l of note.lines) {
          if (l.qty <= 0) {
            throw new TransactionDomainError('invalid_return_qty', `Return quantity for ${l.name} must be positive.`);
          }
          returnQtyByItem.set(l.itemId, roundQty((returnQtyByItem.get(l.itemId) ?? 0) + l.qty));
        }
        for (const [itemId, reqQty] of returnQtyByItem.entries()) {
          const origQty = origQtyByItem.get(itemId) ?? 0;
          const priorQty = roundQty(params.priorReturnedQtyByItem?.[itemId] ?? 0);
          const eligibleQty = roundQty(Math.max(0, origQty - priorQty));
          if (reqQty > eligibleQty) {
            throw new TransactionDomainError(
              'over_return_blocked',
              `Return quantity (${reqQty}) exceeds eligible remaining quantity (${eligibleQty}) on invoice ${origInv.docNumber}.`,
            );
          }
        }
      }
    }

    // Determine physical destination warehouse:
    // - saleable + restockOnReturn => target warehouse (saleable stock)
    // - damaged / quarantine => quarantineWarehouse (never inflates saleable stock!)
    // - lost => no stock restock
    const isSaleableRestock = Boolean(note.restockOnReturn) && condition === 'saleable';
    const isQuarantineRestock =
      (condition === 'damaged' || condition === 'quarantine') && Boolean(params.quarantineWarehouse);
    const destWarehouse = isQuarantineRestock ? params.quarantineWarehouse! : params.warehouse;

    const restockLines =
      isSaleableRestock || isQuarantineRestock
        ? note.lines.filter((l) => l.trackStock && l.qty > 0)
        : [];
    const uniqueItemIds = Array.from(new Set(restockLines.map((l) => l.itemId)));
    const balMap = new Map<string, StockBalanceRecord>();
    for (const itemId of uniqueItemIds) {
      const b = await tx.get<StockBalanceRecord>('stockBalances', makeStockBalanceId(itemId, destWarehouse.id));
      if (b) balMap.set(itemId, b);
    }

    const { docNumber, nextSeq: nextCnSeq } = allocateNextSequence(
      cnSeq,
      'credit_note',
      params.settings.creditNotePrefix,
      fy,
      nowMs,
    );
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(
      jeSeq,
      'journal',
      'JE',
      fy,
      nowMs,
    );

    const runningPos = new Map<string, { qty: number; value: number; avg: number }>();
    for (const itemId of uniqueItemIds) {
      const b = balMap.get(itemId);
      runningPos.set(itemId, {
        qty: b ? roundQty(b.qtyOnHand) : 0,
        value: b ? Math.max(0, b.totalValuePaise) : 0,
        avg: b ? Math.max(0, b.avgUnitCostPaise) : (params.itemFallbackCosts[itemId] ?? 0),
      });
    }

    const stockMoves: StockMovement[] = [];
    let restockCogsPaise = 0;
    restockLines.forEach((line, idx) => {
      const pos = runningPos.get(line.itemId)!;
      const unitCost = pos.avg > 0 ? pos.avg : (params.itemFallbackCosts[line.itemId] ?? 0);
      const inQty = roundQty(line.qty);
      const inValue = isSaleableRestock ? Math.round(inQty * unitCost) : 0;
      const nextQty = roundQty(pos.qty + inQty);
      const nextValue = Math.max(0, pos.value + inValue);
      pos.qty = nextQty;
      pos.value = nextValue;
      pos.avg = nextQty > 0 && nextValue > 0 ? Math.round(nextValue / nextQty) : unitCost;
      if (isSaleableRestock) {
        restockCogsPaise += inValue;
      }

      stockMoves.push({
        id: `sm_${note.id}_${idx + 1}`,
        itemId: line.itemId,
        itemName: line.name,
        sku: line.sku,
        warehouseId: destWarehouse.id,
        warehouseName: destWarehouse.name,
        movementType: 'sale_return',
        movementDate: note.docDate,
        qtyDelta: inQty,
        unitCostPaise: isSaleableRestock ? unitCost : 0,
        valueDeltaPaise: inValue,
        refDocType: 'credit_note',
        refDocId: note.id,
        refDocNumber: docNumber,
        condition,
        reason: note.returnReason ? `Sales Return (${condition}): ${note.returnReason}` : `Sales Return ${docNumber} (${condition})`,
        createdByUid: params.actorUid,
        createdAtMs: nowMs + idx,
      });
    });

    const postedNote: SalesDocument = {
      ...note,
      docNumber,
      financialYear: fy,
      returnCondition: condition,
      restockOnReturn: isSaleableRestock,
      status: 'posted',
      postedAtMs: nowMs,
      updatedAtMs: nowMs,
      createdByUid: params.actorUid,
    };
    const journal = buildCreditNoteJournal(postedNote, restockCogsPaise, jeNumber, params.actorUid, nowMs);

    await tx.set('documentSequences', nextCnSeq.id, nextCnSeq);
    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('salesDocuments', postedNote.id, {
      ...postedNote,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      idempotencyKey: params.idempotencyKey,
      createdByUid: params.actorUid,
      updatedByUid: params.actorUid,
    });
    for (const move of stockMoves) {
      await tx.set('stockMovements', move.id, { ...move, schemaVersion: BUSINESS_SCHEMA_VERSION });
    }
    for (const [itemId, pos] of runningPos.entries()) {
      const balId = makeStockBalanceId(itemId, destWarehouse.id);
      const lastMove = [...stockMoves].reverse().find((m) => m.itemId === itemId);
      const existingBal = balMap.get(itemId);
      const balRec: StockBalanceRecord = {
        id: balId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        itemId,
        warehouseId: destWarehouse.id,
        qtyOnHand: pos.qty,
        avgUnitCostPaise: pos.avg,
        totalValuePaise: pos.value,
        lastMovementId: lastMove?.id ?? '',
        updatedAtMs: nowMs,
        updatedByUid: params.actorUid,
      };
      if (existingBal) {
        await tx.update('stockBalances', balId, { ...balRec });
      } else {
        await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
      }
    }
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'credit_note',
      payloadHash,
      resultDocId: postedNote.id,
      resultDocNumber: docNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);
    await tx.set(
      'businessAuditLogs',
      `aud_${note.id}_post`,
      makeAudit(
        `aud_${note.id}_post`,
        'credit_note',
        postedNote.id,
        'posted',
        `Posted credit note ${docNumber}`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return { idempotentReplay: false, docId: postedNote.id, docNumber, journalId: journal.id };
  });
}

/**
 * Atomically posts a Purchase Debit Note (purchase return).
 */
export async function postDebitNoteTx(
  runner: TxRunner,
  params: {
    debitNoteDraft: PurchaseDocument;
    settings: BusinessSettings;
    warehouse: Warehouse;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const note = params.debitNoteDraft;
  const fy = getIndianFinancialYear(note.docDate, params.settings.fyStartMonth);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const dnSeqId = makeSequenceId('debit_note', fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const payloadHash = computePayloadHash({
    id: note.id,
    partyId: note.partyId,
    warehouseId: note.warehouseId,
    docDate: note.docDate,
    grandTotalPaise: note.grandTotalPaise,
    lines: note.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, unitPricePaise: l.unitPricePaise })),
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'debit_note', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }
    const dnSeq = await tx.get<DocumentSequence>('documentSequences', dnSeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    const trackedLines = note.lines.filter((l) => l.trackStock && l.qty > 0);
    const uniqueItemIds = Array.from(new Set(trackedLines.map((l) => l.itemId)));
    const balMap = new Map<string, StockBalanceRecord>();
    for (const itemId of uniqueItemIds) {
      const b = await tx.get<StockBalanceRecord>('stockBalances', makeStockBalanceId(itemId, note.warehouseId));
      if (b) balMap.set(itemId, b);
    }

    for (const line of trackedLines) {
      const avail = balMap.get(line.itemId)?.qtyOnHand ?? 0;
      if (!params.settings.allowNegativeStock && avail < line.qty) {
        throw new TransactionDomainError(
          'insufficient_stock',
          `Insufficient stock to return ${line.itemId}: available ${avail}, requested ${line.qty}`,
        );
      }
    }

    const { docNumber, nextSeq: nextDnSeq } = allocateNextSequence(
      dnSeq,
      'debit_note',
      params.settings.debitNotePrefix,
      fy,
      nowMs,
    );
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(
      jeSeq,
      'journal',
      'JE',
      fy,
      nowMs,
    );

    const runningPos = new Map<string, { qty: number; value: number; avg: number }>();
    for (const itemId of uniqueItemIds) {
      const b = balMap.get(itemId);
      runningPos.set(itemId, {
        qty: b ? roundQty(b.qtyOnHand) : 0,
        value: b ? Math.max(0, b.totalValuePaise) : 0,
        avg: b ? Math.max(0, b.avgUnitCostPaise) : 0,
      });
    }

    const stockMoves: StockMovement[] = [];
    trackedLines.forEach((line, idx) => {
      const pos = runningPos.get(line.itemId)!;
      const outQty = roundQty(line.qty);
      const unitCost = outQty > 0 ? Math.round(line.taxablePaise / outQty) : pos.avg;
      const outValue = line.taxablePaise;
      const nextQty = roundQty(pos.qty - outQty);
      pos.qty = nextQty;
      pos.value = nextQty <= 0 ? 0 : Math.max(0, pos.value - outValue);
      pos.avg = nextQty > 0 ? Math.round(pos.value / nextQty) : pos.avg;

      stockMoves.push({
        id: `sm_${note.id}_${idx + 1}`,
        itemId: line.itemId,
        itemName: line.name,
        sku: line.sku,
        warehouseId: note.warehouseId,
        warehouseName: params.warehouse.name,
        movementType: 'purchase_return',
        movementDate: note.docDate,
        qtyDelta: -outQty,
        unitCostPaise: unitCost,
        valueDeltaPaise: -outValue,
        refDocType: 'debit_note',
        refDocId: note.id,
        refDocNumber: docNumber,
        reason: `Purchase Return ${docNumber}`,
        createdByUid: params.actorUid,
        createdAtMs: nowMs + idx,
      });
    });

    const postedNote: PurchaseDocument = {
      ...note,
      docNumber,
      financialYear: fy,
      status: 'posted',
      postedAtMs: nowMs,
      updatedAtMs: nowMs,
      createdByUid: params.actorUid,
    };
    const journal = buildDebitNoteJournal(postedNote, jeNumber, params.actorUid, nowMs);

    await tx.set('documentSequences', nextDnSeq.id, nextDnSeq);
    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('purchaseDocuments', postedNote.id, {
      ...postedNote,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      idempotencyKey: params.idempotencyKey,
      createdByUid: params.actorUid,
      updatedByUid: params.actorUid,
    });
    for (const move of stockMoves) {
      await tx.set('stockMovements', move.id, { ...move, schemaVersion: BUSINESS_SCHEMA_VERSION });
    }
    for (const [itemId, pos] of runningPos.entries()) {
      const balId = makeStockBalanceId(itemId, note.warehouseId);
      const lastMove = [...stockMoves].reverse().find((m) => m.itemId === itemId);
      const existingBal = balMap.get(itemId);
      const balRec: StockBalanceRecord = {
        id: balId,
        schemaVersion: BUSINESS_SCHEMA_VERSION,
        itemId,
        warehouseId: note.warehouseId,
        qtyOnHand: pos.qty,
        avgUnitCostPaise: pos.avg,
        totalValuePaise: pos.value,
        lastMovementId: lastMove?.id ?? '',
        updatedAtMs: nowMs,
        updatedByUid: params.actorUid,
      };
      if (existingBal) {
        await tx.update('stockBalances', balId, { ...balRec });
      } else {
        await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
      }
    }
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'debit_note',
      payloadHash,
      resultDocId: postedNote.id,
      resultDocNumber: docNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);

    return { idempotentReplay: false, docId: postedNote.id, docNumber, journalId: journal.id };
  });
}

/**
 * Atomically posts a Payment In or Out with full, partial, multi-invoice allocation, or advance handling.
 * Prevents double allocation past invoice/bill balance under concurrent retries.
 * NOTE: Manual UPI UTR reference entry is NOT treated as bank-verified settlement.
 */
export async function postPaymentTx(
  runner: TxRunner,
  params: {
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
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const amountPaise = Math.round(params.amountPaise);
  if (amountPaise <= 0) {
    throw new TransactionDomainError('invalid_amount', 'Payment amount must be greater than zero.');
  }

  const fy = getIndianFinancialYear(params.paymentDate);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const seqType = params.direction === 'in' ? 'payment_in' : 'payment_out';
  const seqPrefix = params.direction === 'in' ? 'RCT' : 'PMT';
  const paySeqId = makeSequenceId(seqType, fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const todayIst = getIndiaDateString(nowMs);
  const payloadHash = computePayloadHash({
    id: params.id,
    direction: params.direction,
    paymentDate: params.paymentDate,
    partyId: params.party.id,
    mode: params.mode,
    accountId: params.account.id,
    amountPaise,
    allocations: params.allocations,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, seqType, payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }

    const paySeq = await tx.get<DocumentSequence>('documentSequences', paySeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    // Read all target invoices/bills BEFORE writing
    const targetDocs = new Map<string, SalesDocument | PurchaseDocument>();
    for (const alloc of params.allocations) {
      if (alloc.amountPaise <= 0) {
        throw new TransactionDomainError('invalid_allocation', 'Allocation amount must be positive.');
      }
      const col = alloc.docKind === 'sales_invoice' ? 'salesDocuments' : 'purchaseDocuments';
      const doc = await tx.get<SalesDocument | PurchaseDocument>(col, alloc.docId);
      if (!doc) {
        throw new TransactionDomainError('not_found', `Allocation target ${col}/${alloc.docId} not found.`);
      }
      targetDocs.set(alloc.docId, doc);
    }

    // Validate allocation sums and prevent overpayment beyond document balance
    let allocatedPaise = 0;
    const finalizedAllocs: PaymentAllocation[] = [];
    const docUpdates: Array<{ col: string; id: string; patch: Record<string, unknown> }> = [];

    for (const alloc of params.allocations) {
      const target = targetDocs.get(alloc.docId)!;
      if (alloc.amountPaise > target.balancePaise) {
        throw new TransactionDomainError(
          'overpayment',
          `Allocation ${alloc.amountPaise} exceeds remaining balance ${target.balancePaise} on ${target.docNumber}.`,
        );
      }
      allocatedPaise += alloc.amountPaise;
      finalizedAllocs.push({
        docId: target.id,
        docNumber: target.docNumber,
        docKind: alloc.docKind,
        amountPaise: alloc.amountPaise,
      });

      const nextPaid = target.paidPaise + alloc.amountPaise;
      const nextBalance = Math.max(0, target.grandTotalPaise - nextPaid);
      const nextStatus = computePaymentLifecycleStatus(
        target.grandTotalPaise,
        nextPaid,
        target.dueDate,
        todayIst,
      );
      docUpdates.push({
        col: alloc.docKind === 'sales_invoice' ? 'salesDocuments' : 'purchaseDocuments',
        id: target.id,
        patch: {
          paidPaise: nextPaid,
          balancePaise: nextBalance,
          status: nextStatus,
          updatedAtMs: nowMs,
          updatedByUid: params.actorUid,
        },
      });
    }

    if (allocatedPaise > amountPaise) {
      throw new TransactionDomainError(
        'overpayment',
        `Total allocated (${allocatedPaise}) exceeds payment amount (${amountPaise}).`,
      );
    }

    const unallocatedAdvancePaise = amountPaise - allocatedPaise;
    const { docNumber: paymentNumber, nextSeq: nextPaySeq } = allocateNextSequence(
      paySeq,
      seqType,
      seqPrefix,
      fy,
      nowMs,
    );
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(
      jeSeq,
      'journal',
      'JE',
      fy,
      nowMs,
    );

    const paymentRecord: PaymentRecord = {
      id: params.id,
      direction: params.direction,
      paymentNumber,
      financialYear: fy,
      paymentDate: params.paymentDate,
      partyId: params.party.id,
      partyName: params.party.name,
      mode: params.mode,
      accountId: params.account.id,
      accountName: params.account.name,
      reference: params.reference.trim(),
      amountPaise,
      allocatedPaise,
      unallocatedAdvancePaise,
      allocations: finalizedAllocs,
      idempotencyKey: params.idempotencyKey,
      notes: params.notes,
      status: 'posted',
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    const journal = buildPaymentJournal(paymentRecord, jeNumber, params.actorUid, nowMs);

    // ALL WRITES LAST
    await tx.set('documentSequences', nextPaySeq.id, nextPaySeq);
    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('payments', paymentRecord.id, {
      ...paymentRecord,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      createdByUid: params.actorUid,
      updatedByUid: params.actorUid,
    });
    for (const upd of docUpdates) {
      await tx.update(upd.col, upd.id, upd.patch);
    }
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: seqType,
      payloadHash,
      resultDocId: paymentRecord.id,
      resultDocNumber: paymentNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);
    await tx.set(
      'businessAuditLogs',
      `aud_${paymentRecord.id}_post`,
      makeAudit(
        `aud_${paymentRecord.id}_post`,
        seqType,
        paymentRecord.id,
        'posted',
        `Posted ${seqType} ${paymentNumber} (${amountPaise} paise, advance ${unallocatedAdvancePaise} paise)`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return {
      idempotentReplay: false,
      docId: paymentRecord.id,
      docNumber: paymentNumber,
      journalId: journal.id,
    };
  });
}

/**
 * Atomically posts an Expense or Other Income record + balanced journal.
 */
export async function postExpenseTx(
  runner: TxRunner,
  params: {
    expense: ExpenseRecord;
    idempotencyKey: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const exp = params.expense;
  if (exp.totalPaise <= 0) {
    throw new TransactionDomainError('invalid_amount', 'Expense/income amount must be positive.');
  }
  const fy = getIndianFinancialYear(exp.entryDate);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const seqType = exp.kind === 'expense' ? 'expense' : 'other_income';
  const seqPrefix = exp.kind === 'expense' ? 'EXP' : 'INC';
  const expSeqId = makeSequenceId(seqType, fy);
  const jeSeqId = makeSequenceId('journal', fy);
  const payloadHash = computePayloadHash({
    id: exp.id,
    kind: exp.kind,
    entryDate: exp.entryDate,
    category: exp.category,
    accountId: exp.accountId,
    totalPaise: exp.totalPaise,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, seqType, payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }
    const expSeq = await tx.get<DocumentSequence>('documentSequences', expSeqId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    const { docNumber: entryNumber, nextSeq: nextExpSeq } = allocateNextSequence(
      expSeq,
      seqType,
      seqPrefix,
      fy,
      nowMs,
    );
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(
      jeSeq,
      'journal',
      'JE',
      fy,
      nowMs,
    );

    const posted: ExpenseRecord = { ...exp, entryNumber, financialYear: fy, status: 'posted', createdAtMs: nowMs };
    const journal = buildExpenseJournal(posted, jeNumber, params.actorUid, nowMs);

    await tx.set('documentSequences', nextExpSeq.id, nextExpSeq);
    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('expenses', posted.id, {
      ...posted,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      idempotencyKey: params.idempotencyKey,
      createdByUid: params.actorUid,
      updatedByUid: params.actorUid,
    });
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: seqType,
      payloadHash,
      resultDocId: posted.id,
      resultDocNumber: entryNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);

    return { idempotentReplay: false, docId: posted.id, docNumber: entryNumber, journalId: journal.id };
  });
}

/**
 * Atomically posts an internal Cash / Bank / UPI transfer (contra journal).
 */
export async function postCashTransferTx(
  runner: TxRunner,
  params: {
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
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const amountPaise = Math.round(params.amountPaise);
  if (amountPaise <= 0) {
    throw new TransactionDomainError('invalid_amount', 'Transfer amount must be positive.');
  }
  if (params.fromAccount.id === params.toAccount.id) {
    throw new TransactionDomainError('same_account_transfer', 'Source and destination accounts must differ.');
  }
  const fy = getIndianFinancialYear(params.transferDate);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const jeSeqId = makeSequenceId('journal', fy);
  const payloadHash = computePayloadHash({
    id: params.id,
    transferDate: params.transferDate,
    fromAccountId: params.fromAccount.id,
    toAccountId: params.toAccount.id,
    amountPaise,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'cash_transfer', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(jeSeq, 'journal', 'JE', fy, nowMs);

    const transfer: CashBankTransfer = {
      id: params.id,
      transferDate: params.transferDate,
      fromAccountId: params.fromAccount.id,
      fromAccountName: params.fromAccount.name,
      toAccountId: params.toAccount.id,
      toAccountName: params.toAccount.name,
      amountPaise,
      reference: params.reference.trim(),
      notes: params.notes,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    const toAccCode = params.toAccount.ledgerAccountId === 'acc_cash' ? '1010' : '1020';
    const fromAccCode = params.fromAccount.ledgerAccountId === 'acc_cash' ? '1010' : '1020';
    const journal = buildBalancedJournal({
      id: `je_tr_${transfer.id}`,
      entryNumber: jeNumber,
      entryDate: transfer.transferDate,
      description: `Transfer ${params.fromAccount.name} → ${params.toAccount.name}`,
      sourceType: 'cash_transfer',
      sourceId: transfer.id,
      lines: [
        {
          accountId: params.toAccount.ledgerAccountId,
          accountCode: toAccCode,
          accountName: params.toAccount.name,
          debitPaise: amountPaise,
          creditPaise: 0,
        },
        {
          accountId: params.fromAccount.ledgerAccountId,
          accountCode: fromAccCode,
          accountName: params.fromAccount.name,
          debitPaise: 0,
          creditPaise: amountPaise,
        },
      ],
      actorUid: params.actorUid,
      nowMs,
    });

    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('cashBankTransfers', transfer.id, {
      ...transfer,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      idempotencyKey: params.idempotencyKey,
    });
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'cash_transfer',
      payloadHash,
      resultDocId: transfer.id,
      resultDocNumber: jeNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);

    return { idempotentReplay: false, docId: transfer.id, docNumber: jeNumber, journalId: journal.id };
  });
}

/**
 * Atomically posts a Stock Adjustment (in or out) + balanced Inventory Adjustment journal.
 */
export async function postStockAdjustmentTx(
  runner: TxRunner,
  params: {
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
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const delta = roundQty(params.qtyDelta);
  if (delta === 0) {
    throw new TransactionDomainError('invalid_amount', 'Stock adjustment quantity must be non-zero.');
  }
  const fy = getIndianFinancialYear(params.movementDate);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const jeSeqId = makeSequenceId('journal', fy);
  const balId = makeStockBalanceId(params.item.id, params.warehouse.id);
  const payloadHash = computePayloadHash({
    id: params.id,
    itemId: params.item.id,
    warehouseId: params.warehouse.id,
    qtyDelta: delta,
    unitCostPaise: params.unitCostPaise,
    movementDate: params.movementDate,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'stock_adjustment', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }
    const bal = await tx.get<StockBalanceRecord>('stockBalances', balId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    const curQty = bal ? roundQty(bal.qtyOnHand) : 0;
    const curVal = bal ? Math.max(0, bal.totalValuePaise) : 0;
    const curAvg = bal && bal.avgUnitCostPaise > 0 ? bal.avgUnitCostPaise : params.unitCostPaise;

    if (!params.allowNegativeStock && curQty + delta < 0) {
      throw new TransactionDomainError(
        'insufficient_stock',
        `Cannot adjust ${params.item.sku} below zero (available ${curQty}, delta ${delta}).`,
      );
    }

    const useCost = delta > 0 ? params.unitCostPaise : curAvg;
    const valueDeltaPaise = Math.round(delta * useCost);
    const nextQty = roundQty(curQty + delta);
    const nextVal = nextQty <= 0 ? 0 : Math.max(0, curVal + valueDeltaPaise);
    const nextAvg = nextQty > 0 ? Math.round(nextVal / nextQty) : curAvg;

    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(jeSeq, 'journal', 'JE', fy, nowMs);

    const move: StockMovement = {
      id: `sm_adj_${params.id}`,
      itemId: params.item.id,
      itemName: params.item.name,
      sku: params.item.sku,
      warehouseId: params.warehouse.id,
      warehouseName: params.warehouse.name,
      movementType: delta > 0 ? 'adjustment_in' : 'adjustment_out',
      movementDate: params.movementDate,
      qtyDelta: delta,
      unitCostPaise: useCost,
      valueDeltaPaise,
      refDocType: 'stock_adjustment',
      refDocId: params.id,
      refDocNumber: params.id,
      reason: params.reason,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    const journal = buildStockAdjustmentJournal({
      id: `je_adj_${params.id}`,
      entryNumber: jeNumber,
      entryDate: params.movementDate,
      valueDeltaPaise,
      description: `Stock Adjustment ${params.item.sku}: ${params.reason}`,
      actorUid: params.actorUid,
      nowMs,
    });

    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('stockMovements', move.id, { ...move, schemaVersion: BUSINESS_SCHEMA_VERSION });
    const balRec: StockBalanceRecord = {
      id: balId,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      itemId: params.item.id,
      warehouseId: params.warehouse.id,
      qtyOnHand: nextQty,
      avgUnitCostPaise: nextAvg,
      totalValuePaise: nextVal,
      lastMovementId: move.id,
      updatedAtMs: nowMs,
      updatedByUid: params.actorUid,
    };
    if (bal) {
      await tx.update('stockBalances', balId, { ...balRec });
    } else {
      await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
    }
    await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'stock_adjustment',
      payloadHash,
      resultDocId: move.id,
      resultDocNumber: jeNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);

    return { idempotentReplay: false, docId: move.id, docNumber: jeNumber, journalId: journal.id };
  });
}

/**
 * Atomically posts Opening Stock for an item + warehouse.
 * - Creates an immutable `opening` StockMovement (never overwrites stockBalances blindly).
 * - Prevents accidental duplicate opening stock for the same item + warehouse via a deterministic lock.
 * - Posts a balanced Opening Stock journal (Dr Inventory Asset / Cr Owner's Capital) when value > 0.
 */
export async function postOpeningStockTx(
  runner: TxRunner,
  params: {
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
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const qty = roundQty(params.qty);
  const unitCostPaise = Math.round(params.unitCostPaise);
  if (qty <= 0) {
    throw new TransactionDomainError('invalid_amount', 'Opening stock quantity must be positive.');
  }
  if (unitCostPaise < 0) {
    throw new TransactionDomainError('invalid_amount', 'Opening stock unit cost cannot be negative.');
  }
  if (!params.item.trackStock || params.item.kind === 'service') {
    throw new TransactionDomainError('non_stock_item', `${params.item.name} does not track stock.`);
  }

  const fy = getIndianFinancialYear(params.movementDate);
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const openingGuardId = sanitizeIdempotencyDocId(`open_${params.item.id}_${params.warehouse.id}`);
  const jeSeqId = makeSequenceId('journal', fy);
  const balId = makeStockBalanceId(params.item.id, params.warehouse.id);
  const payloadHash = computePayloadHash({
    itemId: params.item.id,
    warehouseId: params.warehouse.id,
    qty,
    unitCostPaise,
    movementDate: params.movementDate,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'opening_stock', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }

    const existingOpenGuard = await tx.get<IdempotencyRecord>('idempotencyKeys', openingGuardId);
    if (existingOpenGuard) {
      throw new TransactionDomainError(
        'duplicate_opening_stock',
        `Opening stock for ${params.item.name} in ${params.warehouse.name} has already been recorded. Use Stock Adjustment for subsequent changes.`,
      );
    }

    const bal = await tx.get<StockBalanceRecord>('stockBalances', balId);
    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);

    const curQty = bal ? roundQty(bal.qtyOnHand) : 0;
    const curVal = bal ? Math.max(0, bal.totalValuePaise) : 0;
    const valueDeltaPaise = Math.round(qty * unitCostPaise);
    const nextQty = roundQty(curQty + qty);
    const nextVal = Math.max(0, curVal + valueDeltaPaise);
    const nextAvg = nextQty > 0 ? Math.round(nextVal / nextQty) : unitCostPaise;

    let jeNumber = `OPEN-${params.id.slice(-6).toUpperCase()}`;
    let journalId: string | undefined;
    let nextJeSeq: DocumentSequence | null = null;
    let journal: JournalEntry | null = null;

    if (valueDeltaPaise > 0) {
      const alloc = allocateNextSequence(jeSeq, 'journal', 'JE', fy, nowMs);
      jeNumber = alloc.docNumber;
      nextJeSeq = alloc.nextSeq;
      journal = buildOpeningStockJournal({
        id: `je_open_${params.id}`,
        entryNumber: jeNumber,
        entryDate: params.movementDate,
        valuePaise: valueDeltaPaise,
        description: `Opening Stock ${params.item.sku || params.item.name} (${params.warehouse.name})`,
        actorUid: params.actorUid,
        nowMs,
      });
      journalId = journal.id;
    }

    const move: StockMovement = {
      id: `sm_open_${params.id}`,
      itemId: params.item.id,
      itemName: params.item.name,
      sku: params.item.sku,
      warehouseId: params.warehouse.id,
      warehouseName: params.warehouse.name,
      movementType: 'opening',
      movementDate: params.movementDate,
      qtyDelta: qty,
      unitCostPaise,
      valueDeltaPaise,
      refDocType: 'opening_stock',
      refDocId: params.id,
      refDocNumber: jeNumber,
      reason: params.reason?.trim() || 'Opening stock entry',
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };

    if (nextJeSeq && journal) {
      await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
      await tx.set('journalEntries', journal.id, { ...journal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    }
    await tx.set('stockMovements', move.id, { ...move, schemaVersion: BUSINESS_SCHEMA_VERSION });
    const balRec: StockBalanceRecord = {
      id: balId,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      itemId: params.item.id,
      warehouseId: params.warehouse.id,
      qtyOnHand: nextQty,
      avgUnitCostPaise: nextAvg,
      totalValuePaise: nextVal,
      lastMovementId: move.id,
      updatedAtMs: nowMs,
      updatedByUid: params.actorUid,
    };
    if (bal) {
      await tx.update('stockBalances', balId, { ...balRec });
    } else {
      await tx.set('stockBalances', balId, { ...balRec, createdByUid: params.actorUid });
    }

    const idemRec: IdempotencyRecord = {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'opening_stock',
      payloadHash,
      resultDocId: move.id,
      resultDocNumber: jeNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    };
    await tx.set('idempotencyKeys', idemId, idemRec);
    await tx.set('idempotencyKeys', openingGuardId, {
      ...idemRec,
      id: openingGuardId,
      key: `open_${params.item.id}_${params.warehouse.id}`,
    });
    await tx.set(
      'businessAuditLogs',
      `aud_open_${params.id}`,
      makeAudit(
        `aud_open_${params.id}`,
        'opening_stock',
        move.id,
        'posted',
        `Opening stock ${qty} ${params.item.unit} of ${params.item.name} in ${params.warehouse.name}`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return { idempotentReplay: false, docId: move.id, docNumber: jeNumber, journalId };
  });
}

/**
 * Atomically transfers stock between two warehouses (paired transfer_out + transfer_in, zero net GL change).
 */
export async function postStockTransferTx(
  runner: TxRunner,
  params: {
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
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const qty = roundQty(Math.abs(params.qty));
  if (qty <= 0) {
    throw new TransactionDomainError('invalid_amount', 'Transfer quantity must be positive.');
  }
  if (params.fromWarehouse.id === params.toWarehouse.id) {
    throw new TransactionDomainError('same_warehouse_transfer', 'Source and destination warehouses must differ.');
  }
  const idemId = sanitizeIdempotencyDocId(params.idempotencyKey);
  const fromBalId = makeStockBalanceId(params.item.id, params.fromWarehouse.id);
  const toBalId = makeStockBalanceId(params.item.id, params.toWarehouse.id);
  const payloadHash = computePayloadHash({
    transferPairId: params.transferPairId,
    itemId: params.item.id,
    fromWarehouseId: params.fromWarehouse.id,
    toWarehouseId: params.toWarehouse.id,
    qty,
    movementDate: params.movementDate,
  });

  return runner.runTransaction(async (tx) => {
    const existingIdem = await tx.get<IdempotencyRecord>('idempotencyKeys', idemId);
    if (existingIdem) {
      assertIdempotencyMatch(existingIdem, 'stock_transfer', payloadHash, params.idempotencyKey);
      return {
        idempotentReplay: true,
        docId: existingIdem.resultDocId,
        docNumber: existingIdem.resultDocNumber,
      };
    }

    const fromBal = await tx.get<StockBalanceRecord>('stockBalances', fromBalId);
    const toBal = await tx.get<StockBalanceRecord>('stockBalances', toBalId);

    const fromQty = fromBal ? roundQty(fromBal.qtyOnHand) : 0;
    if (!params.allowNegativeStock && fromQty < qty) {
      throw new TransactionDomainError(
        'insufficient_stock',
        `Insufficient stock in ${params.fromWarehouse.name}: available ${fromQty}, requested ${qty}.`,
      );
    }

    const unitCost =
      fromBal && fromBal.avgUnitCostPaise > 0 ? fromBal.avgUnitCostPaise : params.item.purchaseCostPaise;
    const transferVal = Math.round(qty * unitCost);

    const nextFromQty = roundQty(fromQty - qty);
    const nextFromVal = nextFromQty <= 0 ? 0 : Math.max(0, (fromBal?.totalValuePaise ?? 0) - transferVal);
    const nextToQty = roundQty((toBal?.qtyOnHand ?? 0) + qty);
    const nextToVal = Math.max(0, (toBal?.totalValuePaise ?? 0) + transferVal);
    const nextToAvg = nextToQty > 0 ? Math.round(nextToVal / nextToQty) : unitCost;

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
      unitCostPaise: unitCost,
      valueDeltaPaise: -transferVal,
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
      unitCostPaise: unitCost,
      valueDeltaPaise: transferVal,
      refDocType: 'stock_transfer',
      refDocId: params.transferPairId,
      refDocNumber: params.transferPairId,
      transferPairId: params.transferPairId,
      reason: params.reason || `Transfer from ${params.fromWarehouse.name}`,
      createdByUid: params.actorUid,
      createdAtMs: nowMs + 1,
    };

    await tx.set('stockMovements', outMove.id, { ...outMove, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('stockMovements', inMove.id, { ...inMove, schemaVersion: BUSINESS_SCHEMA_VERSION });
    const nextFromBal: StockBalanceRecord = {
      id: fromBalId,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      itemId: params.item.id,
      warehouseId: params.fromWarehouse.id,
      qtyOnHand: nextFromQty,
      avgUnitCostPaise: nextFromQty > 0 ? Math.round(nextFromVal / nextFromQty) : unitCost,
      totalValuePaise: nextFromVal,
      lastMovementId: outMove.id,
      updatedAtMs: nowMs,
      updatedByUid: params.actorUid,
    };
    if (fromBal) {
      await tx.update('stockBalances', fromBalId, { ...nextFromBal });
    } else {
      await tx.set('stockBalances', fromBalId, { ...nextFromBal, createdByUid: params.actorUid });
    }
    const nextToBal: StockBalanceRecord = {
      id: toBalId,
      schemaVersion: BUSINESS_SCHEMA_VERSION,
      itemId: params.item.id,
      warehouseId: params.toWarehouse.id,
      qtyOnHand: nextToQty,
      avgUnitCostPaise: nextToAvg,
      totalValuePaise: nextToVal,
      lastMovementId: inMove.id,
      updatedAtMs: nowMs + 1,
      updatedByUid: params.actorUid,
    };
    if (toBal) {
      await tx.update('stockBalances', toBalId, { ...nextToBal });
    } else {
      await tx.set('stockBalances', toBalId, { ...nextToBal, createdByUid: params.actorUid });
    }
    await tx.set('idempotencyKeys', idemId, {
      id: idemId,
      key: params.idempotencyKey,
      opType: 'stock_transfer',
      payloadHash,
      resultDocId: params.transferPairId,
      resultDocNumber: params.transferPairId,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);

    return { idempotentReplay: false, docId: params.transferPairId, docNumber: params.transferPairId };
  });
}

/**
 * Idempotent single-reversal guard for immutable double-entry journals.
 * Uses a deterministic lock doc `idempotencyKeys/rev_{originalJournalId}` so
 * the original journalEntry stays 100% immutable (never updated) while still
 * guaranteeing it can NEVER be reversed twice!
 */
export async function reverseJournalTx(
  runner: TxRunner,
  params: {
    originalJournalId: string;
    reversalDate: string;
    actorUid: string;
    actorName: string;
    nowMs?: number;
  },
): Promise<TxPostingResult> {
  const nowMs = params.nowMs ?? Date.now();
  const revGuardId = sanitizeIdempotencyDocId(`rev_${params.originalJournalId}`);
  const fy = getIndianFinancialYear(params.reversalDate);
  const jeSeqId = makeSequenceId('journal', fy);

  return runner.runTransaction(async (tx) => {
    const existingRev = await tx.get<IdempotencyRecord>('idempotencyKeys', revGuardId);
    if (existingRev) {
      throw new TransactionDomainError(
        'already_reversed',
        `Journal ${params.originalJournalId} was already reversed by ${existingRev.resultDocNumber}.`,
      );
    }
    const original = await tx.get<JournalEntry>('journalEntries', params.originalJournalId);
    if (!original) {
      throw new TransactionDomainError('not_found', `Journal ${params.originalJournalId} not found.`);
    }
    if (original.sourceType === 'reversal') {
      throw new TransactionDomainError('cannot_reverse_reversal', 'Cannot reverse a reversal journal.');
    }

    const jeSeq = await tx.get<DocumentSequence>('documentSequences', jeSeqId);
    const { docNumber: jeNumber, nextSeq: nextJeSeq } = allocateNextSequence(jeSeq, 'journal', 'JE', fy, nowMs);
    const reversalId = `je_rev_${original.id}`;
    const reversal = buildReversalJournal(original, reversalId, jeNumber, params.reversalDate, params.actorUid, nowMs);

    await tx.set('documentSequences', nextJeSeq.id, nextJeSeq);
    await tx.set('journalEntries', reversal.id, { ...reversal, schemaVersion: BUSINESS_SCHEMA_VERSION });
    await tx.set('idempotencyKeys', revGuardId, {
      id: revGuardId,
      key: `rev_${params.originalJournalId}`,
      opType: 'journal_reversal',
      resultDocId: reversal.id,
      resultDocNumber: jeNumber,
      createdByUid: params.actorUid,
      createdAtMs: nowMs,
    } satisfies IdempotencyRecord);
    await tx.set(
      'businessAuditLogs',
      `aud_${reversal.id}_post`,
      makeAudit(
        `aud_${reversal.id}_post`,
        'journal_reversal',
        reversal.id,
        'reversed',
        `Reversed journal ${original.entryNumber} with ${jeNumber}`,
        params.actorUid,
        params.actorName,
        nowMs,
      ),
    );

    return { idempotentReplay: false, docId: reversal.id, docNumber: jeNumber, journalId: reversal.id };
  });
}

export interface StockReconciliationMismatch {
  itemId: string;
  warehouseId: string;
  ledgerQty: number;
  projectionQty: number;
  ledgerValuePaise: number;
  projectionValuePaise: number;
  qtyDiff: number;
  valueDiffPaise: number;
}

export interface StockReconciliationReport {
  checkedPairs: number;
  reconciled: boolean;
  mismatches: StockReconciliationMismatch[];
}

/**
 * Reconciles cached `stockBalances` projections strictly against the append-only
 * `stockMovements` ledger (source of truth).
 */
export function reconcileStockBalancesFromLedger(
  movements: StockMovement[],
  projections: StockBalanceRecord[],
): StockReconciliationReport {
  const ledgerPositions = computeStockPositions(movements);
  const ledgerMap = new Map(ledgerPositions.map((p) => [makeStockBalanceId(p.itemId, p.warehouseId), p]));
  const projMap = new Map(projections.map((p) => [makeStockBalanceId(p.itemId, p.warehouseId), p]));

  const allKeys = new Set([...ledgerMap.keys(), ...projMap.keys()]);
  const mismatches: StockReconciliationMismatch[] = [];

  for (const key of allKeys) {
    const led = ledgerMap.get(key);
    const proj = projMap.get(key);
    const itemId = led?.itemId ?? proj!.itemId;
    const warehouseId = led?.warehouseId ?? proj!.warehouseId;
    const ledgerQty = roundQty(led?.qtyOnHand ?? 0);
    const projectionQty = roundQty(proj?.qtyOnHand ?? 0);
    const ledgerValuePaise = Math.round(led?.totalValuePaise ?? 0);
    const projectionValuePaise = Math.round(proj?.totalValuePaise ?? 0);

    const qtyDiff = roundQty(projectionQty - ledgerQty);
    const valueDiffPaise = projectionValuePaise - ledgerValuePaise;

    if (qtyDiff !== 0 || valueDiffPaise !== 0) {
      mismatches.push({
        itemId,
        warehouseId,
        ledgerQty,
        projectionQty,
        ledgerValuePaise,
        projectionValuePaise,
        qtyDiff,
        valueDiffPaise,
      });
    }
  }

  return {
    checkedPairs: allKeys.size,
    reconciled: mismatches.length === 0,
    mismatches,
  };
}
