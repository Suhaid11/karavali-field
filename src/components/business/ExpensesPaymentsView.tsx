import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { ExpenseRecord, PaymentMode, PaymentRecord } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import {
  allocateNextDocumentNumber,
  formatPaiseINR,
  getIndianFinancialYear,
  parseRupeesToPaise,
} from '../../utils/billing';
import { buildExpenseJournal, buildPaymentJournal } from '../../utils/accounting';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';

interface ExpensesPaymentsViewProps {
  mode: 'expenses' | 'payments';
  dataset: BusinessDataset;
  actorUid: string;
  actorName: string;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => void;
}

export function ExpensesPaymentsView({
  mode,
  dataset,
  actorUid,
  actorName,
  bt,
  onUpdateDataset,
}: ExpensesPaymentsViewProps) {
  const [showExpModal, setShowExpModal] = useState(false);
  const [expKind, setExpKind] = useState<'expense' | 'other_income'>('expense');
  const [expCat, setExpCat] = useState('Delivery Fuel & Logistics');
  const [expParty, setExpParty] = useState('');
  const [expAmountRs, setExpAmountRs] = useState('');
  const [expMode, setExpMode] = useState<PaymentMode>('cash');
  const [expRef, setExpRef] = useState('');

  const [showPayModal, setShowPayModal] = useState(false);
  const [payDir, setPayDir] = useState<'in' | 'out'>('in');
  const [payPartyId, setPayPartyId] = useState(dataset.parties[0]?.id ?? '');
  const [payAmountRs, setPayAmountRs] = useState('');
  const [payMode, setPayMode] = useState<PaymentMode>('upi');
  const [payRef, setPayRef] = useState('');

  const handleSaveExpense = () => {
    const paise = parseRupeesToPaise(expAmountRs);
    if (paise <= 0 || !expCat.trim()) return;
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today);
    const nowMs = Date.now();
    let sequences = dataset.sequences;
    const prefix = expKind === 'expense' ? 'EX' : 'OI';
    const seq = allocateNextDocumentNumber(sequences, expKind, prefix, fy);
    sequences = seq.updatedSequences;
    const cb =
      dataset.cashBankAccounts.find((a) => (expMode === 'cash' ? a.kind === 'cash' : a.kind !== 'cash')) ??
      dataset.cashBankAccounts[0];

    const record: ExpenseRecord = {
      id: makeBizId('exp'),
      kind: expKind,
      entryNumber: seq.nextNumber,
      financialYear: fy,
      entryDate: today,
      category: expCat.trim(),
      partyName: expParty.trim() || 'Direct',
      accountId: cb.id,
      accountName: cb.name,
      paymentMode: expMode,
      taxablePaise: paise,
      gstRatePct: 0,
      taxDirection: 'exempt',
      cgstPaise: 0,
      sgstPaise: 0,
      igstPaise: 0,
      totalPaise: paise,
      reference: expRef.trim(),
      notes: '',
      status: 'posted',
      createdByUid: actorUid,
      createdAtMs: nowMs,
    };

    const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = jeSeq.updatedSequences;
    const je = buildExpenseJournal(record, jeSeq.nextNumber, actorUid, nowMs);

    onUpdateDataset({
      ...dataset,
      expenses: [record, ...dataset.expenses],
      journals: [...dataset.journals, je],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: expKind,
          entityId: record.id,
          action: 'post',
          summary: `${expKind === 'expense' ? 'Expense' : 'Other income'} ${record.entryNumber}: ${record.category} (${formatPaiseINR(paise)})`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
    setExpAmountRs('');
    setExpParty('');
    setExpRef('');
    setShowExpModal(false);
  };

  const handleSavePayment = () => {
    const amountPaise = parseRupeesToPaise(payAmountRs);
    const party = dataset.parties.find((p) => p.id === payPartyId);
    if (amountPaise <= 0 || !party) return;
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today);
    const nowMs = Date.now();
    let sequences = dataset.sequences;
    const seq = allocateNextDocumentNumber(sequences, `payment_${payDir}`, payDir === 'in' ? 'RC' : 'PV', fy);
    sequences = seq.updatedSequences;
    const cb =
      dataset.cashBankAccounts.find((a) => (payMode === 'cash' ? a.kind === 'cash' : a.kind !== 'cash')) ??
      dataset.cashBankAccounts[0];

    // Auto-allocate oldest-first against open invoices / bills for this party
    let remaining = amountPaise;
    const allocations: PaymentRecord['allocations'] = [];
    let nextSalesDocs = dataset.salesDocs;
    let nextPurchaseDocs = dataset.purchaseDocs;

    if (payDir === 'in') {
      nextSalesDocs = dataset.salesDocs.map((d) => {
        if (remaining <= 0 || d.partyId !== party.id || d.docType !== 'invoice' || d.status !== 'posted' || d.balancePaise <= 0) {
          return d;
        }
        const alloc = Math.min(remaining, d.balancePaise);
        remaining -= alloc;
        allocations.push({ docId: d.id, docNumber: d.docNumber, docKind: 'sales_invoice', amountPaise: alloc });
        return { ...d, paidPaise: d.paidPaise + alloc, balancePaise: d.balancePaise - alloc, updatedAtMs: nowMs };
      });
    } else {
      nextPurchaseDocs = dataset.purchaseDocs.map((d) => {
        if (remaining <= 0 || d.partyId !== party.id || d.docType !== 'purchase_bill' || d.status !== 'posted' || d.balancePaise <= 0) {
          return d;
        }
        const alloc = Math.min(remaining, d.balancePaise);
        remaining -= alloc;
        allocations.push({ docId: d.id, docNumber: d.docNumber, docKind: 'purchase_bill', amountPaise: alloc });
        return { ...d, paidPaise: d.paidPaise + alloc, balancePaise: d.balancePaise - alloc, updatedAtMs: nowMs };
      });
    }

    const payRec: PaymentRecord = {
      id: makeBizId('pay'),
      direction: payDir,
      paymentNumber: seq.nextNumber,
      financialYear: fy,
      paymentDate: today,
      partyId: party.id,
      partyName: party.name,
      mode: payMode,
      accountId: cb.id,
      accountName: cb.name,
      reference: payRef.trim(),
      amountPaise,
      allocatedPaise: amountPaise - remaining,
      unallocatedAdvancePaise: remaining,
      allocations,
      idempotencyKey: makeBizId('idem'),
      notes: '',
      status: 'posted',
      createdByUid: actorUid,
      createdAtMs: nowMs,
    };

    const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = jeSeq.updatedSequences;
    const je = buildPaymentJournal(payRec, jeSeq.nextNumber, actorUid, nowMs);

    onUpdateDataset({
      ...dataset,
      salesDocs: nextSalesDocs,
      purchaseDocs: nextPurchaseDocs,
      payments: [payRec, ...dataset.payments],
      journals: [...dataset.journals, je],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: `payment_${payDir}`,
          entityId: payRec.id,
          action: 'post',
          summary: `${payDir === 'in' ? 'Payment in' : 'Payment out'} ${payRec.paymentNumber} — ${party.name} (${formatPaiseINR(amountPaise)})`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
    setPayAmountRs('');
    setPayRef('');
    setShowPayModal(false);
  };

  if (mode === 'expenses') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">{bt.expensesTitle}</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setExpKind('other_income'); setExpCat('Incentive / Misc Income'); setShowExpModal(true); }}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" /> {bt.addOtherIncome}
            </button>
            <button
              type="button"
              onClick={() => { setExpKind('expense'); setExpCat('Delivery Fuel & Logistics'); setShowExpModal(true); }}
              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> {bt.addExpense}
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2.5">{bt.docNumber}</th>
                <th className="px-3 py-2.5">{bt.date}</th>
                <th className="px-3 py-2.5">{bt.category}</th>
                <th className="px-3 py-2.5">{bt.party}</th>
                <th className="px-3 py-2.5">{bt.paymentMode}</th>
                <th className="px-3 py-2.5 text-right">{bt.total}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dataset.expenses.map((e) => (
                <tr key={e.id}>
                  <td className="px-3 py-2.5 font-mono">{e.entryNumber}</td>
                  <td className="px-3 py-2.5 text-ink-muted">{e.entryDate}</td>
                  <td className="px-3 py-2.5 font-medium">{e.category}</td>
                  <td className="px-3 py-2.5 text-ink-muted">{e.partyName}</td>
                  <td className="px-3 py-2.5 uppercase text-ink-muted">{e.paymentMode}</td>
                  <td className={`px-3 py-2.5 text-right font-semibold ${e.kind === 'expense' ? 'text-danger' : 'text-ok'}`}>
                    {e.kind === 'expense' ? '−' : '+'}{formatPaiseINR(e.totalPaise)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {showExpModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
            <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <h3 className="text-sm font-bold">{expKind === 'expense' ? bt.addExpense : bt.addOtherIncome}</h3>
                <button type="button" onClick={() => setShowExpModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
              </div>
              <input value={expCat} onChange={(e) => setExpCat(e.target.value)} placeholder={bt.category} className="w-full rounded-lg border border-line px-3 py-2" />
              <input value={expParty} onChange={(e) => setExpParty(e.target.value)} placeholder="Vendor / Payee" className="w-full rounded-lg border border-line px-3 py-2" />
              <div className="grid grid-cols-2 gap-2">
                <input value={expAmountRs} onChange={(e) => setExpAmountRs(e.target.value)} type="number" min="1" placeholder="Amount ₹" className="rounded-lg border border-line px-3 py-2" />
                <select value={expMode} onChange={(e) => setExpMode(e.target.value as PaymentMode)} className="rounded-lg border border-line bg-surface px-3 py-2">
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank">Bank</option>
                </select>
              </div>
              <input value={expRef} onChange={(e) => setExpRef(e.target.value)} placeholder={bt.referenceUtr} className="w-full rounded-lg border border-line px-3 py-2" />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowExpModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
                <button type="button" onClick={handleSaveExpense} className="rounded-lg bg-brand px-4 py-1.5 font-semibold text-white">{bt.save}</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">{bt.paymentsTitle}</h2>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => { setPayDir('out'); setShowPayModal(true); }}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" /> {bt.recordPaymentOut}
          </button>
          <button
            type="button"
            onClick={() => { setPayDir('in'); setShowPayModal(true); }}
            className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> {bt.recordPaymentIn}
          </button>
        </div>
      </div>

      {/* Cash & Bank accounts */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {dataset.cashBankAccounts.map((a) => {
          const delta = dataset.payments
            .filter((p) => p.accountId === a.id && p.status === 'posted')
            .reduce((acc, p) => acc + (p.direction === 'in' ? p.amountPaise : -p.amountPaise), 0)
            + dataset.expenses
              .filter((e) => e.accountId === a.id && e.status === 'posted')
              .reduce((acc, e) => acc + (e.kind === 'other_income' ? e.totalPaise : -e.totalPaise), 0);
          return (
            <div key={a.id} className="rounded-xl border border-line bg-surface p-4 text-xs">
              <p className="font-semibold text-ink">{a.name}</p>
              <p className="text-[11px] text-ink-muted uppercase">{a.kind} · {a.accountNumberMasked}</p>
              <p className="mt-2 text-lg font-bold text-ink tabular-nums">
                {formatPaiseINR(a.openingBalancePaise + delta)}
              </p>
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-line bg-surface overflow-x-auto">
        <table className="w-full text-left text-xs tabular-nums">
          <thead className="border-b border-line bg-surface-muted text-ink-muted">
            <tr>
              <th className="px-3 py-2.5">{bt.docNumber}</th>
              <th className="px-3 py-2.5">{bt.date}</th>
              <th className="px-3 py-2.5">{bt.party}</th>
              <th className="px-3 py-2.5">{bt.paymentMode}</th>
              <th className="px-3 py-2.5">{bt.referenceUtr}</th>
              <th className="px-3 py-2.5 text-right">{bt.total}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {dataset.payments.map((p) => (
              <tr key={p.id}>
                <td className="px-3 py-2.5 font-mono">{p.paymentNumber}</td>
                <td className="px-3 py-2.5 text-ink-muted">{p.paymentDate}</td>
                <td className="px-3 py-2.5 font-medium">{p.partyName}</td>
                <td className="px-3 py-2.5 uppercase text-ink-muted">{p.mode}</td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-ink-muted">{p.reference || '—'}</td>
                <td className={`px-3 py-2.5 text-right font-semibold ${p.direction === 'in' ? 'text-ok' : 'text-danger'}`}>
                  {p.direction === 'in' ? '+' : '−'}{formatPaiseINR(p.amountPaise)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showPayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold">{payDir === 'in' ? bt.recordPaymentIn : bt.recordPaymentOut}</h3>
              <button type="button" onClick={() => setShowPayModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            <select value={payPartyId} onChange={(e) => setPayPartyId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
              {dataset.parties.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.type})</option>)}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <input value={payAmountRs} onChange={(e) => setPayAmountRs(e.target.value)} type="number" min="1" placeholder="Amount ₹" className="rounded-lg border border-line px-3 py-2" />
              <select value={payMode} onChange={(e) => setPayMode(e.target.value as PaymentMode)} className="rounded-lg border border-line bg-surface px-3 py-2">
                <option value="upi">UPI</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank</option>
                <option value="cheque">Cheque</option>
              </select>
            </div>
            <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={bt.referenceUtr} className="w-full rounded-lg border border-line px-3 py-2" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPayModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
              <button type="button" onClick={handleSavePayment} className="rounded-lg bg-brand px-4 py-1.5 font-semibold text-white">{bt.save}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
