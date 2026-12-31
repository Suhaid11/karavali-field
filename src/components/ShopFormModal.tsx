import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Crosshair,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import type { RoutePlan, Shop, ShopDraft, UserRole } from '../types';
import type { Translations } from '../i18n/translations';
import {
  buildNavigationLink,
  detectNavPlatform,
  findNearbyDuplicates,
  formatDistance,
  GPS_EXCELLENT_ACCURACY_M,
  GPS_WATCH_DURATION_MS,
  isValidCoordinates,
  isWithinBengaluru,
  needsGpsRetry,
} from '../utils/geo';
import { compressImageFile, formatByteSize } from '../utils/image';
import {
  generateClientId,
  isSafePhotoUrl,
  isShopPhotoRef,
  sanitizeShopDraftForSave,
  validateShopDraft,
  type ShopValidationErrors,
} from '../utils/validation';
import { LocationPickerMap } from './ShopMap';

interface ShopFormModalProps {
  t: Translations;
  role: UserRole;
  existingShops: Shop[];
  permittedRoutes?: RoutePlan[];
  editingShop: Shop | null;
  initialPhotoSrc?: string;
  onClose: () => void;
  onSave: (draft: ShopDraft) => Promise<void>;
}

interface GpsReading {
  lat: number;
  lng: number;
  accuracyM: number;
}

