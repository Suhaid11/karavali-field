import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  onIdTokenChanged,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
  type Timestamp,
} from 'firebase/firestore';
import {
  AlertTriangle,
  Briefcase,
  CalendarCheck,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  History,
  List,
  LogOut,
  Map as MapIcon,
  MapPin,
  Package,
  Plus,
  Power,
  Receipt,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Settings,
  ShieldAlert,
  Store,
  Trash2,
  Users,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  firebaseConfig,
  handleFirestoreError,
  OperationType,
  resolveGoogleRedirectOnStartup,
  signInWithGoogleAdaptive,
  testConnection,
} from './firebase';
import {
  createSingleFlightTokenRefresher,
  formatGoogleAuthError,
  resolveAuthAccountState,
  writeWithLegacySchemaFallback,
} from './utils/authFlow';
import { recordAuthLifecycleEvent } from './utils/authDiagnostics';
import type {
  ActiveVisitLock,
  AppUser,
  AuthMode,
  FieldChangeEntry,
  LanguageCode,
  RouteDraft,
  RoutePlan,
  SaleChangeLog,
  SaleEntry,
  SaleEntryDraft,
  Shop,
  ShopChangeLog,
  ShopDraft,
  ShopStatus,
  UserProfileRole,
  UserRole,
  VisitFlagReason,
  VisitRecord,
} from './types';
import { LANGUAGE_OPTIONS, TRANSLATIONS } from './i18n/translations';
import { BUSINESS_TRANSLATIONS } from './i18n/businessTranslations';
import { SAMPLE_USERS } from './data/sampleData';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { formatShopAddress } from './utils/geo';
import { downloadShopDirectoryCsv } from './utils/shopExport';
import { estimateDataUrlBytes, MAX_PHOTO_BYTES } from './utils/image';
import { generateClientId, isSafePhotoUrl, isShopPhotoRef, makeShopPhotoRef } from './utils/validation';
import {
  computeAssignedSalesmanUidsByShop,
  getIndiaDateString,
  getRouteAssignedSalesmanUids,
  isSalesmanAssignedToRoute,
  makeVisitId,
} from './utils/routes';
import { diffSaleChanges, diffShopChanges } from './utils/sales';
import {
  acquireSyncLock,
  clearSyncedForUserOnLogout,
  computeBackoffMs,
  enqueueOperation,
  getOperationsForUser,
  getReadyOperations,
  hasVersionConflict,
  LANG_KEY,
  LEGACY_LANG_KEY,
  loadLastSyncMs,
  loadOfflineOperations,
  loadStoredJson,
  makeIdempotencyKey,
  markAllFailedForRetry,
  markOperationRetryNow,
  PREVIEW_ACTIVE_VISITS_KEY,
  PREVIEW_ROUTES_KEY,
  PREVIEW_SALE_LOGS_KEY,
  PREVIEW_SALES_KEY,
  PREVIEW_SHOP_LOGS_KEY,
  PREVIEW_SHOPS_KEY,
  PREVIEW_USERS_KEY,
  PREVIEW_VISITS_KEY,
  recordLastSyncMs,
  releaseSyncLock,
  removeOperation,
  saveStoredJson,
  summarizeQueueForUser,
  updateOperationState,
  type QueuedOperation,
  type SaleUpsertPayload,
  type ShopUpsertPayload,
  type VisitActionPayload,
} from './utils/offlineQueue';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GoogleMapsNavButton } from './components/GoogleMapsNavButton';
import { LoginView } from './components/LoginView';
import { ShopDirectoryMap } from './components/ShopMap';
import { ShopFormModal } from './components/ShopFormModal';
import { TeamView } from './components/TeamView';
import { SettingsView } from './components/SettingsView';
import { RoutesAdminView } from './components/RoutesAdminView';
import { TodayRouteView } from './components/TodayRouteView';
import { SheetView } from './components/SheetView';
import { SaleEntryModal } from './components/SaleEntryModal';
import { ChangeLogModal, type ChangeLogItem } from './components/ChangeLogModal';
import type { VisitModalSubmitPayload } from './components/VisitActionModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { KaravaliFieldMark } from './components/KaravaliFieldLogo';
import { SyncStatusBar } from './components/SyncStatusBar';
import { fetchAllCursorPages, mergeRecordsById } from './utils/pagination';
import { normalizeAccountStatus } from './utils/teamManagement';
import {
  DEFAULT_ORGANIZATION_ID,
  isShopActiveForDisplay,
  normalizeOrganizationId,
} from './utils/organization';
import {
  classifyFirestoreError,
  diagnoseAdminProvisioning,
  type AdminProvisioningDiagnosis,
  type CollectionDiagnosticEntry,
} from './utils/firestoreDiagnostics';
import {
  bootstrapAuthenticatedUserApi,
  fetchServerCapabilitiesApi,
  forceRefreshFirebaseIdToken,
  provisionOrganizationUserApi,
  TrustedClientRequestError,
} from './utils/trustedApiClient';

const BusinessSuiteView = lazy(() => import('./components/business/BusinessSuiteView'));
const SalesmanDistributorView = lazy(() => import('./components/SalesmanDistributorView'));

type ActiveTab = 'today' | 'shops' | 'my_sales' | 'my_stock' | 'routes' | 'sheet' | 'business' | 'team' | 'settings';
type StatusFilter = 'all' | 'active' | 'inactive';
type MobileViewMode = 'list' | 'map';

function tsToMs(val: unknown): number {
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'number') return val;
  return Date.now();
}

function tsToOptionalIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof (val as Timestamp).toMillis === 'function') {
    const ms = (val as Timestamp).toMillis();
    return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
  }
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  if (typeof val === 'string') {
    const parsed = new Date(val);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  return undefined;
}

