import { useRef, useState } from 'react';
import { ArrowLeftRight, Loader2, Plus, X } from 'lucide-react';
import type { ExpenseRecord, PaymentMode } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import {
  formatPaiseINR,
  getIndianFinancialYear,
  parseRupeesToPaise,
} from '../../utils/billing';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';

interface ExpensesPaymentsViewProps {
  mode: 'expenses' | 'payments';
  dataset: BusinessDataset;
  repo: BusinessRepository;
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  bt: BusinessStrings;
  onRefreshDataset: () => Promise<void>;
}

export function ExpensesPaymentsView({
  mode,
  dataset,
  repo,
  actorUid,
  actorName,
  postingDisabled = false,
  bt,
  onRefreshDataset,
}: ExpensesPaymentsViewProps) {
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const opIdemKeyRef = useRef('');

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

  const [showTransferModal, setShowTransferModal] = useState(false);
  const [trFromId, setTrFromId] = useState(dataset.cashBankAccounts[0]?.id ?? '');
  const [trToId, setTrToId] = useState(dataset.cashBankAccounts[1]?.id ?? dataset.cashBankAccounts[0]?.id ?? '');
  const [trAmountRs, setTrAmountRs] = useState('');
  const [trRef, setTrRef] = useState('');

  const handleSaveExpense = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official posting in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const paise = parseRupeesToPaise(expAmountRs);
    if (paise <= 0 || !expCat.trim()) {
      setErrorMsg('Category and positive amount are required.');
      return;
    }
    const cb =
      dataset.cashBankAccounts.find((a) => (expMode === 'cash' ? a.kind === 'cash' : a.kind !== 'cash')) ??
      dataset.cashBankAccounts[0];
    if (!cb) {
      setErrorMsg('No Cash/UPI/Bank account configured.');
      return;
    }

    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today, dataset.settings.fyStartMonth);
    const nowMs = Date.now();
    if (!opIdemKeyRef.current) opIdemKeyRef.current = makeBizId('idem_exp');
    const idemKey = opIdemKeyRef.current;

    const record: ExpenseRecord = {
      id: `exp_${idemKey}`,
      kind: expKind,
      entryNumber: '',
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

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postExpense({
        expense: record,
        idempotencyKey: idemKey,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted ${expKind === 'expense' ? 'Expense' : 'Other Income'} ${res.docNumber}.`);
      opIdemKeyRef.current = '';
      setExpAmountRs('');
      setExpParty('');
      setExpRef('');
      setShowExpModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post expense.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSavePayment = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official payment posting in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const amountPaise = parseRupeesToPaise(payAmountRs);
    const party = dataset.parties.find((p) => p.id === payPartyId) ?? dataset.parties[0];
    if (amountPaise <= 0 || !party) {
      setErrorMsg('Select a party and enter a positive payment amount.');
      return;
    }
    const cb =
      dataset.cashBankAccounts.find((a) => (payMode === 'cash' ? a.kind === 'cash' : a.kind !== 'cash')) ??
      dataset.cashBankAccounts[0];
    if (!cb) {
      setErrorMsg('No Cash/UPI/Bank account configured.');
      return;
    }

    const today = getIndiaDateString();
    let remaining = amountPaise;
    const allocations: Array<{ docId: string; docKind: 'sales_invoice' | 'purchase_bill'; amountPaise: number }> = [];

    if (payDir === 'in') {
      const openInvoices = [...dataset.salesDocs]
        .filter((d) => d.partyId === party.id && d.docType === 'invoice' && d.status === 'posted' && d.balancePaise > 0)
        .sort((a, b) => a.docDate.localeCompare(b.docDate));
      for (const inv of openInvoices) {
        if (remaining <= 0) break;
        const alloc = Math.min(remaining, inv.balancePaise);
        remaining -= alloc;
        allocations.push({ docId: inv.id, docKind: 'sales_invoice', amountPaise: alloc });
      }
    } else {
      const openBills = [...dataset.purchaseDocs]
        .filter((d) => d.partyId === party.id && d.docType === 'purchase_bill' && d.status === 'posted' && d.balancePaise > 0)
        .sort((a, b) => a.docDate.localeCompare(b.docDate));
      for (const bill of openBills) {
        if (remaining <= 0) break;
        const alloc = Math.min(remaining, bill.balancePaise);
        remaining -= alloc;
        allocations.push({ docId: bill.id, docKind: 'purchase_bill', amountPaise: alloc });
      }
    }

    if (!opIdemKeyRef.current) opIdemKeyRef.current = makeBizId('idem_pay');
    const idemKey = opIdemKeyRef.current;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postPayment({
        id: `pay_${idemKey}`,
        direction: payDir,
        paymentDate: today,
        party,
        mode: payMode,
        account: cb,
        reference: payRef.trim(),
        amountPaise,
        allocations,
        notes: '',
        idempotencyKey: idemKey,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted ${payDir === 'in' ? 'Receipt' : 'Payment Out'} ${res.docNumber}.`);
      opIdemKeyRef.current = '';
      setPayAmountRs('');
      setPayRef('');
      setShowPayModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post payment.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleSaveTransfer = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official cash/bank transfers in Emulator mode are blocked pending Java 21+ verification.');
      return;
    }
    const fromAcc = dataset.cashBankAccounts.find((a) => a.id === trFromId);
    const toAcc = dataset.cashBankAccounts.find((a) => a.id === trToId);
    const amountPaise = parseRupeesToPaise(trAmountRs);
    if (!fromAcc || !toAcc || fromAcc.id === toAcc.id) {
      setErrorMsg('Select two different cash/bank accounts.');
      return;
    }
    if (amountPaise <= 0) {
      setErrorMsg('Transfer amount must be positive.');
      return;
    }
    if (!opIdemKeyRef.current) opIdemKeyRef.current = makeBizId('idem_ctr');
    const idemKey = opIdemKeyRef.current;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postCashTransfer({
        id: `ctr_${idemKey}`,
        transferDate: getIndiaDateString(),
        fromAccount: fromAcc,
        toAccount: toAcc,
        amountPaise,
        reference: trRef.trim(),
        notes: `Transfer ${fromAcc.name} → ${toAcc.name}`,
        idempotencyKey: idemKey,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted account transfer ${res.docNumber}.`);
      opIdemKeyRef.current = '';
      setTrAmountRs('');
      setTrRef('');
      setShowTransferModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post cash/bank transfer.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (mode === 'expenses') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">{bt.expensesTitle}</h2>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                setExpKind('other_income');
                setExpCat('Incentive / Misc Income');
                opIdemKeyRef.current = makeBizId('idem_exp');
                setShowExpModal(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" /> {bt.addOtherIncome}
            </button>
            <button
              type="button"
              onClick={() => {
                setExpKind('expense');
                setExpCat('Delivery Fuel & Logistics');
                opIdemKeyRef.current = makeBizId('idem_exp');
                setShowExpModal(true);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" /> {bt.addExpense}
            </button>
          </div>
        </div>

        {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}
        {infoMsg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{infoMsg}</p>}

        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          {dataset.expenses.length === 0 ? (
            <p className="py-10 text-center text-xs text-ink-muted">No expenses or other income entries recorded yet.</p>
          ) : (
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
          )}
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
                <button
                  type="button"
                  disabled={submitting || postingDisabled}
                  onClick={handleSaveExpense}
                  className="inline-flex items-center gap-1 rounded-lg bg-brand px-4 py-1.5 font-semibold text-white disabled:opacity-40"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {bt.save}
                </button>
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
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              opIdemKeyRef.current = makeBizId('idem_ctr');
              setShowTransferModal(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" /> Transfer
          </button>
          <button
            type="button"
            onClick={() => {
              setPayDir('out');
              opIdemKeyRef.current = makeBizId('idem_pay');
              setShowPayModal(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium"
          >
            <Plus className="h-3.5 w-3.5" /> {bt.recordPaymentOut}
          </button>
          <button
            type="button"
            onClick={() => {
              setPayDir('in');
              opIdemKeyRef.current = makeBizId('idem_pay');
              setShowPayModal(true);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" /> {bt.recordPaymentIn}
          </button>
        </div>
      </div>

      {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}
      {infoMsg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{infoMsg}</p>}

      {/* Cash & Bank accounts */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {dataset.cashBankAccounts.map((a) => {
          const delta =
            dataset.payments
              .filter((p) => p.accountId === a.id && p.status === 'posted')
              .reduce((acc, p) => acc + (p.direction === 'in' ? p.amountPaise : -p.amountPaise), 0) +
            dataset.expenses
              .filter((e) => e.accountId === a.id && e.status === 'posted')
              .reduce((acc, e) => acc + (e.kind === 'other_income' ? e.totalPaise : -e.totalPaise), 0) +
            dataset.transfers.reduce(
              (acc, t) => acc + (t.toAccountId === a.id ? t.amountPaise : t.fromAccountId === a.id ? -t.amountPaise : 0),
              0,
            );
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
        {dataset.payments.length === 0 ? (
          <p className="py-10 text-center text-xs text-ink-muted">No receipts or supplier payments recorded yet.</p>
        ) : (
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
        )}
      </div>

      {showPayModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold">{payDir === 'in' ? bt.recordPaymentIn : bt.recordPaymentOut}</h3>
              <button type="button" onClick={() => setShowPayModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            <select value={payPartyId} onChange={(e) => setPayPartyId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
              {dataset.parties.length === 0 && <option value="">No parties yet</option>}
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
              <button
                type="button"
                disabled={submitting || postingDisabled || dataset.parties.length === 0}
                onClick={handleSavePayment}
                className="inline-flex items-center gap-1 rounded-lg bg-brand px-4 py-1.5 font-semibold text-white disabled:opacity-40"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {bt.save}
              </button>
            </div>
          </div>
        </div>
      )}

      {showTransferModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold">Cash / Bank / UPI Account Transfer</h3>
              <button type="button" onClick={() => setShowTransferModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={trFromId} onChange={(e) => setTrFromId(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
                {dataset.cashBankAccounts.map((a) => <option key={a.id} value={a.id}>From: {a.name}</option>)}
              </select>
              <select value={trToId} onChange={(e) => setTrToId(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
                {dataset.cashBankAccounts.map((a) => <option key={a.id} value={a.id}>To: {a.name}</option>)}
              </select>
            </div>
            <input value={trAmountRs} onChange={(e) => setTrAmountRs(e.target.value)} type="number" min="1" placeholder="Amount ₹" className="w-full rounded-lg border border-line px-3 py-2" />
            <input value={trRef} onChange={(e) => setTrRef(e.target.value)} placeholder="Reference / Deposit slip" className="w-full rounded-lg border border-line px-3 py-2" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowTransferModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
              <button
                type="button"
                disabled={submitting || postingDisabled}
                onClick={handleSaveTransfer}
                className="inline-flex items-center gap-1 rounded-lg bg-brand px-4 py-1.5 font-semibold text-white disabled:opacity-40"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Post Transfer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
