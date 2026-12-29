import assert from 'node:assert/strict';
import test from 'node:test';
import { createSampleBusinessDataset } from '../data/sampleBusinessData.ts';
import {
  assertEmulatorCommitAllowed,
  BusinessLoadError,
  classifyFirestoreLoadError,
  CommitBypassBlockedError,
} from '../repositories/firestoreBusinessRepository.ts';
import {
  runBusinessMigrationDryRun,
  verifyMigrationManifestIntegrity,
} from './businessMigration.ts';
import { BIZ_KEYS } from './businessStore.ts';

const EMU_ENV = {
  mode: 'emulator' as const,
  projectId: 'demo-karavali-feild',
  emulatorHost: '127.0.0.1:8080',
};

test('classifyFirestoreLoadError maps permission-denied errors distinctly', () => {
  const err1 = classifyFirestoreLoadError({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }, EMU_ENV);
  assert.ok(err1 instanceof BusinessLoadError);
  assert.equal(err1.code, 'permission_denied');

  const err2 = classifyFirestoreLoadError(new Error('PERMISSION_DENIED: evaluation error'), EMU_ENV);
  assert.equal(err2.code, 'permission_denied');
});

test('classifyFirestoreLoadError maps unreachable/offline/CORS errors to emulator_unavailable', () => {
  const cases = [
    { code: 'unavailable', message: 'The service is currently unavailable.' },
    { code: 'deadline-exceeded', message: 'Deadline exceeded' },
    { code: 'failed-precondition', message: 'client is offline' },
    new Error('TypeError: Failed to fetch'),
    new Error('Access to fetch blocked by CORS policy'),
    new Error('Could not reach Cloud Firestore backend'),
    new Error('Request timed out'),
  ];
  for (const input of cases) {
    const out = classifyFirestoreLoadError(input, EMU_ENV);
    assert.equal(out.code, 'emulator_unavailable', `Expected emulator_unavailable for ${String((input as Error).message)}`);
  }
});

test('classifyFirestoreLoadError preserves emulator_empty BusinessLoadError and handles unknown errors', () => {
  const empty = new BusinessLoadError('emulator_empty', 'No businessSettings');
  assert.strictEqual(classifyFirestoreLoadError(empty, EMU_ENV), empty);

  const unk = classifyFirestoreLoadError(new Error('Unexpected parse error'), EMU_ENV);
  assert.equal(unk.code, 'unknown');
});

test('assertEmulatorCommitAllowed allows master data and draft sales/purchase edits', () => {
  const prev = createSampleBusinessDataset();
  const baseSales = prev.salesDocs[0];
  const basePurchase = prev.purchaseDocs[0];
  const draftSales = { ...baseSales, id: 'draft_inv_1', status: 'draft' as const, docNumber: '' };
  const draftPurchase = { ...basePurchase, id: 'draft_pb_1', status: 'draft' as const, docNumber: '' };

  const withDrafts = {
    ...prev,
    settings: { ...prev.settings, tradeName: 'Updated Trade Name' },
    parties: [{ ...prev.parties[0], id: 'party_new_1', name: 'New Kirana' }, ...prev.parties],
    items: [{ ...prev.items[0], id: 'item_new_1', name: 'New SKU' }, ...prev.items],
    warehouses: [{ ...prev.warehouses[0], id: 'wh_new_1', name: 'New Hub' }, ...prev.warehouses],
    cashBankAccounts: [{ ...prev.cashBankAccounts[0], id: 'cb_new_1', name: 'New Bank' }, ...prev.cashBankAccounts],
    accounts: [{ ...prev.accounts[0], id: 'acc_new_1', name: 'New Ledger' }, ...prev.accounts],
    salesDocs: [draftSales, ...prev.salesDocs],
    purchaseDocs: [draftPurchase, ...prev.purchaseDocs],
  };

  assert.doesNotThrow(() => assertEmulatorCommitAllowed(prev, withDrafts));

  const editedDrafts = {
    ...withDrafts,
    salesDocs: withDrafts.salesDocs.map((d) => (d.id === draftSales.id ? { ...d, notes: 'edited draft' } : d)),
    purchaseDocs: withDrafts.purchaseDocs.map((d) => (d.id === draftPurchase.id ? { ...d, notes: 'edited draft' } : d)),
  };
  assert.doesNotThrow(() => assertEmulatorCommitAllowed(withDrafts, editedDrafts));
});

