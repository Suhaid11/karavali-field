/**
 * Fail-closed synthetic Firestore Emulator backup & restore drill (Phase 5.3).
 *
 * Exports all 18 Business collections from the local Emulator (`demo-karavali-feild`),
 * writes a timestamped JSON snapshot to a temp directory, clears the Emulator,
 * restores every document with preserved IDs, and asserts exact parity for:
 *   - document counts & IDs
 *   - monetary totals
 *   - Trial Balance & Balance Sheet balance + totals
 *   - Stock ledger reconciliation
 *   - documentSequences & idempotencyKeys
 *   - verifyMigrationManifestIntegrity()
 *
 * Never targets production Firestore or `kinetic-surface-v4flp`.
 * Run via:
 *   npm run drill:emulator:backup
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deleteApp, initializeApp } from 'firebase/app';
import { collection, connectFirestoreEmulator, doc, getDocs, getFirestore, setDoc } from 'firebase/firestore';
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

const ALL_18_BUSINESS_COLLECTIONS = [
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

async function dumpAll(db) {
  const snapshot = {};
  for (const colName of ALL_18_BUSINESS_COLLECTIONS) {
    const snap = await getDocs(collection(db, colName));
    snapshot[colName] = {};
    for (const d of snap.docs) {
      snapshot[colName][d.id] = d.data();
    }
  }
  return snapshot;
}

function summarize(snapshot) {
  const counts = {};
  const ids = {};
  for (const colName of ALL_18_BUSINESS_COLLECTIONS) {
    const entries = Object.keys(snapshot[colName] ?? {}).sort();
    counts[colName] = entries.length;
    ids[colName] = entries;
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
  const accounts = Object.values(snapshot.accounts ?? {});
  const journals = Object.values(snapshot.journalEntries ?? {});
  const moves = Object.values(snapshot.stockMovements ?? {});
  const balances = Object.values(snapshot.stockBalances ?? {});
  const tb = computeTrialBalance(accounts, journals);
  const bs = computeBalanceSheet(accounts, journals);
  const stock = reconcileStockBalancesFromLedger(moves, balances);
  return { counts, ids, salesTotalPaise, purchaseTotalPaise, paymentTotalPaise, tb, bs, stock };
}

const PHASE_1_4_COLLECTIONS = [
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

const ALL_28_COLLECTIONS = [...PHASE_1_4_COLLECTIONS, ...ALL_18_BUSINESS_COLLECTIONS];

async function assertEmulatorDatabaseEmpty(db) {
  const nonEmpty = [];
  for (const colName of ALL_28_COLLECTIONS) {
    const snap = await getDocs(collection(db, colName));
    if (snap.size > 0) {
      nonEmpty.push(`${colName}(${snap.size})`);
    }
  }
  if (nonEmpty.length > 0) {
    throw new Error(
      `BLOCKED: Refusing to run backup/restore drill on non-empty Emulator database. Found unexpected docs in: ${nonEmpty.join(', ')}. Use a fresh isolated Emulator instance.`,
    );
  }
}

async function main() {
  const emu = await assertEmulatorSafe();
  const clearUrl = `http://${emu.host}/emulator/v1/projects/${emu.projectId}/databases/(default)/documents`;
  const app = initializeApp(
    {
      apiKey: 'demo-emulator-api-key',
      authDomain: `${emu.projectId}.firebaseapp.com`,
      projectId: emu.projectId,
    },
    `emu-backup-drill-${Date.now()}`,
  );
  const db = getFirestore(app);
  connectFirestoreEmulator(db, emu.hostname, emu.port);

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'karavali-emu-backup-'));
  try {
    // 1. Fail-closed pre-wipe check across all 28 collections (never blindly wipe unknown state)
    await assertEmulatorDatabaseEmpty(db);
    const ds = createSampleBusinessDataset();
    const dryRun = runBusinessMigrationDryRun(ds, { targetEnv: 'emulator' });
    assert.equal(dryRun.valid, true, 'Synthetic seed dry-run must be valid');

    const baseMeta = { schemaVersion: BUSINESS_SCHEMA_VERSION, createdByUid: 'drill', updatedByUid: 'drill' };
    await setDoc(doc(db, 'businessSettings', ds.settings.id), { ...ds.settings, ...baseMeta });
    const colRows = [
      ['parties', ds.parties],
      ['items', ds.items],
      ['warehouses', ds.warehouses],
      ['salesDocuments', ds.salesDocs],
      ['purchaseDocuments', ds.purchaseDocs],
      ['payments', ds.payments],
      ['expenses', ds.expenses],
      ['cashBankAccounts', ds.cashBankAccounts],
      ['cashBankTransfers', ds.transfers],
      ['stockMovements', ds.stockMovements],
      ['accounts', ds.accounts],
      ['journalEntries', ds.journals],
      ['documentSequences', ds.sequences],
      ['businessAuditLogs', ds.auditLogs],
    ];
    for (const [colName, rows] of colRows) {
      for (const r of rows) {
        await setDoc(doc(db, colName, r.id), { ...r, ...baseMeta });
      }
    }
    for (const pos of computeStockPositions(ds.stockMovements)) {
      const balId = makeStockBalanceId(pos.itemId, pos.warehouseId);
      await setDoc(doc(db, 'stockBalances', balId), {
        id: balId,
        ...baseMeta,
        itemId: pos.itemId,
        warehouseId: pos.warehouseId,
        qtyOnHand: pos.qtyOnHand,
        avgUnitCostPaise: pos.avgUnitCostPaise,
        totalValuePaise: pos.totalValuePaise,
        lastMovementId: '',
        updatedAtMs: Date.now(),
      });
    }
    await setDoc(doc(db, 'idempotencyKeys', 'idem-drill-001'), {
      id: 'idem-drill-001',
      ...baseMeta,
      payloadHash: 'synthetic-hash-001',
      resultDocId: ds.salesDocs[0]?.id ?? 'doc-1',
    });
    await setDoc(doc(db, 'migrationManifests', dryRun.manifest.manifestId), dryRun.manifest);

    // 2. Export backup to temp JSON file
    const beforeDump = await dumpAll(db);
    const before = summarize(beforeDump);
    const backupFile = path.join(tmpDir, `backup-${emu.projectId}.json`);
    await fs.writeFile(backupFile, JSON.stringify(beforeDump, null, 2), 'utf8');

    // 3. Wipe Emulator
    const delRes = await fetch(clearUrl, { method: 'DELETE' });
    assert.equal(delRes.ok, true, 'Emulator wipe must succeed');
    const emptyDump = await dumpAll(db);
    const emptyCount = Object.values(emptyDump).reduce((s, m) => s + Object.keys(m).length, 0);
    assert.equal(emptyCount, 0, 'Emulator must be empty after wipe');

    // 4. Restore from JSON snapshot with preserved IDs
    const parsed = JSON.parse(await fs.readFile(backupFile, 'utf8'));
    for (const colName of ALL_18_BUSINESS_COLLECTIONS) {
      for (const [docId, payload] of Object.entries(parsed[colName] ?? {})) {
        await setDoc(doc(db, colName, docId), payload);
      }
    }

    // 5. Verify exact parity + accounting + stock + manifest integrity
    const afterDump = await dumpAll(db);
    const after = summarize(afterDump);

    assert.deepEqual(after.counts, before.counts, 'Collection counts mismatch after restore');
    assert.deepEqual(after.ids, before.ids, 'Document IDs mismatch after restore');
    assert.equal(after.salesTotalPaise, before.salesTotalPaise);
    assert.equal(after.purchaseTotalPaise, before.purchaseTotalPaise);
    assert.equal(after.paymentTotalPaise, before.paymentTotalPaise);
    assert.equal(after.tb.balanced, true);
    assert.equal(after.tb.totalDebitPaise, before.tb.totalDebitPaise);
    assert.equal(after.bs.balanced, true);
    assert.equal(after.bs.totalAssetsPaise, before.bs.totalAssetsPaise);
    assert.equal(after.stock.reconciled, true);

    const restoredManifest = Object.values(afterDump.migrationManifests)[0];
    const manifestCheck = verifyMigrationManifestIntegrity(ds, restoredManifest);
    assert.equal(manifestCheck.valid, true, `Manifest check failed: ${manifestCheck.mismatches.join('; ')}`);

    console.log(
      JSON.stringify(
        {
          status: 'BACKUP_RESTORE_DRILL_PASS',
          projectId: emu.projectId,
          collections: ALL_18_BUSINESS_COLLECTIONS.length,
          totalDocs: Object.values(after.counts).reduce((a, b) => a + b, 0),
          trialBalanceBalanced: after.tb.balanced,
          balanceSheetBalanced: after.bs.balanced,
          stockReconciled: after.stock.reconciled,
          manifestIntegrityValid: manifestCheck.valid,
        },
        null,
        2,
      ),
    );
  } finally {
    await deleteApp(app);
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
