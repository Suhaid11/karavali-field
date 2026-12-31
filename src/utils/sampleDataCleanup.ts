/**
 * Phase 5.5 Safe Sample-Data Provenance Classifier, Recovery Snapshot Exporter & Cleanup Utility.
 *
 * Strictly separates verified synthetic sample records from user-created / uncertain records.
 * - NEVER deletes uncertain or user-created records.
 * - NEVER deletes or renames existing storage keys (`beatadda_*`, `beatadda_preview_biz_*`, `karavali_biz_env_mode`).
 * - Always produces a recoverable JSON snapshot + deterministic checksums + cleanup manifest BEFORE removing synthetic IDs.
 */
import type {
  RoutePlan,
  SaleChangeLog,
  SaleEntry,
  Shop,
  ShopChangeLog,
  VisitRecord,
} from '../types';
import type { BusinessDataset } from '../data/sampleBusinessData';
import { DEFAULT_EMPTY_BUSINESS_SETTINGS } from '../data/sampleBusinessData';
import { computePayloadHash } from './businessTransactions';

export interface FieldOperationalData {
  shops: Shop[];
  routes: RoutePlan[];
  visits: VisitRecord[];
  sales: SaleEntry[];
  shopLogs: ShopChangeLog[];
  saleLogs: SaleChangeLog[];
}

export const KNOWN_SYNTHETIC_IDS = {
  // Field operations synthetic fixtures (src/data/sampleData.ts)
  shops: new Set([
    'shop_blr_whitefield',
    'shop_blr_ecity',
    'shop_blr_yelahanka',
    'shop_blr_kengeri',
    'shop_blr_sarjapur',
  ]),
  routes: new Set(['route_blr_beat_1']),
  visits: new Set<string>([]),
  sales: new Set<string>([]),
  shopLogs: new Set<string>([]),
  saleLogs: new Set<string>([]),

  // Business suite synthetic fixtures (src/data/sampleBusinessData.ts)
  parties: new Set(['party_lakshmi', 'party_neeladri', 'party_northgate', 'party_kaveri_sup']),
  items: new Set([
    'item_oil_1l',
    'item_rice_25kg',
    'item_tea_500g',
    'item_soap_pack',
    'item_delivery_fee',
  ]),
  warehouses: new Set(['wh_south']),
  salesDocs: new Set(['inv_sample_1', 'inv_sample_2', 'qt_sample_1']),
  purchaseDocs: new Set(['pb_sample_1']),
  payments: new Set(['pay_sample_in_1', 'pay_sample_out_1']),
  expenses: new Set(['exp_sample_1', 'exp_sample_2']),
  cashTransfers: new Set<string>([]),
  stockMovements: new Set([
    'sm_pb1_0',
    'sm_pb1_1',
    'sm_pb1_2',
    'sm_pb1_3',
    'sm_inv1_0',
    'sm_inv1_1',
    'sm_inv2_0',
    'sm_inv2_1',
  ]),
  syntheticRefDocIds: new Set([
    'pb_sample_1',
    'inv_sample_1',
    'inv_sample_2',
    'qt_sample_1',
    'pay_sample_in_1',
    'pay_sample_out_1',
    'exp_sample_1',
    'exp_sample_2',
  ]),
  auditLogs: new Set(['bal_seed_1']),
} as const;

function isSyntheticVisitOrSale(record: { id: string; routeId?: string; shopId?: string; salesmanUid?: string }): boolean {
  return (
    record.routeId === 'route_blr_beat_1' &&
    record.shopId === 'shop_blr_whitefield' &&
    record.salesmanUid === 'preview-salesman-1' &&
    record.id.endsWith('_route_blr_beat_1_shop_blr_whitefield')
  );
}

function isSyntheticMovement(record: { id: string; refDocId?: string }): boolean {
  return (
    KNOWN_SYNTHETIC_IDS.stockMovements.has(record.id) ||
    (!!record.refDocId && KNOWN_SYNTHETIC_IDS.syntheticRefDocIds.has(record.refDocId))
  );
}

function isSyntheticJournal(record: { id: string; refDocId?: string }): boolean {
  return !!record.refDocId && KNOWN_SYNTHETIC_IDS.syntheticRefDocIds.has(record.refDocId);
}

export interface CollectionCleanupSummary {
  collection: string;
  preCount: number;
  removedSyntheticCount: number;
  preservedCount: number;
  postCount: number;
  preChecksum: string;
  postChecksum: string;
  removedIds: string[];
}

