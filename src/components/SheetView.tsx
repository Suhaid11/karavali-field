import { useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  BarChart3,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  History,
  IndianRupee,
  RefreshCw,
} from 'lucide-react';
import type {
  AppUser,
  RoutePlan,
  SaleEntry,
  SaleEntryDraft,
  Shop,
  UserRole,
  VisitRecord,
} from '../types';
import type { Translations } from '../i18n/translations';
import type { QueuedOperation } from '../utils/offlineQueue';
import { getIndiaDateString } from '../utils/routes';
import {
  buildSheetRows,
  canEditSaleEntry,
  computeSheetTotals,
  formatINR,
  sanitizeSpreadsheetCell,
  type SheetRow,
} from '../utils/sales';
import { DailyCloseoutView } from './DailyCloseoutView';

interface SheetViewProps {
  t: Translations;
  role: UserRole;
  currentUid: string;
  visits: VisitRecord[];
  sales: SaleEntry[];
  routes?: RoutePlan[];
  shops?: Shop[];
  users: AppUser[];
  offlineOperations?: QueuedOperation[];
  loadingRecords?: boolean;
  loadError?: string | null;
  recordsTruncated?: boolean;
  onReloadRecords?: () => void;
  onEditSale: (visit: VisitRecord, existingSale: SaleEntry | null) => void;
  onViewSaleHistory: (visit: VisitRecord, sale: SaleEntry) => void;
  onQuickAddSale?: (visit: VisitRecord, draft: SaleEntryDraft & { balanceAmount: number }) => Promise<void>;
}

type SheetSubView = 'register' | 'closeout';

