import type { BusinessDataset } from '../data/sampleBusinessData';
import { computeBalanceSheet, computeTrialBalance } from './accounting';
import { computeStockPositions } from './inventory';
import {
  computePayloadHash,
  makeStockBalanceId,
  reconcileStockBalancesFromLedger,
  type StockBalanceRecord,
} from './businessTransactions';

export interface MigrationIssue {
  severity: 'error' | 'warning';
  collection: string;
  docId: string;
  code: string;
  message: string;
}

export interface MigrationCollectionSummary {
  collection: string;
  sourceCount: number;
  alreadyImportedCount: number;
  pendingImportCount: number;
}

export interface MigrationManifest {
  manifestId: string;
  schemaVersion: number;
  sourceEnv: 'preview_local_storage';
  targetEnv: 'emulator' | 'dry_run';
  generatedAtIso: string;
  importedIds: Record<string, string[]>;
  checksums: {
    trialBalanceDebitPaise: number;
    trialBalanceCreditPaise: number;
    balanceSheetAssetsPaise: number;
    balanceSheetEquityLiabPaise: number;
    totalStockValuePaise: number;
    stockPairsCount: number;
  };
  collectionChecksums: Record<string, string>;
  contentChecksum: string;
  readyForControlledImport: boolean;
}

export interface MigrationDryRunReport {
  valid: boolean;
  issues: MigrationIssue[];
  errorCount: number;
  warningCount: number;
  collections: MigrationCollectionSummary[];
  manifest: MigrationManifest;
  trialBalanceBalanced: boolean;
  balanceSheetBalanced: boolean;
  stockReconciled: boolean;
}

function isInt(val: unknown): boolean {
  return typeof val === 'number' && Number.isInteger(val);
}

function findDuplicateIds(
  colName: string,
  items: Array<{ id: string }>,
  issues: MigrationIssue[],
): Set<string> {
  const seen = new Set<string>();
  for (const item of items) {
    if (!item.id || typeof item.id !== 'string') {
      issues.push({
        severity: 'error',
        collection: colName,
        docId: String(item.id ?? ''),
        code: 'missing_id',
        message: `${colName} record is missing a valid string id.`,
      });
      continue;
    }
    if (seen.has(item.id)) {
      issues.push({
        severity: 'error',
        collection: colName,
        docId: item.id,
        code: 'duplicate_id',
        message: `Duplicate id "${item.id}" in ${colName}.`,
      });
    }
    seen.add(item.id);
  }
  return seen;
}

/**
 * READ-ONLY dry-run validator & migration manifest generator for `beatadda_preview_biz_*`.
 * Never modifies, renames, or deletes any preview localStorage key, and never writes
 * to production Firestore.
 */
