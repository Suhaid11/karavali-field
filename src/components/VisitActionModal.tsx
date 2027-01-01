import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Loader2,
  X,
} from 'lucide-react';
import type { Shop, VisitFlagReason } from '../types';
import type { Translations } from '../i18n/translations';
import {
  formatDistance,
  GPS_EXCELLENT_ACCURACY_M,
  haversineDistanceM,
} from '../utils/geo';
import { evaluateVisitGpsFlag } from '../utils/routes';
import { GoogleMapsNavButton } from './GoogleMapsNavButton';

export type VisitModalMode = 'checkin' | 'checkout' | 'skip';

export interface VisitGpsSnapshot {
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  distanceM: number | null;
  flagged: boolean;
  reasons: VisitFlagReason[];
}

export interface VisitModalSubmitPayload {
  mode: VisitModalMode;
  outcome?: 'visited' | 'no_sale';
  gps: VisitGpsSnapshot;
  flagReasonText: string;
  skipReason: string;
  noSaleReason: string;
  remark: string;
}

interface VisitActionModalProps {
  t: Translations;
  mode: VisitModalMode;
  shop: Shop;
  sequenceNumber: number;
  onClose: () => void;
  onSubmit: (payload: VisitModalSubmitPayload) => Promise<void>;
}

const VISIT_GPS_WINDOW_MS = 8000;

