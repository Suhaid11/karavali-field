import assert from 'node:assert/strict';
import test from 'node:test';
import { PreviewBusinessRepository } from '../repositories/previewBusinessRepository';
import { createBusinessRepository } from '../repositories/createBusinessRepository';
import { BIZ_KEYS, saveBusinessDataset } from './businessStore';
import { createSampleBusinessDataset } from '../data/sampleBusinessData';
import {
  assertWritesAllowedForEnv,
  BIZ_ENV_PREF_KEY,
  EnvironmentBlockedError,
  FORBIDDEN_FIREBASE_PROJECT_ID,
  isLocalEmulatorHost,
  parseEmulatorHost,
  readStoredBusinessEnvChoice,
  resolveBusinessEnvironment,
  writeStoredBusinessEnvChoice,
} from './businessEnv';
import { calculateDocumentTotals } from './billing';
import { computeBalanceSheet, computeTrialBalance } from './accounting';
import {
  runBusinessMigrationDryRun,
  verifyMigrationManifestIntegrity,
} from './businessMigration';
import { TransactionDomainError } from './businessTransactions';

function installMockLocalStorage() {
  const backing = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => (backing.has(k) ? backing.get(k)! : null),
    setItem: (k: string, v: string) => {
      backing.set(k, String(v));
    },
    removeItem: (k: string) => {
      backing.delete(k);
    },
    clear: () => {
      backing.clear();
    },
    key: (i: number) => [...backing.keys()][i] ?? null,
    get length() {
      return backing.size;
    },
  };
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = { localStorage: mockStorage };
  return {
    backing,
    restore: () => {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = prevWindow;
      }
    },
  };
}

test('businessEnv host validation strictly allows local emulator endpoints only', () => {
  assert.equal(isLocalEmulatorHost('127.0.0.1:8080'), true);
  assert.equal(isLocalEmulatorHost('localhost:8085'), true);
  assert.equal(isLocalEmulatorHost('[::1]:8080'), true);

  assert.equal(isLocalEmulatorHost('firestore.googleapis.com:443'), false);
  assert.equal(isLocalEmulatorHost('10.0.0.5:8080'), false);
  assert.equal(isLocalEmulatorHost('127.0.0.1'), false);
  assert.equal(isLocalEmulatorHost('127.0.0.1:99999'), false);
  assert.equal(isLocalEmulatorHost('https://localhost:8080'), false);

  assert.deepEqual(parseEmulatorHost('[::1]:8080'), { hostname: '::1', port: 8080 });
  assert.throws(
    () => parseEmulatorHost('example.com:8080'),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'invalid_emulator_host',
  );
});

