import test from 'node:test';
import assert from 'node:assert/strict';
import { createSampleBusinessDataset } from '../data/sampleBusinessData';
import { runBusinessMigrationDryRun, verifyMigrationManifestIntegrity } from './businessMigration';
import { makeStockBalanceId } from './businessTransactions';

test('Phase 5.1 migration dry-run passes cleanly on seeded dataset without mutating source', () => {
  const ds = createSampleBusinessDataset();
  const snapshot = JSON.stringify(ds);

  const report = runBusinessMigrationDryRun(ds, { targetEnv: 'dry_run' });
  assert.equal(report.valid, true, `Unexpected issues: ${JSON.stringify(report.issues)}`);
  assert.equal(report.errorCount, 0);
  assert.equal(report.trialBalanceBalanced, true);
  assert.equal(report.balanceSheetBalanced, true);
  assert.equal(report.stockReconciled, true);
  assert.equal(report.manifest.readyForControlledImport, true);
  assert.equal(report.collections.length, 16);
  assert.equal(Object.keys(report.manifest.collectionChecksums).length, 16);
  assert.ok(report.manifest.contentChecksum.length === 16);

  // Source dataset completely untouched
  assert.equal(JSON.stringify(ds), snapshot);
});

test('Phase 5.1 migration dry-run detects duplicate IDs, dangling refs, unbalanced journals, and stock mismatches', () => {
  const ds = createSampleBusinessDataset();
  // Duplicate party ID
  ds.parties.push({ ...ds.parties[0] });
  // Dangling warehouse ref on a sales doc
  ds.salesDocs[0] = { ...ds.salesDocs[0], warehouseId: 'wh_nonexistent' };
  // Non-integer paise amount on a payment
  ds.payments[0] = { ...ds.payments[0], amountPaise: 100.5 };
  // Unbalanced journal
  ds.journals[0] = { ...ds.journals[0], totalDebitPaise: ds.journals[0].totalDebitPaise + 100 };
  // Stock mismatch projection
  const firstMove = ds.stockMovements[0];
  const badStock = [
    {
      id: makeStockBalanceId(firstMove.itemId, firstMove.warehouseId),
      schemaVersion: 1,
      itemId: firstMove.itemId,
      warehouseId: firstMove.warehouseId,
      qtyOnHand: 99999,
      avgUnitCostPaise: 1000,
      totalValuePaise: 99999000,
      lastMovementId: '',
      updatedAtMs: Date.now(),
      updatedByUid: 'test',
    },
  ];

  const report = runBusinessMigrationDryRun(ds, {
    targetEnv: 'emulator',
    existingStockBalances: badStock,
  });
  assert.equal(report.valid, false);
  assert.equal(report.manifest.readyForControlledImport, false);
  const codes = new Set(report.issues.map((i) => i.code));
  assert.ok(codes.has('duplicate_id'));
  assert.ok(codes.has('dangling_warehouse_ref'));
  assert.ok(codes.has('invalid_paise_amount'));
  assert.ok(codes.has('unbalanced_journal'));
  assert.ok(codes.has('stock_projection_mismatch'));
});

test('Phase 5.1 migration dry-run skips already-imported IDs on re-run without duplicates', () => {
  const ds = createSampleBusinessDataset();
  const first = runBusinessMigrationDryRun(ds, { targetEnv: 'emulator' });
  const rerun = runBusinessMigrationDryRun(ds, {
    targetEnv: 'emulator',
    existingTargetIds: first.manifest.importedIds,
  });
  assert.equal(rerun.valid, true);
  assert.ok(rerun.collections.every((c) => c.pendingImportCount === 0));
});

