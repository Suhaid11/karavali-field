import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  Popup,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
} from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { AlertTriangle, Compass, Layers, Search, X } from 'lucide-react';
import type { RoutePlan, Shop, ShopStatus, VisitRecord } from '../types';
import type { Translations } from '../i18n/translations';
import { DEFAULT_BENGALURU_CENTER } from '../data/sampleData';
import {
  createCirclePolygonCoordinates,
  formatShopAddress,
  GPS_RETRY_ACCURACY_THRESHOLD_M,
  GREATER_BENGALURU_BOUNDS,
  isValidCoordinates,
  pickNearestStreetAndArea,
  type TileFeatureCandidate,
} from '../utils/geo';
import {
  isPhotonConfigured,
  searchLocalShopsAndTiles,
  searchPhotonPlaces,
  type PlaceSearchResult,
} from '../utils/geocoding';
import { isShopActiveForDisplay } from '../utils/organization';
import { loadNavTravelMode } from '../utils/teamManagement';
import {
  GOOGLE_MAPS_NAV_LABEL,
  LOCATION_UNAVAILABLE_MESSAGE,
  tryBuildGoogleMapsDirectionsUrl,
} from '../utils/googleMapsNavigation';

// Explicitly register MapLibre v6 worker URL so Vite dev pre-bundling and production builds both load tiles reliably
setWorkerUrl(maplibreWorkerUrl);

// Free, open-source vector tiles powered by OpenStreetMap data (zero API key, zero billing)
export const OPENFREEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

const ACCURACY_SOURCE_ID = 'gps-accuracy-source';
const ACCURACY_FILL_ID = 'gps-accuracy-fill';
const ACCURACY_LINE_ID = 'gps-accuracy-line';

const COVERAGE_ROUTES_SOURCE_ID = 'karavali-cov-routes-src';
const COVERAGE_ROUTES_LAYER_ID = 'karavali-cov-routes-layer';
const COVERAGE_VISITED_SOURCE_ID = 'karavali-cov-visited-src';
const COVERAGE_VISITED_LAYER_ID = 'karavali-cov-visited-layer';

const CLUSTER_SOURCE_ID = 'karavali-shop-clusters-src';
const CLUSTER_CIRCLE_LAYER_ID = 'karavali-shop-clusters-circle';
const CLUSTER_COUNT_LAYER_ID = 'karavali-shop-clusters-count';
const CLUSTER_POINT_LAYER_ID = 'karavali-shop-clusters-point';

const CLUSTER_THRESHOLD = 40;

export function fitBengaluruOverview(map: MapLibreMap, duration = 450): void {
  map.fitBounds(
    [
      [GREATER_BENGALURU_BOUNDS.west, GREATER_BENGALURU_BOUNDS.south],
      [GREATER_BENGALURU_BOUNDS.east, GREATER_BENGALURU_BOUNDS.north],
    ],
    { padding: 28, duration },
  );
}

/**
 * Extracts a real user-facing error message when the OpenFreeMap style or vector tiles fail to load.
 * Ignores benign missing sprite/shield warnings that OpenFreeMap emits for optional highway shields.
 */
export function extractMapTileError(evt: unknown): string | null {
  const errObj = (evt as { error?: { message?: string; status?: number } })?.error;
  const msg = String(errObj?.message || '').trim();
  const status = typeof errObj?.status === 'number' ? errObj.status : 0;
  if (!msg && !status) return null;
  const lower = msg.toLowerCase();
  if (lower.includes('could not load image') || lower.includes('sprite') || lower.includes('shield')) {
    return null;
  }
  if (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('style') ||
    status >= 400
  ) {
    return msg || `HTTP ${status}`;
  }
  return null;
}

function colorForStatus(status: ShopStatus): string {
  return isShopActiveForDisplay({ status }) ? '#0B57D0' : '#64748B';
}

function createPinElement(color: string, active: boolean, label: string, size = 32): HTMLButtonElement {
  const w = active ? size + 6 : size;
  const h = Math.round(w * 1.24);
  const stroke = active ? '#0B1220' : '#FFFFFF';
  const strokeW = active ? 2.5 : 2;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'karavali-pin';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.style.width = `${w}px`;
  btn.style.height = `${h}px`;
  btn.style.padding = '0';

  // Safe static SVG geometry with validated color tokens
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', String(w));
  svg.setAttribute('height', String(h));
  svg.setAttribute('viewBox', '0 0 36 44');
  svg.setAttribute('fill', 'none');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute(
    'd',
    'M18 2C9.716 2 3 8.716 3 17c0 10.6 12.6 22.8 14.1 24.2a1.3 1.3 0 0 0 1.8 0C20.4 39.8 33 27.6 33 17c0-8.284-6.716-15-15-15Z',
  );
  path.setAttribute('fill', color);
  path.setAttribute('stroke', stroke);
  path.setAttribute('stroke-width', String(strokeW));

  const circle = document.createElementNS(svgNS, 'circle');
  circle.setAttribute('cx', '18');
  circle.setAttribute('cy', '16.5');
  circle.setAttribute('r', '5.5');
  circle.setAttribute('fill', '#FFFFFF');

  svg.appendChild(path);
  svg.appendChild(circle);
  btn.appendChild(svg);
  return btn;
}