test('businessEnv & createBusinessRepository fail closed on forbidden, live, and remote-host configs', () => {
  assert.throws(
    () => resolveBusinessEnvironment({ projectId: FORBIDDEN_FIREBASE_PROJECT_ID }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'forbidden_project',
  );
  assert.throws(
    () => createBusinessRepository({ projectId: FORBIDDEN_FIREBASE_PROJECT_ID }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'forbidden_project',
  );
  assert.throws(
    () => createBusinessRepository({ useEmulator: true, emulatorHost: 'prod.db.internal:8080' }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'invalid_emulator_host',
  );
  assert.throws(
    () => createBusinessRepository({ liveWritesApproved: false }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'live_writes_disabled',
  );
  assert.throws(
    () =>
      assertWritesAllowedForEnv({
        mode: 'emulator',
        projectId: 'karavali-feild',
        emulatorHost: '127.0.0.1:8080',
        writesAllowed: true,
        labelKey: 'envEmulator',
        reason: 'Non-demo project test',
      }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'forbidden_project',
  );
  assert.throws(
    () =>
      assertWritesAllowedForEnv({
        mode: 'emulator',
        projectId: 'demo-karavali-feild',
        emulatorHost: 'remote.host:8080',
        writesAllowed: true,
        labelKey: 'envEmulator',
        reason: 'Non-local host test',
      }),
    (err: unknown) => err instanceof EnvironmentBlockedError && err.code === 'invalid_emulator_host',
  );
});

test('businessEnv preference storage isolates mode key from beatadda_preview_biz_* keys', () => {
  const { backing, restore } = installMockLocalStorage();
  try {
    assert.equal(readStoredBusinessEnvChoice(), 'preview');
    writeStoredBusinessEnvChoice('emulator');
    assert.equal(backing.get(BIZ_ENV_PREF_KEY), 'emulator');
    assert.equal(readStoredBusinessEnvChoice(), 'emulator');
    assert.equal(BIZ_ENV_PREF_KEY.startsWith('beatadda_preview_biz_'), false);
    writeStoredBusinessEnvChoice('preview');
    assert.equal(readStoredBusinessEnvChoice(), 'preview');
  } finally {
    restore();
  }
});

test('PreviewBusinessRepository contract preserves all 16 beatadda_preview_biz_* keys and enforces idempotency', async () => {
  const { backing, restore } = installMockLocalStorage();
  try {
    const repo = createBusinessRepository({ useEmulator: false });
    assert.ok(repo instanceof PreviewBusinessRepository);
    assert.equal(repo.env.mode, 'preview');

    // Phase 5.5: Initial load initializes all 16 exact keys cleanly with zero synthetic operational records
    const emptyDs = await repo.loadFullDataset();
    const expectedKeys = Object.values(BIZ_KEYS).sort();
    const actualKeys = [...backing.keys()].sort();
    assert.deepEqual(actualKeys, expectedKeys);
    assert.equal(actualKeys.length, 16);
    assert.equal(emptyDs.parties.length, 0);
    assert.equal(emptyDs.items.length, 0);
    assert.equal(emptyDs.salesDocs.length, 0);

    // Explicitly seed a test fixture dataset to exercise master saves, pagination, and atomic transactions
    saveBusinessDataset(createSampleBusinessDataset());
    const ds = await repo.loadFullDataset();

    // Master saves + commitDatasetChange
    await repo.saveSettings({ ...ds.settings, invoiceFooter: 'Updated footer' }, 'admin-test');
    const afterSettings = await repo.loadFullDataset();
    assert.equal(afterSettings.settings.invoiceFooter, 'Updated footer');

    const newParty = { ...ds.parties[0], id: 'party-repo-test', name: 'Repo Test Mart' };
    await repo.saveParty(newParty, 'admin-test');
    assert.equal((await repo.loadFullDataset()).parties.some((p) => p.id === 'party-repo-test'), true);

    const newItem = { ...ds.items[0], id: 'item-repo-test', name: 'Repo Test Oil' };
    await repo.saveItem(newItem, 'admin-test');
    assert.equal((await repo.loadFullDataset()).items.some((i) => i.id === 'item-repo-test'), true);

    const newWh = { ...ds.warehouses[0], id: 'wh-repo-test', name: 'Repo Godown' };
    await repo.saveWarehouse(newWh, 'admin-test');
    assert.equal((await repo.loadFullDataset()).warehouses.some((w) => w.id === 'wh-repo-test'), true);

    const newAcc = { ...ds.cashBankAccounts[0], id: 'acc-repo-test', name: 'Repo Bank' };
    await repo.saveCashBankAccount(newAcc, 'admin-test');
    assert.equal((await repo.loadFullDataset()).cashBankAccounts.some((a) => a.id === 'acc-repo-test'), true);

    // Pagination
    const page1 = await repo.listSalesDocsPage(2, null);
    assert.ok(page1.items.length > 0 && page1.items.length <= 2);
    if (page1.hasMore) {
      const page2 = await repo.listSalesDocsPage(2, page1.nextCursor);
      assert.ok(page2.items.length > 0);
      assert.notEqual(page1.items[0].id, page2.items[0].id);
    }

    // Atomic stock adj + invoice + idempotency replay + conflict rejection
    await repo.postStockAdjustment({
      id: 'adj-repo-1',
      item: newItem,
      warehouse: newWh,
      qtyDelta: 3,
      unitCostPaise: 40000,
      movementDate: ds.salesDocs[0].docDate,
      reason: 'Opening test stock',
      allowNegativeStock: false,
      idempotencyKey: 'idem-repo-adj-1',
      actorUid: 'admin-test',
      actorName: 'Admin',
      nowMs: 1_766_100_000_000,
    });

    const templateInv = ds.salesDocs.find((d) => d.docType === 'invoice') ?? ds.salesDocs[0];
    const calc = calculateDocumentTotals(
      [
        {
          ...templateInv.lines[0],
          lineId: 'l-repo-1',
          itemId: newItem.id,
          name: newItem.name,
          qty: 2,
          unitPricePaise: 80000,
          discountPct: 0,
          discountFlatPaise: 0,
          gstRatePct: 18,
          trackStock: true,
        },
      ],
      {
        taxDirection: templateInv.taxDirection,
        priceMode: templateInv.priceMode,
        invoiceDiscountPaise: 0,
        roundOffEnabled: true,
      },
    );
    const draftInv = {
      ...templateInv,
      id: 'inv-repo-1',
      docType: 'invoice' as const,
      docNumber: '',
      status: 'draft' as const,
      warehouseId: newWh.id,
      lines: calc.lines,
      subtotalPaise: calc.subtotalPaise,
      lineDiscountPaise: calc.lineDiscountPaise,
      invoiceDiscountPaise: calc.invoiceDiscountPaise,
      taxableTotalPaise: calc.taxableTotalPaise,
      cgstTotalPaise: calc.cgstTotalPaise,
      sgstTotalPaise: calc.sgstTotalPaise,
      igstTotalPaise: calc.igstTotalPaise,
      taxTotalPaise: calc.taxTotalPaise,
      roundOffPaise: calc.roundOffPaise,
      grandTotalPaise: calc.grandTotalPaise,
      paidPaise: 0,
      balancePaise: calc.grandTotalPaise,
    };

    const posted = await repo.postSalesInvoice({
      invoiceDraft: draftInv,
      settings: { ...afterSettings.settings, allowNegativeStock: false },
      warehouse: newWh,
      itemFallbackCosts: { [newItem.id]: 40000 },
      idempotencyKey: 'idem-repo-inv-1',
      actorUid: 'admin-test',
      actorName: 'Admin',
      nowMs: 1_766_100_001_000,
    });
    assert.equal(posted.idempotentReplay, false);

    const replay = await repo.postSalesInvoice({
      invoiceDraft: draftInv,
      settings: { ...afterSettings.settings, allowNegativeStock: false },
      warehouse: newWh,
      itemFallbackCosts: { [newItem.id]: 40000 },
      idempotencyKey: 'idem-repo-inv-1',
      actorUid: 'admin-test',
      actorName: 'Admin',
      nowMs: 1_766_100_002_000,
    });
    assert.equal(replay.idempotentReplay, true);

    await assert.rejects(
      () =>
        repo.postSalesInvoice({
          invoiceDraft: { ...draftInv, id: 'inv-repo-conflict', notes: 'Tampered payload' },
          settings: { ...afterSettings.settings, allowNegativeStock: false },
          warehouse: newWh,
          itemFallbackCosts: { [newItem.id]: 40000 },
          idempotencyKey: 'idem-repo-inv-1',
          actorUid: 'admin-test',
          actorName: 'Admin',
          nowMs: 1_766_100_003_000,
        }),
      (err: unknown) => err instanceof TransactionDomainError && err.code === 'idempotency_conflict',
    );

    // Expense posting + reversal + reconciliation
    const exp = {
      ...ds.expenses[0],
      id: 'exp-repo-1',
      kind: 'expense' as const,
      accountId: newAcc.id,
      accountName: newAcc.name,
      taxablePaise: 15000,
      gstRatePct: 0,
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: 15000,
      amountPaise: 15000,
    };
    const expRes = await repo.postExpense({
      expense: exp,
      idempotencyKey: 'idem-repo-exp-1',
      actorUid: 'admin-test',
      actorName: 'Admin',
      nowMs: 1_766_100_004_000,
    });
    await repo.reverseJournal({
      originalJournalId: expRes.journalId!,
      reversalDate: exp.entryDate,
      actorUid: 'admin-test',
      actorName: 'Admin',
      nowMs: 1_766_100_005_000,
    });

    const reconciledDs = await repo.loadFullDataset();
    assert.equal(computeTrialBalance(reconciledDs.accounts, reconciledDs.journals).balanced, true);
    assert.equal(computeBalanceSheet(reconciledDs.accounts, reconciledDs.journals).balanced, true);
    assert.equal((await repo.reconcileStock()).reconciled, true);

    // No extra localStorage keys leaked (sessionIdempotency stayed in memory!)
    assert.deepEqual([...backing.keys()].sort(), expectedKeys);

    // Reset restores baseline and clears session idempotency
    const resetDs = await repo.resetSampleDataset();
    assert.equal(resetDs.parties.some((p) => p.id === 'party-repo-test'), false);
    const dryRun = runBusinessMigrationDryRun(resetDs, { targetEnv: 'dry_run' });
    assert.equal(dryRun.valid, true);
    assert.equal(verifyMigrationManifestIntegrity(resetDs, dryRun.manifest).valid, true);
  } finally {
    restore();
  }
});
