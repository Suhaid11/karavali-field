import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  IndianRupee,
  List,
  LogIn,
  LogOut,
  Map as MapIcon,
  Receipt,
  SkipForward,
} from 'lucide-react';
import type { ActiveVisitLock, RoutePlan, SaleEntry, Shop, VisitRecord } from '../types';
import type { Translations } from '../i18n/translations';
import { formatDistance, formatShopAddress } from '../utils/geo';
import {
  formatIndiaDateLabel,
  formatIndiaTime,
  getIndiaDateString,
  getShopByIdMap,
  isRouteScheduledOnDate,
  summarizeRouteProgress,
} from '../utils/routes';
import {
  fetchRoadRoute,
  formatDurationCompact,
  getRoutingConfig,
  type RoadRouteResult,
} from '../utils/routing';
import { formatINR } from '../utils/sales';
import { GoogleMapsNavButton } from './GoogleMapsNavButton';
import { TodayRouteMap } from './RouteMaps';
import {
  VisitActionModal,
  type VisitModalMode,
  type VisitModalSubmitPayload,
} from './VisitActionModal';

interface TodayRouteViewProps {
  t: Translations;
  routes: RoutePlan[];
  shops: Shop[];
  visits: VisitRecord[];
  salesByVisitId: Record<string, SaleEntry | undefined>;
  activeVisitLock: ActiveVisitLock | null;
  onVisitAction: (
    route: RoutePlan,
    shop: Shop,
    sequenceNumber: number,
    existingVisit: VisitRecord | null,
    payload: VisitModalSubmitPayload,
  ) => Promise<void>;
  onOpenSale: (visit: VisitRecord, existingSale: SaleEntry | null) => void;
  onNewInvoice?: (shop: Shop, route: RoutePlan) => void;
}

