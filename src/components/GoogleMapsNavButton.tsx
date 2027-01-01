import { useEffect, useState } from 'react';
import { Navigation } from 'lucide-react';
import {
  GOOGLE_MAPS_NAV_LABEL,
  LOCATION_UNAVAILABLE_MESSAGE,
  tryBuildGoogleMapsDirectionsUrl,
  type CoordinateInput,
  type GoogleMapsTravelMode,
} from '../utils/googleMapsNavigation';
import { loadNavTravelMode, NAV_TRAVEL_MODE_EVENT } from '../utils/teamManagement';

interface GoogleMapsNavButtonProps {
  coordinates: CoordinateInput;
  shopName?: string;
  label?: string;
  unavailableMessage?: string;
  travelMode?: GoogleMapsTravelMode;
  compact?: boolean;
  showUnavailableHint?: boolean;
  className?: string;
}

/**
 * Safe, popup-blocker-proof external navigation action for Karavali Field.
 *
 * Renders an accessible `<a href="https://www.google.com/maps/dir/?api=1&..." target="_blank" rel="noopener noreferrer">`
 * when valid WGS84 coordinates exist, or a clear disabled button + helper message when GPS is missing.
 */
export function GoogleMapsNavButton({
  coordinates,
  shopName,
  label = GOOGLE_MAPS_NAV_LABEL,
  unavailableMessage = LOCATION_UNAVAILABLE_MESSAGE,
  travelMode,
  compact = false,
  showUnavailableHint = false,
  className = '',
}: GoogleMapsNavButtonProps) {
  const [preferredMode, setPreferredMode] = useState<GoogleMapsTravelMode>(() => loadNavTravelMode());

  useEffect(() => {
    if (travelMode) return;
    const handleModeChange = (event: Event) => {
      const detail = (event as CustomEvent<GoogleMapsTravelMode>).detail;
      setPreferredMode(detail || loadNavTravelMode());
    };
    window.addEventListener(NAV_TRAVEL_MODE_EVENT, handleModeChange);
    return () => window.removeEventListener(NAV_TRAVEL_MODE_EVENT, handleModeChange);
  }, [travelMode]);

  const effectiveTravelMode = travelMode ?? preferredMode;
  const nav = tryBuildGoogleMapsDirectionsUrl(coordinates, { travelMode: effectiveTravelMode });
  const sizeClasses = compact
    ? 'min-h-[36px] px-2.5 text-xs rounded-lg'
    : 'min-h-[40px] px-3 text-xs rounded-xl';

  if (!nav.ok) {
    return (
      <div className={`inline-flex flex-col items-start gap-1 ${className}`}>
        <button
          type="button"
          disabled
          title={unavailableMessage}
          aria-label={shopName ? `${label} (${shopName}) — ${unavailableMessage}` : `${label} — ${unavailableMessage}`}
          data-testid="google-maps-nav-disabled"
          className={`${sizeClasses} border border-line bg-surface-muted text-ink-muted font-semibold inline-flex items-center gap-1.5 whitespace-nowrap opacity-60 cursor-not-allowed`}
        >
          <Navigation className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{label}</span>
        </button>
        {showUnavailableHint && (
          <span className="text-[11px] font-medium text-warn leading-snug" data-testid="google-maps-nav-unavailable-msg">
            {unavailableMessage}
          </span>
        )}
      </div>
    );
  }

  return (
    <a
      href={nav.url}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={shopName ? `${label}: ${shopName}` : label}
      data-testid="google-maps-nav-link"
      className={`${sizeClasses} border border-line bg-surface font-semibold text-ink hover:bg-brand-soft hover:border-brand/40 hover:text-brand transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${className}`}
    >
      <Navigation className="h-3.5 w-3.5 text-brand shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </a>
  );
}
