import type { BusinessDataset } from '../data/sampleBusinessData';
import { createEmptyBusinessDataset } from '../data/sampleBusinessData';

export const BIZ_KEYS = {
  settings: 'beatadda_preview_biz_settings',
  parties: 'beatadda_preview_biz_parties',
  items: 'beatadda_preview_biz_items',
  warehouses: 'beatadda_preview_biz_warehouses',
  salesDocs: 'beatadda_preview_biz_sales_docs',
  purchaseDocs: 'beatadda_preview_biz_purchase_docs',
  payments: 'beatadda_preview_biz_payments',
  expenses: 'beatadda_preview_biz_expenses',
  cashBankAccounts: 'beatadda_preview_biz_cash_bank',
  transfers: 'beatadda_preview_biz_transfers',
  stockMovements: 'beatadda_preview_biz_stock_moves',
  accounts: 'beatadda_preview_biz_accounts',
  journals: 'beatadda_preview_biz_journals',
  sequences: 'beatadda_preview_biz_sequences',
  auditLogs: 'beatadda_preview_biz_audit_logs',
  seeded: 'beatadda_preview_biz_seeded',
} as const;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, val: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch {
    // Storage quota exceeded — caller shows error/warning without crashing app.
  }
}

/**
 * Loads the business dataset from isolated preview localStorage keys.
 * Phase 5.5: Initializes a clean, empty operational workspace (no synthetic parties, items,
 * invoices, purchases, or stock movements) while preserving all 16 beatadda_preview_biz_* keys.
 */
export function loadBusinessDataset(): BusinessDataset {
  const alreadyInitialized = readJson<boolean>(BIZ_KEYS.seeded, false);
  if (!alreadyInitialized) {
    const clean = createEmptyBusinessDataset();
    saveBusinessDataset(clean);
    writeJson(BIZ_KEYS.seeded, true);
    return clean;
  }
  const fallback = createEmptyBusinessDataset();
  return {
    settings: readJson(BIZ_KEYS.settings, fallback.settings),
    parties: readJson(BIZ_KEYS.parties, fallback.parties),
    items: readJson(BIZ_KEYS.items, fallback.items),
    warehouses: readJson(BIZ_KEYS.warehouses, fallback.warehouses),
    salesDocs: readJson(BIZ_KEYS.salesDocs, fallback.salesDocs),
    purchaseDocs: readJson(BIZ_KEYS.purchaseDocs, fallback.purchaseDocs),
    payments: readJson(BIZ_KEYS.payments, fallback.payments),
    expenses: readJson(BIZ_KEYS.expenses, fallback.expenses),
    cashBankAccounts: readJson(BIZ_KEYS.cashBankAccounts, fallback.cashBankAccounts),
    transfers: readJson(BIZ_KEYS.transfers, fallback.transfers),
    stockMovements: readJson(BIZ_KEYS.stockMovements, fallback.stockMovements),
    accounts: readJson(BIZ_KEYS.accounts, fallback.accounts),
    journals: readJson(BIZ_KEYS.journals, fallback.journals),
    sequences: readJson(BIZ_KEYS.sequences, fallback.sequences),
    auditLogs: readJson(BIZ_KEYS.auditLogs, fallback.auditLogs),
  };
}

export function saveBusinessDataset(ds: BusinessDataset): void {
  writeJson(BIZ_KEYS.settings, ds.settings);
  writeJson(BIZ_KEYS.parties, ds.parties);
  writeJson(BIZ_KEYS.items, ds.items);
  writeJson(BIZ_KEYS.warehouses, ds.warehouses);
  writeJson(BIZ_KEYS.salesDocs, ds.salesDocs);
  writeJson(BIZ_KEYS.purchaseDocs, ds.purchaseDocs);
  writeJson(BIZ_KEYS.payments, ds.payments);
  writeJson(BIZ_KEYS.expenses, ds.expenses);
  writeJson(BIZ_KEYS.cashBankAccounts, ds.cashBankAccounts);
  writeJson(BIZ_KEYS.transfers, ds.transfers);
  writeJson(BIZ_KEYS.stockMovements, ds.stockMovements);
  writeJson(BIZ_KEYS.accounts, ds.accounts);
  writeJson(BIZ_KEYS.journals, ds.journals);
  writeJson(BIZ_KEYS.sequences, ds.sequences);
  writeJson(BIZ_KEYS.auditLogs, ds.auditLogs);
}

/**
 * Resets local preview storage to a clean empty operational dataset (no synthetic sample records).
 */
export function resetSampleBusinessDataset(): BusinessDataset {
  const clean = createEmptyBusinessDataset();
  saveBusinessDataset(clean);
  writeJson(BIZ_KEYS.seeded, true);
  return clean;
}

export function makeBizId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}