export interface RecoverySnapshot {
  snapshotId: string;
  createdAtIso: string;
  scope: 'local_preview_only';
  productionTouched: false;
  fieldData: FieldOperationalData;
  businessData: BusinessDataset;
  checksums: Record<string, string>;
}

export interface CleanupManifest {
  manifestId: string;
  snapshotId: string;
  executedAtIso: string;
  scope: 'local_preview_only';
  productionTouched: false;
  storageKeysPreserved: true;
  totalPreRecords: number;
  totalRemovedSynthetic: number;
  totalPreservedUserRecords: number;
  totalPostRecords: number;
  collections: CollectionCleanupSummary[];
}

export interface SafeCleanupResult {
  snapshot: RecoverySnapshot;
  manifest: CleanupManifest;
  cleanedField: FieldOperationalData;
  cleanedBusiness: BusinessDataset;
}

function partitionByPredicate<T extends { id: string }>(
  collectionName: string,
  records: T[],
  isSynthetic: (record: T) => boolean,
): { kept: T[]; summary: CollectionCleanupSummary } {
  const preChecksum = computePayloadHash(records);
  const kept: T[] = [];
  const removedIds: string[] = [];

  for (const r of records) {
    if (isSynthetic(r)) {
      removedIds.push(r.id);
    } else {
      kept.push(r);
    }
  }

  const postChecksum = computePayloadHash(kept);
  return {
    kept,
    summary: {
      collection: collectionName,
      preCount: records.length,
      removedSyntheticCount: removedIds.length,
      preservedCount: kept.length,
      postCount: kept.length,
      preChecksum,
      postChecksum,
      removedIds,
    },
  };
}

function partitionByKnownSynthetic<T extends { id: string }>(
  collectionName: string,
  records: T[],
  syntheticSet: ReadonlySet<string>,
): { kept: T[]; summary: CollectionCleanupSummary } {
  return partitionByPredicate(collectionName, records, (r) => syntheticSet.has(r.id));
}

/**
 * Inspects records without modifying them to tell whether any known synthetic IDs exist.
 */
export function countSyntheticRecords(
  fieldData: FieldOperationalData,
  businessData: BusinessDataset,
): { fieldSynthetic: number; businessSynthetic: number; totalSynthetic: number } {
  const fieldSynthetic =
    fieldData.shops.filter((x) => KNOWN_SYNTHETIC_IDS.shops.has(x.id)).length +
    fieldData.routes.filter((x) => KNOWN_SYNTHETIC_IDS.routes.has(x.id)).length +
    fieldData.visits.filter((x) => isSyntheticVisitOrSale(x)).length +
    fieldData.sales.filter((x) => isSyntheticVisitOrSale(x)).length +
    fieldData.shopLogs.filter((x) => KNOWN_SYNTHETIC_IDS.shopLogs.has(x.id)).length +
    fieldData.saleLogs.filter((x) => KNOWN_SYNTHETIC_IDS.saleLogs.has(x.id)).length;

  const businessSynthetic =
    businessData.parties.filter((x) => KNOWN_SYNTHETIC_IDS.parties.has(x.id)).length +
    businessData.items.filter((x) => KNOWN_SYNTHETIC_IDS.items.has(x.id)).length +
    businessData.warehouses.filter((x) => KNOWN_SYNTHETIC_IDS.warehouses.has(x.id)).length +
    businessData.salesDocs.filter((x) => KNOWN_SYNTHETIC_IDS.salesDocs.has(x.id)).length +
    businessData.purchaseDocs.filter((x) => KNOWN_SYNTHETIC_IDS.purchaseDocs.has(x.id)).length +
    businessData.payments.filter((x) => KNOWN_SYNTHETIC_IDS.payments.has(x.id)).length +
    businessData.expenses.filter((x) => KNOWN_SYNTHETIC_IDS.expenses.has(x.id)).length +
    businessData.stockMovements.filter((x) => isSyntheticMovement(x)).length +
    businessData.journals.filter((x) => isSyntheticJournal(x)).length +
    businessData.auditLogs.filter((x) => KNOWN_SYNTHETIC_IDS.auditLogs.has(x.id)).length;

  return {
    fieldSynthetic,
    businessSynthetic,
    totalSynthetic: fieldSynthetic + businessSynthetic,
  };
}

/**
 * Generates a full recoverable snapshot, removes ONLY verified synthetic sample records,
 * preserves ALL user-created and uncertain records, and returns deterministic before/after checksums.
 */
