import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, RotateCcw } from 'lucide-react';
import type { JournalEntry } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import { formatPaiseINR } from '../../utils/billing';
import {
  computeBalanceSheet,
  computeCashFlow,
  computeGstPrepReport,
  computeProfitAndLoss,
  computeTrialBalance,
} from '../../utils/accounting';
import { getIndiaDateString } from '../../utils/routes';

interface AccountingGstViewProps {
  dataset: BusinessDataset;
  repo: BusinessRepository;
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  bt: BusinessStrings;
  onRefreshDataset: () => Promise<void>;
}

export function AccountingGstView({
  dataset,
  repo,
  actorUid,
  actorName,
  postingDisabled = false,
  bt,
  onRefreshDataset,
}: AccountingGstViewProps) {
  const [tab, setTab] = useState<'tb' | 'pnl' | 'bs' | 'cf' | 'journals' | 'coa' | 'gst'>('pnl');
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [reversingId, setReversingId] = useState<string | null>(null);

  const tb = useMemo(() => computeTrialBalance(dataset.accounts, dataset.journals), [dataset.accounts, dataset.journals]);
  const pnl = useMemo(() => computeProfitAndLoss(dataset.accounts, dataset.journals), [dataset.accounts, dataset.journals]);
  const bs = useMemo(() => computeBalanceSheet(dataset.accounts, dataset.journals), [dataset.accounts, dataset.journals]);
  const cf = useMemo(() => computeCashFlow(dataset.journals), [dataset.journals]);
  const gst = useMemo(() => computeGstPrepReport(dataset.salesDocs, dataset.purchaseDocs), [dataset.salesDocs, dataset.purchaseDocs]);

  const handleReverseJournal = async (je: JournalEntry) => {
    if (je.status === 'reversed' || je.reversalOfId || reversingId) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Journal reversal in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    setReversingId(je.id);
    try {
      const res = await repo.reverseJournal({
        originalJournalId: je.id,
        reversalDate: getIndiaDateString(),
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted reversal journal ${res.docNumber} for ${je.entryNumber}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reverse journal.');
    } finally {
      setReversingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">{bt.accountingTitle}</h2>
        <span className={`inline-flex items-center gap-1 text-xs font-medium ${tb.balanced && bs.balanced ? 'text-ok' : 'text-danger'}`}>
          {tb.balanced && bs.balanced ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
          TB & BS: {tb.balanced && bs.balanced ? bt.balancedStatus : bt.unbalancedWarning}
        </span>
      </div>

      {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}
      {infoMsg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{infoMsg}</p>}

      <div className="flex flex-wrap gap-2">
        {([
          ['pnl', bt.tabProfitLoss],
          ['bs', bt.tabBalanceSheet],
          ['tb', bt.tabTrialBalance],
          ['cf', bt.tabCashFlow],
          ['gst', bt.tabGstPrep],
          ['journals', bt.tabJournals],
          ['coa', bt.tabCoa],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              tab === key ? 'bg-brand-dark text-white' : 'border border-line bg-surface text-ink-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'pnl' && (
        <div className="max-w-xl rounded-xl border border-line bg-surface p-5 space-y-2 text-xs tabular-nums">
          <h3 className="text-sm font-bold text-ink pb-2 border-b border-line">{bt.tabProfitLoss}</h3>
          <div className="flex justify-between"><span>Sales Revenue</span><span>{formatPaiseINR(pnl.salesRevenuePaise)}</span></div>
          <div className="flex justify-between text-danger"><span>Less: Sales Returns</span><span>−{formatPaiseINR(pnl.salesReturnsPaise)}</span></div>
          <div className="flex justify-between font-semibold border-t border-line pt-1.5"><span>Net Sales</span><span>{formatPaiseINR(pnl.netSalesPaise)}</span></div>
          <div className="flex justify-between text-ink-muted"><span>Less: {bt.cogs}</span><span>−{formatPaiseINR(pnl.cogsPaise)}</span></div>
          <div className="flex justify-between font-semibold border-t border-line pt-1.5"><span>{bt.grossProfit}</span><span>{formatPaiseINR(pnl.grossProfitPaise)}</span></div>
          <div className="flex justify-between"><span>Add: Other Income</span><span>+{formatPaiseINR(pnl.otherIncomePaise)}</span></div>
          <div className="flex justify-between text-ink-muted"><span>Less: Operating Expenses</span><span>−{formatPaiseINR(pnl.operatingExpensesPaise)}</span></div>
          {pnl.inventoryAdjustmentPaise !== 0 && (
            <div className="flex justify-between text-ink-muted"><span>Inventory Adjustment</span><span>−{formatPaiseINR(pnl.inventoryAdjustmentPaise)}</span></div>
          )}
          <div className={`flex justify-between border-t border-ink/20 pt-2 text-sm font-bold ${pnl.netProfitPaise >= 0 ? 'text-ok' : 'text-danger'}`}>
            <span>{bt.netProfit}</span>
            <span>{formatPaiseINR(pnl.netProfitPaise)}</span>
          </div>
        </div>
      )}

      {tab === 'bs' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 text-xs tabular-nums">
          <div className="rounded-xl border border-line bg-surface p-4 space-y-2">
            <h3 className="text-sm font-bold text-ink border-b border-line pb-2">{bt.assets}</h3>
            {bs.assets.map((r) => (
              <div key={r.accountId} className="flex justify-between">
                <span>{r.code} · {r.name}</span>
                <span>{formatPaiseINR(r.debitPaise - r.creditPaise)}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-ink/20 pt-2 font-bold text-sm">
              <span>Total {bt.assets}</span>
              <span>{formatPaiseINR(bs.totalAssetsPaise)}</span>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-4 space-y-2">
            <h3 className="text-sm font-bold text-ink border-b border-line pb-2">{bt.liabilities} & {bt.equity}</h3>
            {bs.liabilities.map((r) => (
              <div key={r.accountId} className="flex justify-between">
                <span>{r.code} · {r.name}</span>
                <span>{formatPaiseINR(r.creditPaise - r.debitPaise)}</span>
              </div>
            ))}
            {bs.equity.map((r) => (
              <div key={r.accountId} className="flex justify-between">
                <span>{r.code} · {r.name}</span>
                <span>{formatPaiseINR(r.creditPaise - r.debitPaise)}</span>
              </div>
            ))}
            <div className="flex justify-between text-ok font-medium">
              <span>Current Period {bt.netProfit}</span>
              <span>{formatPaiseINR(bs.currentProfitPaise)}</span>
            </div>
            <div className="flex justify-between border-t border-ink/20 pt-2 font-bold text-sm">
              <span>Total {bt.liabilities} + {bt.equity}</span>
              <span>{formatPaiseINR(bs.totalEquityAndLiabilitiesPaise)}</span>
            </div>
          </div>
        </div>
      )}

      {tab === 'tb' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Account</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2 text-right">{bt.debit}</th>
                <th className="px-3 py-2 text-right">{bt.credit}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {tb.rows.map((r) => (
                <tr key={r.accountId}>
                  <td className="px-3 py-2 font-mono">{r.code}</td>
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-3 py-2 capitalize text-ink-muted">{r.type}</td>
                  <td className="px-3 py-2 text-right">{r.netDebitPaise > 0 ? formatPaiseINR(r.netDebitPaise) : '—'}</td>
                  <td className="px-3 py-2 text-right">{r.netCreditPaise > 0 ? formatPaiseINR(r.netCreditPaise) : '—'}</td>
                </tr>
              ))}
              <tr className="bg-surface-muted font-bold">
                <td colSpan={3} className="px-3 py-2">Total</td>
                <td className="px-3 py-2 text-right">{formatPaiseINR(tb.totalDebitPaise)}</td>
                <td className="px-3 py-2 text-right">{formatPaiseINR(tb.totalCreditPaise)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {tab === 'cf' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs tabular-nums">
          <div className="rounded-xl border border-line bg-surface p-4">
            <p className="text-ink-muted">Cash & Bank Inflows</p>
            <p className="mt-1 text-xl font-bold text-ok">{formatPaiseINR(cf.inflowsPaise)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4">
            <p className="text-ink-muted">Cash & Bank Outflows</p>
            <p className="mt-1 text-xl font-bold text-danger">{formatPaiseINR(cf.outflowsPaise)}</p>
          </div>
          <div className="rounded-xl border border-line bg-surface p-4">
            <p className="text-ink-muted">Closing Cash + Bank</p>
            <p className="mt-1 text-xl font-bold text-ink">{formatPaiseINR(cf.closingCashBankPaise)}</p>
          </div>
        </div>
      )}

      {tab === 'gst' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-xs text-warn">
            <p className="font-semibold">{bt.gstDisclaimer}</p>
            <p className="mt-0.5">{bt.noFakeEinvoiceNote}</p>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs tabular-nums">
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-ink-muted">{bt.outwardSupplies}</p>
              <p className="mt-1 text-lg font-bold">{formatPaiseINR(gst.outwardTotalTaxPaise)}</p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-ink-muted">{bt.inwardItc}</p>
              <p className="mt-1 text-lg font-bold text-ok">{formatPaiseINR(gst.inwardItcEstimatePaise)}</p>
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-ink-muted">{bt.netGstEstimate}</p>
              <p className="mt-1 text-lg font-bold text-brand">{formatPaiseINR(gst.netEstimatedPayablePaise)}</p>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface overflow-x-auto">
            <h3 className="px-3 py-2 text-xs font-semibold text-ink border-b border-line">{bt.hsnSummaryTitle}</h3>
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-3 py-2">{bt.hsnSac}</th>
                  <th className="px-3 py-2 text-right">{bt.qty}</th>
                  <th className="px-3 py-2 text-right">{bt.taxable}</th>
                  <th className="px-3 py-2 text-right">CGST</th>
                  <th className="px-3 py-2 text-right">SGST</th>
                  <th className="px-3 py-2 text-right">IGST</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {gst.hsnSummary.map((h) => (
                  <tr key={`${h.hsnSac}_${h.unit}`}>
                    <td className="px-3 py-2 font-mono">{h.hsnSac}</td>
                    <td className="px-3 py-2 text-right">{h.qty} {h.unit}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(h.taxablePaise)}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(h.cgstPaise)}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(h.sgstPaise)}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(h.igstPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journals' && (
        <div className="space-y-3">
          {[...dataset.journals].reverse().map((je) => (
            <div key={je.id} className="rounded-xl border border-line bg-surface p-3.5 text-xs space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-semibold text-ink">{je.entryNumber}</span>
                  <span className="text-ink-muted"> · {je.entryDate} · {je.description}</span>
                </div>
                <div className="flex items-center gap-2">
                  {je.status === 'reversed' ? (
                    <span className="rounded bg-warn-soft px-2 py-0.5 text-[10px] font-medium text-warn">{bt.reversedLabel}</span>
                  ) : (
                    !je.reversalOfId && (
                      <button
                        type="button"
                        onClick={() => handleReverseJournal(je)}
                        className="inline-flex items-center gap-1 rounded border border-line px-2 py-0.5 text-[11px] hover:border-danger hover:text-danger"
                      >
                        <RotateCcw className="h-3 w-3" /> {bt.reverseEntry}
                      </button>
                    )
                  )}
                </div>
              </div>
              <div className="grid grid-cols-1 divide-y divide-line tabular-nums">
                {je.lines.map((l, idx) => (
                  <div key={`${je.id}_${idx}`} className="flex justify-between py-1">
                    <span>{l.accountCode} · {l.accountName}</span>
                    <div className="flex gap-6">
                      <span className="w-24 text-right">{l.debitPaise > 0 ? formatPaiseINR(l.debitPaise) : ''}</span>
                      <span className="w-24 text-right">{l.creditPaise > 0 ? formatPaiseINR(l.creditPaise) : ''}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'coa' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Account Name</th>
                <th className="px-3 py-2">Type</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dataset.accounts.map((a) => (
                <tr key={a.id}>
                  <td className="px-3 py-2 font-mono">{a.code}</td>
                  <td className="px-3 py-2 font-medium">{a.name}</td>
                  <td className="px-3 py-2 capitalize text-ink-muted">{a.type}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
