import { useEffect, useRef, useState } from 'react';
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  type GeoJSONSource,
} from 'maplibre-gl';
import { Compass } from 'lucide-react';
import type { Shop, VisitStatus } from '../types';
import type { Translations } from '../i18n/translations';
import { DEFAULT_BENGALURU_CENTER } from '../data/sampleData';
import { isValidCoordinates } from '../utils/geo';
import {
  GOOGLE_MAPS_NAV_LABEL,
  LOCATION_UNAVAILABLE_MESSAGE,
  tryBuildGoogleMapsDirectionsUrl,
} from '../utils/googleMapsNavigation';
import { extractMapTileError, fitBengaluruOverview, OPENFREEMAP_STYLE_URL } from './ShopMap';

const ROUTE_LINE_SOURCE_ID = 'karavali-route-line-src';
const ROUTE_LINE_LAYER_ID = 'karavali-route-line-layer';

function createNumberedPinElement(
  label: string,
  color: string,
  selected: boolean,
  ariaLabel: string,
): HTMLButtonElement {
  const size = selected ? 34 : 28;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'karavali-pin flex items-center justify-center rounded-full font-bold text-xs shadow-md';
  btn.setAttribute('aria-label', ariaLabel);
  btn.title = ariaLabel;
  btn.textContent = label;
  btn.style.width = `${size}px`;
  btn.style.height = `${size}px`;
  btn.style.backgroundColor = color;
  btn.style.color = '#FFFFFF';
  btn.style.border = selected ? '3px solid #0B1220' : '2px solid #FFFFFF';
  btn.style.lineHeight = '1';
  btn.style.padding = '0';
  return btn;
}

function makeRouteLineGeoJSON(
  orderedShops: Shop[],
  roadGeometry?: [number, number][] | null,
) {
  const coords =
    roadGeometry && roadGeometry.length >= 2
      ? roadGeometry
      : orderedShops
          .filter((s) => isValidCoordinates(s.lat, s.lng) && !(s.lat === 0 && s.lng === 0))
          .map((s) => [s.lng, s.lat]);
  return {
    type: 'FeatureCollection' as const,
    features:
      coords.length >= 2
        ? [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: {
                type: 'LineString' as const,
                coordinates: coords,
              },
            },
          ]
        : [],
  };
}

function syncRouteLine(
  map: MapLibreMap,
  styleLoaded: boolean,
  orderedShops: Shop[],
  color: string,
  roadGeometry?: [number, number][] | null,
) {
  if (!styleLoaded) return;
  const isRealRoad = Boolean(roadGeometry && roadGeometry.length >= 2);
  const data = makeRouteLineGeoJSON(orderedShops, roadGeometry);
  const src = map.getSource(ROUTE_LINE_SOURCE_ID) as GeoJSONSource | undefined;
  if (!src) {
    map.addSource(ROUTE_LINE_SOURCE_ID, { type: 'geojson', data });
    map.addLayer({
      id: ROUTE_LINE_LAYER_ID,
      type: 'line',
      source: ROUTE_LINE_SOURCE_ID,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
      },
      paint: {
        'line-color': color,
        'line-width': isRealRoad ? 4 : 3,
        'line-dasharray': isRealRoad ? [1, 0] : [2, 2],
        'line-opacity': isRealRoad ? 0.92 : 0.82,
      },
    });
  } else {
    src.setData(data);
    map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-color', color);
    map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-width', isRealRoad ? 4 : 3);
    map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-dasharray', isRealRoad ? [1, 0] : [2, 2]);
    map.setPaintProperty(ROUTE_LINE_LAYER_ID, 'line-opacity', isRealRoad ? 0.92 : 0.82);
  }
}

interface RouteLineLegendProps {
  isRoadRoute: boolean;
  t?: Translations;
}

function RouteLineLegend({ isRoadRoute, t }: RouteLineLegendProps) {
  return (
    <div
      data-testid="route-line-legend"
      className="rounded-lg border border-line bg-surface/95 px-2.5 py-1 shadow-sm inline-flex items-center gap-2 text-[11px] font-medium text-ink"
    >
      <span
        className={`inline-block w-5 ${
          isRoadRoute
            ? 'border-t-[3px] border-[#0B57D0]'
            : 'border-t-2 border-dashed border-[#0B57D0]'
        }`}
        aria-hidden="true"
      />
      <span>
        {isRoadRoute
          ? t?.routeLineLegendRoad || 'Road route'
          : t?.routeLineLegendStraight || 'Straight-line connector (not road route)'}
      </span>
    </div>
  );
}