export function runSafeSampleDataCleanup(
  fieldData: FieldOperationalData,
  businessData: BusinessDataset,
  nowMs: number = Date.now(),
): SafeCleanupResult {
  const iso = new Date(nowMs).toISOString();
  const snapshotId = `snap_cleanup_${nowMs}`;
  const manifestId = `manifest_cleanup_${nowMs}`;

  // Partition Field operational data
  const shopsRes = partitionByKnownSynthetic('shops', fieldData.shops, KNOWN_SYNTHETIC_IDS.shops);
  const routesRes = partitionByKnownSynthetic('routes', fieldData.routes, KNOWN_SYNTHETIC_IDS.routes);
  const visitsRes = partitionByPredicate('visits', fieldData.visits, isSyntheticVisitOrSale);
  const salesRes = partitionByPredicate('saleEntries', fieldData.sales, isSyntheticVisitOrSale);
  const shopLogsRes = partitionByKnownSynthetic('shopChangeLogs', fieldData.shopLogs, KNOWN_SYNTHETIC_IDS.shopLogs);
  const saleLogsRes = partitionByKnownSynthetic('saleChangeLogs', fieldData.saleLogs, KNOWN_SYNTHETIC_IDS.saleLogs);

  // Partition Business Suite data
  const partiesRes = partitionByKnownSynthetic('parties', businessData.parties, KNOWN_SYNTHETIC_IDS.parties);
  const itemsRes = partitionByKnownSynthetic('items', businessData.items, KNOWN_SYNTHETIC_IDS.items);
  const warehousesRes = partitionByKnownSynthetic('warehouses', businessData.warehouses, KNOWN_SYNTHETIC_IDS.warehouses);
  const salesDocsRes = partitionByKnownSynthetic('salesDocuments', businessData.salesDocs, KNOWN_SYNTHETIC_IDS.salesDocs);
  const purchaseDocsRes = partitionByKnownSynthetic('purchaseDocuments', businessData.purchaseDocs, KNOWN_SYNTHETIC_IDS.purchaseDocs);
  const paymentsRes = partitionByKnownSynthetic('payments', businessData.payments, KNOWN_SYNTHETIC_IDS.payments);
  const expensesRes = partitionByKnownSynthetic('expenses', businessData.expenses, KNOWN_SYNTHETIC_IDS.expenses);
  const transfersRes = partitionByKnownSynthetic('cashBankTransfers', businessData.transfers, KNOWN_SYNTHETIC_IDS.cashTransfers);
  const movementsRes = partitionByPredicate('stockMovements', businessData.stockMovements, isSyntheticMovement);
  const journalsRes = partitionByPredicate('journalEntries', businessData.journals, isSyntheticJournal);
  // Preserve document sequences if any non-synthetic documents remain, otherwise clear seed-only sequences
  const hasAnyRealDocs =
    salesDocsRes.kept.length > 0 ||
    purchaseDocsRes.kept.length > 0 ||
    paymentsRes.kept.length > 0 ||
    expensesRes.kept.length > 0 ||
    journalsRes.kept.length > 0;
  const sequencesRes = partitionByPredicate(
    'documentSequences',
    businessData.sequences,
    () => !hasAnyRealDocs,
  );
  const auditLogsRes = partitionByKnownSynthetic('businessAuditLogs', businessData.auditLogs, KNOWN_SYNTHETIC_IDS.auditLogs);

  // Clean synthetic settings only if they match the exact demo placeholder GSTIN/legalName
  const isSyntheticSettings =
    businessData.settings.gstin === '29AABCK1234F1Z5' &&
    businessData.settings.legalName === 'Karavali Field Distribution Pvt. Ltd.';
  const cleanedSettings = isSyntheticSettings
    ? { ...DEFAULT_EMPTY_BUSINESS_SETTINGS, updatedAtMs: nowMs }
    : businessData.settings;

  // Clean synthetic opening balances on starter accounts ONLY if synthetic demo settings matched
  const cleanedAccounts = businessData.accounts.map((acc) => {
    const isSyntheticOpening =
      (acc.id === 'acc_cash' && acc.openingDebitPaise === 2500000) ||
      (acc.id === 'acc_bank' && acc.openingDebitPaise === 15000000) ||
      (acc.id === 'acc_capital' && acc.openingCreditPaise === 17500000);
    if (isSyntheticOpening && isSyntheticSettings) {
      return { ...acc, openingDebitPaise: 0, openingCreditPaise: 0 };
    }
    return acc;
  });

  // Ensure Main Warehouse and Quarantine Warehouse exist structurally
  const keptWarehouses = [...warehousesRes.kept];
  if (!keptWarehouses.some((w) => w.id === 'wh_main' || w.kind === 'main')) {
    keptWarehouses.unshift({
      id: 'wh_main',
      name: 'Main Warehouse',
      code: 'MAIN',
      address: '',
      isDefault: true,
      kind: 'main',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  } else {
    for (let i = 0; i < keptWarehouses.length; i++) {
      if (keptWarehouses[i].id === 'wh_main') {
        keptWarehouses[i] = {
          ...keptWarehouses[i],
          kind: keptWarehouses[i].kind || 'main',
          name: isSyntheticSettings && keptWarehouses[i].name === 'Indiranagar Main Godown' ? 'Main Warehouse' : keptWarehouses[i].name,
          code: isSyntheticSettings && keptWarehouses[i].code === 'IND-01' ? 'MAIN' : keptWarehouses[i].code,
          address: isSyntheticSettings && keptWarehouses[i].address.includes('Indiranagar') ? '' : keptWarehouses[i].address,
        };
      }
    }
  }
  if (!keptWarehouses.some((w) => w.kind === 'quarantine')) {
    keptWarehouses.push({
      id: 'wh_quarantine',
      name: 'Quarantine / Damaged Stock',
      code: 'QRN',
      address: '',
      isDefault: false,
      kind: 'quarantine',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    });
  }

  // Clean synthetic CashBank opening balances only if demo settings matched
  const cleanedCashBank = businessData.cashBankAccounts.map((cb) => {
    if (
      isSyntheticSettings &&
      ((cb.id === 'cb_cash' && cb.openingBalancePaise === 2500000) ||
        (cb.id === 'cb_bank' && cb.openingBalancePaise === 15000000))
    ) {
      return {
        ...cb,
        openingBalancePaise: 0,
        name: cb.id === 'cb_cash' ? 'Cash Drawer' : 'Primary Bank Account',
        accountNumberMasked: '',
        ifsc: '',
      };
    }
    if (isSyntheticSettings && cb.id === 'cb_upi' && cb.accountNumberMasked === 'karavalifield@hdfcbank') {
      return { ...cb, name: 'Business UPI', accountNumberMasked: '' };
    }
    return cb;
  });

  const collections: CollectionCleanupSummary[] = [
    shopsRes.summary,
    routesRes.summary,
    visitsRes.summary,
    salesRes.summary,
    shopLogsRes.summary,
    saleLogsRes.summary,
    partiesRes.summary,
    itemsRes.summary,
    warehousesRes.summary,
    salesDocsRes.summary,
    purchaseDocsRes.summary,
    paymentsRes.summary,
    expensesRes.summary,
    transfersRes.summary,
    movementsRes.summary,
    journalsRes.summary,
    sequencesRes.summary,
    auditLogsRes.summary,
  ];

  const checksums: Record<string, string> = {};
  for (const c of collections) {
    checksums[c.collection] = c.preChecksum;
  }

  const snapshot: RecoverySnapshot = {
    snapshotId,
    createdAtIso: iso,
    scope: 'local_preview_only',
    productionTouched: false,
    fieldData,
    businessData,
    checksums,
  };

  const manifest: CleanupManifest = {
    manifestId,
    snapshotId,
    executedAtIso: iso,
    scope: 'local_preview_only',
    productionTouched: false,
    storageKeysPreserved: true,
    totalPreRecords: collections.reduce((a, c) => a + c.preCount, 0),
    totalRemovedSynthetic: collections.reduce((a, c) => a + c.removedSyntheticCount, 0),
    totalPreservedUserRecords: collections.reduce((a, c) => a + c.preservedCount, 0),
    totalPostRecords: collections.reduce((a, c) => a + c.postCount, 0),
    collections,
  };

  return {
    snapshot,
    manifest,
    cleanedField: {
      shops: shopsRes.kept,
      routes: routesRes.kept,
      visits: visitsRes.kept,
      sales: salesRes.kept,
      shopLogs: shopLogsRes.kept,
      saleLogs: saleLogsRes.kept,
    },
    cleanedBusiness: {
      settings: cleanedSettings,
      parties: partiesRes.kept,
      items: itemsRes.kept,
      warehouses: keptWarehouses,
      salesDocs: salesDocsRes.kept,
      purchaseDocs: purchaseDocsRes.kept,
      payments: paymentsRes.kept,
      expenses: expensesRes.kept,
      cashBankAccounts: cleanedCashBank,
      transfers: transfersRes.kept,
      stockMovements: movementsRes.kept,
      accounts: cleanedAccounts,
      journals: journalsRes.kept,
      sequences: sequencesRes.kept,
      auditLogs: auditLogsRes.kept,
    },
  };
}
