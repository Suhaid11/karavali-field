import { AlertTriangle, CheckCircle2, Clock, Download, IndianRupee } from 'lucide-react';
import type { RoutePlan } from '../types';
import type { Translations } from '../i18n/translations';
import type { QueuedOperation } from '../utils/offlineQueue';
import {
  buildDailyCloseoutSummary,
  formatINR,
  type SheetRow,
} from '../utils/sales';

interface DailyCloseoutViewProps {
  t: Translations;
  rows: SheetRow[];
  routes: RoutePlan[];
  fromDate: string;
  toDate: string;
  salesmanFilter: string;
  routeFilter: string;
  offlineOperations: QueuedOperation[];
  loadingRecords?: boolean;
  loadError?: string | null;
  recordsTruncated?: boolean;
  onInspectSalesman: (salesmanUid: string) => void;
  onExportExcel: () => void;
  onExportJson: () => void;
}

export function DailyCloseoutView({
  t,
  rows,
  routes,
  fromDate,
  toDate,
  salesmanFilter,
  routeFilter,
  offlineOperations,
  loadingRecords = false,
  loadError = null,
  recordsTruncated = false,
  onInspectSalesman,
  onExportExcel,
  onExportJson,
}: DailyCloseoutViewProps) {
  const hideTotals = loadingRecords || Boolean(loadError);
  const summary = buildDailyCloseoutSummary(rows, {
    routes,
    fromDate,
    toDate,
    salesmanFilter,
    routeFilter,
  });

  const unsyncedOps = offlineOperations.filter((o) => o.state !== 'synced');
  const failedSyncOps = unsyncedOps.filter(
    (o) => o.state === 'failed' || o.state === 'requires_attention',
  );

  const reconTotal =
    summary.reconciliation.outstandingSales.length +
    summary.reconciliation.unusualPayments.length +
    summary.reconciliation.incompleteVisits.length +
    summary.reconciliation.flaggedVisits.length +
    unsyncedOps.length;

  return (
    <div className="space-y-5" data-testid="daily-closeout-view">
      {/* Header + Export controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-ink">{t.closeoutTitle}</h2>
          <p className="text-xs text-ink-muted mt-0.5">{t.closeoutSubtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportJson}
            disabled={hideTotals}
            data-testid="export-json-btn"
            className="min-h-[40px] px-3.5 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 text-brand shrink-0" />
            <span>{t.exportJsonSnapshot}</span>
          </button>
          <button
            type="button"
            onClick={onExportExcel}
            disabled={rows.length === 0 || hideTotals}
            className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5 shrink-0" />
            <span>{t.downloadExcel}</span>
          </button>
        </div>
      </div>

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">{t.totalSale}</div>
          <div className="text-2xl font-bold text-ink tabular-nums mt-0.5" data-testid="closeout-total-sale">
            {hideTotals ? '—' : formatINR(summary.totalSale)}
          </div>
          {recordsTruncated && !hideTotals && (
            <div className="text-[11px] text-warn mt-1">{t.sheetTruncatedWarning}</div>
          )}
        </div>
        <div className="rounded-2xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">{t.totalCash}</div>
          <div className="text-2xl font-bold text-ok tabular-nums mt-0.5">
            {hideTotals ? '—' : formatINR(summary.totalCash)}
          </div>
        </div>
        <div className="rounded-2xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">{t.totalUpi}</div>
          <div className="text-2xl font-bold text-brand tabular-nums mt-0.5">
            {hideTotals ? '—' : formatINR(summary.totalUpi)}
          </div>
        </div>
        <div className="rounded-2xl bg-surface border border-line p-4">
          <div className="text-xs text-ink-muted">{t.totalBalance}</div>
          <div
            className={`text-2xl font-bold tabular-nums mt-0.5 ${
              summary.totalBalance > 0 && !hideTotals ? 'text-warn' : 'text-ink'
            }`}
          >
            {hideTotals ? '—' : formatINR(summary.totalBalance)}
          </div>
        </div>
      </div>

      {/* Operations KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-xs text-ink-muted">{t.metricCompletedVisits}</div>
          <div className="text-xl font-bold text-ok tabular-nums mt-0.5">{summary.completedVisits}</div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-xs text-ink-muted">{t.metricNoSaleVisits}</div>
          <div className="text-xl font-bold text-warn tabular-nums mt-0.5">{summary.noSaleVisits}</div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-xs text-ink-muted">{t.metricSkippedVisits}</div>
          <div className="text-xl font-bold text-ink-muted tabular-nums mt-0.5">{summary.skippedVisits}</div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-xs text-ink-muted">{t.metricAssignedStops}</div>
          <div className="text-xl font-bold text-ink tabular-nums mt-0.5">
            {summary.assignedStops !== null ? summary.assignedStops : '—'}
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5 col-span-2 sm:col-span-1">
          <div className="text-xs text-ink-muted">{t.metricCompletionPct}</div>
          <div className="text-xl font-bold text-brand tabular-nums mt-0.5">
            {summary.completionPct !== null ? `${summary.completionPct}%` : '—'}
          </div>
        </div>
      </div>

      {/* Per-salesman breakdown */}
      <section className="rounded-2xl bg-surface border border-line overflow-hidden">
        <div className="px-4 py-3.5 border-b border-line flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">{t.salesBySalesmanTitle}</h3>
            <p className="text-xs text-ink-muted">{t.salesmanBreakdownHint}</p>
          </div>
        </div>

        {summary.bySalesman.length === 0 ? (
          <div className="p-8 text-center text-xs text-ink-muted">{t.noSheetRows}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-surface-muted/70 border-b border-line text-ink-muted font-semibold">
                  <th className="py-2.5 px-4 whitespace-nowrap">{t.colSalesman}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.visitedLabel}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.visitStatusNoSale}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.skippedLabel}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.flaggedLabel}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colSale}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colCash}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colUpi}</th>
                  <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.colBalance}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {summary.bySalesman.map((row) => (
                  <tr
                    key={row.salesmanUid}
                    onClick={() => onInspectSalesman(row.salesmanUid)}
                    className="hover:bg-brand-soft/40 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4 font-semibold text-brand underline-offset-2 hover:underline whitespace-nowrap">
                      {row.salesmanName}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-ok font-semibold">
                      {row.completedVisits}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-warn">
                      {row.noSaleVisits}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-ink-muted">
                      {row.skippedVisits}
                    </td>
                    <td className="py-3 px-3 text-right tabular-nums text-warn font-semibold">
                      {row.flaggedVisits || '—'}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-ink">
                      {formatINR(row.saleAmount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-ok">
                      {formatINR(row.cashAmount)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-brand">
                      {formatINR(row.upiAmount)}
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono tabular-nums font-semibold ${
                        row.balanceAmount > 0 ? 'text-warn' : 'text-ink-muted'
                      }`}
                    >
                      {formatINR(row.balanceAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Sales by Day + Reconciliation side-by-side on desktop */}
      <div className="grid lg:grid-cols-2 gap-4">
        <section className="rounded-2xl bg-surface border border-line overflow-hidden">
          <div className="px-4 py-3.5 border-b border-line">
            <h3 className="text-sm font-bold text-ink">{t.salesByDayTitle}</h3>
          </div>
          {summary.byDay.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted">{t.noSheetRows}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-surface-muted/70 border-b border-line text-ink-muted font-semibold">
                    <th className="py-2.5 px-4 whitespace-nowrap">{t.colDate}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap capitalize">{t.rowsLabel}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colSale}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colCash}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">{t.colUpi}</th>
                    <th className="py-2.5 px-4 text-right whitespace-nowrap">{t.colBalance}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {summary.byDay.map((d) => (
                    <tr key={d.routeDate}>
                      <td className="py-2.5 px-4 font-mono tabular-nums text-ink whitespace-nowrap">
                        {d.routeDate}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums text-ink-muted">
                        {d.visitCount}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-ink">
                        {formatINR(d.saleAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ok">
                        {formatINR(d.cashAmount)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-brand">
                        {formatINR(d.upiAmount)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-warn font-semibold">
                        {formatINR(d.balanceAmount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-2xl bg-surface border border-line overflow-hidden">
          <div className="px-4 py-3.5 border-b border-line flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">{t.reconciliationTitle}</h3>
            <span className="text-xs font-semibold tabular-nums text-ink-muted">
              {reconTotal === 0 ? (
                <span className="inline-flex items-center gap-1 text-ok">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  0
                </span>
              ) : (
                <span className="text-warn">{reconTotal}</span>
              )}
            </span>
          </div>

          <div className="divide-y divide-line text-xs">
            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <IndianRupee className="h-4 w-4 text-warn shrink-0" />
                <span>{t.reconOutstandingBalances}</span>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  summary.reconciliation.outstandingSales.length > 0 ? 'text-warn' : 'text-ink-muted'
                }`}
              >
                {summary.reconciliation.outstandingSales.length}
              </span>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <AlertTriangle className="h-4 w-4 text-danger shrink-0" />
                <span>{t.reconUnusualPayments}</span>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  summary.reconciliation.unusualPayments.length > 0 ? 'text-danger' : 'text-ink-muted'
                }`}
              >
                {summary.reconciliation.unusualPayments.length}
              </span>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <Clock className="h-4 w-4 text-warn shrink-0" />
                <span>{t.reconIncompleteVisits}</span>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  summary.reconciliation.incompleteVisits.length > 0 ? 'text-warn' : 'text-ink-muted'
                }`}
              >
                {summary.reconciliation.incompleteVisits.length}
              </span>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <AlertTriangle className="h-4 w-4 text-warn shrink-0" />
                <span>{t.reconFlaggedVisits}</span>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  summary.reconciliation.flaggedVisits.length > 0 ? 'text-warn' : 'text-ink-muted'
                }`}
              >
                {summary.reconciliation.flaggedVisits.length}
              </span>
            </div>

            <div className="px-4 py-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <AlertTriangle
                  className={`h-4 w-4 shrink-0 ${failedSyncOps.length > 0 ? 'text-danger' : 'text-ink-muted'}`}
                />
                <span>{t.reconFailedSyncs}</span>
              </div>
              <span
                className={`font-bold tabular-nums ${
                  unsyncedOps.length > 0 ? (failedSyncOps.length > 0 ? 'text-danger' : 'text-warn') : 'text-ink-muted'
                }`}
              >
                {unsyncedOps.length}
              </span>
            </div>

            {reconTotal === 0 && (
              <div className="px-4 py-4 text-center text-ok font-medium">{t.reconNone}</div>
            )}
          </div>
        </section>
      </div>

      {/* Honest backup disclaimer */}
      <p className="text-[11px] text-ink-muted leading-relaxed">{t.exportJsonDisclaimer}</p>
    </div>
  );
}