export function runBusinessMigrationDryRun(
  dataset: BusinessDataset,
  options?: {
    targetEnv?: 'emulator' | 'dry_run';
    existingTargetIds?: Record<string, string[]>;
    existingStockBalances?: StockBalanceRecord[];
    nowMs?: number;
  },
): MigrationDryRunReport {
  const issues: MigrationIssue[] = [];
  const existingIds = options?.existingTargetIds ?? {};
  const targetEnv = options?.targetEnv ?? 'dry_run';
  const nowMs = options?.nowMs ?? Date.now();

  const partyIds = findDuplicateIds('parties', dataset.parties, issues);
  const itemIds = findDuplicateIds('items', dataset.items, issues);
  const whIds = findDuplicateIds('warehouses', dataset.warehouses, issues);
  findDuplicateIds('salesDocuments', dataset.salesDocs, issues);
  findDuplicateIds('purchaseDocuments', dataset.purchaseDocs, issues);
  findDuplicateIds('payments', dataset.payments, issues);
  findDuplicateIds('expenses', dataset.expenses, issues);
  findDuplicateIds('cashBankAccounts', dataset.cashBankAccounts, issues);
  findDuplicateIds('cashBankTransfers', dataset.transfers, issues);
  findDuplicateIds('stockMovements', dataset.stockMovements, issues);
  const accountIds = findDuplicateIds('accounts', dataset.accounts, issues);
  findDuplicateIds('journalEntries', dataset.journals, issues);
  findDuplicateIds('documentSequences', dataset.sequences, issues);
  findDuplicateIds('businessAuditLogs', dataset.auditLogs, issues);

  // Unsupported schemaVersion checks across all collections (when schemaVersion field is present)
  const checkSchemaVersion = (colName: string, rows: unknown[]) => {
    for (const raw of rows) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as Record<string, unknown>;
      if ('schemaVersion' in rec && rec.schemaVersion !== undefined && rec.schemaVersion !== 1) {
        issues.push({
          severity: 'error',
          collection: colName,
          docId: String(rec.id ?? ''),
          code: 'unsupported_schema_version',
          message: `${colName} record "${String(rec.id ?? '')}" has unsupported schemaVersion (${String(rec.schemaVersion)}).`,
        });
      }
    }
  };
  checkSchemaVersion('businessSettings', [dataset.settings]);
  checkSchemaVersion('parties', dataset.parties);
  checkSchemaVersion('items', dataset.items);
  checkSchemaVersion('warehouses', dataset.warehouses);
  checkSchemaVersion('salesDocuments', dataset.salesDocs);
  checkSchemaVersion('purchaseDocuments', dataset.purchaseDocs);
  checkSchemaVersion('payments', dataset.payments);
  checkSchemaVersion('expenses', dataset.expenses);
  checkSchemaVersion('cashBankAccounts', dataset.cashBankAccounts);
  checkSchemaVersion('cashBankTransfers', dataset.transfers);
  checkSchemaVersion('stockMovements', dataset.stockMovements);
  checkSchemaVersion('accounts', dataset.accounts);
  checkSchemaVersion('journalEntries', dataset.journals);
  checkSchemaVersion('documentSequences', dataset.sequences);
  checkSchemaVersion('businessAuditLogs', dataset.auditLogs);

  // Required-field checks on master records
  for (const p of dataset.parties) {
    if (!p.name || !p.name.trim()) {
      issues.push({
        severity: 'error',
        collection: 'parties',
        docId: p.id,
        code: 'missing_required_field',
        message: `Party "${p.id}" is missing a non-empty name.`,
      });
    }
  }
  for (const it of dataset.items) {
    if (!it.name || !it.name.trim()) {
      issues.push({
        severity: 'error',
        collection: 'items',
        docId: it.id,
        code: 'missing_required_field',
        message: `Item "${it.id}" is missing a non-empty name.`,
      });
    }
  }
  for (const wh of dataset.warehouses) {
    if (!wh.name || !wh.name.trim()) {
      issues.push({
        severity: 'error',
        collection: 'warehouses',
        docId: wh.id,
        code: 'missing_required_field',
        message: `Warehouse "${wh.id}" is missing a non-empty name.`,
      });
    }
  }

  // Document sequence validation
  for (const seq of dataset.sequences) {
    if (!Number.isInteger(seq.lastNumber) || seq.lastNumber < 1) {
      issues.push({
        severity: 'error',
        collection: 'documentSequences',
        docId: seq.id,
        code: 'invalid_sequence',
        message: `Sequence "${seq.id}" has invalid lastNumber (${seq.lastNumber}).`,
      });
    }
    if (!seq.docType?.trim() || !seq.financialYear?.trim() || !seq.prefix?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'documentSequences',
        docId: seq.id,
        code: 'invalid_sequence',
        message: `Sequence "${seq.id}" is missing docType, financialYear, or prefix.`,
      });
    }
  }

  // Account opening balance integer-paise checks
  for (const acc of dataset.accounts) {
    if (!acc.name?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'accounts',
        docId: acc.id,
        code: 'missing_required_field',
        message: `Account "${acc.id}" is missing a non-empty name.`,
      });
    }
    if (!isInt(acc.openingDebitPaise) || acc.openingDebitPaise < 0 || !isInt(acc.openingCreditPaise) || acc.openingCreditPaise < 0) {
      issues.push({
        severity: 'error',
        collection: 'accounts',
        docId: acc.id,
        code: 'invalid_paise_amount',
        message: `Account "${acc.id}" has non-integer or negative opening balance.`,
      });
    }
  }

  // Referential, required-field, balance-split & integer-paise checks on sales docs
  for (const doc of dataset.salesDocs) {
    if (!doc.docDate?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'missing_required_field',
        message: `Sales doc "${doc.id}" is missing docDate.`,
      });
    }
    if (!Array.isArray(doc.lines) || doc.lines.length === 0) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'missing_required_field',
        message: `Sales doc "${doc.id}" has no line items.`,
      });
    }
    if (!partyIds.has(doc.partyId)) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'dangling_party_ref',
        message: `Sales doc ${doc.docNumber || doc.id} references missing party "${doc.partyId}".`,
      });
    }
    if (!whIds.has(doc.warehouseId)) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'dangling_warehouse_ref',
        message: `Sales doc ${doc.docNumber || doc.id} references missing warehouse "${doc.warehouseId}".`,
      });
    }
    if (!isInt(doc.grandTotalPaise) || doc.grandTotalPaise < 0) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'invalid_paise_amount',
        message: `Sales doc ${doc.id} has non-integer or negative grandTotalPaise (${doc.grandTotalPaise}).`,
      });
    }
    if (
      isInt(doc.grandTotalPaise) &&
      isInt(doc.paidPaise) &&
      isInt(doc.balancePaise) &&
      doc.paidPaise + doc.balancePaise !== doc.grandTotalPaise
    ) {
      issues.push({
        severity: 'error',
        collection: 'salesDocuments',
        docId: doc.id,
        code: 'doc_balance_mismatch',
        message: `Sales doc ${doc.docNumber || doc.id} has paid (${doc.paidPaise}) + balance (${doc.balancePaise}) != total (${doc.grandTotalPaise}).`,
      });
    }
    for (const l of doc.lines) {
      if (l.itemId && !itemIds.has(l.itemId)) {
        issues.push({
          severity: 'warning',
          collection: 'salesDocuments',
          docId: doc.id,
          code: 'dangling_item_ref',
          message: `Sales doc ${doc.docNumber || doc.id} line references missing item "${l.itemId}".`,
        });
      }
    }
  }

  // Referential, required-field, balance-split & integer-paise checks on purchase docs
  for (const doc of dataset.purchaseDocs) {
    if (!doc.docDate?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'missing_required_field',
        message: `Purchase doc "${doc.id}" is missing docDate.`,
      });
    }
    if (!Array.isArray(doc.lines) || doc.lines.length === 0) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'missing_required_field',
        message: `Purchase doc "${doc.id}" has no line items.`,
      });
    }
    if (!partyIds.has(doc.partyId)) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'dangling_party_ref',
        message: `Purchase doc ${doc.docNumber || doc.id} references missing party "${doc.partyId}".`,
      });
    }
    if (!whIds.has(doc.warehouseId)) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'dangling_warehouse_ref',
        message: `Purchase doc ${doc.docNumber || doc.id} references missing warehouse "${doc.warehouseId}".`,
      });
    }
    if (!isInt(doc.grandTotalPaise) || doc.grandTotalPaise < 0) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'invalid_paise_amount',
        message: `Purchase doc ${doc.id} has non-integer or negative grandTotalPaise (${doc.grandTotalPaise}).`,
      });
    }
    if (
      isInt(doc.grandTotalPaise) &&
      isInt(doc.paidPaise) &&
      isInt(doc.balancePaise) &&
      doc.paidPaise + doc.balancePaise !== doc.grandTotalPaise
    ) {
      issues.push({
        severity: 'error',
        collection: 'purchaseDocuments',
        docId: doc.id,
        code: 'doc_balance_mismatch',
        message: `Purchase doc ${doc.docNumber || doc.id} has paid (${doc.paidPaise}) + balance (${doc.balancePaise}) != total (${doc.grandTotalPaise}).`,
      });
    }
  }

  // Payments checks
  for (const p of dataset.payments) {
    if (!p.paymentDate?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'payments',
        docId: p.id,
        code: 'missing_required_field',
        message: `Payment "${p.id}" is missing paymentDate.`,
      });
    }
    if (!partyIds.has(p.partyId)) {
      issues.push({
        severity: 'error',
        collection: 'payments',
        docId: p.id,
        code: 'dangling_party_ref',
        message: `Payment ${p.paymentNumber || p.id} references missing party "${p.partyId}".`,
      });
    }
    if (!isInt(p.amountPaise) || p.amountPaise <= 0) {
      issues.push({
        severity: 'error',
        collection: 'payments',
        docId: p.id,
        code: 'invalid_paise_amount',
        message: `Payment ${p.id} has invalid amountPaise (${p.amountPaise}).`,
      });
    }
    if (
      isInt(p.amountPaise) &&
      isInt(p.allocatedPaise) &&
      isInt(p.unallocatedAdvancePaise) &&
      p.allocatedPaise + p.unallocatedAdvancePaise !== p.amountPaise
    ) {
      issues.push({
        severity: 'error',
        collection: 'payments',
        docId: p.id,
        code: 'payment_split_mismatch',
        message: `Payment ${p.paymentNumber || p.id} has allocated (${p.allocatedPaise}) + advance (${p.unallocatedAdvancePaise}) != amount (${p.amountPaise}).`,
      });
    }
  }

  // Stock movement referential & required-field checks
  for (const m of dataset.stockMovements) {
    if (!m.movementDate?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'stockMovements',
        docId: m.id,
        code: 'missing_required_field',
        message: `Stock movement "${m.id}" is missing movementDate.`,
      });
    }
    if (!itemIds.has(m.itemId)) {
      issues.push({
        severity: 'error',
        collection: 'stockMovements',
        docId: m.id,
        code: 'dangling_item_ref',
        message: `Stock movement ${m.id} references missing item "${m.itemId}".`,
      });
    }
    if (!whIds.has(m.warehouseId)) {
      issues.push({
        severity: 'error',
        collection: 'stockMovements',
        docId: m.id,
        code: 'dangling_warehouse_ref',
        message: `Stock movement ${m.id} references missing warehouse "${m.warehouseId}".`,
      });
    }
  }

  // Journal double-entry balance, required-field & account ref checks
  for (const je of dataset.journals) {
    if (!je.entryDate?.trim()) {
      issues.push({
        severity: 'error',
        collection: 'journalEntries',
        docId: je.id,
        code: 'missing_required_field',
        message: `Journal "${je.id}" is missing entryDate.`,
      });
    }
    const dr = je.lines.reduce((s, l) => s + l.debitPaise, 0);
    const cr = je.lines.reduce((s, l) => s + l.creditPaise, 0);
    if (!isInt(dr) || !isInt(cr) || dr <= 0 || dr !== cr || dr !== je.totalDebitPaise || cr !== je.totalCreditPaise) {
      issues.push({
        severity: 'error',
        collection: 'journalEntries',
        docId: je.id,
        code: 'unbalanced_journal',
        message: `Journal ${je.entryNumber || je.id} is unbalanced (Dr=${dr}, Cr=${cr}, header Dr=${je.totalDebitPaise}, header Cr=${je.totalCreditPaise}).`,
      });
    }
    for (const l of je.lines) {
      if (!accountIds.has(l.accountId)) {
        issues.push({
          severity: 'error',
          collection: 'journalEntries',
          docId: je.id,
          code: 'dangling_account_ref',
          message: `Journal ${je.entryNumber || je.id} references missing account "${l.accountId}".`,
        });
      }
    }
  }

  // Accounting & Stock reconciliation checks
  const tb = computeTrialBalance(dataset.accounts, dataset.journals);
  const bs = computeBalanceSheet(dataset.accounts, dataset.journals);
  if (!tb.balanced) {
    issues.push({
      severity: 'error',
      collection: 'journalEntries',
      docId: 'trial_balance',
      code: 'trial_balance_mismatch',
      message: `Trial balance mismatch: Dr=${tb.totalDebitPaise} != Cr=${tb.totalCreditPaise}.`,
    });
  }
  if (!bs.balanced) {
    issues.push({
      severity: 'error',
      collection: 'journalEntries',
      docId: 'balance_sheet',
      code: 'balance_sheet_mismatch',
      message: `Balance sheet mismatch: Assets=${bs.totalAssetsPaise} != E+L=${bs.totalEquityAndLiabilitiesPaise}.`,
    });
  }

  const positions = computeStockPositions(dataset.stockMovements);
  const derivedBalances: StockBalanceRecord[] = positions.map((pos) => ({
    id: makeStockBalanceId(pos.itemId, pos.warehouseId),
    schemaVersion: 1,
    itemId: pos.itemId,
    warehouseId: pos.warehouseId,
    qtyOnHand: pos.qtyOnHand,
    avgUnitCostPaise: pos.avgUnitCostPaise,
    totalValuePaise: pos.totalValuePaise,
    lastMovementId: '',
    updatedAtMs: nowMs,
    updatedByUid: 'dry_run',
  }));
  const stockCheck = reconcileStockBalancesFromLedger(
    dataset.stockMovements,
    options?.existingStockBalances ?? derivedBalances,
  );
  if (!stockCheck.reconciled) {
    for (const mm of stockCheck.mismatches) {
      issues.push({
        severity: 'error',
        collection: 'stockBalances',
        docId: makeStockBalanceId(mm.itemId, mm.warehouseId),
        code: 'stock_projection_mismatch',
        message: `Stock mismatch for ${mm.itemId} @ ${mm.warehouseId}: ledger=${mm.ledgerQty} vs projection=${mm.projectionQty}.`,
      });
    }
  }

  const totalStockValuePaise = positions.reduce((s, p) => s + p.totalValuePaise, 0);

  const pairs: Array<[string, Array<{ id: string }>]> = [
    ['businessSettings', [dataset.settings]],
    ['parties', dataset.parties],
    ['items', dataset.items],
    ['warehouses', dataset.warehouses],
    ['salesDocuments', dataset.salesDocs],
    ['purchaseDocuments', dataset.purchaseDocs],
    ['payments', dataset.payments],
    ['expenses', dataset.expenses],
    ['cashBankAccounts', dataset.cashBankAccounts],
    ['cashBankTransfers', dataset.transfers],
    ['stockMovements', dataset.stockMovements],
    ['stockBalances', derivedBalances],
    ['accounts', dataset.accounts],
    ['journalEntries', dataset.journals],
    ['documentSequences', dataset.sequences],
    ['businessAuditLogs', dataset.auditLogs],
  ];

  const importedIds: Record<string, string[]> = {};
  const collectionChecksums: Record<string, string> = {};
  const collections: MigrationCollectionSummary[] = pairs.map(([col, rows]) => {
    const alreadySet = new Set(existingIds[col] ?? []);
    const pending = rows.filter((r) => !alreadySet.has(r.id));
    importedIds[col] = rows.map((r) => r.id);
    const sortedRows = [...rows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const rowsForHash =
      col === 'stockBalances'
        ? sortedRows.map((r) => {
            const copy = { ...(r as unknown as Record<string, unknown>) };
            delete copy.updatedAtMs;
            return copy;
          })
        : sortedRows;
    collectionChecksums[col] = computePayloadHash(rowsForHash);
    if (rows.length > 0 && alreadySet.size > 0 && pending.length < rows.length) {
      issues.push({
        severity: 'warning',
        collection: col,
        docId: col,
        code: 'already_present_skipped',
        message: `${rows.length - pending.length} of ${rows.length} ${col} records already exist in target and will be skipped on re-run.`,
      });
    }
    return {
      collection: col,
      sourceCount: rows.length,
      alreadyImportedCount: rows.length - pending.length,
      pendingImportCount: pending.length,
    };
  });

  const contentChecksum = computePayloadHash(collectionChecksums);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const warningCount = issues.filter((i) => i.severity === 'warning').length;

  const manifest: MigrationManifest = {
    manifestId: `mig_${nowMs.toString(36)}`,
    schemaVersion: 1,
    sourceEnv: 'preview_local_storage',
    targetEnv,
    generatedAtIso: new Date(nowMs).toISOString(),
    importedIds,
    checksums: {
      trialBalanceDebitPaise: tb.totalDebitPaise,
      trialBalanceCreditPaise: tb.totalCreditPaise,
      balanceSheetAssetsPaise: bs.totalAssetsPaise,
      balanceSheetEquityLiabPaise: bs.totalEquityAndLiabilitiesPaise,
      totalStockValuePaise,
      stockPairsCount: positions.length,
    },
    collectionChecksums,
    contentChecksum,
    readyForControlledImport: errorCount === 0,
  };

  return {
    valid: errorCount === 0,
    issues,
    errorCount,
    warningCount,
    collections,
    manifest,
    trialBalanceBalanced: tb.balanced,
    balanceSheetBalanced: bs.balanced,
    stockReconciled: stockCheck.reconciled,
  };
}

