import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  Cloud,
  CloudOff,
  IndianRupee,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { firebaseConfig } from '../firebase';
import type { AppUser, AuthMode, LanguageCode, RoutePlan, Shop } from '../types';
import type {
  BusinessItem,
  Party,
  PriceTaxMode,
  ReturnStockCondition,
  SalesDocument,
} from '../businessTypes';
import type { BusinessDataset } from '../data/sampleBusinessData';
import { BUSINESS_TRANSLATIONS } from '../i18n/businessTranslations';
import { createBusinessRepository } from '../repositories/createBusinessRepository';
import {
  calculateDocumentTotals,
  determineTaxDirection,
  formatPaiseINR,
  getIndianFinancialYear,
  makePartySnapshot,
  makeSellerSnapshot,
  resolveStateName,
  rupeesToPaise,
} from '../utils/billing';
import { getItemStockQty } from '../utils/inventory';
import { getIndiaDateString } from '../utils/routes';
import { generateClientId } from '../utils/validation';
import {
  commitTrustedBusinessOperation,
  fetchSalesmanCatalogApi,
  fetchSalesmanMySalesApi,
  fetchSalesmanMyStockApi,
  fetchServerCapabilitiesApi,
  TrustedClientRequestError,
  type ServerCapabilitiesResponse,
} from '../utils/trustedApiClient';
import {
  buildCloudSalesmanDataset,
  formatOfflineDraftStateLabel,
  isPermanentDraftRejection,
  loadOfflineInvoiceDrafts,
  removeOfflineInvoiceDraft,
  resolveCloudSyncStatus,
  syncOfflineInvoiceDrafts,
  updateOfflineInvoiceDraftState,
  upsertOfflineInvoiceDraft,
  type OfflineInvoiceDraft,
  type OfflineInvoiceDraftPayment,
  type SalesmanMySalesApiPayload,
  type SalesmanMyStockApiPayload,
} from '../utils/salesmanCloudSync';
import {
  buildDistributorSalesReport,
  buildSalesmanStockReconciliation,
  computePriorReturnedQtyByItem,
  getMainWarehouse,
  getQuarantineWarehouse,
  makeSalesmanWarehouseId,
  validateSalesmanDiscountLimit,
} from '../utils/distributorOps';
import { InvoicePrintModal } from './business/InvoicePrintModal';

interface SalesmanDistributorViewProps {
  mode: 'sales' | 'stock';
  authMode: AuthMode;
  currentUser: AppUser;
  shops: Shop[];
  routes: RoutePlan[];
  lang: LanguageCode;
  initialInvoiceShop?: Shop | null;
  initialInvoiceRoute?: RoutePlan | null;
  onClearInitialShop?: () => void;
}

interface DraftInvoiceLine {
  key: string;
  itemId: string;
  qty: string;
  unitPriceRupees: string;
  discountPct: string;
}

interface EodReconciliationNote {
  id: string;
  date: string;
  salesmanUid: string;
  salesmanName: string;
  savedAtMs: number;
  rows: Array<{
    itemId: string;
    itemName: string;
    expectedQty: number;
    actualQty: number;
    varianceQty: number;
    reason: string;
  }>;
}

const EOD_RECON_STORAGE_KEY = 'beatadda_preview_biz_eod_recon';

