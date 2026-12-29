import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildBalancedJournal,
  buildExpenseJournal,
  buildPaymentJournal,
  buildPurchaseBillJournal,
  buildReversalJournal,
  buildSalesInvoiceJournal,
  computeBalanceSheet,
  computeCashFlow,
  computeGstPrepReport,
  computeProfitAndLoss,
  computeTrialBalance,
  STARTER_ACCOUNTS,
} from './accounting';
import type { ExpenseRecord, PaymentRecord, PurchaseDocument, SalesDocument } from '../businessTypes';

test('buildBalancedJournal rejects unbalanced postings strictly', () => {
  assert.throws(() =>
    buildBalancedJournal({
      id: 'bad',
      entryNumber: 'JE/1',
      entryDate: '2026-12-28',
      description: 'Broken',
      sourceType: 'manual',
      sourceId: 'bad',
      lines: [
        { accountId: 'acc_cash', accountCode: '1010', accountName: 'Cash', debitPaise: 500, creditPaise: 0 },
        { accountId: 'acc_sales', accountCode: '4010', accountName: 'Sales', debitPaise: 0, creditPaise: 499 },
      ],
      actorUid: 'admin',
    }),
  );
});

test('full accounting cycle yields balanced Trial Balance, accurate P&L with COGS, and balanced Balance Sheet', () => {
  const purchaseBill = {
    id: 'pb1',
    docType: 'purchase_bill',
    docNumber: 'PB/26-27/0001',
    docDate: '2026-12-10',
    status: 'posted',
    partyId: 'sup1',
    partySnapshot: { name: 'Kaveri Wholesale' },
    taxableTotalPaise: 100000, // ₹1,000 inventory
    cgstTotalPaise: 2500,
    sgstTotalPaise: 2500,
    igstTotalPaise: 0,
    roundOffPaise: 0,
    grandTotalPaise: 105000,
    lines: [{ trackStock: true, gstRatePct: 5, taxablePaise: 100000, cgstPaise: 2500, sgstPaise: 2500, igstPaise: 0, totalTaxPaise: 5000 }],
  } as unknown as PurchaseDocument;

  const invoice = {
    id: 'inv1',
    docType: 'invoice',
    docNumber: 'KF/26-27/0001',
    docDate: '2026-12-15',
    status: 'posted',
    partyId: 'cust1',
    partySnapshot: { name: 'Sri Lakshmi Mart' },
    taxableTotalPaise: 150000, // ₹1,500 sale
    cgstTotalPaise: 3750,
    sgstTotalPaise: 3750,
    igstTotalPaise: 0,
    roundOffPaise: 0,
    grandTotalPaise: 157500,
    lines: [{ hsnSac: '1512', unit: 'Box', qty: 5, gstRatePct: 5, taxablePaise: 150000, cgstPaise: 3750, sgstPaise: 3750, igstPaise: 0, totalTaxPaise: 7500 }],
  } as unknown as SalesDocument;

  const paymentIn: PaymentRecord = {
    id: 'p1', direction: 'in', paymentNumber: 'RC/1', financialYear: '2026-27',
    paymentDate: '2026-12-16', partyId: 'cust1', partyName: 'Sri Lakshmi Mart',
    mode: 'upi', accountId: 'cb_upi', accountName: 'HDFC UPI', reference: 'UTR123',
    amountPaise: 100000, allocatedPaise: 100000, unallocatedAdvancePaise: 0,
    allocations: [], idempotencyKey: 'k1', notes: '', status: 'posted',
    createdByUid: 'admin', createdAtMs: 1,
  };

  const expense: ExpenseRecord = {
    id: 'e1', kind: 'expense', entryNumber: 'EX/1', financialYear: '2026-27',
    entryDate: '2026-12-18', category: 'Fuel', partyName: 'HP Petrol',
    accountId: 'cb_cash', accountName: 'Cash', paymentMode: 'cash',
    taxablePaise: 10000, gstRatePct: 0, taxDirection: 'exempt',
    cgstPaise: 0, sgstPaise: 0, igstPaise: 0, totalPaise: 10000,
    reference: '', notes: '', status: 'posted', createdByUid: 'admin', createdAtMs: 1,
  };

  const journals = [
    buildPurchaseBillJournal(purchaseBill, 'JE/1', 'admin'),
    buildSalesInvoiceJournal(invoice, 60000, 'JE/2', 'admin'), // COGS ₹600
    buildPaymentJournal(paymentIn, 'JE/3', 'admin'),
    buildExpenseJournal(expense, 'JE/4', 'admin'),
  ];

  const tb = computeTrialBalance(STARTER_ACCOUNTS, journals);
  assert.equal(tb.balanced, true);
  assert.equal(tb.totalDebitPaise, tb.totalCreditPaise);

  const pnl = computeProfitAndLoss(STARTER_ACCOUNTS, journals);
  assert.equal(pnl.salesRevenuePaise, 150000);
  assert.equal(pnl.cogsPaise, 60000);
  assert.equal(pnl.grossProfitPaise, 90000); // ₹900 gross profit
  assert.equal(pnl.operatingExpensesPaise, 10000);
  assert.equal(pnl.netProfitPaise, 80000); // ₹800 net profit

  const bs = computeBalanceSheet(STARTER_ACCOUNTS, journals);
  assert.equal(bs.balanced, true);
  assert.equal(bs.totalAssetsPaise, bs.totalEquityAndLiabilitiesPaise);

  const cf = computeCashFlow(journals);
  assert.equal(cf.inflowsPaise, 100000);
  assert.equal(cf.outflowsPaise, 10000);
  assert.equal(cf.netCashFlowPaise, 90000);

  const gst = computeGstPrepReport([invoice], [purchaseBill]);
  assert.equal(gst.outwardTotalTaxPaise, 7500);
  assert.equal(gst.inwardItcEstimatePaise, 5000);
  assert.equal(gst.netEstimatedPayablePaise, 2500);

  // Reversing the expense restores P&L profit to ₹900 cleanly
  const rev = buildReversalJournal(journals[3], 'je_rev', 'JE/5', '2026-12-19', 'admin');
  const pnlAfterRev = computeProfitAndLoss(STARTER_ACCOUNTS, [...journals, rev]);
  assert.equal(pnlAfterRev.netProfitPaise, 90000);
});