/**
 * Verifies a MigrationManifest against a source dataset to detect manifest tampering,
 * accounting total drift, or payload changes on reused document IDs.
 */
export function verifyMigrationManifestIntegrity(
  dataset: BusinessDataset,
  manifest: MigrationManifest,
): { valid: boolean; mismatches: string[] } {
  const recomputed = runBusinessMigrationDryRun(dataset, {
    targetEnv: manifest.targetEnv,
  }).manifest;
  const mismatches: string[] = [];

  if (manifest.schemaVersion !== 1) {
    mismatches.push(`schemaVersion mismatch: expected 1, got ${manifest.schemaVersion}`);
  }
  if (manifest.contentChecksum !== recomputed.contentChecksum) {
    mismatches.push(
      `contentChecksum mismatch: manifest=${manifest.contentChecksum}, recomputed=${recomputed.contentChecksum}`,
    );
  }
  for (const col of Object.keys(recomputed.collectionChecksums)) {
    const exp = recomputed.collectionChecksums[col];
    const got = manifest.collectionChecksums?.[col];
    if (exp !== got) {
      mismatches.push(`collectionChecksum mismatch for ${col}: manifest=${String(got)}, recomputed=${exp}`);
    }
  }
  for (const key of Object.keys(recomputed.checksums) as Array<keyof MigrationManifest['checksums']>) {
    if (manifest.checksums[key] !== recomputed.checksums[key]) {
      mismatches.push(`checksums.${key} mismatch: manifest=${manifest.checksums[key]}, recomputed=${recomputed.checksums[key]}`);
    }
  }

  return {
    valid: mismatches.length === 0,
    mismatches,
  };
}