function createSearchFocusElement(): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '18px';
  el.style.height = '18px';
  el.style.borderRadius = '9999px';
  el.style.border = '3px solid #0B57D0';
  el.style.backgroundColor = 'rgba(11, 87, 208, 0.2)';
  el.style.boxShadow = '0 0 0 3px rgba(255,255,255,0.9)';
  el.style.pointerEvents = 'none';
  return el;
}

interface SimpleGeometry {
  type: string;
  coordinates?: unknown;
}

function closestPointOnSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): { lng: number; lat: number; distSq: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    const ddx = ax - px;
    const ddy = ay - py;
    return { lng: ax, lat: ay, distSq: ddx * ddx + ddy * ddy };
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  const ddx = cx - px;
  const ddy = cy - py;
  return { lng: cx, lat: cy, distSq: ddx * ddx + ddy * ddy };
}

function closestPointOnLine(
  line: number[][],
  px: number,
  py: number,
): { lng: number; lat: number; distSq: number } | null {
  if (line.length === 0) return null;
  if (line.length === 1) {
    const ddx = line[0][0] - px;
    const ddy = line[0][1] - py;
    return { lng: line[0][0], lat: line[0][1], distSq: ddx * ddx + ddy * ddy };
  }
  let best = closestPointOnSegment(px, py, line[0][0], line[0][1], line[1][0], line[1][1]);
  for (let i = 1; i < line.length - 1; i++) {
    const cand = closestPointOnSegment(px, py, line[i][0], line[i][1], line[i + 1][0], line[i + 1][1]);
    if (cand.distSq < best.distSq) best = cand;
  }
  return best;
}

function getGeometryCenter(
  geom: SimpleGeometry | null | undefined,
  fallbackLngLat: { lng: number; lat: number },
): { lat: number; lng: number } {
  if (!geom || !Array.isArray(geom.coordinates)) return fallbackLngLat;
  if (geom.type === 'Point') {
    const coords = geom.coordinates as number[];
    if (coords.length >= 2) return { lng: coords[0], lat: coords[1] };
    return fallbackLngLat;
  }
  if (geom.type === 'LineString' && geom.coordinates.length > 0) {
    const best = closestPointOnLine(geom.coordinates as number[][], fallbackLngLat.lng, fallbackLngLat.lat);
    if (best) return { lng: best.lng, lat: best.lat };
  }
  if (geom.type === 'MultiLineString' && geom.coordinates.length > 0) {
    const multi = geom.coordinates as number[][][];
    let best: { lng: number; lat: number; distSq: number } | null = null;
    for (const line of multi) {
      const cand = closestPointOnLine(line, fallbackLngLat.lng, fallbackLngLat.lat);
      if (cand && (!best || cand.distSq < best.distSq)) best = cand;
    }
    if (best) return { lng: best.lng, lat: best.lat };
  }
  return fallbackLngLat;
}