interface RoutePickerMapProps {
  approvedShops: Shop[];
  selectedShopIds: string[];
  onToggleShop: (shopId: string) => void;
  roadGeometry?: [number, number][] | null;
  t?: Translations;
  className?: string;
}

export function RoutePickerMap({
  approvedShops,
  selectedShopIds,
  onToggleShop,
  roadGeometry,
  t,
  className = 'h-72 w-full rounded-xl overflow-hidden border border-line',
}: RoutePickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const styleLoadedRef = useRef(false);
  const onToggleRef = useRef(onToggleShop);
  const fittedRef = useRef(false);
  onToggleRef.current = onToggleShop;
  const [mapError, setMapError] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    try {
      const map = new MapLibreMap({
        container: containerRef.current,
        style: OPENFREEMAP_STYLE_URL,
        center: [DEFAULT_BENGALURU_CENTER.lng, DEFAULT_BENGALURU_CENTER.lat],
        zoom: 11,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
      map.addControl(new AttributionControl({ compact: false }), 'bottom-right');
      map.on('load', () => {
        styleLoadedRef.current = true;
        setTileWarning(null);
      });
      map.on('error', (evt) => {
        const msg = extractMapTileError(evt);
        if (msg) setTileWarning(msg);
      });
      mapRef.current = map;

      const observer =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver((entries) => {
              for (const entry of entries) {
                if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
                  map.resize();
                }
              }
            })
          : null;
      observer?.observe(containerRef.current);
      const timer = window.setTimeout(() => map.resize(), 180);

      return () => {
        window.clearTimeout(timer);
        observer?.disconnect();
        markersRef.current.forEach((m) => m.remove());
        markersRef.current = [];
        styleLoadedRef.current = false;
        map.remove();
        mapRef.current = null;
      };
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Map unavailable.');
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const validShops = approvedShops.filter((s) => isValidCoordinates(s.lat, s.lng));
    const orderedSelected = selectedShopIds
      .map((id) => validShops.find((s) => s.id === id))
      .filter((s): s is Shop => Boolean(s));

    for (const shop of validShops) {
      const idx = selectedShopIds.indexOf(shop.id);
      const isSelected = idx >= 0;
      const el = createNumberedPinElement(
        isSelected ? String(idx + 1) : '+',
        isSelected ? '#0B57D0' : '#64748B',
        isSelected,
        `${isSelected ? `Stop ${idx + 1}: ` : 'Add '}${shop.shopName}`,
      );
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onToggleRef.current(shop.id);
      });
      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([shop.lng, shop.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    const updateLine = () =>
      syncRouteLine(map, styleLoadedRef.current, orderedSelected, '#0B57D0', roadGeometry);
    if (styleLoadedRef.current) {
      updateLine();
    } else {
      map.once('load', updateLine);
    }

    if (!fittedRef.current && validShops.length > 0) {
      fittedRef.current = true;
      if (validShops.length === 1) {
        map.jumpTo({ center: [validShops[0].lng, validShops[0].lat], zoom: 14 });
      } else {
        const bounds = new LngLatBounds();
        for (const s of validShops) bounds.extend([s.lng, s.lat]);
        map.fitBounds(bounds, { padding: 48, maxZoom: 14, duration: 250 });
      }
    }
  }, [approvedShops, selectedShopIds, roadGeometry]);

  const isRealRoad = Boolean(roadGeometry && roadGeometry.length >= 2);

  if (mapError) {
    return (
      <div className={`${className} flex items-center justify-center bg-surface-muted p-4 text-xs text-ink-muted`}>
        {mapError}
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div
        ref={containerRef}
        data-testid="route-picker-map"
        aria-label="Pick active shops for route (OpenFreeMap)"
        className="h-full w-full"
      />
      <button
        type="button"
        onClick={() => mapRef.current && fitBengaluruOverview(mapRef.current, 350)}
        className="absolute top-2.5 right-2.5 z-[420] h-8 px-2.5 rounded-lg border border-line bg-surface/95 shadow-sm text-[11px] font-semibold text-ink hover:bg-canvas inline-flex items-center gap-1"
      >
        <Compass className="h-3 w-3 text-brand" />
        <span>{t?.bengaluruOverview || 'Bengaluru overview'}</span>
      </button>
      {selectedShopIds.length >= 2 && (
        <div className="absolute bottom-2 left-2 z-[420]">
          <RouteLineLegend isRoadRoute={isRealRoad} t={t} />
        </div>
      )}
      {tileWarning && (
        <div className="absolute bottom-10 left-2 right-2 z-[420] rounded-lg border border-warn/40 bg-surface/95 px-2.5 py-1 text-[10px] text-warn truncate">
          {tileWarning}
        </div>
      )}
    </div>
  );
}

export interface TodayRouteStopPin {
  sequenceNumber: number;
  shop: Shop;
  status: 'pending' | VisitStatus;
  flagged?: boolean;
}

function colorForVisitStatus(status: 'pending' | VisitStatus): string {
  if (status === 'visited' || status === 'no_sale') return '#137333';
  if (status === 'open') return '#A14A00';
  if (status === 'skipped') return '#64748B';
  return '#0B57D0';
}

interface TodayRouteMapProps {
  stops: TodayRouteStopPin[];
  selectedShopId: string | null;
  onSelectShop: (shopId: string) => void;
  roadGeometry?: [number, number][] | null;
  t?: Translations;
  className?: string;
}

export function TodayRouteMap({
  stops,
  selectedShopId,
  onSelectShop,
  roadGeometry,
  t,
  className = 'h-full w-full',
}: TodayRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const popupRef = useRef<Popup | null>(null);
  const styleLoadedRef = useRef(false);
  const onSelectRef = useRef(onSelectShop);
  onSelectRef.current = onSelectShop;
  const [mapError, setMapError] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState<string | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    try {
      const map = new MapLibreMap({
        container: containerRef.current,
        style: OPENFREEMAP_STYLE_URL,
        center: [DEFAULT_BENGALURU_CENTER.lng, DEFAULT_BENGALURU_CENTER.lat],
        zoom: 11,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });
      map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
      map.addControl(new AttributionControl({ compact: false }), 'bottom-right');
      map.on('load', () => {
        styleLoadedRef.current = true;
        setTileWarning(null);
      });
      map.on('error', (evt) => {
        const msg = extractMapTileError(evt);
        if (msg) setTileWarning(msg);
      });
      mapRef.current = map;

      const observer =
        typeof ResizeObserver !== 'undefined'
          ? new ResizeObserver((entries) => {
              for (const entry of entries) {
                if (entry.contentRect.width > 0 && entry.contentRect.height > 0) {
                  map.resize();
                }
              }
            })
          : null;
      observer?.observe(containerRef.current);
      const timer = window.setTimeout(() => map.resize(), 180);

      return () => {
        window.clearTimeout(timer);
        observer?.disconnect();
        markersRef.current.forEach((m) => m.remove());
        markersRef.current = [];
        popupRef.current?.remove();
        popupRef.current = null;
        styleLoadedRef.current = false;
        map.remove();
        mapRef.current = null;
      };
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Map unavailable.');
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    popupRef.current?.remove();
    popupRef.current = null;

    const validStops = stops.filter((s) => isValidCoordinates(s.shop.lat, s.shop.lng));
    let selectedTarget: TodayRouteStopPin | null = null;

    for (const stop of validStops) {
      const isSelected = stop.shop.id === selectedShopId;
      if (isSelected) selectedTarget = stop;
      const el = createNumberedPinElement(
        String(stop.sequenceNumber),
        colorForVisitStatus(stop.status),
        isSelected,
        `Shop ${stop.sequenceNumber}: ${stop.shop.shopName}`,
      );
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectRef.current(stop.shop.id);
      });
      const marker = new Marker({ element: el, anchor: 'center' })
        .setLngLat([stop.shop.lng, stop.shop.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    const orderedShops = validStops.map((s) => s.shop);
    const updateLine = () =>
      syncRouteLine(map, styleLoadedRef.current, orderedShops, '#0B57D0', roadGeometry);
    if (styleLoadedRef.current) {
      updateLine();
    } else {
      map.once('load', updateLine);
    }

    if (selectedTarget) {
      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '180px';
      const titleEl = document.createElement('div');
      titleEl.textContent = `${selectedTarget.sequenceNumber}. ${selectedTarget.shop.shopName}`;
      titleEl.style.fontWeight = '700';
      titleEl.style.fontSize = '13px';
      titleEl.style.color = '#0B1220';
      popupEl.appendChild(titleEl);

      const metaEl = document.createElement('div');
      metaEl.textContent = `${selectedTarget.shop.area || selectedTarget.shop.town} · ${selectedTarget.status.replace('_', ' ')}`;
      metaEl.style.fontSize = '12px';
      metaEl.style.color = '#334155';
      metaEl.style.marginTop = '2px';
      popupEl.appendChild(metaEl);

      const navResult = tryBuildGoogleMapsDirectionsUrl({
        lat: selectedTarget.shop.lat,
        lng: selectedTarget.shop.lng,
      });
      const navLabel = t?.navigateGoogleMaps || GOOGLE_MAPS_NAV_LABEL;
      if (navResult.ok) {
        const navLink = document.createElement('a');
        navLink.href = navResult.url;
        navLink.target = '_blank';
        navLink.rel = 'noopener noreferrer';
        navLink.textContent = navLabel;
        navLink.setAttribute('aria-label', `${navLabel}: ${selectedTarget.shop.shopName}`);
        navLink.style.display = 'inline-flex';
        navLink.style.alignItems = 'center';
        navLink.style.marginTop = '8px';
        navLink.style.padding = '6px 10px';
        navLink.style.borderRadius = '8px';
        navLink.style.background = '#0B57D0';
        navLink.style.color = '#FFFFFF';
        navLink.style.fontSize = '12px';
        navLink.style.fontWeight = '600';
        navLink.style.textDecoration = 'none';
        popupEl.appendChild(navLink);
      } else {
        const unavailableEl = document.createElement('div');
        unavailableEl.textContent = t?.locationUnavailableGps || LOCATION_UNAVAILABLE_MESSAGE;
        unavailableEl.style.fontSize = '11px';
        unavailableEl.style.color = '#B45309';
        unavailableEl.style.marginTop = '6px';
        popupEl.appendChild(unavailableEl);
      }

      popupRef.current = new Popup({ offset: [0, -22], closeButton: true, closeOnClick: false })
        .setLngLat([selectedTarget.shop.lng, selectedTarget.shop.lat])
        .setDOMContent(popupEl)
        .addTo(map);

      map.flyTo({
        center: [selectedTarget.shop.lng, selectedTarget.shop.lat],
        zoom: Math.max(map.getZoom(), 14),
        essential: true,
      });
    } else if (validStops.length > 0) {
      if (validStops.length === 1) {
        map.jumpTo({ center: [validStops[0].shop.lng, validStops[0].shop.lat], zoom: 14 });
      } else {
        const bounds = new LngLatBounds();
        for (const s of validStops) bounds.extend([s.shop.lng, s.shop.lat]);
        map.fitBounds(bounds, { padding: 52, maxZoom: 14, duration: 250 });
      }
    }
  }, [stops, selectedShopId, roadGeometry]);

  const isRealRoad = Boolean(roadGeometry && roadGeometry.length >= 2);

  if (mapError) {
    return (
      <div className={`${className} flex items-center justify-center bg-surface-muted p-6 text-xs text-ink-muted`}>
        {mapError}
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div
        ref={containerRef}
        data-testid="today-route-map"
        aria-label="Today's route numbered stops map (OpenFreeMap)"
        className="h-full w-full"
      />
      <div className="absolute bottom-3 left-3 z-[460] flex flex-col items-start gap-1.5">
        {stops.length >= 2 && <RouteLineLegend isRoadRoute={isRealRoad} t={t} />}
        <button
          type="button"
          onClick={() => mapRef.current && fitBengaluruOverview(mapRef.current, 450)}
          className="h-8 px-2.5 rounded-lg border border-line bg-surface/95 shadow-sm text-[11px] font-semibold text-ink hover:bg-canvas inline-flex items-center gap-1"
        >
          <Compass className="h-3 w-3 text-brand" />
          <span>{t?.bengaluruOverview || 'Bengaluru overview'}</span>
        </button>
      </div>
      {tileWarning && (
        <div className="absolute top-14 left-3 right-3 sm:left-auto sm:right-3 sm:max-w-xs z-[470] rounded-xl border border-warn/40 bg-surface/95 px-3 py-2 text-[11px] text-warn shadow-sm">
          {tileWarning}
        </div>
      )}
    </div>
  );
}
