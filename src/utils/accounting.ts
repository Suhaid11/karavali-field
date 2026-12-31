import type {
  Account,
  ExpenseRecord,
  JournalEntry,
  JournalLine,
  PaymentRecord,
  PurchaseDocument,
  SalesDocument,
} from '../businessTypes.ts';
import { getIndianFinancialYear } from './billing.ts';

export const STARTER_ACCOUNTS: Account[] = [
  { id: 'acc_cash', code: '1010', name: 'Cash in Hand', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_bank', code: '1020', name: 'Bank / UPI Account', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_ar', code: '1100', name: 'Accounts Receivable', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_inv', code: '1200', name: 'Inventory Asset', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_in_cgst', code: '1310', name: 'Input CGST', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_in_sgst', code: '1320', name: 'Input SGST', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_in_igst', code: '1330', name: 'Input IGST', type: 'asset', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_ap', code: '2100', name: 'Accounts Payable', type: 'liability', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_out_cgst', code: '2210', name: 'Output CGST', type: 'liability', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_out_sgst', code: '2220', name: 'Output SGST', type: 'liability', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_out_igst', code: '2230', name: 'Output IGST', type: 'liability', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_capital', code: '3010', name: "Owner's Capital", type: 'equity', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_retained', code: '3020', name: 'Retained Earnings', type: 'equity', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_sales', code: '4010', name: 'Sales Revenue', type: 'income', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_sales_ret', code: '4020', name: 'Sales Returns', type: 'income', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_other_inc', code: '4090', name: 'Other Income', type: 'income', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_cogs', code: '5010', name: 'Cost of Goods Sold', type: 'expense', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_inv_adj', code: '5020', name: 'Inventory Adjustment', type: 'expense', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_roundoff', code: '5090', name: 'Round-Off Gain / Loss', type: 'expense', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
  { id: 'acc_opex', code: '5100', name: 'Operating Expenses', type: 'expense', isSystem: true, openingDebitPaise: 0, openingCreditPaise: 0, active: true },
];

function getAcc(id: string): Account {
  const found = STARTER_ACCOUNTS.find((a) => a.id === id);
  if (!found) throw new Error(`Unknown system account: ${id}`);
  return found;
}

function makeLine(
  accountId: string,
  debitPaise: number,
  creditPaise: number,
  partyId?: string,
  memo?: string,
): JournalLine {
  const acc = getAcc(accountId);
  return {
    accountId: acc.id,
    accountCode: acc.code,
    accountName: acc.name,
    debitPaise: Math.max(0, Math.round(debitPaise)),
    creditPaise: Math.max(0, Math.round(creditPaise)),
    partyId,
    memo,
  };
}

export function buildBalancedJournal(params: {
  id: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  sourceType: JournalEntry['sourceType'];
  sourceId: string;
  lines: JournalLine[];
  actorUid: string;
  reversalOfId?: string;
  nowMs?: number;
}): JournalEntry {
  const nonZero = params.lines.filter((l) => l.debitPaise > 0 || l.creditPaise > 0);
  const totalDebitPaise = nonZero.reduce((acc, l) => acc + l.debitPaise, 0);
  const totalCreditPaise = nonZero.reduce((acc, l) => acc + l.creditPaise, 0);
  if (totalDebitPaise <= 0 || totalDebitPaise !== totalCreditPaise) {
    throw new Error(
      `Unbalanced journal entry ${params.entryNumber}: Dr=${totalDebitPaise} != Cr=${totalCreditPaise}`,
    );
  }
  return {
    id: params.id,
    entryNumber: params.entryNumber,
    financialYear: getIndianFinancialYear(params.entryDate),
    entryDate: params.entryDate,
    description: params.description,
    sourceType: params.sourceType,
    sourceId: params.sourceId,
    lines: nonZero,
    totalDebitPaise,
    totalCreditPaise,
    status: 'posted',
    reversalOfId: params.reversalOfId,
    createdByUid: params.actorUid,
    createdAtMs: params.nowMs ?? Date.now(),
  };
}

export function buildSalesInvoiceJournal(
  invoice: SalesDocument,
  cogsPaise: number,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const lines: JournalLine[] = [
    makeLine('acc_ar', invoice.grandTotalPaise, 0, invoice.partyId, invoice.docNumber),
    makeLine('acc_sales', 0, invoice.taxableTotalPaise, invoice.partyId, invoice.docNumber),
    makeLine('acc_out_cgst', 0, invoice.cgstTotalPaise, undefined, invoice.docNumber),
    makeLine('acc_out_sgst', 0, invoice.sgstTotalPaise, undefined, invoice.docNumber),
    makeLine('acc_out_igst', 0, invoice.igstTotalPaise, undefined, invoice.docNumber),
  ];
  if (invoice.roundOffPaise > 0) {
    lines.push(makeLine('acc_roundoff', 0, invoice.roundOffPaise, undefined, 'Round-off'));
  } else if (invoice.roundOffPaise < 0) {
    lines.push(makeLine('acc_roundoff', Math.abs(invoice.roundOffPaise), 0, undefined, 'Round-off'));
  }
  if (cogsPaise > 0) {
    lines.push(makeLine('acc_cogs', cogsPaise, 0, undefined, `COGS ${invoice.docNumber}`));
    lines.push(makeLine('acc_inv', 0, cogsPaise, undefined, `Stock out ${invoice.docNumber}`));
  }
  return buildBalancedJournal({
    id: `je_inv_${invoice.id}`,
    entryNumber,
    entryDate: invoice.docDate,
    description: `Sales Invoice ${invoice.docNumber} — ${invoice.partySnapshot.name}`,
    sourceType: 'sales_invoice',
    sourceId: invoice.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildCreditNoteJournal(
  note: SalesDocument,
  restockCogsPaise: number,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const lines: JournalLine[] = [
    makeLine('acc_sales_ret', note.taxableTotalPaise, 0, note.partyId, note.docNumber),
    makeLine('acc_out_cgst', note.cgstTotalPaise, 0, undefined, note.docNumber),
    makeLine('acc_out_sgst', note.sgstTotalPaise, 0, undefined, note.docNumber),
    makeLine('acc_out_igst', note.igstTotalPaise, 0, undefined, note.docNumber),
    makeLine('acc_ar', 0, note.grandTotalPaise, note.partyId, note.docNumber),
  ];
  if (note.roundOffPaise > 0) {
    lines.push(makeLine('acc_roundoff', note.roundOffPaise, 0, undefined, 'Round-off reversal'));
  } else if (note.roundOffPaise < 0) {
    lines.push(makeLine('acc_roundoff', 0, Math.abs(note.roundOffPaise), undefined, 'Round-off reversal'));
  }
  if (restockCogsPaise > 0) {
    lines.push(makeLine('acc_inv', restockCogsPaise, 0, undefined, `Restock ${note.docNumber}`));
    lines.push(makeLine('acc_cogs', 0, restockCogsPaise, undefined, `COGS reversal ${note.docNumber}`));
  }
  return buildBalancedJournal({
    id: `je_cn_${note.id}`,
    entryNumber,
    entryDate: note.docDate,
    description: `Credit Note ${note.docNumber} — ${note.partySnapshot.name}`,
    sourceType: 'credit_note',
    sourceId: note.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildPurchaseBillJournal(
  bill: PurchaseDocument,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const hasStockLine = bill.lines.some((l) => l.trackStock);
  const debitAcc = hasStockLine ? 'acc_inv' : 'acc_opex';
  const lines: JournalLine[] = [
    makeLine(debitAcc, bill.taxableTotalPaise, 0, bill.partyId, bill.docNumber),
    makeLine('acc_in_cgst', bill.cgstTotalPaise, 0, undefined, bill.docNumber),
    makeLine('acc_in_sgst', bill.sgstTotalPaise, 0, undefined, bill.docNumber),
    makeLine('acc_in_igst', bill.igstTotalPaise, 0, undefined, bill.docNumber),
    makeLine('acc_ap', 0, bill.grandTotalPaise, bill.partyId, bill.docNumber),
  ];
  if (bill.roundOffPaise > 0) {
    lines.push(makeLine('acc_roundoff', bill.roundOffPaise, 0, undefined, 'Round-off'));
  } else if (bill.roundOffPaise < 0) {
    lines.push(makeLine('acc_roundoff', 0, Math.abs(bill.roundOffPaise), undefined, 'Round-off'));
  }
  return buildBalancedJournal({
    id: `je_pb_${bill.id}`,
    entryNumber,
    entryDate: bill.docDate,
    description: `Purchase Bill ${bill.docNumber} — ${bill.partySnapshot.name}`,
    sourceType: 'purchase_bill',
    sourceId: bill.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildDebitNoteJournal(
  note: PurchaseDocument,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const lines: JournalLine[] = [
    makeLine('acc_ap', note.grandTotalPaise, 0, note.partyId, note.docNumber),
    makeLine('acc_inv', 0, note.taxableTotalPaise, note.partyId, note.docNumber),
    makeLine('acc_in_cgst', 0, note.cgstTotalPaise, undefined, note.docNumber),
    makeLine('acc_in_sgst', 0, note.sgstTotalPaise, undefined, note.docNumber),
    makeLine('acc_in_igst', 0, note.igstTotalPaise, undefined, note.docNumber),
  ];
  if (note.roundOffPaise > 0) {
    lines.push(makeLine('acc_roundoff', 0, note.roundOffPaise, undefined, 'Round-off reversal'));
  } else if (note.roundOffPaise < 0) {
    lines.push(makeLine('acc_roundoff', Math.abs(note.roundOffPaise), 0, undefined, 'Round-off reversal'));
  }
  return buildBalancedJournal({
    id: `je_dn_${note.id}`,
    entryNumber,
    entryDate: note.docDate,
    description: `Debit Note ${note.docNumber} — ${note.partySnapshot.name}`,
    sourceType: 'debit_note',
    sourceId: note.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildPaymentJournal(
  payment: PaymentRecord,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const cashOrBank = payment.mode === 'cash' ? 'acc_cash' : 'acc_bank';
  const lines =
    payment.direction === 'in'
      ? [
          makeLine(cashOrBank, payment.amountPaise, 0, payment.partyId, payment.paymentNumber),
          makeLine('acc_ar', 0, payment.amountPaise, payment.partyId, payment.paymentNumber),
        ]
      : [
          makeLine('acc_ap', payment.amountPaise, 0, payment.partyId, payment.paymentNumber),
          makeLine(cashOrBank, 0, payment.amountPaise, payment.partyId, payment.paymentNumber),
        ];

  return buildBalancedJournal({
    id: `je_pay_${payment.id}`,
    entryNumber,
    entryDate: payment.paymentDate,
    description: `${payment.direction === 'in' ? 'Payment In' : 'Payment Out'} ${payment.paymentNumber} — ${payment.partyName}`,
    sourceType: payment.direction === 'in' ? 'payment_in' : 'payment_out',
    sourceId: payment.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildExpenseJournal(
  expense: ExpenseRecord,
  entryNumber: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const cashOrBank = expense.paymentMode === 'cash' ? 'acc_cash' : 'acc_bank';
  const lines =
    expense.kind === 'expense'
      ? [
          makeLine('acc_opex', expense.taxablePaise, 0, expense.partyId, expense.category),
          makeLine('acc_in_cgst', expense.cgstPaise, 0, undefined, expense.entryNumber),
          makeLine('acc_in_sgst', expense.sgstPaise, 0, undefined, expense.entryNumber),
          makeLine('acc_in_igst', expense.igstPaise, 0, undefined, expense.entryNumber),
          makeLine(cashOrBank, 0, expense.totalPaise, expense.partyId, expense.entryNumber),
        ]
      : [
          makeLine(cashOrBank, expense.totalPaise, 0, expense.partyId, expense.entryNumber),
          makeLine('acc_other_inc', 0, expense.totalPaise, expense.partyId, expense.category),
        ];

  return buildBalancedJournal({
    id: `je_exp_${expense.id}`,
    entryNumber,
    entryDate: expense.entryDate,
    description: `${expense.kind === 'expense' ? 'Expense' : 'Other Income'} ${expense.entryNumber} — ${expense.category}`,
    sourceType: expense.kind === 'expense' ? 'expense' : 'other_income',
    sourceId: expense.id,
    lines,
    actorUid,
    nowMs,
  });
}

export function buildOpeningStockJournal(params: {
  id: string;
  entryNumber: string;
  entryDate: string;
  valuePaise: number;
  description: string;
  actorUid: string;
  nowMs?: number;
}): JournalEntry {
  const abs = Math.abs(Math.round(params.valuePaise));
  return buildBalancedJournal({
    id: params.id,
    entryNumber: params.entryNumber,
    entryDate: params.entryDate,
    description: params.description,
    sourceType: 'opening_stock',
    sourceId: params.id,
    lines: [
      makeLine('acc_inv', abs, 0, undefined, params.description),
      makeLine('acc_capital', 0, abs, undefined, params.description),
    ],
    actorUid: params.actorUid,
    nowMs: params.nowMs,
  });
}

export function buildStockAdjustmentJournal(params: {
  id: string;
  entryNumber: string;
  entryDate: string;
  valueDeltaPaise: number;
  description: string;
  actorUid: string;
  nowMs?: number;
}): JournalEntry {
  const abs = Math.abs(Math.round(params.valueDeltaPaise));
  const lines =
    params.valueDeltaPaise >= 0
      ? [makeLine('acc_inv', abs, 0), makeLine('acc_inv_adj', 0, abs)]
      : [makeLine('acc_inv_adj', abs, 0), makeLine('acc_inv', 0, abs)];
  return buildBalancedJournal({
    id: params.id,
    entryNumber: params.entryNumber,
    entryDate: params.entryDate,
    description: params.description,
    sourceType: 'stock_adjustment',
    sourceId: params.id,
    lines,
    actorUid: params.actorUid,
    nowMs: params.nowMs,
  });
}

export function buildReversalJournal(
  original: JournalEntry,
  reversalId: string,
  entryNumber: string,
  reversalDate: string,
  actorUid: string,
  nowMs?: number,
): JournalEntry {
  const flipped = original.lines.map((l) => ({
    ...l,
    debitPaise: l.creditPaise,
    creditPaise: l.debitPaise,
    memo: `Reversal of ${original.entryNumber}`,
  }));
  return buildBalancedJournal({
    id: reversalId,
    entryNumber,
    entryDate: reversalDate,
    description: `Reversal of ${original.entryNumber}: ${original.description}`,
    sourceType: 'reversal',
    sourceId: original.id,
    lines: flipped,
    actorUid,
    reversalOfId: original.id,
    nowMs,
  });
}

export interface TrialBalanceRow {
  accountId: string;
  code: string;
  name: string;
  type: Account['type'];
  debitPaise: number;
  creditPaise: number;
  netDebitPaise: number;
  netCreditPaise: number;
}

export interface TrialBalanceReport {
  rows: TrialBalanceRow[];
  totalDebitPaise: number;
  totalCreditPaise: number;
  balanced: boolean;
}

export function computeTrialBalance(
  accounts: Account[],
  journals: JournalEntry[],
  upToDate?: string,
): TrialBalanceReport {
  const map = new Map<string, { dr: number; cr: number }>();
  for (const a of accounts) {
    map.set(a.id, { dr: a.openingDebitPaise, cr: a.openingCreditPaise });
  }
  for (const je of journals) {
    if (upToDate && je.entryDate > upToDate) continue;
    for (const line of je.lines) {
      const cur = map.get(line.accountId) ?? { dr: 0, cr: 0 };
      cur.dr += line.debitPaise;
      cur.cr += line.creditPaise;
      map.set(line.accountId, cur);
    }
  }

  let totalDebitPaise = 0;
  let totalCreditPaise = 0;
  const rows: TrialBalanceRow[] = accounts
    .map((a) => {
      const totals = map.get(a.id) ?? { dr: 0, cr: 0 };
      const diff = totals.dr - totals.cr;
      const netDebitPaise = diff > 0 ? diff : 0;
      const netCreditPaise = diff < 0 ? Math.abs(diff) : 0;
      totalDebitPaise += netDebitPaise;
      totalCreditPaise += netCreditPaise;
      return {
        accountId: a.id,
        code: a.code,
        name: a.name,
        type: a.type,
        debitPaise: totals.dr,
        creditPaise: totals.cr,
        netDebitPaise,
        netCreditPaise,
      };
    })
    .filter((r) => r.debitPaise > 0 || r.creditPaise > 0)
    .sort((a, b) => a.code.localeCompare(b.code));

  return {
    rows,
    totalDebitPaise,
    totalCreditPaise,
    balanced: totalDebitPaise === totalCreditPaise,
  };
}

export interface ProfitAndLossReport {
  salesRevenuePaise: number;
  salesReturnsPaise: number;
  netSalesPaise: number;
  otherIncomePaise: number;
  totalIncomePaise: number;
  cogsPaise: number;
  grossProfitPaise: number;
  operatingExpensesPaise: number;
  inventoryAdjustmentPaise: number;
  roundOffPaise: number;
  totalExpensesPaise: number;
  netProfitPaise: number;
}

export function computeProfitAndLoss(
  accounts: Account[],
  journals: JournalEntry[],
  fromDate?: string,
  toDate?: string,
): ProfitAndLossReport {
  const filtered = journals.filter((j) => {
    if (fromDate && j.entryDate < fromDate) return false;
    if (toDate && j.entryDate > toDate) return false;
    return true;
  });

  const tb = computeTrialBalance(
    accounts.map((a) => ({ ...a, openingDebitPaise: 0, openingCreditPaise: 0 })),
    filtered,
  );
  const netCredit = (id: string) => {
    const row = tb.rows.find((r) => r.accountId === id);
    return row ? row.creditPaise - row.debitPaise : 0;
  };
  const netDebit = (id: string) => {
    const row = tb.rows.find((r) => r.accountId === id);
    return row ? row.debitPaise - row.creditPaise : 0;
  };

  const salesRevenuePaise = netCredit('acc_sales');
  const salesReturnsPaise = netDebit('acc_sales_ret');
  const netSalesPaise = salesRevenuePaise - salesReturnsPaise;
  const otherIncomePaise = netCredit('acc_other_inc');
  const totalIncomePaise = netSalesPaise + otherIncomePaise;

  const cogsPaise = netDebit('acc_cogs');
  const grossProfitPaise = netSalesPaise - cogsPaise;
  const operatingExpensesPaise = netDebit('acc_opex');
  const inventoryAdjustmentPaise = netDebit('acc_inv_adj');
  const roundOffPaise = netDebit('acc_roundoff');
  const totalExpensesPaise = cogsPaise + operatingExpensesPaise + inventoryAdjustmentPaise + roundOffPaise;
  const netProfitPaise = totalIncomePaise - totalExpensesPaise;

  return {
    salesRevenuePaise,
    salesReturnsPaise,
    netSalesPaise,
    otherIncomePaise,
    totalIncomePaise,
    cogsPaise,
    grossProfitPaise,
    operatingExpensesPaise,
    inventoryAdjustmentPaise,
    roundOffPaise,
    totalExpensesPaise,
    netProfitPaise,
  };
}

export interface BalanceSheetReport {
  assets: TrialBalanceRow[];
  liabilities: TrialBalanceRow[];
  equity: TrialBalanceRow[];
  totalAssetsPaise: number;
  totalLiabilitiesPaise: number;
  equityBeforeProfitPaise: number;
  currentProfitPaise: number;
  totalEquityAndLiabilitiesPaise: number;
  balanced: boolean;
}

export function computeBalanceSheet(
  accounts: Account[],
  journals: JournalEntry[],
  asOfDate?: string,
): BalanceSheetReport {
  const tb = computeTrialBalance(accounts, journals, asOfDate);
  const pnl = computeProfitAndLoss(accounts, journals, undefined, asOfDate);

  const assets = tb.rows.filter((r) => r.type === 'asset');
  const liabilities = tb.rows.filter((r) => r.type === 'liability');
  const equity = tb.rows.filter((r) => r.type === 'equity');

  const totalAssetsPaise = assets.reduce((acc, r) => acc + (r.debitPaise - r.creditPaise), 0);
  const totalLiabilitiesPaise = liabilities.reduce((acc, r) => acc + (r.creditPaise - r.debitPaise), 0);
  const equityBeforeProfitPaise = equity.reduce((acc, r) => acc + (r.creditPaise - r.debitPaise), 0);
  const currentProfitPaise = pnl.netProfitPaise;
  const totalEquityAndLiabilitiesPaise =
    totalLiabilitiesPaise + equityBeforeProfitPaise + currentProfitPaise;

  return {
    assets,
    liabilities,
    equity,
    totalAssetsPaise,
    totalLiabilitiesPaise,
    equityBeforeProfitPaise,
    currentProfitPaise,
    totalEquityAndLiabilitiesPaise,
    balanced: totalAssetsPaise === totalEquityAndLiabilitiesPaise,
  };
}

export interface CashFlowReport {
  inflowsPaise: number;
  outflowsPaise: number;
  netCashFlowPaise: number;
  closingCashBankPaise: number;
}

export function computeCashFlow(journals: JournalEntry[], fromDate?: string, toDate?: string): CashFlowReport {
  let inflowsPaise = 0;
  let outflowsPaise = 0;
  let closingCashBankPaise = 0;
  for (const je of journals) {
    if (toDate && je.entryDate > toDate) continue;
    for (const l of je.lines) {
      if (l.accountId === 'acc_cash' || l.accountId === 'acc_bank') {
        closingCashBankPaise += l.debitPaise - l.creditPaise;
        if (!fromDate || je.entryDate >= fromDate) {
          inflowsPaise += l.debitPaise;
          outflowsPaise += l.creditPaise;
        }
      }
    }
  }
  return {
    inflowsPaise,
    outflowsPaise,
    netCashFlowPaise: inflowsPaise - outflowsPaise,
    closingCashBankPaise,
  };
}

export interface GstSlabSummary {
  gstRatePct: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
  docCount: number;
}

export interface GstHsnSummary {
  hsnSac: string;
  unit: string;
  qty: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalTaxPaise: number;
}

export interface GstPrepReport {
  outwardBySlab: GstSlabSummary[];
  inwardBySlab: GstSlabSummary[];
  hsnSummary: GstHsnSummary[];
  outwardTotalTaxPaise: number;
  inwardItcEstimatePaise: number;
  netEstimatedPayablePaise: number;
}

/**
 * Preparation & reconciliation report ONLY. Clearly labelled in UI as requiring CA review.
 */
export function computeGstPrepReport(
  salesDocs: SalesDocument[],
  purchaseDocs: PurchaseDocument[],
  fromDate?: string,
  toDate?: string,
): GstPrepReport {
  const outSlab = new Map<number, GstSlabSummary>();
  const inSlab = new Map<number, GstSlabSummary>();
  const hsnMap = new Map<string, GstHsnSummary>();

  const inRange = (d: string) => (!fromDate || d >= fromDate) && (!toDate || d <= toDate);

  for (const doc of salesDocs) {
    if (doc.status !== 'posted' || !inRange(doc.docDate)) continue;
    if (doc.docType !== 'invoice' && doc.docType !== 'credit_note') continue;
    const sign = doc.docType === 'credit_note' ? -1 : 1;
    const seenRates = new Set<number>();

    for (const l of doc.lines) {
      const rate = l.gstRatePct;
      let s = outSlab.get(rate);
      if (!s) {
        s = { gstRatePct: rate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalTaxPaise: 0, docCount: 0 };
        outSlab.set(rate, s);
      }
      s.taxablePaise += sign * l.taxablePaise;
      s.cgstPaise += sign * l.cgstPaise;
      s.sgstPaise += sign * l.sgstPaise;
      s.igstPaise += sign * l.igstPaise;
      s.totalTaxPaise += sign * l.totalTaxPaise;
      if (!seenRates.has(rate)) {
        s.docCount += 1;
        seenRates.add(rate);
      }

      const hKey = `${l.hsnSac || 'NA'}::${l.unit}`;
      let h = hsnMap.get(hKey);
      if (!h) {
        h = { hsnSac: l.hsnSac || 'NA', unit: l.unit, qty: 0, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalTaxPaise: 0 };
        hsnMap.set(hKey, h);
      }
      h.qty += sign * l.qty;
      h.taxablePaise += sign * l.taxablePaise;
      h.cgstPaise += sign * l.cgstPaise;
      h.sgstPaise += sign * l.sgstPaise;
      h.igstPaise += sign * l.igstPaise;
      h.totalTaxPaise += sign * l.totalTaxPaise;
    }
  }

  for (const doc of purchaseDocs) {
    if (doc.status !== 'posted' || !inRange(doc.docDate)) continue;
    if (doc.docType !== 'purchase_bill' && doc.docType !== 'debit_note') continue;
    const sign = doc.docType === 'debit_note' ? -1 : 1;
    const seenRates = new Set<number>();

    for (const l of doc.lines) {
      const rate = l.gstRatePct;
      let s = inSlab.get(rate);
      if (!s) {
        s = { gstRatePct: rate, taxablePaise: 0, cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalTaxPaise: 0, docCount: 0 };
        inSlab.set(rate, s);
      }
      s.taxablePaise += sign * l.taxablePaise;
      s.cgstPaise += sign * l.cgstPaise;
      s.sgstPaise += sign * l.sgstPaise;
      s.igstPaise += sign * l.igstPaise;
      s.totalTaxPaise += sign * l.totalTaxPaise;
      if (!seenRates.has(rate)) {
        s.docCount += 1;
        seenRates.add(rate);
      }
    }
  }

  const outwardBySlab = Array.from(outSlab.values()).sort((a, b) => a.gstRatePct - b.gstRatePct);
  const inwardBySlab = Array.from(inSlab.values()).sort((a, b) => a.gstRatePct - b.gstRatePct);
  const hsnSummary = Array.from(hsnMap.values()).sort((a, b) => a.hsnSac.localeCompare(b.hsnSac));
  const outwardTotalTaxPaise = outwardBySlab.reduce((acc, s) => acc + s.totalTaxPaise, 0);
  const inwardItcEstimatePaise = inwardBySlab.reduce((acc, s) => acc + s.totalTaxPaise, 0);

  return {
    outwardBySlab,
    inwardBySlab,
    hsnSummary,
    outwardTotalTaxPaise,
    inwardItcEstimatePaise,
    netEstimatedPayablePaise: outwardTotalTaxPaise - inwardItcEstimatePaise,
  };
}