function loadEodReconNotes(): EodReconciliationNote[] {
  try {
    const raw = localStorage.getItem(EOD_RECON_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveEodReconNotes(notes: EodReconciliationNote[]) {
  try {
    localStorage.setItem(EOD_RECON_STORAGE_KEY, JSON.stringify(notes.slice(0, 120)));
  } catch {
    // ignore storage quota errors gracefully
  }
}

function shiftIndiaDate(baseDate: string, daysDelta: number): string {
  const [y, m, d] = baseDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  dt.setUTCDate(dt.getUTCDate() + daysDelta);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function SalesmanDistributorView({
  mode,
  authMode,
  currentUser,
  shops,
  routes,
  lang,
  initialInvoiceShop,
  initialInvoiceRoute,
  onClearInitialShop,
}: SalesmanDistributorViewProps) {
  const bt = BUSINESS_TRANSLATIONS[lang] ?? BUSINESS_TRANSLATIONS.en;
  const repo = useMemo(() => createBusinessRepository({ useEmulator: false }), []);
  const today = getIndiaDateString();

  const [dataset, setDataset] = useState<BusinessDataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // My Sales state
  const [datePreset, setDatePreset] = useState<'today' | 'yesterday' | '7d' | 'month' | 'custom'>('today');
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [salesSubTab, setSalesSubTab] = useState<'invoices' | 'products' | 'shops'>('invoices');
  const [printDoc, setPrintDoc] = useState<SalesDocument | null>(null);

  // My Stock sub-tabs
  const [stockSubTab, setStockSubTab] = useState<'stock' | 'unsold_return' | 'customer_return' | 'eod'>('stock');

  // New Invoice Modal state
  const [invoiceModalOpen, setInvoiceModalOpen] = useState(false);
  const [selectedShopId, setSelectedShopId] = useState('');
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [lines, setLines] = useState<DraftInvoiceLine[]>([]);
  const [invoiceDiscountPct, setInvoiceDiscountPct] = useState('0');
  const [cashRupees, setCashRupees] = useState('0');
  const [upiRupees, setUpiRupees] = useState('0');
  const [upiRef, setUpiRef] = useState('');
  const [invoiceNotes, setInvoiceNotes] = useState('');
  const [submittingInvoice, setSubmittingInvoice] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [partialRecovery, setPartialRecovery] = useState<{
    docId: string;
    docNumber: string;
    opKey: string;
    failedStage: 'cash' | 'upi';
    errorMessage: string;
  } | null>(null);
  const [serverCapabilities, setServerCapabilities] = useState<ServerCapabilitiesResponse | null>(null);
  const [cloudReadVerified, setCloudReadVerified] = useState(false);
  const [cloudReadError, setCloudReadError] = useState<string | null>(null);
  const [cloudStockQtyMap, setCloudStockQtyMap] = useState<Record<string, number> | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const currentOrgId = currentUser.organizationId || 'org_karavali_default';
  const [offlineDrafts, setOfflineDrafts] = useState<OfflineInvoiceDraft[]>(() =>
    loadOfflineInvoiceDrafts(currentUser.uid, currentOrgId),
  );
  const [syncingDrafts, setSyncingDrafts] = useState(false);
  const syncDraftsLockRef = useRef(false);
  const activeOwnerUidRef = useRef(currentUser.uid);
  activeOwnerUidRef.current = currentUser.uid;
  const invoiceLockRef = useRef(false);
  const invoiceOpKeyRef = useRef<string | null>(null);

  // Unsold Stock Return state
  const [unsoldItemId, setUnsoldItemId] = useState('');
  const [unsoldQty, setUnsoldQty] = useState('');
  const [unsoldNotes, setUnsoldNotes] = useState('');
  const [submittingUnsold, setSubmittingUnsold] = useState(false);

  // Customer Return (Credit Note) state
  const [returnInvoiceId, setReturnInvoiceId] = useState('');
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, string>>({});
  const [returnCondition, setReturnCondition] = useState<ReturnStockCondition>('saleable');
  const [returnReason, setReturnReason] = useState('');
  const [submittingReturn, setSubmittingReturn] = useState(false);

  // EOD Reconciliation state
  const [eodDate, setEodDate] = useState(today);
  const [actualCounts, setActualCounts] = useState<Record<string, string>>({});
  const [varianceReasons, setVarianceReasons] = useState<Record<string, string>>({});
  const [eodNotes, setEodNotes] = useState<EodReconciliationNote[]>(() => loadEodReconNotes());

  useEffect(() => {
    setOfflineDrafts(loadOfflineInvoiceDrafts(currentUser.uid, currentOrgId));
  }, [currentUser.uid, currentOrgId]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshDataset = useCallback(async () => {
    setLoading(true);
    try {
      if (authMode === 'firebase') {
        const caps = await fetchServerCapabilitiesApi();
        setServerCapabilities(caps);

        if (caps?.trustedPostingCommitEnabled) {
          try {
            const [catalog, myStock, mySales] = await Promise.all([
              fetchSalesmanCatalogApi(),
              fetchSalesmanMyStockApi(today) as Promise<SalesmanMyStockApiPayload>,
              fetchSalesmanMySalesApi({ limit: 200 }) as Promise<SalesmanMySalesApiPayload>,
            ]);
            const cloudDs = buildCloudSalesmanDataset({
              catalog,
              myStock,
              mySales,
              actorUid: currentUser.uid,
              actorName: currentUser.displayName,
            });
            const qtyMap: Record<string, number> = {};
            for (const item of catalog.items) {
              qtyMap[item.id] = item.availableQtyInMyWarehouse;
            }
            for (const s of myStock.stock) {
              qtyMap[s.itemId] = s.qtyOnHand;
            }
            setCloudStockQtyMap(qtyMap);
            setDataset(cloudDs);
            setCloudReadVerified(true);
            setCloudReadError(null);
            return;
          } catch (err) {
            const msg =
              err instanceof TrustedClientRequestError
                ? `${err.code}: ${err.message}`
                : err instanceof Error
                  ? err.message
                  : 'Unable to load Cloud Firestore salesman data.';
            setCloudReadVerified(false);
            setCloudReadError(msg);
            // Keep previously loaded cloud dataset if available; never mix in preview ledger
            setDataset((prev) => prev ?? buildCloudSalesmanDataset({
              catalog: {
                ok: true,
                salesmanUid: currentUser.uid,
                warehouse: null,
                policy: {
                  maxSalesmanDiscountPct: 5,
                  gstRegistered: true,
                  sellerStateCode: '29',
                  roundOffEnabled: true,
                },
                items: [],
                accounts: [],
              },
              myStock: {
                ok: true,
                salesmanUid: currentUser.uid,
                date: today,
                warehouse: null,
                stock: [],
                movements: [],
              },
              mySales: {
                ok: true,
                salesmanUid: currentUser.uid,
                totalDocuments: 0,
                nextCursor: null,
                documents: [],
                payments: [],
              },
              actorUid: currentUser.uid,
              actorName: currentUser.displayName,
            }));
            return;
          }
        }

        // Trusted posting is explicitly disabled (`live_disabled`) or `/api/health` unreachable
        setCloudReadVerified(false);
        setCloudStockQtyMap(null);
        setCloudReadError(
          caps
            ? null
            : 'Unable to reach Karavali Field backend (/api/health). Check connectivity and retry.',
        );
      } else {
        setServerCapabilities(null);
        setCloudReadVerified(false);
        setCloudReadError(null);
        setCloudStockQtyMap(null);
      }

      const ds = await repo.loadFullDataset();
      setDataset(ds);
    } finally {
      setLoading(false);
    }
  }, [authMode, repo, today, currentUser.uid, currentUser.displayName]);

  useEffect(() => {
    void refreshDataset();
  }, [refreshDataset]);

  const pendingDraftCount = useMemo(
    () =>
      offlineDrafts.filter(
        (d) => d.state === 'local_draft' || d.state === 'awaiting_sync' || d.state === 'failed_retry',
      ).length,
    [offlineDrafts],
  );
  const rejectedDraftCount = useMemo(
    () => offlineDrafts.filter((d) => d.state === 'rejected').length,
    [offlineDrafts],
  );

  const cloudSyncStatus = useMemo(
    () =>
      resolveCloudSyncStatus({
        authMode,
        isOnline,
        firebaseProjectId: firebaseConfig.projectId,
        capabilities: serverCapabilities,
        cloudReadVerified,
        cloudReadError,
        pendingDraftCount,
        rejectedDraftCount,
      }),
    [
      authMode,
      isOnline,
      serverCapabilities,
      cloudReadVerified,
      cloudReadError,
      pendingDraftCount,
      rejectedDraftCount,
    ],
  );

  const isLiveCloudMode = authMode === 'firebase' && Boolean(serverCapabilities?.trustedPostingCommitEnabled);

  const handleSyncOfflineDrafts = useCallback(async () => {
    if (!isLiveCloudMode || !isOnline || syncingDrafts || syncDraftsLockRef.current) return;
    const ownerUid = currentUser.uid;
    const orgId = currentOrgId;
    const current = loadOfflineInvoiceDrafts(ownerUid, orgId);
    const hasPending = current.some((d) => d.state === 'awaiting_sync' || d.state === 'failed_retry');
    if (!hasPending) return;

    syncDraftsLockRef.current = true;
    setSyncingDrafts(true);
    try {
      const summary = await syncOfflineInvoiceDrafts({
        drafts: current,
        expectedOwnerUid: ownerUid,
        expectedOrganizationId: orgId,
        getActiveOwnerUid: () => activeOwnerUidRef.current,
        commitFn: (envelope) => commitTrustedBusinessOperation(envelope),
        onDraftUpdated: (updated) => {
          const next = upsertOfflineInvoiceDraft(updated);
          if (activeOwnerUidRef.current === ownerUid) {
            setOfflineDrafts(next);
          }
        },
      });
      if (activeOwnerUidRef.current !== ownerUid) return;
      if (summary.syncedCount > 0) {
        await refreshDataset();
        setBanner({
          kind: 'ok',
          text: `Confirmed ${summary.syncedCount} offline GST invoice draft(s) in Cloud Firestore.`,
        });
      } else if (summary.rejectedCount > 0) {
        setBanner({
          kind: 'err',
          text: `${summary.rejectedCount} draft(s) were rejected by server validation. Review the Offline Drafts section below.`,
        });
      }
    } finally {
      syncDraftsLockRef.current = false;
      setSyncingDrafts(false);
    }
  }, [isLiveCloudMode, isOnline, syncingDrafts, currentUser.uid, currentOrgId, refreshDataset]);

  // Auto-sync queued offline drafts when connectivity returns in live cloud mode
  useEffect(() => {
    if (isLiveCloudMode && isOnline && cloudReadVerified && pendingDraftCount > 0 && !syncingDrafts) {
      void handleSyncOfflineDrafts();
    }
  }, [isLiveCloudMode, isOnline, cloudReadVerified, pendingDraftCount, syncingDrafts, handleSyncOfflineDrafts]);

  useEffect(() => {
    if (datePreset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (datePreset === 'yesterday') {
      const yest = shiftIndiaDate(today, -1);
      setFromDate(yest);
      setToDate(yest);
    } else if (datePreset === '7d') {
      setFromDate(shiftIndiaDate(today, -6));
      setToDate(today);
    } else if (datePreset === 'month') {
      setFromDate(`${today.slice(0, 8)}01`);
      setToDate(today);
    }
  }, [datePreset, today]);

  useEffect(() => {
    if (initialInvoiceShop) {
      setSelectedShopId(initialInvoiceShop.id);
      setSelectedRouteId(initialInvoiceRoute?.id || initialInvoiceShop.routeId || routes[0]?.id || '');
      setLines([]);
      setInvoiceDiscountPct('0');
      setCashRupees('0');
      setUpiRupees('0');
      setUpiRef('');
      setInvoiceNotes('');
      setInvoiceError(null);
      invoiceOpKeyRef.current = null;
      setInvoiceModalOpen(true);
      onClearInitialShop?.();
    }
  }, [initialInvoiceShop, initialInvoiceRoute, routes, onClearInitialShop]);

  const salesmanWarehouseId = makeSalesmanWarehouseId(currentUser.uid);

  const salesmanWarehouse = useMemo(() => {
    if (!dataset) return null;
    return (
      dataset.warehouses.find(
        (w) => w.id === salesmanWarehouseId || w.assignedSalesmanUid === currentUser.uid,
      ) ?? null
    );
  }, [dataset, salesmanWarehouseId, currentUser.uid]);

  const activeItems = useMemo(
    () => (dataset ? dataset.items.filter((i) => i.active) : []),
    [dataset],
  );

  const stockByItemId = useMemo(() => {
    const map: Record<string, number> = {};
    if (!dataset) return map;
    if (cloudStockQtyMap) {
      for (const item of activeItems) {
        map[item.id] = cloudStockQtyMap[item.id] ?? 0;
      }
      return map;
    }
    const whId = salesmanWarehouse?.id ?? salesmanWarehouseId;
    for (const item of activeItems) {
      map[item.id] = getItemStockQty(dataset.stockMovements, item.id, whId);
    }
    return map;
  }, [dataset, activeItems, salesmanWarehouse, salesmanWarehouseId, cloudStockQtyMap]);

  // Live available stock strictly for this salesman's warehouse (NEVER exposes purchaseCostPaise)
  const salesmanStockRows = useMemo(() => {
    if (!dataset) return [];
    return activeItems
      .filter((item) => item.trackStock)
      .map((item) => ({
        item,
        qty: stockByItemId[item.id] ?? 0,
      }))
      .filter((row) => row.qty !== 0);
  }, [dataset, activeItems, stockByItemId]);

  // Strictly scoped to logged-in salesman
  const mySalesDocs = useMemo(() => {
    if (!dataset) return [];
    return dataset.salesDocs.filter(
      (d) =>
        (d.salesmanUid || d.createdByUid) === currentUser.uid &&
        d.status === 'posted',
    );
  }, [dataset, currentUser.uid]);

  const myInvoices = useMemo(
    () => mySalesDocs.filter((d) => d.docType === 'invoice'),
    [mySalesDocs],
  );

  const salesReport = useMemo(() => {
    if (!dataset) return null;
    return buildDistributorSalesReport({
      salesDocs: dataset.salesDocs,
      payments: dataset.payments,
      shops,
      routes,
      fromDate,
      toDate,
      salesmanUidFilter: currentUser.uid,
    });
  }, [dataset, shops, routes, fromDate, toDate, currentUser.uid]);

  const eodRows = useMemo(() => {
    if (!dataset) return [];
    const whId = salesmanWarehouse?.id ?? salesmanWarehouseId;
    return buildSalesmanStockReconciliation({
      items: activeItems,
      movements: dataset.stockMovements,
      salesmanWarehouseId: whId,
      date: eodDate,
    });
  }, [dataset, activeItems, salesmanWarehouse, salesmanWarehouseId, eodDate]);

  // Live preview totals for new invoice
  const invoiceCalculation = useMemo(() => {
    if (!dataset) return null;
    const itemById = new Map(activeItems.map((i) => [i.id, i]));
    const parsedLines: Array<{
      item: BusinessItem;
      qty: number;
      unitPricePaise: number;
      discountPct: number;
    }> = [];
    for (const row of lines) {
      const item = itemById.get(row.itemId);
      const qty = Number(row.qty);
      if (!item || !Number.isFinite(qty) || qty <= 0) continue;
      parsedLines.push({
        item,
        qty,
        unitPricePaise: rupeesToPaise(Number(row.unitPriceRupees) || 0),
        discountPct: Math.max(0, Math.min(100, Number(row.discountPct) || 0)),
      });
    }
    if (parsedLines.length === 0) return null;

    const invDiscPct = Math.max(0, Math.min(100, Number(invoiceDiscountPct) || 0));
    const selectedShop = shops.find((s) => s.id === selectedShopId);
    const linkedParty = dataset.parties.find(
      (p) => p.linkedShopId === selectedShopId || p.id === selectedShopId,
    );
    const buyerStateCode = linkedParty?.stateCode || dataset.settings.stateCode;
    const taxDirection = determineTaxDirection(
      dataset.settings.stateCode,
      buyerStateCode,
      dataset.settings.gstRegistered,
    );

    const netAfterLineDisc = parsedLines.reduce((acc, pl) => {
      const gross = Math.round(pl.qty * pl.unitPricePaise);
      const lineDisc = Math.round((gross * pl.discountPct) / 100);
      return acc + Math.max(0, gross - lineDisc);
    }, 0);
    const invoiceDiscountPaise = Math.round((netAfterLineDisc * invDiscPct) / 100);

    const rawLines = parsedLines.map((pl, idx) => ({
      lineId: `ln_${idx + 1}`,
      itemId: pl.item.id,
      name: pl.item.name,
      sku: pl.item.sku,
      hsnSac: pl.item.hsnSac,
      unit: pl.item.unit,
      qty: pl.qty,
      unitPricePaise: pl.unitPricePaise,
      discountPct: pl.discountPct,
      gstClassification: pl.item.gstClassification,
      gstRatePct: pl.item.gstRatePct,
      trackStock: pl.item.trackStock,
    }));

    const priceMode: PriceTaxMode =
      parsedLines[0]?.item.priceTaxMode === 'inclusive' ? 'inclusive' : 'exclusive';
    const totals = calculateDocumentTotals(rawLines, {
      taxDirection,
      priceMode,
      invoiceDiscountPaise,
      roundOffEnabled: dataset.settings.roundOffEnabled,
    });

    return {
      totals,
      parsedLines,
      invDiscPct,
      taxDirection,
      priceMode,
      buyerStateCode,
      selectedShop,
      linkedParty,
    };
  }, [dataset, activeItems, lines, invoiceDiscountPct, shops, selectedShopId]);

  const filteredPickerItems = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return activeItems.filter((item) => {
      const avail = stockByItemId[item.id] ?? 0;
      if (item.trackStock && avail <= 0) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q)
      );
    });
  }, [activeItems, stockByItemId, productSearch]);

  const handleAddProductLine = (item: BusinessItem) => {
    setInvoiceError(null);
    setLines((prev) => {
      const existing = prev.find((l) => l.itemId === item.id);
      if (existing) {
        const nextQty = (Number(existing.qty) || 0) + 1;
        return prev.map((l) => (l.itemId === item.id ? { ...l, qty: String(nextQty) } : l));
      }
      return [
        ...prev,
        {
          key: generateClientId('ln'),
          itemId: item.id,
          qty: '1',
          unitPriceRupees: (item.sellingPricePaise / 100).toFixed(2),
          discountPct: String(item.defaultDiscountPct ?? 0),
        },
      ];
    });
  };

  const handlePostMobileInvoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataset || !invoiceCalculation || submittingInvoice || invoiceLockRef.current) return;
    setInvoiceError(null);

    const { totals, parsedLines, invDiscPct, taxDirection, priceMode, selectedShop, linkedParty } =
      invoiceCalculation;
    if (!selectedShop && !linkedParty) {
      setInvoiceError('Please select a shop/customer before posting the invoice.');
      return;
    }

    if (!salesmanWarehouse) {
      setInvoiceError('No salesman stock warehouse is assigned yet. Ask Admin to allocate stock first.');
      return;
    }

    if (currentUser.role === 'pending') {
      setInvoiceError('Your account is awaiting Admin approval and role assignment.');
      return;
    }
    const maxDiscPct = dataset.settings.maxSalesmanDiscountPct ?? 15;
    const discCheck = validateSalesmanDiscountLimit({
      role: currentUser.role === 'admin' ? 'admin' : 'salesman',
      maxSalesmanDiscountPct: maxDiscPct,
      invoiceDiscountPct: invDiscPct,
      invoiceDiscountPaise: totals.invoiceDiscountPaise,
      subtotalPaise: totals.subtotalPaise,
      lines: parsedLines.map((l) => ({
        name: l.item.name,
        qty: l.qty,
        unitPricePaise: l.unitPricePaise,
        discountPct: l.discountPct,
      })),
    });
    if (!discCheck.valid) {
      setInvoiceError(discCheck.reason || 'Discount exceeds permitted salesman limit.');
      return;
    }

    // Check stock sufficiency in Salesman's warehouse
    for (const pl of parsedLines) {
      if (!pl.item.trackStock) continue;
      const avail = stockByItemId[pl.item.id] ?? 0;
      if (pl.qty > avail) {
        setInvoiceError(
          `Insufficient salesman stock for "${pl.item.name}": available ${avail} ${pl.item.unit}, requested ${pl.qty}.`,
        );
        return;
      }
    }

    const cashPaise = rupeesToPaise(Number(cashRupees) || 0);
    const upiPaise = rupeesToPaise(Number(upiRupees) || 0);
    if (cashPaise < 0 || upiPaise < 0) {
      setInvoiceError('Cash and UPI amounts cannot be negative.');
      return;
    }
    if (cashPaise + upiPaise > totals.grandTotalPaise) {
      setInvoiceError('Cash + UPI received cannot exceed the invoice Grand Total.');
      return;
    }

    invoiceLockRef.current = true;
    setSubmittingInvoice(true);
    try {
      const opKey = invoiceOpKeyRef.current || generateClientId('salinv');
      invoiceOpKeyRef.current = opKey;

      const cashAcc =
        dataset.cashBankAccounts.find((a) => a.kind === 'cash' && a.active) ??
        dataset.cashBankAccounts[0];
      const upiAcc =
        dataset.cashBankAccounts.find((a) => a.kind === 'upi' && a.active) ??
        dataset.cashBankAccounts.find((a) => a.kind === 'bank' && a.active) ??
        cashAcc;

      // LIVE TRUSTED CLOUD POSTING PATH (never touches PreviewBusinessRepository)
      if (isLiveCloudMode) {
        const routeObj = routes.find((r) => r.id === selectedRouteId);
        const initialPayments: OfflineInvoiceDraftPayment[] = [];
        if (cashPaise > 0 && cashAcc) {
          initialPayments.push({
            mode: 'cash',
            accountId: cashAcc.id,
            amountPaise: cashPaise,
            reference: `CASH-${opKey.slice(-6).toUpperCase()}`,
            notes: `Field cash collection (${currentUser.displayName})`,
          });
        }
        if (upiPaise > 0 && upiAcc) {
          initialPayments.push({
            mode: 'upi',
            accountId: upiAcc.id,
            amountPaise: upiPaise,
            reference: upiRef.trim() || `UPI-${opKey.slice(-6).toUpperCase()}`,
            notes: `Field UPI collection (${currentUser.displayName})`,
          });
        }

        const buildDraftObject = (
          state: OfflineInvoiceDraft['state'],
          lastError = '',
          lastHttpStatus?: number,
        ): OfflineInvoiceDraft => ({
          draftId: `draft_${opKey}`,
          idempotencyKey: opKey,
          ownerUid: currentUser.uid,
          organizationId: currentUser.organizationId || 'org_karavali_default',
          shopId: selectedShop?.id || '',
          shopName: selectedShop?.shopName || 'Shop',
          routeId: routeObj?.id,
          routeName: routeObj?.name,
          warehouseId: salesmanWarehouse.id,
          docDate: today,
          invoiceDiscountPct: invDiscPct,
          notes: invoiceNotes.trim(),
          lines: parsedLines.map((pl) => ({
            itemId: pl.item.id,
            itemName: pl.item.name,
            sku: pl.item.sku,
            unit: pl.item.unit,
            qty: pl.qty,
            unitPricePaise: pl.unitPricePaise,
            discountPct: pl.discountPct,
          })),
          initialPayments,
          estimatedGrandTotalPaise: totals.grandTotalPaise,
          state,
          retryCount: state === 'failed_retry' ? 1 : 0,
          lastError,
          lastHttpStatus,
          createdAtMs: Date.now(),
          updatedAtMs: Date.now(),
        });

        // Offline: save explicit local draft (awaiting sync), NEVER deduct cloud stock locally
        if (!isOnline) {
          setOfflineDrafts(upsertOfflineInvoiceDraft(buildDraftObject('awaiting_sync')));
          setInvoiceModalOpen(false);
          invoiceOpKeyRef.current = null;
          setBanner({
            kind: 'ok',
            text: `Saved offline invoice draft for ${selectedShop?.shopName || 'shop'} (Awaiting Sync). Authoritative cloud stock will update only after server confirmation.`,
          });
          return;
        }

        try {
          const committed = await commitTrustedBusinessOperation({
            operation: 'sales_invoice',
            idempotencyKey: opKey,
            payload: {
              shopId: selectedShop?.id,
              routeId: routeObj?.id,
              warehouseId: salesmanWarehouse.id,
              docDate: today,
              invoiceDiscountPct: invDiscPct,
              notes: invoiceNotes.trim(),
              lines: parsedLines.map((pl) => ({
                itemId: pl.item.id,
                qty: pl.qty,
                discountPct: pl.discountPct,
              })),
              initialPayments,
            },
          });

          await refreshDataset();
          setPartialRecovery(null);
          setInvoiceModalOpen(false);
          invoiceOpKeyRef.current = null;
          setBanner({
            kind: 'ok',
            text: `Cloud Invoice ${committed.docNumber} synced (${formatPaiseINR(committed.authoritativeGrandTotalPaise ?? totals.grandTotalPaise)}).${committed.idempotentReplay ? ' (Idempotent replay — zero duplicate.)' : ' Salesman van stock updated atomically.'}`,
          });
          return;
        } catch (cloudErr) {
          const status = cloudErr instanceof TrustedClientRequestError ? cloudErr.status : undefined;
          const msg = cloudErr instanceof Error ? cloudErr.message : 'Network error during cloud sync.';
          if (!isPermanentDraftRejection(status)) {
            setOfflineDrafts(upsertOfflineInvoiceDraft(buildDraftObject('failed_retry', msg, status)));
            setInvoiceModalOpen(false);
            invoiceOpKeyRef.current = null;
            setBanner({
              kind: 'err',
              text: `Cloud commit interrupted (${msg}). Saved safely as an Offline Draft with the same idempotency key — retry when back online with zero duplicate risk.`,
            });
            return;
          }
          setInvoiceError(msg);
          return;
        }
      }

      // PREVIEW / LOCAL REFERENCE PATH (only when Preview mode or server live_disabled)
      let party: Party | undefined = linkedParty;
      if (!party && selectedShop) {
        const now = Date.now();
        party = {
          id: generateClientId('party'),
          type: 'customer',
          name: selectedShop.shopName,
          contactPerson: selectedShop.ownerName || '',
          phone: selectedShop.phone || '',
          email: '',
          gstin: '',
          billingAddress: [selectedShop.street, selectedShop.area].filter(Boolean).join(', '),
          shippingAddress: '',
          city: selectedShop.town || dataset.settings.city,
          pinCode: selectedShop.pinCode || '',
          stateCode: dataset.settings.stateCode,
          stateName: dataset.settings.stateName,
          creditDays: 7,
          creditLimitPaise: 0,
          openingBalancePaise: 0,
          openingBalanceSide: 'dr',
          linkedShopId: selectedShop.id,
          notes: '',
          active: true,
          createdAtMs: now,
          updatedAtMs: now,
        };
        await repo.saveParty(party, currentUser.uid);
      }
      if (!party) throw new Error('Customer party could not be resolved.');

      const now = Date.now();
      const routeObj = routes.find((r) => r.id === selectedRouteId);
      const invoiceDraft: SalesDocument = {
        id: generateClientId('sdoc'),
        docType: 'invoice',
        docNumber: '',
        financialYear: getIndianFinancialYear(today, dataset.settings.fyStartMonth),
        docDate: today,
        dueDate: shiftIndiaDate(today, party.creditDays || 7),
        status: 'draft',
        partyId: party.id,
        partySnapshot: makePartySnapshot(party),
        sellerSnapshot: makeSellerSnapshot(dataset.settings),
        placeOfSupplyCode: party.stateCode,
        placeOfSupplyName: party.stateName || resolveStateName(party.stateCode),
        taxDirection,
        priceMode,
        warehouseId: salesmanWarehouse.id,
        lines: totals.lines.map((tl, idx) => ({
          ...tl,
          defaultUnitPricePaise: parsedLines[idx]?.item.sellingPricePaise,
        })),
        subtotalPaise: totals.subtotalPaise,
        lineDiscountPaise: totals.lineDiscountPaise,
        invoiceDiscountPct: invDiscPct,
        invoiceDiscountPaise: totals.invoiceDiscountPaise,
        taxableTotalPaise: totals.taxableTotalPaise,
        cgstTotalPaise: totals.cgstTotalPaise,
        sgstTotalPaise: totals.sgstTotalPaise,
        igstTotalPaise: totals.igstTotalPaise,
        taxTotalPaise: totals.taxTotalPaise,
        roundOffPaise: totals.roundOffPaise,
        grandTotalPaise: totals.grandTotalPaise,
        paidPaise: 0,
        balancePaise: totals.grandTotalPaise,
        notes: invoiceNotes.trim(),
        shopId: selectedShop?.id,
        routeId: routeObj?.id,
        routeName: routeObj?.name,
        salesmanUid: currentUser.uid,
        salesmanName: currentUser.displayName,
        createdByUid: currentUser.uid,
        createdAtMs: now,
        updatedAtMs: now,
      };

      const itemFallbackCosts: Record<string, number> = {};
      for (const item of dataset.items) {
        itemFallbackCosts[item.id] = item.purchaseCostPaise;
      }

      const posted = await repo.postSalesInvoice({
        invoiceDraft,
        settings: dataset.settings,
        warehouse: salesmanWarehouse,
        itemFallbackCosts,
        idempotencyKey: opKey,
        actorUid: currentUser.uid,
        actorName: currentUser.displayName,
        nowMs: now,
      });

      const postedDocNumber = posted.docNumber || invoiceDraft.docNumber;

      if (cashPaise > 0 && cashAcc) {
        try {
          await repo.postPayment({
            id: generateClientId('pay'),
            direction: 'in',
            paymentDate: today,
            party,
            mode: 'cash',
            account: cashAcc,
            reference: `CASH-${postedDocNumber}`,
            amountPaise: cashPaise,
            allocations: [
              {
                docId: posted.docId,
                docKind: 'sales_invoice',
                amountPaise: cashPaise,
              },
            ],
            notes: `Field cash collection (${currentUser.displayName})`,
            idempotencyKey: `${opKey}_cash`,
            actorUid: currentUser.uid,
            actorName: currentUser.displayName,
          });
        } catch (payErr) {
          await refreshDataset();
          setPartialRecovery({
            docId: posted.docId,
            docNumber: postedDocNumber,
            opKey,
            failedStage: 'cash',
            errorMessage: payErr instanceof Error ? payErr.message : 'Cash collection failed.',
          });
          setInvoiceError(
            `Invoice ${postedDocNumber} WAS ALREADY POSTED, but the Cash collection failed (${payErr instanceof Error ? payErr.message : 'unknown error'}). Re-submit safely to retry pending payment only (idempotent; invoice will NOT be duplicated).`,
          );
          return;
        }
      }

      if (upiPaise > 0 && upiAcc) {
        try {
          await repo.postPayment({
            id: generateClientId('pay'),
            direction: 'in',
            paymentDate: today,
            party,
            mode: 'upi',
            account: upiAcc,
            reference: upiRef.trim() || `UPI-${postedDocNumber}`,
            amountPaise: upiPaise,
            allocations: [
              {
                docId: posted.docId,
                docKind: 'sales_invoice',
                amountPaise: upiPaise,
              },
            ],
            notes: `Field UPI collection (${currentUser.displayName})`,
            idempotencyKey: `${opKey}_upi`,
            actorUid: currentUser.uid,
            actorName: currentUser.displayName,
          });
        } catch (payErr) {
          await refreshDataset();
          setPartialRecovery({
            docId: posted.docId,
            docNumber: postedDocNumber,
            opKey,
            failedStage: 'upi',
            errorMessage: payErr instanceof Error ? payErr.message : 'UPI collection failed.',
          });
          setInvoiceError(
            `Invoice ${postedDocNumber} WAS ALREADY POSTED, but the UPI collection failed (${payErr instanceof Error ? payErr.message : 'unknown error'}). Re-submit safely to retry pending UPI payment only (idempotent; invoice & cash will NOT be duplicated).`,
          );
          return;
        }
      }

      await refreshDataset();
      const updatedDs = await repo.loadFullDataset();
      const latestDoc = updatedDs.salesDocs.find((d) => d.id === posted.docId) || null;
      setPartialRecovery(null);
      setInvoiceModalOpen(false);
      invoiceOpKeyRef.current = null;
      if (latestDoc) setPrintDoc(latestDoc);
      setBanner({
        kind: 'ok',
        text: `Preview Invoice ${postedDocNumber} saved locally (${formatPaiseINR(totals.grandTotalPaise)}).`,
      });
    } catch (err) {
      setInvoiceError(err instanceof Error ? err.message : 'Failed to post sales invoice.');
    } finally {
      invoiceLockRef.current = false;
      setSubmittingInvoice(false);
    }
  };

  const handleUnsoldReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataset || submittingUnsold) return;
    setBanner(null);

    const mainWh = getMainWarehouse(dataset.warehouses);
    const salesWh = salesmanWarehouse;
    if (!salesWh || !mainWh) {
      setBanner({ kind: 'err', text: 'Salesman warehouse or Main Warehouse not configured.' });
      return;
    }
    const item = activeItems.find((i) => i.id === unsoldItemId);
    const qty = Number(unsoldQty);
    if (!item || !Number.isFinite(qty) || qty <= 0) {
      setBanner({ kind: 'err', text: 'Select a product and enter a valid positive quantity.' });
      return;
    }
    const avail = stockByItemId[item.id] ?? 0;
    if (qty > avail) {
      setBanner({
        kind: 'err',
        text: `Cannot return ${qty} ${item.unit} of "${item.name}" — only ${avail} ${item.unit} in your custody.`,
      });
      return;
    }

    setSubmittingUnsold(true);
    try {
      const unsoldIdemKey = generateClientId('unsoldret');
      const reasonText = `Unsold stock return by ${currentUser.displayName}${unsoldNotes.trim() ? `: ${unsoldNotes.trim()}` : ''}`;
      if (isLiveCloudMode) {
        await commitTrustedBusinessOperation({
          operation: 'unsold_stock_return',
          idempotencyKey: unsoldIdemKey,
          payload: {
            itemId: item.id,
            qty,
            fromWarehouseId: salesWh.id,
            movementDate: today,
            reason: reasonText,
          },
        });
      } else {
        await repo.postStockTransfer({
          transferPairId: generateClientId('trf'),
          item,
          fromWarehouse: salesWh,
          toWarehouse: mainWh,
          qty,
          movementDate: today,
          reason: reasonText,
          allowNegativeStock: false,
          idempotencyKey: unsoldIdemKey,
          actorUid: currentUser.uid,
        });
      }
      setUnsoldQty('');
      setUnsoldNotes('');
      await refreshDataset();
      setBanner({
        kind: 'ok',
        text: `Returned ${qty} ${item.unit} of ${item.name} to ${mainWh?.name || 'Main Warehouse'} (physical custody transfer — not a credit note).`,
      });
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to return unsold stock.',
      });
    } finally {
      setSubmittingUnsold(false);
    }
  };

  const selectedReturnInvoice = useMemo(
    () => myInvoices.find((inv) => inv.id === returnInvoiceId) ?? null,
    [myInvoices, returnInvoiceId],
  );

  const priorReturnedByItem = useMemo(() => {
    if (!dataset || !selectedReturnInvoice) return {};
    return computePriorReturnedQtyByItem(dataset.salesDocs, selectedReturnInvoice.id);
  }, [dataset, selectedReturnInvoice]);

  const handleCustomerReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataset || !selectedReturnInvoice || submittingReturn) return;
    setBanner(null);

    if (returnReason.trim().length < 3) {
      setBanner({ kind: 'err', text: 'Enter a return reason (minimum 3 characters).' });
      return;
    }

    const rawReturnLines = [];
    for (const origLine of selectedReturnInvoice.lines) {
      const qty = Number(returnQtyMap[origLine.itemId] || 0);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const alreadyRet = priorReturnedByItem[origLine.itemId] || 0;
      const maxEligible = Math.max(0, origLine.qty - alreadyRet);
      if (qty > maxEligible) {
        setBanner({
          kind: 'err',
          text: `Return qty for "${origLine.name}" (${qty}) exceeds remaining returnable qty (${maxEligible}).`,
        });
        return;
      }
      rawReturnLines.push({
        lineId: `cn_${origLine.lineId}`,
        itemId: origLine.itemId,
        name: origLine.name,
        sku: origLine.sku,
        hsnSac: origLine.hsnSac,
        unit: origLine.unit,
        qty,
        unitPricePaise: origLine.unitPricePaise,
        discountPct: origLine.discountPct,
        gstClassification: origLine.gstClassification,
        gstRatePct: origLine.gstRatePct,
        trackStock: origLine.trackStock,
      });
    }

    if (rawReturnLines.length === 0) {
      setBanner({ kind: 'err', text: 'Enter at least one product quantity to return.' });
      return;
    }

    const totals = calculateDocumentTotals(rawReturnLines, {
      taxDirection: selectedReturnInvoice.taxDirection,
      priceMode: selectedReturnInvoice.priceMode,
      roundOffEnabled: dataset.settings.roundOffEnabled,
    });

    const targetWarehouse =
      dataset.warehouses.find((w) => w.id === selectedReturnInvoice.warehouseId) ||
      salesmanWarehouse ||
      getMainWarehouse(dataset.warehouses);
    if (!targetWarehouse) {
      setBanner({ kind: 'err', text: 'Return warehouse could not be resolved.' });
      return;
    }
    const quarantineWh = getQuarantineWarehouse(dataset.warehouses);
    const now = Date.now();

    const creditNoteDraft: SalesDocument = {
      id: generateClientId('cn'),
      docType: 'credit_note',
      docNumber: '',
      financialYear: getIndianFinancialYear(today, dataset.settings.fyStartMonth),
      docDate: today,
      dueDate: today,
      status: 'draft',
      partyId: selectedReturnInvoice.partyId,
      partySnapshot: selectedReturnInvoice.partySnapshot,
      sellerSnapshot: selectedReturnInvoice.sellerSnapshot,
      placeOfSupplyCode: selectedReturnInvoice.placeOfSupplyCode,
      placeOfSupplyName: selectedReturnInvoice.placeOfSupplyName,
      taxDirection: selectedReturnInvoice.taxDirection,
      priceMode: selectedReturnInvoice.priceMode,
      warehouseId: targetWarehouse.id,
      lines: totals.lines,
      subtotalPaise: totals.subtotalPaise,
      lineDiscountPaise: totals.lineDiscountPaise,
      invoiceDiscountPaise: totals.invoiceDiscountPaise,
      taxableTotalPaise: totals.taxableTotalPaise,
      cgstTotalPaise: totals.cgstTotalPaise,
      sgstTotalPaise: totals.sgstTotalPaise,
      igstTotalPaise: totals.igstTotalPaise,
      taxTotalPaise: totals.taxTotalPaise,
      roundOffPaise: totals.roundOffPaise,
      grandTotalPaise: totals.grandTotalPaise,
      paidPaise: 0,
      balancePaise: totals.grandTotalPaise,
      notes: `Customer return (${returnCondition}): ${returnReason.trim()}`,
      originalInvoiceId: selectedReturnInvoice.id,
      restockOnReturn: returnCondition === 'saleable',
      returnCondition,
      returnReason: returnReason.trim(),
      shopId: selectedReturnInvoice.shopId,
      routeId: selectedReturnInvoice.routeId,
      routeName: selectedReturnInvoice.routeName,
      salesmanUid: currentUser.uid,
      salesmanName: currentUser.displayName,
      createdByUid: currentUser.uid,
      createdAtMs: now,
      updatedAtMs: now,
    };

    const itemFallbackCosts: Record<string, number> = {};
    for (const item of dataset.items) {
      itemFallbackCosts[item.id] = item.purchaseCostPaise;
    }

    setSubmittingReturn(true);
    try {
      const cnIdemKey = generateClientId('cnpost');
      if (isLiveCloudMode) {
        const posted = await commitTrustedBusinessOperation({
          operation: 'credit_note',
          idempotencyKey: cnIdemKey,
          payload: {
            originalInvoiceId: selectedReturnInvoice.id,
            returnCondition,
            returnReason: returnReason.trim(),
            restockOnReturn: returnCondition === 'saleable',
            lines: rawReturnLines.map((rl) => ({
              itemId: rl.itemId,
              qty: rl.qty,
            })),
          },
        });
        setReturnQtyMap({});
        setReturnReason('');
        await refreshDataset();
        setBanner({
          kind: 'ok',
          text: `Cloud Credit Note ${posted.docNumber || posted.docId} synced (${returnCondition}).`,
        });
      } else {
        const posted = await repo.postCreditNote({
          creditNoteDraft,
          settings: dataset.settings,
          warehouse: targetWarehouse,
          quarantineWarehouse: quarantineWh,
          priorReturnedQtyByItem: priorReturnedByItem,
          itemFallbackCosts,
          idempotencyKey: cnIdemKey,
          actorUid: currentUser.uid,
          actorName: currentUser.displayName,
          nowMs: now,
        });
        setReturnQtyMap({});
        setReturnReason('');
        await refreshDataset();
        const updatedDs = await repo.loadFullDataset();
        const latestCn = updatedDs.salesDocs.find((d) => d.id === posted.docId) || null;
        if (latestCn) setPrintDoc(latestCn);
        setBanner({
          kind: 'ok',
          text: `Credit Note ${posted.docNumber || posted.docId} posted (${returnCondition}).`,
        });
      }
    } catch (err) {
      setBanner({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to post customer credit note.',
      });
    } finally {
      setSubmittingReturn(false);
    }
  };

  const handleSaveEodReconciliation = () => {
    setBanner(null);
    const rows: EodReconciliationNote['rows'] = [];
    for (const r of eodRows) {
      const actualVal =
        actualCounts[r.itemId] !== undefined && actualCounts[r.itemId] !== ''
          ? Number(actualCounts[r.itemId])
          : r.expectedClosingQty;
      if (!Number.isFinite(actualVal) || actualVal < 0) {
        setBanner({ kind: 'err', text: `Invalid actual physical count for ${r.itemName}.` });
        return;
      }
      const variance = Number((actualVal - r.expectedClosingQty).toFixed(4));
      const reason = (varianceReasons[r.itemId] || '').trim();
      if (variance !== 0 && reason.length < 3) {
        setBanner({
          kind: 'err',
          text: `Variance of ${variance} detected for "${r.itemName}". Please enter an explicit variance reason (never force match).`,
        });
        return;
      }
      rows.push({
        itemId: r.itemId,
        itemName: r.itemName,
        expectedQty: r.expectedClosingQty,
        actualQty: actualVal,
        varianceQty: variance,
        reason,
      });
    }
    const entry: EodReconciliationNote = {
      id: generateClientId('eod'),
      date: eodDate,
      salesmanUid: currentUser.uid,
      salesmanName: currentUser.displayName,
      savedAtMs: Date.now(),
      rows,
    };
    const next = [entry, ...eodNotes];
    setEodNotes(next);
    saveEodReconNotes(next);
    const withVariance = rows.filter((r) => r.varianceQty !== 0).length;
    setBanner({
      kind: 'ok',
      text:
        withVariance > 0
          ? `EOD reconciliation saved for ${eodDate} with ${withVariance} explicit variance item(s) flagged for Admin review.`
          : `EOD reconciliation saved for ${eodDate} — all counts match expected closing stock.`,
    });
  };

  if (loading || !dataset) {
    return (
      <div className="mx-auto max-w-4xl p-6 text-center text-sm text-ink-muted">
        Loading mobile distributor workspace…
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl w-full p-4 sm:p-6 space-y-4">
      {/* Real-Time Cloud Sync Status Banner — reflects live backend /api/health, connectivity, and read verification */}
      <div
        data-testid="salesman-cloud-sync-status"
        data-sync-kind={cloudSyncStatus.kind}
        className={`rounded-xl border px-4 py-3 text-xs flex items-start justify-between gap-3 ${
          cloudSyncStatus.tone === 'ok'
            ? 'border-ok/30 bg-ok-soft text-ok'
            : cloudSyncStatus.tone === 'warn'
              ? 'border-warn/40 bg-warn-soft text-warn'
              : cloudSyncStatus.tone === 'danger'
                ? 'border-danger/40 bg-danger-soft text-danger'
                : 'border-line bg-surface-muted text-ink-muted'
        }`}
      >
        <div className="flex items-start gap-2.5">
          {cloudSyncStatus.tone === 'ok' ? (
            <Cloud className="h-4 w-4 shrink-0 mt-0.5" />
          ) : cloudSyncStatus.kind === 'cloud_offline_draft_mode' ? (
            <CloudOff className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div>
            <strong>{cloudSyncStatus.title}:</strong> {cloudSyncStatus.detail}
          </div>
        </div>
        {authMode === 'firebase' && (
          <button
            type="button"
            onClick={() => void refreshDataset()}
            className="shrink-0 rounded-lg border border-current/25 px-2.5 py-1 text-[11px] font-semibold hover:bg-black/5 inline-flex items-center gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Refresh</span>
          </button>
        )}
      </div>

      {/* Explicit Offline Invoice Draft Queue (6-state lifecycle: local_draft, awaiting_sync, syncing, synced, rejected, failed_retry) */}
      {offlineDrafts.length > 0 && (
        <div
          data-testid="salesman-offline-drafts-panel"
          className="rounded-xl border border-line bg-surface p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-bold text-ink">
                Offline GST Invoice Drafts ({offlineDrafts.length})
              </div>
              <p className="text-[11px] text-ink-muted">
                Drafts are never counted as officially posted invoices and never deduct cloud stock until server-confirmed.
              </p>
            </div>
            {isLiveCloudMode && isOnline && pendingDraftCount > 0 && (
              <button
                type="button"
                disabled={syncingDrafts}
                onClick={() => void handleSyncOfflineDrafts()}
                className="min-h-[34px] px-3 rounded-lg bg-brand text-white text-xs font-semibold hover:bg-brand-hover disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingDrafts ? 'animate-spin' : ''}`} />
                <span>{syncingDrafts ? 'Synchronising…' : 'Sync Pending Drafts'}</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
            {offlineDrafts.map((draft) => (
              <div
                key={draft.draftId}
                className="px-3 py-2.5 bg-canvas flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="font-semibold text-ink truncate">
                    {draft.shopName} · {draft.lines.length} item(s) · Est. {formatPaiseINR(draft.estimatedGrandTotalPaise)}
                  </div>
                  <div className="text-[11px] text-ink-muted font-mono">
                    {draft.serverDocNumber ? `Confirmed: ${draft.serverDocNumber}` : `Key: ${draft.idempotencyKey}`}
                    {draft.lastError ? ` · ${draft.lastError}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      draft.state === 'synced'
                        ? 'bg-ok-soft text-ok'
                        : draft.state === 'rejected'
                          ? 'bg-danger-soft text-danger'
                          : draft.state === 'failed_retry'
                            ? 'bg-warn-soft text-warn'
                            : 'bg-surface-muted text-ink-muted'
                    }`}
                  >
                    {formatOfflineDraftStateLabel(draft.state)}
                  </span>
                  {(draft.state === 'failed_retry' || draft.state === 'awaiting_sync') && isLiveCloudMode && isOnline && (
                    <button
                      type="button"
                      onClick={() => {
                        setOfflineDrafts(
                          updateOfflineInvoiceDraftState(
                            draft.draftId,
                            currentUser.uid,
                            {
                              state: 'awaiting_sync',
                              lastError: '',
                            },
                            currentOrgId,
                          ),
                        );
                        void handleSyncOfflineDrafts();
                      }}
                      className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                    >
                      Retry
                    </button>
                  )}
                  {(draft.state === 'synced' || draft.state === 'rejected' || draft.state === 'local_draft') && (
                    <button
                      type="button"
                      onClick={() =>
                        setOfflineDrafts(
                          removeOfflineInvoiceDraft(draft.draftId, currentUser.uid, currentOrgId),
                        )
                      }
                      className="rounded-md border border-line bg-surface px-2 py-1 text-[11px] text-ink-muted hover:text-danger"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {banner && (
        <div
          role="status"
          className={`rounded-xl px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            banner.kind === 'ok'
              ? 'bg-ok-soft text-ok border border-ok/30'
              : 'bg-danger-soft text-danger border border-danger/30'
          }`}
        >
          <span>{banner.text}</span>
          <button type="button" onClick={() => setBanner(null)} aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Header + Primary Mobile CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-ink">
            {mode === 'sales' ? 'My Sales & Collections' : 'My Stock, Returns & EOD'}
          </h1>
          <p className="text-xs text-ink-muted">
            {currentUser.displayName} · {salesmanWarehouse ? salesmanWarehouse.name : 'No stock allocated yet'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedShopId(shops[0]?.id || '');
            setSelectedRouteId(routes[0]?.id || '');
            setLines([]);
            setInvoiceDiscountPct('0');
            setCashRupees('0');
            setUpiRupees('0');
            setUpiRef('');
            setInvoiceNotes('');
            setInvoiceError(null);
            invoiceOpKeyRef.current = null;
            setInvoiceModalOpen(true);
          }}
          className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center gap-2 shrink-0"
        >
          <Plus className="h-4 w-4" />
          <span>New GST Invoice</span>
        </button>
      </div>

      {/* MODE 1: MY SALES */}
      {mode === 'sales' && salesReport && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['today', 'Today'],
                ['yesterday', 'Yesterday'],
                ['7d', 'Last 7 Days'],
                ['month', 'This Month'],
                ['custom', 'Custom'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setDatePreset(key)}
                className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold transition-colors ${
                  datePreset === key
                    ? 'bg-brand text-white'
                    : 'bg-surface border border-line text-ink-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
            {datePreset === 'custom' && (
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-2.5 text-xs text-ink"
                />
                <span className="text-xs text-ink-muted">to</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-surface px-2.5 text-xs text-ink"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="text-[11px] font-medium text-ink-muted">Net Sales ({salesReport.invoiceCount} inv)</div>
              <div className="mt-1 text-base font-bold text-ink tabular-nums">
                {formatPaiseINR(salesReport.netSalesPaise)}
              </div>
              {salesReport.returnsPaise > 0 && (
                <div className="text-[11px] text-danger tabular-nums">
                  Returns: -{formatPaiseINR(salesReport.returnsPaise)}
                </div>
              )}
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="text-[11px] font-medium text-ink-muted">Cash Collected</div>
              <div className="mt-1 text-base font-bold text-ok tabular-nums">
                {formatPaiseINR(salesReport.cashCollectedPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="text-[11px] font-medium text-ink-muted">UPI / Bank</div>
              <div className="mt-1 text-base font-bold text-brand tabular-nums">
                {formatPaiseINR(salesReport.upiCollectedPaise + salesReport.bankCollectedPaise)}
              </div>
            </div>
            <div className="rounded-xl border border-line bg-surface p-3.5">
              <div className="text-[11px] font-medium text-ink-muted">Credit / Outstanding</div>
              <div className="mt-1 text-base font-bold text-warn tabular-nums">
                {formatPaiseINR(salesReport.outstandingPaise)}
              </div>
              <div className="text-[11px] text-ink-muted tabular-nums">
                GST: {formatPaiseINR(salesReport.gstTotalPaise)} · Disc: {formatPaiseINR(salesReport.discountTotalPaise)}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-surface-muted max-w-md">
            {(
              [
                ['invoices', 'Invoices'],
                ['products', 'By Product'],
                ['shops', 'By Shop'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSalesSubTab(k)}
                className={`min-h-[38px] rounded-lg text-xs font-semibold ${
                  salesSubTab === k ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {salesSubTab === 'invoices' && (
            <div className="space-y-2.5">
              {mySalesDocs.filter((d) => d.docDate >= fromDate && d.docDate <= toDate).length === 0 ? (
                <div className="rounded-xl border border-line bg-surface p-8 text-center text-sm text-ink-muted">
                  No invoices posted in this period. Tap <strong>New GST Invoice</strong> to bill a shop.
                </div>
              ) : (
                mySalesDocs
                  .filter((d) => d.docDate >= fromDate && d.docDate <= toDate)
                  .sort((a, b) => b.createdAtMs - a.createdAtMs)
                  .map((doc) => (
                    <div
                      key={doc.id}
                      className="rounded-xl border border-line bg-surface p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-ink">{doc.docNumber}</span>
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                              doc.docType === 'credit_note'
                                ? 'bg-danger-soft text-danger'
                                : doc.balancePaise === 0
                                  ? 'bg-ok-soft text-ok'
                                  : 'bg-warn-soft text-warn'
                            }`}
                          >
                            {doc.docType === 'credit_note' ? 'Credit Note' : doc.status}
                          </span>
                        </div>
                        <div className="text-xs text-ink-muted mt-0.5">
                          {doc.partySnapshot.name} · {doc.docDate} · {doc.lines.length} item(s)
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right tabular-nums">
                          <div className="text-sm font-bold text-ink">
                            {formatPaiseINR(doc.grandTotalPaise)}
                          </div>
                          {doc.docType === 'invoice' && doc.balancePaise > 0 && (
                            <div className="text-[11px] text-warn">
                              Due: {formatPaiseINR(doc.balancePaise)}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setPrintDoc(doc)}
                          className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted inline-flex items-center gap-1.5"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          <span>View</span>
                        </button>
                      </div>
                    </div>
                  ))
              )}
            </div>
          )}

          {salesSubTab === 'products' && (
            <div className="rounded-xl border border-line bg-surface divide-y divide-line">
              {salesReport.byProduct.length === 0 ? (
                <div className="p-6 text-center text-xs text-ink-muted">No product sales in this period.</div>
              ) : (
                salesReport.byProduct.map((row) => (
                  <div key={row.itemId} className="p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-ink">{row.itemName}</div>
                      <div className="text-xs text-ink-muted tabular-nums">
                        Sold: {row.qtySold} {row.unit}
                        {row.qtyReturned > 0 ? ` · Returned: ${row.qtyReturned}` : ''}
                      </div>
                    </div>
                    <div className="text-sm font-bold text-ink tabular-nums">
                      {formatPaiseINR(row.netSalesPaise)}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {salesSubTab === 'shops' && (
            <div className="rounded-xl border border-line bg-surface divide-y divide-line">
              {salesReport.byShop.length === 0 ? (
                <div className="p-6 text-center text-xs text-ink-muted">No shop sales in this period.</div>
              ) : (
                salesReport.byShop.map((row) => (
                  <div key={row.partyId} className="p-3.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-ink">{row.shopName}</div>
                      <div className="text-xs text-ink-muted tabular-nums">
                        {row.invoiceCount} invoice(s) · Collected: {formatPaiseINR(row.totalCollectedPaise)}
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-sm font-bold text-ink">{formatPaiseINR(row.netSalesPaise)}</div>
                      {row.outstandingPaise > 0 && (
                        <div className="text-[11px] text-warn">Due: {formatPaiseINR(row.outstandingPaise)}</div>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* MODE 2: MY STOCK, RETURNS & EOD RECONCILIATION */}
      {mode === 'stock' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-surface-muted">
            {(
              [
                ['stock', 'My Stock', Package],
                ['unsold_return', 'Return Unsold', ArrowLeftRight],
                ['customer_return', 'Customer Return', RotateCcw],
                ['eod', 'EOD Reconcile', ClipboardCheck],
              ] as const
            ).map(([k, lbl, Icon]) => (
              <button
                key={k}
                type="button"
                onClick={() => setStockSubTab(k)}
                className={`min-h-[42px] px-2.5 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                  stockSubTab === k ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{lbl}</span>
              </button>
            ))}
          </div>

          {stockSubTab === 'stock' && (
            <div className="rounded-xl border border-line bg-surface divide-y divide-line">
              {salesmanStockRows.length === 0 ? (
                <div className="p-8 text-center text-sm text-ink-muted">
                  No stock currently in your custody. Ask Admin to assign stock from Main Warehouse.
                </div>
              ) : (
                salesmanStockRows.map(({ item, qty }) => (
                  <div key={item.id} className="p-4 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-ink">{item.name}</div>
                      <div className="text-xs text-ink-muted tabular-nums">
                        Selling Price: {formatPaiseINR(item.sellingPricePaise)} · GST {item.gstRatePct}%
                      </div>
                    </div>
                    <div className="text-right tabular-nums">
                      <div className="text-base font-bold text-brand">
                        {qty} <span className="text-xs font-medium text-ink-muted">{item.unit}</span>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {stockSubTab === 'unsold_return' && (
            <form onSubmit={handleUnsoldReturn} className="rounded-xl border border-line bg-surface p-4 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-ink">Return Unsold Stock to Main Warehouse</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Physical custody transfer back to Main Warehouse. This is NOT a customer credit note and does not
                  alter customer receivables or GST sales.
                </p>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Product in Your Custody</label>
                  <select
                    value={unsoldItemId}
                    onChange={(e) => setUnsoldItemId(e.target.value)}
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                    required
                  >
                    <option value="">-- Select item --</option>
                    {salesmanStockRows
                      .filter((r) => r.qty > 0)
                      .map(({ item, qty }) => (
                        <option key={item.id} value={item.id}>
                          {item.name} (Available: {qty} {item.unit})
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Return Quantity</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min="0.01"
                    value={unsoldQty}
                    onChange={(e) => setUnsoldQty(e.target.value)}
                    placeholder="e.g. 5"
                    required
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  value={unsoldNotes}
                  onChange={(e) => setUnsoldNotes(e.target.value)}
                  placeholder="End-of-day handover note"
                  maxLength={200}
                  className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                />
              </div>

              <button
                type="submit"
                disabled={submittingUnsold}
                className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover disabled:opacity-60"
              >
                {submittingUnsold ? 'Returning…' : 'Transfer Unsold Stock to Warehouse'}
              </button>
            </form>
          )}

          {stockSubTab === 'customer_return' && (
            <form onSubmit={handleCustomerReturn} className="rounded-xl border border-line bg-surface p-4 space-y-4">
              <div>
                <h2 className="text-sm font-bold text-ink">Customer Sales Return (Credit Note)</h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Reverses customer receivable &amp; GST. Saleable goods return to active stock; damaged/quarantine
                  goods route to Quarantine Warehouse.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink mb-1">Original Posted Invoice</label>
                <select
                  value={returnInvoiceId}
                  onChange={(e) => {
                    setReturnInvoiceId(e.target.value);
                    setReturnQtyMap({});
                  }}
                  className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  required
                >
                  <option value="">-- Select invoice --</option>
                  {myInvoices.map((inv) => (
                    <option key={inv.id} value={inv.id}>
                      {inv.docNumber} · {inv.partySnapshot.name} · {inv.docDate} ({formatPaiseINR(inv.grandTotalPaise)})
                    </option>
                  ))}
                </select>
              </div>

              {selectedReturnInvoice && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-ink">Return Quantities</div>
                  {selectedReturnInvoice.lines.map((ln) => {
                    const already = priorReturnedByItem[ln.itemId] || 0;
                    const eligible = Math.max(0, ln.qty - already);
                    return (
                      <div
                        key={ln.lineId}
                        className="rounded-xl border border-line bg-canvas p-3 flex items-center justify-between gap-3"
                      >
                        <div>
                          <div className="text-sm font-semibold text-ink">{ln.name}</div>
                          <div className="text-xs text-ink-muted tabular-nums">
                            Invoiced: {ln.qty} · Prior returned: {already} · Eligible: {eligible} {ln.unit}
                          </div>
                        </div>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max={eligible}
                          step="0.01"
                          value={returnQtyMap[ln.itemId] ?? ''}
                          onChange={(e) =>
                            setReturnQtyMap((prev) => ({ ...prev, [ln.itemId]: e.target.value }))
                          }
                          placeholder="0"
                          className="h-11 w-24 rounded-xl border border-line bg-surface px-2.5 text-sm text-right tabular-nums text-ink"
                        />
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Stock Condition</label>
                  <select
                    value={returnCondition}
                    onChange={(e) => setReturnCondition(e.target.value as ReturnStockCondition)}
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  >
                    <option value="saleable">Saleable (restock active warehouse)</option>
                    <option value="damaged">Damaged (route to Quarantine)</option>
                    <option value="quarantine">Quarantine / Inspection</option>
                    <option value="lost">Lost / Not Returned Physically</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Return Reason *</label>
                  <input
                    type="text"
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="e.g. Damaged pack / Near expiry"
                    required
                    minLength={3}
                    maxLength={200}
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingReturn || !selectedReturnInvoice}
                className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover disabled:opacity-60"
              >
                {submittingReturn ? 'Posting Credit Note…' : 'Post Customer Credit Note'}
              </button>
            </form>
          )}

          {stockSubTab === 'eod' && (
            <div className="rounded-xl border border-line bg-surface p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-ink">End-of-Day Stock Reconciliation</h2>
                  <p className="text-xs text-ink-muted">
                    Formula: Opening + Received - Sold + Customer Returns - Unsold Returns = Expected Closing.
                    Variances are recorded explicitly and never silently forced to match.
                  </p>
                </div>
                <input
                  type="date"
                  value={eodDate}
                  onChange={(e) => setEodDate(e.target.value)}
                  className="h-10 rounded-xl border border-line bg-canvas px-3 text-xs text-ink"
                />
              </div>

              {eodRows.length === 0 ? (
                <div className="p-6 text-center text-xs text-ink-muted">
                  No stock movements recorded for your warehouse on or before {eodDate}.
                </div>
              ) : (
                <div className="space-y-3">
                  {eodRows.map((row) => {
                    const actualInput = actualCounts[row.itemId] ?? String(row.expectedClosingQty);
                    const actualNum = Number(actualInput);
                    const variance = Number.isFinite(actualNum)
                      ? Number((actualNum - row.expectedClosingQty).toFixed(4))
                      : 0;
                    return (
                      <div key={row.itemId} className="rounded-xl border border-line bg-canvas p-3.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="text-sm font-bold text-ink">{row.itemName}</div>
                          <div className="text-xs font-semibold tabular-nums text-brand">
                            Expected: {row.expectedClosingQty} {row.unit}
                          </div>
                        </div>
                        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 text-[11px] text-ink-muted tabular-nums">
                          <div>Open: {row.openingQty}</div>
                          <div>Recv: +{row.receivedQty}</div>
                          <div>Sold: -{row.soldQty}</div>
                          <div>CustRet: +{row.customerReturnQty}</div>
                          <div>UnsoldRet: -{row.unsoldReturnQty}</div>
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2.5 pt-1">
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-muted mb-1">
                              Actual Physical Count ({row.unit})
                            </label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0"
                              value={actualInput}
                              onChange={(e) =>
                                setActualCounts((prev) => ({ ...prev, [row.itemId]: e.target.value }))
                              }
                              className="h-11 w-full rounded-xl border border-line bg-surface px-3 text-sm tabular-nums text-ink"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-ink-muted mb-1">
                              Variance:{' '}
                              <span
                                className={
                                  variance === 0 ? 'text-ok font-bold' : 'text-danger font-bold'
                                }
                              >
                                {variance > 0 ? `+${variance}` : variance} {row.unit}
                              </span>
                            </label>
                            <input
                              type="text"
                              value={varianceReasons[row.itemId] ?? ''}
                              onChange={(e) =>
                                setVarianceReasons((prev) => ({ ...prev, [row.itemId]: e.target.value }))
                              }
                              placeholder={
                                variance !== 0 ? 'Mandatory variance reason…' : 'Optional note (matched)'
                              }
                              className={`h-11 w-full rounded-xl border bg-surface px-3 text-sm text-ink ${
                                variance !== 0 ? 'border-danger' : 'border-line'
                              }`}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    onClick={handleSaveEodReconciliation}
                    className="min-h-[44px] px-5 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover inline-flex items-center gap-2"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Submit EOD Stock Reconciliation</span>
                  </button>
                </div>
              )}

              {eodNotes.filter((n) => n.salesmanUid === currentUser.uid).length > 0 && (
                <div className="pt-3 border-t border-line space-y-2">
                  <div className="text-xs font-bold text-ink">Recent Saved Reconciliations</div>
                  {eodNotes
                    .filter((n) => n.salesmanUid === currentUser.uid)
                    .slice(0, 5)
                    .map((note) => {
                      const varCount = note.rows.filter((r) => r.varianceQty !== 0).length;
                      return (
                        <div key={note.id} className="text-xs text-ink-muted flex justify-between">
                          <span>
                            {note.date} · {note.rows.length} item(s)
                          </span>
                          <span className={varCount > 0 ? 'text-danger font-semibold' : 'text-ok font-semibold'}>
                            {varCount > 0 ? `${varCount} variance(s)` : 'Matched'}
                          </span>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MOBILE NEW GST INVOICE MODAL */}
      {invoiceModalOpen && (
        <div
          className="fixed inset-0 z-[1100] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full sm:max-w-2xl max-h-[94dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Receipt className="h-5 w-5 text-brand" />
                <h2 className="text-base font-bold text-ink">New Mobile GST Invoice</h2>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceModalOpen(false)}
                className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:bg-surface-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handlePostMobileInvoice} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Shop / Customer *</label>
                  <select
                    value={selectedShopId}
                    onChange={(e) => setSelectedShopId(e.target.value)}
                    required
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  >
                    <option value="">-- Select shop --</option>
                    {shops.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.shopName} {s.area ? `(${s.area})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Route</label>
                  <select
                    value={selectedRouteId}
                    onChange={(e) => setSelectedRouteId(e.target.value)}
                    className="h-12 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  >
                    <option value="">-- Optional route --</option>
                    {routes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-ink">Add Product From My Stock</label>
                <div className="relative">
                  <Search className="h-4 w-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={productSearch}
                    onChange={(e) => setProductSearch(e.target.value)}
                    placeholder="Search allocated product name, SKU, barcode…"
                    className="h-11 w-full rounded-xl border border-line bg-canvas pl-10 pr-3 text-sm text-ink"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto rounded-xl border border-line divide-y divide-line">
                  {filteredPickerItems.length === 0 ? (
                    <div className="p-3 text-xs text-ink-muted text-center">
                      No available stock matches your search.
                    </div>
                  ) : (
                    filteredPickerItems.slice(0, 12).map((item) => {
                      const avail = stockByItemId[item.id] ?? 0;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleAddProductLine(item)}
                          className="w-full px-3 py-2.5 text-left hover:bg-surface-muted flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-ink truncate">{item.name}</div>
                            <div className="text-[11px] text-ink-muted tabular-nums">
                              {formatPaiseINR(item.sellingPricePaise)} · GST {item.gstRatePct}%
                            </div>
                          </div>
                          <span className="text-xs font-bold text-brand shrink-0 tabular-nums">
                            {item.trackStock ? `${avail} ${item.unit}` : 'Service'} +
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {lines.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-bold text-ink">Invoice Lines ({lines.length})</div>
                  {lines.map((ln) => {
                    const item = activeItems.find((i) => i.id === ln.itemId);
                    if (!item) return null;
                    const avail = stockByItemId[item.id] ?? 0;
                    return (
                      <div key={ln.key} className="rounded-xl border border-line bg-canvas p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-xs font-bold text-ink">
                            {item.name}{' '}
                            {item.trackStock && (
                              <span className="font-normal text-ink-muted">(Avail: {avail})</span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((x) => x.key !== ln.key))}
                            className="text-danger p-1"
                            aria-label="Remove line"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          <div>
                            <label className="block text-[10px] text-ink-muted">Qty ({item.unit})</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0.01"
                              value={ln.qty}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) => (x.key === ln.key ? { ...x, qty: e.target.value } : x)),
                                )
                              }
                              className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-xs tabular-nums text-ink"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-ink-muted">Rate (₹)</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0"
                              value={ln.unitPriceRupees}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.key === ln.key ? { ...x, unitPriceRupees: e.target.value } : x,
                                  ),
                                )
                              }
                              className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-xs tabular-nums text-ink"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] text-ink-muted">Disc %</label>
                            <input
                              type="number"
                              inputMode="decimal"
                              step="0.1"
                              min="0"
                              max="100"
                              value={ln.discountPct}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.key === ln.key ? { ...x, discountPct: e.target.value } : x,
                                  ),
                                )
                              }
                              className="h-10 w-full rounded-lg border border-line bg-surface px-2 text-xs tabular-nums text-ink"
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">
                    Invoice Disc % (Max {dataset.settings.maxSalesmanDiscountPct ?? 15}%)
                  </label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="100"
                    step="0.1"
                    value={invoiceDiscountPct}
                    onChange={(e) => setInvoiceDiscountPct(e.target.value)}
                    className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">Cash Received (₹)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={cashRupees}
                    onChange={(e) => setCashRupees(e.target.value)}
                    className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">UPI Received (₹)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={upiRupees}
                    onChange={(e) => setUpiRupees(e.target.value)}
                    className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm tabular-nums text-ink"
                  />
                </div>
              </div>

              {Number(upiRupees) > 0 && (
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">UPI Reference / UTR (Optional)</label>
                  <input
                    type="text"
                    value={upiRef}
                    onChange={(e) => setUpiRef(e.target.value)}
                    placeholder="e.g. 436219881234"
                    maxLength={60}
                    className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-ink mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={invoiceNotes}
                  onChange={(e) => setInvoiceNotes(e.target.value)}
                  placeholder="Delivery note"
                  maxLength={200}
                  className="h-11 w-full rounded-xl border border-line bg-canvas px-3 text-sm text-ink"
                />
              </div>

              {invoiceCalculation && (
                <div className="rounded-xl border border-line bg-surface-muted p-3.5 text-xs space-y-1 tabular-nums">
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Taxable Value</span>
                    <span className="font-semibold text-ink">
                      {formatPaiseINR(invoiceCalculation.totals.taxableTotalPaise)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-ink-muted">
                      GST ({invoiceCalculation.taxDirection === 'intra_state' ? 'CGST + SGST' : invoiceCalculation.taxDirection === 'inter_state' ? 'IGST' : 'Exempt'})
                    </span>
                    <span className="font-semibold text-ink">
                      {formatPaiseINR(invoiceCalculation.totals.taxTotalPaise)}
                    </span>
                  </div>
                  <div className="flex justify-between text-sm font-bold text-ink pt-1 border-t border-line">
                    <span>Grand Total</span>
                    <span>{formatPaiseINR(invoiceCalculation.totals.grandTotalPaise)}</span>
                  </div>
                  <div className="flex justify-between text-warn font-semibold">
                    <span>Balance / Credit</span>
                    <span>
                      {formatPaiseINR(
                        Math.max(
                          0,
                          invoiceCalculation.totals.grandTotalPaise -
                            rupeesToPaise(Number(cashRupees) || 0) -
                            rupeesToPaise(Number(upiRupees) || 0),
                        ),
                      )}
                    </span>
                  </div>
                </div>
              )}

              {cloudReadError && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-900 font-medium">
                  {cloudReadError}
                </div>
              )}

              {partialRecovery && (
                <div className="rounded-xl bg-amber-50 border border-amber-300 px-3.5 py-2.5 text-xs text-amber-950 font-medium" role="status">
                  Partial commit alert: Invoice <strong>{partialRecovery.docNumber}</strong> is already posted. Tap &ldquo;Retry Pending Payment&rdquo; below to safely complete the {partialRecovery.failedStage.toUpperCase()} payment without duplicating the invoice.
                </div>
              )}

              {invoiceError && (
                <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger font-medium" role="alert">
                  {invoiceError}
                </div>
              )}

              <div className="flex gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setPartialRecovery(null);
                    setInvoiceModalOpen(false);
                  }}
                  className="h-12 flex-1 rounded-xl border border-line bg-surface text-sm font-semibold text-ink"
                >
                  {partialRecovery ? 'Close (Invoice Saved)' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={submittingInvoice || !invoiceCalculation}
                  className="h-12 flex-[2] rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                >
                  <IndianRupee className="h-4 w-4" />
                  <span>
                    {submittingInvoice
                      ? 'Posting…'
                      : partialRecovery
                        ? 'Retry Pending Payment'
                        : 'Post GST Invoice'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {printDoc && <InvoicePrintModal doc={printDoc} bt={bt} onClose={() => setPrintDoc(null)} />}
    </div>
  );
}

export default SalesmanDistributorView;
