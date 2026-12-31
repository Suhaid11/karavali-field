/**
 * Native Firestore Emulator export/import backup & restore drill (Phase 5.4).
 *
 * Covers ALL 28 collections:
 *   - 10 Phase 1–4.1 operational collections
 *   - 18 Phase 5.1–5.4 Business Suite collections
 *
 * Designed to run inside two separate `firebase emulators:exec` invocations:
 *   1. Seed & export:
 *      firebase emulators:exec --only firestore --project demo-karavali-feild \
 *        --export-on-exit <exportDir> \
 *        "EMO_PROJECT_ID=demo-karavali-feild npx tsx scripts/full-emulator-export-import-drill.mjs --phase=seed --expected=<expectedJson>"
 *   2. Fresh import & verify:
 *      firebase emulators:exec --only firestore --project demo-karavali-feild \
 *        --import <exportDir> \
 *        "EMO_PROJECT_ID=demo-karavali-feild npx tsx scripts/full-emulator-export-import-drill.mjs --phase=verify --expected=<expectedJson>"
 *
 * Safety invariants:
 *   - Calls assertEmulatorSafe() (local host + literal "Ok" Emulator signature + strictly `demo-karavali-feild`).
 *   - Seed phase aborts fail-closed if ANY of the 28 collections already contains documents.
 *   - Never targets `karavali-feild` or `kinetic-surface-v4flp`.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { assertEmulatorSafe } from './check-emulator-env.mjs';
import { createSampleBusinessDataset } from '../src/data/sampleBusinessData.ts';
import { computeBalanceSheet, computeTrialBalance } from '../src/utils/accounting.ts';
import {
  BUSINESS_SCHEMA_VERSION,
  makeStockBalanceId,
  reconcileStockBalancesFromLedger,
} from '../src/utils/businessTransactions.ts';
import { computeStockPositions } from '../src/utils/inventory.ts';
import {
  runBusinessMigrationDryRun,
  verifyMigrationManifestIntegrity,
} from '../src/utils/businessMigration.ts';

export const PHASE_1_4_COLLECTIONS = [
  'admins',
  'users',
  'shops',
  'shopPhotos',
  'shopChangeLogs',
  'routes',
  'visits',
  'activeVisits',
  'saleEntries',
  'saleChangeLogs',
];

export const ALL_18_BUSINESS_COLLECTIONS = [
  'businessSettings',
  'parties',
  'items',
  'warehouses',
  'salesDocuments',
  'purchaseDocuments',
  'payments',
  'expenses',
  'cashBankAccounts',
  'cashBankTransfers',
  'stockMovements',
  'stockBalances',
  'accounts',
  'journalEntries',
  'documentSequences',
  'idempotencyKeys',
  'businessAuditLogs',
  'migrationManifests',
];

export const ALL_28_COLLECTIONS = [...PHASE_1_4_COLLECTIONS, ...ALL_18_BUSINESS_COLLECTIONS];

function parseArgs(argv) {
  const args = { phase: '', expected: '' };
  for (const raw of argv) {
    if (raw.startsWith('--phase=')) args.phase = raw.slice('--phase='.length).trim();
    else if (raw.startsWith('--expected=')) args.expected = raw.slice('--expected='.length).trim();
  }
  if (args.phase !== 'seed' && args.phase !== 'verify') {
    throw new Error('Usage: --phase=seed|verify --expected=<path-to-expected.json>');
  }
  if (!args.expected) {
    throw new Error('Missing required --expected=<path-to-expected.json> argument.');
  }
  return args;
}

function buildSyntheticPhase14Fixtures() {
  const nowMs = 1767000000000;
  return {
    admins: [{ id: 'syn-admin-1', uid: 'syn-admin-1', email: 'admin@example.test', displayName: 'Synthetic Admin', role: 'admin', active: true }],
    users: [{ id: 'syn-sales-1', uid: 'syn-sales-1', email: 'sales@example.test', displayName: 'Synthetic Salesman', role: 'salesman', active: true }],
    shops: [{ id: 'syn-shop-1', name: 'Synthetic Kirana', area: 'Indiranagar', lat: 12.9716, lng: 77.6412, createdByUid: 'syn-admin-1', createdAtMs: nowMs }],
    shopPhotos: [{ id: 'syn-photo-1', shopId: 'syn-shop-1', mimeType: 'image/jpeg', sizeBytes: 1024, uploadedByUid: 'syn-sales-1', createdAtMs: nowMs }],
    shopChangeLogs: [{ id: 'syn-scl-1', shopId: 'syn-shop-1', action: 'create', actorUid: 'syn-admin-1', createdAtMs: nowMs }],
    routes: [{ id: 'syn-route-1', name: 'Indiranagar Beat', routeDate: '2026-12-29', salesmanUid: 'syn-sales-1', shopIds: ['syn-shop-1'], createdAtMs: nowMs }],
    visits: [{ id: 'syn-visit-1', routeId: 'syn-route-1', shopId: 'syn-shop-1', salesmanUid: 'syn-sales-1', routeDate: '2026-12-29', status: 'completed', createdAtMs: nowMs }],
    activeVisits: [{ id: 'syn-sales-1', visitId: 'syn-visit-1', shopId: 'syn-shop-1', salesmanUid: 'syn-sales-1', startedAtMs: nowMs }],
    saleEntries: [{ id: 'syn-sale-1', visitId: 'syn-visit-1', shopId: 'syn-shop-1', salesmanUid: 'syn-sales-1', routeDate: '2026-12-29', product: 'Synthetic Oil 1L', quantity: 5, saleAmount: 750, createdAtMs: nowMs }],
    saleChangeLogs: [{ id: 'syn-sale-log-1', saleEntryId: 'syn-sale-1', action: 'create', actorUid: 'syn-sales-1', createdAtMs: nowMs }],
  };
}

async function dumpAll28(db) {
  const snapshot = {};
  for (const colName of ALL_28_COLLECTIONS) {
    const snap = await db.collection(colName).get();
    snapshot[colName] = {};
    for (const d of snap.docs) {
      snapshot[colName][d.id] = d.data();
    }
  }
  return snapshot;
}

function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function summarize28(snapshot) {
  const counts = {};
  const ids = {};
  const checksums = {};
  for (const colName of ALL_28_COLLECTIONS) {
    const sorted = Object.keys(snapshot[colName] ?? {}).sort();
    counts[colName] = sorted.length;
    ids[colName] = sorted;
    const h = crypto.createHash('sha256');
    for (const id of sorted) {
      h.update(id);
      h.update(':');
      h.update(canonicalJson(snapshot[colName][id]));
      h.update('\n');
    }
    checksums[colName] = h.digest('hex').slice(0, 16);
  }
  const salesTotalPaise = Object.values(snapshot.salesDocuments ?? {}).reduce(
    (s, d) => s + (Number(d.grandTotalPaise) || 0),
    0,
  );
  const purchaseTotalPaise = Object.values(snapshot.purchaseDocuments ?? {}).reduce(
    (s, d) => s + (Number(d.grandTotalPaise) || 0),
    0,
  );
  const paymentTotalPaise = Object.values(snapshot.payments ?? {}).reduce(
    (s, d) => s + (Number(d.amountPaise) || 0),
    0,
  );
  const fieldSaleTotalRupees = Object.values(snapshot.saleEntries ?? {}).reduce(
    (s, d) => s + (Number(d.saleAmount) || 0),
    0,
  );
  const accounts = Object.values(snapshot.accounts ?? {});
  const journals = Object.values(snapshot.journalEntries ?? {});
  const moves = Object.values(snapshot.stockMovements ?? {});
  const balances = Object.values(snapshot.stockBalances ?? {});
  const tb = computeTrialBalance(accounts, journals);
  const bs = computeBalanceSheet(accounts, journals);
  const stock = reconcileStockBalancesFromLedger(moves, balances);
  return {
    counts,
    ids,
    checksums,
    salesTotalPaise,
    purchaseTotalPaise,
    paymentTotalPaise,
    fieldSaleTotalRupees,
    trialBalanceBalanced: tb.balanced,
    trialBalanceDebitPaise: tb.totalDebitPaise,
    trialBalanceCreditPaise: tb.totalCreditPaise,
    balanceSheetBalanced: bs.balanced,
    balanceSheetAssetsPaise: bs.totalAssetsPaise,
    stockReconciled: stock.reconciled,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const emu = await assertEmulatorSafe();
  const app = initializeApp(
    { projectId: emu.projectId },
    `emu-native-drill-${args.phase}-${Date.now()}`,
  );
  const db = getFirestore(app);
  db.settings({ ignoreUndefinedProperties: true });

  try {
    const ds = createSampleBusinessDataset();

    if (args.phase === 'seed') {
      const existing = await dumpAll28(db);
      const nonEmpty = ALL_28_COLLECTIONS.filter((c) => Object.keys(existing[c]).length > 0);
      if (nonEmpty.length > 0) {
        throw new Error(
          `BLOCKED: Native drill seed requires an empty Emulator across all 28 collections. Non-empty: ${nonEmpty.join(', ')}`,
        );
      }

      // 1. Seed 10 Phase 1–4.1 synthetic collections
      const phase14 = buildSyntheticPhase14Fixtures();
      for (const colName of PHASE_1_4_COLLECTIONS) {
        for (const row of phase14[colName]) {
          await db.collection(colName).doc(row.id).set(row);
        }
      }

      // 2. Seed 18 Business collections
      const dryRun = runBusinessMigrationDryRun(ds, { targetEnv: 'emulator' });
      assert.equal(dryRun.valid, true, 'Business synthetic dry-run must be valid');
      const baseMeta = { schemaVersion: BUSINESS_SCHEMA_VERSION, createdByUid: 'native-drill', updatedByUid: 'native-drill' };
      await db.collection('businessSettings').doc(ds.settings.id).set({ ...ds.settings, ...baseMeta });
      const bizPairs = [
        ['parties', ds.parties],
        ['items', ds.items],
        ['warehouses', ds.warehouses],
        ['salesDocuments', ds.salesDocs],
        ['purchaseDocuments', ds.purchaseDocs],
        ['payments', ds.payments],
        ['expenses', ds.expenses],
        ['cashBankAccounts', ds.cashBankAccounts],
        [
          'cashBankTransfers',
          ds.transfers.length > 0
            ? ds.transfers
            : [
                {
                  id: 'trf-native-drill-001',
                  transferNumber: 'TRF-2026-001',
                  transferDate: '2026-12-29',
                  fromAccountId: ds.cashBankAccounts[0]?.id ?? 'acc_cash',
                  toAccountId: ds.cashBankAccounts[1]?.id ?? 'acc_bank',
                  amountPaise: 50000,
                  reference: 'DRILL-CONTRA',
                  notes: 'Synthetic contra transfer for 28-collection export/import parity',
                  status: 'posted',
                  createdAtMs: 1767000000000,
                },
              ],
        ],
        ['stockMovements', ds.stockMovements],
        ['accounts', ds.accounts],
        ['journalEntries', ds.journals],
        ['documentSequences', ds.sequences],
        ['businessAuditLogs', ds.auditLogs],
      ];
      for (const [colName, rows] of bizPairs) {
        for (const r of rows) {
          await db.collection(colName).doc(r.id).set({ ...r, ...baseMeta });
        }
      }
      for (const pos of computeStockPositions(ds.stockMovements)) {
        const balId = makeStockBalanceId(pos.itemId, pos.warehouseId);
        await db.collection('stockBalances').doc(balId).set({
          id: balId,
          ...baseMeta,
          itemId: pos.itemId,
          warehouseId: pos.warehouseId,
          qtyOnHand: pos.qtyOnHand,
          avgUnitCostPaise: pos.avgUnitCostPaise,
          totalValuePaise: pos.totalValuePaise,
          lastMovementId: '',
          updatedAtMs: 1767000000000,
        });
      }
      await db.collection('idempotencyKeys').doc('idem-native-drill-001').set({
        id: 'idem-native-drill-001',
        ...baseMeta,
        payloadHash: 'native-drill-hash-001',
        resultDocId: ds.salesDocs[0]?.id ?? 'doc-1',
      });
      await db.collection('migrationManifests').doc(dryRun.manifest.manifestId).set(dryRun.manifest);

      const seededDump = await dumpAll28(db);
      const summary = summarize28(seededDump);
      for (const colName of ALL_28_COLLECTIONS) {
        assert.ok(summary.counts[colName] >= 1, `Expected >=1 doc in ${colName} after seed`);
      }

      await fs.mkdir(path.dirname(path.resolve(args.expected)), { recursive: true });
      await fs.writeFile(
        path.resolve(args.expected),
        JSON.stringify({ ...summary, sourceDataset: ds }, null, 2),
        'utf8',
      );
      console.log(
        JSON.stringify(
          {
            status: 'NATIVE_DRILL_SEED_OK',
            projectId: emu.projectId,
            collections: ALL_28_COLLECTIONS.length,
            totalDocs: Object.values(summary.counts).reduce((a, b) => a + b, 0),
          },
          null,
          2,
        ),
      );
      return;
    }

    // Verify phase after fresh `--import`
    const expected = JSON.parse(await fs.readFile(path.resolve(args.expected), 'utf8'));
    const restoredDump = await dumpAll28(db);
    const actual = summarize28(restoredDump);

    assert.deepEqual(actual.counts, expected.counts, '28-collection doc counts mismatch after native import');
    assert.deepEqual(actual.ids, expected.ids, '28-collection doc IDs mismatch after native import');
    assert.deepEqual(actual.checksums, expected.checksums, '28-collection SHA-256 content checksum mismatch after native import');
    assert.equal(actual.salesTotalPaise, expected.salesTotalPaise);
    assert.equal(actual.purchaseTotalPaise, expected.purchaseTotalPaise);
    assert.equal(actual.paymentTotalPaise, expected.paymentTotalPaise);
    assert.equal(actual.fieldSaleTotalRupees, expected.fieldSaleTotalRupees);
    assert.equal(actual.trialBalanceBalanced, true);
    assert.equal(actual.trialBalanceDebitPaise, expected.trialBalanceDebitPaise);
    assert.equal(actual.trialBalanceCreditPaise, expected.trialBalanceCreditPaise);
    assert.equal(actual.balanceSheetBalanced, true);
    assert.equal(actual.balanceSheetAssetsPaise, expected.balanceSheetAssetsPaise);
    assert.equal(actual.stockReconciled, true);

    const restoredManifest = Object.values(restoredDump.migrationManifests)[0];
    const manifestCheck = verifyMigrationManifestIntegrity(expected.sourceDataset, restoredManifest);
    assert.equal(manifestCheck.valid, true, `Manifest check failed: ${manifestCheck.mismatches.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          status: 'NATIVE_EXPORT_IMPORT_DRILL_PASS',
          projectId: emu.projectId,
          collections: ALL_28_COLLECTIONS.length,
          phase14Collections: PHASE_1_4_COLLECTIONS.length,
          businessCollections: ALL_18_BUSINESS_COLLECTIONS.length,
          totalDocs: Object.values(actual.counts).reduce((a, b) => a + b, 0),
          trialBalanceBalanced: actual.trialBalanceBalanced,
          balanceSheetBalanced: actual.balanceSheetBalanced,
          stockReconciled: actual.stockReconciled,
          manifestIntegrityValid: manifestCheck.valid,
        },
        null,
        2,
      ),
    );
  } finally {
    await deleteApp(app);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
