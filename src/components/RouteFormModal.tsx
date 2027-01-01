import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  List,
  Loader2,
  Map as MapIcon,
  Route as RouteIcon,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AppUser, RouteDraft, RoutePlan, RouteRepeat, Shop } from '../types';
import type { Translations } from '../i18n/translations';
import { formatDistance } from '../utils/geo';
import {
  computeRouteDistanceM,
  getIndiaDateString,
  getShopByIdMap,
  isValidDateString,
  moveItemInList,
  optimiseRouteOrder,
  sanitizeWeekdays,
} from '../utils/routes';
import {
  fetchRoadRoute,
  formatDurationCompact,
  getRoutingConfig,
  optimiseStopsByRoadMatrix,
  type RoadRouteResult,
} from '../utils/routing';
import { GoogleMapsNavButton } from './GoogleMapsNavButton';
import { RoutePickerMap } from './RouteMaps';

interface RouteFormModalProps {
  t: Translations;
  approvedShops: Shop[];
  salesmen: AppUser[];
  editingRoute: RoutePlan | null;
  onClose: () => void;
  onSave: (draft: RouteDraft) => Promise<void>;
}

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // Mon..Sun

export function RouteFormModal({
  t,
  approvedShops,
  salesmen,
  editingRoute,
  onClose,
  onSave,
}: RouteFormModalProps) {
  const routingConfig = useMemo(() => getRoutingConfig(), []);
  const hasRoadRouting = routingConfig.provider !== 'none';

  const [name, setName] = useState(editingRoute?.name || '');
  const [salesmanUid, setSalesmanUid] = useState(
    editingRoute?.salesmanUid ||
      salesmen.find((u) => u.active && u.role === 'salesman')?.uid ||
      salesmen.find((u) => u.active)?.uid ||
      salesmen[0]?.uid ||
      '',
  );
  const [repeat, setRepeat] = useState<RouteRepeat>(editingRoute?.repeat || 'weekly');
  const [startDate, setStartDate] = useState(editingRoute?.startDate || getIndiaDateString());
  const [weekdays, setWeekdays] = useState<number[]>(
    editingRoute?.weekdays?.length ? [...editingRoute.weekdays] : [1],
  );
  const [shopIds, setShopIds] = useState<string[]>(() => {
    if (!editingRoute) return [];
    const approvedIds = new Set(approvedShops.map((s) => s.id));
    return editingRoute.shopIds.filter((id) => approvedIds.has(id));
  });

  const [pickerMode, setPickerMode] = useState<'list' | 'map'>('list');
  const [shopSearch, setShopSearch] = useState('');
  const [keepLastFixed, setKeepLastFixed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optimisedNote, setOptimisedNote] = useState<string | null>(null);
  const [roadOptimising, setRoadOptimising] = useState(false);
  const [roadError, setRoadError] = useState<string | null>(null);
  const [roadRoute, setRoadRoute] = useState<RoadRouteResult | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const shopById = useMemo(() => getShopByIdMap(approvedShops), [approvedShops]);
  const orderedSelectedShops = useMemo(
    () => shopIds.map((id) => shopById[id]).filter((s): s is Shop => Boolean(s)),
    [shopIds, shopById],
  );
  const totalDistanceM = useMemo(
    () => computeRouteDistanceM(orderedSelectedShops),
    [orderedSelectedShops],
  );

  // Fetch genuine road geometry whenever a self-hosted routing engine is configured
  useEffect(() => {
    if (!hasRoadRouting || orderedSelectedShops.length < 2) {
      setRoadRoute(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchRoadRoute(orderedSelectedShops, routingConfig).then((outcome) => {
        if (cancelled) return;
        if (outcome.ok) {
          setRoadRoute(outcome.data);
          setRoadError(null);
        } else {
          setRoadRoute(null);
          setRoadError(`${t.roadRoutingError} (${outcome.message})`);
        }
      });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [hasRoadRouting, orderedSelectedShops, routingConfig, t.roadRoutingError]);

  const filteredShops = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();
    if (!q) return approvedShops;
    return approvedShops.filter(
      (s) =>
        s.shopName.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.area.toLowerCase().includes(q) ||
        s.town.toLowerCase().includes(q),
    );
  }, [approvedShops, shopSearch]);

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : sanitizeWeekdays([...prev, day]),
    );
    setError(null);
  };

  const toggleShop = (shopId: string) => {
    setShopIds((prev) =>
      prev.includes(shopId) ? prev.filter((id) => id !== shopId) : [...prev, shopId],
    );
    setOptimisedNote(null);
    setRoadError(null);
    setError(null);
  };

  const handleStraightLineOrder = () => {
    if (orderedSelectedShops.length < 2) return;
    const nextIds = optimiseRouteOrder(orderedSelectedShops, undefined, keepLastFixed);
    setShopIds(nextIds);
    setRoadError(null);
    setOptimisedNote(t.routeOptimisedToast);
  };

  const handleRoadOptimise = async () => {
    if (!hasRoadRouting || orderedSelectedShops.length < 2) return;
    setRoadOptimising(true);
    setRoadError(null);
    setOptimisedNote(null);
    try {
      const outcome = await optimiseStopsByRoadMatrix(
        orderedSelectedShops,
        keepLastFixed,
        routingConfig,
      );
      if (!outcome.ok) {
        setRoadError(`${t.roadRoutingError} (${outcome.message})`);
        return;
      }
      setShopIds(outcome.data.orderedShopIds);
      const summaryParts = [
        t.roadOptimisedToast,
        formatDistance(outcome.data.distanceM),
        outcome.data.durationSec ? formatDurationCompact(outcome.data.durationSec) : '',
      ].filter(Boolean);
      setOptimisedNote(summaryParts.join(' · '));
    } finally {
      setRoadOptimising(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim().slice(0, 100);
    const cleanDays = sanitizeWeekdays(weekdays);
    const chosenSalesman = salesmen.find((u) => u.uid === salesmanUid);

    if (cleanName.length < 2) {
      setError(t.errRouteName);
      return;
    }
    if (!chosenSalesman) {
      setError(t.errRouteSalesman);
      return;
    }
    if (!isValidDateString(startDate)) {
      setError(t.errRouteDate);
      return;
    }
    if (cleanDays.length === 0) {
      setError(t.errRouteWeekdays);
      return;
    }
    if (shopIds.length === 0) {
      setError(t.errRouteShops);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: editingRoute?.id,
        name: cleanName,
        salesmanUid: chosenSalesman.uid,
        salesmanName: chosenSalesman.displayName || chosenSalesman.email,
        shopIds,
        weekdays: cleanDays,
        repeat,
        startDate,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save route.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1150] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="route-form-title"
    >
      <div className="w-full sm:max-w-3xl max-h-[94dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
          <h2 id="route-form-title" className="text-lg font-bold text-ink">
            {editingRoute ? t.editRoute : t.newRoute}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form id="route-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          <p className="text-xs text-ink-muted bg-canvas border border-line rounded-xl px-3.5 py-2.5">
            {t.snapshotPreservedNote}
          </p>

          {/* Route name & salesman */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="route-name" className="block text-sm font-semibold text-ink mb-1.5">
                {t.routeName} *
              </label>
              <input
                id="route-name"
                type="text"
                required
                minLength={2}
                maxLength={100}
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                placeholder={t.routeNamePlaceholder}
                className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
            </div>

            <div>
              <label htmlFor="route-salesman" className="block text-sm font-semibold text-ink mb-1.5">
                {t.assignSalesman} *
              </label>
              <select
                id="route-salesman"
                required
                value={salesmanUid}
                onChange={(e) => {
                  setSalesmanUid(e.target.value);
                  setError(null);
                }}
                className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              >
                <option value="">{t.selectSalesman}</option>
                {salesmen.map((u) => (
                  <option key={u.uid} value={u.uid}>
                    {u.displayName} ({u.role === 'admin' ? t.adminRole : t.salesmanRole}
                    {u.active ? '' : ` · ${t.inactive}`})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Repeat & start date */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="route-repeat" className="block text-sm font-semibold text-ink mb-1.5">
                {t.repeatLabel}
              </label>
              <select
                id="route-repeat"
                value={repeat}
                onChange={(e) => setRepeat(e.target.value as RouteRepeat)}
                className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              >
                <option value="weekly">{t.repeatWeekly}</option>
                <option value="fortnightly">{t.repeatFortnightly}</option>
                <option value="monthly">{t.repeatMonthly}</option>
              </select>
            </div>

            <div>
              <label htmlFor="route-start-date" className="block text-sm font-semibold text-ink mb-1.5">
                {t.startDate} *
              </label>
              <input
                id="route-start-date"
                type="date"
                required
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setError(null);
                }}
                className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
            </div>
          </div>

          {/* Weekdays */}
          <div className="space-y-2">
            <div className="text-sm font-semibold text-ink">{t.weekdaysLabel} *</div>
            <div className="grid grid-cols-7 gap-1.5">
              {WEEKDAY_ORDER.map((day) => {
                const active = weekdays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => toggleWeekday(day)}
                    aria-pressed={active}
                    className={`min-h-[44px] rounded-xl text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-brand text-white border-brand'
                        : 'bg-surface text-ink-muted border-line hover:text-ink'
                    }`}
                  >
                    {t.weekdayShort[day]}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Approved shops picker */}
          <section className="space-y-3 pt-2 border-t border-line">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-ink">{t.pickShopsTitle}</h3>
                <p className="text-xs text-ink-muted">{t.approvedShopsOnly}</p>
              </div>
              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-surface-muted">
                <button
                  type="button"
                  onClick={() => setPickerMode('list')}
                  className={`min-h-[34px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 ${
                    pickerMode === 'list' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>{t.list}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPickerMode('map')}
                  className={`min-h-[34px] px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1 ${
                    pickerMode === 'map' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
                  }`}
                >
                  <MapIcon className="h-3.5 w-3.5" />
                  <span>{t.map}</span>
                </button>
              </div>
            </div>

            {approvedShops.length === 0 ? (
              <div className="rounded-xl bg-warn-soft text-warn px-4 py-3 text-xs font-semibold">
                {t.noApprovedShopsForRoute}
              </div>
            ) : pickerMode === 'list' ? (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={shopSearch}
                    onChange={(e) => setShopSearch(e.target.value)}
                    placeholder={t.searchPlaceholder}
                    className="h-10 w-full rounded-xl border border-line bg-canvas pl-9 pr-3 text-xs text-ink"
                  />
                </div>
                <div className="max-h-56 overflow-y-auto rounded-xl border border-line divide-y divide-line">
                  {filteredShops.map((shop) => {
                    const orderIdx = shopIds.indexOf(shop.id);
                    const checked = orderIdx >= 0;
                    return (
                      <label
                        key={shop.id}
                        className={`flex items-center gap-3 px-3.5 py-2.5 cursor-pointer text-xs transition-colors ${
                          checked ? 'bg-brand-soft/45' : 'bg-surface hover:bg-canvas'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleShop(shop.id)}
                          className="h-4 w-4 accent-brand shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-ink truncate">{shop.shopName}</div>
                          <div className="text-ink-muted truncate">
                            {shop.area || shop.town} · {shop.ownerName}
                          </div>
                        </div>
                        {checked && (
                          <span className="h-6 w-6 rounded-full bg-brand text-white text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                            {orderIdx + 1}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="space-y-1.5">
                <p className="text-xs text-ink-muted">{t.pickOnMapHint}</p>
                <RoutePickerMap
                  approvedShops={approvedShops}
                  selectedShopIds={shopIds}
                  onToggleShop={toggleShop}
                  roadGeometry={roadRoute?.geometry || null}
                  t={t}
                />
              </div>
            )}
          </section>

          {/* Ordered stops & Honest Road/Straight-Line Ordering */}
          <section className="space-y-3 pt-2 border-t border-line">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h3 className="text-sm font-bold text-ink">
                  {t.routeOrderTitle} ({orderedSelectedShops.length})
                </h3>
                {orderedSelectedShops.length >= 2 && (
                  <div className="text-xs text-ink-muted tabular-nums flex flex-wrap gap-x-3 gap-y-0.5">
                    <span>
                      {t.totalDistanceLabel}: {formatDistance(totalDistanceM)}
                    </span>
                    {roadRoute && (
                      <span className="text-brand font-semibold">
                        {t.roadDistanceLabel}: {formatDistance(roadRoute.distanceM)} ·{' '}
                        {formatDurationCompact(roadRoute.durationSec)} ({roadRoute.provider.toUpperCase()})
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {hasRoadRouting && (
                  <button
                    type="button"
                    data-testid="optimise-road-btn"
                    onClick={() => void handleRoadOptimise()}
                    disabled={orderedSelectedShops.length < 2 || roadOptimising}
                    className="min-h-[40px] px-3.5 rounded-xl bg-brand text-white text-xs font-semibold hover:bg-brand-hover inline-flex items-center gap-1.5 disabled:opacity-40"
                  >
                    {roadOptimising ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <RouteIcon className="h-3.5 w-3.5" />
                    )}
                    <span>{t.roadOptimiseBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  data-testid="straight-line-order-btn"
                  onClick={handleStraightLineOrder}
                  disabled={orderedSelectedShops.length < 2}
                  className="min-h-[40px] px-3.5 rounded-xl border border-brand/30 bg-brand-soft text-brand text-xs font-semibold hover:opacity-90 inline-flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>{t.straightLineOrderBtn}</span>
                </button>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                data-testid="keep-last-stop-fixed"
                checked={keepLastFixed}
                onChange={(e) => setKeepLastFixed(e.target.checked)}
                className="h-4 w-4 accent-brand"
              />
              <span>{t.keepLastStopFixed}</span>
            </label>

            {!hasRoadRouting && (
              <div
                data-testid="road-routing-unconfigured-note"
                className="rounded-xl bg-canvas border border-line px-3 py-2 text-xs text-ink-muted"
              >
                {t.roadRoutingNotConfigured}
              </div>
            )}

            {roadError && (
              <div className="rounded-xl bg-warn-soft text-warn px-3 py-2 text-xs font-semibold">
                {roadError}
              </div>
            )}

            {optimisedNote && (
              <div className="rounded-xl bg-ok-soft text-ok px-3 py-2 text-xs font-semibold">
                {optimisedNote}
              </div>
            )}

            {orderedSelectedShops.length > 0 && (
              <ol className="rounded-xl border border-line divide-y divide-line overflow-hidden">
                {orderedSelectedShops.map((shop, index) => (
                  <li
                    key={shop.id}
                    className="flex items-center gap-3 px-3 py-2.5 bg-surface text-xs"
                  >
                    <span className="h-7 w-7 rounded-full bg-brand text-white font-bold flex items-center justify-center shrink-0 tabular-nums">
                      {index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink truncate">{shop.shopName}</div>
                      <div className="text-ink-muted truncate">{shop.area || shop.town}</div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1 shrink-0">
                      <GoogleMapsNavButton
                        coordinates={{ lat: shop.lat, lng: shop.lng }}
                        shopName={shop.shopName}
                        label={t.navigateGoogleMaps}
                        unavailableMessage={t.locationUnavailableGps}
                        compact
                      />
                      <button
                        type="button"
                        onClick={() => setShopIds((prev) => moveItemInList(prev, index, index - 1))}
                        disabled={index === 0}
                        aria-label={`${t.moveUp} ${shop.shopName}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-line text-ink hover:bg-surface-muted disabled:opacity-30 inline-flex items-center justify-center"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShopIds((prev) => moveItemInList(prev, index, index + 1))}
                        disabled={index === orderedSelectedShops.length - 1}
                        aria-label={`${t.moveDown} ${shop.shopName}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg border border-line text-ink hover:bg-surface-muted disabled:opacity-30 inline-flex items-center justify-center"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleShop(shop.id)}
                        aria-label={`${t.removeStop} ${shop.shopName}`}
                        className="min-h-[36px] min-w-[36px] rounded-lg text-ink-muted hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </section>

          {error && (
            <div className="rounded-xl bg-danger-soft text-danger px-3.5 py-2.5 text-xs font-medium" role="alert">
              {error}
            </div>
          )}

        </form>

        <div className="px-5 py-3.5 border-t border-line bg-surface shrink-0 flex flex-col-reverse sm:flex-row gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-12 w-full sm:w-36 shrink-0 rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted"
          >
            {t.cancel}
          </button>
          <button
            type="submit"
            form="route-form"
            disabled={saving}
            className="h-12 w-full sm:flex-1 shrink-0 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{t.saveRoute}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