export function ShopFormModal({
  t,
  role,
  existingShops,
  permittedRoutes = [],
  editingShop,
  initialPhotoSrc,
  onClose,
  onSave,
}: ShopFormModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const watchIdRef = useRef<number | null>(null);
  const watchTimeoutRef = useRef<number | null>(null);
  const tickIntervalRef = useRef<number | null>(null);
  const bestReadingRef = useRef<GpsReading | null>(null);
  const mountedRef = useRef(true);
  const forceOverwriteOnNextGuessRef = useRef(false);

  const [draft, setDraft] = useState<ShopDraft>(() =>
    editingShop
      ? {
          id: editingShop.id,
          clientId: editingShop.clientId,
          shopName: editingShop.shopName,
          ownerName: editingShop.ownerName,
          phone: editingShop.phone,
          floorUnit: editingShop.floorUnit || '',
          street: editingShop.street,
          area: editingShop.area,
          landmark: editingShop.landmark || '',
          town: editingShop.town,
          pinCode: editingShop.pinCode,
          lat: editingShop.lat,
          lng: editingShop.lng,
          gpsAccuracyM: editingShop.gpsAccuracyM,
          addressStatus: editingShop.addressStatus,
          photoUrl: editingShop.photoUrl,
          remarks: editingShop.remarks || '',
          routeId: editingShop.routeId || permittedRoutes[0]?.id || '',
          displayAddress: editingShop.displayAddress,
          state: editingShop.state,
          placeCategory: editingShop.placeCategory,
          mapFeatureId: editingShop.mapFeatureId,
        }
      : {
          clientId: generateClientId('shop'),
          shopName: '',
          ownerName: '',
          phone: '',
          floorUnit: '',
          street: '',
          area: '',
          landmark: '',
          town: 'Bengaluru',
          pinCode: '',
          lat: 0,
          lng: 0,
          gpsAccuracyM: 0,
          addressStatus: 'manual',
          photoUrl: '',
          remarks: '',
          routeId: permittedRoutes[0]?.id || '',
        },
  );

  const [hasLocation, setHasLocation] = useState<boolean>(
    Boolean(editingShop && isValidCoordinates(editingShop.lat, editingShop.lng)),
  );
  const [gettingGps, setGettingGps] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [liveBestAccuracy, setLiveBestAccuracy] = useState<number | null>(null);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [readSignal, setReadSignal] = useState(0);
  const [guessedFields, setGuessedFields] = useState<{ street: boolean; area: boolean }>({
    street: false,
    area: false,
  });
  const [tileNote, setTileNote] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [photoMeta, setPhotoMeta] = useState<{ orig: number; comp: number; w: number; h: number } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [errors, setErrors] = useState<ShopValidationErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const navPlatform = useMemo(() => detectNavPlatform(), []);
  const draftRef = useRef(draft);
  const guessedFieldsRef = useRef(guessedFields);
  draftRef.current = draft;
  guessedFieldsRef.current = guessedFields;

  const stopGpsWatch = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (watchTimeoutRef.current !== null) {
      window.clearTimeout(watchTimeoutRef.current);
      watchTimeoutRef.current = null;
    }
    if (tickIntervalRef.current !== null) {
      window.clearInterval(tickIntervalRef.current);
      tickIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      mountedRef.current = false;
      stopGpsWatch();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, stopGpsWatch]);

  const nearbyDuplicates = useMemo(() => {
    if (!hasLocation && draft.shopName.trim().length < 3 && draft.phone.trim().length < 10) {
      return [];
    }
    return findNearbyDuplicates(
      {
        id: editingShop?.id,
        shopName: draft.shopName,
        phone: draft.phone,
        lat: hasLocation ? draft.lat : 0,
        lng: hasLocation ? draft.lng : 0,
      },
      existingShops,
    ).slice(0, 3);
  }, [draft.shopName, draft.phone, draft.lat, draft.lng, hasLocation, editingShop?.id, existingShops]);

  const handleTileAddressGuess = useCallback(
    (guess: { street: string; area: string }) => {
      const force = forceOverwriteOnNextGuessRef.current;
      forceOverwriteOnNextGuessRef.current = false;

      if (!guess.street && !guess.area) {
        if (force) setTileNote({ kind: 'warn', text: t.tileGuessEmpty });
        return;
      }

      const prev = draftRef.current;
      const prevGuessed = guessedFieldsRef.current;

      const nextStreet =
        guess.street && (force || !prev.street.trim() || prevGuessed.street)
          ? guess.street
          : prev.street;
      const nextArea =
        guess.area && (force || !prev.area.trim() || prevGuessed.area)
          ? guess.area
          : prev.area;

      const updatedStreet = Boolean(guess.street) && (nextStreet !== prev.street || force);
      const updatedArea = Boolean(guess.area) && (nextArea !== prev.area || force);

      if (updatedStreet || updatedArea) {
        setDraft((current) => ({
          ...current,
          street: updatedStreet ? nextStreet : current.street,
          area: updatedArea ? nextArea : current.area,
          addressStatus: 'manual',
        }));
        setGuessedFields((current) => ({
          street: updatedStreet ? true : current.street,
          area: updatedArea ? true : current.area,
        }));
        setTileNote({ kind: 'ok', text: t.tileGuessNote });
      }
    },
    [t.tileGuessEmpty, t.tileGuessNote],
  );

  const finalizeGpsWatch = useCallback(() => {
    stopGpsWatch();
    if (!mountedRef.current) return;
    setGettingGps(false);
    setSecondsLeft(0);
    setLiveBestAccuracy(null);

    const best = bestReadingRef.current;
    if (!best) {
      setGpsError(t.gpsUnavailable);
      return;
    }

    setHasLocation(true);
    setErrors((prev) => ({ ...prev, location: undefined }));
    setDraft((prev) => ({
      ...prev,
      lat: best.lat,
      lng: best.lng,
      gpsAccuracyM: best.accuracyM,
    }));
    setReadSignal((n) => n + 1);
  }, [stopGpsWatch, t.gpsUnavailable]);

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGpsError(t.gpsUnavailable);
      return;
    }

    stopGpsWatch();
    bestReadingRef.current = null;
    setGettingGps(true);
    setSecondsLeft(Math.round(GPS_WATCH_DURATION_MS / 1000));
    setLiveBestAccuracy(null);
    setGpsError(null);
    setTileNote(null);

    const startedAt = Date.now();
    tickIntervalRef.current = window.setInterval(() => {
      const remainingMs = Math.max(0, GPS_WATCH_DURATION_MS - (Date.now() - startedAt));
      setSecondsLeft(Math.ceil(remainingMs / 1000));
    }, 500);

    watchTimeoutRef.current = window.setTimeout(() => {
      finalizeGpsWatch();
    }, GPS_WATCH_DURATION_MS);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        if (!mountedRef.current) return;
        const lat = Number(position.coords.latitude.toFixed(6));
        const lng = Number(position.coords.longitude.toFixed(6));
        const accuracyM = Math.max(1, Math.round(position.coords.accuracy || 0));

        const prevBest = bestReadingRef.current;
        if (!prevBest || accuracyM < prevBest.accuracyM) {
          bestReadingRef.current = { lat, lng, accuracyM };
          setLiveBestAccuracy(accuracyM);
          setHasLocation(true);
          setErrors((prev) => ({ ...prev, location: undefined }));
          setDraft((prev) => ({
            ...prev,
            lat,
            lng,
            gpsAccuracyM: accuracyM,
          }));
        }

        if (accuracyM <= GPS_EXCELLENT_ACCURACY_M) {
          finalizeGpsWatch();
        }
      },
      (err) => {
        if (!mountedRef.current) return;
        stopGpsWatch();
        setGettingGps(false);
        setSecondsLeft(0);
        setLiveBestAccuracy(null);
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(t.gpsPermissionDenied);
        } else if (bestReadingRef.current) {
          finalizeGpsWatch();
        } else {
          setGpsError(t.gpsUnavailable);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: GPS_WATCH_DURATION_MS,
        maximumAge: 0,
      },
    );
  };

  const handlePinChange = (lat: number, lng: number) => {
    stopGpsWatch();
    setGettingGps(false);
    setSecondsLeft(0);
    setLiveBestAccuracy(null);
    setHasLocation(true);
    setGpsError(null);
    setErrors((prev) => ({ ...prev, location: undefined }));
    setDraft((prev) => ({
      ...prev,
      lat,
      lng,
      gpsAccuracyM: prev.gpsAccuracyM > 0 ? prev.gpsAccuracyM : 15,
    }));
  };

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPhotoError(null);
    try {
      const result = await compressImageFile(file);
      setPhotoMeta({
        orig: result.originalBytes,
        comp: result.compressedBytes,
        w: result.width,
        h: result.height,
      });
      setDraft((prev) => ({
        ...prev,
        localPhotoDataUrl: result.dataUrl,
      }));
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Could not process photo.');
    }
    e.target.value = '';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    stopGpsWatch();
    const cleaned = sanitizeShopDraftForSave(draft);
    const validationErrors = validateShopDraft(
      hasLocation ? cleaned : { ...cleaned, lat: 0, lng: 0 },
      { requireRoute: !editingShop && permittedRoutes.length > 0 },
    );
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }

    setSaving(true);
    setSaveError(null);
    try {
      await onSave(cleaned);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save shop.');
    } finally {
      setSaving(false);
    }
  };

  const accuracyWeak = hasLocation && needsGpsRetry(draft.gpsAccuracyM);
  const outsideBengaluru = hasLocation && !isWithinBengaluru(draft.lat, draft.lng);
  const previewPhotoSrc =
    draft.localPhotoDataUrl ||
    (draft.photoUrl
      ? isShopPhotoRef(draft.photoUrl)
        ? initialPhotoSrc || ''
        : isSafePhotoUrl(draft.photoUrl)
          ? draft.photoUrl
          : ''
      : '');
  const navHref = hasLocation
    ? buildNavigationLink(draft.lat, draft.lng, draft.shopName, navPlatform)
    : '#';

  return (
    <div
      className="fixed inset-0 z-[1100] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shop-form-title"
    >
      <div className="w-full sm:max-w-2xl max-h-[94dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
          <h2 id="shop-form-title" className="text-lg font-bold text-ink">
            {editingShop ? t.editShop : t.addShop}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:bg-surface-muted hover:text-ink transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {/* Location section */}
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink">{t.locationSection}</h3>
              {hasLocation && (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono tabular-nums text-ink-muted">
                    {draft.lat.toFixed(5)}, {draft.lng.toFixed(5)}
                  </span>
                  <a
                    href={navHref}
                    target={navPlatform === 'desktop' ? '_blank' : undefined}
                    rel={navPlatform === 'desktop' ? 'noreferrer' : undefined}
                    className="min-h-[34px] px-2.5 rounded-lg border border-line bg-surface text-xs font-semibold text-brand hover:bg-brand-soft inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Navigation className="h-3.5 w-3.5 shrink-0" />
                    <span>{t.navigate}</span>
                  </a>
                </div>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={gettingGps}
                className="h-12 px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-75"
              >
                {gettingGps ? (
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                ) : (
                  <Crosshair className="h-4 w-4 shrink-0" />
                )}
                <span>
                  {gettingGps
                    ? `${t.gettingGps} ${secondsLeft}${t.gpsSecondsLeft}`
                    : accuracyWeak
                      ? t.retryGps
                      : t.useCurrentLocation}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (!hasLocation) return;
                  forceOverwriteOnNextGuessRef.current = true;
                  setReadSignal((n) => n + 1);
                }}
                disabled={!hasLocation}
                className="h-12 px-4 rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <RefreshCw className="h-4 w-4 shrink-0" />
                <span>{t.readFromMap}</span>
              </button>
            </div>

            {gettingGps && (
              <div className="rounded-xl bg-brand-soft text-brand px-3.5 py-2.5 text-xs flex items-center justify-between gap-3">
                <div className="font-semibold tabular-nums">
                  {t.gpsWatching}
                  {liveBestAccuracy !== null ? ` · ${t.gpsBestLock}: ±${liveBestAccuracy} m` : ''}
                </div>
                {bestReadingRef.current && (
                  <button
                    type="button"
                    onClick={finalizeGpsWatch}
                    className="min-h-[34px] px-2.5 rounded-lg bg-brand text-white text-xs font-semibold whitespace-nowrap shrink-0"
                  >
                    {t.useThisPinNow}
                  </button>
                )}
              </div>
            )}

            {hasLocation && !gettingGps && draft.gpsAccuracyM > 0 && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2.5 ${
                  accuracyWeak ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'
                }`}
              >
                {accuracyWeak ? (
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                )}
                <div className="font-semibold tabular-nums">
                  {t.gpsAccuracyLabel}: ±{draft.gpsAccuracyM} m ·{' '}
                  {accuracyWeak ? t.gpsWeakWarning : t.gpsGoodLabel}
                </div>
              </div>
            )}

            {outsideBengaluru && (
              <div
                className="rounded-xl bg-warn-soft border border-warn/30 text-warn px-3.5 py-2.5 text-xs flex items-start gap-2.5"
                role="status"
                data-testid="outside-bengaluru-warning"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span className="font-medium">{t.outsideBengaluruWarning}</span>
              </div>
            )}

            {gpsError && (
              <div className="rounded-xl bg-warn-soft text-warn px-3.5 py-2.5 text-xs font-medium" role="alert">
                {gpsError}
              </div>
            )}

            {errors.location && (
              <div className="rounded-xl bg-danger-soft text-danger px-3.5 py-2.5 text-xs font-medium" role="alert">
                {t.errLocation}
              </div>
            )}

            <LocationPickerMap
              lat={draft.lat}
              lng={draft.lng}
              accuracyM={draft.gpsAccuracyM}
              hasLocation={hasLocation}
              onChange={handlePinChange}
              onTileAddressGuess={handleTileAddressGuess}
              readSignal={readSignal}
            />

            <p className="text-xs text-ink-muted">{t.gpsDragHint}</p>

            {tileNote && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                  tileNote.kind === 'ok' ? 'bg-warn-soft text-warn' : 'bg-surface-muted text-ink-muted'
                }`}
                data-testid="tile-guess-note"
              >
                {tileNote.text}
              </div>
            )}
          </section>

          {/* Shop identity */}
          <section className="space-y-4 pt-2 border-t border-line">
            <div>
              <label htmlFor="shop-name" className="block text-sm font-semibold text-ink mb-1.5">
                {t.shopName} *
              </label>
              <input
                id="shop-name"
                type="text"
                required
                minLength={2}
                value={draft.shopName}
                onChange={(e) => {
                  setDraft((prev) => ({ ...prev, shopName: e.target.value }));
                  setErrors((prev) => ({ ...prev, shopName: undefined }));
                }}
                placeholder={t.shopNamePlaceholder}
                maxLength={120}
                className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
              {errors.shopName && <p className="mt-1 text-xs text-danger">{t.errShopName}</p>}
            </div>

            {/* Permitted Route Selection (required when routes exist) */}
            <div>
              <label htmlFor="shop-route" className="block text-sm font-semibold text-ink mb-1.5">
                {t.routes} {permittedRoutes.length > 0 && !editingShop ? '*' : '(Optional)'}
              </label>
              {permittedRoutes.length > 0 ? (
                <select
                  id="shop-route"
                  value={draft.routeId || ''}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, routeId: e.target.value }));
                    setErrors((prev) => ({ ...prev, routeId: undefined }));
                  }}
                  className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                >
                  <option value="">-- Select route --</option>
                  {permittedRoutes.map((rt) => (
                    <option key={rt.id} value={rt.id}>
                      {rt.name} ({rt.salesmanName})
                    </option>
                  ))}
                </select>
              ) : (
                <div className="rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-xs text-warn">
                  No route assigned yet. Shop will be saved to the directory; assign it to a route to enable daily visits.
                </div>
              )}
              {errors.routeId && (
                <p className="mt-1 text-xs text-danger">Please select a permitted route for this shop.</p>
              )}
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="owner-name" className="block text-sm font-semibold text-ink mb-1.5">
                  {t.ownerName} <span className="text-xs font-normal text-ink-muted">(Optional)</span>
                </label>
                <input
                  id="owner-name"
                  type="text"
                  value={draft.ownerName}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, ownerName: e.target.value }));
                    setErrors((prev) => ({ ...prev, ownerName: undefined }));
                  }}
                  placeholder={t.ownerNamePlaceholder}
                  maxLength={100}
                  className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.ownerName && <p className="mt-1 text-xs text-danger">{t.errOwnerName}</p>}
              </div>

              <div>
                <label htmlFor="shop-phone" className="block text-sm font-semibold text-ink mb-1.5">
                  {t.phone} <span className="text-xs font-normal text-ink-muted">(Optional)</span>
                </label>
                <input
                  id="shop-phone"
                  type="tel"
                  inputMode="tel"
                  value={draft.phone}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, phone: e.target.value }));
                    setErrors((prev) => ({ ...prev, phone: undefined }));
                  }}
                  placeholder={t.phonePlaceholder}
                  maxLength={15}
                  className="h-12 w-full rounded-xl border border-line bg-surface px-3.5 text-base font-mono tabular-nums text-ink placeholder:font-sans placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.phone && <p className="mt-1 text-xs text-danger">{t.errPhone}</p>}
              </div>
            </div>

            {nearbyDuplicates.length > 0 && (
              <div
                className="rounded-xl border border-warn/40 bg-warn-soft p-3.5 space-y-2"
                role="alert"
                data-testid="duplicate-warning"
              >
                <div className="flex items-start gap-2 text-warn">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div className="text-xs font-bold">{t.duplicateWarningTitle}</div>
                </div>
                <ul className="space-y-1.5 pl-6">
                  {nearbyDuplicates.map((match) => (
                    <li key={match.shop.id} className="text-xs text-ink">
                      <span className="font-semibold">{match.shop.shopName}</span>
                      {match.distanceM >= 0 && (
                        <span className="text-ink-muted tabular-nums">
                          {' '}· {formatDistance(match.distanceM)} {t.awayLabel}
                        </span>
                      )}
                      {match.reasons.includes('phone') && (
                        <span className="text-warn font-medium"> · {t.duplicatePhoneNote}</span>
                      )}
                      {match.reasons.includes('name') && (
                        <span className="text-warn font-medium"> · {t.duplicateNameNote}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* Address fields */}
          <section className="space-y-3 pt-2 border-t border-line">
            <div>
              <h3 className="text-sm font-bold text-ink">{t.addressSection}</h3>
              <p className="text-xs text-ink-muted mt-0.5">{t.manualAddressHint}</p>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="shop-street" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.street}
                  {guessedFields.street && (
                    <span className="ml-1.5 font-bold text-warn">· {t.pleaseCheck}</span>
                  )}
                </label>
                <input
                  id="shop-street"
                  type="text"
                  value={draft.street}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, street: e.target.value }));
                    if (guessedFields.street) setGuessedFields((p) => ({ ...p, street: false }));
                  }}
                  maxLength={160}
                  className={`h-11 w-full rounded-xl border bg-surface px-3.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand ${
                    guessedFields.street ? 'border-warn' : 'border-line'
                  }`}
                />
              </div>

              <div>
                <label htmlFor="shop-area" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.area}
                  {guessedFields.area && (
                    <span className="ml-1.5 font-bold text-warn">· {t.pleaseCheck}</span>
                  )}
                </label>
                <input
                  id="shop-area"
                  type="text"
                  value={draft.area}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, area: e.target.value }));
                    if (guessedFields.area) setGuessedFields((p) => ({ ...p, area: false }));
                  }}
                  placeholder={t.areaPlaceholder}
                  maxLength={120}
                  className={`h-11 w-full rounded-xl border bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand ${
                    guessedFields.area ? 'border-warn' : 'border-line'
                  }`}
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="shop-floor" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.floorUnit}
                </label>
                <input
                  id="shop-floor"
                  type="text"
                  value={draft.floorUnit}
                  onChange={(e) => setDraft((prev) => ({ ...prev, floorUnit: e.target.value }))}
                  placeholder={t.floorUnitPlaceholder}
                  maxLength={80}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>

              <div>
                <label htmlFor="shop-landmark" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.landmark}
                </label>
                <input
                  id="shop-landmark"
                  type="text"
                  value={draft.landmark}
                  onChange={(e) => setDraft((prev) => ({ ...prev, landmark: e.target.value }))}
                  placeholder={t.landmarkPlaceholder}
                  maxLength={140}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="shop-town" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.town}
                </label>
                <input
                  id="shop-town"
                  type="text"
                  value={draft.town}
                  onChange={(e) => setDraft((prev) => ({ ...prev, town: e.target.value }))}
                  maxLength={100}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
              <div>
                <label htmlFor="shop-pin" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.pinCode}
                </label>
                <input
                  id="shop-pin"
                  type="text"
                  inputMode="numeric"
                  value={draft.pinCode}
                  onChange={(e) => {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setDraft((prev) => ({ ...prev, pinCode: digits }));
                    setErrors((prev) => ({ ...prev, pinCode: undefined }));
                  }}
                  maxLength={6}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.pinCode && <p className="mt-1 text-xs text-danger">{t.errPin}</p>}
              </div>
            </div>
          </section>

          {/* Shop photo */}
          <section className="space-y-3 pt-2 border-t border-line">
            <h3 className="text-sm font-bold text-ink">{t.photoSection}</h3>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoChange}
              className="hidden"
            />

            {previewPhotoSrc ? (
              <div className="space-y-2">
                <div className="relative rounded-xl overflow-hidden border border-line bg-surface-muted aspect-[4/3] max-h-56 w-full">
                  <img
                    src={previewPhotoSrc}
                    alt={draft.shopName || 'Shop front'}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                  <span>
                    {photoMeta
                      ? `${t.photoCompressed} ${formatByteSize(photoMeta.comp)} (${photoMeta.w}×${photoMeta.h}px)`
                      : '1280px compressed photo'}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-ink font-semibold hover:bg-surface-muted"
                    >
                      {t.changePhoto}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, photoUrl: '', localPhotoDataUrl: undefined }));
                        setPhotoMeta(null);
                      }}
                      className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-danger font-semibold hover:bg-danger-soft inline-flex items-center gap-1"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>{t.removePhoto}</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-14 w-full rounded-xl border border-dashed border-line bg-surface-muted/60 hover:bg-surface-muted text-ink text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <Camera className="h-5 w-5 text-brand" />
                <span>{t.takePhoto}</span>
              </button>
            )}

            {photoError && <p className="text-xs text-danger">{photoError}</p>}
          </section>

          {/* Shop remarks */}
          <section className="space-y-2 pt-2 border-t border-line">
            <label htmlFor="shop-remarks" className="block text-sm font-bold text-ink">
              {t.shopRemarksLabel}
            </label>
            <textarea
              id="shop-remarks"
              rows={2}
              value={draft.remarks || ''}
              onChange={(e) => setDraft((prev) => ({ ...prev, remarks: e.target.value }))}
              placeholder={t.shopRemarksPlaceholder}
              maxLength={500}
              className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand resize-none"
            />
            {editingShop && role === 'salesman' && editingShop.status === 'approved' && (
              <p className="text-xs text-ink-muted">{t.shopEditPostApprovalNote}</p>
            )}
          </section>

          {saveError && (
            <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger font-medium" role="alert">
              {saveError}
            </div>
          )}

          {/* Bottom actions */}
          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-12 w-full sm:w-36 shrink-0 rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-12 w-full sm:flex-1 shrink-0 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <MapPin className="h-4 w-4" />
              )}
              <span>
                {saving
                  ? t.savingShop
                  : role === 'salesman' && !editingShop && !draft.routeId
                    ? t.submitForApproval
                    : t.saveShop}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
