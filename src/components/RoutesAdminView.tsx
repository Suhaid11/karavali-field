import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Edit3,
  History,
  IndianRupee,
  Plus,
  Route as RouteIcon,
  Trash2,
} from 'lucide-react';
import type { AppUser, RouteDraft, RoutePlan, SaleEntry, Shop, VisitRecord } from '../types';
import type { Translations } from '../i18n/translations';
import { formatDistance } from '../utils/geo';
import {
  computeRouteDistanceM,
  formatIndiaDateLabel,
  formatIndiaTime,
  getIndiaDateString,
  getShopByIdMap,
  isRouteScheduledOnDate,
} from '../utils/routes';
import { formatINR } from '../utils/sales';
import { isShopActiveForDisplay } from '../utils/organization';
import { GoogleMapsNavButton } from './GoogleMapsNavButton';
import { RouteFormModal } from './RouteFormModal';

interface RoutesAdminViewProps {
  t: Translations;
  routes: RoutePlan[];
  shops: Shop[];
  users: AppUser[];
  visits: VisitRecord[];
  salesByVisitId: Record<string, SaleEntry | undefined>;
  onSaveRoute: (draft: RouteDraft) => Promise<void>;
  onDeleteRoute: (route: RoutePlan) => Promise<void>;
  onEditSale: (visit: VisitRecord, existingSale: SaleEntry | null) => void;
  onViewSaleHistory: (visit: VisitRecord, sale: SaleEntry) => void;
}

type AdminRoutesTab = 'manage' | 'visits';