export function VisitActionModal({
  t,
  mode,
  shop,
  sequenceNumber,
  onClose,
  onSubmit,
}: VisitActionModalProps) {
  const mountedRef = useRef(true);
  const watchIdRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);
  const bestRef = useRef<{ lat: number; lng: number; accuracyM: number } | null>(null);

  const [capturing, setCapturing] = useState(mode !== 'skip');
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [reading, setReading] = useState<{ lat: number; lng: number; accuracyM: number } | null>(null);
  const [outcome, setOutcome] = useState<'visited' | 'no_sale'>('visited');
  const [flagReasonText, setFlagReasonText] = useState('');
  const [skipReason, setSkipReason] = useState('');
  const [noSaleReason, setNoSaleReason] = useState('');
  const [remark, setRemark] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const stopGps = useCallback(() => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const captureGps = useCallback(() => {
    if (!navigator.geolocation) {
      setCapturing(false);
      setGpsError(t.gpsManualFallbackVisit);
      return;
    }

    stopGps();
    bestRef.current = null;
    setReading(null);
    setGpsError(null);
    setCapturing(true);

    const finish = () => {
      stopGps();
      if (!mountedRef.current) return;
      setCapturing(false);
      if (!bestRef.current) {
        setGpsError(t.gpsManualFallbackVisit);
      }
    };

    timeoutRef.current = window.setTimeout(finish, VISIT_GPS_WINDOW_MS);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (pos) => {
        if (!mountedRef.current) return;
        const next = {
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
          accuracyM: Math.max(1, Math.round(pos.coords.accuracy || 0)),
        };
        if (!bestRef.current || next.accuracyM < bestRef.current.accuracyM) {
          bestRef.current = next;
          setReading(next);
        }
        if (next.accuracyM <= GPS_EXCELLENT_ACCURACY_M) {
          finish();
        }
      },
      () => {
        if (!mountedRef.current) return;
        finish();
      },
      { enableHighAccuracy: true, timeout: VISIT_GPS_WINDOW_MS, maximumAge: 0 },
    );
  }, [stopGps, t.gpsManualFallbackVisit]);

  useEffect(() => {
    mountedRef.current = true;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    if (mode !== 'skip') {
      captureGps();
    }
    return () => {
      mountedRef.current = false;
      stopGps();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mode, captureGps, stopGps, onClose]);

  const gpsEval = useMemo(() => {
    if (mode === 'skip') {
      return {
        lat: null,
        lng: null,
        accuracyM: null,
        distanceM: null,
        farFromShop: false,
        poorGps: false,
        flagged: false,
        reasons: [] as VisitFlagReason[],
      };
    }
    const dist = reading
      ? haversineDistanceM(reading.lat, reading.lng, shop.lat, shop.lng)
      : null;
    const evalRes = evaluateVisitGpsFlag(dist, reading?.accuracyM ?? null, mode === 'checkout' ? 'checkout' : 'checkin');
    return {
      lat: reading?.lat ?? null,
      lng: reading?.lng ?? null,
      accuracyM: reading?.accuracyM ?? null,
      distanceM: dist,
      ...evalRes,
    };
  }, [mode, reading, shop.lat, shop.lng]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    stopGps();

    if (mode === 'skip' && skipReason.trim().length < 2) {
      setError(t.errReasonRequired);
      return;
    }
    if (mode === 'checkout' && outcome === 'no_sale' && noSaleReason.trim().length < 2) {
      setError(t.errReasonRequired);
      return;
    }
    if (mode !== 'skip' && gpsEval.flagged && flagReasonText.trim().length < 2) {
      setError(t.errReasonRequired);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        mode,
        outcome: mode === 'checkout' ? outcome : undefined,
        gps: {
          lat: gpsEval.lat,
          lng: gpsEval.lng,
          accuracyM: gpsEval.accuracyM,
          distanceM: gpsEval.distanceM,
          flagged: gpsEval.flagged,
          reasons: gpsEval.reasons,
        },
        flagReasonText: flagReasonText.trim().slice(0, 300),
        skipReason: skipReason.trim().slice(0, 300),
        noSaleReason: noSaleReason.trim().slice(0, 300),
        remark: remark.trim().slice(0, 500),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save visit.');
    } finally {
      setSaving(false);
    }
  };

  const title =
    mode === 'checkin'
      ? t.checkIn
      : mode === 'checkout'
        ? t.checkOut
        : t.skipShop;

  return (
    <div
      className="fixed inset-0 z-[1200] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="visit-action-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h2 id="visit-action-title" className="text-lg font-bold text-ink">
              {title}
            </h2>
            <p className="text-xs text-ink-muted truncate">
              {t.shopLabel} {sequenceNumber}: {shop.shopName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-canvas border border-line px-3 py-2">
            <div className="min-w-0 text-xs">
              <div className="font-semibold text-ink truncate">{shop.shopName}</div>
              <div className="text-ink-muted truncate">{shop.area || shop.town}</div>
            </div>
            <GoogleMapsNavButton
              coordinates={{ lat: shop.lat, lng: shop.lng }}
              shopName={shop.shopName}
              label={t.navigateGoogleMaps}
              unavailableMessage={t.locationUnavailableGps}
              compact
              showUnavailableHint
            />
          </div>

          {/* GPS status card for check-in / check-out */}
          {mode !== 'skip' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-ink">
                  {capturing ? t.gpsCapturingVisit : t.distanceFromShop}
                </div>
                <button
                  type="button"
                  onClick={captureGps}
                  disabled={capturing}
                  className="min-h-[34px] px-2.5 rounded-lg border border-line bg-surface text-xs font-semibold text-brand inline-flex items-center gap-1 disabled:opacity-50"
                >
                  {capturing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Crosshair className="h-3.5 w-3.5" />
                  )}
                  <span>{t.retryGps}</span>
                </button>
              </div>

              {capturing && !reading && (
                <div className="rounded-xl bg-brand-soft text-brand px-3.5 py-3 text-xs font-semibold flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                  <span>{t.gpsCapturingVisit}</span>
                </div>
              )}

              {reading && (
                <div
                  className={`rounded-xl px-3.5 py-3 text-xs space-y-1 ${
                    gpsEval.flagged ? 'bg-warn-soft text-warn' : 'bg-ok-soft text-ok'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold tabular-nums">
                    {gpsEval.flagged ? (
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                    )}
                    <span>
                      {t.distanceFromShop}: {formatDistance(gpsEval.distanceM ?? -1)} · ±
                      {reading.accuracyM} m
                    </span>
                  </div>
                  {gpsEval.farFromShop && <div>{t.flagFarFromShop}</div>}
                  {gpsEval.poorGps && <div>{t.flagPoorGps}</div>}
                </div>
              )}

              {!capturing && !reading && gpsError && (
                <div className="rounded-xl bg-warn-soft text-warn px-3.5 py-3 text-xs font-semibold flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                  <span>{gpsError}</span>
                </div>
              )}

              {!capturing && gpsEval.flagged && (
                <div>
                  <label htmlFor="visit-flag-reason" className="block text-xs font-semibold text-ink mb-1">
                    {t.flagReasonLabel} *
                  </label>
                  <input
                    id="visit-flag-reason"
                    type="text"
                    required
                    minLength={2}
                    maxLength={300}
                    value={flagReasonText}
                    onChange={(e) => {
                      setFlagReasonText(e.target.value);
                      setError(null);
                    }}
                    placeholder={t.flagReasonPlaceholder}
                    className="h-11 w-full rounded-xl border border-warn bg-surface px-3.5 text-sm text-ink"
                  />
                </div>
              )}
            </div>
          )}

          {/* Check-out outcome selector */}
          {mode === 'checkout' && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setOutcome('visited')}
                  className={`min-h-[44px] rounded-xl border text-sm font-semibold ${
                    outcome === 'visited'
                      ? 'bg-ok text-white border-ok'
                      : 'bg-surface text-ink border-line'
                  }`}
                >
                  {t.completedSaleOption}
                </button>
                <button
                  type="button"
                  onClick={() => setOutcome('no_sale')}
                  className={`min-h-[44px] rounded-xl border text-sm font-semibold ${
                    outcome === 'no_sale'
                      ? 'bg-warn text-white border-warn'
                      : 'bg-surface text-ink border-line'
                  }`}
                >
                  {t.noSaleOption}
                </button>
              </div>

              {outcome === 'no_sale' && (
                <div>
                  <label htmlFor="no-sale-reason" className="block text-xs font-semibold text-ink mb-1">
                    {t.noSaleReasonLabel} *
                  </label>
                  <input
                    id="no-sale-reason"
                    type="text"
                    required
                    minLength={2}
                    maxLength={300}
                    value={noSaleReason}
                    onChange={(e) => {
                      setNoSaleReason(e.target.value);
                      setError(null);
                    }}
                    placeholder={t.noSaleReasonPlaceholder}
                    className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink"
                  />
                </div>
              )}
            </div>
          )}

          {/* Skip reason */}
          {mode === 'skip' && (
            <div>
              <label htmlFor="skip-reason" className="block text-xs font-semibold text-ink mb-1">
                {t.skipReasonLabel} *
              </label>
              <input
                id="skip-reason"
                type="text"
                required
                minLength={2}
                maxLength={300}
                value={skipReason}
                onChange={(e) => {
                  setSkipReason(e.target.value);
                  setError(null);
                }}
                placeholder={t.skipReasonPlaceholder}
                className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink"
              />
            </div>
          )}

          {/* Remark */}
          <div>
            <label htmlFor="visit-remark" className="block text-xs font-semibold text-ink mb-1">
              {t.remarkLabel}
            </label>
            <textarea
              id="visit-remark"
              rows={2}
              maxLength={500}
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              placeholder={t.remarkPlaceholder}
              className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-danger-soft text-danger px-3.5 py-2.5 text-xs font-medium" role="alert">
              {error}
            </div>
          )}

          <div className="pt-2 flex flex-col-reverse sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-12 w-full sm:w-32 shrink-0 rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={saving || (mode !== 'skip' && capturing)}
              className="h-12 w-full sm:flex-1 shrink-0 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>
                {mode === 'checkin'
                  ? t.confirmCheckIn
                  : mode === 'checkout'
                    ? t.confirmCheckOut
                    : t.confirmSkip}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
