/**
 * Real FirestoreBusinessRepository integration test suite against the local Firestore Emulator.
 *
 * FAIL-CLOSED: Calls `assertEmulatorSafe()` before initializing Firebase.
 * Refuses to execute unless FIRESTORE_EMULATOR_HOST is local, project is `demo-karavali-feild`,
 * and the Emulator TCP port is reachable.
 *
 * Run via:
 *   npm run test:emulator:business
 * (Requires Java 21+; firebase-tools 15.39.0 rejects Java < 21.)
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc } from 'firebase/firestore';
import { assertEmulatorSafe } from '../../scripts/check-emulator-env.mjs';
import { FirestoreBusinessRepository } from '../../src/repositories/firestoreBusinessRepository.ts';
import { createSampleBusinessDataset } from '../../src/data/sampleBusinessData.ts';
import { computeBalanceSheet, computeTrialBalance } from '../../src/utils/accounting.ts';
import { calculateDocumentTotals } from '../../src/utils/billing.ts';
import { BUSINESS_SCHEMA_VERSION, makeStockBalanceId } from '../../src/utils/businessTransactions.ts';
import { computeStockPositions } from '../../src/utils/inventory.ts';

async function clearEmulator(host, projectId) {
  const res = await fetch(
    `http://${host}/emulator/v1/projects/${projectId}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) {
    throw new Error(`Failed to clear Emulator documents: HTTP ${res.status}`);
  }
}

function stripUndefinedDeep(value) {
  if (Array.isArray(value)) return value.map(stripUndefinedDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = stripUndefinedDeep(v);
    }
    return out;
  }
  return value;
}

async function seedDataset(db, ds, actorUid = 'admin-emu-1') {
  const stamp = {
    organizationId: 'org_karavali_default',
    schemaVersion: BUSINESS_SCHEMA_VERSION,
    createdByUid: actorUid,
    updatedByUid: actorUid,
    createdAtMs: 1735300000000,
    updatedAtMs: 1735300000000,
  };
  await setDoc(doc(db, 'businessSettings', ds.settings.id), stripUndefinedDeep({ ...ds.settings, ...stamp }));
  const collections = [
    ['parties', ds.parties],
    ['items', ds.items],
    ['warehouses', ds.warehouses],
    ['cashBankAccounts', ds.cashBankAccounts],
    ['accounts', ds.accounts],
    ['salesDocuments', ds.salesDocs],
    ['purchaseDocuments', ds.purchaseDocs],
    ['payments', ds.payments],
    ['expenses', ds.expenses],
    ['cashBankTransfers', ds.transfers],
    ['stockMovements', ds.stockMovements],
    ['journalEntries', ds.journals],
    ['documentSequences', ds.sequences],
    ['businessAuditLogs', ds.auditLogs],
  ];
  for (const [colName, rows] of collections) {
    for (const row of rows) {
      await setDoc(doc(db, colName, row.id), stripUndefinedDeep({ ...row, ...stamp }));
    }
  }
  for (const pos of computeStockPositions(ds.stockMovements)) {
    const balId = makeStockBalanceId(pos.itemId, pos.warehouseId);
    await setDoc(
      doc(db, 'stockBalances', balId),
      stripUndefinedDeep({
        id: balId,
        ...stamp,
        itemId: pos.itemId,
        warehouseId: pos.warehouseId,
        qtyOnHand: pos.qtyOnHand,
        avgUnitCostPaise: pos.avgUnitCostPaise,
        totalValuePaise: pos.totalValuePaise,
        lastMovementId: '',
      }),
    );
  }
}

test('FirestoreBusinessRepository end-to-end Emulator integration suite', async () => {
  const emu = await assertEmulatorSafe();
  await clearEmulator(emu.host, emu.projectId);

  const testEnv = await initializeTestEnvironment({
    projectId: emu.projectId,
    firestore: {
      host: emu.hostname,
      port: emu.port,
    },
  });

  try {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    const repo = new FirestoreBusinessRepository(db, {
      mode: 'emulator',
      projectId: emu.projectId,
      emulatorHost: emu.host,
      writesAllowed: true,
      labelKey: 'envEmulator',
      reason: `Integration test (${emu.host})`,
    });

    // 1. Fail-closed load on empty emulator (must NOT silently fall back to Preview data)
    await assert.rejects(() => repo.loadFullDataset(), /No businessSettings document found/);

    // 2. Seed baseline dataset & confirm repository loads cleanly
    const ds = createSampleBusinessDataset();
    await seedDataset(db, ds);
    const loaded = await repo.loadFullDataset();
    assert.equal(loaded.parties.length, ds.parties.length);
    assert.equal(loaded.items.length, ds.items.length);

    const templateInv = ds.salesDocs.find((d) => d.docType === 'invoice') ?? ds.salesDocs[0];
    const templateBill = ds.purchaseDocs.find((d) => d.docType === 'bill') ?? ds.purchaseDocs[0];
    const templateExp = ds.expenses[0];
    const wh = ds.warehouses[0];
    const supplier = ds.parties.find((p) => p.id === templateBill.partyId) ?? ds.parties[0];
    const bank = ds.cashBankAccounts[0];
    const testItem = { ...ds.items[0], id: 'item-race-1', name: 'Race Filter', trackStock: true };
    await repo.saveItem(testItem, 'admin-emu-1');

    // Seed strictly 1 unit via atomic stock adjustment
    await repo.postStockAdjustment({
      id: 'adj-seed-1',
      item: testItem,
      warehouse: wh,
      qtyDelta: 1,
      unitCostPaise: 50000,
      movementDate: templateInv.docDate,
      reason: 'Seed 1 unit for race test',
      allowNegativeStock: false,
      idempotencyKey: 'idem-adj-seed-1',
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
      nowMs: 1735300001000,
    });

    const makeInvoiceDraft = (id, qty) => {
      const calc = calculateDocumentTotals(
        [
          {
            ...templateInv.lines[0],
            lineId: `${id}-l1`,
            itemId: testItem.id,
            name: testItem.name,
            sku: testItem.sku,
            hsnSac: testItem.hsnSac,
            unit: testItem.unit,
            qty,
            unitPricePaise: 100000,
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
      return {
        ...templateInv,
        id,
        docType: 'invoice',
        docNumber: '',
        status: 'draft',
        warehouseId: wh.id,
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
        createdAtMs: 1735300002000,
        updatedAtMs: 1735300002000,
      };
    };

    // 3. Concurrent final-unit oversell: exactly 1 succeeds, 1 rejects
    const raceResults = await Promise.allSettled([
      repo.postSalesInvoice({
        invoiceDraft: makeInvoiceDraft('inv-race-a', 1),
        settings: { ...ds.settings, allowNegativeStock: false },
        warehouse: wh,
        itemFallbackCosts: { [testItem.id]: 50000 },
        idempotencyKey: 'idem-inv-race-a',
        actorUid: 'admin-emu-1',
        actorName: 'Emulator Admin',
      }),
      repo.postSalesInvoice({
        invoiceDraft: makeInvoiceDraft('inv-race-b', 1),
        settings: { ...ds.settings, allowNegativeStock: false },
        warehouse: wh,
        itemFallbackCosts: { [testItem.id]: 50000 },
        idempotencyKey: 'idem-inv-race-b',
        actorUid: 'admin-emu-1',
        actorName: 'Emulator Admin',
      }),
    ]);
    assert.equal(raceResults.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(raceResults.filter((r) => r.status === 'rejected').length, 1);

    // 4. Multi-line / oversell atomicity (failed tx leaves ledger clean)
    await assert.rejects(() =>
      repo.postSalesInvoice({
        invoiceDraft: makeInvoiceDraft('inv-oversell-fail', 5),
        settings: { ...ds.settings, allowNegativeStock: false },
        warehouse: wh,
        itemFallbackCosts: { [testItem.id]: 50000 },
        idempotencyKey: 'idem-inv-oversell-fail',
        actorUid: 'admin-emu-1',
        actorName: 'Emulator Admin',
      }),
    );

    // 5. Idempotency replay & conflict detection
    const replayWinner = raceResults.find((r) => r.status === 'fulfilled');
    assert.ok(replayWinner);
    const winningDraft = makeInvoiceDraft(replayWinner.value.docId, 1);
    const winningKey = replayWinner.value.docId === 'inv-race-a' ? 'idem-inv-race-a' : 'idem-inv-race-b';
    const replayed = await repo.postSalesInvoice({
      invoiceDraft: winningDraft,
      settings: { ...ds.settings, allowNegativeStock: false },
      warehouse: wh,
      itemFallbackCosts: { [testItem.id]: 50000 },
      idempotencyKey: winningKey,
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
    });
    assert.equal(replayed.idempotentReplay, true);

    await assert.rejects(
      () =>
        repo.postSalesInvoice({
          invoiceDraft: makeInvoiceDraft('inv-conflict-diff', 2),
          settings: { ...ds.settings, allowNegativeStock: false },
          warehouse: wh,
          itemFallbackCosts: { [testItem.id]: 50000 },
          idempotencyKey: winningKey,
          actorUid: 'admin-emu-1',
          actorName: 'Emulator Admin',
        }),
      (err) => err && err.code === 'idempotency_conflict',
    );

    // 6. Purchase bill + overpayment reject + partial payment + expense + reversal + double-reversal reject
    const calcPurch = calculateDocumentTotals(
      [
        {
          ...templateBill.lines[0],
          lineId: 'pb-emu-1-l1',
          itemId: testItem.id,
          name: testItem.name,
          qty: 4,
          unitPricePaise: 50000,
          discountPct: 0,
          discountFlatPaise: 0,
          gstRatePct: 18,
          trackStock: true,
        },
      ],
      {
        taxDirection: templateBill.taxDirection,
        priceMode: templateBill.priceMode,
        invoiceDiscountPaise: 0,
        roundOffEnabled: true,
      },
    );
    const pbRes = await repo.postPurchaseBill({
      billDraft: {
        ...templateBill,
        id: 'pb-emu-1',
        docType: 'bill',
        docNumber: '',
        supplierInvoiceNo: 'SUP-EMU-001',
        supplierInvoiceKey: `${supplier.id}|sup-emu-001|${templateBill.financialYear}`,
        status: 'draft',
        warehouseId: wh.id,
        lines: calcPurch.lines,
        subtotalPaise: calcPurch.subtotalPaise,
        lineDiscountPaise: calcPurch.lineDiscountPaise,
        invoiceDiscountPaise: calcPurch.invoiceDiscountPaise,
        taxableTotalPaise: calcPurch.taxableTotalPaise,
        cgstTotalPaise: calcPurch.cgstTotalPaise,
        sgstTotalPaise: calcPurch.sgstTotalPaise,
        igstTotalPaise: calcPurch.igstTotalPaise,
        taxTotalPaise: calcPurch.taxTotalPaise,
        roundOffPaise: calcPurch.roundOffPaise,
        grandTotalPaise: calcPurch.grandTotalPaise,
        paidPaise: 0,
        balancePaise: calcPurch.grandTotalPaise,
        createdAtMs: 1735300003000,
        updatedAtMs: 1735300003000,
      },
      settings: ds.settings,
      warehouse: wh,
      idempotencyKey: 'idem-pb-emu-1',
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
    });
    assert.ok(pbRes.journalId);

    await assert.rejects(() =>
      repo.postPayment({
        id: 'pay-over-emu',
        direction: 'out',
        paymentDate: templateBill.docDate,
        party: supplier,
        mode: 'upi',
        account: bank,
        reference: 'UTR-OVER',
        amountPaise: calcPurch.grandTotalPaise + 1000,
        allocations: [{ docId: 'pb-emu-1', docKind: 'purchase_bill', amountPaise: calcPurch.grandTotalPaise + 1000 }],
        notes: 'Should reject overpayment',
        idempotencyKey: 'idem-pay-over-emu',
        actorUid: 'admin-emu-1',
        actorName: 'Emulator Admin',
      }),
    );

    await repo.postPayment({
      id: 'pay-emu-1',
      direction: 'out',
      paymentDate: templateBill.docDate,
      party: supplier,
      mode: 'upi',
      account: bank,
      reference: 'UTR-OK-1',
      amountPaise: 150000,
      allocations: [{ docId: 'pb-emu-1', docKind: 'purchase_bill', amountPaise: 100000 }],
      notes: '1000 allocated + 500 advance',
      idempotencyKey: 'idem-pay-emu-1',
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
    });

    const expRes = await repo.postExpense({
      expense: {
        ...templateExp,
        id: 'exp-emu-1',
        kind: 'expense',
        entryDate: templateBill.docDate,
        accountId: bank.id,
        accountName: bank.name,
        taxablePaise: 25000,
        gstRatePct: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        totalPaise: 25000,
        amountPaise: 25000,
        notes: 'Emulator fuel test',
        createdAtMs: 1735300004000,
      },
      idempotencyKey: 'idem-exp-emu-1',
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
    });
    assert.ok(expRes.journalId);
    await repo.reverseJournal({
      originalJournalId: expRes.journalId,
      reversalDate: templateBill.docDate,
      actorUid: 'admin-emu-1',
      actorName: 'Emulator Admin',
    });
    await assert.rejects(() =>
      repo.reverseJournal({
        originalJournalId: expRes.journalId,
        reversalDate: templateBill.docDate,
        actorUid: 'admin-emu-1',
        actorName: 'Emulator Admin',
      }),
    );

    // 7. Reconcile Trial Balance, Balance Sheet, Stock Ledger & cursor pagination
    const after = await repo.loadFullDataset();
    assert.equal(computeTrialBalance(after.accounts, after.journals).balanced, true);
    assert.equal(computeBalanceSheet(after.accounts, after.journals).balanced, true);
    const stockRecon = await repo.reconcileStock();
    assert.equal(stockRecon.reconciled, true);

    const page1 = await repo.listJournalsPage(2, null);
    assert.equal(page1.items.length, 2);
    assert.equal(page1.hasMore, true);
    const page2 = await repo.listJournalsPage(2, page1.nextCursor);
    assert.ok(page2.items.length > 0);
    });
  } finally {
    await testEnv.cleanup();
  }
});
