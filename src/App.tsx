import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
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
  Briefcase,
  CalendarCheck,
  Check,
  Clock,
  Edit3,
  FileSpreadsheet,
  History,
  List,
  LogOut,
  Map as MapIcon,
  MapPin,
  Navigation,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Route as RouteIcon,
  Search,
  Settings,
  Store,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './firebase';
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
  UserRole,
  VisitFlagReason,
  VisitRecord,
} from './types';
import { LANGUAGE_OPTIONS, TRANSLATIONS } from './i18n/translations';
import { BUSINESS_TRANSLATIONS } from './i18n/businessTranslations';
import { SAMPLE_USERS } from './data/sampleData';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { buildNavigationLink, detectNavPlatform, formatShopAddress } from './utils/geo';
import { estimateDataUrlBytes, MAX_PHOTO_BYTES } from './utils/image';
import { generateClientId, isSafePhotoUrl, isShopPhotoRef, makeShopPhotoRef } from './utils/validation';
import {
  computeAssignedSalesmanUidsByShop,
  getIndiaDateString,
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

const BusinessSuiteView = lazy(() => import('./components/business/BusinessSuiteView'));
const SalesmanDistributorView = lazy(() => import('./components/SalesmanDistributorView'));

type ActiveTab = 'today' | 'shops' | 'my_sales' | 'my_stock' | 'routes' | 'sheet' | 'business' | 'team' | 'settings';
type StatusFilter = 'all' | ShopStatus;
type MobileViewMode = 'list' | 'map';

function tsToMs(val: unknown): number {
  if (val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'number') return val;
  return Date.now();
}

function docToShop(id: string, data: Record<string, unknown>): Shop {
  return {
    id,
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
    status:
      data.status === 'approved' || data.status === 'rejected'
        ? data.status
        : 'pending_approval',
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
    name: String(data.name || ''),
    salesmanUid: String(data.salesmanUid || ''),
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
  const [rejectingShopId, setRejectingShopId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const navPlatform = useMemo(() => detectNavPlatform(), []);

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

  // Auth readiness gate for Firebase
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser: FirebaseUser | null) => {
      if (!fbUser) {
        setAuthReady(true);
        return;
      }

      try {
        const isBootstrappedAdmin =
          Boolean(BOOTSTRAP_ADMIN_EMAIL) &&
          fbUser.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() &&
          fbUser.emailVerified;

        const userRef = doc(db, 'users', fbUser.uid);
        let role: UserRole = isBootstrappedAdmin ? 'admin' : 'salesman';
        let active = isBootstrappedAdmin;
        let displayName = fbUser.displayName || fbUser.email?.split('@')[0] || 'User';
        let phone = '';

        const userSnap = await getDoc(userRef);
        if (userSnap.exists()) {
          const data = userSnap.data();
          role = data.role === 'admin' || isBootstrappedAdmin ? 'admin' : 'salesman';
          active = isBootstrappedAdmin || data.active === true;
          displayName = String(data.displayName || displayName);
          phone = String(data.phone || '');
        } else {
          await setDoc(userRef, {
            uid: fbUser.uid,
            email: fbUser.email || '',
            displayName: displayName.slice(0, 100),
            phone: '',
            role,
            active: isBootstrappedAdmin,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        if (isBootstrappedAdmin) {
          const adminDoc = doc(db, 'admins', fbUser.uid);
          const adminSnap = await getDoc(adminDoc);
          if (!adminSnap.exists()) {
            await setDoc(adminDoc, {
              uid: fbUser.uid,
              email: fbUser.email || BOOTSTRAP_ADMIN_EMAIL,
              grantedAt: serverTimestamp(),
            });
          }
        }

        setCurrentUser({
          uid: fbUser.uid,
          email: fbUser.email || '',
          displayName,
          phone,
          role,
          active,
        });
        setAuthMode('firebase');
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error('Firebase user profile load error:', msg);
        setAuthError(
          `Signed in with Google, but Firestore could not load your profile (${msg}). Make sure Firestore Database is created in Firebase project "karavali-feild-route" and the rules from firestore.rules are published.`,
        );
      } finally {
        setAuthReady(true);
      }
    });

    return unsubscribe;
  }, []);

  // Clear all protected in-memory state when a user is inactive/disabled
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
  }, []);

  // Reactive (error-driven, non-polling) check when a protected listener emits permission-denied
  const verifyActiveOnPermissionDenied = useCallback(
    async (error: unknown, operationType: OperationType, path: string) => {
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
    [authMode, currentUser, clearProtectedState],
  );

  // Live Firestore subscriptions when signed in with Firebase and approved
  useEffect(() => {
    if (!authReady || authMode !== 'firebase' || !currentUser) return;
    if (!currentUser.active && currentUser.role !== 'admin') {
      clearProtectedState();
      setLoadingShops(false);
      return;
    }

    setLoadingShops(true);
    const unsubs: (() => void)[] = [];

    if (currentUser.role === 'admin') {
      const shopsQuery = query(collection(db, 'shops'), limit(200));
      unsubs.push(
        onSnapshot(
          shopsQuery,
          (snap) => {
            const list = snap.docs
              .map((d) => docToShop(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
            setShops(list);
            setLoadingShops(false);
          },
          (error) => {
            setLoadingShops(false);
            void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'shops');
          },
        ),
      );
    } else {
      // Salesman reads only own shops AND shops on currently assigned routes
      let ownShops: Shop[] = [];
      let assignedShops: Shop[] = [];
      const emitMerged = () => {
        const merged = new Map<string, Shop>();
        for (const s of ownShops) merged.set(s.id, s);
        for (const s of assignedShops) merged.set(s.id, s);
        setShops(Array.from(merged.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs));
        setLoadingShops(false);
      };

      const ownQuery = query(
        collection(db, 'shops'),
        where('createdByUid', '==', currentUser.uid),
        limit(200),
      );
      const assignedQuery = query(
        collection(db, 'shops'),
        where('assignedSalesmanUids', 'array-contains', currentUser.uid),
        limit(200),
      );

      unsubs.push(
        onSnapshot(
          ownQuery,
          (snap) => {
            ownShops = snap.docs.map((d) => docToShop(d.id, d.data() as Record<string, unknown>));
            emitMerged();
          },
          (error) => {
            setLoadingShops(false);
            handleFirestoreError(error, OperationType.LIST, 'shops');
          },
        ),
      );
      unsubs.push(
        onSnapshot(
          assignedQuery,
          (snap) => {
            assignedShops = snap.docs.map((d) => docToShop(d.id, d.data() as Record<string, unknown>));
            emitMerged();
          },
          (error) => {
            setLoadingShops(false);
            handleFirestoreError(error, OperationType.LIST, 'shops');
          },
        ),
      );
    }

    // Routes subscription
    const routesQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'routes'), limit(100))
        : query(
            collection(db, 'routes'),
            where('salesmanUid', '==', currentUser.uid),
            limit(50),
          );
    unsubs.push(
      onSnapshot(
        routesQuery,
        (snap) => {
          setRoutes(
            snap.docs
              .map((d) => docToRoute(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => a.name.localeCompare(b.name)),
          );
        },
        (error) => handleFirestoreError(error, OperationType.LIST, 'routes'),
      ),
    );

    // Visits subscription
    const visitsQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'visits'), limit(300))
        : query(
            collection(db, 'visits'),
            where('salesmanUid', '==', currentUser.uid),
            limit(200),
          );
    unsubs.push(
      onSnapshot(
        visitsQuery,
        (snap) => {
          setVisits(
            snap.docs
              .map((d) => docToVisit(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
          );
        },
        (error) => {
          void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'visits');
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

    // Sale entries subscription (admin all, salesman own)
    const salesQuery =
      currentUser.role === 'admin'
        ? query(collection(db, 'saleEntries'), limit(500))
        : query(
            collection(db, 'saleEntries'),
            where('salesmanUid', '==', currentUser.uid),
            limit(300),
          );
    unsubs.push(
      onSnapshot(
        salesQuery,
        (snap) => {
          setSales(
            snap.docs
              .map((d) => docToSaleEntry(d.id, d.data() as Record<string, unknown>))
              .sort((a, b) => b.updatedAtMs - a.updatedAtMs),
          );
        },
        (error) => {
          void verifyActiveOnPermissionDenied(error, OperationType.LIST, 'saleEntries');
        },
      ),
    );

    let active = true;
    if (currentUser.role === 'admin') {
      getDocs(query(collection(db, 'users'), limit(100)))
        .then((snap) => {
          if (!active) return;
          setTeamUsers(
            snap.docs.map((d) => {
              const data = d.data();
              return {
                uid: d.id,
                email: String(data.email || ''),
                displayName: String(data.displayName || ''),
                phone: String(data.phone || ''),
                role: data.role === 'admin' ? 'admin' : 'salesman',
                active: data.active === true,
              };
            }),
          );
        })
        .catch((error) => handleFirestoreError(error, OperationType.LIST, 'users'));
    } else {
      setTeamUsers([currentUser]);
    }

    return () => {
      active = false;
      unsubs.forEach((u) => u());
    };
  }, [authReady, authMode, currentUser, clearProtectedState, verifyActiveOnPermissionDenied]);

  // Complete cursor-paginated load for Sheet & Daily Closeout (eliminates 300/500 truncation).
  // Uses orderBy(documentId()) + startAfter(cursor) so legacy docs missing routeDate/updatedAt are included.
  useEffect(() => {
    if (!authReady || authMode !== 'firebase' || !currentUser || activeTab !== 'sheet') return;
    if (!currentUser.active && currentUser.role !== 'admin') return;

    let cancelled = false;
    setSheetLoading(true);
    setSheetLoadError(null);
    setSheetTruncated(false);

    const isAdminUser = currentUser.role === 'admin';
    const uid = currentUser.uid;

    const loadVisits = fetchAllCursorPages<VisitRecord, QueryDocumentSnapshot>({
      pageSize: 250,
      fetchPage: async (cursor, pageSize) => {
        const constraints = isAdminUser
          ? [orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)]
          : [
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
          ? [orderBy(documentId()), ...(cursor ? [startAfter(cursor)] : []), limit(pageSize)]
          : [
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
        const msg = err instanceof Error ? err.message : String(err);
        setSheetLoadError(msg);
        void verifyActiveOnPermissionDenied(err, OperationType.LIST, 'visits/saleEntries');
      })
      .finally(() => {
        if (!cancelled) setSheetLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, authMode, currentUser, activeTab, sheetReloadToken, verifyActiveOnPermissionDenied]);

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
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: unknown }).code) : '';
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `Domain "${window.location.hostname}" is not authorized yet. Add it in Firebase Console → Authentication → Settings → Authorized domains.`,
        );
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'Google Sign-In is not enabled yet. Enable Google under Firebase Console → Authentication → Sign-in method.',
        );
      } else if (code === 'auth/popup-blocked') {
        setAuthError('Popup was blocked by the browser. Please allow popups for this site and try again.');
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError('Sign-in popup was closed before completing.');
      } else {
        setAuthError(
          err instanceof Error ? err.message : 'Google sign-in was cancelled or blocked.',
        );
      }
    } finally {
      setSigningIn(false);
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

  const handleRefreshApprovalStatus = async () => {
    if (authMode !== 'firebase' || !currentUser) return;
    setCheckingApproval(true);
    try {
      const snap = await getDoc(doc(db, 'users', currentUser.uid));
      if (!snap.exists()) {
        showToast(t.waitingApprovalStillPending);
        return;
      }
      const data = snap.data();
      const nextRole: UserRole = data.role === 'admin' ? 'admin' : 'salesman';
      const nextActive = data.active === true || nextRole === 'admin';
      setCurrentUser((prev) =>
        prev
          ? {
              ...prev,
              role: nextRole,
              active: nextActive,
              displayName: String(data.displayName || prev.displayName),
              phone: String(data.phone || prev.phone),
            }
          : prev,
      );
      if (!nextActive) {
        showToast(t.waitingApprovalStillPending);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `users/${currentUser.uid}`);
    } finally {
      setCheckingApproval(false);
    }
  };

  const handleSignOut = async () => {
    if (currentUser) {
      const summary = summarizeQueueForUser(currentUser.uid, offlineOps);
      if (summary.totalUnsynced > 0) {
        if (!window.confirm(t.syncSignOutWarning)) {
          return;
        }
      }
      clearSyncedForUserOnLogout(currentUser.uid);
    }
    if (authMode === 'firebase') {
      await firebaseSignOut(auth);
    }
    setOfflineOps(loadOfflineOperations());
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
                  status: currentUser.role === 'admin' ? 'approved' : 'pending_approval',
                  createdByUid: currentUser.uid,
                  createdByName: currentUser.displayName,
                  createdByRole: currentUser.role,
                  approvedByUid: currentUser.role === 'admin' ? currentUser.uid : '',
                  rejectionReason: '',
                  assignedSalesmanUids: [],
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
  }, [isOnline, authMode, currentUser, t.syncConflictNote]);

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
      (currentUser.role === 'admin' || candidateRoute.salesmanUid === currentUser.uid)
        ? candidateRoute
        : undefined;

    if (draft.routeId && !permittedSelectedRoute) {
      throw new Error('Selected route is not permitted for your account.');
    }

    // Phase 5.5: Immediate active availability when created on a permitted route (even by salesman).
    const initialStatus: ShopStatus =
      isEditing && editingShop
        ? editingShop.status
        : currentUser.role === 'admin' || Boolean(permittedSelectedRoute)
          ? 'approved'
          : 'pending_approval';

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
          ? [permittedSelectedRoute.salesmanUid]
          : [];

    const shopRecord: Shop = {
      id: shopId,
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
      createdByRole: editingShop ? editingShop.createdByRole : currentUser.role,
      approvedByUid:
        editingShop ? editingShop.approvedByUid : initialStatus === 'approved' ? currentUser.uid : '',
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
              shopId: editingShop.id,
              shopName: shopRecord.shopName,
              changedByUid: currentUser.uid,
              changedByName: currentUser.displayName,
              changedByRole: currentUser.role,
              changes: shopChanges,
              changedAt: serverTimestamp(),
            });
          }
        } else {
          batch.set(doc(db, 'shops', shopId), {
            id: shopId,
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
            status: initialStatus,
            createdByUid: currentUser.uid,
            createdByName: currentUser.displayName,
            createdByRole: currentUser.role,
            approvedByUid: initialStatus === 'approved' ? currentUser.uid : '',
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
          shopId: editingShop.id,
          shopName: localRecord.shopName,
          changedByUid: currentUser.uid,
          changedByName: currentUser.displayName,
          changedByRole: currentUser.role,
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
          shopId: localRecord.id,
          shopName: localRecord.shopName,
          changedByUid: currentUser.uid,
          changedByName: currentUser.displayName,
          changedByRole: currentUser.role,
          changes: [
            {
              field: 'created',
              oldValue: '',
              newValue: permittedSelectedRoute
                ? `Active on route ${permittedSelectedRoute.name}`
                : localRecord.status,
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
    showToast(initialStatus === 'approved' ? t.shopSavedApproved : t.shopSavedPending);
  };

  const handleApproveShop = async (shop: Shop) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    if (authMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'shops', shop.id), {
          status: 'approved',
          approvedByUid: currentUser.uid,
          rejectionReason: '',
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `shops/${shop.id}`);
      }
    } else {
      setShops((prev) => {
        const next = prev.map((s) =>
          s.id === shop.id
            ? { ...s, status: 'approved' as ShopStatus, approvedByUid: currentUser.uid, rejectionReason: '', updatedAtMs: Date.now() }
            : s,
        );
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    showToast(t.shopApprovedToast);
  };

  const handleRejectShop = async (shop: Shop) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    const reason = rejectionReason.trim().slice(0, 240);
    if (authMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'shops', shop.id), {
          status: 'rejected',
          approvedByUid: currentUser.uid,
          rejectionReason: reason,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `shops/${shop.id}`);
      }
    } else {
      setShops((prev) => {
        const next = prev.map((s) =>
          s.id === shop.id
            ? { ...s, status: 'rejected' as ShopStatus, approvedByUid: currentUser.uid, rejectionReason: reason, updatedAtMs: Date.now() }
            : s,
        );
        saveStoredJson(PREVIEW_SHOPS_KEY, next);
        return next;
      });
    }
    setRejectingShopId(null);
    setRejectionReason('');
    showToast(t.shopRejectedToast);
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
    if (authMode === 'firebase') {
      try {
        const member = teamUsers.find((u) => u.uid === uid);
        const batch = writeBatch(db);
        batch.update(doc(db, 'users', uid), { role, updatedAt: serverTimestamp() });
        if (role === 'admin') {
          batch.set(doc(db, 'admins', uid), {
            uid,
            email: member?.email || '',
            grantedAt: serverTimestamp(),
          });
        } else {
          batch.delete(doc(db, 'admins', uid));
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    }
    setTeamUsers((prev) => {
      const next = prev.map((u) => (u.uid === uid ? { ...u, role } : u));
      if (authMode === 'preview') saveStoredJson(PREVIEW_USERS_KEY, next);
      return next;
    });
  };

  const handleToggleUserActive = async (uid: string, active: boolean) => {
    if (!currentUser || currentUser.role !== 'admin') return;
    if (authMode === 'firebase') {
      try {
        await updateDoc(doc(db, 'users', uid), { active, updatedAt: serverTimestamp() });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
      }
    }
    setTeamUsers((prev) => {
      const next = prev.map((u) => (u.uid === uid ? { ...u, active } : u));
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

    const nextRoute: RoutePlan = {
      id: routeId,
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
    return routes.filter((r) => r.salesmanUid === currentUser.uid);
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
            saleId,
            visitId: visit.id,
            shopId: visit.shopId,
            shopName: visit.shopName,
            changedByUid: currentUser.uid,
            changedByName: currentUser.displayName,
            changedByRole: currentUser.role,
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
          changedByRole: currentUser.role,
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
        query(collection(db, 'shopChangeLogs'), where('shopId', '==', shop.id), limit(100)),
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
        query(collection(db, 'saleChangeLogs'), where('saleId', '==', sale.id), limit(100)),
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
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    for (const s of visibleBaseShops) {
      if (s.status === 'approved') approved++;
      else if (s.status === 'pending_approval') pending++;
      else rejected++;
    }
    return { all: visibleBaseShops.length, approved, pending, rejected };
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
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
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

  if (!authReady && !authMode) {
    return (
      <div className="min-h-dvh bg-canvas flex flex-col items-center justify-center gap-3 p-6">
        <div className="flex items-center gap-2.5 font-display font-extrabold text-xl tracking-tight text-brand-dark">
          <KaravaliFieldMark className="h-9 w-9 shrink-0" />
          <span>{t.appName}</span>
        </div>
        <div className="text-sm font-medium text-ink-muted">Loading...</div>
      </div>
    );
  }

  if (!authMode || !currentUser) {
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

  if (authMode === 'firebase' && !currentUser.active && currentUser.role !== 'admin') {
    return (
      <div className="min-h-dvh bg-canvas flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-6 sm:p-8 space-y-6 text-center">
          <div className="flex items-center justify-center gap-2 font-display font-extrabold text-xl tracking-tight text-brand-dark">
            <KaravaliFieldMark className="h-8 w-8 shrink-0" />
            <span>{t.appName}</span>
          </div>

          <div className="mx-auto h-14 w-14 rounded-2xl bg-warn-soft text-warn flex items-center justify-center">
            <Clock className="h-7 w-7" />
          </div>

          <div className="space-y-2">
            <h1 className="text-xl font-bold text-ink">{t.waitingApprovalTitle}</h1>
            <p className="text-sm text-ink-muted leading-relaxed">{t.waitingApprovalDesc}</p>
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

                <div className="relative">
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

                {/* Interactive status filter tabs */}
                <div
                  className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-surface-muted"
                  role="tablist"
                  aria-label="Shop status filters"
                >
                  {(
                    [
                      { key: 'all', label: t.all, count: counts.all },
                      { key: 'pending_approval', label: t.pendingApproval, count: counts.pending },
                      { key: 'approved', label: t.approved, count: counts.approved },
                      { key: 'rejected', label: t.rejected, count: counts.rejected },
                    ] as { key: StatusFilter; label: string; count: number }[]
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
                                  shop.status === 'approved'
                                    ? 'text-ok'
                                    : shop.status === 'pending_approval'
                                      ? 'text-warn'
                                      : 'text-danger'
                                }`}
                              >
                                {shop.status === 'approved'
                                  ? t.approved
                                  : shop.status === 'pending_approval'
                                    ? t.pendingApproval
                                    : t.rejected}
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

                            {shop.status === 'rejected' && shop.rejectionReason && (
                              <p className="text-xs text-danger pt-0.5">
                                {shop.rejectionReason}
                              </p>
                            )}
                          </div>
                        </div>

                        {/* Functional action row */}
                        <div className="mt-3 space-y-2">
                          <div className="flex items-center gap-2">
                            <a
                              href={buildNavigationLink(shop.lat, shop.lng, shop.shopName, navPlatform)}
                              target={navPlatform === 'desktop' ? '_blank' : undefined}
                              rel={navPlatform === 'desktop' ? 'noreferrer' : undefined}
                              className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <Navigation className="h-3.5 w-3.5 text-brand shrink-0" />
                              <span>{t.navigate}</span>
                            </a>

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
                                onClick={() => void openShopHistory(shop)}
                                aria-label={`${t.shopHistoryTitle} ${shop.shopName}`}
                                title={t.shopHistoryTitle}
                                className="min-h-[38px] min-w-[38px] rounded-lg border border-line bg-surface text-ink-muted hover:text-brand hover:bg-brand-soft inline-flex items-center justify-center shrink-0"
                              >
                                <History className="h-3.5 w-3.5" />
                              </button>
                            )}

                            {(isAdmin || (shop.createdByUid === currentUser.uid && shop.status === 'pending_approval')) && (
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

                          {isAdmin && shop.status === 'pending_approval' && (
                            <div className="grid grid-cols-2 gap-2">
                              <button
                                type="button"
                                onClick={() => handleApproveShop(shop)}
                                className="min-h-[40px] px-3 rounded-lg bg-ok text-white text-xs font-semibold hover:opacity-90 inline-flex items-center justify-center gap-1.5"
                              >
                                <Check className="h-3.5 w-3.5" />
                                <span>{t.approve}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRejectingShopId(shop.id);
                                  setRejectionReason('');
                                }}
                                className="min-h-[40px] px-3 rounded-lg border border-danger/40 bg-surface text-danger text-xs font-semibold hover:bg-danger-soft inline-flex items-center justify-center gap-1.5"
                              >
                                <X className="h-3.5 w-3.5" />
                                <span>{t.reject}</span>
                              </button>
                            </div>
                          )}
                        </div>

                        {rejectingShopId === shop.id && (
                          <div className="mt-3 p-3 rounded-xl bg-surface-muted space-y-2">
                            <input
                              type="text"
                              value={rejectionReason}
                              onChange={(e) => setRejectionReason(e.target.value)}
                              placeholder={t.rejectionReasonPlaceholder}
                              maxLength={240}
                              className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-xs text-ink"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleRejectShop(shop)}
                                className="min-h-[36px] px-3 rounded-lg bg-danger text-white text-xs font-semibold"
                              >
                                {t.confirmReject}
                              </button>
                              <button
                                type="button"
                                onClick={() => setRejectingShopId(null)}
                                className="min-h-[36px] px-3 rounded-lg border border-line bg-surface text-xs font-semibold text-ink"
                              >
                                {t.cancel}
                              </button>
                            </div>
                          </div>
                        )}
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
            role={currentUser.role}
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
            users={teamUsers}
            shopCountsByUid={shopCountsByUid}
            onUpdateRole={handleUpdateUserRole}
            onToggleActive={handleToggleUserActive}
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
          role={currentUser.role}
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
          role={currentUser.role}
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