function docToShop(id: string, data: Record<string, unknown>): Shop {
  const rawStatus = data.status;
  const status: ShopStatus =
    rawStatus === 'active' ||
    rawStatus === 'inactive' ||
    rawStatus === 'approved' ||
    rawStatus === 'pending_approval' ||
    rawStatus === 'rejected'
      ? rawStatus
      : 'active';
  return {
    id,
    organizationId: normalizeOrganizationId(data.organizationId) ?? undefined,
    clientId: String(data.clientId || id),
    shopName: String(data.shopName || ''),
    ownerName: String(data.ownerName || ''),
    phone: String(data.phone || ''),
    floorUnit: String(data.floorUnit || ''),
    street: String(data.street || ''),
    area: String(data.area || ''),
    landmark: String(data.landmark || ''),
    town: String(data.town || ''),
    pinCode: String(data.pinCode || ''),
    lat: Number(data.lat || 0),
    lng: Number(data.lng || 0),
    gpsAccuracyM: Number(data.gpsAccuracyM || 0),
    addressStatus:
      data.addressStatus === 'resolved' || data.addressStatus === 'pending_geocode'
        ? data.addressStatus
        : 'manual',
    photoUrl: String(data.photoUrl || ''),
    status,
    createdByUid: String(data.createdByUid || ''),
    createdByName: String(data.createdByName || ''),
    createdByRole: data.createdByRole === 'admin' ? 'admin' : 'salesman',
    approvedByUid: String(data.approvedByUid || ''),
    rejectionReason: String(data.rejectionReason || ''),
    remarks: String(data.remarks || ''),
    assignedSalesmanUids: Array.isArray(data.assignedSalesmanUids)
      ? data.assignedSalesmanUids.map((u) => String(u))
      : [],
    routeId: typeof data.routeId === 'string' && data.routeId ? data.routeId : undefined,
    displayAddress:
      typeof data.displayAddress === 'string' && data.displayAddress ? data.displayAddress : undefined,
    state: typeof data.state === 'string' && data.state ? data.state : undefined,
    placeCategory:
      typeof data.placeCategory === 'string' && data.placeCategory ? data.placeCategory : undefined,
    mapFeatureId:
      typeof data.mapFeatureId === 'string' && data.mapFeatureId ? data.mapFeatureId : undefined,
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function nullableTsToMs(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return null;
}

function docToRoute(id: string, data: Record<string, unknown>): RoutePlan {
  return {
    id,
    organizationId: normalizeOrganizationId(data.organizationId) ?? undefined,
    name: String(data.name || ''),
    salesmanUid: String(data.salesmanUid || ''),
    salesmanUids: Array.isArray(data.salesmanUids)
      ? data.salesmanUids.map((x) => String(x)).filter(Boolean)
      : undefined,
    salesmanName: String(data.salesmanName || ''),
    shopIds: Array.isArray(data.shopIds) ? data.shopIds.map((x) => String(x)) : [],
    weekdays: Array.isArray(data.weekdays)
      ? data.weekdays.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
      : [],
    repeat:
      data.repeat === 'fortnightly' || data.repeat === 'monthly' ? data.repeat : 'weekly',
    startDate: String(data.startDate || getIndiaDateString()),
    createdByUid: String(data.createdByUid || ''),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function docToVisit(id: string, data: Record<string, unknown>): VisitRecord {
  return {
    id,
    organizationId: normalizeOrganizationId(data.organizationId) ?? undefined,
    routeId: String(data.routeId || ''),
    routeName: String(data.routeName || ''),
    routeDate: String(data.routeDate || ''),
    shopId: String(data.shopId || ''),
    shopName: String(data.shopName || ''),
    shopOwnerName: String(data.shopOwnerName || ''),
    shopArea: String(data.shopArea || ''),
    shopLat: Number(data.shopLat || 0),
    shopLng: Number(data.shopLng || 0),
    sequenceNumber: Number(data.sequenceNumber || 1),
    salesmanUid: String(data.salesmanUid || ''),
    salesmanName: String(data.salesmanName || ''),
    status:
      data.status === 'visited' || data.status === 'no_sale' || data.status === 'skipped'
        ? data.status
        : 'open',
    checkInAtMs: nullableTsToMs(data.checkInAt),
    checkInLat: typeof data.checkInLat === 'number' ? data.checkInLat : null,
    checkInLng: typeof data.checkInLng === 'number' ? data.checkInLng : null,
    checkInAccuracyM: typeof data.checkInAccuracyM === 'number' ? data.checkInAccuracyM : null,
    checkInDistanceM: typeof data.checkInDistanceM === 'number' ? data.checkInDistanceM : null,
    checkOutAtMs: nullableTsToMs(data.checkOutAt),
    checkOutLat: typeof data.checkOutLat === 'number' ? data.checkOutLat : null,
    checkOutLng: typeof data.checkOutLng === 'number' ? data.checkOutLng : null,
    checkOutAccuracyM: typeof data.checkOutAccuracyM === 'number' ? data.checkOutAccuracyM : null,
    checkOutDistanceM: typeof data.checkOutDistanceM === 'number' ? data.checkOutDistanceM : null,
    flagged: data.flagged === true,
    flagReasons: Array.isArray(data.flagReasons)
      ? (data.flagReasons.map((r) => String(r)) as VisitFlagReason[])
      : [],
    flagReasonText: String(data.flagReasonText || ''),
    skipReason: String(data.skipReason || ''),
    noSaleReason: String(data.noSaleReason || ''),
    remark: String(data.remark || ''),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function docToActiveVisit(data: Record<string, unknown>): ActiveVisitLock {
  return {
    salesmanUid: String(data.salesmanUid || ''),
    visitId: String(data.visitId || ''),
    routeId: String(data.routeId || ''),
    shopId: String(data.shopId || ''),
    shopName: String(data.shopName || ''),
    startedAtMs: tsToMs(data.startedAt),
  };
}

function docToSaleEntry(id: string, data: Record<string, unknown>): SaleEntry {
  return {
    id,
    organizationId: normalizeOrganizationId(data.organizationId) ?? undefined,
    visitId: String(data.visitId || id),
    routeId: String(data.routeId || ''),
    routeName: String(data.routeName || ''),
    routeDate: String(data.routeDate || ''),
    shopId: String(data.shopId || ''),
    shopName: String(data.shopName || ''),
    shopArea: String(data.shopArea || ''),
    salesmanUid: String(data.salesmanUid || ''),
    salesmanName: String(data.salesmanName || ''),
    product: String(data.product || ''),
    quantity: Number(data.quantity || 0),
    saleAmount: Number(data.saleAmount || 0),
    cashAmount: Number(data.cashAmount || 0),
    upiAmount: Number(data.upiAmount || 0),
    balanceAmount: Number(data.balanceAmount || 0),
    remark: String(data.remark || ''),
    extraRemark: String(data.extraRemark || ''),
    createdAtMs: tsToMs(data.createdAt),
    updatedAtMs: tsToMs(data.updatedAt),
  };
}

function parseFieldChanges(raw: unknown): FieldChangeEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const obj = item as Record<string, unknown>;
      return {
        field: String(obj.field || ''),
        oldValue: String(obj.oldValue || ''),
        newValue: String(obj.newValue || ''),
      };
    })
    .filter((x): x is FieldChangeEntry => x !== null);
}

function KaravaliFieldApp() {
  const isOnline = useOnlineStatus();

  const [lang, setLang] = useState<LanguageCode>(() => {
    const saved = loadStoredJson<string>(LANG_KEY, loadStoredJson<string>(LEGACY_LANG_KEY, 'en'));
    return saved === 'kn' || saved === 'hi' ? saved : 'en';
  });
  const t = TRANSLATIONS[lang];

  const [authReady, setAuthReady] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [currentUser, setCurrentUser] = useState<AppUser | null>(null);
  const [authenticatedFirebaseUser, setAuthenticatedFirebaseUser] = useState<{
    uid: string;
    email: string;
    displayName: string;
  } | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileLoadError, setProfileLoadError] = useState<{
    code: string;
    message: string;
    recoveryHint: string;
    missingProfile?: boolean;
  } | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [shops, setShops] = useState<Shop[]>([]);
  const [pendingInvoiceTarget, setPendingInvoiceTarget] = useState<{
    shop: Shop;
    route: RoutePlan | null;
  } | null>(null);
  const [routes, setRoutes] = useState<RoutePlan[]>([]);
  const [visits, setVisits] = useState<VisitRecord[]>([]);
  const [sales, setSales] = useState<SaleEntry[]>([]);
  const [shopLogs, setShopLogs] = useState<ShopChangeLog[]>([]);
  const [saleLogs, setSaleLogs] = useState<SaleChangeLog[]>([]);
  const [activeVisitLock, setActiveVisitLock] = useState<ActiveVisitLock | null>(null);
  const [photoDataMap, setPhotoDataMap] = useState<Record<string, string>>({});
  const requestedPhotoIdsRef = useRef<Set<string>>(new Set());
  const [checkingApproval, setCheckingApproval] = useState(false);
  const [teamUsers, setTeamUsers] = useState<AppUser[]>([]);
  const [offlineOps, setOfflineOps] = useState<QueuedOperation[]>(() => loadOfflineOperations());
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [lastSyncMs, setLastSyncMs] = useState<number | null>(() => loadLastSyncMs());
  const syncHolderIdRef = useRef<string>(generateClientId('tab'));
  const inFlightActionRef = useRef<Set<string>>(new Set());
  const [loadingShops, setLoadingShops] = useState(false);
  const [paginatedVisits, setPaginatedVisits] = useState<VisitRecord[]>([]);
  const [paginatedSales, setPaginatedSales] = useState<SaleEntry[]>([]);
  const [sheetLoading, setSheetLoading] = useState(false);
  const [sheetLoadError, setSheetLoadError] = useState<string | null>(null);
  const [sheetTruncated, setSheetTruncated] = useState(false);
  const [sheetReloadToken, setSheetReloadToken] = useState(0);
  const checkingDisabledRef = useRef(false);
  const explicitSignOutInFlightRef = useRef<string | null>(null);

  const [activeTab, setActiveTab] = useState<ActiveTab>('shops');
  const [mobileView, setMobileView] = useState<MobileViewMode>('list');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedShopId, setSelectedShopId] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingShop, setEditingShop] = useState<Shop | null>(null);
  const [saleModalState, setSaleModalState] = useState<{
    visit: VisitRecord;
    existingSale: SaleEntry | null;
  } | null>(null);
  const [historyModalState, setHistoryModalState] = useState<{
    heading: string;
    subtitle: string;
    items: ChangeLogItem[];
    loading: boolean;
  } | null>(null);
  const [provisioningDiagnosis, setProvisioningDiagnosis] =
    useState<AdminProvisioningDiagnosis | null>(null);
  const [collectionDiagnosticsMap, setCollectionDiagnosticsMap] = useState<
    Record<string, CollectionDiagnosticEntry>
  >({});
  const [firestoreBannerError, setFirestoreBannerError] = useState<{
    code: string;
    message: string;
    recoveryHint: string;
  } | null>(null);
  const [teamProvisioningNotice, setTeamProvisioningNotice] = useState<string | null>(null);
  const [serverAdminProvisioningEnabled, setServerAdminProvisioningEnabled] = useState(false);
  const [subscriptionRetryNonce, setSubscriptionRetryNonce] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void fetchServerCapabilitiesApi().then((caps) => {
      if (active && caps) {
        setServerAdminProvisioningEnabled(caps.adminProvisioningEnabled);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const activeOrganizationId = useMemo(
    () => normalizeOrganizationId(currentUser?.organizationId) ?? DEFAULT_ORGANIZATION_ID,
    [currentUser?.organizationId],
  );

  const updateCollectionDiagnostic = useCallback(
    (collectionPath: string, entry: CollectionDiagnosticEntry) => {
      setCollectionDiagnosticsMap((prev) => ({
        ...prev,
        [collectionPath]: entry,
      }));
    },
    [],
  );

  const collectionDiagnosticsList = useMemo<CollectionDiagnosticEntry[]>(() => {
    const orderedKeys = ['shops', 'routes', 'visits', 'saleEntries', 'users'];
    if (authMode === 'preview') {
      const now = Date.now();
      return [
        {
          collectionPath: 'shops',
          queryScope: `localStorage (${PREVIEW_SHOPS_KEY})`,
          state: 'preview_local',
          docCount: shops.length,
          dataSource: 'local',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: now,
        },
        {
          collectionPath: 'routes',
          queryScope: `localStorage (${PREVIEW_ROUTES_KEY})`,
          state: 'preview_local',
          docCount: routes.length,
          dataSource: 'local',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: now,
        },
        {
          collectionPath: 'visits',
          queryScope: `localStorage (${PREVIEW_VISITS_KEY})`,
          state: 'preview_local',
          docCount: visits.length,
          dataSource: 'local',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: now,
        },
        {
          collectionPath: 'saleEntries',
          queryScope: `localStorage (${PREVIEW_SALES_KEY})`,
          state: 'preview_local',
          docCount: sales.length,
          dataSource: 'local',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: now,
        },
        {
          collectionPath: 'users',
          queryScope: `localStorage (${PREVIEW_USERS_KEY})`,
          state: 'preview_local',
          docCount: teamUsers.length,
          dataSource: 'local',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: now,
        },
      ];
    }
    return orderedKeys
      .map((key) => collectionDiagnosticsMap[key])
      .filter((entry): entry is CollectionDiagnosticEntry => Boolean(entry));
  }, [authMode, collectionDiagnosticsMap, shops.length, routes.length, visits.length, sales.length, teamUsers.length]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3500);
  }, []);

  const handleChangeLang = useCallback((next: LanguageCode) => {
    setLang(next);
    saveStoredJson(LANG_KEY, next);
  }, []);

  useEffect(() => {
    void testConnection();
  }, []);

  // Clear all protected in-memory state when a user is inactive/disabled, signed out, or switching accounts
  const clearProtectedState = useCallback(() => {
    setShops([]);
    setRoutes([]);
    setVisits([]);
    setSales([]);
    setPaginatedVisits([]);
    setPaginatedSales([]);
    setShopLogs([]);
    setSaleLogs([]);
    setActiveVisitLock(null);
    setPhotoDataMap({});
    requestedPhotoIdsRef.current.clear();
    setTeamUsers([]);
    setSelectedShopId(null);
    setSheetLoadError(null);
    setSheetTruncated(false);
    setSheetLoading(false);
    setCollectionDiagnosticsMap({});
    setFirestoreBannerError(null);
    setTeamProvisioningNotice(null);
  }, []);

  // Authoritative Firebase Auth + Server/Client Bootstrap + Custom Claim + users/{uid} + admins/{uid} profile loader
  const loadAuthoritativeFirebaseUser = useCallback(
    async (fbUser: FirebaseUser, forceRefreshToken: boolean) => {
      const tokenResult = await fbUser.getIdTokenResult(forceRefreshToken);
      const tokenClaimRole =
        typeof tokenResult.claims?.role === 'string' ? tokenResult.claims.role : null;
      const tokenClaimOrgId =
        typeof tokenResult.claims?.organizationId === 'string'
          ? tokenResult.claims.organizationId
          : null;

      const isBootstrappedAdmin =
        Boolean(BOOTSTRAP_ADMIN_EMAIL) &&
        fbUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
        fbUser.emailVerified;

      // Best-effort server-side idempotent bootstrap when user-bootstrap backend is active.
      // Falls back seamlessly to rules-safe Firestore registration when backend returns 503/404 or offline.
      try {
        await bootstrapAuthenticatedUserApi();
      } catch (bootstrapErr) {
        const isIgnorableUnavailable =
          bootstrapErr instanceof TrustedClientRequestError &&
          (bootstrapErr.status === 503 ||
            bootstrapErr.status === 404 ||
            bootstrapErr.status === 0 ||
            bootstrapErr.code === 'USER_BOOTSTRAP_UNAVAILABLE' ||
            bootstrapErr.code === 'ADMIN_PROVISIONING_UNAVAILABLE' ||
            bootstrapErr.code === 'TRUSTED_POSTING_UNAVAILABLE');
        if (!isIgnorableUnavailable) {
          console.warn(
            'Server auth bootstrap skipped, falling back to Firestore profile bootstrap:',
            bootstrapErr instanceof Error ? bootstrapErr.message : String(bootstrapErr),
          );
        }
      }

      const userRef = doc(db, 'users', fbUser.uid);
      let displayName = fbUser.displayName || fbUser.email?.split('@')[0] || 'User';
      let phone = '';
      let createdAtIso: string | undefined;
      let userDocData: { role?: string; active?: boolean; organizationId?: string } | null = null;

      const userSnap = await getDoc(userRef);
      let resolvedAccountStatus: AppUser['accountStatus'] = isBootstrappedAdmin
        ? 'active'
        : 'pending_approval';
      let resolvedRejectionReason = '';
      if (userSnap.exists()) {
        const data = userSnap.data() as Record<string, unknown>;
        displayName = String(data.displayName || displayName);
        phone = String(data.phone || '');
        createdAtIso = tsToOptionalIso(data.createdAt);
        const existingOrgId = normalizeOrganizationId(data.organizationId);
        const existingRole: UserProfileRole =
          data.role === 'admin'
            ? 'admin'
            : data.role === 'salesman'
              ? 'salesman'
              : 'pending';
        resolvedAccountStatus = normalizeAccountStatus(
          data.accountStatus,
          data.active === true,
          existingRole,
        );
        resolvedRejectionReason = typeof data.rejectionReason === 'string' ? data.rejectionReason : '';
        if (
          isBootstrappedAdmin &&
          (data.role !== 'admin' || data.active !== true || !existingOrgId)
        ) {
          await writeWithLegacySchemaFallback(
            () =>
              updateDoc(userRef, {
                role: 'admin',
                active: true,
                accountStatus: 'active',
                organizationId: existingOrgId ?? DEFAULT_ORGANIZATION_ID,
                updatedAt: serverTimestamp(),
              }),
            () =>
              updateDoc(userRef, {
                role: 'admin',
                active: true,
                organizationId: existingOrgId ?? DEFAULT_ORGANIZATION_ID,
                updatedAt: serverTimestamp(),
              }),
          );
          resolvedAccountStatus = 'active';
          userDocData = {
            role: 'admin',
            active: true,
            organizationId: existingOrgId ?? DEFAULT_ORGANIZATION_ID,
          };
        } else {
          userDocData = {
            role: existingRole,
            active:
              existingRole !== 'pending' &&
              data.active === true &&
              resolvedAccountStatus === 'active',
            organizationId: existingOrgId ?? undefined,
          };
        }
      } else {
        const initialOrgId = normalizeOrganizationId(tokenClaimOrgId) ?? DEFAULT_ORGANIZATION_ID;
        const primaryInitialRole: UserProfileRole = isBootstrappedAdmin ? 'admin' : 'pending';
        const legacyInitialRole: UserRole = isBootstrappedAdmin ? 'admin' : 'salesman';
        let writtenRole: UserProfileRole = primaryInitialRole;
        resolvedAccountStatus = isBootstrappedAdmin ? 'active' : 'pending_approval';
        const safeDisplayName = (displayName.trim() || 'User').slice(0, 100);
        const authProvider = fbUser.providerData?.[0]?.providerId || 'google.com';

        // Try Phase 5.12.1 unassigned pending profile schema first; automatically fall back
        // to strict Phase 5.10 minimal schema if live Firestore Rules do not yet allow
        // `role: 'pending'`, `accountStatus`, or `authProvider`.
        await writeWithLegacySchemaFallback(
          () =>
            setDoc(userRef, {
              uid: fbUser.uid,
              email: fbUser.email || '',
              displayName: safeDisplayName,
              phone: '',
              role: primaryInitialRole,
              active: isBootstrappedAdmin,
              accountStatus: resolvedAccountStatus,
              organizationId: initialOrgId,
              authProvider,
              lastLoginAt: serverTimestamp(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }),
          async () => {
            writtenRole = legacyInitialRole;
            await setDoc(userRef, {
              uid: fbUser.uid,
              email: fbUser.email || '',
              displayName: safeDisplayName,
              phone: '',
              role: legacyInitialRole,
              active: isBootstrappedAdmin,
              organizationId: initialOrgId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          },
        );
        createdAtIso = new Date().toISOString();
        userDocData = {
          role: writtenRole,
          active: isBootstrappedAdmin,
          organizationId: initialOrgId,
        };
      }

      const shouldCheckAdminDoc =
        isBootstrappedAdmin ||
        tokenClaimRole === 'admin' ||
        userDocData?.role === 'admin';

      let adminDocData: { uid?: string; active?: boolean; organizationId?: string } | null = null;
      if (shouldCheckAdminDoc) {
        const adminDocRef = doc(db, 'admins', fbUser.uid);
        try {
          const adminSnap = await getDoc(adminDocRef);
          if (adminSnap.exists()) {
            const aData = adminSnap.data() as Record<string, unknown>;
            const aOrgId = normalizeOrganizationId(aData.organizationId);
            if (isBootstrappedAdmin && (!aOrgId || aData.active === false)) {
              await setDoc(
                adminDocRef,
                {
                  uid: fbUser.uid,
                  email: fbUser.email || BOOTSTRAP_ADMIN_EMAIL,
                  organizationId: aOrgId ?? userDocData?.organizationId ?? DEFAULT_ORGANIZATION_ID,
                  active: true,
                  grantedAt: serverTimestamp(),
                },
                { merge: true },
              );
              adminDocData = {
                uid: fbUser.uid,
                active: true,
                organizationId: aOrgId ?? userDocData?.organizationId ?? DEFAULT_ORGANIZATION_ID,
              };
            } else {
              adminDocData = {
                uid: String(aData.uid || fbUser.uid),
                active: aData.active !== false,
                organizationId: aOrgId ?? undefined,
              };
            }
          } else if (isBootstrappedAdmin) {
            const orgId = userDocData?.organizationId ?? DEFAULT_ORGANIZATION_ID;
            await setDoc(adminDocRef, {
              uid: fbUser.uid,
              email: fbUser.email || BOOTSTRAP_ADMIN_EMAIL,
              organizationId: orgId,
              active: true,
              grantedAt: serverTimestamp(),
            });
            adminDocData = {
              uid: fbUser.uid,
              active: true,
              organizationId: orgId,
            };
          }
        } catch {
          // Non-admin or unprovisioned user may receive permission-denied reading admins/{uid}
          adminDocData = null;
        }
      }

      const diagnosis = diagnoseAdminProvisioning({
        uid: fbUser.uid,
        email: fbUser.email,
        emailVerified: fbUser.emailVerified,
        tokenClaimRole,
        tokenClaimOrgId,
        userDoc: userDocData,
        adminDoc: adminDocData,
        bootstrapAdminEmail: BOOTSTRAP_ADMIN_EMAIL,
      });

      setProvisioningDiagnosis(diagnosis);
      setFirestoreBannerError(null);
      setProfileLoadError(null);
      setAuthError(null);

      const resolvedRole: UserProfileRole =
        diagnosis.resolvedRole === 'admin'
          ? 'admin'
          : diagnosis.resolvedRole === 'salesman'
            ? 'salesman'
            : userDocData?.role === 'admin'
              ? 'admin'
              : userDocData?.role === 'salesman'
                ? 'salesman'
                : 'pending';
      const resolvedActive =
        diagnosis.resolvedRole === 'admin'
          ? true
          : diagnosis.resolvedRole === 'salesman' &&
            userDocData?.active === true &&
            resolvedAccountStatus === 'active';

      setCurrentUser({
        uid: fbUser.uid,
        email: fbUser.email || '',
        displayName,
        phone,
        role: resolvedRole,
        active: resolvedActive,
        accountStatus: resolvedRole === 'admin' ? 'active' : resolvedAccountStatus,
        rejectionReason: resolvedRejectionReason || undefined,
        organizationId: diagnosis.organizationId ?? DEFAULT_ORGANIZATION_ID,
        createdAt: createdAtIso,
      });
      setAuthMode('firebase');
      return diagnosis;
    },
    [],
  );

  // Auth readiness gate for Firebase:
  // Resolves getRedirectResult(auth) on startup BEFORE releasing the unauthenticated login gate,
  // preserves authenticated Firebase sessions across profile-load errors (NEVER bounces to login),
  // and clears all previous user state cleanly on sign-out or account switch.
  useEffect(() => {
    let active = true;
    let redirectSettled = false;
    let authStateSettled = false;
    let latestAuthUser: FirebaseUser | null = null;
    let loadedUid: string | null = null;

    const loadUserSafely = async (fbUser: FirebaseUser) => {
      if (loadedUid === fbUser.uid) return;
      const isSwitchingAccount = loadedUid !== null && loadedUid !== fbUser.uid;
      loadedUid = fbUser.uid;

      recordAuthLifecycleEvent({
        event: 'profile_load_started',
        uid: fbUser.uid,
        hasCurrentUser: true,
        detail: { isSwitchingAccount },
      });

      if (active) {
        if (isSwitchingAccount) {
          setCurrentUser(null);
          setProvisioningDiagnosis(null);
          clearProtectedState();
        }
        setAuthenticatedFirebaseUser({
          uid: fbUser.uid,
          email: fbUser.email || '',
          displayName: fbUser.displayName || fbUser.email?.split('@')[0] || 'User',
        });
        setProfileLoading(true);
        setProfileLoadError(null);
      }

      try {
        const diagnosis = await loadAuthoritativeFirebaseUser(fbUser, false);
        recordAuthLifecycleEvent({
          event: 'profile_load_ok',
          uid: fbUser.uid,
          hasCurrentUser: true,
          detail: {
            resolvedRole: diagnosis.resolvedRole,
            active: diagnosis.userProfileActive,
            issueCount: diagnosis.issues.length,
          },
        });
        recordAuthLifecycleEvent({
          event: 'role_resolved',
          uid: fbUser.uid,
          hasCurrentUser: true,
          detail: {
            role: diagnosis.resolvedRole,
            isFullyProvisionedAdmin: diagnosis.isFullyProvisionedAdmin,
          },
        });
      } catch (error) {
        loadedUid = null;
        if (!active) return;
        const classified = classifyFirestoreError(error, {
          expectedProjectId: firebaseConfig.projectId,
          actualProjectId: auth.app.options.projectId,
          isOffline: !navigator.onLine,
        });
        recordAuthLifecycleEvent({
          event: 'profile_load_failed',
          uid: fbUser.uid,
          hasCurrentUser: true,
          detail: {
            code: classified.code,
            state: classified.state,
            remainedAuthenticated: true,
          },
        });
        console.error('Firebase user profile load error:', classified.code, classified.message);
        // Keep the user signed into Firebase Auth and show a dedicated recoverable error state
        // with Retry + Sign Out instead of bouncing them back to the landing page.
        setCurrentUser(null);
        setProvisioningDiagnosis(null);
        setAuthMode('firebase');
        setProfileLoadError({
          code: classified.code,
          message: classified.message,
          recoveryHint: classified.recoveryHint,
          missingProfile: classified.code === 'PERMISSION_DENIED',
        });
      } finally {
        if (active) {
          setProfileLoading(false);
          setSigningIn(false);
        }
      }
    };

    const tryReleaseGate = () => {
      if (active && redirectSettled && authStateSettled) {
        setAuthReady(true);
      }
    };

    void (async () => {
      const redirectOutcome = await resolveGoogleRedirectOnStartup();
      if (!active) return;

      if (redirectOutcome.errorMessage) {
        setAuthError(redirectOutcome.errorMessage);
        setSigningIn(false);
      } else if (redirectOutcome.user) {
        latestAuthUser = redirectOutcome.user;
        await loadUserSafely(redirectOutcome.user);
      } else if (latestAuthUser) {
        await loadUserSafely(latestAuthUser);
      }

      redirectSettled = true;
      tryReleaseGate();
    })();

    const unsubscribeAuth = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (!active) return;
      const hadPreviousUser = latestAuthUser !== null;
      latestAuthUser = fbUser;
      if (fbUser) {
        explicitSignOutInFlightRef.current = null;
        recordAuthLifecycleEvent({
          event: 'auth_state_changed',
          uid: fbUser.uid,
          hasCurrentUser: true,
          detail: { transition: hadPreviousUser ? 'user_changed_or_restored' : 'signed_in' },
        });
        await loadUserSafely(fbUser);
      } else {
        const signOutSource = explicitSignOutInFlightRef.current;
        explicitSignOutInFlightRef.current = null;
        recordAuthLifecycleEvent({
          event: 'auth_state_changed',
          uid: null,
          hasCurrentUser: false,
          detail: {
            source: signOutSource
              ? `explicit:${signOutSource}`
              : hadPreviousUser
                ? 'unexpected_null_auth_state'
                : 'initial_signed_out',
          },
        });
        loadedUid = null;
        setAuthenticatedFirebaseUser(null);
        setProfileLoading(false);
        setProfileLoadError(null);
        setProvisioningDiagnosis(null);
        setAuthMode((prev) => {
          if (prev === 'firebase') {
            setCurrentUser(null);
            clearProtectedState();
            return null;
          }
          return prev;
        });
      }
      authStateSettled = true;
      tryReleaseGate();
    });

    const unsubscribeToken = onIdTokenChanged(auth, (fbUser: FirebaseUser | null) => {
      if (!active) return;
      recordAuthLifecycleEvent({
        event: 'id_token_changed',
        uid: fbUser?.uid ?? null,
        hasCurrentUser: Boolean(fbUser),
        detail: { hasUser: Boolean(fbUser) },
      });
    });

    return () => {
      active = false;
      unsubscribeAuth();
      unsubscribeToken();
    };
  }, [loadAuthoritativeFirebaseUser, clearProtectedState]);

  // Mobile / iPhone Safari foreground resilience:
  // When returning from background or bfcache restore (`pageshow`), silently check ID token
  // expiry and refresh if expiring within 5 minutes using a per-UID single-flight refresher
  // with a 15-second cooldown and active-UID guard (prevents rapid loops & account-switch races).
  // NEVER calls signOut or clears UI on error.
  useEffect(() => {
    if (authMode !== 'firebase') return;
    const resumeRefresher = createSingleFlightTokenRefresher<boolean>({ minCooldownMs: 15_000 });

    const handleResumeCheck = async (source: 'visibilitychange' | 'pageshow') => {
      const fbUser = auth.currentUser;
      const targetUid = fbUser?.uid ?? null;
      recordAuthLifecycleEvent({
        event: source === 'pageshow' ? 'pageshow_resume' : 'visibility_resume',
        uid: targetUid,
        hasCurrentUser: Boolean(fbUser),
        detail: {
          visibilityState: typeof document !== 'undefined' ? document.visibilityState : 'unknown',
          online: typeof navigator !== 'undefined' ? navigator.onLine : true,
        },
      });
      if (!fbUser || !targetUid || (typeof navigator !== 'undefined' && !navigator.onLine)) return;

      try {
        const outcome = await resumeRefresher.run({
          uid: targetUid,
          getActiveUid: () => auth.currentUser?.uid ?? null,
          respectCooldown: true,
          refreshFn: async () => {
            const tokenRes = await fbUser.getIdTokenResult();
            if (auth.currentUser?.uid !== targetUid) return false;
            const expMs = Date.parse(tokenRes.expirationTime);
            const remainingMs = Number.isFinite(expMs) ? expMs - Date.now() : 0;
            if (remainingMs < 5 * 60_000) {
              recordAuthLifecycleEvent({
                event: 'token_refresh_started',
                uid: targetUid,
                hasCurrentUser: true,
                detail: { trigger: source, remainingSec: Math.round(remainingMs / 1000) },
              });
              await fbUser.getIdToken(true);
              if (auth.currentUser?.uid !== targetUid) return false;
              recordAuthLifecycleEvent({
                event: 'token_refresh_ok',
                uid: targetUid,
                hasCurrentUser: true,
                detail: { trigger: source },
              });
              return true;
            }
            return false;
          },
        });
        if (outcome.status === 'stale_uid_cancelled') {
          recordAuthLifecycleEvent({
            event: 'token_refresh_failed',
            uid: targetUid,
            hasCurrentUser: Boolean(auth.currentUser),
            detail: { trigger: source, reason: 'stale_uid_cancelled_on_account_switch' },
          });
        }
      } catch (err) {
        recordAuthLifecycleEvent({
          event: 'token_refresh_failed',
          uid: targetUid,
          hasCurrentUser: Boolean(auth.currentUser),
          detail: {
            trigger: source,
            reason: err instanceof Error ? err.message : 'resume_refresh_failed',
            remainedAuthenticated: true,
          },
        });
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void handleResumeCheck('visibilitychange');
      }
    };
    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        void handleResumeCheck('pageshow');
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      resumeRefresher.clearForUid();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [authMode]);

  // Reactive (error-driven, non-polling) check when a protected listener emits permission-denied
  const verifyActiveOnPermissionDenied = useCallback(
    async (
      error: unknown,
      operationType: OperationType,
      path: string,
      queryScope?: string,
    ) => {
      const classified = classifyFirestoreError(error, {
        expectedProjectId: firebaseConfig.projectId,
        actualProjectId: auth.app.options.projectId,
        isOffline: !isOnline,
      });

      const baseCollection = path.split('/')[0] || path;
      if (['shops', 'routes', 'visits', 'saleEntries', 'users'].includes(baseCollection)) {
        updateCollectionDiagnostic(baseCollection, {
          collectionPath: baseCollection,
          queryScope: queryScope || baseCollection,
          state: classified.state,
          docCount: 0,
          dataSource: 'none',
          errorCode: classified.code,
          errorMessage: classified.message,
          recoveryHint: classified.recoveryHint,
          lastSyncMs: Date.now(),
        });
      }

      setFirestoreBannerError({
        code: classified.code,
        message: `${baseCollection}: ${classified.message}`,
        recoveryHint: classified.recoveryHint,
      });

      const code =
        error && typeof error === 'object' && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (
        code === 'permission-denied' &&
        authMode === 'firebase' &&
        currentUser &&
        currentUser.role !== 'admin' &&
        !checkingDisabledRef.current
      ) {
        checkingDisabledRef.current = true;
        try {
          const snap = await getDoc(doc(db, 'users', currentUser.uid));
          if (snap.exists() && snap.data().active !== true && snap.data().role !== 'admin') {
            clearProtectedState();
            setCurrentUser((prev) => (prev ? { ...prev, active: false } : prev));
            return;
          }
        } catch {
          // fall through to normal error reporting
        } finally {
          checkingDisabledRef.current = false;
        }
      }
      handleFirestoreError(error, operationType, path);
    },
    [authMode, currentUser, isOnline, clearProtectedState, updateCollectionDiagnostic],
  );

  // Live Firestore subscriptions when signed in with Firebase and provisioned
  useEffect(() => {
    if (!authReady || authMode !== 'firebase' || !currentUser) return;
    if (!currentUser.active && currentUser.role !== 'admin') {
      clearProtectedState();
      setLoadingShops(false);
      return;
    }
    if (
      provisioningDiagnosis &&
      provisioningDiagnosis.resolvedRole === 'unprovisioned'
    ) {
      clearProtectedState();
      setLoadingShops(false);
      return;
    }

    setLoadingShops(true);
    setFirestoreBannerError(null);
    const unsubs: (() => void)[] = [];
    const orgId = activeOrganizationId;

    const markLoading = (collectionPath: string, queryScope: string) => {
      updateCollectionDiagnostic(collectionPath, {
        collectionPath,
        queryScope,
        state: 'loading',
        docCount: 0,
        dataSource: 'none',
        errorCode: null,
        errorMessage: null,
        recoveryHint: null,
        lastSyncMs: null,
      });
    };

    if (currentUser.role === 'admin') {
      const shopsScope = `organizationId == ${orgId} (all org shops)`;
      markLoading('shops', shopsScope);
      const shopsQuery = query(
        collection(db, 'shops'),
        where('organizationId', '==', orgId),
        limit(200),
      );
      unsubs.push(
        onSnapshot(
          shopsQuery,
          (snap) => {
            const list = snap.docs
              .map((d) => docToShop(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
            setShops(list);
            setLoadingShops(false);
            updateCollectionDiagnostic('shops', {
              collectionPath: 'shops',
              queryScope: shopsScope,
              state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
              docCount: list.length,
              dataSource: snap.metadata.fromCache ? 'cache' : 'server',
              errorCode: null,
              errorMessage: null,
              recoveryHint: null,
              lastSyncMs: Date.now(),
            });
          },
          (error) => {
            setLoadingShops(false);
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'shops', shopsScope);
          },
        ),
      );
    } else {
      // Salesman reads only own org shops created by self AND shops on currently assigned routes
      const salesmanShopsScope = `organizationId == ${orgId} & (createdByUid == self || assignedSalesmanUids contains self)`;
      markLoading('shops', salesmanShopsScope);
      let ownShops: Shop[] = [];
      let assignedShops: Shop[] = [];
      let ownFromCache = true;
      let assignedFromCache = true;
      const emitMerged = () => {
        const merged = new Map<string, Shop>();
        for (const s of ownShops) merged.set(s.id, s);
        for (const s of assignedShops) merged.set(s.id, s);
        const list = Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
        setShops(list);
        setLoadingShops(false);
        updateCollectionDiagnostic('shops', {
          collectionPath: 'shops',
          queryScope: salesmanShopsScope,
          state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
          docCount: list.length,
          dataSource: !ownFromCache || !assignedFromCache ? 'server' : 'cache',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: Date.now(),
        });
      };

      const ownQuery = query(
        collection(db, 'shops'),
        where('organizationId', '==', orgId),
        where('createdByUid', '==', currentUser.uid),
        limit(200),
      );
      const assignedQuery = query(
        collection(db, 'shops'),
        where('organizationId', '==', orgId),
        where('assignedSalesmanUids', 'array-contains', currentUser.uid),
        limit(200),
      );

      unsubs.push(
        onSnapshot(
          ownQuery,
          (snap) => {
            ownFromCache = snap.metadata.fromCache;
            ownShops = snap.docs.map((d) => docToShop(d.id, d.data() as Record<string, unknown>));
            emitMerged();
          },
          (error) => {
            setLoadingShops(false);
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'shops', salesmanShopsScope);
          },
        ),
      );
      unsubs.push(
        onSnapshot(
          assignedQuery,
          (snap) => {
            assignedFromCache = snap.metadata.fromCache;
            assignedShops = snap.docs.map((d) => docToShop(d.id, d.data() as Record<string, unknown>));
            emitMerged();
          },
          (error) => {
            setLoadingShops(false);
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'shops', salesmanShopsScope);
          },
        ),
      );
    }

    // Routes subscription (supports single-salesman and multi-salesman shared routes)
    if (currentUser.role === 'admin') {
      const routesScope = `organizationId == ${orgId} (all org routes)`;
      markLoading('routes', routesScope);
      const routesQuery = query(
        collection(db, 'routes'),
        where('organizationId', '==', orgId),
        limit(100),
      );
      unsubs.push(
        onSnapshot(
          routesQuery,
          (snap) => {
            const list = snap.docs
              .map((d) => docToRoute(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => a.name.localeCompare(b.name));
            setRoutes(list);
            updateCollectionDiagnostic('routes', {
              collectionPath: 'routes',
              queryScope: routesScope,
              state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
              docCount: list.length,
              dataSource: snap.metadata.fromCache ? 'cache' : 'server',
              errorCode: null,
              errorMessage: null,
              recoveryHint: null,
              lastSyncMs: Date.now(),
            });
          },
          (error) => {
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'routes', routesScope);
          },
        ),
      );
    } else {
      const routesScope = `organizationId == ${orgId} & (salesmanUid == self || salesmanUids contains self)`;
      markLoading('routes', routesScope);
      let primaryRoutes: RoutePlan[] = [];
      let sharedRoutes: RoutePlan[] = [];
      let primaryFromCache = false;
      let sharedFromCache = false;

      const emitMergedRoutes = () => {
        const merged = new Map<string, RoutePlan>();
        for (const r of primaryRoutes) merged.set(r.id, r);
        for (const r of sharedRoutes) merged.set(r.id, r);
        const list = Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name));
        setRoutes(list);
        updateCollectionDiagnostic('routes', {
          collectionPath: 'routes',
          queryScope: routesScope,
          state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
          docCount: list.length,
          dataSource: primaryFromCache && sharedFromCache ? 'cache' : 'server',
          errorCode: null,
          errorMessage: null,
          recoveryHint: null,
          lastSyncMs: Date.now(),
        });
      };

      const primaryRoutesQuery = query(
        collection(db, 'routes'),
        where('organizationId', '==', orgId),
        where('salesmanUid', '==', currentUser.uid),
        limit(50),
      );
      const sharedRoutesQuery = query(
        collection(db, 'routes'),
        where('organizationId', '==', orgId),
        where('salesmanUids', 'array-contains', currentUser.uid),
        limit(50),
      );

      unsubs.push(
        onSnapshot(
          primaryRoutesQuery,
          (snap) => {
            primaryFromCache = snap.metadata.fromCache;
            primaryRoutes = snap.docs.map((d) => docToRoute(d.id, d.data() as Record<string, unknown>));
            emitMergedRoutes();
          },
          (error) => {
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'routes', routesScope);
          },
        ),
      );
      unsubs.push(
        onSnapshot(
          sharedRoutesQuery,
          (snap) => {
            sharedFromCache = snap.metadata.fromCache;
            sharedRoutes = snap.docs.map((d) => docToRoute(d.id, d.data() as Record<string, unknown>));
            emitMergedRoutes();
          },
          (error) => {
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'routes', routesScope);
          },
        ),
      );
    }

    // Visits subscription
    const visitsScope =
      currentUser.role === 'admin'
        ? `organizationId == ${orgId} (all org visits)`
        : `organizationId == ${orgId} & salesmanUid == self`;
    markLoading('visits', visitsScope);
    const visitsQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'visits'), where('organizationId', '==', orgId), limit(300))
        : query(
            collection(db, 'visits'),
            where('organizationId', '==', orgId),
            where('salesmanUid', '==', currentUser.uid),
            limit(200),
          );
    unsubs.push(
      onSnapshot(
        visitsQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => docToVisit(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          setVisits(list);
          updateCollectionDiagnostic('visits', {
            collectionPath: 'visits',
            queryScope: visitsScope,
            state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
            docCount: list.length,
            dataSource: snap.metadata.fromCache ? 'cache' : 'server',
            errorCode: null,
            errorMessage: null,
            recoveryHint: null,
            lastSyncMs: Date.now(),
          });
        },
        (error) => {
          void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'visits', visitsScope);
        },
      ),
    );

    // Single-open-visit lock for salesman
    unsubs.push(
      onSnapshot(
        doc(db, 'activeVisits', currentUser.uid),
        (snap) => {
          setActiveVisitLock(snap.exists() ? docToActiveVisit(snap.data() as Record<string, unknown>) : null);
        },
        (error) => handleFirestoreError(error, OperationType.GET, `activeVisits/${currentUser.uid}`),
      ),
    );

    // Sale entries subscription (admin all in org, salesman own in org)
    const salesScope =
      currentUser.role === 'admin'
        ? `organizationId == ${orgId} (all org sales)`
        : `organizationId == ${orgId} & salesmanUid == self`;
    markLoading('saleEntries', salesScope);
    const salesQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'saleEntries'), where('organizationId', '==', orgId), limit(500))
        : query(
            collection(db, 'saleEntries'),
            where('organizationId', '==', orgId),
            where('salesmanUid', '==', currentUser.uid),
            limit(300),
          );
    unsubs.push(
      onSnapshot(
        salesQuery,
        (snap) => {
          const list = snap.docs
            .map((d) => docToSaleEntry(d.id, d.data() as Record<string, unknown>))
            .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
          setSales(list);
          updateCollectionDiagnostic('saleEntries', {
            collectionPath: 'saleEntries',
            queryScope: salesScope,
            state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
            docCount: list.length,
            dataSource: snap.metadata.fromCache ? 'cache' : 'server',
            errorCode: null,
            errorMessage: null,
            recoveryHint: null,
            lastSyncMs: Date.now(),
          });
        },
        (error) => {
          void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'saleEntries', salesScope);
        },
      ),
    );

    if (currentUser.role === 'admin') {
      const usersScope = `organizationId == ${orgId} (org team live)`;
      markLoading('users', usersScope);
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), where('organizationId', '==', orgId), limit(250)),
          (snap) => {
            const list: AppUser[] = snap.docs.map((d) => {
              const data = d.data() as Record<string, unknown>;
              const role: UserProfileRole =
                data.role === 'admin'
                  ? 'admin'
                  : data.role === 'salesman'
                    ? 'salesman'
                    : 'pending';
              const isActive = role !== 'pending' && data.active === true;
              return {
                uid: d.id,
                email: String(data.email || ''),
                displayName: String(data.displayName || ''),
                phone: String(data.phone || ''),
                role,
                active: isActive,
                accountStatus: normalizeAccountStatus(data.accountStatus, isActive, role),
                assignedWarehouseId:
                  typeof data.assignedWarehouseId === 'string' && data.assignedWarehouseId
                    ? data.assignedWarehouseId
                    : undefined,
                approvedByUid:
                  typeof data.approvedByUid === 'string' && data.approvedByUid
                    ? data.approvedByUid
                    : undefined,
                rejectionReason:
                  typeof data.rejectionReason === 'string' && data.rejectionReason
                    ? data.rejectionReason
                    : undefined,
                organizationId: normalizeOrganizationId(data.organizationId) ?? orgId,
                createdAt: tsToOptionalIso(data.createdAt),
                updatedAt: tsToOptionalIso(data.updatedAt),
              };
            });
            setTeamUsers(list);
            updateCollectionDiagnostic('users', {
              collectionPath: 'users',
              queryScope: usersScope,
              state: list.length > 0 ? 'loaded_records' : 'loaded_empty',
              docCount: list.length,
              dataSource: snap.metadata.fromCache ? 'cache' : 'server',
              errorCode: null,
              errorMessage: null,
              recoveryHint: null,
              lastSyncMs: Date.now(),
            });
          },
          (error) => {
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'users', usersScope);
          },
        ),
      );
    } else {
      setTeamUsers([currentUser]);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [
    authReady,
    authMode,
    currentUser,
    activeOrganizationId,
    provisioningDiagnosis,
    subscriptionRetryNonce,
    clearProtectedState,
    verifyActiveOnPermissionDenied,
    updateCollectionDiagnostic,
  ]);

  // Complete cursor-paginated load for Sheet & Daily Closeout (eliminates 300/500 truncation).
  // Uses organizationId + orderBy(documentId()) + startAfter(cursor).
  useEffect(() => {
    if (!authReady || authMode !== 'firebase' || !currentUser || activeTab !== 'sheet') return;
    if (!currentUser.active && currentUser.role !== 'admin') return;
    if (provisioningDiagnosis && provisioningDiagnosis.resolvedRole === 'unprovisioned') return;

    let cancelled = false;
    setSheetLoading(true);
    setSheetLoadError(null);
    setSheetTruncated(false);

    const isAdminUser = currentUser.role === 'admin';
    const uid = currentUser.uid;
    const orgId = activeOrganizationId;

    const loadVisits = fetchAllCursorPages<VisitRecord, QueryDocumentSnapshot>({
      pageSize: 250,
      fetchPage: async (cursor, pageSize) => {
        const constraints = isAdminUser
          ? [
              where('organizationId', '==', orgId),
              orderBy(documentId()),
              ...(cursor ? [startAfter(cursor)] : []),
              limit(pageSize),
            ]
          : [
              where('organizationId', '==', orgId),
              where('salesmanUid', '==', uid),
              orderBy(documentId()),
              ...(cursor ? [startAfter(cursor)] : []),
              limit(pageSize),
            ];
        const snap = await getDocs(query(collection(db, 'visits'), ...constraints));
        return {
          items: snap.docs.map((d) => docToVisit(d.id, d.data() as Record<string, unknown>)),
          lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
          hasMore: snap.docs.length === pageSize,
        };
      },
    });

    const loadSales = fetchAllCursorPages<SaleEntry, QueryDocumentSnapshot>({
      pageSize: 250,
      fetchPage: async (cursor, pageSize) => {
        const constraints = isAdminUser
          ? [
              where('organizationId', '==', orgId),
              orderBy(documentId()),
              ...(cursor ? [startAfter(cursor)] : []),
              limit(pageSize),
            ]
          : [
              where('organizationId', '==', orgId),
              where('salesmanUid', '==', uid),
              orderBy(documentId()),
              ...(cursor ? [startAfter(cursor)] : []),
              limit(pageSize),
            ];
        const snap = await getDocs(query(collection(db, 'saleEntries'), ...constraints));
        return {
          items: snap.docs.map((d) => docToSaleEntry(d.id, d.data() as Record<string, unknown>)),
          lastCursor: snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null,
          hasMore: snap.docs.length === pageSize,
        };
      },
    });

    Promise.all([loadVisits, loadSales])
      .then(([visitsRes, salesRes]) => {
        if (cancelled) return;
        setPaginatedVisits(visitsRes.items);
        setPaginatedSales(salesRes.items);
        setSheetTruncated(visitsRes.truncated || salesRes.truncated);
      })
      .catch((err) => {
        if (cancelled) return;
        const classified = classifyFirestoreError(err, {
          expectedProjectId: firebaseConfig.projectId,
          actualProjectId: auth.app.options.projectId,
          isOffline: !isOnline,
        });
        setSheetLoadError(`${classified.code}: ${classified.message} ${classified.recoveryHint}`);
        void verifyActiveOnPermissionDenied(err, OperationType.LIST, 'visits/saleEntries');
      })
      .finally(() => {
        if (!cancelled) setSheetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    authMode,
    currentUser,
    activeOrganizationId,
    provisioningDiagnosis,
    activeTab,
    sheetReloadToken,
    isOnline,
    verifyActiveOnPermissionDenied,
  ]);

  // Load compressed shop photos from Firestore shopPhotos collection on demand
  useEffect(() => {
    if (authMode !== 'firebase' || !currentUser || (!currentUser.active && currentUser.role !== 'admin')) {
      return;
    }

    let cancelled = false;
    for (const shop of shops) {
      if (!isShopPhotoRef(shop.photoUrl)) continue;
      if (requestedPhotoIdsRef.current.has(shop.id)) continue;
      requestedPhotoIdsRef.current.add(shop.id);

      getDoc(doc(db, 'shopPhotos', shop.id))
        .then((snap) => {
          if (cancelled || !snap.exists()) return;
          const dataUrl = String(snap.data().dataUrl || '');
          if (isSafePhotoUrl(dataUrl)) {
            setPhotoDataMap((prev) => ({ ...prev, [shop.id]: dataUrl }));
          }
        })
        .catch((error) => {
          requestedPhotoIdsRef.current.delete(shop.id);
          console.error('Failed to load shop photo:', error);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [authMode, currentUser, shops]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    let redirecting = false;
    try {
      const result = await signInWithGoogleAdaptive();
      redirecting = result.method === 'redirect' || result.method === 'redirect_fallback';
      if (result.method === 'cancelled') {
        setAuthError(
          'Google sign-in was cancelled. Click "Continue with Google" whenever you are ready to try again.',
        );
      } else if (result.method === 'popup_blocked_cross_origin') {
        setAuthError(
          'Your browser blocked the Google sign-in pop-up. Allow pop-ups for this site (on iPhone: Settings → Safari → Block Pop-ups Off) and tap "Continue with Google" again.',
        );
      }
    } catch (err) {
      setAuthError(formatGoogleAuthError(err, window.location.hostname));
    } finally {
      if (!redirecting) {
        setSigningIn(false);
      }
    }
  };

  const handleStartPreview = (role: UserRole = 'admin') => {
    // Phase 5.5: Clean operational baseline — no synthetic shops, routes, visits, or sales auto-seeded.
    // SAMPLE_USERS is retained solely so Admin/Salesman Preview role switching works out of the box.
    const storedUsers = loadStoredJson<AppUser[]>(PREVIEW_USERS_KEY, SAMPLE_USERS);
    const storedShops = loadStoredJson<Shop[]>(PREVIEW_SHOPS_KEY, []);
    const storedRoutes = loadStoredJson<RoutePlan[]>(PREVIEW_ROUTES_KEY, []);
    const storedVisits = loadStoredJson<VisitRecord[]>(PREVIEW_VISITS_KEY, []);
    const storedSales = loadStoredJson<SaleEntry[]>(PREVIEW_SALES_KEY, []);
    const storedShopLogs = loadStoredJson<ShopChangeLog[]>(PREVIEW_SHOP_LOGS_KEY, []);
    const storedSaleLogs = loadStoredJson<SaleChangeLog[]>(PREVIEW_SALE_LOGS_KEY, []);
    const storedLocks = loadStoredJson<Record<string, ActiveVisitLock>>(PREVIEW_ACTIVE_VISITS_KEY, {});
    saveStoredJson(PREVIEW_USERS_KEY, storedUsers);
    saveStoredJson(PREVIEW_SHOPS_KEY, storedShops);
    saveStoredJson(PREVIEW_ROUTES_KEY, storedRoutes);
    saveStoredJson(PREVIEW_VISITS_KEY, storedVisits);
    saveStoredJson(PREVIEW_SALES_KEY, storedSales);
    saveStoredJson(PREVIEW_SHOP_LOGS_KEY, storedShopLogs);
    saveStoredJson(PREVIEW_SALE_LOGS_KEY, storedSaleLogs);

    const picked =
      storedUsers.find((u) => u.role === role) ||
      (role === 'admin' ? SAMPLE_USERS[0] : SAMPLE_USERS[1]);

    setTeamUsers(storedUsers);
    setShops(storedShops);
    setRoutes(storedRoutes);
    setVisits(storedVisits);
    setSales(storedSales);
    setShopLogs(storedShopLogs);
    setSaleLogs(storedSaleLogs);
    setActiveVisitLock(storedLocks[picked.uid] || null);
    setCurrentUser(picked);
    setAuthMode('preview');
    setActiveTab(role === 'salesman' ? 'today' : 'shops');
    setStatusFilter('all');
    setSelectedShopId(null);
  };

  const handleSwitchPreviewRole = (role: UserRole) => {
    if (authMode !== 'preview') return;
    const picked =
      teamUsers.find((u) => u.role === role) ||
      (role === 'admin' ? SAMPLE_USERS[0] : SAMPLE_USERS[1]);
    const storedLocks = loadStoredJson<Record<string, ActiveVisitLock>>(PREVIEW_ACTIVE_VISITS_KEY, {});
    setCurrentUser(picked);
    setActiveVisitLock(storedLocks[picked.uid] || null);
    setStatusFilter('all');
    if (role === 'salesman') {
      setActiveTab('today');
    } else if (activeTab === 'today' || activeTab === 'my_sales' || activeTab === 'my_stock') {
      setActiveTab('routes');
    }
  };

  const handleForceRefreshPermissions = useCallback(async () => {
    if (authMode === 'preview') {
      showToast('Preview mode uses local browser storage — no Firebase token to refresh.');
      return;
    }
    const fbUser = auth.currentUser;
    if (!fbUser) {
      showToast('No signed-in Firebase user found. Please sign in again.');
      return;
    }
    setCheckingApproval(true);
    setProfileLoadError(null);
    try {
      await forceRefreshFirebaseIdToken();
      const diagnosis = await loadAuthoritativeFirebaseUser(fbUser, true);
      setSubscriptionRetryNonce((n) => n + 1);
      if (diagnosis.isFullyProvisionedAdmin) {
        showToast('Permissions refreshed. Admin claim and organisation access are active.');
      } else if (diagnosis.resolvedRole === 'salesman' && diagnosis.userProfileActive) {
        showToast('Permissions refreshed. Salesman access is active.');
      } else if (diagnosis.issues.length > 0) {
        showToast(`Permissions checked: ${diagnosis.issues[0].title}`);
      } else {
        showToast(t.waitingApprovalStillPending);
      }
    } catch (error) {
      const classified = classifyFirestoreError(error, {
        expectedProjectId: firebaseConfig.projectId,
        actualProjectId: auth.app.options.projectId,
        isOffline: !isOnline,
      });
      setProfileLoadError({
        code: classified.code,
        message: classified.message,
        recoveryHint: classified.recoveryHint,
        missingProfile: classified.code === 'PERMISSION_DENIED',
      });
      setFirestoreBannerError({
        code: classified.code,
        message: classified.message,
        recoveryHint: classified.recoveryHint,
      });
      showToast(`${classified.code}: ${classified.message}`);
    } finally {
      setCheckingApproval(false);
    }
  }, [authMode, isOnline, loadAuthoritativeFirebaseUser, showToast, t.waitingApprovalStillPending]);

  const handleRefreshApprovalStatus = async () => {
    await handleForceRefreshPermissions();
  };

  const handleRunServerReadCheck = useCallback(async (): Promise<{
    ok: boolean;
    source: 'server' | 'cache' | 'local' | 'error';
    docCount: number;
    errorCode?: string;
    message: string;
    checkedAtMs: number;
  }> => {
    const checkedAtMs = Date.now();
    if (authMode !== 'firebase') {
      return {
        ok: true,
        source: 'local',
        docCount: shops.length,
        message: `Preview mode (localStorage). ${shops.length} local shop(s) present. No Firestore server query executed.`,
        checkedAtMs,
      };
    }
    try {
      const snap = await getDocsFromServer(
        query(
          collection(db, 'shops'),
          where('organizationId', '==', activeOrganizationId),
          limit(50),
        ),
      );
      return {
        ok: true,
        source: snap.metadata.fromCache ? 'cache' : 'server',
        docCount: snap.size,
        message: `Live Firestore server read succeeded for organizationId "${activeOrganizationId}" (${snap.size} shop doc(s)).`,
        checkedAtMs,
      };
    } catch (error) {
      const classified = classifyFirestoreError(error, {
        expectedProjectId: firebaseConfig.projectId,
        actualProjectId: auth.app.options.projectId,
        isOffline: !isOnline,
      });
      return {
        ok: false,
        source: 'error',
        docCount: 0,
        errorCode: classified.code,
        message: `${classified.message} ${classified.recoveryHint}`,
        checkedAtMs,
      };
    }
  }, [authMode, shops.length, activeOrganizationId, isOnline]);

  const handleSignOut = async () => {
    const signingOutUid = currentUser?.uid ?? authenticatedFirebaseUser?.uid ?? auth.currentUser?.uid ?? null;
    if (currentUser) {
      const summary = summarizeQueueForUser(currentUser.uid, offlineOps);
      if (summary.totalUnsynced > 0) {
        if (!window.confirm(t.syncSignOutWarning)) {
          return;
        }
      }
      clearSyncedForUserOnLogout(currentUser.uid);
    }
    recordAuthLifecycleEvent({
      event: 'explicit_signout',
      uid: signingOutUid,
      hasCurrentUser: false,
      detail: {
        source: 'user_clicked_sign_out',
        authMode: authMode ?? 'unknown',
      },
    });
    if (authMode === 'firebase' || authenticatedFirebaseUser || auth.currentUser) {
      explicitSignOutInFlightRef.current = 'user_clicked_sign_out';
      await firebaseSignOut(auth);
    }
    setOfflineOps(loadOfflineOperations());
    setAuthenticatedFirebaseUser(null);
    setProfileLoading(false);
    setProfileLoadError(null);
    setProvisioningDiagnosis(null);
    setAuthError(null);
    setAuthMode(null);
    setCurrentUser(null);
    clearProtectedState();
    setActiveTab('shops');
  };

  const syncOfflineQueue = useCallback(async () => {
    if (!isOnline || !currentUser) return;
    if (authMode === 'firebase' && !currentUser.active && currentUser.role !== 'admin') return;

    const holderId = syncHolderIdRef.current;
    if (!acquireSyncLock(holderId)) return;

    const ready = getReadyOperations(currentUser.uid);
    if (ready.length === 0) {
      releaseSyncLock(holderId);
      return;
    }

    setSyncingQueue(true);
    try {
      for (const op of ready) {
        setOfflineOps(updateOperationState(op.opId, { state: 'syncing', lastError: '' }));
        try {
          if (op.type === 'shop_upsert') {
            const item = op.payload as ShopUpsertPayload;
            const shopId = item.shop.id || item.clientId;
            if (authMode === 'firebase') {
              const shopRef = doc(db, 'shops', shopId);
              if (item.isEdit) {
                const serverSnap = await getDoc(shopRef);
                if (serverSnap.exists()) {
                  const serverUpdated = tsToMs(serverSnap.data().updatedAt);
                  if (hasVersionConflict(serverUpdated, op.baseUpdatedAtMs)) {
                    setOfflineOps(
                      updateOperationState(op.opId, {
                        state: 'requires_attention',
                        conflictReason: t.syncConflictNote,
                        lastError: t.syncConflictNote,
                      }),
                    );
                    continue;
                  }
                }
              }

              const batch = writeBatch(db);
              let photoRefStr = item.shop.photoUrl;
              if (item.localPhotoDataUrl) {
                const sizeBytes = estimateDataUrlBytes(item.localPhotoDataUrl);
                if (sizeBytes <= 0 || sizeBytes >= MAX_PHOTO_BYTES) {
                  throw new Error('Shop photo must be compressed below 200 KB.');
                }
                photoRefStr = makeShopPhotoRef(shopId);
                batch.set(doc(db, 'shopPhotos', shopId), {
                  shopId,
                  organizationId: activeOrganizationId,
                  ownerUid: currentUser.uid,
                  mimeType: 'image/jpeg',
                  dataUrl: item.localPhotoDataUrl,
                  sizeBytes,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }

              if (item.isEdit) {
                batch.update(shopRef, {
                  shopName: item.shop.shopName,
                  ownerName: item.shop.ownerName,
                  phone: item.shop.phone,
                  floorUnit: item.shop.floorUnit || '',
                  street: item.shop.street,
                  area: item.shop.area,
                  landmark: item.shop.landmark || '',
                  town: item.shop.town,
                  pinCode: item.shop.pinCode,
                  lat: item.shop.lat,
                  lng: item.shop.lng,
                  gpsAccuracyM: item.shop.gpsAccuracyM,
                  addressStatus: item.shop.addressStatus,
                  photoUrl: photoRefStr.slice(0, 300),
                  remarks: (item.shop.remarks || '').slice(0, 500),
                  updatedAt: serverTimestamp(),
                });
              } else {
                batch.set(shopRef, {
                  id: shopId,
                  organizationId: item.shop.organizationId || activeOrganizationId,
                  clientId: item.clientId,
                  shopName: item.shop.shopName,
                  ownerName: item.shop.ownerName,
                  phone: item.shop.phone,
                  floorUnit: item.shop.floorUnit || '',
                  street: item.shop.street,
                  area: item.shop.area,
                  landmark: item.shop.landmark || '',
                  town: item.shop.town,
                  pinCode: item.shop.pinCode,
                  lat: item.shop.lat,
                  lng: item.shop.lng,
                  gpsAccuracyM: item.shop.gpsAccuracyM,
                  addressStatus: item.shop.addressStatus,
                  photoUrl: photoRefStr.slice(0, 300),
                  remarks: (item.shop.remarks || '').slice(0, 500),
                  status: 'active',
                  createdByUid: currentUser.uid,
                  createdByName: currentUser.displayName,
                  createdByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
                  approvedByUid: '',
                  rejectionReason: '',
                  assignedSalesmanUids: item.shop.assignedSalesmanUids || [],
                  ...(item.shop.routeId ? { routeId: item.shop.routeId } : {}),
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }

              await batch.commit();
              if (item.localPhotoDataUrl) {
                requestedPhotoIdsRef.current.add(shopId);
                setPhotoDataMap((prev) => ({ ...prev, [shopId]: item.localPhotoDataUrl! }));
              }
            } else {
              const localPhoto = item.localPhotoDataUrl || item.shop.photoUrl || '';
              const syncedShop: Shop = {
                ...item.shop,
                photoUrl: localPhoto,
                offlinePending: false,
                updatedAtMs: Date.now(),
              };
              setShops((prev) => {
                const exists = prev.some((s) => s.clientId === syncedShop.clientId);
                const next = exists
                  ? prev.map((s) => (s.clientId === syncedShop.clientId ? syncedShop : s))
                  : [syncedShop, ...prev];
                saveStoredJson(PREVIEW_SHOPS_KEY, next);
                return next;
              });
            }
          } else if (op.type === 'visit_action') {
            const p = op.payload as VisitActionPayload;
            if (authMode === 'firebase') {
              const visitRef = doc(db, 'visits', p.visitId);
              if (p.mode === 'checkin') {
                const batch = writeBatch(db);
                batch.set(visitRef, {
                  id: p.visitId,
                  organizationId: activeOrganizationId,
                  routeId: p.route.id,
                  routeName: p.route.name,
                  routeDate: p.routeDate,
                  shopId: p.shop.id,
                  shopName: p.shop.shopName,
                  shopOwnerName: p.shop.ownerName,
                  shopArea: p.shop.area || p.shop.town,
                  shopLat: p.shop.lat,
                  shopLng: p.shop.lng,
                  sequenceNumber: p.sequenceNumber,
                  salesmanUid: currentUser.uid,
                  salesmanName: currentUser.displayName,
                  status: 'open',
                  checkInAt: serverTimestamp(),
                  checkInLat: p.gps.lat,
                  checkInLng: p.gps.lng,
                  checkInAccuracyM: p.gps.accuracyM,
                  checkInDistanceM: p.gps.distanceM,
                  checkOutAt: null,
                  checkOutLat: null,
                  checkOutLng: null,
                  checkOutAccuracyM: null,
                  checkOutDistanceM: null,
                  flagged: p.gps.flagged,
                  flagReasons: p.gps.reasons,
                  flagReasonText: p.flagReasonText,
                  skipReason: '',
                  noSaleReason: '',
                  remark: p.remark,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
                batch.set(doc(db, 'activeVisits', currentUser.uid), {
                  organizationId: activeOrganizationId,
                  salesmanUid: currentUser.uid,
                  visitId: p.visitId,
                  routeId: p.route.id,
                  shopId: p.shop.id,
                  shopName: p.shop.shopName,
                  startedAt: serverTimestamp(),
                });
                await batch.commit();
              } else if (p.mode === 'checkout' && p.existingVisit) {
                const nextStatus = p.outcome === 'no_sale' ? 'no_sale' : 'visited';
                const mergedReasons = Array.from(
                  new Set([...p.existingVisit.flagReasons, ...p.gps.reasons]),
                ).slice(0, 6);
                const batch = writeBatch(db);
                batch.update(visitRef, {
                  status: nextStatus,
                  checkOutAt: serverTimestamp(),
                  checkOutLat: p.gps.lat,
                  checkOutLng: p.gps.lng,
                  checkOutAccuracyM: p.gps.accuracyM,
                  checkOutDistanceM: p.gps.distanceM,
                  flagged: p.existingVisit.flagged || p.gps.flagged,
                  flagReasons: mergedReasons,
                  flagReasonText: [p.existingVisit.flagReasonText, p.flagReasonText]
                    .filter((s) => s && s.trim().length > 0)
                    .join(' | ')
                    .slice(0, 300),
                  noSaleReason: nextStatus === 'no_sale' ? p.noSaleReason : '',
                  remark: p.remark || p.existingVisit.remark,
                  updatedAt: serverTimestamp(),
                });
                batch.delete(doc(db, 'activeVisits', currentUser.uid));
                await batch.commit();
              } else if (p.mode === 'skip') {
                await setDoc(visitRef, {
                  id: p.visitId,
                  organizationId: activeOrganizationId,
                  routeId: p.route.id,
                  routeName: p.route.name,
                  routeDate: p.routeDate,
                  shopId: p.shop.id,
                  shopName: p.shop.shopName,
                  shopOwnerName: p.shop.ownerName,
                  shopArea: p.shop.area || p.shop.town,
                  shopLat: p.shop.lat,
                  shopLng: p.shop.lng,
                  sequenceNumber: p.sequenceNumber,
                  salesmanUid: currentUser.uid,
                  salesmanName: currentUser.displayName,
                  status: 'skipped',
                  checkInAt: null,
                  checkInLat: null,
                  checkInLng: null,
                  checkInAccuracyM: null,
                  checkInDistanceM: null,
                  checkOutAt: null,
                  checkOutLat: null,
                  checkOutLng: null,
                  checkOutAccuracyM: null,
                  checkOutDistanceM: null,
                  flagged: false,
                  flagReasons: [],
                  flagReasonText: '',
                  skipReason: p.skipReason,
                  noSaleReason: '',
                  remark: p.remark,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }
          } else if (op.type === 'sale_upsert') {
            const p = op.payload as SaleUpsertPayload;
            if (authMode === 'firebase') {
              const saleRef = doc(db, 'saleEntries', p.saleId);
              if (p.isEdit) {
                const serverSnap = await getDoc(saleRef);
                if (serverSnap.exists()) {
                  const serverUpdated = tsToMs(serverSnap.data().updatedAt);
                  if (hasVersionConflict(serverUpdated, op.baseUpdatedAtMs)) {
                    setOfflineOps(
                      updateOperationState(op.opId, {
                        state: 'requires_attention',
                        conflictReason: t.syncConflictNote,
                        lastError: t.syncConflictNote,
                      }),
                    );
                    continue;
                  }
                }
                await updateDoc(saleRef, {
                  product: p.draft.product,
                  quantity: p.draft.quantity,
                  saleAmount: p.draft.saleAmount,
                  cashAmount: p.draft.cashAmount,
                  upiAmount: p.draft.upiAmount,
                  balanceAmount: p.draft.balanceAmount,
                  remark: p.draft.remark,
                  extraRemark: p.draft.extraRemark,
                  updatedAt: serverTimestamp(),
                });
              } else {
                await setDoc(saleRef, {
                  id: p.saleId,
                  organizationId: activeOrganizationId,
                  visitId: p.visit.id,
                  routeId: p.visit.routeId,
                  routeName: p.visit.routeName,
                  routeDate: p.visit.routeDate,
                  shopId: p.visit.shopId,
                  shopName: p.visit.shopName,
                  shopArea: p.visit.shopArea,
                  salesmanUid: p.visit.salesmanUid,
                  salesmanName: p.visit.salesmanName,
                  product: p.draft.product,
                  quantity: p.draft.quantity,
                  saleAmount: p.draft.saleAmount,
                  cashAmount: p.draft.cashAmount,
                  upiAmount: p.draft.upiAmount,
                  balanceAmount: p.draft.balanceAmount,
                  remark: p.draft.remark,
                  extraRemark: p.draft.extraRemark,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            }
          }

          setOfflineOps(
            updateOperationState(op.opId, {
              state: 'synced',
              lastError: '',
              conflictReason: undefined,
            }),
          );
          const nowSync = Date.now();
          recordLastSyncMs(nowSync);
          setLastSyncMs(nowSync);
        } catch (err) {
          const nextRetries = op.retryCount + 1;
          const msg = err instanceof Error ? err.message : 'Sync failed.';
          setOfflineOps(
            updateOperationState(op.opId, {
              state: 'failed',
              retryCount: nextRetries,
              nextRetryAtMs: Date.now() + computeBackoffMs(nextRetries),
              lastError: msg,
            }),
          );
        }
      }
    } finally {
      setSyncingQueue(false);
      releaseSyncLock(holderId);
    }
  }, [isOnline, authMode, currentUser, activeOrganizationId, t.syncConflictNote]);

  const userOfflineOps = useMemo(
    () => (currentUser ? getOperationsForUser(currentUser.uid, offlineOps) : []),
    [currentUser, offlineOps],
  );
  const unsyncedCount = useMemo(
    () => (currentUser ? summarizeQueueForUser(currentUser.uid, offlineOps).totalUnsynced : 0),
    [currentUser, offlineOps],
  );

  useEffect(() => {
    if (isOnline && unsyncedCount > 0 && currentUser) {
      void syncOfflineQueue();
    }
  }, [isOnline, unsyncedCount, currentUser, syncOfflineQueue]);

  const handleSaveShop = async (draft: ShopDraft) => {
    if (!currentUser) return;

    const shopId = draft.id || draft.clientId;
    const isEditing = Boolean(draft.id);
    const now = Date.now();
    const candidateRoute = draft.routeId
      ? routes.find((r) => r.id === draft.routeId)
      : undefined;
    const permittedSelectedRoute =
      candidateRoute &&
      (currentUser.role === 'admin' || isSalesmanAssignedToRoute(candidateRoute, currentUser.uid))
        ? candidateRoute
        : undefined;

    if (draft.routeId && !permittedSelectedRoute) {
      throw new Error('Selected route is not permitted for your account.');
    }

    if (!isEditing && currentUser.role === 'salesman' && !permittedSelectedRoute) {
      throw new Error('Salesmen must select one of their assigned routes when adding a new shop.');
    }

    // Phase 5.9: No approval workflow — all newly created shops are immediately active.
    const initialStatus: ShopStatus =
      isEditing && editingShop ? editingShop.status : 'active';

    if (draft.localPhotoDataUrl && authMode === 'firebase') {
      const sizeBytes = estimateDataUrlBytes(draft.localPhotoDataUrl);
      if (sizeBytes <= 0 || sizeBytes >= MAX_PHOTO_BYTES) {
        throw new Error('Could not save photo because it is not below 200 KB.');
      }
    }

    const finalPhotoUrl =
      authMode === 'firebase'
        ? draft.localPhotoDataUrl
          ? makeShopPhotoRef(shopId)
          : draft.photoUrl
        : draft.localPhotoDataUrl || draft.photoUrl || '';

    const assignedSalesmanUids =
      isEditing && editingShop
        ? editingShop.assignedSalesmanUids || []
        : permittedSelectedRoute
          ? getRouteAssignedSalesmanUids(permittedSelectedRoute)
          : [];

    const shopOrgId =
      isEditing && editingShop?.organizationId
        ? editingShop.organizationId
        : activeOrganizationId;

    const shopRecord: Shop = {
      id: shopId,
      organizationId: shopOrgId,
      clientId: draft.clientId,
      shopName: draft.shopName,
      ownerName: draft.ownerName,
      phone: draft.phone,
      floorUnit: draft.floorUnit,
      street: draft.street,
      area: draft.area,
      landmark: draft.landmark,
      town: draft.town,
      pinCode: draft.pinCode,
      lat: draft.lat,
      lng: draft.lng,
      gpsAccuracyM: draft.gpsAccuracyM,
      addressStatus: draft.addressStatus,
      photoUrl: finalPhotoUrl,
      remarks: (draft.remarks || '').slice(0, 500),
      routeId: permittedSelectedRoute?.id ?? editingShop?.routeId,
      displayAddress: draft.displayAddress,
      state: draft.state,
      placeCategory: draft.placeCategory,
      mapFeatureId: draft.mapFeatureId,
      assignedSalesmanUids,
      status: initialStatus,
      createdByUid: editingShop ? editingShop.createdByUid : currentUser.uid,
      createdByName: editingShop ? editingShop.createdByName : currentUser.displayName,
      createdByRole: editingShop
        ? editingShop.createdByRole
        : currentUser.role === 'admin'
          ? 'admin'
          : 'salesman',
      approvedByUid: editingShop ? editingShop.approvedByUid : '',
      rejectionReason: editingShop ? editingShop.rejectionReason : '',
      createdAtMs: editingShop ? editingShop.createdAtMs : now,
      updatedAtMs: now,
      offlinePending: !isOnline,
    };

    const shopChanges =
      isEditing && editingShop
        ? diffShopChanges(
            editingShop,
            { ...draft, photoUrl: finalPhotoUrl },
            Boolean(draft.localPhotoDataUrl),
          )
        : [];

    if (!isOnline) {
      const { ops, saveResult } = enqueueOperation<ShopUpsertPayload>({
        opId: generateClientId('op'),
        idempotencyKey: makeIdempotencyKey('shop_upsert', currentUser.uid, shopRecord.id),
        ownerUid: currentUser.uid,
        type: 'shop_upsert',
        targetId: shopRecord.id,
        baseUpdatedAtMs: isEditing && editingShop ? editingShop.updatedAtMs : undefined,
        payload: {
          clientId: shopRecord.clientId,
          shop: shopRecord,
          isEdit: isEditing,
          localPhotoDataUrl: draft.localPhotoDataUrl,
        },
        nowMs: now,
      });
      if (!saveResult.ok) {
        throw new Error(saveResult.error || 'Could not save shop offline on this device.');
      }
      setOfflineOps(ops);
      if (authMode === 'preview') {
        setShops((prev) => {
          const filtered = prev.filter((s) => s.clientId !== shopRecord.clientId);
          const next = [shopRecord, ...filtered];
          saveStoredJson(PREVIEW_SHOPS_KEY, next);
          return next;
        });
      }
      showToast(t.syncSavedLocallyOnly);
      return;
    }

    if (authMode === 'firebase') {
      try {
        const batch = writeBatch(db);
        const targetShopId = isEditing && editingShop ? editingShop.id : shopId;
        const photoDocRef = doc(db, 'shopPhotos', targetShopId);
        const hadExistingFirestorePhoto = Boolean(
          isEditing && editingShop && isShopPhotoRef(editingShop.photoUrl),
        );

        if (draft.localPhotoDataUrl) {
          const sizeBytes = estimateDataUrlBytes(draft.localPhotoDataUrl);
          let photoExists = Boolean(hadExistingFirestorePhoto && photoDataMap[targetShopId]);
          if (hadExistingFirestorePhoto && !photoExists) {
            const snap = await getDoc(photoDocRef);
            photoExists = snap.exists();
          }
          if (photoExists) {
            batch.update(photoDocRef, {
              mimeType: 'image/jpeg',
              dataUrl: draft.localPhotoDataUrl,
              sizeBytes,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(photoDocRef, {
              shopId: targetShopId,
              organizationId: shopOrgId,
              ownerUid: isEditing && editingShop ? editingShop.createdByUid : currentUser.uid,
              mimeType: 'image/jpeg',
              dataUrl: draft.localPhotoDataUrl,
              sizeBytes,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } else if (!draft.photoUrl && hadExistingFirestorePhoto) {
          batch.delete(photoDocRef);
        }

        if (isEditing && editingShop) {
          batch.update(doc(db, 'shops', editingShop.id), {
            shopName: shopRecord.shopName,
            ownerName: shopRecord.ownerName,
            phone: shopRecord.phone,
            floorUnit: shopRecord.floorUnit,
            street: shopRecord.street,
            area: shopRecord.area,
            landmark: shopRecord.landmark,
            town: shopRecord.town,
            pinCode: shopRecord.pinCode,
            lat: shopRecord.lat,
            lng: shopRecord.lng,
            gpsAccuracyM: shopRecord.gpsAccuracyM,
            addressStatus: shopRecord.addressStatus,
            photoUrl: shopRecord.photoUrl.slice(0, 300),
            remarks: (shopRecord.remarks || '').slice(0, 500),
            updatedAt: serverTimestamp(),
          });

          if (shopChanges.length > 0) {
            const logId = generateClientId('slog');
            batch.set(doc(db, 'shopChangeLogs', logId), {
              id: logId,
              organizationId: shopOrgId,
              shopId: editingShop.id,
              shopName: shopRecord.shopName,
              changedByUid: currentUser.uid,
              changedByName: currentUser.displayName,
              changedByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
              changes: shopChanges,
              changedAt: serverTimestamp(),
            });
          }
        } else {
          batch.set(doc(db, 'shops', shopId), {
            id: shopId,
            organizationId: shopOrgId,
            clientId: shopRecord.clientId,
            shopName: shopRecord.shopName,
            ownerName: shopRecord.ownerName,
            phone: shopRecord.phone,
            floorUnit: shopRecord.floorUnit,
            street: shopRecord.street,
            area: shopRecord.area,
            landmark: shopRecord.landmark,
            town: shopRecord.town,
            pinCode: shopRecord.pinCode,
            lat: shopRecord.lat,
            lng: shopRecord.lng,
            gpsAccuracyM: shopRecord.gpsAccuracyM,
            addressStatus: shopRecord.addressStatus,
            photoUrl: shopRecord.photoUrl.slice(0, 300),
            remarks: (shopRecord.remarks || '').slice(0, 500),
            status: 'active',
            createdByUid: currentUser.uid,
            createdByName: currentUser.displayName,
            createdByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
            approvedByUid: '',
            rejectionReason: '',
            assignedSalesmanUids,
            ...(permittedSelectedRoute ? { routeId: permittedSelectedRoute.id } : {}),
            ...(shopRecord.displayAddress ? { displayAddress: shopRecord.displayAddress } : {}),
            ...(shopRecord.state ? { state: shopRecord.state } : {}),
            ...(shopRecord.placeCategory ? { placeCategory: shopRecord.placeCategory } : {}),
            ...(shopRecord.mapFeatureId ? { mapFeatureId: shopRecord.mapFeatureId } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });

          if (permittedSelectedRoute && !permittedSelectedRoute.shopIds.includes(shopId)) {
            batch.update(doc(db, 'routes', permittedSelectedRoute.id), {
              shopIds: [...permittedSelectedRoute.shopIds, shopId],
              updatedAt: serverTimestamp(),
            });
          }
        }

        await batch.commit();

        if (draft.localPhotoDataUrl) {
          requestedPhotoIdsRef.current.add(targetShopId);
          setPhotoDataMap((prev) => ({ ...prev, [targetShopId]: draft.localPhotoDataUrl! }));
        } else if (!draft.photoUrl && hadExistingFirestorePhoto) {
          requestedPhotoIdsRef.current.delete(targetShopId);
          setPhotoDataMap((prev) => {
            const next = { ...prev };
            delete next[targetShopId];
            return next;
          });
        }
      } catch (error) {
        handleFirestoreError(
          error,
          isEditing ? OperationType.UPDATE : OperationType.CREATE,
          `shops/${shopId}`,
        );
      }
    } else {
      const localRecord: Shop = {
        ...shopRecord,
        photoUrl: finalPhotoUrl,
      };
      setShops((prev) => {
        const filtered = prev.filter((s) => s.id !== localRecord.id);
        const next = [localRecord, ...filtered];
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
      if (!isEditing && permittedSelectedRoute && !permittedSelectedRoute.shopIds.includes(shopId)) {
        setRoutes((prev) => {
          const next = prev.map((r) =>
            r.id === permittedSelectedRoute.id
              ? { ...r, shopIds: [...r.shopIds, shopId], updatedAtMs: now }
              : r,
          );
          saveStoredJson(PREVIEW_ROUTES_KEY, next);
          return next;
        });
      }
      if (isEditing && editingShop && shopChanges.length > 0) {
        const logEntry: ShopChangeLog = {
          id: generateClientId('slog'),
          organizationId: shopOrgId,
          shopId: editingShop.id,
          shopName: localRecord.shopName,
          changedByUid: currentUser.uid,
          changedByName: currentUser.displayName,
          changedByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
          changes: shopChanges,
          changedAtMs: now,
        };
        setShopLogs((prev) => {
          const next = [logEntry, ...prev];
          saveStoredJson(PREVIEW_SHOP_LOGS_KEY, next);
          return next;
        });
      } else if (!isEditing) {
        const logEntry: ShopChangeLog = {
          id: generateClientId('slog'),
          organizationId: shopOrgId,
          shopId: localRecord.id,
          shopName: localRecord.shopName,
          changedByUid: currentUser.uid,
          changedByName: currentUser.displayName,
          changedByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
          changes: [
            {
              field: 'created',
              oldValue: '',
              newValue: permittedSelectedRoute
                ? `Active on route ${permittedSelectedRoute.name}`
                : 'active',
            },
          ],
          changedAtMs: now,
        };
        setShopLogs((prev) => {
          const next = [logEntry, ...prev];
          saveStoredJson(PREVIEW_SHOP_LOGS_KEY, next);
          return next;
        });
      }
    }

    setSelectedShopId(shopRecord.id);
    showToast(isEditing ? 'Shop updated.' : 'Shop saved and active immediately.');
  };

  const handleToggleShopActive = async (shop: Shop) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const nextStatus: ShopStatus = isShopActiveForDisplay(shop) ? 'inactive' : 'active';
    if (authMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'shops', shop.id), {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `shops/${shop.id}`);
        return;
      }
    } else {
      setShops((prev) => {
        const next = prev.map((s) =>
          s.id === shop.id ? { ...s, status: nextStatus, updatedAtMs: Date.now() } : s,
        );
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    showToast(nextStatus === 'active' ? 'Shop marked active.' : 'Shop marked inactive.');
  };

  const handleDeleteShop = async (shop: Shop) => {
    if (!currentUser) return;
    if (!window.confirm(t.confirmDeleteShop)) return;
    if (authMode === 'firebase') {
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'shops', shop.id));
        if (isShopPhotoRef(shop.photoUrl)) {
          batch.delete(doc(db, 'shopPhotos', shop.id));
        }
        await batch.commit();
        requestedPhotoIdsRef.current.delete(shop.id);
        setPhotoDataMap((prev) => {
          if (!(shop.id in prev)) return prev;
          const next = { ...prev };
          delete next[shop.id];
          return next;
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `shops/${shop.id}`);
      }
    } else {
      setShops((prev) => {
        const next = prev.filter((s) => s.id !== shop.id);
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    if (selectedShopId === shop.id) setSelectedShopId(null);
  };

  const handleUpdateUserRole = async (uid: string, role: UserRole) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const member = teamUsers.find((u) => u.uid === uid);
    if (member?.role === 'admin' && role !== 'admin') {
      const activeAdmins = teamUsers.filter((u) => u.role === 'admin' && u.active);
      if (activeAdmins.length <= 1 && activeAdmins.some((u) => u.uid === uid)) {
        setTeamProvisioningNotice(t.lastAdminProtected);
        showToast(t.lastAdminProtected);
        return;
      }
    }
    const nextActive =
      role === 'admin' ? true : member?.role === 'pending' ? true : (member?.active ?? true);
    const nextStatus: NonNullable<AppUser['accountStatus']> = nextActive
      ? 'active'
      : member?.accountStatus ?? 'suspended';
    const requiresServerAdminClaims = role === 'admin' || member?.role === 'admin';

    if (authMode === 'firebase') {
      if (requiresServerAdminClaims && !serverAdminProvisioningEnabled) {
        const disabledMsg =
          role === 'admin'
            ? `Admin promotion is disabled in this environment (KARAVALI_ADMIN_PROVISIONING_MODE=disabled). Promoting ${member?.email || uid} to Admin requires setting Firebase Auth custom claims server-side via scripts/provision-live-admins.mjs or an authorised Admin provisioning backend.`
            : `Admin revocation is disabled in this environment (KARAVALI_ADMIN_PROVISIONING_MODE=disabled). Revoking Admin custom claims and active sessions for ${member?.email || uid} requires the server-side Admin provisioning path.`;
        setTeamProvisioningNotice(disabledMsg);
        showToast('Admin role changes require server-side provisioning.');
        return;
      }

      try {
        await provisionOrganizationUserApi({
          targetUid: uid,
          role,
          active: nextActive,
          accountStatus: nextStatus,
        });
        setTeamProvisioningNotice(
          role === 'admin'
            ? `Provisioned ${member?.displayName || uid} as Admin in organisation ${activeOrganizationId} (custom claim + admins/${uid} + users/${uid}). Ask them to click Refresh Permissions or sign in again.`
            : `Updated ${member?.displayName || uid} to Field Salesman in organisation ${activeOrganizationId}.`,
        );
      } catch (apiError) {
        const isBackendUnavailable =
          apiError instanceof TrustedClientRequestError &&
          (apiError.status === 503 ||
            apiError.status === 0 ||
            apiError.code === 'TRUSTED_POSTING_UNAVAILABLE' ||
            apiError.code === 'ADMIN_PROVISIONING_UNAVAILABLE');
        if (!isBackendUnavailable) {
          const msg = apiError instanceof Error ? apiError.message : String(apiError);
          setTeamProvisioningNotice(`Role update failed: ${msg}`);
          showToast(msg);
          return;
        }
        if (requiresServerAdminClaims) {
          setServerAdminProvisioningEnabled(false);
          const disabledMsg =
            role === 'admin'
              ? `Admin promotion was not performed because the server Admin provisioning API is disabled (503). Admin access requires server-side Firebase Auth custom claims — use scripts/provision-live-admins.mjs or enable the authorised Admin provisioning path.`
              : `Admin revocation was not performed because the server Admin provisioning API is disabled (503). Revoking Admin claims and sessions requires the server-side Admin provisioning path.`;
          setTeamProvisioningNotice(disabledMsg);
          showToast('Admin role changes are disabled without server provisioning.');
          return;
        }
        // Safe Firestore-only assignment for pending -> salesman (Salesman does not require Admin custom claims)
        try {
          const runSalesmanAssign = async (includeExtendedFields: boolean) => {
            await updateDoc(
              doc(db, 'users', uid),
              includeExtendedFields
                ? {
                    role: 'salesman',
                    active: nextActive,
                    accountStatus: nextStatus,
                    organizationId: activeOrganizationId,
                    ...(nextActive
                      ? {
                          approvedByUid: currentUser.uid,
                          approvedAt: serverTimestamp(),
                          rejectionReason: '',
                        }
                      : {}),
                    updatedByUid: currentUser.uid,
                    updatedAt: serverTimestamp(),
                  }
                : {
                    role: 'salesman',
                    active: nextActive,
                    organizationId: activeOrganizationId,
                    updatedByUid: currentUser.uid,
                    updatedAt: serverTimestamp(),
                  },
            );
          };
          await writeWithLegacySchemaFallback(
            () => runSalesmanAssign(true),
            () => runSalesmanAssign(false),
          );
          setTeamProvisioningNotice(
            `Assigned ${member?.displayName || uid} as Field Salesman in organisation ${activeOrganizationId}. Ask them to click Refresh Status or sign in again.`,
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
          return;
        }
      }
    }
    setTeamUsers((prev) => {
      const next = prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              role,
              active: nextActive,
              accountStatus: nextStatus,
              organizationId: activeOrganizationId,
              approvedByUid: nextActive ? currentUser.uid : u.approvedByUid,
              rejectionReason: nextActive ? undefined : u.rejectionReason,
            }
          : u,
      );
      if (authMode === 'preview') saveStoredJson(PREVIEW_USERS_KEY, next);
      return next;
    });
  };

  const handleToggleUserActive = async (uid: string, active: boolean) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const member = teamUsers.find((u) => u.uid === uid);
    if (member?.role === 'admin' && !active) {
      const activeAdmins = teamUsers.filter((u) => u.role === 'admin' && u.active);
      if (activeAdmins.length <= 1 && activeAdmins.some((u) => u.uid === uid)) {
        setTeamProvisioningNotice(t.lastAdminProtected);
        showToast(t.lastAdminProtected);
        return;
      }
    }
    const nextRole: UserRole = member?.role === 'admin' ? 'admin' : 'salesman';
    const nextStatus: NonNullable<AppUser['accountStatus']> = active ? 'active' : 'suspended';
    const requiresServerAdminClaims = member?.role === 'admin';

    if (authMode === 'firebase') {
      if (requiresServerAdminClaims && !serverAdminProvisioningEnabled) {
        setTeamProvisioningNotice(
          `Admin suspension / reactivation is disabled in this environment (KARAVALI_ADMIN_PROVISIONING_MODE=disabled) because revoking or restoring Admin claims and refresh tokens requires server-side provisioning.`,
        );
        showToast('Admin status changes require server-side provisioning.');
        return;
      }
      try {
        await provisionOrganizationUserApi({
          targetUid: uid,
          role: nextRole,
          active,
          accountStatus: nextStatus,
        });
        setTeamProvisioningNotice(
          active
            ? `Approved / activated ${member?.displayName || uid} as ${nextRole === 'admin' ? 'Admin' : 'Field Salesman'} in organisation ${activeOrganizationId}.`
            : `Suspended ${member?.displayName || uid} and revoked active sessions.`,
        );
      } catch (apiError) {
        const isBackendUnavailable =
          apiError instanceof TrustedClientRequestError &&
          (apiError.status === 503 ||
            apiError.status === 0 ||
            apiError.code === 'TRUSTED_POSTING_UNAVAILABLE' ||
            apiError.code === 'ADMIN_PROVISIONING_UNAVAILABLE');
        if (!isBackendUnavailable) {
          const msg = apiError instanceof Error ? apiError.message : String(apiError);
          setTeamProvisioningNotice(`User status update failed: ${msg}`);
          showToast(msg);
          return;
        }
        if (requiresServerAdminClaims) {
          setServerAdminProvisioningEnabled(false);
          setTeamProvisioningNotice(
            `Admin status change was not performed because the server Admin provisioning API is disabled (503).`,
          );
          showToast('Admin status changes require server-side provisioning.');
          return;
        }
        try {
          const runActiveBatch = async (includeExtendedFields: boolean) => {
            const batch = writeBatch(db);
            batch.update(
              doc(db, 'users', uid),
              includeExtendedFields
                ? {
                    role: active ? nextRole : member?.role ?? 'salesman',
                    active,
                    accountStatus: nextStatus,
                    organizationId: activeOrganizationId,
                    ...(active
                      ? {
                          approvedByUid: currentUser.uid,
                          approvedAt: serverTimestamp(),
                          rejectionReason: '',
                        }
                      : {}),
                    updatedByUid: currentUser.uid,
                    updatedAt: serverTimestamp(),
                  }
                : {
                    role: active ? nextRole : member?.role === 'pending' ? 'salesman' : (member?.role ?? 'salesman'),
                    active,
                    organizationId: activeOrganizationId,
                    updatedByUid: currentUser.uid,
                    updatedAt: serverTimestamp(),
                  },
            );
            await batch.commit();
          };
          await writeWithLegacySchemaFallback(
            () => runActiveBatch(true),
            () => runActiveBatch(false),
          );
          setTeamProvisioningNotice(
            active
              ? `Approved ${member?.displayName || uid} as Field Salesman in organisation ${activeOrganizationId}.`
              : `Suspended ${member?.displayName || uid} in organisation ${activeOrganizationId}.`,
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
          return;
        }
      }
    }
    setTeamUsers((prev) => {
      const next = prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              role: active ? nextRole : u.role,
              active,
              accountStatus: nextStatus,
              approvedByUid: active ? currentUser.uid : u.approvedByUid,
              rejectionReason: active ? undefined : u.rejectionReason,
            }
          : u,
      );
      if (authMode === 'preview') saveStoredJson(PREVIEW_USERS_KEY, next);
      return next;
    });
  };

  const handleRejectUser = async (uid: string, reason: string) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const member = teamUsers.find((u) => u.uid === uid);
    if (member?.role === 'admin') return;
    const cleanReason = reason.trim().slice(0, 240);
    if (authMode === 'firebase') {
      try {
        await provisionOrganizationUserApi({
          targetUid: uid,
          role: 'salesman',
          active: false,
          accountStatus: 'rejected',
          rejectionReason: cleanReason,
        });
        setTeamProvisioningNotice(
          `Rejected access request for ${member?.displayName || uid} in organisation ${activeOrganizationId}.`,
        );
      } catch (apiError) {
        const isBackendUnavailable =
          apiError instanceof TrustedClientRequestError &&
          (apiError.status === 503 ||
            apiError.status === 0 ||
            apiError.code === 'TRUSTED_POSTING_UNAVAILABLE' ||
            apiError.code === 'ADMIN_PROVISIONING_UNAVAILABLE');
        if (!isBackendUnavailable) {
          const msg = apiError instanceof Error ? apiError.message : String(apiError);
          setTeamProvisioningNotice(`Access rejection failed: ${msg}`);
          showToast(msg);
          return;
        }
        try {
          await writeWithLegacySchemaFallback(
            () =>
              updateDoc(doc(db, 'users', uid), {
                active: false,
                accountStatus: 'rejected',
                rejectedByUid: currentUser.uid,
                rejectedAt: serverTimestamp(),
                rejectionReason: cleanReason,
                updatedByUid: currentUser.uid,
                updatedAt: serverTimestamp(),
              }),
            () =>
              updateDoc(doc(db, 'users', uid), {
                active: false,
                updatedByUid: currentUser.uid,
                updatedAt: serverTimestamp(),
              }),
          );
          setTeamProvisioningNotice(
            `Rejected access request for ${member?.displayName || uid} in organisation ${activeOrganizationId}.`,
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
          return;
        }
      }
    }
    setTeamUsers((prev) => {
      const next = prev.map((u) =>
        u.uid === uid
          ? {
              ...u,
              active: false,
              accountStatus: 'rejected' as const,
              rejectionReason: cleanReason || undefined,
            }
          : u,
      );
      if (authMode === 'preview') saveStoredJson(PREVIEW_USERS_KEY, next);
      return next;
    });
  };

  const handleSaveRoute = async (draft: RouteDraft) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const isEditing = Boolean(draft.id);
    const routeId = draft.id || generateClientId('route');
    const prevRoute = isEditing ? routes.find((r) => r.id === routeId) || null : null;
    const now = Date.now();
    const routeOrgId = prevRoute?.organizationId || activeOrganizationId;

    const nextRoute: RoutePlan = {
      id: routeId,
      organizationId: routeOrgId,
      name: draft.name,
      salesmanUid: draft.salesmanUid,
      salesmanName: draft.salesmanName,
      shopIds: draft.shopIds,
      weekdays: draft.weekdays,
      repeat: draft.repeat,
      startDate: draft.startDate,
      createdByUid: prevRoute ? prevRoute.createdByUid : currentUser.uid,
      createdAtMs: prevRoute ? prevRoute.createdAtMs : now,
      updatedAtMs: now,
    };

    const nextRoutes = isEditing
      ? routes.map((r) => (r.id === routeId ? nextRoute : r))
      : [...routes, nextRoute];
    const affectedShopIds = Array.from(
      new Set([...(prevRoute?.shopIds || []), ...nextRoute.shopIds]),
    );
    const assignedMap = computeAssignedSalesmanUidsByShop(nextRoutes, affectedShopIds);

    if (authMode === 'firebase') {
      try {
        const batch = writeBatch(db);
        const routeRef = doc(db, 'routes', routeId);
        if (isEditing && prevRoute) {
          batch.update(routeRef, {
            name: nextRoute.name,
            salesmanUid: nextRoute.salesmanUid,
            salesmanName: nextRoute.salesmanName,
            shopIds: nextRoute.shopIds,
            weekdays: nextRoute.weekdays,
            repeat: nextRoute.repeat,
            startDate: nextRoute.startDate,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(routeRef, {
            id: routeId,
            organizationId: routeOrgId,
            name: nextRoute.name,
            salesmanUid: nextRoute.salesmanUid,
            salesmanName: nextRoute.salesmanName,
            shopIds: nextRoute.shopIds,
            weekdays: nextRoute.weekdays,
            repeat: nextRoute.repeat,
            startDate: nextRoute.startDate,
            createdByUid: currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        for (const shopId of affectedShopIds) {
          if (!shops.some((s) => s.id === shopId)) continue;
          batch.update(doc(db, 'shops', shopId), {
            assignedSalesmanUids: assignedMap[shopId] || [],
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
      } catch (error) {
        handleFirestoreError(
          error,
          isEditing ? OperationType.UPDATE : OperationType.CREATE,
          `routes/${routeId}`,
        );
      }
    } else {
      const sortedRoutes = [...nextRoutes].sort((a, b) => a.name.localeCompare(b.name));
      setRoutes(sortedRoutes);
      saveStoredJson(PREVIEW_ROUTES_KEY, sortedRoutes);
      setShops((prev) => {
        const next = prev.map((s) =>
          affectedShopIds.includes(s.id)
            ? { ...s, assignedSalesmanUids: assignedMap[s.id] || [] }
            : s,
        );
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    showToast(t.routeSavedToast);
  };

  const handleDeleteRoute = async (route: RoutePlan) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const nextRoutes = routes.filter((r) => r.id !== route.id);
    const affectedShopIds = [...route.shopIds];
    const assignedMap = computeAssignedSalesmanUidsByShop(nextRoutes, affectedShopIds);

    if (authMode === 'firebase') {
      try {
        const batch = writeBatch(db);
        batch.delete(doc(db, 'routes', route.id));
        for (const shopId of affectedShopIds) {
          if (!shops.some((s) => s.id === shopId)) continue;
          batch.update(doc(db, 'shops', shopId), {
            assignedSalesmanUids: assignedMap[shopId] || [],
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, `routes/${route.id}`);
      }
    } else {
      setRoutes(nextRoutes);
      saveStoredJson(PREVIEW_ROUTES_KEY, nextRoutes);
      setShops((prev) => {
        const next = prev.map((s) =>
          affectedShopIds.includes(s.id)
            ? { ...s, assignedSalesmanUids: assignedMap[s.id] || [] }
            : s,
        );
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    showToast(t.routeDeletedToast);
  };

  const handleVisitAction = async (
    route: RoutePlan,
    shop: Shop,
    sequenceNumber: number,
    existingVisit: VisitRecord | null,
    payload: VisitModalSubmitPayload,
  ) => {
    if (!currentUser) return;
    const routeDate = getIndiaDateString();
    const visitId = existingVisit?.id || makeVisitId(route.id, routeDate, shop.id);
    const now = Date.now();
    const actionKey = `visit:${visitId}:${payload.mode}`;
    if (inFlightActionRef.current.has(actionKey)) return;
    inFlightActionRef.current.add(actionKey);

    try {
      if (!isOnline && authMode === 'firebase') {
        const { ops, saveResult } = enqueueOperation<VisitActionPayload>({
          opId: generateClientId('op'),
          idempotencyKey: makeIdempotencyKey('visit_action', currentUser.uid, visitId, payload.mode),
          ownerUid: currentUser.uid,
          type: 'visit_action',
          targetId: visitId,
          baseUpdatedAtMs: existingVisit?.updatedAtMs,
          payload: {
            mode: payload.mode,
            route: {
              id: route.id,
              name: route.name,
              salesmanUid: route.salesmanUid,
              salesmanName: route.salesmanName,
            },
            shop: {
              id: shop.id,
              shopName: shop.shopName,
              ownerName: shop.ownerName,
              area: shop.area,
              town: shop.town,
              lat: shop.lat,
              lng: shop.lng,
            },
            sequenceNumber,
            visitId,
            routeDate,
            existingVisit,
            outcome: payload.outcome,
            gps: payload.gps,
            flagReasonText: payload.flagReasonText,
            skipReason: payload.skipReason,
            noSaleReason: payload.noSaleReason,
            remark: payload.remark,
          },
          nowMs: now,
        });
        if (!saveResult.ok) {
          throw new Error(saveResult.error || 'Could not queue visit offline.');
        }
        setOfflineOps(ops);
        showToast(t.syncSavedLocallyOnly);
        return;
      }

      if (payload.mode === 'checkin') {
        if (activeVisitLock) {
          throw new Error(t.oneOpenVisitError);
        }

        if (authMode === 'firebase') {
          try {
            const batch = writeBatch(db);
          batch.set(doc(db, 'visits', visitId), {
            id: visitId,
            organizationId: activeOrganizationId,
            routeId: route.id,
            routeName: route.name,
            routeDate,
            shopId: shop.id,
            shopName: shop.shopName,
            shopOwnerName: shop.ownerName,
            shopArea: shop.area || shop.town,
            shopLat: shop.lat,
            shopLng: shop.lng,
            sequenceNumber,
            salesmanUid: currentUser.uid,
            salesmanName: currentUser.displayName,
            status: 'open',
            checkInAt: serverTimestamp(),
            checkInLat: payload.gps.lat,
            checkInLng: payload.gps.lng,
            checkInAccuracyM: payload.gps.accuracyM,
            checkInDistanceM: payload.gps.distanceM,
            checkOutAt: null,
            checkOutLat: null,
            checkOutLng: null,
            checkOutAccuracyM: null,
            checkOutDistanceM: null,
            flagged: payload.gps.flagged,
            flagReasons: payload.gps.reasons,
            flagReasonText: payload.flagReasonText,
            skipReason: '',
            noSaleReason: '',
            remark: payload.remark,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.set(doc(db, 'activeVisits', currentUser.uid), {
            organizationId: activeOrganizationId,
            salesmanUid: currentUser.uid,
            visitId,
            routeId: route.id,
            shopId: shop.id,
            shopName: shop.shopName,
            startedAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `visits/${visitId}`);
        }
      } else {
        const record: VisitRecord = {
          id: visitId,
          routeId: route.id,
          routeName: route.name,
          routeDate,
          shopId: shop.id,
          shopName: shop.shopName,
          shopOwnerName: shop.ownerName,
          shopArea: shop.area || shop.town,
          shopLat: shop.lat,
          shopLng: shop.lng,
          sequenceNumber,
          salesmanUid: currentUser.uid,
          salesmanName: currentUser.displayName,
          status: 'open',
          checkInAtMs: now,
          checkInLat: payload.gps.lat,
          checkInLng: payload.gps.lng,
          checkInAccuracyM: payload.gps.accuracyM,
          checkInDistanceM: payload.gps.distanceM,
          checkOutAtMs: null,
          checkOutLat: null,
          checkOutLng: null,
          checkOutAccuracyM: null,
          checkOutDistanceM: null,
          flagged: payload.gps.flagged,
          flagReasons: payload.gps.reasons,
          flagReasonText: payload.flagReasonText,
          skipReason: '',
          noSaleReason: '',
          remark: payload.remark,
          createdAtMs: now,
          updatedAtMs: now,
        };
        const lock: ActiveVisitLock = {
          salesmanUid: currentUser.uid,
          visitId,
          routeId: route.id,
          shopId: shop.id,
          shopName: shop.shopName,
          startedAtMs: now,
        };
        setVisits((prev) => {
          const next = [record, ...prev.filter((v) => v.id !== visitId)];
          saveStoredJson(PREVIEW_VISITS_KEY, next);
          return next;
        });
        setActiveVisitLock(lock);
        const locks = loadStoredJson<Record<string, ActiveVisitLock>>(PREVIEW_ACTIVE_VISITS_KEY, {});
        saveStoredJson(PREVIEW_ACTIVE_VISITS_KEY, { ...locks, [currentUser.uid]: lock });
      }
      showToast(t.visitCheckedInToast);
      return;
    }

    if (payload.mode === 'checkout' && existingVisit) {
      const nextStatus = payload.outcome === 'no_sale' ? 'no_sale' : 'visited';
      const mergedReasons = Array.from(
        new Set([...existingVisit.flagReasons, ...payload.gps.reasons]),
      ).slice(0, 6);
      const nextFlagged = existingVisit.flagged || payload.gps.flagged;
      const nextFlagText = [existingVisit.flagReasonText, payload.flagReasonText]
        .filter((s) => s && s.trim().length > 0)
        .join(' | ')
        .slice(0, 300);
      const nextRemark = payload.remark || existingVisit.remark;

      if (authMode === 'firebase') {
        try {
          const batch = writeBatch(db);
          batch.update(doc(db, 'visits', existingVisit.id), {
            status: nextStatus,
            checkOutAt: serverTimestamp(),
            checkOutLat: payload.gps.lat,
            checkOutLng: payload.gps.lng,
            checkOutAccuracyM: payload.gps.accuracyM,
            checkOutDistanceM: payload.gps.distanceM,
            flagged: nextFlagged,
            flagReasons: mergedReasons,
            flagReasonText: nextFlagText,
            noSaleReason: nextStatus === 'no_sale' ? payload.noSaleReason : '',
            remark: nextRemark,
            updatedAt: serverTimestamp(),
          });
          batch.delete(doc(db, 'activeVisits', currentUser.uid));
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, `visits/${existingVisit.id}`);
        }
      } else {
        const updated: VisitRecord = {
          ...existingVisit,
          status: nextStatus,
          checkOutAtMs: now,
          checkOutLat: payload.gps.lat,
          checkOutLng: payload.gps.lng,
          checkOutAccuracyM: payload.gps.accuracyM,
          checkOutDistanceM: payload.gps.distanceM,
          flagged: nextFlagged,
          flagReasons: mergedReasons,
          flagReasonText: nextFlagText,
          noSaleReason: nextStatus === 'no_sale' ? payload.noSaleReason : '',
          remark: nextRemark,
          updatedAtMs: now,
        };
        setVisits((prev) => {
          const next = [updated, ...prev.filter((v) => v.id !== updated.id)];
          saveStoredJson(PREVIEW_VISITS_KEY, next);
          return next;
        });
        setActiveVisitLock(null);
        const locks = loadStoredJson<Record<string, ActiveVisitLock>>(PREVIEW_ACTIVE_VISITS_KEY, {});
        delete locks[currentUser.uid];
        saveStoredJson(PREVIEW_ACTIVE_VISITS_KEY, locks);
      }
      showToast(t.visitCheckedOutToast);
      return;
    }

    if (payload.mode === 'skip') {
      if (authMode === 'firebase') {
        try {
          await setDoc(doc(db, 'visits', visitId), {
            id: visitId,
            organizationId: activeOrganizationId,
            routeId: route.id,
            routeName: route.name,
            routeDate,
            shopId: shop.id,
            shopName: shop.shopName,
            shopOwnerName: shop.ownerName,
            shopArea: shop.area || shop.town,
            shopLat: shop.lat,
            shopLng: shop.lng,
            sequenceNumber,
            salesmanUid: currentUser.uid,
            salesmanName: currentUser.displayName,
            status: 'skipped',
            checkInAt: null,
            checkInLat: null,
            checkInLng: null,
            checkInAccuracyM: null,
            checkInDistanceM: null,
            checkOutAt: null,
            checkOutLat: null,
            checkOutLng: null,
            checkOutAccuracyM: null,
            checkOutDistanceM: null,
            flagged: false,
            flagReasons: [],
            flagReasonText: '',
            skipReason: payload.skipReason,
            noSaleReason: '',
            remark: payload.remark,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, `visits/${visitId}`);
        }
      } else {
        const record: VisitRecord = {
          id: visitId,
          routeId: route.id,
          routeName: route.name,
          routeDate,
          shopId: shop.id,
          shopName: shop.shopName,
          shopOwnerName: shop.ownerName,
          shopArea: shop.area || shop.town,
          shopLat: shop.lat,
          shopLng: shop.lng,
          sequenceNumber,
          salesmanUid: currentUser.uid,
          salesmanName: currentUser.displayName,
          status: 'skipped',
          checkInAtMs: null,
          checkInLat: null,
          checkInLng: null,
          checkInAccuracyM: null,
          checkInDistanceM: null,
          checkOutAtMs: null,
          checkOutLat: null,
          checkOutLng: null,
          checkOutAccuracyM: null,
          checkOutDistanceM: null,
          flagged: false,
          flagReasons: [],
          flagReasonText: '',
          skipReason: payload.skipReason,
          noSaleReason: '',
          remark: payload.remark,
          createdAtMs: now,
          updatedAtMs: now,
        };
        setVisits((prev) => {
          const next = [record, ...prev.filter((v) => v.id !== visitId)];
          saveStoredJson(PREVIEW_VISITS_KEY, next);
          return next;
        });
      }
      showToast(t.visitSkippedToast);
    }
    } finally {
      inFlightActionRef.current.delete(actionKey);
    }
  };

  // Combine Firestore shops + strictly owner-scoped unsynced offline shops without duplicates
  const visibleBaseShops = useMemo(() => {
    if (!currentUser) return [];
    const byClientId = new Map<string, Shop>();
    for (const s of shops) {
      const assigned = Boolean(s.assignedSalesmanUids?.includes(currentUser.uid));
      if (currentUser.role === 'admin' || s.createdByUid === currentUser.uid || assigned) {
        byClientId.set(s.clientId, s);
      }
    }
    for (const op of userOfflineOps) {
      if (op.type !== 'shop_upsert' || op.state === 'synced') continue;
      const p = op.payload as ShopUpsertPayload;
      if (!p.shop) continue;
      byClientId.set(p.shop.clientId, { ...p.shop, offlinePending: true });
    }
    return Array.from(byClientId.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [shops, userOfflineOps, currentUser]);

  const salesmanRoutes = useMemo(() => {
    if (!currentUser) return [];
    return routes.filter((r) => isSalesmanAssignedToRoute(r, currentUser.uid));
  }, [routes, currentUser]);

  const salesmanVisits = useMemo(() => {
    if (!currentUser) return [];
    return visits.filter((v) => v.salesmanUid === currentUser.uid);
  }, [visits, currentUser]);

  const salesByVisitId = useMemo(() => {
    const map: Record<string, SaleEntry | undefined> = {};
    for (const s of sales) {
      map[s.visitId] = s;
    }
    return map;
  }, [sales]);

  const handleSaveSaleEntry = async (
    visit: VisitRecord,
    existingSale: SaleEntry | null,
    draft: SaleEntryDraft & { balanceAmount: number },
  ) => {
    if (!currentUser) return;
    if (visit.status === 'skipped') {
      throw new Error(t.skippedSaleError);
    }
    const saleId = visit.id;
    const actionKey = `sale:${saleId}`;
    if (inFlightActionRef.current.has(actionKey)) return;
    inFlightActionRef.current.add(actionKey);

    try {
      const now = Date.now();
      const changes = diffSaleChanges(existingSale, draft);

      if (!isOnline && authMode === 'firebase') {
        const { ops, saveResult } = enqueueOperation<SaleUpsertPayload>({
          opId: generateClientId('op'),
          idempotencyKey: makeIdempotencyKey('sale_upsert', currentUser.uid, saleId),
          ownerUid: currentUser.uid,
          type: 'sale_upsert',
          targetId: saleId,
          baseUpdatedAtMs: existingSale?.updatedAtMs,
          payload: {
            visit,
            saleId,
            isEdit: Boolean(existingSale),
            draft,
          },
          nowMs: now,
        });
        if (!saveResult.ok) {
          throw new Error(saveResult.error || 'Could not queue sale entry offline.');
        }
        setOfflineOps(ops);
        showToast(t.syncSavedLocallyOnly);
        return;
      }

      if (authMode === 'firebase') {
      try {
        const batch = writeBatch(db);
        const saleRef = doc(db, 'saleEntries', saleId);

        if (existingSale) {
          batch.update(saleRef, {
            product: draft.product,
            quantity: draft.quantity,
            saleAmount: draft.saleAmount,
            cashAmount: draft.cashAmount,
            upiAmount: draft.upiAmount,
            balanceAmount: draft.balanceAmount,
            remark: draft.remark,
            extraRemark: draft.extraRemark,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(saleRef, {
            id: saleId,
            organizationId: activeOrganizationId,
            visitId: visit.id,
            routeId: visit.routeId,
            routeName: visit.routeName,
            routeDate: visit.routeDate,
            shopId: visit.shopId,
            shopName: visit.shopName,
            shopArea: visit.shopArea,
            salesmanUid: visit.salesmanUid,
            salesmanName: visit.salesmanName,
            product: draft.product,
            quantity: draft.quantity,
            saleAmount: draft.saleAmount,
            cashAmount: draft.cashAmount,
            upiAmount: draft.upiAmount,
            balanceAmount: draft.balanceAmount,
            remark: draft.remark,
            extraRemark: draft.extraRemark,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        if (changes.length > 0) {
          const logId = generateClientId('salelog');
          batch.set(doc(db, 'saleChangeLogs', logId), {
            id: logId,
            organizationId: activeOrganizationId,
            saleId,
            visitId: visit.id,
            shopId: visit.shopId,
            shopName: visit.shopName,
            changedByUid: currentUser.uid,
            changedByName: currentUser.displayName,
            changedByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
            changes,
            changedAt: serverTimestamp(),
          });
        }

        await batch.commit();
      } catch (error) {
        handleFirestoreError(
          error,
          existingSale ? OperationType.UPDATE : OperationType.CREATE,
          `saleEntries/${saleId}`,
        );
      }
    } else {
      const record: SaleEntry = {
        id: saleId,
        visitId: visit.id,
        routeId: visit.routeId,
        routeName: visit.routeName,
        routeDate: visit.routeDate,
        shopId: visit.shopId,
        shopName: visit.shopName,
        shopArea: visit.shopArea,
        salesmanUid: visit.salesmanUid,
        salesmanName: visit.salesmanName,
        product: draft.product,
        quantity: draft.quantity,
        saleAmount: draft.saleAmount,
        cashAmount: draft.cashAmount,
        upiAmount: draft.upiAmount,
        balanceAmount: draft.balanceAmount,
        remark: draft.remark,
        extraRemark: draft.extraRemark,
        createdAtMs: existingSale ? existingSale.createdAtMs : now,
        updatedAtMs: now,
      };
      setSales((prev) => {
        const next = [record, ...prev.filter((s) => s.id !== saleId)];
        saveStoredJson(PREVIEW_SALES_KEY, next);
        return next;
      });
      if (changes.length > 0) {
        const logEntry: SaleChangeLog = {
          id: generateClientId('salelog'),
          saleId,
          visitId: visit.id,
          shopId: visit.shopId,
          shopName: visit.shopName,
          changedByUid: currentUser.uid,
          changedByName: currentUser.displayName,
          changedByRole: currentUser.role === 'admin' ? 'admin' : 'salesman',
          changes,
          changedAtMs: now,
        };
        setSaleLogs((prev) => {
          const next = [logEntry, ...prev];
          saveStoredJson(PREVIEW_SALE_LOGS_KEY, next);
          return next;
        });
      }
    }

      showToast(t.saleSavedToast);
    } finally {
      inFlightActionRef.current.delete(actionKey);
    }
  };

  const openShopHistory = async (shop: Shop) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    if (authMode === 'preview') {
      const items: ChangeLogItem[] = shopLogs
        .filter((l) => l.shopId === shop.id)
        .sort((a, b) => b.changedAtMs - a.changedAtMs)
        .map((l) => ({
          id: l.id,
          title: l.shopName,
          changedByName: l.changedByName,
          changedByRole: l.changedByRole,
          changedAtMs: l.changedAtMs,
          changes: l.changes,
        }));
      setHistoryModalState({
        heading: t.shopHistoryTitle,
        subtitle: shop.shopName,
        items,
        loading: false,
      });
      return;
    }

    setHistoryModalState({
      heading: t.shopHistoryTitle,
      subtitle: shop.shopName,
      items: [],
      loading: true,
    });
    try {
      const snap = await getDocs(
        query(
          collection(db, 'shopChangeLogs'),
          where('organizationId', '==', activeOrganizationId),
          where('shopId', '==', shop.id),
          limit(100),
        ),
      );
      const items: ChangeLogItem[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            title: String(data.shopName || shop.shopName),
            changedByName: String(data.changedByName || ''),
            changedByRole: (data.changedByRole === 'admin' ? 'admin' : 'salesman') as UserRole,
            changedAtMs: tsToMs(data.changedAt),
            changes: parseFieldChanges(data.changes),
          };
        })
        .sort((a, b) => b.changedAtMs - a.changedAtMs);
      setHistoryModalState({
        heading: t.shopHistoryTitle,
        subtitle: shop.shopName,
        items,
        loading: false,
      });
    } catch (error) {
      setHistoryModalState(null);
      handleFirestoreError(error, OperationType.LIST, 'shopChangeLogs');
    }
  };

  const openSaleHistory = async (visit: VisitRecord, sale: SaleEntry) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    if (authMode === 'preview') {
      const items: ChangeLogItem[] = saleLogs
        .filter((l) => l.saleId === sale.id)
        .sort((a, b) => b.changedAtMs - a.changedAtMs)
        .map((l) => ({
          id: l.id,
          title: l.shopName,
          changedByName: l.changedByName,
          changedByRole: l.changedByRole,
          changedAtMs: l.changedAtMs,
          changes: l.changes,
        }));
      setHistoryModalState({
        heading: t.saleHistoryTitle,
        subtitle: `${visit.shopName} · ${visit.routeDate}`,
        items,
        loading: false,
      });
      return;
    }

    setHistoryModalState({
      heading: t.saleHistoryTitle,
      subtitle: `${visit.shopName} · ${visit.routeDate}`,
      items: [],
      loading: true,
    });
    try {
      const snap = await getDocs(
        query(
          collection(db, 'saleChangeLogs'),
          where('organizationId', '==', activeOrganizationId),
          where('saleId', '==', sale.id),
          limit(100),
        ),
      );
      const items: ChangeLogItem[] = snap.docs
        .map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            title: String(data.shopName || visit.shopName),
            changedByName: String(data.changedByName || ''),
            changedByRole: (data.changedByRole === 'admin' ? 'admin' : 'salesman') as UserRole,
            changedAtMs: tsToMs(data.changedAt),
            changes: parseFieldChanges(data.changes),
          };
        })
        .sort((a, b) => b.changedAtMs - a.changedAtMs);
      setHistoryModalState({
        heading: t.saleHistoryTitle,
        subtitle: `${visit.shopName} · ${visit.routeDate}`,
        items,
        loading: false,
      });
    } catch (error) {
      setHistoryModalState(null);
      handleFirestoreError(error, OperationType.LIST, 'saleChangeLogs');
    }
  };

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    for (const s of visibleBaseShops) {
      if (isShopActiveForDisplay(s)) active++;
      else inactive++;
    }
    return { all: visibleBaseShops.length, active, inactive };
  }, [visibleBaseShops]);

  const shopCountsByUid = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of shops) {
      map[s.createdByUid] = (map[s.createdByUid] || 0) + 1;
    }
    return map;
  }, [shops]);

  const filteredShops = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleBaseShops.filter((s) => {
      if (statusFilter === 'active' && !isShopActiveForDisplay(s)) return false;
      if (statusFilter === 'inactive' && isShopActiveForDisplay(s)) return false;
      if (!q) return true;
      return (
        s.shopName.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.area.toLowerCase().includes(q) ||
        (s.landmark || '').toLowerCase().includes(q) ||
        (s.floorUnit || '').toLowerCase().includes(q) ||
        s.town.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q)
      );
    });
  }, [visibleBaseShops, statusFilter, searchQuery]);

  const handleExportFilteredShopsCsv = useCallback(() => {
    if (filteredShops.length === 0) return;
    const { rowCount } = downloadShopDirectoryCsv(filteredShops, {
      statusFilter,
      searchQuery,
      routes,
    });
    showToast(t.shopsExportedToast.replace('{count}', String(rowCount)));
  }, [filteredShops, statusFilter, searchQuery, routes, showToast, t.shopsExportedToast]);

  const authAccountState = resolveAuthAccountState({
    authReady,
    authMode,
    signingIn,
    hasFirebaseUser: Boolean(authenticatedFirebaseUser),
    profileLoading,
    profileError: profileLoadError,
    currentUser,
    provisioningDiagnosis,
  });

  if (authAccountState === 'initializing' || authAccountState === 'loading_profile') {
    return (
      <div
        className="min-h-dvh bg-canvas flex flex-col items-center justify-center gap-3 p-6"
        data-testid={`auth-state-${authAccountState}`}
      >
        <div className="flex items-center gap-2.5 font-display font-extrabold text-xl tracking-tight text-brand-dark">
          <KaravaliFieldMark className="h-9 w-9 shrink-0" />
          <span>{t.appName}</span>
        </div>
        <div className="text-sm font-medium text-ink-muted">
          {authAccountState === 'loading_profile'
            ? 'Loading your Karavali Field account profile...'
            : 'Loading...'}
        </div>
        {authenticatedFirebaseUser?.email && (
          <div className="text-xs text-ink-muted">
            Signed in as <span className="font-semibold text-ink">{authenticatedFirebaseUser.email}</span>
          </div>
        )}
      </div>
    );
  }

  if (authAccountState === 'signed_out' || authAccountState === 'authenticating') {
    return (
      <LoginView
        t={t}
        lang={lang}
        onChangeLang={handleChangeLang}
        onGoogleSignIn={handleGoogleSignIn}
        onStartPreview={() => handleStartPreview('admin')}
        signingIn={signingIn}
        errorMessage={authError}
      />
    );
  }

  // Authenticated Google user whose Firestore profile could not yet be registered/loaded.
  // NEVER bounce them back to LoginView — keep them signed in with explicit Retry & Sign Out.
  if (
    authAccountState === 'recoverable_error' ||
    authAccountState === 'profile_missing' ||
    !currentUser ||
    !authMode
  ) {
    const signedInEmail = authenticatedFirebaseUser?.email || auth.currentUser?.email || '';
    const signedInUid = authenticatedFirebaseUser?.uid || auth.currentUser?.uid || '';
    return (
      <div
        className="min-h-dvh bg-canvas flex flex-col items-center justify-center p-6"
        data-testid={`auth-state-${authAccountState}`}
      >
        <div className="w-full max-w-lg rounded-2xl bg-surface border border-line p-6 sm:p-8 space-y-5">
          <div className="flex items-center justify-center gap-2 font-display font-extrabold text-xl tracking-tight text-brand-dark">
            <KaravaliFieldMark className="h-8 w-8 shrink-0" />
            <span>{t.appName}</span>
          </div>

          <div className="mx-auto h-14 w-14 rounded-2xl bg-warn-soft text-warn flex items-center justify-center">
            <AlertTriangle className="h-7 w-7" />
          </div>

          <div className="space-y-1.5 text-center">
            <h1 className="text-xl font-bold text-ink">
              {authAccountState === 'profile_missing'
                ? 'Account Profile Registration Needed'
                : 'Could Not Load Your Account Profile'}
            </h1>
            <p className="text-sm text-ink-muted leading-relaxed">
              Your Google sign-in succeeded, but Karavali Field could not finish loading or registering your organisation profile. Your session is still active — retry below without signing out.
            </p>
          </div>

          <div className="rounded-xl bg-canvas border border-line px-4 py-3 text-xs space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Signed in as</span>
              <span className="font-semibold text-ink truncate">{signedInEmail || 'Verified Google Account'}</span>
            </div>
            {signedInUid && (
              <div className="flex justify-between gap-2">
                <span className="text-ink-muted">UID</span>
                <span className="font-mono text-ink truncate">{signedInUid}</span>
              </div>
            )}
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Firebase Project</span>
              <span className="font-mono text-ink">{firebaseConfig.projectId}</span>
            </div>
            {profileLoadError && (
              <div className="flex justify-between gap-2">
                <span className="text-ink-muted">Status Code</span>
                <span className="font-mono text-danger">{profileLoadError.code}</span>
              </div>
            )}
          </div>

          {profileLoadError && (
            <div
              role="alert"
              className="rounded-xl border border-danger/30 bg-danger-soft/50 p-3 text-xs space-y-1"
            >
              <div className="font-bold text-danger">{profileLoadError.message}</div>
              <div className="text-ink-muted">{profileLoadError.recoveryHint}</div>
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleForceRefreshPermissions()}
              disabled={checkingApproval}
              className="h-12 w-full rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${checkingApproval ? 'animate-spin' : ''}`} />
              <span>Retry Profile Registration</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="h-12 w-full rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors inline-flex items-center justify-center gap-2"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.signOut}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (
    authAccountState === 'access_denied' &&
    authMode === 'firebase' &&
    provisioningDiagnosis
  ) {
    return (
      <div className="min-h-dvh bg-canvas flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-lg rounded-2xl bg-surface border border-line p-6 sm:p-8 space-y-5">
          <div className="flex items-center justify-center gap-2 font-display font-extrabold text-xl tracking-tight text-brand-dark">
            <KaravaliFieldMark className="h-8 w-8 shrink-0" />
            <span>{t.appName}</span>
          </div>

          <div className="mx-auto h-14 w-14 rounded-2xl bg-danger-soft text-danger flex items-center justify-center">
            <ShieldAlert className="h-7 w-7" />
          </div>

          <div className="space-y-1.5 text-center">
            <h1 className="text-xl font-bold text-ink">Account Provisioning Incomplete</h1>
            <p className="text-sm text-ink-muted leading-relaxed">
              Your account cannot load organisation data yet because required Firebase Auth or organisation membership checks failed.
            </p>
          </div>

          <div className="rounded-xl bg-canvas border border-line px-4 py-3 text-xs space-y-1">
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Signed in as</span>
              <span className="font-semibold text-ink truncate">{currentUser.email}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">UID</span>
              <span className="font-mono text-ink truncate">{currentUser.uid}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Firebase Project</span>
              <span className="font-mono text-ink">{firebaseConfig.projectId}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Custom Role Claim</span>
              <span className="font-mono text-ink">{provisioningDiagnosis.tokenClaimRole ?? 'none'}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-ink-muted">Organisation</span>
              <span className="font-mono text-ink">{provisioningDiagnosis.organizationId ?? 'mismatch / missing'}</span>
            </div>
          </div>

          <div className="space-y-2">
            {provisioningDiagnosis.issues.map((issue) => (
              <div
                key={issue.code}
                className="rounded-xl border border-danger/30 bg-danger-soft/50 p-3 text-xs space-y-1"
              >
                <div className="font-bold text-danger">{issue.title}</div>
                <div className="text-ink">{issue.detail}</div>
                <div className="text-ink-muted">Next step: {issue.action}</div>
              </div>
            ))}
          </div>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleForceRefreshPermissions()}
              disabled={checkingApproval}
              className="h-12 w-full rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${checkingApproval ? 'animate-spin' : ''}`} />
              <span>Refresh Permissions</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="h-12 w-full rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors inline-flex items-center justify-center gap-2"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.signOut}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (
    authMode === 'firebase' &&
    (authAccountState === 'pending_approval' ||
      authAccountState === 'suspended' ||
      authAccountState === 'rejected')
  ) {
    const isRejected = authAccountState === 'rejected';
    const isSuspended = authAccountState === 'suspended';
    return (
      <div
        className="min-h-dvh bg-canvas flex flex-col items-center justify-center p-6"
        data-testid={`auth-state-${authAccountState}`}
      >
        <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-6 sm:p-8 space-y-6 text-center">
          <div className="flex items-center justify-center gap-2 font-display font-extrabold text-xl tracking-tight text-brand-dark">
            <KaravaliFieldMark className="h-8 w-8 shrink-0" />
            <span>{t.appName}</span>
          </div>

          <div
            className={`mx-auto h-14 w-14 rounded-2xl flex items-center justify-center ${
              isRejected || isSuspended ? 'bg-danger-soft text-danger' : 'bg-warn-soft text-warn'
            }`}
          >
            <Clock className="h-7 w-7" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-bold text-ink">
              {isRejected
                ? t.accountRejectedTitle
                : isSuspended
                  ? t.accountSuspendedTitle
                  : t.waitingApprovalTitle}
            </h1>
            <p className="text-sm text-ink-muted leading-relaxed">
              {isRejected
                ? t.accountRejectedDesc
                : isSuspended
                  ? t.accountSuspendedDesc
                  : t.waitingApprovalDesc}
            </p>
            {isRejected && currentUser.rejectionReason && (
              <p className="text-xs font-medium text-danger bg-danger-soft rounded-lg px-3 py-2">
                {currentUser.rejectionReason}
              </p>
            )}
          </div>

          <div className="rounded-xl bg-canvas border border-line px-4 py-3 text-xs text-ink-muted">
            {t.waitingApprovalSignedInAs}:{' '}
            <span className="font-semibold text-ink">{currentUser.email}</span>
          </div>

          <div className="flex items-center justify-center gap-1 p-1 rounded-xl bg-surface-muted">
            {LANGUAGE_OPTIONS.map((opt) => (
              <button
                key={opt.code}
                type="button"
                onClick={() => handleChangeLang(opt.code)}
                className={`flex-1 min-h-[38px] px-2 rounded-lg text-xs font-semibold transition-colors ${
                  lang === opt.code
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleRefreshApprovalStatus}
              disabled={checkingApproval}
              className="h-12 w-full rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${checkingApproval ? 'animate-spin' : ''}`} />
              <span>{t.waitingApprovalRefresh}</span>
            </button>

            <button
              type="button"
              onClick={handleSignOut}
              className="h-12 w-full rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors inline-flex items-center justify-center gap-2"
            >
              <LogOut className="h-4 w-4" />
              <span>{t.signOut}</span>
            </button>
          </div>
        </div>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[1300] px-4 py-2.5 rounded-xl bg-ink text-white text-xs font-semibold shadow-lg whitespace-nowrap"
          >
            {toast}
          </div>
        )}
      </div>
    );
  }

  const isAdmin = currentUser.role === 'admin';
  const operationalRole: UserRole = isAdmin ? 'admin' : 'salesman';

  return (
    <div className="min-h-dvh flex flex-col bg-canvas">
      {/* Compact Top Bar (<= 56px on mobile, 3-zone contract on desktop) */}
      <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-surface/95 backdrop-blur-md border-b border-line flex items-center justify-between gap-4 sm:gap-8">
        <button
          type="button"
          onClick={() => setActiveTab('shops')}
          className="flex items-center gap-2 font-display font-extrabold text-lg tracking-tight text-brand-dark whitespace-nowrap shrink-0"
        >
          <KaravaliFieldMark className="h-7 w-7 shrink-0" />
          <span>{t.appName}</span>
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium" aria-label="Primary">
          {!isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('today')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'today'
                  ? 'text-brand font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t.todayRoute}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('shops')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'shops'
                ? 'text-brand font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.shops}
          </button>
          {!isAdmin && (
            <>
              <button
                type="button"
                onClick={() => setActiveTab('my_sales')}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === 'my_sales'
                    ? 'text-brand font-semibold'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                My Sales
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('my_stock')}
                className={`whitespace-nowrap shrink-0 transition-colors ${
                  activeTab === 'my_stock'
                    ? 'text-brand font-semibold'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                My Stock
              </button>
            </>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('routes')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'routes'
                  ? 'text-brand font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t.routes}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('sheet')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'sheet'
                ? 'text-brand font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.sheet}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('business')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'business'
                  ? 'text-brand font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {(BUSINESS_TRANSLATIONS[lang] ?? BUSINESS_TRANSLATIONS.en).businessTab}
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveTab('team')}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'team'
                  ? 'text-brand font-semibold'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {t.team}
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`whitespace-nowrap shrink-0 transition-colors ${
              activeTab === 'settings'
                ? 'text-brand font-semibold'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {t.settings}
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:block">
            <PWAInstallButton t={t} compact />
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingShop(null);
              setFormOpen(true);
            }}
            className="min-h-[40px] sm:min-h-[42px] px-3.5 sm:px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span>{t.addShop}</span>
          </button>
        </div>
      </header>

      {/* Honest offline & sync queue status bar */}
      <SyncStatusBar
        t={t}
        isOnline={isOnline}
        operations={userOfflineOps}
        syncing={syncingQueue}
        lastSyncMs={lastSyncMs}
        onRetryAll={() => {
          if (!currentUser) return;
          setOfflineOps(markAllFailedForRetry(currentUser.uid));
          void syncOfflineQueue();
        }}
        onRetryOne={(opId) => {
          setOfflineOps(markOperationRetryNow(opId));
          void syncOfflineQueue();
        }}
        onRemoveOne={(opId) => {
          setOfflineOps(removeOperation(opId));
        }}
      />

      {/* Explicit Preview vs Firebase Banner / Firestore Diagnostic Error Banner */}
      {authMode === 'preview' && (
        <div
          role="status"
          className="px-4 py-1.5 bg-warn-soft border-b border-warn/30 text-xs text-warn font-medium flex flex-wrap items-center justify-between gap-2"
        >
          <span>
            Preview Mode (Local Browser Storage) — data stays on this device only and is NOT synced to Firebase project{' '}
            <strong className="font-mono">{firebaseConfig.projectId}</strong>.
          </span>
        </div>
      )}

      {authMode === 'firebase' && firestoreBannerError && (
        <div
          role="alert"
          className="px-4 py-2.5 bg-danger-soft border-b border-danger/30 text-xs text-danger flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <div className="font-bold">
                Firestore read error ({firestoreBannerError.code}): {firestoreBannerError.message}
              </div>
              <div className="text-ink">{firestoreBannerError.recoveryHint}</div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleForceRefreshPermissions()}
              className="min-h-[34px] px-3 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
            >
              Refresh Permissions
            </button>
            <button
              type="button"
              onClick={() => {
                setFirestoreBannerError(null);
                setSubscriptionRetryNonce((n) => n + 1);
              }}
              className="min-h-[34px] px-3 rounded-lg border border-line bg-surface text-ink text-xs font-semibold hover:bg-surface-muted"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 min-w-0 flex flex-col pb-[60px] md:pb-0">
        {activeTab === 'shops' && (
          <div className="flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[440px_1fr] lg:h-[calc(100dvh-56px)] lg:max-h-[calc(100dvh-56px)] lg:overflow-hidden">
            {/* Left column: Toolbar + Shop list */}
            <div
              className={`flex flex-col min-h-0 border-r border-line bg-surface lg:h-full lg:overflow-hidden ${
                mobileView === 'map' ? 'hidden lg:flex' : 'flex'
              }`}
            >
              <div className="p-4 space-y-3 border-b border-line shrink-0">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs text-ink-muted flex items-center gap-1.5">
                    <span className="font-semibold text-ink">
                      {isAdmin ? t.adminRole : t.salesmanRole}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{counts.all} {t.shops.toLowerCase()}</span>
                    {authMode === 'preview' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={() => handleSwitchPreviewRole(isAdmin ? 'salesman' : 'admin')}
                          className="text-brand font-semibold underline underline-offset-2"
                        >
                          {t.switchRole}: {isAdmin ? t.salesmanRole : t.adminRole}
                        </button>
                      </>
                    )}
                  </div>

                  {/* Mobile List/Map toggle */}
                  <div className="flex lg:hidden items-center gap-1 p-0.5 rounded-lg bg-surface-muted">
                    <button
                      type="button"
                      onClick={() => setMobileView('list')}
                      aria-label={t.list}
                      className="min-h-[34px] px-2.5 rounded-md bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1 shadow-xs"
                    >
                      <List className="h-3.5 w-3.5" />
                      <span>{t.list}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileView('map')}
                      aria-label={t.map}
                      className="min-h-[34px] px-2.5 rounded-md text-ink-muted text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <MapIcon className="h-3.5 w-3.5" />
                      <span>{t.map}</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <Search className="h-4 w-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={t.searchPlaceholder}
                      aria-label={t.searchPlaceholder}
                      className="h-11 w-full rounded-xl border border-line bg-canvas pl-10 pr-3.5 text-sm text-ink placeholder:text-ink-muted/70 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleExportFilteredShopsCsv}
                    disabled={filteredShops.length === 0}
                    aria-label={`${t.exportShopsCsv} (${filteredShops.length})`}
                    title={`${t.exportShopsCsv} (${filteredShops.length})`}
                    className="h-11 shrink-0 px-3 rounded-xl border border-line bg-surface hover:bg-surface-muted disabled:opacity-45 disabled:cursor-not-allowed text-ink text-xs font-semibold inline-flex items-center gap-1.5 transition-colors focus:outline-none focus:ring-2 focus:ring-brand/30"
                  >
                    <Download className="h-4 w-4 text-brand shrink-0" />
                    <span>{t.exportShopsCsv}</span>
                    <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                      ({filteredShops.length})
                    </span>
                  </button>
                </div>

                {/* Interactive shop visibility tabs (no approval workflow) */}
                <div
                  className={`grid ${isAdmin ? 'grid-cols-3' : 'grid-cols-2'} gap-1 p-1 rounded-xl bg-surface-muted`}
                  role="tablist"
                  aria-label="Shop visibility filters"
                >
                  {(isAdmin
                    ? [
                        { key: 'all' as StatusFilter, label: t.all, count: counts.all },
                        { key: 'active' as StatusFilter, label: t.active, count: counts.active },
                        { key: 'inactive' as StatusFilter, label: 'Inactive', count: counts.inactive },
                      ]
                    : [
                        { key: 'all' as StatusFilter, label: t.all, count: counts.all },
                        { key: 'active' as StatusFilter, label: t.active, count: counts.active },
                      ]
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      role="tab"
                      aria-selected={statusFilter === item.key}
                      onClick={() => setStatusFilter(item.key)}
                      className={`min-h-[36px] px-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap truncate tabular-nums ${
                        statusFilter === item.key
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {item.label} {item.count}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-line">
                {loadingShops ? (
                  <div className="p-8 text-center text-sm text-ink-muted">Loading...</div>
                ) : authMode === 'firebase' &&
                  collectionDiagnosticsMap.shops &&
                  collectionDiagnosticsMap.shops.errorCode ? (
                  <div className="p-6 text-center space-y-3" role="alert">
                    <AlertTriangle className="h-8 w-8 text-danger mx-auto" />
                    <div className="text-base font-bold text-danger">
                      Could not load shops ({collectionDiagnosticsMap.shops.errorCode})
                    </div>
                    <p className="text-xs text-ink leading-relaxed max-w-sm mx-auto">
                      {collectionDiagnosticsMap.shops.errorMessage}
                    </p>
                    {collectionDiagnosticsMap.shops.recoveryHint && (
                      <p className="text-xs text-ink-muted leading-relaxed max-w-sm mx-auto">
                        {collectionDiagnosticsMap.shops.recoveryHint}
                      </p>
                    )}
                    <div className="flex items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleForceRefreshPermissions()}
                        className="min-h-[38px] px-3.5 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover"
                      >
                        Refresh Permissions
                      </button>
                      <button
                        type="button"
                        onClick={() => setSubscriptionRetryNonce((n) => n + 1)}
                        className="min-h-[38px] px-3.5 rounded-lg border border-line bg-surface text-ink text-xs font-semibold hover:bg-surface-muted"
                      >
                        Retry
                      </button>
                    </div>
                  </div>
                ) : filteredShops.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <Store className="h-8 w-8 text-ink-muted/50 mx-auto" />
                    <div className="text-base font-bold text-ink">{t.noShopsTitle}</div>
                    <p className="text-xs text-ink-muted leading-relaxed max-w-xs mx-auto">
                      {t.noShopsSubtitle}
                    </p>
                  </div>
                ) : (
                  filteredShops.map((shop) => {
                    const isSelected = selectedShopId === shop.id;
                    const addr = formatShopAddress(shop);
                    const safePhoto = isShopPhotoRef(shop.photoUrl)
                      ? photoDataMap[shop.id] || ''
                      : isSafePhotoUrl(shop.photoUrl)
                        ? shop.photoUrl
                        : '';
                    const canEdit = isAdmin || shop.createdByUid === currentUser.uid;
                    const shopActive = isShopActiveForDisplay(shop);

                    return (
                      <article
                        key={shop.id}
                        className={`p-4 transition-colors ${isSelected ? 'bg-brand-soft/45' : 'bg-surface hover:bg-canvas/70'}`}
                      >
                        <div className="flex items-start gap-3">
                          {safePhoto ? (
                            <img
                              src={safePhoto}
                              alt={shop.shopName}
                              referrerPolicy="no-referrer"
                              className="h-14 w-14 rounded-xl object-cover border border-line shrink-0"
                            />
                          ) : (
                            <div className="h-14 w-14 rounded-xl bg-surface-muted border border-line flex items-center justify-center shrink-0 text-brand">
                              <Store className="h-5 w-5" />
                            </div>
                          )}

                          <div className="min-w-0 flex-1 space-y-1">
                            <button
                              type="button"
                              onClick={() => setSelectedShopId(shop.id)}
                              className="text-left w-full"
                            >
                              <h2 className="text-base font-bold text-ink leading-snug truncate">
                                {shop.shopName}
                              </h2>
                            </button>

                            <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span>{shop.ownerName}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{shop.phone}</span>
                            </div>

                            {addr && (
                              <div className="text-xs text-ink-muted leading-snug">
                                {addr}
                              </div>
                            )}

                            <div className="text-xs flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5">
                              <span
                                className={`font-semibold ${
                                  shopActive ? 'text-ok' : 'text-ink-muted'
                                }`}
                              >
                                {shopActive ? t.active : 'Inactive'}
                              </span>
                              <span className="text-ink-muted" aria-hidden="true">·</span>
                              <span className="text-ink-muted font-mono tabular-nums">
                                ±{shop.gpsAccuracyM} m
                              </span>
                              {shop.addressStatus === 'pending_geocode' && (
                                <>
                                  <span className="text-ink-muted" aria-hidden="true">·</span>
                                  <span className="text-warn font-medium">{t.pendingGeocode}</span>
                                </>
                              )}
                              {shop.offlinePending && (
                                <>
                                  <span className="text-ink-muted" aria-hidden="true">·</span>
                                  <span className="text-warn font-medium">{t.syncPending}</span>
                                </>
                              )}
                              {isAdmin && (
                                <>
                                  <span className="text-ink-muted" aria-hidden="true">·</span>
                                  <span className="text-ink-muted">{shop.createdByName}</span>
                                </>
                              )}
                            </div>

                            {shop.remarks && (
                              <p className="text-xs text-ink-muted italic pt-0.5 line-clamp-2">
                                {shop.remarks}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Functional action row */}
                        <div className="mt-3 space-y-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <GoogleMapsNavButton
                              coordinates={{ lat: shop.lat, lng: shop.lng }}
                              shopName={shop.shopName}
                              label={t.navigateGoogleMaps}
                              unavailableMessage={t.locationUnavailableGps}
                              compact
                              showUnavailableHint
                            />

                            <button
                              type="button"
                              onClick={() => {
                                setSelectedShopId(shop.id);
                                setMobileView('map');
                              }}
                              className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <MapPin className="h-3.5 w-3.5 text-brand shrink-0" />
                              <span>{t.map}</span>
                            </button>

                            {!isAdmin && (
                              <button
                                type="button"
                                onClick={() => {
                                  const rt = salesmanRoutes.find(
                                    (r) => r.id === shop.routeId || r.shopIds.includes(shop.id),
                                  ) || null;
                                  setPendingInvoiceTarget({ shop, route: rt });
                                  setActiveTab('my_sales');
                                }}
                                className="min-h-[38px] px-3 rounded-lg bg-ok/15 text-ok text-xs font-semibold hover:bg-ok hover:text-white inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Receipt className="h-3.5 w-3.5 shrink-0" />
                                <span>Invoice</span>
                              </button>
                            )}

                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingShop(shop);
                                  setFormOpen(true);
                                }}
                                aria-label={`${t.editShop} ${shop.shopName}`}
                                className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5 whitespace-nowrap"
                              >
                                <Edit3 className="h-3.5 w-3.5 shrink-0" />
                                <span>Edit</span>
                              </button>
                            )}

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleToggleShopActive(shop)}
                                aria-label={`${shopActive ? 'Deactivate' : 'Activate'} ${shop.shopName}`}
                                title={shopActive ? 'Mark Inactive' : 'Mark Active'}
                                className="min-h-[38px] min-w-[38px] rounded-lg border border-line bg-surface text-ink-muted hover:text-brand hover:bg-brand-soft inline-flex items-center justify-center shrink-0"
                              >
                                <Power className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => void openShopHistory(shop)}
                                aria-label={`${t.shopHistoryTitle} ${shop.shopName}`}
                                title={t.shopHistoryTitle}
                                className="min-h-[38px] min-w-[38px] rounded-lg border border-line bg-surface text-ink-muted hover:text-brand hover:bg-brand-soft inline-flex items-center justify-center shrink-0"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => handleDeleteShop(shop)}
                                aria-label={`${t.deleteShop} ${shop.shopName}`}
                                className="min-h-[38px] min-w-[38px] ml-auto rounded-lg text-ink-muted hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center shrink-0"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right column: Full-height Bengaluru Map */}
            <div
              className={`relative bg-surface-muted lg:h-full ${
                mobileView === 'map'
                  ? 'block h-[calc(100dvh-116px)] w-full'
                  : 'hidden lg:block'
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

              <ShopDirectoryMap
                key={`omap-${mobileView}`}
                shops={filteredShops}
                selectedShopId={selectedShopId}
                onSelectShop={(id) => setSelectedShopId(id)}
                t={t}
                isAdmin={isAdmin}
                routes={isAdmin ? routes : undefined}
                visits={isAdmin ? visits : undefined}
              />
            </div>
          </div>
        )}

        {activeTab === 'today' && !isAdmin && (
          <TodayRouteView
            t={t}
            routes={salesmanRoutes}
            shops={visibleBaseShops}
            visits={salesmanVisits}
            salesByVisitId={salesByVisitId}
            activeVisitLock={activeVisitLock}
            onVisitAction={handleVisitAction}
            onOpenSale={(visit, existingSale) =>
              setSaleModalState({ visit, existingSale })
            }
            onNewInvoice={(shop, route) => {
              setPendingInvoiceTarget({ shop, route });
              setActiveTab('my_sales');
            }}
          />
        )}

        {(activeTab === 'my_sales' || activeTab === 'my_stock') && !isAdmin && (
          <Suspense
            fallback={
              <div className="mx-auto max-w-4xl p-8 text-center text-sm text-ink-muted">
                Loading Mobile Billing &amp; Stock…
              </div>
            }
          >
            <SalesmanDistributorView
              mode={activeTab === 'my_sales' ? 'sales' : 'stock'}
              authMode={authMode}
              currentUser={currentUser}
              shops={visibleBaseShops}
              routes={salesmanRoutes}
              lang={lang}
              initialInvoiceShop={pendingInvoiceTarget?.shop ?? null}
              initialInvoiceRoute={pendingInvoiceTarget?.route ?? null}
              onClearInitialShop={() => setPendingInvoiceTarget(null)}
            />
          </Suspense>
        )}

        {activeTab === 'routes' && isAdmin && (
          <RoutesAdminView
            t={t}
            routes={routes}
            shops={shops}
            users={teamUsers}
            visits={visits}
            salesByVisitId={salesByVisitId}
            onSaveRoute={handleSaveRoute}
            onDeleteRoute={handleDeleteRoute}
            onEditSale={(visit, existingSale) =>
              setSaleModalState({ visit, existingSale })
            }
            onViewSaleHistory={(visit, sale) => void openSaleHistory(visit, sale)}
          />
        )}

        {activeTab === 'sheet' && (
          <SheetView
            t={t}
            role={operationalRole}
            currentUid={currentUser.uid}
            visits={
              authMode === 'firebase'
                ? mergeRecordsById(paginatedVisits, isAdmin ? visits : salesmanVisits)
                : isAdmin
                  ? visits
                  : salesmanVisits
            }
            sales={
              authMode === 'firebase'
                ? mergeRecordsById(paginatedSales, sales)
                : sales
            }
            routes={isAdmin ? routes : salesmanRoutes}
            shops={visibleBaseShops}
            users={teamUsers}
            offlineOperations={userOfflineOps}
            loadingRecords={authMode === 'firebase' && sheetLoading}
            loadError={authMode === 'firebase' ? sheetLoadError : null}
            recordsTruncated={authMode === 'firebase' && sheetTruncated}
            onReloadRecords={
              authMode === 'firebase' ? () => setSheetReloadToken((n) => n + 1) : undefined
            }
            onEditSale={(visit, existingSale) =>
              setSaleModalState({ visit, existingSale })
            }
            onViewSaleHistory={(visit, sale) => void openSaleHistory(visit, sale)}
          />
        )}

        {activeTab === 'business' && isAdmin && (
          <Suspense
            fallback={
              <div className="mx-auto max-w-6xl p-8 text-center text-sm text-ink-muted">
                Loading Business Suite…
              </div>
            }
          >
            <BusinessSuiteView
              lang={lang}
              shops={visibleBaseShops}
              routes={routes}
              visits={
                authMode === 'firebase'
                  ? mergeRecordsById(paginatedVisits, visits)
                  : visits
              }
              saleEntries={
                authMode === 'firebase'
                  ? mergeRecordsById(paginatedSales, sales)
                  : sales
              }
              users={teamUsers}
              actorUid={currentUser.uid}
              actorName={currentUser.displayName}
              onDrillToSheet={() => setActiveTab('sheet')}
            />
          </Suspense>
        )}

        {activeTab === 'team' && isAdmin && (
          <TeamView
            t={t}
            currentUser={currentUser}
            organizationId={activeOrganizationId}
            users={teamUsers}
            routes={routes}
            shopCountsByUid={shopCountsByUid}
            provisioningNotice={teamProvisioningNotice}
            adminProvisioningEnabled={authMode === 'preview' ? true : serverAdminProvisioningEnabled}
            onUpdateRole={handleUpdateUserRole}
            onToggleActive={handleToggleUserActive}
            onRejectUser={handleRejectUser}
            onOpenRoutes={() => setActiveTab('routes')}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            t={t}
            user={currentUser}
            authMode={authMode}
            lang={lang}
            isOnline={isOnline}
            offlineQueueCount={unsyncedCount}
            organizationId={activeOrganizationId}
            provisioning={provisioningDiagnosis}
            collectionDiagnostics={collectionDiagnosticsList}
            onForceRefreshPermissions={handleForceRefreshPermissions}
            onRunServerReadCheck={handleRunServerReadCheck}
            onChangeLang={handleChangeLang}
            onSwitchPreviewRole={handleSwitchPreviewRole}
            onSyncOfflineQueue={() => {
              if (!currentUser) return;
              setOfflineOps(markAllFailedForRetry(currentUser.uid));
              void syncOfflineQueue();
            }}
            onSignOut={handleSignOut}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (60px height, <=15% total sticky with 56px top bar) */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-[60px] pb-safe bg-surface/95 backdrop-blur-md border-t border-line grid grid-cols-6"
      >
        {!isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('today')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
              activeTab === 'today' ? 'text-brand' : 'text-ink-muted'
            }`}
          >
            <CalendarCheck className="h-5 w-5" />
            <span className="truncate">{t.todayRoute}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('shops')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
            activeTab === 'shops' ? 'text-brand' : 'text-ink-muted'
          }`}
        >
          <Store className="h-5 w-5" />
          <span className="truncate">{t.shops}</span>
        </button>
        {!isAdmin && (
          <>
            <button
              type="button"
              onClick={() => setActiveTab('my_sales')}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                activeTab === 'my_sales' ? 'text-brand' : 'text-ink-muted'
              }`}
            >
              <Receipt className="h-5 w-5" />
              <span className="truncate">Sales</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('my_stock')}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
                activeTab === 'my_stock' ? 'text-brand' : 'text-ink-muted'
              }`}
            >
              <Package className="h-5 w-5" />
              <span className="truncate">Stock</span>
            </button>
          </>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('routes')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
              activeTab === 'routes' ? 'text-brand' : 'text-ink-muted'
            }`}
          >
            <RouteIcon className="h-5 w-5" />
            <span className="truncate">{t.routes}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('sheet')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold transition-colors ${
            activeTab === 'sheet' ? 'text-brand' : 'text-ink-muted'
          }`}
        >
          <FileSpreadsheet className="h-5 w-5" />
          <span className="truncate">{t.sheet}</span>
        </button>
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('business')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
              activeTab === 'business' ? 'text-brand' : 'text-ink-muted'
            }`}
          >
            <Briefcase className="h-5 w-5" />
            <span className="truncate">{(BUSINESS_TRANSLATIONS[lang] ?? BUSINESS_TRANSLATIONS.en).businessTab}</span>
          </button>
        )}
        {isAdmin && (
          <button
            type="button"
            onClick={() => setActiveTab('team')}
            className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
              activeTab === 'team' ? 'text-brand' : 'text-ink-muted'
            }`}
          >
            <Users className="h-5 w-5" />
            <span>{t.team}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveTab('settings')}
          className={`flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold transition-colors ${
            activeTab === 'settings' ? 'text-brand' : 'text-ink-muted'
          }`}
        >
          <Settings className="h-5 w-5" />
          <span>{t.settings}</span>
        </button>
      </nav>

      {/* Add / Edit Shop Modal */}
      {formOpen && (
        <ShopFormModal
          t={t}
          role={operationalRole}
          existingShops={visibleBaseShops}
          permittedRoutes={isAdmin ? routes : salesmanRoutes}
          editingShop={editingShop}
          initialPhotoSrc={
            editingShop
              ? isShopPhotoRef(editingShop.photoUrl)
                ? photoDataMap[editingShop.id] || ''
                : editingShop.photoUrl
              : undefined
          }
          onClose={() => {
            setFormOpen(false);
            setEditingShop(null);
          }}
          onSave={handleSaveShop}
        />
      )}

      {/* Sale Entry Modal */}
      {saleModalState && (
        <SaleEntryModal
          t={t}
          role={operationalRole}
          visit={saleModalState.visit}
          existingSale={saleModalState.existingSale}
          onClose={() => setSaleModalState(null)}
          onSave={(draft) =>
            handleSaveSaleEntry(saleModalState.visit, saleModalState.existingSale, draft)
          }
        />
      )}

      {/* Change History Modal (Admin) */}
      {historyModalState && (
        <ChangeLogModal
          t={t}
          heading={historyModalState.heading}
          subtitle={historyModalState.subtitle}
          items={historyModalState.items}
          loading={historyModalState.loading}
          onClose={() => setHistoryModalState(null)}
        />
      )}

      {/* Subtle toast feedback */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-[1300] px-4 py-2.5 rounded-xl bg-ink text-white text-xs font-semibold shadow-lg whitespace-nowrap"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <KaravaliFieldApp />
    </ErrorBoundary>
  );
}