test('assertEmulatorCommitAllowed blocks all 13 posting/ledger bypass attempts', () => {
  const prev = createSampleBusinessDataset();
  const draftSale = { ...prev.salesDocs[0], id: 'draft_s1', status: 'draft' as const, docNumber: '' };
  const postedSale = prev.salesDocs.find((d) => d.status === 'posted')!;
  const draftPurch = { ...prev.purchaseDocs[0], id: 'draft_p1', status: 'draft' as const, docNumber: '' };
  const postedPurch = prev.purchaseDocs.find((d) => d.status === 'posted')!;
  const withDrafts = {
    ...prev,
    salesDocs: [draftSale, ...prev.salesDocs],
    purchaseDocs: [draftPurch, ...prev.purchaseDocs],
  };

  const bypassCases: Array<{ label: string; col: string; base: typeof prev; next: typeof prev }> = [
    {
      label: 'create posted salesDocument',
      col: 'salesDocuments',
      base: prev,
      next: { ...prev, salesDocs: [{ ...postedSale, id: 'bypass_s_new' }, ...prev.salesDocs] },
    },
    {
      label: 'promote draft salesDocument to posted',
      col: 'salesDocuments',
      base: withDrafts,
      next: { ...withDrafts, salesDocs: withDrafts.salesDocs.map((d) => (d.id === draftSale.id ? { ...d, status: 'posted' as const } : d)) },
    },
    {
      label: 'modify already-posted salesDocument',
      col: 'salesDocuments',
      base: prev,
      next: { ...prev, salesDocs: prev.salesDocs.map((d) => (d.id === postedSale.id ? { ...d, notes: 'tampered' } : d)) },
    },
    {
      label: 'create posted purchaseDocument',
      col: 'purchaseDocuments',
      base: prev,
      next: { ...prev, purchaseDocs: [{ ...postedPurch, id: 'bypass_p_new' }, ...prev.purchaseDocs] },
    },
    {
      label: 'promote draft purchaseDocument to posted',
      col: 'purchaseDocuments',
      base: withDrafts,
      next: { ...withDrafts, purchaseDocs: withDrafts.purchaseDocs.map((d) => (d.id === draftPurch.id ? { ...d, status: 'posted' as const } : d)) },
    },
    {
      label: 'modify already-posted purchaseDocument',
      col: 'purchaseDocuments',
      base: prev,
      next: { ...prev, purchaseDocs: prev.purchaseDocs.map((d) => (d.id === postedPurch.id ? { ...d, notes: 'tampered' } : d)) },
    },
    {
      label: 'write payments',
      col: 'payments',
      base: prev,
      next: { ...prev, payments: [{ ...prev.payments[0], id: 'bypass_pay' }, ...prev.payments] },
    },
    {
      label: 'write expenses',
      col: 'expenses',
      base: prev,
      next: { ...prev, expenses: [{ ...prev.expenses[0], id: 'bypass_exp' }, ...prev.expenses] },
    },
    {
      label: 'write cashBankTransfers',
      col: 'cashBankTransfers',
      base: prev,
      next: {
        ...prev,
        transfers: [
          {
            id: 'bypass_tr',
            transferDate: '2026-12-29',
            fromAccountId: prev.cashBankAccounts[0].id,
            fromAccountName: prev.cashBankAccounts[0].name,
            toAccountId: prev.cashBankAccounts[1]?.id ?? prev.cashBankAccounts[0].id,
            toAccountName: prev.cashBankAccounts[1]?.name ?? prev.cashBankAccounts[0].name,
            amountPaise: 1000,
            reference: '',
            notes: '',
            createdByUid: 'u1',
            createdAtMs: Date.now(),
          },
          ...prev.transfers,
        ],
      },
    },
    {
      label: 'write stockMovements',
      col: 'stockMovements',
      base: prev,
      next: { ...prev, stockMovements: [{ ...prev.stockMovements[0], id: 'bypass_sm' }, ...prev.stockMovements] },
    },
    {
      label: 'write journalEntries',
      col: 'journalEntries',
      base: prev,
      next: { ...prev, journals: [{ ...prev.journals[0], id: 'bypass_je' }, ...prev.journals] },
    },
    {
      label: 'write documentSequences',
      col: 'documentSequences',
      base: prev,
      next: { ...prev, sequences: prev.sequences.map((s, i) => (i === 0 ? { ...s, lastNumber: s.lastNumber + 1 } : s)) },
    },
    {
      label: 'write businessAuditLogs',
      col: 'businessAuditLogs',
      base: prev,
      next: { ...prev, auditLogs: [{ ...prev.auditLogs[0], id: 'bypass_bal' }, ...prev.auditLogs] },
    },
  ];

  for (const tc of bypassCases) {
    assert.throws(
      () => assertEmulatorCommitAllowed(tc.base, tc.next),
      (err: unknown) => err instanceof CommitBypassBlockedError && err.collection === tc.col,
      `Expected CommitBypassBlockedError(${tc.col}) for "${tc.label}"`,
    );
  }
});

test('businessMigration dry-run is deterministic, detects payload drift on reused IDs, and documents 16-vs-18 split', () => {
  const ds = createSampleBusinessDataset();
  const r1 = runBusinessMigrationDryRun(ds, { targetEnv: 'emulator', nowMs: 1767000000000 });
  const r2 = runBusinessMigrationDryRun(ds, { targetEnv: 'emulator', nowMs: 1767000000000 });

  assert.equal(r1.valid, true);
  assert.equal(r1.manifest.contentChecksum, r2.manifest.contentChecksum);
  assert.deepEqual(r1.manifest.collectionChecksums, r2.manifest.collectionChecksums);

  // 16 localStorage keys in preview vs 16 migration collections (which omit idempotencyKeys & migrationManifests out of 18 Firestore Business collections)
  assert.equal(Object.keys(BIZ_KEYS).length, 16);
  assert.equal(r1.collections.length, 16);
  const colNames = new Set(r1.collections.map((c) => c.collection));
  assert.equal(colNames.has('stockBalances'), true);
  assert.equal(colNames.has('idempotencyKeys'), false);
  assert.equal(colNames.has('migrationManifests'), false);

  // Payload drift on same document ID must fail manifest verification
  const drifted = {
    ...ds,
    parties: ds.parties.map((p, idx) => (idx === 0 ? { ...p, name: `${p.name} TAMPERED` } : p)),
  };
  const check = verifyMigrationManifestIntegrity(drifted, r1.manifest);
  assert.equal(check.valid, false);
  assert.ok(check.mismatches.some((m) => m.includes('contentChecksum')));
  assert.ok(check.mismatches.some((m) => m.includes('parties')));
});