test('Phase 5.2 adversarial migration checks catch schema, sequence, required fields, balance splits, and accounting drift', () => {
  const ds = createSampleBusinessDataset();
  // Unsupported schemaVersion
  (ds.parties[0] as unknown as Record<string, unknown>).schemaVersion = 99;
  // Missing required fields
  ds.items[0] = { ...ds.items[0], name: '  ' };
  ds.warehouses[0] = { ...ds.warehouses[0], name: '' };
  ds.salesDocs[0] = { ...ds.salesDocs[0], docDate: '', lines: [] };
  ds.purchaseDocs[0] = { ...ds.purchaseDocs[0], docDate: '', lines: [] };
  ds.stockMovements[0] = { ...ds.stockMovements[0], movementDate: '', itemId: 'item_missing', warehouseId: 'wh_missing' };
  ds.journals[0] = { ...ds.journals[0], entryDate: '' };
  // Dangling party ref + negative grandTotalPaise + balance split mismatch
  ds.salesDocs[1] = {
    ...ds.salesDocs[1],
    partyId: 'party_ghost',
    grandTotalPaise: -500,
    paidPaise: 100,
    balancePaise: 100,
  };
  // Dangling item ref warning on sales line
  if (ds.salesDocs.length > 2 && ds.salesDocs[2].lines.length > 0) {
    ds.salesDocs[2] = {
      ...ds.salesDocs[2],
      lines: [{ ...ds.salesDocs[2].lines[0], itemId: 'item_ghost_warn' }],
    };
  }
  // Zero payment + split mismatch
  ds.payments[0] = {
    ...ds.payments[0],
    partyId: 'party_ghost',
    paymentDate: '',
    amountPaise: 0,
    allocatedPaise: 500,
    unallocatedAdvancePaise: 500,
  };
  // Invalid document sequence
  ds.sequences[0] = { ...ds.sequences[0], lastNumber: 0, prefix: '' };
  // Invalid opening balance on account (triggers invalid_paise_amount, TB mismatch, BS mismatch)
  ds.accounts[0] = { ...ds.accounts[0], openingDebitPaise: 100.25 };
  // Dangling account ref on journal line
  ds.journals[0] = {
    ...ds.journals[0],
    lines: [{ ...ds.journals[0].lines[0], accountId: 'acc_missing' }, ...ds.journals[0].lines.slice(1)],
  };

  const report = runBusinessMigrationDryRun(ds, { targetEnv: 'dry_run' });
  assert.equal(report.valid, false);
  const codes = new Set(report.issues.map((i) => i.code));
  for (const expected of [
    'unsupported_schema_version',
    'missing_required_field',
    'dangling_party_ref',
    'dangling_item_ref',
    'dangling_warehouse_ref',
    'dangling_account_ref',
    'invalid_paise_amount',
    'doc_balance_mismatch',
    'payment_split_mismatch',
    'invalid_sequence',
    'trial_balance_mismatch',
    'balance_sheet_mismatch',
  ]) {
    assert.ok(codes.has(expected), `Expected issue code "${expected}", got: ${Array.from(codes).join(', ')}`);
  }
});

test('Phase 5.2 manifest checksums are deterministic and catch tampering or payload drift on reused IDs', () => {
  const ds1 = createSampleBusinessDataset();
  const ds2 = structuredClone(ds1);
  // Reverse order of parties array to confirm order-independent collection checksum
  ds2.parties.reverse();

  const r1 = runBusinessMigrationDryRun(ds1, { targetEnv: 'dry_run', nowMs: 1_766_900_000_000 });
  const r2 = runBusinessMigrationDryRun(ds2, { targetEnv: 'dry_run', nowMs: 1_766_900_999_999 });
  assert.equal(r1.manifest.contentChecksum, r2.manifest.contentChecksum);
  assert.equal(verifyMigrationManifestIntegrity(ds1, r1.manifest).valid, true);

  // Tamper with manifest checksum
  const tamperedManifest = {
    ...r1.manifest,
    checksums: { ...r1.manifest.checksums, trialBalanceDebitPaise: r1.manifest.checksums.trialBalanceDebitPaise + 1 },
  };
  const tamperCheck = verifyMigrationManifestIntegrity(ds1, tamperedManifest);
  assert.equal(tamperCheck.valid, false);
  assert.ok(tamperCheck.mismatches.some((m) => m.includes('trialBalanceDebitPaise')));

  // Payload drift on same document ID (reused ID with modified party name)
  const drifted = structuredClone(ds1);
  drifted.parties[0] = { ...drifted.parties[0], name: 'Modified Party Name' };
  const driftCheck = verifyMigrationManifestIntegrity(drifted, r1.manifest);
  assert.equal(driftCheck.valid, false);
  assert.ok(driftCheck.mismatches.some((m) => m.includes('contentChecksum')));
  assert.ok(driftCheck.mismatches.some((m) => m.includes('parties')));
});