export function collectLoadedTileFeatures(
  map: MapLibreMap,
  fallbackLat: number,
  fallbackLng: number,
  layers: ('transportation_name' | 'place' | 'poi')[] = ['transportation_name', 'place'],
): TileFeatureCandidate[] {
  try {
    const style = map.getStyle();
    if (!style?.sources || !('openmaptiles' in style.sources)) {
      return [];
    }

    const candidates: TileFeatureCandidate[] = [];
    const seen = new Set<string>();

    for (const sourceLayer of layers) {
      const features = map.querySourceFeatures('openmaptiles', { sourceLayer });
      for (const f of features) {
        const props = (f.properties || {}) as Record<string, unknown>;
        const name = String(props['name:en'] || props['name:latin'] || props.name || '').trim();
        if (!name) continue;
        const featureClass = String(props.class || '');
        const center = getGeometryCenter(f.geometry as SimpleGeometry, {
          lng: fallbackLng,
          lat: fallbackLat,
        });
        const dedupeKey = `${sourceLayer}:${name}:${Math.round(center.lat * 1000)}:${Math.round(center.lng * 1000)}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        candidates.push({
          sourceLayer,
          name,
          featureClass,
          lat: center.lat,
          lng: center.lng,
        });
      }
    }
    return candidates;
  } catch {
    return [];
  }
}

function readNearbyStreetAndAreaFromTiles(
  map: MapLibreMap,
  lat: number,
  lng: number,
): { street: string; area: string } {
  const candidates = collectLoadedTileFeatures(map, lat, lng, ['transportation_name', 'place']);
  return pickNearestStreetAndArea(candidates, lat, lng);
}

function setMappedRoadsVisibility(map: MapLibreMap, visible: boolean): void {
  try {
    const style = map.getStyle();
    if (!style?.layers) return;
    const vis = visible ? 'visible' : 'none';
    for (const layer of style.layers) {
      const sl = (layer as { 'source-layer'?: string })['source-layer'] || '';
      const id = layer.id.toLowerCase();
      if (
        sl === 'transportation' ||
        sl === 'transportation_name' ||
        id.startsWith('road') ||
        id.startsWith('highway') ||
        id.startsWith('bridge') ||
        id.startsWith('tunnel')
      ) {
        if (map.getLayer(layer.id)) {
          map.setLayoutProperty(layer.id, 'visibility', vis);
        }
      }
    }
  } catch {
    // Style may not be fully hydrated yet
  }
}

function makeAccuracyGeoJSON(lat: number, lng: number, radiusM: number) {
  if (!isValidCoordinates(lat, lng) || radiusM <= 0) {
    return { type: 'FeatureCollection' as const, features: [] };
  }
  return {
    type: 'FeatureCollection' as const,
    features: [
      {
        type: 'Feature' as const,
        properties: {},
        geometry: {
          type: 'Polygon' as const,
          coordinates: [createCirclePolygonCoordinates(lat, lng, radiusM)],
        },
      },
    ],
  };
}

interface DirectoryMapProps {
  shops: Shop[];
  selectedShopId: string | null;
  onSelectShop: (shopId: string) => void;
  t?: Translations;
  isAdmin?: boolean;
  routes?: RoutePlan[];
  visits?: VisitRecord[];
  className?: string;
}

export function ShopDirectoryMap({
  shops,
  selectedShopId,
  onSelectShop,
  t,
  isAdmin = false,
  routes,
  visits,
  className = 'h-full w-full',
}: DirectoryMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markersRef = useRef<Marker[]>([]);
  const focusMarkerRef = useRef<Marker | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const styleLoadedRef = useRef(false);
  const onSelectRef = useRef(onSelectShop);
  onSelectRef.current = onSelectShop;

  const [mapError, setMapError] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState<string | null>(null);

  // Admin-only coverage layer toggles
  const [layersOpen, setLayersOpen] = useState(false);
  const [showRoads, setShowRoads] = useState(true);
  const [showActiveShops, setShowActiveShops] = useState(true);
  const [showInactiveShops, setShowInactiveShops] = useState(false);
  const [showVisited, setShowVisited] = useState(true);
  const [showRoutes, setShowRoutes] = useState(false);

  // Place / road / shop search
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [photonResults, setPhotonResults] = useState<PlaceSearchResult[]>([]);
  const photonConfigured = useMemo(() => isPhotonConfigured(), []);

  const visitedShopIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const v of visits || []) {
      if (v.status === 'visited' || v.status === 'no_sale') {
        set.add(v.shopId);
      }
    }
    return set;
  }, [visits]);

  const validShops = useMemo(
    () => shops.filter((s) => isValidCoordinates(s.lat, s.lng) && !(s.lat === 0 && s.lng === 0)),
    [shops],
  );

  const visibleShops = useMemo(() => {
    if (!isAdmin) return validShops.filter((s) => isShopActiveForDisplay(s));
    return validShops.filter((s) => {
      if (isShopActiveForDisplay(s)) return showActiveShops;
      return showInactiveShops;
    });
  }, [isAdmin, validShops, showActiveShops, showInactiveShops]);

  const useClustering = visibleShops.length >= CLUSTER_THRESHOLD;

  const layerCounts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let visited = 0;
    for (const s of validShops) {
      if (isShopActiveForDisplay(s)) active += 1;
      else inactive += 1;
      if (visitedShopIdSet.has(s.id)) visited += 1;
    }
    return { active, inactive, visited, routes: (routes || []).length };
  }, [validShops, visitedShopIdSet, routes]);

  const localSearchResults = useMemo(() => {
    if (searchQuery.trim().length < 2) return [];
    const map = mapRef.current;
    const center = map ? map.getCenter() : DEFAULT_BENGALURU_CENTER;
    const tileCandidates = map
      ? collectLoadedTileFeatures(map, center.lat, center.lng, ['transportation_name', 'place', 'poi'])
      : [];
    return searchLocalShopsAndTiles(searchQuery, validShops, tileCandidates, 8);
  }, [searchQuery, validShops]);

  const combinedSearchResults = useMemo(() => {
    const merged = [...localSearchResults];
    const seen = new Set(merged.map((r) => `${r.label.toLowerCase()}:${Math.round(r.lat * 1000)}:${Math.round(r.lng * 1000)}`));
    for (const p of photonResults) {
      const k = `${p.label.toLowerCase()}:${Math.round(p.lat * 1000)}:${Math.round(p.lng * 1000)}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(p);
      }
    }
    return merged.slice(0, 10);
  }, [localSearchResults, photonResults]);

  useEffect(() => {
    if (!photonConfigured || searchQuery.trim().length < 2) {
      setPhotonResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      searchPhotonPlaces(searchQuery)
        .then((res) => {
          if (!cancelled) setPhotonResults(res);
        })
        .catch(() => {
          if (!cancelled) setPhotonResults([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [photonConfigured, searchQuery]);

  // Helper to sync admin GeoJSON coverage overlays + clustering layers
  const syncOverlaySources = (map: MapLibreMap) => {
    if (!styleLoadedRef.current) return;

    // 1. Assigned route connectors (dashed straight-line stop sequence; NOT road routes)
    const shopById: Record<string, Shop> = {};
    for (const s of validShops) shopById[s.id] = s;
    const routeFeatures =
      isAdmin && showRoutes
        ? (routes || [])
            .map((r) => {
              const coords = r.shopIds
                .map((id) => shopById[id])
                .filter((s): s is Shop => Boolean(s))
                .map((s) => [s.lng, s.lat]);
              if (coords.length < 2) return null;
              return {
                type: 'Feature' as const,
                properties: { routeId: r.id, name: r.name },
                geometry: { type: 'LineString' as const, coordinates: coords },
              };
            })
            .filter((f): f is NonNullable<typeof f> => f !== null)
        : [];
    const routesData = { type: 'FeatureCollection' as const, features: routeFeatures };
    const routesSrc = map.getSource(COVERAGE_ROUTES_SOURCE_ID) as GeoJSONSource | undefined;
    if (!routesSrc) {
      map.addSource(COVERAGE_ROUTES_SOURCE_ID, { type: 'geojson', data: routesData });
      map.addLayer({
        id: COVERAGE_ROUTES_LAYER_ID,
        type: 'line',
        source: COVERAGE_ROUTES_SOURCE_ID,
        paint: {
          'line-color': '#475569',
          'line-width': 2.25,
          'line-dasharray': [2, 2.5],
          'line-opacity': 0.8,
        },
      });
    } else {
      routesSrc.setData(routesData);
    }

    // 2. Visited coverage halo (derived from real visits)
    const visitedFeatures =
      isAdmin && showVisited
        ? validShops
            .filter((s) => visitedShopIdSet.has(s.id))
            .map((s) => ({
              type: 'Feature' as const,
              properties: { shopId: s.id },
              geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
            }))
        : [];
    const visitedData = { type: 'FeatureCollection' as const, features: visitedFeatures };
    const visitedSrc = map.getSource(COVERAGE_VISITED_SOURCE_ID) as GeoJSONSource | undefined;
    if (!visitedSrc) {
      map.addSource(COVERAGE_VISITED_SOURCE_ID, { type: 'geojson', data: visitedData });
      map.addLayer({
        id: COVERAGE_VISITED_LAYER_ID,
        type: 'circle',
        source: COVERAGE_VISITED_SOURCE_ID,
        paint: {
          'circle-radius': 18,
          'circle-color': '#137333',
          'circle-opacity': 0.16,
          'circle-stroke-color': '#137333',
          'circle-stroke-width': 1.5,
          'circle-stroke-opacity': 0.55,
        },
      });
    } else {
      visitedSrc.setData(visitedData);
    }

    // 3. Clustered GeoJSON layer when shop count >= CLUSTER_THRESHOLD
    const clusterFeatures = useClustering
      ? visibleShops.map((s) => ({
          type: 'Feature' as const,
          properties: {
            shopId: s.id,
            shopName: s.shopName,
            color: colorForStatus(s.status),
          },
          geometry: { type: 'Point' as const, coordinates: [s.lng, s.lat] },
        }))
      : [];
    const clusterData = { type: 'FeatureCollection' as const, features: clusterFeatures };
    const clusterSrc = map.getSource(CLUSTER_SOURCE_ID) as GeoJSONSource | undefined;
    if (!clusterSrc) {
      map.addSource(CLUSTER_SOURCE_ID, {
        type: 'geojson',
        data: clusterData,
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 48,
      });
      map.addLayer({
        id: CLUSTER_CIRCLE_LAYER_ID,
        type: 'circle',
        source: CLUSTER_SOURCE_ID,
        filter: ['has', 'point_count'],
        paint: {
          'circle-color': '#0B57D0',
          'circle-radius': ['step', ['get', 'point_count'], 17, 15, 22, 50, 27],
          'circle-stroke-width': 2.5,
          'circle-stroke-color': '#FFFFFF',
        },
      });
      map.addLayer({
        id: CLUSTER_COUNT_LAYER_ID,
        type: 'symbol',
        source: CLUSTER_SOURCE_ID,
        filter: ['has', 'point_count'],
        layout: {
          'text-field': ['get', 'point_count_abbreviated'],
          'text-size': 12,
        },
        paint: {
          'text-color': '#FFFFFF',
        },
      });
      map.addLayer({
        id: CLUSTER_POINT_LAYER_ID,
        type: 'circle',
        source: CLUSTER_SOURCE_ID,
        filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': ['get', 'color'],
          'circle-radius': 8,
          'circle-stroke-width': 2,
          'circle-stroke-color': '#FFFFFF',
        },
      });

      map.on('click', CLUSTER_CIRCLE_LAYER_ID, (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: [CLUSTER_CIRCLE_LAYER_ID] });
        const clusterId = features[0]?.properties?.cluster_id;
        const src = map.getSource(CLUSTER_SOURCE_ID) as GeoJSONSource | undefined;
        if (src && clusterId !== undefined) {
          void src.getClusterExpansionZoom(Number(clusterId)).then((zoom) => {
            const geom = features[0].geometry;
            if (geom.type === 'Point') {
              map.easeTo({ center: geom.coordinates as [number, number], zoom });
            }
          });
        }
      });

      map.on('click', CLUSTER_POINT_LAYER_ID, (e) => {
        const shopId = e.features?.[0]?.properties?.shopId;
        if (shopId) onSelectRef.current(String(shopId));
      });

      map.on('mouseenter', CLUSTER_CIRCLE_LAYER_ID, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', CLUSTER_CIRCLE_LAYER_ID, () => {
        map.getCanvas().style.cursor = '';
      });
      map.on('mouseenter', CLUSTER_POINT_LAYER_ID, () => {
        map.getCanvas().style.cursor = 'pointer';
      });
      map.on('mouseleave', CLUSTER_POINT_LAYER_ID, () => {
        map.getCanvas().style.cursor = '';
      });
    } else {
      clusterSrc.setData(clusterData);
    }

    // 4. Toggle mapped roads basemap visibility (admin coverage control)
    setMappedRoadsVisibility(map, isAdmin ? showRoads : true);
  };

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
      map.addControl(
        new AttributionControl({
          compact: false,
        }),
        'bottom-right',
      );

      map.on('load', () => {
        styleLoadedRef.current = true;
        setTileWarning(null);
        syncOverlaySources(map);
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

      const resizeTimer = window.setTimeout(() => map.resize(), 180);

      return () => {
        window.clearTimeout(resizeTimer);
        observer?.disconnect();
        markersRef.current.forEach((m) => m.remove());
        markersRef.current = [];
        focusMarkerRef.current?.remove();
        focusMarkerRef.current = null;
        popupRef.current?.remove();
        popupRef.current = null;
        styleLoadedRef.current = false;
        map.remove();
        mapRef.current = null;
      };
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Map could not initialize on this device.');
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    popupRef.current?.remove();
    popupRef.current = null;

    let selectedTarget: Shop | null = null;
    for (const shop of visibleShops) {
      const isSelected = shop.id === selectedShopId;
      if (isSelected) selectedTarget = shop;
      if (useClustering && !isSelected) continue;

      const el = createPinElement(
        colorForStatus(shop.status),
        isSelected,
        shop.shopName,
      );
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        onSelectRef.current(shop.id);
      });

      const marker = new Marker({ element: el, anchor: 'bottom' })
        .setLngLat([shop.lng, shop.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    if (styleLoadedRef.current) {
      syncOverlaySources(map);
    } else {
      map.once('load', () => syncOverlaySources(map));
    }

    if (selectedTarget) {
      const popupEl = document.createElement('div');
      popupEl.style.minWidth = '185px';
      const titleEl = document.createElement('div');
      titleEl.textContent = selectedTarget.shopName;
      titleEl.style.fontWeight = '700';
      titleEl.style.fontSize = '13px';
      titleEl.style.color = '#0B1220';
      popupEl.appendChild(titleEl);

      const ownerEl = document.createElement('div');
      ownerEl.textContent = `${selectedTarget.ownerName} · ${selectedTarget.phone}`;
      ownerEl.style.fontSize = '12px';
      ownerEl.style.color = '#334155';
      ownerEl.style.marginTop = '2px';
      popupEl.appendChild(ownerEl);

      const addr = formatShopAddress(selectedTarget);
      if (addr) {
        const addrEl = document.createElement('div');
        addrEl.textContent = addr;
        addrEl.style.fontSize = '11px';
        addrEl.style.color = '#475569';
        addrEl.style.marginTop = '4px';
        popupEl.appendChild(addrEl);
      }

      const navResult = tryBuildGoogleMapsDirectionsUrl(
        {
          lat: selectedTarget.lat,
          lng: selectedTarget.lng,
        },
        { travelMode: loadNavTravelMode() },
      );
      const navLabel = t?.navigateGoogleMaps || GOOGLE_MAPS_NAV_LABEL;
      if (navResult.ok) {
        const navLink = document.createElement('a');
        navLink.href = navResult.url;
        navLink.target = '_blank';
        navLink.rel = 'noopener noreferrer';
        navLink.textContent = navLabel;
        navLink.setAttribute('aria-label', `${navLabel}: ${selectedTarget.shopName}`);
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

      popupRef.current = new Popup({
        offset: [0, -40],
        closeButton: true,
        closeOnClick: false,
      })
        .setLngLat([selectedTarget.lng, selectedTarget.lat])
        .setDOMContent(popupEl)
        .addTo(map);

      map.flyTo({
        center: [selectedTarget.lng, selectedTarget.lat],
        zoom: Math.max(map.getZoom(), 15),
        essential: true,
      });
    } else if (visibleShops.length > 0 && !layersOpen && !searchQuery) {
      if (visibleShops.length === 1) {
        map.jumpTo({ center: [visibleShops[0].lng, visibleShops[0].lat], zoom: 15 });
      } else {
        const bounds = new LngLatBounds();
        for (const s of visibleShops) bounds.extend([s.lng, s.lat]);
        map.fitBounds(bounds, { padding: 56, maxZoom: 14, duration: 300 });
      }
    }
  }, [visibleShops, selectedShopId, isAdmin, showRoads, showVisited, showRoutes, routes, visitedShopIdSet, useClustering]);

  const handleSelectSearchResult = (item: PlaceSearchResult) => {
    setSearchOpen(false);
    setSearchQuery(item.label);
    const map = mapRef.current;
    if (!map) return;

    if (item.source === 'shop' && item.shopId) {
      focusMarkerRef.current?.remove();
      focusMarkerRef.current = null;
      onSelectRef.current(item.shopId);
      return;
    }

    focusMarkerRef.current?.remove();
    focusMarkerRef.current = new Marker({ element: createSearchFocusElement(), anchor: 'center' })
      .setLngLat([item.lng, item.lat])
      .addTo(map);
    map.flyTo({ center: [item.lng, item.lat], zoom: Math.max(map.getZoom(), 15.5), essential: true });
  };

  const handleOverview = () => {
    const map = mapRef.current;
    if (!map) return;
    focusMarkerRef.current?.remove();
    focusMarkerRef.current = null;
    fitBengaluruOverview(map, 450);
  };

  if (mapError) {
    return (
      <div
        data-testid="directory-map-error"
        className={`${className} flex items-center justify-center bg-surface-muted p-6 text-center`}
      >
        <div className="max-w-xs space-y-1">
          <div className="text-sm font-bold text-ink">Map unavailable on this browser</div>
          <p className="text-xs text-ink-muted">{mapError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div
        ref={containerRef}
        data-testid="directory-map"
        aria-label="Bengaluru shops map (OpenFreeMap)"
        className="h-full w-full"
      />

      {/* Non-blocking OpenFreeMap tile/style error banner */}
      {tileWarning && (
        <div
          role="status"
          data-testid="map-tile-error-banner"
          className="absolute top-16 left-3 right-3 sm:left-auto sm:right-3 sm:max-w-sm z-[480] rounded-xl border border-warn/40 bg-surface px-3 py-2 shadow-sm text-xs flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 text-warn shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 text-ink">
            <div className="font-semibold">{t?.mapTileError || 'Map tiles could not load.'}</div>
            <div className="text-[11px] text-ink-muted truncate">{tileWarning}</div>
          </div>
          <button
            type="button"
            aria-label={t?.close || 'Close'}
            onClick={() => setTileWarning(null)}
            className="text-ink-muted hover:text-ink p-0.5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact place / road / shop search overlay */}
      <div className="absolute top-3 left-14 z-[460] w-[calc(100%-10rem)] max-w-64 sm:max-w-72">
        <div className="relative">
          <Search className="h-3.5 w-3.5 text-ink-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            role="searchbox"
            data-testid="map-place-search"
            value={searchQuery}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => window.setTimeout(() => setSearchOpen(false), 180)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchOpen(true);
            }}
            placeholder={t?.mapSearchPlaceholder || 'Search shops, roads or places'}
            className="h-9 w-full rounded-xl border border-line bg-surface pl-8 pr-7 text-xs text-ink shadow-sm placeholder:text-ink-muted/75 focus:outline-none focus:ring-2 focus:ring-brand/30"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear map search"
              onClick={() => {
                setSearchQuery('');
                focusMarkerRef.current?.remove();
                focusMarkerRef.current = null;
              }}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        {searchOpen && searchQuery.trim().length >= 2 && (
          <div className="mt-1 rounded-xl border border-line bg-surface shadow-md overflow-hidden max-h-60 overflow-y-auto">
            {combinedSearchResults.length === 0 ? (
              <div className="px-3 py-2.5 text-[11px] text-ink-muted">
                {t?.mapSearchNoResults || 'No matching shops or loaded map places.'}
              </div>
            ) : (
              <ul className="divide-y divide-line">
                {combinedSearchResults.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handleSelectSearchResult(item)}
                      className="w-full px-3 py-2 text-left hover:bg-canvas transition-colors"
                    >
                      <div className="text-xs font-semibold text-ink truncate">{item.label}</div>
                      <div className="text-[11px] text-ink-muted truncate flex items-center gap-1.5">
                        <span className="uppercase tracking-wide font-semibold text-[10px] text-brand">
                          {item.source === 'shop' ? 'Shop' : item.source === 'photon' ? 'Place' : 'Map'}
                        </span>
                        <span>·</span>
                        <span className="truncate">{item.subtitle}</span>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="border-t border-line bg-canvas px-3 py-1.5 text-[10px] text-ink-muted">
              {photonConfigured
                ? t?.mapSearchPhotonHint || 'Searching registered shops, map tiles and Photon.'
                : t?.mapSearchLocalHint || 'Searching registered shops and loaded map tiles.'}
            </div>
          </div>
        )}
      </div>

      {/* Top-right controls: Bengaluru overview + Admin coverage layers toggle */}
      <div className="hidden lg:flex flex-col items-end gap-2 absolute top-3 right-3 z-[470]">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="bengaluru-overview-btn"
            onClick={handleOverview}
            className="h-9 px-3 rounded-xl border border-line bg-surface shadow-sm text-xs font-semibold text-ink hover:bg-canvas inline-flex items-center gap-1.5"
          >
            <Compass className="h-3.5 w-3.5 text-brand" />
            <span>{t?.bengaluruOverview || 'Bengaluru overview'}</span>
          </button>

          {isAdmin && (
            <button
              type="button"
              data-testid="coverage-layers-btn"
              onClick={() => setLayersOpen((o) => !o)}
              aria-expanded={layersOpen}
              className={`h-9 px-3 rounded-xl border shadow-sm text-xs font-semibold inline-flex items-center gap-1.5 ${
                layersOpen
                  ? 'border-brand bg-brand text-white'
                  : 'border-line bg-surface text-ink hover:bg-canvas'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>{t?.coverageLayers || 'Coverage layers'}</span>
            </button>
          )}
        </div>

        {isAdmin && layersOpen && (
          <div
            data-testid="coverage-layers-panel"
            className="w-72 rounded-xl border border-line bg-surface shadow-md p-3 space-y-2.5 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-ink">{t?.coverageLayers || 'Coverage layers'}</span>
              <button
                type="button"
                aria-label={t?.close || 'Close'}
                onClick={() => setLayersOpen(false)}
                className="text-ink-muted hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                <span className="inline-flex items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={showRoads}
                    onChange={(e) => setShowRoads(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  <span>{t?.layerMappedRoads || 'Mapped roads (basemap)'}</span>
                </span>
                <span className="h-2 w-4 rounded-sm bg-slate-400 shrink-0" />
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                <span className="inline-flex items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={showActiveShops}
                    onChange={(e) => setShowActiveShops(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  <span>Active shops</span>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums text-ink-muted">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#0B57D0]" />
                  {layerCounts.active}
                </span>
              </label>

              {layerCounts.inactive > 0 && (
                <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                  <span className="inline-flex items-center gap-2 text-ink">
                    <input
                      type="checkbox"
                      checked={showInactiveShops}
                      onChange={(e) => setShowInactiveShops(e.target.checked)}
                      className="h-3.5 w-3.5 accent-brand"
                    />
                    <span>Inactive shops</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5 tabular-nums text-ink-muted">
                    <span className="h-2.5 w-2.5 rounded-full bg-slate-500" />
                    {layerCounts.inactive}
                  </span>
                </label>
              )}

              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                <span className="inline-flex items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={showVisited}
                    onChange={(e) => setShowVisited(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  <span>{t?.layerVisitedShops || 'Visited shops'}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums text-ink-muted">
                  <span className="h-2.5 w-2.5 rounded-full border-2 border-[#137333] bg-[#137333]/20" />
                  {layerCounts.visited}
                </span>
              </label>

              <label className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
                <span className="inline-flex items-center gap-2 text-ink">
                  <input
                    type="checkbox"
                    checked={showRoutes}
                    onChange={(e) => setShowRoutes(e.target.checked)}
                    className="h-3.5 w-3.5 accent-brand"
                  />
                  <span>{t?.layerAssignedRoutes || 'Assigned route connectors'}</span>
                </span>
                <span className="inline-flex items-center gap-1.5 tabular-nums text-ink-muted">
                  <span className="w-4 border-t-2 border-dashed border-slate-500" />
                  {layerCounts.routes}
                </span>
              </label>
            </div>

            {showRoutes && (
              <div className="rounded-lg bg-canvas border border-line px-2.5 py-1.5 text-[10px] text-ink-muted leading-snug">
                {t?.connectorStraightLineNote || 'Dashed lines connect stops in order (straight-line, not road routes).'}
              </div>
            )}

            <p className="border-t border-line pt-2 text-[10px] text-ink-muted leading-snug">
              {t?.coverageDisclaimer ||
                'Basemap streets are not registered shops. Empty areas mean no recorded shops yet — not zero customers.'}
            </p>
          </div>
        )}
      </div>

      {/* Bottom-left overview button on mobile + clustering hint when active */}
      <div className="absolute bottom-3 left-3 z-[460] flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handleOverview}
          className="lg:hidden h-9 px-3 rounded-xl border border-line bg-surface/95 shadow-sm text-xs font-semibold text-ink inline-flex items-center gap-1.5"
        >
          <Compass className="h-3.5 w-3.5 text-brand" />
          <span>{t?.bengaluruOverview || 'Bengaluru overview'}</span>
        </button>

        {useClustering && (
          <div className="rounded-lg border border-line bg-surface/95 px-2.5 py-1 text-[11px] font-medium text-ink-muted shadow-sm">
            {t?.clustersHint || 'Zoom in or click a cluster to view individual shops.'}
          </div>
        )}
      </div>
    </div>
  );
}

interface LocationPickerMapProps {
  lat: number;
  lng: number;
  accuracyM: number;
  hasLocation: boolean;
  onChange: (lat: number, lng: number) => void;
  onTileAddressGuess?: (guess: { street: string; area: string }) => void;
  readSignal?: number;
  className?: string;
}

export function LocationPickerMap({
  lat,
  lng,
  accuracyM,
  hasLocation,
  onChange,
  onTileAddressGuess,
  readSignal = 0,
  className = 'h-64 w-full rounded-xl overflow-hidden border border-line',
}: LocationPickerMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const styleLoadedRef = useRef(false);
  const onChangeRef = useRef(onChange);
  const onGuessRef = useRef(onTileAddressGuess);
  const latRef = useRef(lat);
  const lngRef = useRef(lng);
  const accuracyRef = useRef(accuracyM);
  const hasLocationRef = useRef(hasLocation);
  const pendingGuessTimerRef = useRef<number | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [tileWarning, setTileWarning] = useState<string | null>(null);

  onChangeRef.current = onChange;
  onGuessRef.current = onTileAddressGuess;
  latRef.current = lat;
  lngRef.current = lng;
  accuracyRef.current = accuracyM;
  hasLocationRef.current = hasLocation;

  const scheduleTileLookup = (targetLat: number, targetLng: number) => {
    const map = mapRef.current;
    if (!map || !onGuessRef.current || !isValidCoordinates(targetLat, targetLng)) return;

    if (pendingGuessTimerRef.current !== null) {
      window.clearTimeout(pendingGuessTimerRef.current);
      pendingGuessTimerRef.current = null;
    }

    const attempt = (triesLeft: number) => {
      if (!mapRef.current || !onGuessRef.current) return;
      const guess = readNearbyStreetAndAreaFromTiles(mapRef.current, targetLat, targetLng);
      if (guess.street || guess.area || triesLeft <= 0) {
        if (guess.street || guess.area) {
          onGuessRef.current(guess);
        }
        return;
      }
      pendingGuessTimerRef.current = window.setTimeout(() => attempt(triesLeft - 1), 650);
    };

    pendingGuessTimerRef.current = window.setTimeout(() => attempt(4), 450);
  };

  const syncAccuracyLayer = (map: MapLibreMap) => {
    if (!styleLoadedRef.current) return;
    const source = map.getSource(ACCURACY_SOURCE_ID) as GeoJSONSource | undefined;
    const color = accuracyRef.current > GPS_RETRY_ACCURACY_THRESHOLD_M ? '#A14A00' : '#0B57D0';
    const data = hasLocationRef.current
      ? makeAccuracyGeoJSON(latRef.current, lngRef.current, accuracyRef.current)
      : makeAccuracyGeoJSON(0, 0, 0);

    if (!source) {
      map.addSource(ACCURACY_SOURCE_ID, { type: 'geojson', data });
      map.addLayer({
        id: ACCURACY_FILL_ID,
        type: 'fill',
        source: ACCURACY_SOURCE_ID,
        paint: {
          'fill-color': color,
          'fill-opacity': 0.16,
        },
      });
      map.addLayer({
        id: ACCURACY_LINE_ID,
        type: 'line',
        source: ACCURACY_SOURCE_ID,
        paint: {
          'line-color': color,
          'line-width': 2,
          'line-opacity': 0.9,
        },
      });
    } else {
      source.setData(data);
      map.setPaintProperty(ACCURACY_FILL_ID, 'fill-color', color);
      map.setPaintProperty(ACCURACY_LINE_ID, 'line-color', color);
    }
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    try {
      const initLat = hasLocation && isValidCoordinates(lat, lng) ? lat : DEFAULT_BENGALURU_CENTER.lat;
      const initLng = hasLocation && isValidCoordinates(lat, lng) ? lng : DEFAULT_BENGALURU_CENTER.lng;

      const map = new MapLibreMap({
        container: containerRef.current,
        style: OPENFREEMAP_STYLE_URL,
        center: [initLng, initLat],
        zoom: hasLocation ? 17 : 11,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
      });

      map.addControl(new NavigationControl({ showCompass: false }), 'top-left');
      map.addControl(
        new AttributionControl({
          compact: false,
        }),
        'bottom-right',
      );

      map.on('load', () => {
        styleLoadedRef.current = true;
        setTileWarning(null);
        syncAccuracyLayer(map);
        if (hasLocationRef.current && isValidCoordinates(latRef.current, lngRef.current)) {
          scheduleTileLookup(latRef.current, lngRef.current);
        }
      });

      map.on('error', (evt) => {
        const msg = extractMapTileError(evt);
        if (msg) setTileWarning(msg);
      });

      map.on('click', (e: MapMouseEvent) => {
        const nextLat = Number(e.lngLat.lat.toFixed(6));
        const nextLng = Number(e.lngLat.lng.toFixed(6));
        onChangeRef.current(nextLat, nextLng);
        scheduleTileLookup(nextLat, nextLng);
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

      const timer = window.setTimeout(() => map.resize(), 200);

      return () => {
        if (pendingGuessTimerRef.current !== null) {
          window.clearTimeout(pendingGuessTimerRef.current);
        }
        window.clearTimeout(timer);
        observer?.disconnect();
        markerRef.current?.remove();
        markerRef.current = null;
        styleLoadedRef.current = false;
        map.remove();
        mapRef.current = null;
      };
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'Map could not initialize on this device.');
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!hasLocation || !isValidCoordinates(lat, lng)) {
      if (markerRef.current) {
        markerRef.current.remove();
        markerRef.current = null;
      }
      syncAccuracyLayer(map);
      return;
    }

    if (!markerRef.current) {
      const el = createPinElement('#0B57D0', true, 'Drag to adjust shop entrance', 36);
      const marker = new Marker({
        element: el,
        draggable: true,
        anchor: 'bottom',
      })
        .setLngLat([lng, lat])
        .addTo(map);

      marker.on('dragend', () => {
        const next = marker.getLngLat();
        const nextLat = Number(next.lat.toFixed(6));
        const nextLng = Number(next.lng.toFixed(6));
        onChangeRef.current(nextLat, nextLng);
        scheduleTileLookup(nextLat, nextLng);
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat([lng, lat]);
    }

    syncAccuracyLayer(map);
    map.flyTo({
      center: [lng, lat],
      zoom: Math.max(map.getZoom(), 16.5),
      duration: 450,
      essential: true,
    });
  }, [lat, lng, accuracyM, hasLocation]);

  // Explicit lookup trigger (e.g., when GPS watch finishes or user taps "Read street & area from map")
  useEffect(() => {
    if (readSignal > 0 && hasLocation && isValidCoordinates(lat, lng)) {
      scheduleTileLookup(lat, lng);
    }
  }, [readSignal]);

  if (mapError) {
    return (
      <div
        data-testid="location-picker-map-error"
        className={`${className} flex items-center justify-center bg-surface-muted p-4 text-center`}
      >
        <div className="space-y-1">
          <div className="text-xs font-bold text-ink">Map unavailable on this browser</div>
          <p className="text-[11px] text-ink-muted">{mapError}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative ${className}`}>
      <div
        ref={containerRef}
        data-testid="location-picker-map"
        aria-label="Shop location picker map (OpenFreeMap)"
        className="h-full w-full"
      />
      <button
        type="button"
        onClick={() => mapRef.current && fitBengaluruOverview(mapRef.current, 350)}
        className="absolute top-2.5 right-2.5 z-[420] h-8 px-2.5 rounded-lg border border-line bg-surface/95 shadow-sm text-[11px] font-semibold text-ink hover:bg-canvas inline-flex items-center gap-1"
      >
        <Compass className="h-3 w-3 text-brand" />
        <span>Bengaluru</span>
      </button>
      {tileWarning && (
        <div className="absolute bottom-2 left-2 right-2 z-[420] rounded-lg border border-warn/40 bg-surface/95 px-2.5 py-1.5 text-[10px] text-warn font-medium truncate">
          {tileWarning}
        </div>
      )}
    </div>
  );
}