export function TodayRouteView({
  t,
  routes,
  shops,
  visits,
  salesByVisitId,
  activeVisitLock,
  onVisitAction,
  onOpenSale,
  onNewInvoice,
}: TodayRouteViewProps) {
  const todayIst = getIndiaDateString();
  const shopById = useMemo(() => getShopByIdMap(shops), [shops]);

  const todaysRoutes = useMemo(
    () => routes.filter((r) => isRouteScheduledOnDate(r, todayIst)),
    [routes, todayIst],
  );

  const [selectedRouteId, setSelectedRouteId] = useState<string>('');
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'map'>('list');
  const [modalState, setModalState] = useState<{
    mode: VisitModalMode;
    route: RoutePlan;
    shop: Shop;
    sequenceNumber: number;
    existingVisit: VisitRecord | null;
  } | null>(null);

  const activeRoute =
    todaysRoutes.find((r) => r.id === selectedRouteId) || todaysRoutes[0] || null;

  const visitsByShopId = useMemo(() => {
    const map: Record<string, VisitRecord | undefined> = {};
    if (!activeRoute) return map;
    for (const v of visits) {
      if (v.routeId === activeRoute.id && v.routeDate === todayIst) {
        map[v.shopId] = v;
      }
    }
    return map;
  }, [visits, activeRoute, todayIst]);

  const orderedStops = useMemo(() => {
    if (!activeRoute) return [];
    return activeRoute.shopIds
      .map((shopId, index) => {
        const shop = shopById[shopId];
        if (!shop) return null;
        const visit = visitsByShopId[shopId] || null;
        return {
          sequenceNumber: index + 1,
          shop,
          visit,
          status: visit ? visit.status : ('pending' as const),
          flagged: Boolean(visit?.flagged),
        };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);
  }, [activeRoute, shopById, visitsByShopId]);

  const routingConfig = useMemo(() => getRoutingConfig(), []);
  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);
  const [roadRouteErr, setRoadRouteErr] = useState<string | null>(null);

  useEffect(() => {
    if (routingConfig.provider === 'none' || orderedStops.length < 2) {
      setRoadRoute(null);
      setRoadRouteErr(null);
      return;
    }
    let cancelled = false;
    void fetchRoadRoute(
      orderedStops.map((s) => s.shop),
      routingConfig,
    ).then((outcome) => {
      if (cancelled) return;
      if (outcome.ok) {
        setRoadRoute(outcome.data);
        setRoadRouteErr(null);
      } else {
        setRoadRoute(null);
        setRoadRouteErr(`${t.roadRoutingError} (${outcome.message})`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [orderedStops, routingConfig, t.roadRoutingError]);

  const progress = useMemo(
    () => summarizeRouteProgress(orderedStops.map((s) => s.shop.id), visitsByShopId),
    [orderedStops, visitsByShopId],
  );

  const nextStop = useMemo(
    () => orderedStops.find((s) => s.status === 'open' || s.status === 'pending') ?? null,
    [orderedStops],
  );

  const openVisitTarget = useMemo(() => {
    if (!activeVisitLock) return null;
    const visit = visits.find((v) => v.id === activeVisitLock.visitId) || null;
    const route = routes.find((r) => r.id === activeVisitLock.routeId) || null;
    const shop = shopById[activeVisitLock.shopId] || null;
    if (!route || !shop) return null;
    const seq = Math.max(1, route.shopIds.indexOf(shop.id) + 1);
    return { route, shop, sequenceNumber: seq, visit };
  }, [activeVisitLock, visits, routes, shopById]);

  if (todaysRoutes.length === 0) {
    return (
      <div className="max-w-lg mx-auto px-4 py-14 text-center space-y-3">
        <Calendar className="h-9 w-9 text-ink-muted/50 mx-auto" />
        <h1 className="text-xl font-bold text-ink">{t.noTodayRoutesTitle}</h1>
        <p className="text-sm text-ink-muted">{t.noTodayRoutesSubtitle}</p>
        <p className="text-xs text-ink-muted font-medium">{formatIndiaDateLabel(todayIst)}</p>
      </div>
    );
  }

  const pct = progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;

  return (
    <div className="flex-1 flex flex-col lg:grid lg:grid-cols-[440px_1fr] lg:h-[calc(100dvh-56px)]">
      {/* Left list column */}
      <div
        className={`flex flex-col border-r border-line bg-surface lg:h-full lg:overflow-hidden ${
          mobileView === 'map' ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="p-4 space-y-3 border-b border-line shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-ink-muted">
                {formatIndiaDateLabel(todayIst)} · IST
              </div>
              <h1 className="text-base font-bold text-ink leading-tight">
                {activeRoute?.name}
              </h1>
            </div>

            <div className="flex lg:hidden items-center gap-1 p-0.5 rounded-lg bg-surface-muted shrink-0">
              <button
                type="button"
                onClick={() => setMobileView('list')}
                className="min-h-[34px] px-2.5 rounded-md bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1 shadow-xs"
              >
                <List className="h-3.5 w-3.5" />
                <span>{t.list}</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileView('map')}
                className="min-h-[34px] px-2.5 rounded-md text-ink-muted text-xs font-semibold inline-flex items-center gap-1"
              >
                <MapIcon className="h-3.5 w-3.5" />
                <span>{t.map}</span>
              </button>
            </div>
          </div>

          {todaysRoutes.length > 1 && (
            <select
              aria-label={t.routes}
              value={activeRoute?.id || ''}
              onChange={(e) => setSelectedRouteId(e.target.value)}
              className="h-10 w-full rounded-xl border border-line bg-canvas px-3 text-xs font-semibold text-ink"
            >
              {todaysRoutes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} ({r.shopIds.length})
                </option>
              ))}
            </select>
          )}

          {/* Progress bar e.g. "4 of 12" */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-ink tabular-nums" data-testid="today-progress">
                {progress.done} {t.progressOf} {progress.total}
              </span>
              <span className="text-ink-muted tabular-nums">
                {t.visitStatusVisited}: {progress.visited + progress.noSale} · {t.visitStatusSkipped}:{' '}
                {progress.skipped}
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-muted overflow-hidden">
              <div
                className="h-full bg-brand transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
            {roadRoute && (
              <div className="text-xs font-semibold text-brand tabular-nums">
                {t.roadRouteActiveLabel}: {formatDistance(roadRoute.distanceM)} ·{' '}
                {formatDurationCompact(roadRoute.durationSec)} ({roadRoute.provider.toUpperCase()})
              </div>
            )}
            {roadRouteErr && (
              <div className="text-[11px] font-medium text-warn">{roadRouteErr}</div>
            )}
          </div>

          {nextStop && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas border border-line px-3 py-2">
              <div className="min-w-0 text-xs">
                <div className="text-ink-muted font-medium">
                  #{nextStop.sequenceNumber} · {nextStop.shop.area || nextStop.shop.town}
                </div>
                <div className="font-bold text-ink truncate">{nextStop.shop.shopName}</div>
              </div>
              <GoogleMapsNavButton
                coordinates={{ lat: nextStop.shop.lat, lng: nextStop.shop.lng }}
                shopName={nextStop.shop.shopName}
                label={t.navigateNextStop}
                unavailableMessage={t.locationUnavailableGps}
                compact
                showUnavailableHint
              />
            </div>
          )}

          {activeVisitLock && (
            <div className="rounded-xl bg-warn-soft border border-warn/30 px-3 py-2.5 text-xs flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-warn">{t.openVisitBanner}</div>
                <div className="text-ink truncate">{activeVisitLock.shopName}</div>
              </div>
              {openVisitTarget && (
                <button
                  type="button"
                  onClick={() =>
                    setModalState({
                      mode: 'checkout',
                      route: openVisitTarget.route,
                      shop: openVisitTarget.shop,
                      sequenceNumber: openVisitTarget.sequenceNumber,
                      existingVisit: openVisitTarget.visit,
                    })
                  }
                  className="min-h-[36px] px-3 rounded-lg bg-warn text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  {t.checkOut}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Numbered shops list */}
        <div className="flex-1 overflow-y-auto divide-y divide-line">
          {orderedStops.map((stop) => {
            const v = stop.visit;
            const isSelected = selectedShopId === stop.shop.id;
            const isThisOpen = activeVisitLock?.shopId === stop.shop.id && v?.status === 'open';
            const blockedByAnotherOpen = Boolean(activeVisitLock && !isThisOpen);
            const addr = formatShopAddress(stop.shop);

            const statusBadge =
              stop.status === 'visited'
                ? { text: t.visitStatusVisited, cls: 'text-ok' }
                : stop.status === 'no_sale'
                  ? { text: t.visitStatusNoSale, cls: 'text-warn' }
                  : stop.status === 'skipped'
                    ? { text: t.visitStatusSkipped, cls: 'text-ink-muted' }
                    : stop.status === 'open'
                      ? { text: t.visitStatusOpen, cls: 'text-warn' }
                      : { text: t.visitStatusPending, cls: 'text-brand' };

            return (
              <article
                key={stop.shop.id}
                className={`p-4 space-y-3 transition-colors ${
                  isSelected ? 'bg-brand-soft/45' : 'bg-surface hover:bg-canvas/70'
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedShopId(stop.shop.id)}
                    className={`h-8 w-8 rounded-full text-xs font-bold flex items-center justify-center shrink-0 tabular-nums text-white ${
                      stop.status === 'visited' || stop.status === 'no_sale'
                        ? 'bg-ok'
                        : stop.status === 'open'
                          ? 'bg-warn'
                          : stop.status === 'skipped'
                            ? 'bg-ink-muted'
                            : 'bg-brand'
                    }`}
                  >
                    {stop.sequenceNumber}
                  </button>

                  <div className="min-w-0 flex-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setSelectedShopId(stop.shop.id)}
                      className="text-left w-full"
                    >
                      <h2 className="text-base font-bold text-ink leading-snug truncate">
                        {stop.shop.shopName}
                      </h2>
                    </button>
                    <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-1.5">
                      <span>{stop.shop.ownerName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{stop.shop.phone}</span>
                    </div>
                    {addr && <div className="text-xs text-ink-muted">{addr}</div>}

                    <div className="pt-1 text-xs flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={`font-bold ${statusBadge.cls}`}>{statusBadge.text}</span>
                      {v?.flagged && (
                        <span className="inline-flex items-center gap-1 text-warn font-semibold">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          {t.flaggedLabel}
                        </span>
                      )}
                      {v?.checkInAtMs && (
                        <span className="text-ink-muted tabular-nums">
                          {formatIndiaTime(v.checkInAtMs)}
                          {v.checkOutAtMs ? ` – ${formatIndiaTime(v.checkOutAtMs)}` : ''}
                        </span>
                      )}
                      {v?.checkInDistanceM !== null && v?.checkInDistanceM !== undefined && (
                        <span className="text-ink-muted tabular-nums">
                          · {formatDistance(v.checkInDistanceM)}
                        </span>
                      )}
                    </div>

                    {v?.skipReason && (
                      <div className="text-xs text-ink-muted pt-0.5">
                        {t.skipReasonLabel}: <span className="text-ink">{v.skipReason}</span>
                      </div>
                    )}
                    {v?.noSaleReason && (
                      <div className="text-xs text-ink-muted pt-0.5">
                        {t.noSaleReasonLabel}: <span className="text-ink">{v.noSaleReason}</span>
                      </div>
                    )}
                    {v?.remark && (
                      <div className="text-xs text-ink-muted pt-0.5">
                        {t.remarkLabel}: <span className="text-ink">{v.remark}</span>
                      </div>
                    )}
                    {v && salesByVisitId[v.id] && (
                      <div className="pt-1 text-xs font-semibold text-ink tabular-nums flex flex-wrap gap-x-2">
                        <span>{salesByVisitId[v.id]!.product}</span>
                        <span className="text-ink-muted">·</span>
                        <span>{t.colSale}: {formatINR(salesByVisitId[v.id]!.saleAmount)}</span>
                        <span className="text-ok">{t.colCash}: {formatINR(salesByVisitId[v.id]!.cashAmount)}</span>
                        <span className="text-brand">{t.colUpi}: {formatINR(salesByVisitId[v.id]!.upiAmount)}</span>
                        <span className={salesByVisitId[v.id]!.balanceAmount > 0 ? 'text-warn' : 'text-ink-muted'}>
                          {t.colBalance}: {formatINR(salesByVisitId[v.id]!.balanceAmount)}
                        </span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Action buttons */}
                <div className="flex flex-wrap items-center gap-2 pl-11">
                  <GoogleMapsNavButton
                    coordinates={{ lat: stop.shop.lat, lng: stop.shop.lng }}
                    shopName={stop.shop.shopName}
                    label={t.navigateGoogleMaps}
                    unavailableMessage={t.locationUnavailableGps}
                    showUnavailableHint
                  />

                  {stop.status === 'pending' && activeRoute && (
                    <>
                      <button
                        type="button"
                        disabled={blockedByAnotherOpen}
                        title={blockedByAnotherOpen ? t.oneOpenVisitError : undefined}
                        onClick={() =>
                          setModalState({
                            mode: 'checkin',
                            route: activeRoute,
                            shop: stop.shop,
                            sequenceNumber: stop.sequenceNumber,
                            existingVisit: null,
                          })
                        }
                        className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 disabled:opacity-40"
                      >
                        <LogIn className="h-3.5 w-3.5" />
                        <span>{t.checkIn}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setModalState({
                            mode: 'skip',
                            route: activeRoute,
                            shop: stop.shop,
                            sequenceNumber: stop.sequenceNumber,
                            existingVisit: null,
                          })
                        }
                        className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink-muted hover:text-ink hover:bg-surface-muted inline-flex items-center gap-1.5"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                        <span>{t.skipShop}</span>
                      </button>
                    </>
                  )}

                  {isThisOpen && activeRoute && (
                    <button
                      type="button"
                      onClick={() =>
                        setModalState({
                          mode: 'checkout',
                          route: activeRoute,
                          shop: stop.shop,
                          sequenceNumber: stop.sequenceNumber,
                          existingVisit: v,
                        })
                      }
                      className="min-h-[40px] px-3.5 rounded-xl bg-warn text-white text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>{t.checkOut}</span>
                    </button>
                  )}

                  {v && (v.status === 'open' || v.status === 'visited' || v.status === 'no_sale') && (
                    <button
                      type="button"
                      onClick={() => onOpenSale(v, salesByVisitId[v.id] || null)}
                      className="min-h-[40px] px-3 rounded-xl bg-brand-soft text-brand text-xs font-semibold hover:bg-brand hover:text-white transition-colors inline-flex items-center gap-1.5"
                    >
                      <IndianRupee className="h-3.5 w-3.5" />
                      <span>{salesByVisitId[v.id] ? t.editSale : t.addSale}</span>
                    </button>
                  )}

                  {onNewInvoice && activeRoute && (
                    <button
                      type="button"
                      onClick={() => onNewInvoice(stop.shop, activeRoute)}
                      className="min-h-[40px] px-3 rounded-xl bg-ok/15 text-ok text-xs font-semibold hover:bg-ok hover:text-white transition-colors inline-flex items-center gap-1.5"
                    >
                      <Receipt className="h-3.5 w-3.5" />
                      <span>New Invoice</span>
                    </button>
                  )}

                  {(stop.status === 'visited' || stop.status === 'no_sale') && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-ok">
                      <CheckCircle2 className="h-4 w-4" />
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Right column: Numbered Route Map */}
      <div
        className={`relative bg-surface-muted lg:h-full ${
          mobileView === 'map' ? 'block h-[calc(100dvh-116px)] w-full' : 'hidden lg:block'
        }`}
      >
        {mobileView === 'map' && (
          <button
            type="button"
            onClick={() => setMobileView('list')}
            className="lg:hidden absolute top-3 right-3 z-[500] min-h-[42px] px-3.5 rounded-xl bg-surface border border-line shadow-sm text-xs font-semibold text-ink inline-flex items-center gap-1.5"
          >
            <List className="h-4 w-4 text-brand" />
            <span>{t.list}</span>
          </button>
        )}

        <TodayRouteMap
          key={`tmap-${mobileView}-${activeRoute?.id || 'none'}`}
          stops={orderedStops.map((s) => ({
            sequenceNumber: s.sequenceNumber,
            shop: s.shop,
            status: s.status,
            flagged: s.flagged,
          }))}
          selectedShopId={selectedShopId}
          onSelectShop={(id) => setSelectedShopId(id)}
          roadGeometry={roadRoute?.geometry || null}
          t={t}
        />
      </div>

      {modalState && (
        <VisitActionModal
          t={t}
          mode={modalState.mode}
          shop={modalState.shop}
          sequenceNumber={modalState.sequenceNumber}
          onClose={() => setModalState(null)}
          onSubmit={(payload) =>
            onVisitAction(
              modalState.route,
              modalState.shop,
              modalState.sequenceNumber,
              modalState.existingVisit,
              payload,
            )
          }
        />
      )}
    </div>
  );
}