export function RoutesAdminView({
  t,
  routes,
  shops,
  users,
  visits,
  salesByVisitId,
  onSaveRoute,
  onDeleteRoute,
  onEditSale,
  onViewSaleHistory,
}: RoutesAdminViewProps) {
  const [subTab, setSubTab] = useState<AdminRoutesTab>('manage');
  const [formOpen, setFormOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<RoutePlan | null>(null);

  const [selectedDate, setSelectedDate] = useState(() => getIndiaDateString());
  const [routeFilter, setRouteFilter] = useState('all');
  const [salesmanFilter, setSalesmanFilter] = useState('all');
  const [flaggedOnly, setFlaggedOnly] = useState(false);

  const approvedShops = useMemo(() => shops.filter((s) => isShopActiveForDisplay(s)), [shops]);
  const shopById = useMemo(() => getShopByIdMap(shops), [shops]);

  const repeatLabel = (repeat: RoutePlan['repeat']) => {
    if (repeat === 'fortnightly') return t.repeatFortnightly;
    if (repeat === 'monthly') return t.repeatMonthly;
    return t.repeatWeekly;
  };

  // Build planned + actual rows for selected IST date (keeping past visit snapshots intact)
  const reportRows = useMemo(() => {
    const dayVisits = visits.filter((v) => v.routeDate === selectedDate);
    const visitsByKey = new Map<string, VisitRecord>();
    for (const v of dayVisits) {
      visitsByKey.set(`${v.routeId}|${v.shopId}`, v);
    }

    const rows: {
      key: string;
      routeId: string;
      routeName: string;
      salesmanUid: string;
      salesmanName: string;
      sequenceNumber: number;
      shopId: string;
      shopName: string;
      shopArea: string;
      visit: VisitRecord | null;
    }[] = [];

    const matchedVisitIds = new Set<string>();

    for (const route of routes) {
      if (!isRouteScheduledOnDate(route, selectedDate)) continue;
      route.shopIds.forEach((shopId, index) => {
        const visit = visitsByKey.get(`${route.id}|${shopId}`) || null;
        if (visit) matchedVisitIds.add(visit.id);
        const liveShop = shopById[shopId];
        rows.push({
          key: `${route.id}|${shopId}`,
          routeId: visit ? visit.routeId : route.id,
          routeName: visit ? visit.routeName : route.name,
          salesmanUid: visit ? visit.salesmanUid : route.salesmanUid,
          salesmanName: visit ? visit.salesmanName : route.salesmanName,
          sequenceNumber: visit ? visit.sequenceNumber : index + 1,
          shopId,
          shopName: visit ? visit.shopName : liveShop?.shopName || shopId,
          shopArea: visit ? visit.shopArea : liveShop?.area || liveShop?.town || '',
          visit,
        });
      });
    }

    // Preserve historical visits whose route was later edited or deleted
    for (const visit of dayVisits) {
      if (matchedVisitIds.has(visit.id)) continue;
      rows.push({
        key: `hist|${visit.id}`,
        routeId: visit.routeId,
        routeName: visit.routeName,
        salesmanUid: visit.salesmanUid,
        salesmanName: visit.salesmanName,
        sequenceNumber: visit.sequenceNumber,
        shopId: visit.shopId,
        shopName: visit.shopName,
        shopArea: visit.shopArea,
        visit,
      });
    }

    return rows.filter((r) => {
      if (routeFilter !== 'all' && r.routeId !== routeFilter) return false;
      if (salesmanFilter !== 'all' && r.salesmanUid !== salesmanFilter) return false;
      return true;
    });
  }, [routes, visits, shopById, selectedDate, routeFilter, salesmanFilter]);

  const visibleRows = useMemo(
    () => (flaggedOnly ? reportRows.filter((r) => r.visit?.flagged) : reportRows),
    [reportRows, flaggedOnly],
  );

  const summary = useMemo(() => {
    let visited = 0;
    let skipped = 0;
    let flagged = 0;
    for (const r of reportRows) {
      if (r.visit?.status === 'visited' || r.visit?.status === 'no_sale') visited++;
      if (r.visit?.status === 'skipped') skipped++;
      if (r.visit?.flagged) flagged++;
    }
    return { planned: reportRows.length, visited, skipped, flagged };
  }, [reportRows]);

  const salesmanOptions = users;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-ink">{t.routes}</h1>
          <p className="text-xs text-ink-muted mt-0.5">{t.indiaTimeNote}</p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-muted">
            <button
              type="button"
              onClick={() => setSubTab('manage')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'manage' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t.manageRoutes}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('visits')}
              className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold transition-colors ${
                subTab === 'visits' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t.visitsAndFlags}
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingRoute(null);
              setFormOpen(true);
            }}
            className="min-h-[42px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>{t.newRoute}</span>
          </button>
        </div>
      </div>

      {subTab === 'manage' ? (
        routes.length === 0 ? (
          <div className="rounded-2xl bg-surface border border-line p-10 text-center space-y-2">
            <RouteIcon className="h-8 w-8 text-ink-muted/50 mx-auto" />
            <div className="text-base font-bold text-ink">{t.noRoutesTitle}</div>
            <p className="text-xs text-ink-muted max-w-sm mx-auto">{t.noRoutesSubtitle}</p>
          </div>
        ) : (
          <div className="rounded-2xl bg-surface border border-line divide-y divide-line overflow-hidden">
            {routes.map((route) => {
              const routeShops = route.shopIds.map((id) => shopById[id]).filter((s): s is Shop => Boolean(s));
              const distM = computeRouteDistanceM(routeShops);
              return (
                <div
                  key={route.id}
                  className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="min-w-0 space-y-2 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-base font-bold text-ink">{route.name}</h2>
                      <span className="text-xs font-semibold text-brand">
                        {repeatLabel(route.repeat)}
                      </span>
                    </div>
                    <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-semibold text-ink">{route.salesmanName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{route.weekdays.map((d) => t.weekdayShort[d]).join(', ')}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {route.shopIds.length} {t.routeStopsCount}
                      </span>
                      {distM > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDistance(distM)}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{route.startDate}</span>
                    </div>
                    {routeShops.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {routeShops.slice(0, 4).map((shop, idx) => (
                          <div
                            key={shop.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-canvas px-2 py-1 text-xs"
                          >
                            <span className="font-semibold text-ink truncate max-w-[140px]">
                              {idx + 1}. {shop.shopName}
                            </span>
                            <GoogleMapsNavButton
                              coordinates={{ lat: shop.lat, lng: shop.lng }}
                              shopName={shop.shopName}
                              label={t.navigateGoogleMaps}
                              unavailableMessage={t.locationUnavailableGps}
                              compact
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingRoute(route);
                        setFormOpen(true);
                      }}
                      className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (window.confirm(t.confirmDeleteRoute)) {
                          void onDeleteRoute(route);
                        }
                      }}
                      aria-label={`${t.deleteRoute} ${route.name}`}
                      className="min-h-[40px] min-w-[40px] rounded-xl text-ink-muted hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-4">
          {/* Filters */}
          <div className="rounded-2xl bg-surface border border-line p-4 grid sm:grid-cols-4 gap-3">
            <div>
              <label htmlFor="visit-date-filter" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.filterDateLabel}
              </label>
              <input
                id="visit-date-filter"
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs font-mono text-ink"
              />
            </div>

            <div>
              <label htmlFor="visit-route-filter" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.routes}
              </label>
              <select
                id="visit-route-filter"
                value={routeFilter}
                onChange={(e) => setRouteFilter(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
              >
                <option value="all">{t.filterAllRoutes}</option>
                {routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="visit-salesman-filter" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.salesmanRole}
              </label>
              <select
                id="visit-salesman-filter"
                value={salesmanFilter}
                onChange={(e) => setSalesmanFilter(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
              >
                <option value="all">{t.filterAllSalesmen}</option>
                {salesmanOptions.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-end">
              <label className="h-10 w-full px-3 rounded-xl border border-line bg-canvas inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
                <input
                  type="checkbox"
                  checked={flaggedOnly}
                  onChange={(e) => setFlaggedOnly(e.target.checked)}
                  className="h-4 w-4 accent-warn"
                />
                <span>{t.showFlaggedOnly}</span>
              </label>
            </div>
          </div>

          {/* Summary KPI strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.plannedLabel}</div>
              <div className="text-2xl font-bold text-ink tabular-nums mt-0.5">{summary.planned}</div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.visitedLabel}</div>
              <div className="text-2xl font-bold text-ok tabular-nums mt-0.5">{summary.visited}</div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.skippedLabel}</div>
              <div className="text-2xl font-bold text-ink-muted tabular-nums mt-0.5">{summary.skipped}</div>
            </div>
            <div className="rounded-xl bg-surface border border-line p-3.5">
              <div className="text-xs text-ink-muted">{t.flaggedLabel}</div>
              <div className="text-2xl font-bold text-warn tabular-nums mt-0.5">{summary.flagged}</div>
            </div>
          </div>

          {/* Planned vs visited list */}
          {visibleRows.length === 0 ? (
            <div className="rounded-2xl bg-surface border border-line p-10 text-center space-y-2">
              <Calendar className="h-8 w-8 text-ink-muted/50 mx-auto" />
              <div className="text-sm font-bold text-ink">{formatIndiaDateLabel(selectedDate)}</div>
              <p className="text-xs text-ink-muted">{t.noVisitsForDate}</p>
            </div>
          ) : (
            <div className="rounded-2xl bg-surface border border-line divide-y divide-line overflow-hidden">
              {visibleRows.map((row) => {
                const v = row.visit;
                const statusLabel = !v
                  ? t.visitStatusPending
                  : v.status === 'open'
                    ? t.visitStatusOpen
                    : v.status === 'visited'
                      ? t.visitStatusVisited
                      : v.status === 'no_sale'
                        ? t.visitStatusNoSale
                        : t.visitStatusSkipped;
                const statusColor = !v
                  ? 'text-ink-muted'
                  : v.status === 'visited'
                    ? 'text-ok'
                    : v.status === 'open' || v.status === 'no_sale'
                      ? 'text-warn'
                      : 'text-ink-muted';

                return (
                  <div key={row.key} className="p-4 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="h-6 w-6 rounded-full bg-surface-muted text-ink text-xs font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {row.sequenceNumber}
                          </span>
                          <span className="text-sm font-bold text-ink">{row.shopName}</span>
                          {v?.flagged && (
                            <span className="inline-flex items-center gap-1 text-xs font-bold text-warn">
                              <AlertTriangle className="h-3.5 w-3.5" />
                              {t.flaggedLabel}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-8">
                          <span>{row.routeName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{row.salesmanName}</span>
                          {row.shopArea && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{row.shopArea}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <GoogleMapsNavButton
                          coordinates={
                            shopById[row.shopId]
                              ? { lat: shopById[row.shopId]!.lat, lng: shopById[row.shopId]!.lng }
                              : v
                                ? { lat: v.shopLat, lng: v.shopLng }
                                : null
                          }
                          shopName={row.shopName}
                          label={t.navigateGoogleMaps}
                          unavailableMessage={t.locationUnavailableGps}
                          compact
                          showUnavailableHint
                        />
                        <div className={`text-xs font-bold ${statusColor}`}>{statusLabel}</div>
                      </div>
                    </div>

                    {v && (
                      <div className="pl-8 text-xs text-ink-muted space-y-1">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
                          <span>
                            {t.checkInTime}: <strong className="text-ink">{formatIndiaTime(v.checkInAtMs)}</strong>
                            {v.checkInDistanceM !== null && ` (${formatDistance(v.checkInDistanceM)})`}
                          </span>
                          <span>
                            {t.checkOutTime}: <strong className="text-ink">{formatIndiaTime(v.checkOutAtMs)}</strong>
                            {v.checkOutDistanceM !== null && ` (${formatDistance(v.checkOutDistanceM)})`}
                          </span>
                        </div>

                        {v.flagged && v.flagReasonText && (
                          <div className="text-warn font-medium">
                            {t.flagReasonLabel}: {v.flagReasonText}
                          </div>
                        )}
                        {v.skipReason && (
                          <div>
                            {t.skipReasonLabel}: <span className="text-ink">{v.skipReason}</span>
                          </div>
                        )}
                        {v.noSaleReason && (
                          <div>
                            {t.noSaleReasonLabel}: <span className="text-ink">{v.noSaleReason}</span>
                          </div>
                        )}
                        {v.remark && (
                          <div>
                            {t.remarkLabel}: <span className="text-ink">{v.remark}</span>
                          </div>
                        )}
                        {(() => {
                          const sale = salesByVisitId[v.id];
                          return (
                            <div className="pt-1 flex flex-wrap items-center gap-2">
                              {sale && (
                                <span className="font-semibold text-ink tabular-nums">
                                  {sale.product} ({sale.quantity}) · {t.colSale}: {formatINR(sale.saleAmount)} ·{' '}
                                  <span className="text-ok">{t.colCash}: {formatINR(sale.cashAmount)}</span> ·{' '}
                                  <span className="text-brand">{t.colUpi}: {formatINR(sale.upiAmount)}</span> ·{' '}
                                  <span className={sale.balanceAmount > 0 ? 'text-warn' : 'text-ink-muted'}>
                                    {t.colBalance}: {formatINR(sale.balanceAmount)}
                                  </span>
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => onEditSale(v, sale || null)}
                                className="min-h-[30px] px-2.5 rounded-lg border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1"
                              >
                                <IndianRupee className="h-3 w-3 text-brand" />
                                <span>{sale ? t.editSale : t.addSale}</span>
                              </button>
                              {sale && (
                                <button
                                  type="button"
                                  onClick={() => onViewSaleHistory(v, sale)}
                                  className="min-h-[30px] px-2.5 rounded-lg border border-line bg-surface text-xs font-semibold text-ink-muted hover:text-brand hover:bg-brand-soft inline-flex items-center gap-1"
                                >
                                  <History className="h-3 w-3" />
                                  <span>{t.history}</span>
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {formOpen && (
        <RouteFormModal
          t={t}
          approvedShops={approvedShops}
          salesmen={salesmanOptions}
          editingRoute={editingRoute}
          onClose={() => {
            setFormOpen(false);
            setEditingRoute(null);
          }}
          onSave={onSaveRoute}
        />
      )}
    </div>
  );
}
