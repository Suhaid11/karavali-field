import type { RoutePlan } from '../types';
import {
  buildDailyCloseoutSummary,
  fromPaise,
  toPaise,
  type SheetRow,
} from './sales';
import { getIndiaDateString } from './routes';

export type DatePresetKey =
  | 'today'
  | 'yesterday'
  | 'last_7'
  | 'last_30'
  | 'this_month'
  | 'prev_month'
  | 'custom';

export function shiftIstDate(dateStr: string, deltaDays: number): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`) + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function resolveDatePreset(preset: DatePresetKey, nowMs: number = Date.now()): {
  fromDate: string;
  toDate: string;
} {
  const today = getIndiaDateString(nowMs);
  if (preset === 'today') return { fromDate: today, toDate: today };
  if (preset === 'yesterday') {
    const y = shiftIstDate(today, -1);
    return { fromDate: y, toDate: y };
  }
  if (preset === 'last_7') return { fromDate: shiftIstDate(today, -6), toDate: today };
  if (preset === 'last_30') return { fromDate: shiftIstDate(today, -29), toDate: today };
  if (preset === 'this_month') {
    return { fromDate: `${today.slice(0, 7)}-01`, toDate: today };
  }
  if (preset === 'prev_month') {
    const year = Number(today.slice(0, 4));
    const month = Number(today.slice(5, 7));
    const prevYear = month === 1 ? year - 1 : year;
    const prevMonth = month === 1 ? 12 : month - 1;
    const fromDate = `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`;
    const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
    const toDate = `${prevYear}-${String(prevMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    return { fromDate, toDate };
  }
  return { fromDate: shiftIstDate(today, -6), toDate: today };
}

export function getPreviousEquivalentPeriod(fromDate: string, toDate: string): {
  fromDate: string;
  toDate: string;
} {
  const startMs = Date.parse(`${fromDate}T00:00:00Z`);
  const endMs = Date.parse(`${toDate}T00:00:00Z`);
  const days = Math.max(1, Math.floor((endMs - startMs) / 86_400_000) + 1);
  return {
    fromDate: shiftIstDate(fromDate, -days),
    toDate: shiftIstDate(fromDate, -1),
  };
}

/**
 * Returns null deltaPct when previous period is 0 so UI never shows misleading Infinity% or NaN%.
 */
export function computePeriodDelta(currentPaise: number, previousPaise: number): {
  diffPaise: number;
  deltaPct: number | null;
} {
  const diffPaise = currentPaise - previousPaise;
  if (previousPaise === 0) {
    return { diffPaise, deltaPct: null };
  }
  return {
    diffPaise,
    deltaPct: Math.round((diffPaise / previousPaise) * 1000) / 10,
  };
}

export interface AnalyticsDayPoint {
  date: string;
  salePaise: number;
  cashPaise: number;
  upiPaise: number;
  balancePaise: number;
  visited: number;
  noSale: number;
  skipped: number;
  open: number;
}

export interface AnalyticsDashboardData {
  totalSalePaise: number;
  totalCashPaise: number;
  totalUpiPaise: number;
  totalBalancePaise: number;
  collectionRatePct: number | null;
  visitCount: number;
  completedVisits: number;
  noSaleVisits: number;
  skippedVisits: number;
  openVisits: number;
  flaggedVisits: number;
  assignedStops: number | null;
  completionPct: number | null;
  saleDelta: { diffPaise: number; deltaPct: number | null };
  collectionDelta: { diffPaise: number; deltaPct: number | null };
  dailySeries: AnalyticsDayPoint[];
  bySalesman: Array<{
    salesmanUid: string;
    salesmanName: string;
    salePaise: number;
    cashPaise: number;
    upiPaise: number;
    balancePaise: number;
    completedVisits: number;
    noSaleVisits: number;
    skippedVisits: number;
    flaggedVisits: number;
    avgSalePerVisitedPaise: number;
  }>;
  topProducts: Array<{
    product: string;
    qty: number;
    salePaise: number;
  }>;
  /** Exact reconciliation check against Phase 3 DailyCloseoutSummary */
  reconciledWithCloseout: boolean;
}

