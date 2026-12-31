import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CheckCircle2, ExternalLink, Table2 } from 'lucide-react';
import type { EChartsCoreOption } from 'echarts/core';
import type { AppUser, RoutePlan } from '../../types';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { SheetRow } from '../../utils/sales';
import { buildFieldAnalytics, resolveDatePreset, type DatePresetKey } from '../../utils/analytics';
import { computeAgeingSummary, formatPaiseINR } from '../../utils/billing';
import { buildItemStockSummaries } from '../../utils/inventory';
import { computeBalanceSheet, computeProfitAndLoss } from '../../utils/accounting';
import * as XLSX from 'xlsx';
import { buildDistributorSalesReport } from '../../utils/distributorOps';
import { getIndiaDateString } from '../../utils/routes';
import { EChartBox } from './EChartBox';

interface BusinessAnalyticsViewProps {
  dataset: BusinessDataset;
  sheetRows: SheetRow[];
  routes: RoutePlan[];
  users: AppUser[];
  bt: BusinessStrings;
  onDrillToSheet: () => void;
  onNavigateSection: (section: string) => void;
}

export function BusinessAnalyticsView({
  dataset,
  sheetRows,
  routes,
  users,
  bt,
  onDrillToSheet,
  onNavigateSection,
}: BusinessAnalyticsViewProps) {
  const [preset, setPreset] = useState<DatePresetKey>('last_7');
  const [salesmanFilter, setSalesmanFilter] = useState<string>('all');
  const [routeFilter, setRouteFilter] = useState<string>('all');
  const [showTable, setShowTable] = useState<boolean>(false);

  const { fromDate, toDate } = useMemo(() => resolveDatePreset(preset), [preset]);
  const todayIst = getIndiaDateString();

  const analytics = useMemo(
    () =>
      buildFieldAnalytics(sheetRows, {
        fromDate,
        toDate,
        salesmanFilter,
        routeFilter,
        routes,
      }),
    [sheetRows, fromDate, toDate, salesmanFilter, routeFilter, routes],
  );

  const accountingSummary = useMemo(() => {
    const pnl = computeProfitAndLoss(dataset.accounts, dataset.journals);
    const bs = computeBalanceSheet(dataset.accounts, dataset.journals);
    const postedInvoices = dataset.salesDocs.filter(
      (d) => d.docType === 'invoice' && d.status === 'posted',
    );
    const postedBills = dataset.purchaseDocs.filter(
      (d) => d.docType === 'purchase_bill' && d.status === 'posted',
    );
    const invoicedTotalPaise = postedInvoices.reduce((a, d) => a + d.grandTotalPaise, 0);
    const recAgeing = computeAgeingSummary(postedInvoices, todayIst);
    const payAgeing = computeAgeingSummary(postedBills, todayIst);
    const stockSummaries = buildItemStockSummaries(dataset.items, dataset.stockMovements);
    const stockValuePaise = stockSummaries.reduce((a, s) => a + s.totalValuePaise, 0);
    const lowStockCount = stockSummaries.filter((s) => s.stockStatus !== 'ok').length;

    const expByCatMap = new Map<string, number>();
    for (const e of dataset.expenses) {
      if (e.kind !== 'expense' || e.status !== 'posted') continue;
      expByCatMap.set(e.category, (expByCatMap.get(e.category) ?? 0) + e.totalPaise);
    }
    const expByCat = Array.from(expByCatMap.entries())
      .map(([name, valuePaise]) => ({ name, valuePaise }))
      .sort((a, b) => b.valuePaise - a.valuePaise);

    return {
      pnl,
      bs,
      invoicedTotalPaise,
      recAgeing,
      payAgeing,
      stockValuePaise,
      lowStockCount,
      expByCat,
    };
  }, [dataset, todayIst]);

  const salesmen = useMemo(
    () => users.filter((u) => u.role === 'salesman' || u.active),
    [users],
  );

  const trendOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, textStyle: { color: '#42526B', fontSize: 12 } },
      grid: { top: 20, left: 52, right: 16, bottom: 42 },
      xAxis: {
        type: 'category',
        data: analytics.dailySeries.map((d) => d.date.slice(5)),
        axisLine: { lineStyle: { color: '#D4DCE6' } },
        axisLabel: { color: '#42526B', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#E9EEF5' } },
        axisLabel: {
          color: '#42526B',
          fontSize: 11,
          formatter: (v: number) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`,
        },
      },
      series: [
        {
          name: bt.kpiFieldSales,
          type: 'line',
          smooth: 0.2,
          data: analytics.dailySeries.map((d) => d.salePaise / 100),
          itemStyle: { color: '#0B57D0' },
          lineStyle: { width: 2.5 },
          areaStyle: { color: 'rgba(11, 87, 208, 0.08)' },
        },
        {
          name: bt.upi,
          type: 'bar',
          stack: 'coll',
          data: analytics.dailySeries.map((d) => d.upiPaise / 100),
          itemStyle: { color: '#067647' },
          barMaxWidth: 22,
        },
        {
          name: bt.cash,
          type: 'bar',
          stack: 'coll',
          data: analytics.dailySeries.map((d) => d.cashPaise / 100),
          itemStyle: { color: '#0B1F3A' },
          barMaxWidth: 22,
        },
      ],
    }),
    [analytics.dailySeries, bt],
  );

  const paymentDonutOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'item', valueFormatter: (v: unknown) => formatPaiseINR(Math.round(Number(v) * 100)) },
      legend: { bottom: 0, textStyle: { color: '#42526B', fontSize: 12 } },
      series: [
        {
          type: 'pie',
          radius: ['52%', '74%'],
          center: ['50%', '44%'],
          avoidLabelOverlap: true,
          label: { show: false },
          data: [
            { value: analytics.totalCashPaise / 100, name: bt.cash, itemStyle: { color: '#0B1F3A' } },
            { value: analytics.totalUpiPaise / 100, name: bt.upi, itemStyle: { color: '#067647' } },
            { value: analytics.totalBalancePaise / 100, name: bt.balance, itemStyle: { color: '#A14A00' } },
          ].filter((d) => d.value > 0),
        },
      ],
    }),
    [analytics.totalCashPaise, analytics.totalUpiPaise, analytics.totalBalancePaise, bt],
  );

  const ageingOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'axis', valueFormatter: (v: unknown) => formatPaiseINR(Math.round(Number(v) * 100)) },
      legend: { bottom: 0, textStyle: { color: '#42526B', fontSize: 12 } },
      grid: { top: 20, left: 52, right: 16, bottom: 42 },
      xAxis: {
        type: 'category',
        data: ['Current', '1–30d', '31–60d', '61–90d', '>90d'],
        axisLabel: { color: '#42526B', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        splitLine: { lineStyle: { color: '#E9EEF5' } },
        axisLabel: {
          color: '#42526B',
          fontSize: 11,
          formatter: (v: number) => `₹${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`,
        },
      },
      series: [
        {
          name: bt.kpiReceivables,
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#0B57D0' },
          data: [
            accountingSummary.recAgeing.currentPaise / 100,
            accountingSummary.recAgeing.days1To30Paise / 100,
            accountingSummary.recAgeing.days31To60Paise / 100,
            accountingSummary.recAgeing.days61To90Paise / 100,
            accountingSummary.recAgeing.days90PlusPaise / 100,
          ],
        },
        {
          name: bt.kpiPayables,
          type: 'bar',
          barMaxWidth: 24,
          itemStyle: { color: '#B42318' },
          data: [
            accountingSummary.payAgeing.currentPaise / 100,
            accountingSummary.payAgeing.days1To30Paise / 100,
            accountingSummary.payAgeing.days31To60Paise / 100,
            accountingSummary.payAgeing.days61To90Paise / 100,
            accountingSummary.payAgeing.days90PlusPaise / 100,
          ],
        },
      ],
    }),
    [accountingSummary.recAgeing, accountingSummary.payAgeing, bt],
  );

  const visitStackOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'axis' },
      legend: { bottom: 0, textStyle: { color: '#42526B', fontSize: 12 } },
      grid: { top: 20, left: 36, right: 16, bottom: 42 },
      xAxis: {
        type: 'category',
        data: analytics.dailySeries.map((d) => d.date.slice(5)),
        axisLabel: { color: '#42526B', fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: '#E9EEF5' } },
        axisLabel: { color: '#42526B', fontSize: 11 },
      },
      series: [
        { name: bt.visited, type: 'bar', stack: 'v', itemStyle: { color: '#067647' }, data: analytics.dailySeries.map((d) => d.visited) },
        { name: bt.noSale, type: 'bar', stack: 'v', itemStyle: { color: '#A14A00' }, data: analytics.dailySeries.map((d) => d.noSale) },
        { name: bt.skipped, type: 'bar', stack: 'v', itemStyle: { color: '#B42318' }, data: analytics.dailySeries.map((d) => d.skipped) },
        { name: bt.open, type: 'bar', stack: 'v', itemStyle: { color: '#0B57D0' }, data: analytics.dailySeries.map((d) => d.open) },
      ],
    }),
    [analytics.dailySeries, bt],
  );

  const salesmanBarOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'axis', valueFormatter: (v: unknown) => formatPaiseINR(Math.round(Number(v) * 100)) },
      grid: { top: 12, left: 100, right: 24, bottom: 24 },
      xAxis: { type: 'value', splitLine: { lineStyle: { color: '#E9EEF5' } }, axisLabel: { color: '#42526B', fontSize: 11 } },
      yAxis: { type: 'category', data: analytics.bySalesman.map((s) => s.salesmanName), axisLabel: { color: '#0B1220', fontSize: 12 } },
      series: [
        {
          name: bt.kpiFieldSales,
          type: 'bar',
          barMaxWidth: 22,
          itemStyle: { color: '#0B57D0' },
          data: analytics.bySalesman.map((s) => s.salePaise / 100),
        },
      ],
    }),
    [analytics.bySalesman, bt],
  );

  const expenseOption = useMemo<EChartsCoreOption>(
    () => ({
      aria: { enabled: true },
      tooltip: { trigger: 'item', valueFormatter: (v: unknown) => formatPaiseINR(Math.round(Number(v) * 100)) },
      legend: { bottom: 0, textStyle: { color: '#42526B', fontSize: 11 } },
      series: [
        {
          type: 'pie',
          radius: ['46%', '70%'],
          center: ['50%', '42%'],
          label: { show: false },
          data: accountingSummary.expByCat.map((e, i) => ({
            name: e.name,
            value: e.valuePaise / 100,
            itemStyle: { color: ['#0B1F3A', '#A14A00', '#0B57D0', '#067647', '#B42318'][i % 5] },
          })),
        },
      ],
    }),
    [accountingSummary.expByCat],
  );

  const deltaText = (delta: { deltaPct: number | null }) => {
    if (delta.deltaPct === null) {
      return <span className="text-xs text-ink-muted">{bt.noPriorData}</span>;
    }
    const up = delta.deltaPct >= 0;
    return (
      <span className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${up ? 'text-ok' : 'text-danger'}`}>
        {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
        {Math.abs(delta.deltaPct)}% {bt.vsPreviousPeriod}
      </span>
    );
  };

  return (
    <div className="min-w-0 w-full space-y-5">
      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['today', bt.presetToday],
            ['yesterday', bt.presetYesterday],
            ['last_7', bt.presetLast7],
            ['last_30', bt.presetLast30],
            ['this_month', bt.presetThisMonth],
            ['prev_month', bt.presetPrevMonth],
          ] as Array<[DatePresetKey, string]>).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setPreset(key)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                preset === key
                  ? 'bg-brand text-white'
                  : 'bg-surface-muted text-ink-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={bt.allSalesmen}
            value={salesmanFilter}
            onChange={(e) => setSalesmanFilter(e.target.value)}
            className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">{bt.allSalesmen}</option>
            {salesmen.map((u) => (
              <option key={u.uid} value={u.uid}>{u.displayName}</option>
            ))}
          </select>

          <select
            aria-label={bt.allRoutes}
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink"
          >
            <option value="all">{bt.allRoutes}</option>
            {routes.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setShowTable((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted whitespace-nowrap"
          >
            <Table2 className="h-3.5 w-3.5" />
            {bt.dataTableToggle}
          </button>
        </div>
      </div>

      {/* Period metadata line (zero pills) */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-ink-muted">
        <div className="flex flex-wrap items-center gap-2 tabular-nums">
          <span>{fromDate} → {toDate} (IST)</span>
          <span>·</span>
          <span>{analytics.visitCount} visits</span>
          {analytics.reconciledWithCloseout && (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-1 text-ok font-medium">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {bt.reconciledBadge}
              </span>
            </>
          )}
        </div>
        <button
          type="button"
          onClick={onDrillToSheet}
          className="inline-flex items-center gap-1 font-medium text-brand hover:underline whitespace-nowrap"
        >
          {bt.openSheetDrilldown}
          <ExternalLink className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Field Sales KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiFieldSales}</p>
          <p className="mt-1 text-xl font-bold text-ink tabular-nums">{formatPaiseINR(analytics.totalSalePaise)}</p>
          <div className="mt-1">{deltaText(analytics.saleDelta)}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiCollected}</p>
          <p className="mt-1 text-xl font-bold text-ok tabular-nums">
            {formatPaiseINR(analytics.totalCashPaise + analytics.totalUpiPaise)}
          </p>
          <div className="mt-1">{deltaText(analytics.collectionDelta)}</div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiOutstanding}</p>
          <p className="mt-1 text-xl font-bold text-warn tabular-nums">{formatPaiseINR(analytics.totalBalancePaise)}</p>
          <p className="mt-1 text-xs text-ink-muted tabular-nums">
            {analytics.collectionRatePct !== null ? `${analytics.collectionRatePct}% collected` : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiVisitCompletion}</p>
          <p className="mt-1 text-xl font-bold text-ink tabular-nums">
            {analytics.completionPct !== null ? `${analytics.completionPct}%` : `${analytics.completedVisits}`}
          </p>
          <p className="mt-1 text-xs text-ink-muted tabular-nums">
            {analytics.assignedStops !== null
              ? `${analytics.completedVisits + analytics.noSaleVisits} / ${analytics.assignedStops} stops`
              : `${analytics.completedVisits} ${bt.visited.toLowerCase()}`}
          </p>
        </div>
      </div>

      {/* Business Accounting KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <button type="button" onClick={() => onNavigateSection('sales')} className="rounded-xl border border-line bg-surface p-4 text-left hover:border-brand transition-colors">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiInvoicedSales}</p>
          <p className="mt-1 text-lg font-bold text-ink tabular-nums">{formatPaiseINR(accountingSummary.invoicedTotalPaise)}</p>
        </button>
        <button type="button" onClick={() => onNavigateSection('accounting')} className="rounded-xl border border-line bg-surface p-4 text-left hover:border-brand transition-colors">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiNetProfit}</p>
          <p className={`mt-1 text-lg font-bold tabular-nums ${accountingSummary.pnl.netProfitPaise >= 0 ? 'text-ok' : 'text-danger'}`}>
            {formatPaiseINR(accountingSummary.pnl.netProfitPaise)}
          </p>
        </button>
        <button type="button" onClick={() => onNavigateSection('parties')} className="rounded-xl border border-line bg-surface p-4 text-left hover:border-brand transition-colors">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiReceivables}</p>
          <p className="mt-1 text-lg font-bold text-brand tabular-nums">{formatPaiseINR(accountingSummary.recAgeing.totalPaise)}</p>
        </button>
        <button type="button" onClick={() => onNavigateSection('purchases')} className="rounded-xl border border-line bg-surface p-4 text-left hover:border-brand transition-colors">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiPayables}</p>
          <p className="mt-1 text-lg font-bold text-danger tabular-nums">{formatPaiseINR(accountingSummary.payAgeing.totalPaise)}</p>
        </button>
        <button type="button" onClick={() => onNavigateSection('inventory')} className="rounded-xl border border-line bg-surface p-4 text-left hover:border-brand transition-colors col-span-2 lg:col-span-1">
          <p className="text-xs font-medium text-ink-muted">{bt.kpiStockValue}</p>
          <p className="mt-1 text-lg font-bold text-ink tabular-nums">{formatPaiseINR(accountingSummary.stockValuePaise)}</p>
          <p className="text-xs text-ink-muted tabular-nums">{bt.kpiLowStock}: {accountingSummary.lowStockCount}</p>
        </button>
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4 lg:col-span-2">
          <h3 className="text-sm font-semibold text-ink">{bt.chartSalesTrend}</h3>
          <div className="mt-2">
            <EChartBox
              option={trendOption}
              ariaLabel={bt.chartSalesTrend}
              height={260}
              onPointClick={() => onDrillToSheet()}
            />
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">{bt.chartPaymentSplit}</h3>
          {analytics.totalSalePaise > 0 ? (
            <div className="mt-2">
              <EChartBox option={paymentDonutOption} ariaLabel={bt.chartPaymentSplit} height={260} />
            </div>
          ) : (
            <p className="mt-12 text-center text-xs text-ink-muted">{bt.noDataPeriod}</p>
          )}
        </div>
      </div>

      {/* Charts Row 2 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">{bt.chartAgeing}</h3>
          <div className="mt-2">
            <EChartBox option={ageingOption} ariaLabel={bt.chartAgeing} height={240} />
          </div>
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">{bt.chartVisitStatus}</h3>
          <div className="mt-2">
            <EChartBox option={visitStackOption} ariaLabel={bt.chartVisitStatus} height={240} />
          </div>
        </div>
      </div>

      {/* Charts Row 3 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">{bt.chartSalesmanPerf}</h3>
          <p className="mt-0.5 text-xs text-ink-muted">{bt.fairComparisonNote}</p>
          {analytics.bySalesman.length > 0 ? (
            <div className="mt-2">
              <EChartBox option={salesmanBarOption} ariaLabel={bt.chartSalesmanPerf} height={220} />
            </div>
          ) : (
            <p className="mt-8 text-center text-xs text-ink-muted">{bt.noDataPeriod}</p>
          )}
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold text-ink">{bt.chartExpensesByCat}</h3>
          {accountingSummary.expByCat.length > 0 ? (
            <div className="mt-2">
              <EChartBox option={expenseOption} ariaLabel={bt.chartExpensesByCat} height={220} />
            </div>
          ) : (
            <p className="mt-8 text-center text-xs text-ink-muted">{bt.noDataPeriod}</p>
          )}
        </div>
      </div>

      {/* Phase 5.5 Reconciled Distributor Daily Sales & Collections Report */}
      <DistributorConsolidatedSection
        dataset={dataset}
        routes={routes}
        users={users}
        fromDate={fromDate}
        toDate={toDate}
        salesmanFilter={salesmanFilter}
        routeFilter={routeFilter}
      />

      {/* Optional accessible tabular breakdown */}
      {showTable && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2 font-medium">{bt.date}</th>
                <th className="px-3 py-2 font-medium text-right">{bt.kpiFieldSales}</th>
                <th className="px-3 py-2 font-medium text-right">{bt.cash}</th>
                <th className="px-3 py-2 font-medium text-right">{bt.upi}</th>
                <th className="px-3 py-2 font-medium text-right">{bt.balance}</th>
                <th className="px-3 py-2 font-medium text-right">{bt.visited}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {analytics.dailySeries.map((d) => (
                <tr key={d.date} className="hover:bg-surface-muted/50">
                  <td className="px-3 py-2">{d.date}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatPaiseINR(d.salePaise)}</td>
                  <td className="px-3 py-2 text-right">{formatPaiseINR(d.cashPaise)}</td>
                  <td className="px-3 py-2 text-right">{formatPaiseINR(d.upiPaise)}</td>
                  <td className="px-3 py-2 text-right">{formatPaiseINR(d.balancePaise)}</td>
                  <td className="px-3 py-2 text-right">{d.visited}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function sanitizeSpreadsheetCell(value: string | number): string | number {
  if (typeof value === 'number') return value;
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function DistributorConsolidatedSection({
  dataset,
  routes,
  users,
  fromDate,
  toDate,
  salesmanFilter,
  routeFilter,
}: {
  dataset: BusinessDataset;
  routes: RoutePlan[];
  users: AppUser[];
  fromDate: string;
  toDate: string;
  salesmanFilter: string;
  routeFilter: string;
}) {
  const [drillTab, setDrillTab] = useState<'salesmen' | 'products' | 'shops'>('salesmen');
  const report = useMemo(
    () =>
      buildDistributorSalesReport({
        salesDocs: dataset.salesDocs,
        payments: dataset.payments,
        routes,
        users,
        fromDate,
        toDate,
        salesmanUidFilter: salesmanFilter,
        routeIdFilter: routeFilter,
      }),
    [dataset.salesDocs, dataset.payments, routes, users, fromDate, toDate, salesmanFilter, routeFilter],
  );

  const handleExportExcel = () => {
    const wb = XLSX.utils.book_new();
    const smSheet = XLSX.utils.json_to_sheet(
      report.bySalesman.map((s) => ({
        Salesman: sanitizeSpreadsheetCell(s.salesmanName),
        Invoices: s.invoiceCount,
        CreditNotes: s.creditNoteCount,
        InvoicedINR: s.invoicedSalesPaise / 100,
        ReturnsINR: s.returnsPaise / 100,
        NetSalesINR: s.netSalesPaise / 100,
        CashINR: s.cashCollectedPaise / 100,
        UPIINR: s.upiCollectedPaise / 100,
        BankINR: s.bankCollectedPaise / 100,
        OutstandingINR: s.outstandingPaise / 100,
        DiscountINR: s.discountTotalPaise / 100,
        GSTINR: s.gstTotalPaise / 100,
      })),
    );
    XLSX.utils.book_append_sheet(wb, smSheet, 'By Salesman');
    const prodSheet = XLSX.utils.json_to_sheet(
      report.byProduct.map((p) => ({
        SKU: sanitizeSpreadsheetCell(p.sku),
        Product: sanitizeSpreadsheetCell(p.itemName),
        QtySold: p.qtySold,
        QtyReturned: p.qtyReturned,
        NetQty: p.netQty,
        DiscountINR: p.discountPaise / 100,
        GSTINR: p.gstPaise / 100,
        NetSalesINR: p.netSalesPaise / 100,
      })),
    );
    XLSX.utils.book_append_sheet(wb, prodSheet, 'By Product');
    const shopSheet = XLSX.utils.json_to_sheet(
      report.byShop.map((sh) => ({
        Shop: sanitizeSpreadsheetCell(sh.shopName),
        Route: sanitizeSpreadsheetCell(sh.routeName),
        Invoices: sh.invoiceCount,
        InvoicedINR: sh.invoicedPaise / 100,
        ReturnsINR: sh.returnsPaise / 100,
        NetSalesINR: sh.netSalesPaise / 100,
        CollectedINR: sh.totalCollectedPaise / 100,
        OutstandingINR: sh.outstandingPaise / 100,
      })),
    );
    XLSX.utils.book_append_sheet(wb, shopSheet, 'By Shop');
    XLSX.writeFile(wb, `karavali_distributor_sales_${fromDate}_to_${toDate}.xlsx`);
  };

  return (
    <div className="rounded-xl border border-line bg-surface p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-ink">
            Distributor Daily Sales & Collections (Reconciled to Posted Invoices)
          </h3>
          <p className="text-[11px] text-ink-muted">
            {fromDate} → {toDate} · {report.invoiceCount} posted invoice(s) · {report.creditNoteCount} credit note(s)
          </p>
        </div>
        <button
          type="button"
          onClick={handleExportExcel}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
        >
          Export Report (.xlsx)
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8 text-xs tabular-nums">
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Invoiced</div>
          <div className="font-bold text-ink">{formatPaiseINR(report.invoicedSalesPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Returns (CN)</div>
          <div className="font-bold text-danger">−{formatPaiseINR(report.returnsPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Net Sales</div>
          <div className="font-bold text-brand">{formatPaiseINR(report.netSalesPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Cash</div>
          <div className="font-bold text-ok">{formatPaiseINR(report.cashCollectedPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">UPI</div>
          <div className="font-bold text-ok">{formatPaiseINR(report.upiCollectedPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Credit Due</div>
          <div className="font-bold text-warn">{formatPaiseINR(report.outstandingPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Discounts</div>
          <div className="font-bold text-ink">{formatPaiseINR(report.discountTotalPaise)}</div>
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <div className="text-[11px] text-ink-muted">Net GST</div>
          <div className="font-bold text-ink">{formatPaiseINR(report.gstTotalPaise)}</div>
        </div>
      </div>

      <div className="flex gap-1.5">
        {([
          ['salesmen', `Salesmen (${report.bySalesman.length})`],
          ['products', `Products (${report.byProduct.length})`],
          ['shops', `Shops (${report.byShop.length})`],
        ] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setDrillTab(k)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              drillTab === k ? 'bg-brand-dark text-white' : 'border border-line text-ink-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-lg border border-line">
        {drillTab === 'salesmen' && (
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">Salesman</th>
                <th className="px-3 py-2 text-right">Invoices</th>
                <th className="px-3 py-2 text-right">Invoiced</th>
                <th className="px-3 py-2 text-right">Returns</th>
                <th className="px-3 py-2 text-right">Net Sales</th>
                <th className="px-3 py-2 text-right">Cash</th>
                <th className="px-3 py-2 text-right">UPI</th>
                <th className="px-3 py-2 text-right">Outstanding</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.bySalesman.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-ink-muted">No posted invoices in this period.</td></tr>
              ) : (
                report.bySalesman.map((s) => (
                  <tr key={s.salesmanUid}>
                    <td className="px-3 py-2 font-medium text-ink">{s.salesmanName}</td>
                    <td className="px-3 py-2 text-right">{s.invoiceCount}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(s.invoicedSalesPaise)}</td>
                    <td className="px-3 py-2 text-right text-danger">{formatPaiseINR(s.returnsPaise)}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatPaiseINR(s.netSalesPaise)}</td>
                    <td className="px-3 py-2 text-right text-ok">{formatPaiseINR(s.cashCollectedPaise)}</td>
                    <td className="px-3 py-2 text-right text-ok">{formatPaiseINR(s.upiCollectedPaise)}</td>
                    <td className="px-3 py-2 text-right text-warn">{formatPaiseINR(s.outstandingPaise)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {drillTab === 'products' && (
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">Product</th>
                <th className="px-3 py-2 text-right">Qty Sold</th>
                <th className="px-3 py-2 text-right">Returned</th>
                <th className="px-3 py-2 text-right">Net Qty</th>
                <th className="px-3 py-2 text-right">Discounts</th>
                <th className="px-3 py-2 text-right">GST</th>
                <th className="px-3 py-2 text-right">Net Sales</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.byProduct.length === 0 ? (
                <tr><td colSpan={7} className="px-3 py-6 text-center text-ink-muted">No product sales in this period.</td></tr>
              ) : (
                report.byProduct.map((p) => (
                  <tr key={p.itemId}>
                    <td className="px-3 py-2 font-medium text-ink">{p.itemName} <span className="text-ink-muted">({p.unit})</span></td>
                    <td className="px-3 py-2 text-right">{p.qtySold}</td>
                    <td className="px-3 py-2 text-right text-danger">{p.qtyReturned}</td>
                    <td className="px-3 py-2 text-right font-semibold">{p.netQty}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(p.discountPaise)}</td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(p.gstPaise)}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatPaiseINR(p.netSalesPaise)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}

        {drillTab === 'shops' && (
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">Shop / Customer</th>
                <th className="px-3 py-2">Route</th>
                <th className="px-3 py-2 text-right">Invoices</th>
                <th className="px-3 py-2 text-right">Net Sales</th>
                <th className="px-3 py-2 text-right">Collected</th>
                <th className="px-3 py-2 text-right">Outstanding</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {report.byShop.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-ink-muted">No shop sales in this period.</td></tr>
              ) : (
                report.byShop.map((sh) => (
                  <tr key={sh.shopId || sh.partyId}>
                    <td className="px-3 py-2 font-medium text-ink">{sh.shopName}</td>
                    <td className="px-3 py-2 text-ink-muted">{sh.routeName}</td>
                    <td className="px-3 py-2 text-right">{sh.invoiceCount}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatPaiseINR(sh.netSalesPaise)}</td>
                    <td className="px-3 py-2 text-right text-ok">{formatPaiseINR(sh.totalCollectedPaise)}</td>
                    <td className="px-3 py-2 text-right text-warn">{formatPaiseINR(sh.outstandingPaise)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