export function SheetView({
  t,
  role,
  currentUid,
  visits,
  sales,
  routes = [],
  shops = [],
  users,
  offlineOperations = [],
  loadingRecords = false,
  loadError = null,
  recordsTruncated = false,
  onReloadRecords,
  onEditSale,
  onViewSaleHistory,
}: SheetViewProps) {
  const [subView, setSubView] = useState<SheetSubView>('register');
  const [fromDate, setFromDate] = useState<string>('');
  const [toDate, setToDate] = useState<string>('');
  const [salesmanFilter, setSalesmanFilter] = useState<string>('all');
  const [routeFilter, setRouteFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | VisitRecord['status']>('all');

  const salesByVisitId = useMemo(() => {
    const map: Record<string, SaleEntry | undefined> = {};
    for (const s of sales) {
      map[s.visitId] = s;
    }
    return map;
  }, [sales]);

  const scopedVisits = useMemo(() => {
    if (role === 'admin') return visits;
    return visits.filter((v) => v.salesmanUid === currentUid);
  }, [visits, role, currentUid]);

  const allRows = useMemo(
    () => buildSheetRows(scopedVisits, salesByVisitId),
    [scopedVisits, salesByVisitId],
  );

  const filteredRows = useMemo(() => {
    return allRows.filter((row) => {
      if (fromDate && row.routeDate < fromDate) return false;
      if (toDate && row.routeDate > toDate) return false;
      if (role === 'admin' && salesmanFilter !== 'all' && row.salesmanUid !== salesmanFilter) {
        return false;
      }
      if (routeFilter !== 'all' && row.routeId !== routeFilter) return false;
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      return true;
    });
  }, [allRows, fromDate, toDate, role, salesmanFilter, routeFilter, statusFilter]);

  const totals = useMemo(() => computeSheetTotals(filteredRows), [filteredRows]);

  const routeOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of routes) map.set(r.id, r.name);
    for (const row of allRows) {
      if (row.routeId && !map.has(row.routeId)) {
        map.set(row.routeId, row.routeName);
      }
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [routes, allRows]);

  const statusText = (status: VisitRecord['status']) => {
    if (status === 'open') return t.visitStatusOpen;
    if (status === 'visited') return t.visitStatusVisited;
    if (status === 'no_sale') return t.visitStatusNoSale;
    return t.visitStatusSkipped;
  };

  const handleExportExcel = () => {
    const exportData = filteredRows.map((r: SheetRow) => ({
      [t.colDate]: sanitizeSpreadsheetCell(r.routeDate),
      [t.colSalesman]: sanitizeSpreadsheetCell(r.salesmanName),
      [t.colRoute]: sanitizeSpreadsheetCell(r.routeName),
      [t.colShop]: sanitizeSpreadsheetCell(r.shopName),
      [t.colArea]: sanitizeSpreadsheetCell(r.area),
      [t.colCheckIn]: sanitizeSpreadsheetCell(r.checkInIst),
      [t.colCheckOut]: sanitizeSpreadsheetCell(r.checkOutIst),
      [t.colStatus]: sanitizeSpreadsheetCell(statusText(r.status)),
      [t.colProduct]: sanitizeSpreadsheetCell(r.product),
      [t.colQty]: r.quantity ?? '',
      [t.colSale]: r.saleAmount,
      [t.colCash]: r.cashAmount,
      [t.colUpi]: r.upiAmount,
      [t.colBalance]: r.balanceAmount,
      [t.colRemarks]: sanitizeSpreadsheetCell(r.remarks),
      [t.colFlag]: sanitizeSpreadsheetCell(r.flagged ? `Yes - ${r.flagText}` : 'No'),
      [t.colMapLink]: sanitizeSpreadsheetCell(r.mapLink),
    }));

    exportData.push({
      [t.colDate]: t.totalsLabel,
      [t.colSalesman]: '',
      [t.colRoute]: '',
      [t.colShop]: `${totals.rowCount} ${t.rowsLabel}`,
      [t.colArea]: '',
      [t.colCheckIn]: '',
      [t.colCheckOut]: '',
      [t.colStatus]: '',
      [t.colProduct]: '',
      [t.colQty]: '',
      [t.colSale]: totals.saleAmount,
      [t.colCash]: totals.cashAmount,
      [t.colUpi]: totals.upiAmount,
      [t.colBalance]: totals.balanceAmount,
      [t.colRemarks]: '',
      [t.colFlag]: '',
      [t.colMapLink]: '',
    });

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Karavali Field Sheet');
    const suffix =
      fromDate && toDate && fromDate === toDate
        ? fromDate
        : fromDate || toDate
          ? `${fromDate || 'start'}_to_${toDate || 'end'}`
          : `all-${getIndiaDateString()}`;
    XLSX.writeFile(workbook, `Karavali-Field-Sheet-${suffix}.xlsx`);
  };

  const handleExportJsonSnapshot = () => {
    if (role !== 'admin') return;
    const payload = {
      exportedAtIst: getIndiaDateString(),
      note: 'Client-side snapshot of currently loaded records ONLY — NOT a full Firestore database backup (excludes shopPhotos, auth users, and security rules).',
      filters: { fromDate: fromDate || null, toDate: toDate || null, salesmanFilter, routeFilter, statusFilter },
      counts: {
        shops: shops.length,
        routes: routes.length,
        visits: filteredRows.length,
        sales: filteredRows.filter((r) => Boolean(r.sale)).length,
      },
      totals,
      rows: filteredRows.map((r) => ({
        visitId: r.visitId,
        routeDate: r.routeDate,
        salesmanUid: r.salesmanUid,
        salesmanName: r.salesmanName,
        routeId: r.routeId,
        routeName: r.routeName,
        shopId: r.shopId,
        shopName: r.shopName,
        area: r.area,
        checkInIst: r.checkInIst,
        checkOutIst: r.checkOutIst,
        status: r.status,
        product: r.product,
        quantity: r.quantity,
        saleAmount: r.saleAmount,
        cashAmount: r.cashAmount,
        upiAmount: r.upiAmount,
        balanceAmount: r.balanceAmount,
        remarks: r.remarks,
        flagged: r.flagged,
        flagText: r.flagText,
        mapLink: r.mapLink,
      })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Karavali-Field-Snapshot-${getIndiaDateString()}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="w-full min-w-0 max-w-[1400px] mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Header + Subview toggle + Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink flex items-center gap-2">
            {subView === 'closeout' && role === 'admin' ? (
              <BarChart3 className="h-6 w-6 text-brand shrink-0" />
            ) : (
              <FileSpreadsheet className="h-6 w-6 text-brand shrink-0" />
            )}
            <span>{subView === 'closeout' && role === 'admin' ? t.sheetViewCloseout : t.sheet}</span>
          </h1>
          <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
            {totals.rowCount} {totals.rowCount === 1 && t.rowsLabel === 'rows' ? 'row' : t.rowsLabel} · {t.indiaTimeNote}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {role === 'admin' && (
            <div
              className="flex items-center gap-1 p-1 rounded-xl bg-surface-muted"
              role="tablist"
              aria-label={t.sheet}
            >
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'register'}
                onClick={() => setSubView('register')}
                data-testid="sheet-tab-register"
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  subView === 'register'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.sheetViewRegister}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={subView === 'closeout'}
                onClick={() => setSubView('closeout')}
                data-testid="sheet-tab-closeout"
                className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  subView === 'closeout'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.sheetViewCloseout}
              </button>
            </div>
          )}

          {(subView === 'register' || role !== 'admin') && (
            <button
              type="button"
              onClick={handleExportExcel}
              disabled={filteredRows.length === 0 || loadingRecords || Boolean(loadError)}
              data-testid="download-excel-btn"
              className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-45"
            >
              <Download className="h-4 w-4 shrink-0" />
              <span>{t.downloadExcel}</span>
            </button>
          )}
        </div>
      </div>

      {/* Pagination integrity status banners */}
      {loadingRecords && (
        <div
          role="status"
          className="rounded-xl border border-line bg-surface px-4 py-3 text-xs text-ink-muted flex items-center gap-2"
          data-testid="sheet-loading-banner"
        >
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-brand shrink-0" />
          <span>{t.sheetLoadingAll}</span>
        </div>
      )}

      {!loadingRecords && loadError && (
        <div
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger flex flex-wrap items-center justify-between gap-2"
          data-testid="sheet-error-banner"
        >
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{t.sheetLoadError}</span>
          </div>
          {onReloadRecords && (
            <button
              type="button"
              onClick={onReloadRecords}
              className="min-h-[32px] px-3 rounded-lg bg-surface border border-danger/30 text-xs font-semibold text-danger hover:bg-canvas"
            >
              {t.sheetReloadRecords}
            </button>
          )}
        </div>
      )}

      {!loadingRecords && !loadError && recordsTruncated && (
        <div
          role="alert"
          className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-xs text-warn flex items-center gap-2"
          data-testid="sheet-truncated-banner"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t.sheetTruncatedWarning}</span>
        </div>
      )}

      {/* Filters */}
      <div className="rounded-2xl bg-surface border border-line p-4 grid sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto_auto_1fr_1fr_1fr] gap-3 items-end">
        <div>
          <label htmlFor="sheet-from-filter" className="block text-xs font-semibold text-ink-muted mb-1">
            {t.filterFromDate}
          </label>
          <input
            id="sheet-from-filter"
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs font-mono text-ink"
          />
        </div>

        <div>
          <label htmlFor="sheet-to-filter" className="block text-xs font-semibold text-ink-muted mb-1">
            {t.filterToDate}
          </label>
          <input
            id="sheet-to-filter"
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs font-mono text-ink"
          />
        </div>

        <button
          type="button"
          onClick={() => {
            const today = getIndiaDateString();
            setFromDate(today);
            setToDate(today);
          }}
          className="h-10 px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted whitespace-nowrap"
        >
          {t.todayBtn}
        </button>

        <button
          type="button"
          onClick={() => {
            setFromDate('');
            setToDate('');
          }}
          className={`h-10 px-3 rounded-xl border text-xs font-semibold transition-colors whitespace-nowrap ${
            fromDate === '' && toDate === ''
              ? 'border-brand bg-brand-soft text-brand'
              : 'border-line bg-surface text-ink-muted hover:text-ink'
          }`}
        >
          {t.allDates}
        </button>

        <div>
          <label htmlFor="sheet-route-filter" className="block text-xs font-semibold text-ink-muted mb-1">
            {t.routes}
          </label>
          <select
            id="sheet-route-filter"
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
          >
            <option value="all">{t.filterAllRoutes}</option>
            {routeOptions.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="sheet-status-filter" className="block text-xs font-semibold text-ink-muted mb-1">
            {t.colStatus}
          </label>
          <select
            id="sheet-status-filter"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | VisitRecord['status'])}
            className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
          >
            <option value="all">{t.filterAllStatuses}</option>
            <option value="visited">{t.visitStatusVisited}</option>
            <option value="no_sale">{t.visitStatusNoSale}</option>
            <option value="skipped">{t.visitStatusSkipped}</option>
            <option value="open">{t.visitStatusOpen}</option>
          </select>
        </div>

        {role === 'admin' ? (
          <div>
            <label htmlFor="sheet-salesman-filter" className="block text-xs font-semibold text-ink-muted mb-1">
              {t.salesmanRole}
            </label>
            <select
              id="sheet-salesman-filter"
              value={salesmanFilter}
              onChange={(e) => setSalesmanFilter(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
            >
              <option value="all">{t.filterAllSalesmen}</option>
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.displayName}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="text-xs text-ink-muted pb-2.5 sm:text-right">{t.sameDayEditNote}</div>
        )}
      </div>

      {role === 'admin' && subView === 'closeout' ? (
        <DailyCloseoutView
          t={t}
          rows={filteredRows}
          routes={routes}
          fromDate={fromDate}
          toDate={toDate}
          salesmanFilter={salesmanFilter}
          routeFilter={routeFilter}
          offlineOperations={offlineOperations}
          loadingRecords={loadingRecords}
          loadError={loadError}
          recordsTruncated={recordsTruncated}
          onInspectSalesman={(uid) => {
            setSalesmanFilter(uid);
            setSubView('register');
          }}
          onExportExcel={handleExportExcel}
          onExportJson={handleExportJsonSnapshot}
        />
      ) : (
        <>
          {/* Totals strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.totalSale}</div>
              <div className="text-2xl font-bold text-ink tabular-nums mt-0.5" data-testid="sheet-total-sale">
                {loadingRecords || loadError ? '—' : formatINR(totals.saleAmount)}
              </div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.totalCash}</div>
              <div className="text-2xl font-bold text-ok tabular-nums mt-0.5" data-testid="sheet-total-cash">
                {loadingRecords || loadError ? '—' : formatINR(totals.cashAmount)}
              </div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.totalUpi}</div>
              <div className="text-2xl font-bold text-brand tabular-nums mt-0.5" data-testid="sheet-total-upi">
                {loadingRecords || loadError ? '—' : formatINR(totals.upiAmount)}
              </div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.totalBalance}</div>
              <div
                className={`text-2xl font-bold tabular-nums mt-0.5 ${
                  totals.balanceAmount > 0 && !loadingRecords && !loadError ? 'text-warn' : 'text-ink'
                }`}
                data-testid="sheet-total-balance"
              >
                {loadingRecords || loadError ? '—' : formatINR(totals.balanceAmount)}
              </div>
            </div>
          </div>

          {/* Rows */}
          {filteredRows.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-line p-10 text-center space-y-2">
              <FileSpreadsheet className="h-8 w-8 text-ink-muted/40 mx-auto" />
              <p className="text-sm text-ink-muted">{t.noSheetRows}</p>
            </div>
          ) : (
            <>
              {/* Desktop table */}
              <div className="hidden lg:block w-full min-w-0 rounded-2xl bg-surface border border-line overflow-hidden">
                <div className="w-full overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-surface-muted/70 border-b border-line text-ink-muted font-semibold">
                        <th className="py-3 px-3 whitespace-nowrap">{t.colDate}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colSalesman}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colRoute}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colShop}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colArea}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colCheckIn}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colCheckOut}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colStatus}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colProduct}</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">{t.colQty}</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">{t.colSale}</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">{t.colCash}</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">{t.colUpi}</th>
                        <th className="py-3 px-3 text-right whitespace-nowrap">{t.colBalance}</th>
                        <th className="py-3 px-3 min-w-[160px]">{t.colRemarks}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colFlag}</th>
                        <th className="py-3 px-3 whitespace-nowrap">{t.colMapLink}</th>
                        <th className="py-3 px-3 whitespace-nowrap text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredRows.map((row) => {
                        const editable =
                          row.status !== 'skipped' &&
                          canEditSaleEntry(role, currentUid, row.salesmanUid, row.routeDate);
                        return (
                          <tr key={row.visitId} className="hover:bg-canvas/70">
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-ink-muted">
                              {row.routeDate}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-ink whitespace-nowrap">
                              {row.salesmanName}
                            </td>
                            <td className="py-2.5 px-3 text-ink-muted whitespace-nowrap">{row.routeName}</td>
                            <td className="py-2.5 px-3 font-bold text-ink whitespace-nowrap">{row.shopName}</td>
                            <td className="py-2.5 px-3 text-ink-muted whitespace-nowrap">{row.area}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-ink">
                              {row.checkInIst}
                            </td>
                            <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-ink">
                              {row.checkOutIst}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-ink">
                              {statusText(row.status)}
                            </td>
                            <td className="py-2.5 px-3 text-ink whitespace-nowrap">{row.product || '—'}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                              {row.quantity !== null ? row.quantity : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-ink">
                              {formatINR(row.saleAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-ok">
                              {formatINR(row.cashAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-brand">
                              {formatINR(row.upiAmount)}
                            </td>
                            <td
                              className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                row.balanceAmount > 0 ? 'text-warn' : 'text-ink-muted'
                              }`}
                            >
                              {formatINR(row.balanceAmount)}
                            </td>
                            <td className="py-2.5 px-3 text-ink-muted max-w-[220px] truncate" title={row.remarks}>
                              {row.remarks || '—'}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {row.flagged ? (
                                <span
                                  className="inline-flex items-center gap-1 font-semibold text-warn"
                                  title={row.flagText}
                                >
                                  <AlertTriangle className="h-3.5 w-3.5" />
                                  {row.flagText}
                                </span>
                              ) : (
                                <span className="text-ink-muted">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <a
                                href={row.mapLink}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-brand hover:underline"
                              >
                                <span>{t.openMap}</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap text-right">
                              <div className="inline-flex items-center gap-1">
                                {editable && (
                                  <button
                                    type="button"
                                    onClick={() => onEditSale(row.visit, row.sale)}
                                    className="min-h-[30px] px-2 rounded-lg border border-line bg-surface text-ink font-semibold hover:bg-surface-muted inline-flex items-center gap-1"
                                  >
                                    {row.sale ? (
                                      <Edit3 className="h-3 w-3" />
                                    ) : (
                                      <IndianRupee className="h-3 w-3 text-brand" />
                                    )}
                                    <span>{row.sale ? t.editSale : t.addSale}</span>
                                  </button>
                                )}
                                {role === 'admin' && row.sale && (
                                  <button
                                    type="button"
                                    onClick={() => onViewSaleHistory(row.visit, row.sale!)}
                                    title={t.saleHistoryTitle}
                                    aria-label={t.saleHistoryTitle}
                                    className="min-h-[30px] min-w-[30px] rounded-lg border border-line bg-surface text-ink-muted hover:text-brand hover:bg-brand-soft inline-flex items-center justify-center"
                                  >
                                    <History className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="bg-surface-muted/60 border-t-2 border-line font-bold text-ink">
                        <td colSpan={10} className="py-3 px-3 text-right uppercase tracking-wide text-xs">
                          {t.totalsLabel} ({totals.rowCount})
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">{formatINR(totals.saleAmount)}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-ok">{formatINR(totals.cashAmount)}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-brand">{formatINR(totals.upiAmount)}</td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-warn">{formatINR(totals.balanceAmount)}</td>
                        <td colSpan={4} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>

              {/* Mobile cards */}
              <div className="lg:hidden space-y-3">
                {filteredRows.map((row) => {
                  const editable =
                    row.status !== 'skipped' &&
                    canEditSaleEntry(role, currentUid, row.salesmanUid, row.routeDate);
                  return (
                    <article key={row.visitId} className="rounded-2xl bg-surface border border-line p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h2 className="text-base font-bold text-ink truncate">{row.shopName}</h2>
                          <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-1.5 mt-0.5">
                            <span className="font-mono">{row.routeDate}</span>
                            <span>·</span>
                            <span>{row.salesmanName}</span>
                            {row.area && (
                              <>
                                <span>·</span>
                                <span>{row.area}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <span className="text-xs font-bold text-ink whitespace-nowrap">
                          {statusText(row.status)}
                        </span>
                      </div>

                      <div className="text-xs text-ink-muted tabular-nums flex flex-wrap gap-x-3">
                        <span>{t.colCheckIn}: {row.checkInIst}</span>
                        <span>{t.colCheckOut}: {row.checkOutIst}</span>
                      </div>

                      {row.product && (
                        <div className="text-xs font-semibold text-ink">
                          {row.product} · {t.colQty}: {row.quantity}
                        </div>
                      )}

                      <div className="grid grid-cols-4 gap-2 rounded-xl bg-canvas border border-line p-2.5 text-center">
                        <div>
                          <div className="text-[11px] text-ink-muted">{t.colSale}</div>
                          <div className="text-xs font-bold tabular-nums text-ink">{formatINR(row.saleAmount)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">{t.colCash}</div>
                          <div className="text-xs font-bold tabular-nums text-ok">{formatINR(row.cashAmount)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">{t.colUpi}</div>
                          <div className="text-xs font-bold tabular-nums text-brand">{formatINR(row.upiAmount)}</div>
                        </div>
                        <div>
                          <div className="text-[11px] text-ink-muted">{t.colBalance}</div>
                          <div className={`text-xs font-bold tabular-nums ${row.balanceAmount > 0 ? 'text-warn' : 'text-ink-muted'}`}>
                            {formatINR(row.balanceAmount)}
                          </div>
                        </div>
                      </div>

                      {row.remarks && <div className="text-xs text-ink-muted">{row.remarks}</div>}
                      {row.flagged && (
                        <div className="text-xs font-semibold text-warn flex items-center gap-1">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{row.flagText}</span>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <a
                          href={row.mapLink}
                          target="_blank"
                          rel="noreferrer"
                          className="min-h-[38px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-brand inline-flex items-center gap-1"
                        >
                          <span>{t.openMap}</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        {editable && (
                          <button
                            type="button"
                            onClick={() => onEditSale(row.visit, row.sale)}
                            className="min-h-[38px] px-3 rounded-xl bg-brand-soft text-brand text-xs font-semibold inline-flex items-center gap-1"
                          >
                            <IndianRupee className="h-3.5 w-3.5" />
                            <span>{row.sale ? t.editSale : t.addSale}</span>
                          </button>
                        )}
                        {role === 'admin' && row.sale && (
                          <button
                            type="button"
                            onClick={() => onViewSaleHistory(row.visit, row.sale!)}
                            className="min-h-[38px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink-muted inline-flex items-center gap-1"
                          >
                            <History className="h-3.5 w-3.5" />
                            <span>{t.history}</span>
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