export function buildFieldAnalytics(
  allRows: SheetRow[],
  options: {
    fromDate: string;
    toDate: string;
    salesmanFilter?: string;
    routeFilter?: string;
    routes?: RoutePlan[];
  },
): AnalyticsDashboardData {
  const filterRow = (r: SheetRow, from: string, to: string) => {
    if (r.routeDate < from || r.routeDate > to) return false;
    if (options.salesmanFilter && options.salesmanFilter !== 'all' && r.salesmanUid !== options.salesmanFilter) {
      return false;
    }
    if (options.routeFilter && options.routeFilter !== 'all' && r.routeId !== options.routeFilter) {
      return false;
    }
    return true;
  };

  const currentRows = allRows.filter((r) => filterRow(r, options.fromDate, options.toDate));
  const prevRange = getPreviousEquivalentPeriod(options.fromDate, options.toDate);
  const prevRows = allRows.filter((r) => filterRow(r, prevRange.fromDate, prevRange.toDate));

  const closeout = buildDailyCloseoutSummary(currentRows, {
    routes: options.routes,
    fromDate: options.fromDate,
    toDate: options.toDate,
    salesmanFilter: options.salesmanFilter,
    routeFilter: options.routeFilter,
  });
  const prevCloseout = buildDailyCloseoutSummary(prevRows);

  const totalSalePaise = toPaise(closeout.totalSale);
  const totalCashPaise = toPaise(closeout.totalCash);
  const totalUpiPaise = toPaise(closeout.totalUpi);
  const totalBalancePaise = toPaise(closeout.totalBalance);

  const prevSalePaise = toPaise(prevCloseout.totalSale);
  const prevCollectedPaise = toPaise(prevCloseout.totalCash) + toPaise(prevCloseout.totalUpi);
  const curCollectedPaise = totalCashPaise + totalUpiPaise;

  // Build continuous daily axis across date range (capped at 93 days for chart readability).
  const dayMap = new Map<string, AnalyticsDayPoint>();
  const startMs = Date.parse(`${options.fromDate}T00:00:00Z`);
  const endMs = Date.parse(`${options.toDate}T00:00:00Z`);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
    for (let ms = startMs, i = 0; ms <= endMs && i < 93; ms += 86_400_000, i++) {
      const d = new Date(ms).toISOString().slice(0, 10);
      dayMap.set(d, {
        date: d,
        salePaise: 0,
        cashPaise: 0,
        upiPaise: 0,
        balancePaise: 0,
        visited: 0,
        noSale: 0,
        skipped: 0,
        open: 0,
      });
    }
  }

  const productMap = new Map<string, { product: string; qty: number; salePaise: number }>();
  for (const r of currentRows) {
    let d = dayMap.get(r.routeDate);
    if (!d) {
      d = {
        date: r.routeDate,
        salePaise: 0,
        cashPaise: 0,
        upiPaise: 0,
        balancePaise: 0,
        visited: 0,
        noSale: 0,
        skipped: 0,
        open: 0,
      };
      dayMap.set(r.routeDate, d);
    }
    d.salePaise += toPaise(r.saleAmount);
    d.cashPaise += toPaise(r.cashAmount);
    d.upiPaise += toPaise(r.upiAmount);
    d.balancePaise += toPaise(r.balanceAmount);
    if (r.status === 'visited') d.visited += 1;
    else if (r.status === 'no_sale') d.noSale += 1;
    else if (r.status === 'skipped') d.skipped += 1;
    else d.open += 1;

    if (r.product && toPaise(r.saleAmount) > 0) {
      const key = r.product.trim().toLowerCase();
      const cur = productMap.get(key) ?? { product: r.product.trim(), qty: 0, salePaise: 0 };
      cur.qty += r.quantity ?? 0;
      cur.salePaise += toPaise(r.saleAmount);
      productMap.set(key, cur);
    }
  }

  const dailySeries = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const seriesSumSale = dailySeries.reduce((acc, d) => acc + d.salePaise, 0);
  const seriesSumCash = dailySeries.reduce((acc, d) => acc + d.cashPaise, 0);
  const seriesSumUpi = dailySeries.reduce((acc, d) => acc + d.upiPaise, 0);

  const reconciledWithCloseout =
    seriesSumSale === totalSalePaise &&
    seriesSumCash === totalCashPaise &&
    seriesSumUpi === totalUpiPaise &&
    fromPaise(totalSalePaise) === closeout.totalSale;

  return {
    totalSalePaise,
    totalCashPaise,
    totalUpiPaise,
    totalBalancePaise,
    collectionRatePct:
      totalSalePaise > 0 ? Math.round((curCollectedPaise / totalSalePaise) * 1000) / 10 : null,
    visitCount: currentRows.length,
    completedVisits: closeout.completedVisits,
    noSaleVisits: closeout.noSaleVisits,
    skippedVisits: closeout.skippedVisits,
    openVisits: closeout.openVisits,
    flaggedVisits: closeout.flaggedVisits,
    assignedStops: closeout.assignedStops,
    completionPct: closeout.completionPct,
    saleDelta: computePeriodDelta(totalSalePaise, prevSalePaise),
    collectionDelta: computePeriodDelta(curCollectedPaise, prevCollectedPaise),
    dailySeries,
    bySalesman: closeout.bySalesman.map((s) => {
      const sSalePaise = toPaise(s.saleAmount);
      return {
        salesmanUid: s.salesmanUid,
        salesmanName: s.salesmanName,
        salePaise: sSalePaise,
        cashPaise: toPaise(s.cashAmount),
        upiPaise: toPaise(s.upiAmount),
        balancePaise: toPaise(s.balanceAmount),
        completedVisits: s.completedVisits,
        noSaleVisits: s.noSaleVisits,
        skippedVisits: s.skippedVisits,
        flaggedVisits: s.flaggedVisits,
        avgSalePerVisitedPaise:
          s.completedVisits > 0 ? Math.round(sSalePaise / s.completedVisits) : 0,
      };
    }),
    topProducts: Array.from(productMap.values())
      .sort((a, b) => b.salePaise - a.salePaise)
      .slice(0, 8),
    reconciledWithCloseout,
  };
}
