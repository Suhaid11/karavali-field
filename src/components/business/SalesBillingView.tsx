import { useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Edit3,
  FileText,
  Loader2,
  Plus,
  Printer,
  RotateCcw,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import type { SaleEntry } from '../../types';
import {
  INDIAN_STATES,
  type Party,
  type PriceTaxMode,
  type ReturnStockCondition,
  type SalesDocType,
  type SalesDocument,
} from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import {
  calculateDocumentTotals,
  canConvertSalesDoc,
  determineTaxDirection,
  formatPaiseINR,
  getIndianFinancialYear,
  isSaleEntryAlreadyInvoiced,
  isValidGstinFormat,
  makePartySnapshot,
  makeSellerSnapshot,
  parseRupeesToPaise,
  resolveStateName,
  type LineInput,
} from '../../utils/billing';
import { getItemStockQty } from '../../utils/inventory';
import {
  computePriorReturnedQtyByItem,
  getMainWarehouse,
  getQuarantineWarehouse,
} from '../../utils/distributorOps';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';
import { InvoicePrintModal } from './InvoicePrintModal';

interface SalesBillingViewProps {
  dataset: BusinessDataset;
  repo: BusinessRepository;
  fieldSales: SaleEntry[];
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => Promise<void> | void;
  onRefreshDataset: () => Promise<void>;
}

export function SalesBillingView({
  dataset,
  repo,
  fieldSales,
  actorUid,
  actorName,
  postingDisabled = false,
  bt,
  onUpdateDataset,
  onRefreshDataset,
}: SalesBillingViewProps) {
  const [filterType, setFilterType] = useState<'all' | SalesDocType>('all');
  const [search, setSearch] = useState('');
  const [printDoc, setPrintDoc] = useState<SalesDocument | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);
  const [editingDraftId, setEditingDraftId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  // Logical operation idempotency key retained across retries for the same builder form / conversion
  const opIdemKeyRef = useRef<string>('');

  // Quick Add Customer inline modal state
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcPhone, setQcPhone] = useState('');
  const [qcGstin, setQcGstin] = useState('');
  const [qcStateCode, setQcStateCode] = useState(dataset.settings.stateCode || '29');

  // Credit Note (Customer Return) modal state
  const [returnSourceInv, setReturnSourceInv] = useState<SalesDocument | null>(null);
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnCondition, setReturnCondition] = useState<ReturnStockCondition>('saleable');
  const [returnReason, setReturnReason] = useState('');
  const returnIdemKeyRef = useRef<string>('');

  // Builder state
  const [builderType, setBuilderType] = useState<SalesDocType>('invoice');
  const [partyId, setPartyId] = useState<string>(
    dataset.parties.find((p) => p.type !== 'supplier')?.id ?? '',
  );
  const [warehouseId, setWarehouseId] = useState<string>(
    getMainWarehouse(dataset.warehouses)?.id ?? dataset.warehouses[0]?.id ?? '',
  );
  const [priceMode, setPriceMode] = useState<PriceTaxMode>('exclusive');
  const [docDate, setDocDate] = useState<string>(getIndiaDateString());
  const [invDiscountRs, setInvDiscountRs] = useState<string>('0');
  const [notes, setNotes] = useState('');
  const [linkedSaleEntry, setLinkedSaleEntry] = useState<SaleEntry | null>(null);
  const [draftLines, setDraftLines] = useState<LineInput[]>([]);

  const customerParties = useMemo(
    () => dataset.parties.filter((p) => p.type !== 'supplier' && p.active),
    [dataset.parties],
  );
  const selectedParty = customerParties.find((p) => p.id === partyId) ?? customerParties[0];
  const taxDirection = useMemo(
    () =>
      determineTaxDirection(
        dataset.settings.stateCode,
        selectedParty?.stateCode ?? dataset.settings.stateCode,
        dataset.settings.gstRegistered,
      ),
    [dataset.settings.stateCode, dataset.settings.gstRegistered, selectedParty],
  );

  const computedPreview = useMemo(
    () =>
      calculateDocumentTotals(draftLines, {
        taxDirection,
        priceMode,
        invoiceDiscountPaise: parseRupeesToPaise(invDiscountRs),
        roundOffEnabled: dataset.settings.roundOffEnabled,
      }),
    [draftLines, taxDirection, priceMode, invDiscountRs, dataset.settings.roundOffEnabled],
  );

  const itemFallbackCosts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of dataset.items) {
      map[it.id] = it.purchaseCostPaise;
    }
    return map;
  }, [dataset.items]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...dataset.salesDocs]
      .filter((d) => (filterType === 'all' ? true : d.docType === filterType))
      .filter((d) =>
        !q
          ? true
          : d.docNumber.toLowerCase().includes(q) ||
            d.partySnapshot.name.toLowerCase().includes(q),
      )
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [dataset.salesDocs, filterType, search]);

  const unbilledFieldSales = useMemo(
    () => fieldSales.filter((s) => s.saleAmount > 0 && !isSaleEntryAlreadyInvoiced(dataset.salesDocs, s.id)),
    [fieldSales, dataset.salesDocs],
  );

  const makeInitialLine = (): LineInput[] => {
    const firstItem = dataset.items.find((i) => i.active);
    if (!firstItem) return [];
    return [
      {
        lineId: makeBizId('ln'),
        itemId: firstItem.id,
        name: firstItem.name,
        sku: firstItem.sku,
        hsnSac: firstItem.hsnSac,
        unit: firstItem.unit,
        qty: 1,
        unitPricePaise: firstItem.sellingPricePaise,
        discountPct: firstItem.defaultDiscountPct ?? 0,
        gstClassification: firstItem.gstClassification,
        gstRatePct: firstItem.gstRatePct,
        trackStock: firstItem.trackStock,
      },
    ];
  };

  const openNewDoc = (type: SalesDocType, fromSale?: SaleEntry) => {
    setErrorMsg('');
    setInfoMsg('');
    setEditingDraftId(null);
    setBuilderType(type);
    setDocDate(fromSale?.routeDate || getIndiaDateString());
    setInvDiscountRs('0');
    setPriceMode('exclusive');
    setWarehouseId(getMainWarehouse(dataset.warehouses)?.id ?? dataset.warehouses[0]?.id ?? '');
    opIdemKeyRef.current = makeBizId(`idem_${type}`);
    if (fromSale) {
      setLinkedSaleEntry(fromSale);
      const matchedParty = customerParties.find((p) => p.linkedShopId === fromSale.shopId);
      if (matchedParty) setPartyId(matchedParty.id);
      setDraftLines([
        {
          lineId: makeBizId('ln'),
          itemId: 'field_custom',
          name: fromSale.product,
          sku: 'FIELD',
          hsnSac: '',
          unit: 'Unit',
          qty: Math.max(1, fromSale.quantity || 1),
          unitPricePaise: Math.round(
            parseRupeesToPaise(fromSale.saleAmount) / Math.max(1, fromSale.quantity || 1),
          ),
          discountPct: 0,
          gstClassification: 'taxable',
          gstRatePct: 0,
          trackStock: false,
        },
      ]);
      setNotes(`Linked from field visit ${fromSale.visitId} (${fromSale.salesmanName})`);
    } else {
      setLinkedSaleEntry(null);
      setNotes('');
      setDraftLines(makeInitialLine());
      if (!partyId && customerParties[0]) setPartyId(customerParties[0].id);
    }
    setShowBuilder(true);
  };

  const openEditDraft = (draft: SalesDocument) => {
    if (draft.status !== 'draft') return;
    setErrorMsg('');
    setInfoMsg('');
    setEditingDraftId(draft.id);
    setBuilderType(draft.docType);
    setPartyId(draft.partyId);
    setWarehouseId(draft.warehouseId || getMainWarehouse(dataset.warehouses)?.id || '');
    setPriceMode(draft.priceMode);
    setDocDate(draft.docDate);
    setInvDiscountRs(String((draft.invoiceDiscountPaise || 0) / 100));
    setNotes(draft.notes || '');
    setLinkedSaleEntry(null);
    opIdemKeyRef.current = makeBizId(`idem_post_${draft.id}`);
    setDraftLines(
      draft.lines.map((l) => ({
        lineId: l.lineId,
        itemId: l.itemId,
        name: l.name,
        sku: l.sku,
        hsnSac: l.hsnSac,
        unit: l.unit,
        qty: l.qty,
        unitPricePaise: l.unitPricePaise,
        discountPct: l.discountPct,
        discountFlatPaise: l.discountFlatPaise,
        gstClassification: l.gstClassification,
        gstRatePct: l.gstRatePct,
        trackStock: l.trackStock,
      })),
    );
    setShowBuilder(true);
  };

  const handleQuickAddCustomer = async () => {
    setErrorMsg('');
    if (qcName.trim().length < 2) {
      setErrorMsg('Customer name must be at least 2 characters.');
      return;
    }
    if (qcGstin.trim() && !isValidGstinFormat(qcGstin)) {
      setErrorMsg('Invalid GSTIN format.');
      return;
    }
    const nowMs = Date.now();
    const newParty: Party = {
      id: makeBizId('party'),
      type: 'customer',
      name: qcName.trim(),
      contactPerson: '',
      phone: qcPhone.trim(),
      email: '',
      gstin: qcGstin.trim().toUpperCase(),
      billingAddress: '',
      shippingAddress: '',
      city: '',
      pinCode: '',
      stateCode: qcStateCode,
      stateName: resolveStateName(qcStateCode),
      creditDays: 0,
      creditLimitPaise: 0,
      openingBalancePaise: 0,
      openingBalanceSide: 'dr',
      notes: '',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await repo.saveParty(newParty, actorUid);
    await onRefreshDataset();
    setPartyId(newParty.id);
    setQcName('');
    setQcPhone('');
    setQcGstin('');
    setShowQuickCustomer(false);
  };

  const buildDraftDocument = (): SalesDocument | null => {
    if (!selectedParty) {
      setErrorMsg('Please select or add a customer party.');
      return null;
    }
    if (draftLines.length === 0) {
      setErrorMsg('Add at least one line item.');
      return null;
    }
    if (draftLines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) {
      setErrorMsg('All line quantities must be greater than zero.');
      return null;
    }
    if (linkedSaleEntry && isSaleEntryAlreadyInvoiced(dataset.salesDocs, linkedSaleEntry.id)) {
      setErrorMsg('This field sale entry is already invoiced.');
      return null;
    }
    const wh = dataset.warehouses.find((w) => w.id === warehouseId) ?? getMainWarehouse(dataset.warehouses);
    if (!wh) {
      setErrorMsg('No active warehouse found.');
      return null;
    }
    const fy = getIndianFinancialYear(docDate, dataset.settings.fyStartMonth);
    const nowMs = Date.now();
    const dueDays = selectedParty.creditDays || 0;
    const dueDate = new Date(Date.parse(`${docDate}T00:00:00Z`) + dueDays * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const existing = editingDraftId ? dataset.salesDocs.find((d) => d.id === editingDraftId) : undefined;
    return {
      id: existing?.id ?? makeBizId(builderType),
      docType: builderType,
      docNumber: '', // Drafts NEVER consume official documentSequences
      financialYear: fy,
      docDate,
      dueDate,
      status: 'draft',
      partyId: selectedParty.id,
      partySnapshot: makePartySnapshot(selectedParty),
      sellerSnapshot: makeSellerSnapshot(dataset.settings),
      placeOfSupplyCode: selectedParty.stateCode,
      placeOfSupplyName: selectedParty.stateName || resolveStateName(selectedParty.stateCode),
      taxDirection,
      priceMode,
      warehouseId: wh.id,
      ...computedPreview,
      paidPaise: 0,
      balancePaise: computedPreview.grandTotalPaise,
      notes,
      linkedVisitId: linkedSaleEntry?.visitId ?? existing?.linkedVisitId,
      linkedSaleEntryId: linkedSaleEntry?.id ?? existing?.linkedSaleEntryId,
      salesmanUid: linkedSaleEntry?.salesmanUid ?? existing?.salesmanUid,
      salesmanName: linkedSaleEntry?.salesmanName ?? existing?.salesmanName,
      offlineDraft: true,
      createdByUid: existing?.createdByUid ?? actorUid,
      createdAtMs: existing?.createdAtMs ?? nowMs,
      updatedAtMs: nowMs,
    };
  };

  /**
   * Saves a pure DRAFT without touching documentSequences, stockMovements, journals, or official auditLogs!
   * Fixes the Phase 5.4 Quotation Draft Sequence Bug.
   */
  const handleSaveDraft = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    const draft = buildDraftDocument();
    if (!draft) return;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const exists = dataset.salesDocs.some((d) => d.id === draft.id);
      const nextSalesDocs = exists
        ? dataset.salesDocs.map((d) => (d.id === draft.id ? draft : d))
        : [draft, ...dataset.salesDocs];
      await onUpdateDataset({
        ...dataset,
        salesDocs: nextSalesDocs,
      });
      setInfoMsg(`Saved ${draft.docType.replace('_', ' ')} draft (no serial number consumed).`);
      setShowBuilder(false);
      setEditingDraftId(null);
      setLinkedSaleEntry(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save draft.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  /**
   * Atomically posts an official Sales Invoice via BusinessRepository.postSalesInvoice().
   */
  const handlePostInvoice = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official posting in Emulator mode is blocked until local Firestore Emulator (JDK 25+) verification completes.');
      return;
    }
    const draft = buildDraftDocument();
    if (!draft) return;
    const wh = dataset.warehouses.find((w) => w.id === draft.warehouseId) ?? getMainWarehouse(dataset.warehouses);
    if (!wh) {
      setErrorMsg('Selected warehouse not found.');
      return;
    }

    const invoiceDraft: SalesDocument = {
      ...draft,
      docType: 'invoice',
    };

    if (!opIdemKeyRef.current) {
      opIdemKeyRef.current = makeBizId(`idem_inv_${invoiceDraft.id}`);
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postSalesInvoice({
        invoiceDraft,
        settings: dataset.settings,
        warehouse: wh,
        itemFallbackCosts,
        idempotencyKey: opIdemKeyRef.current,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(
        res.idempotentReplay
          ? `Already posted as ${res.docNumber} (idempotent replay).`
          : `Posted official GST Invoice ${res.docNumber}.`,
      );
      opIdemKeyRef.current = '';
      setShowBuilder(false);
      setEditingDraftId(null);
      setLinkedSaleEntry(null);
    } catch (err) {
      // Keep opIdemKeyRef.current intact so retries are safe!
      setErrorMsg(err instanceof Error ? err.message : 'Failed to post invoice atomically.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  /**
   * Converts a draft quotation / draft invoice into an officially posted Sales Invoice via repo.postSalesInvoice().
   */
  const handleConvertOrPost = async (source: SalesDocument) => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official posting in Emulator mode is blocked until local Firestore Emulator (JDK 25+) verification completes.');
      return;
    }
    const wh = dataset.warehouses.find((w) => w.id === source.warehouseId) ?? getMainWarehouse(dataset.warehouses);
    if (!wh) {
      setErrorMsg('Warehouse not found for this document.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const today = getIndiaDateString();
      const isDirectDraftInvoice = source.docType === 'invoice' && source.status === 'draft';
      const invId = isDirectDraftInvoice ? source.id : makeBizId('invoice');
      const invoiceDraft: SalesDocument = {
        ...source,
        id: invId,
        docType: 'invoice',
        docNumber: '',
        docDate: today,
        status: 'draft',
        convertedFromId: isDirectDraftInvoice ? source.convertedFromId : source.id,
        convertedFromType: isDirectDraftInvoice ? source.convertedFromType : source.docType,
        convertedToId: undefined,
        paidPaise: 0,
        balancePaise: source.grandTotalPaise,
      };
      const idemKey = `conv_inv_${source.id}`;
      const res = await repo.postSalesInvoice({
        invoiceDraft,
        settings: dataset.settings,
        warehouse: wh,
        itemFallbackCosts,
        idempotencyKey: idemKey,
        actorUid,
        actorName,
      });

      // Source draft transition (draft -> converted) is now performed atomically inside postSalesInvoiceTx!
      await onRefreshDataset();
      setInfoMsg(`Posted Invoice ${res.docNumber} atomically.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post invoice.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const openCreditNoteModal = (inv: SalesDocument) => {
    setErrorMsg('');
    setInfoMsg('');
    const prior = computePriorReturnedQtyByItem(dataset.salesDocs, inv.id);
    const initQty: Record<string, number> = {};
    for (const l of inv.lines) {
      const rem = Math.max(0, l.qty - (prior[l.itemId] ?? 0));
      initQty[l.itemId] = rem;
    }
    setReturnQtyMap(initQty);
    setReturnCondition('saleable');
    setReturnReason('');
    returnIdemKeyRef.current = makeBizId(`idem_cn_${inv.id}`);
    setReturnSourceInv(inv);
  };

  const handleSubmitCreditNote = async () => {
    if (!returnSourceInv || submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Official Credit Note posting in Emulator mode is blocked pending JDK 25+ verification.');
      return;
    }
    const prior = computePriorReturnedQtyByItem(dataset.salesDocs, returnSourceInv.id);
    const returnLines: LineInput[] = [];
    for (const l of returnSourceInv.lines) {
      const q = Number(returnQtyMap[l.itemId] ?? 0);
      if (q <= 0) continue;
      const eligible = Math.max(0, l.qty - (prior[l.itemId] ?? 0));
      if (q > eligible) {
        setErrorMsg(`Return qty for ${l.name} (${q}) exceeds remaining eligible qty (${eligible}).`);
        return;
      }
      returnLines.push({
        lineId: makeBizId('cnln'),
        itemId: l.itemId,
        name: l.name,
        sku: l.sku,
        hsnSac: l.hsnSac,
        unit: l.unit,
        qty: q,
        unitPricePaise: l.unitPricePaise,
        discountPct: l.discountPct,
        discountFlatPaise: 0,
        gstClassification: l.gstClassification,
        gstRatePct: l.gstRatePct,
        trackStock: l.trackStock,
      });
    }
    if (returnLines.length === 0) {
      setErrorMsg('Enter a positive return quantity for at least one item.');
      return;
    }
    if (!returnReason.trim()) {
      setErrorMsg('Please enter a return reason.');
      return;
    }

    const wh = dataset.warehouses.find((w) => w.id === returnSourceInv.warehouseId) ?? getMainWarehouse(dataset.warehouses);
    if (!wh) {
      setErrorMsg('Target warehouse not found.');
      return;
    }
    const quarantineWh = getQuarantineWarehouse(dataset.warehouses);
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today, dataset.settings.fyStartMonth);
    const nowMs = Date.now();
    const calc = calculateDocumentTotals(returnLines, {
      taxDirection: returnSourceInv.taxDirection,
      priceMode: returnSourceInv.priceMode,
      roundOffEnabled: dataset.settings.roundOffEnabled,
    });

    const cnDraft: SalesDocument = {
      id: makeBizId('cn'),
      docType: 'credit_note',
      docNumber: '',
      financialYear: fy,
      docDate: today,
      dueDate: today,
      status: 'draft',
      partyId: returnSourceInv.partyId,
      partySnapshot: returnSourceInv.partySnapshot,
      sellerSnapshot: makeSellerSnapshot(dataset.settings),
      placeOfSupplyCode: returnSourceInv.placeOfSupplyCode,
      placeOfSupplyName: returnSourceInv.placeOfSupplyName,
      taxDirection: returnSourceInv.taxDirection,
      priceMode: returnSourceInv.priceMode,
      warehouseId: wh.id,
      ...calc,
      paidPaise: 0,
      balancePaise: calc.grandTotalPaise,
      notes: `Return against ${returnSourceInv.docNumber}: ${returnReason.trim()}`,
      originalInvoiceId: returnSourceInv.id,
      restockOnReturn: returnCondition === 'saleable',
      returnCondition,
      returnReason: returnReason.trim(),
      salesmanUid: returnSourceInv.salesmanUid,
      salesmanName: returnSourceInv.salesmanName,
      routeId: returnSourceInv.routeId,
      routeName: returnSourceInv.routeName,
      shopId: returnSourceInv.shopId,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postCreditNote({
        creditNoteDraft: cnDraft,
        settings: dataset.settings,
        warehouse: wh,
        quarantineWarehouse: quarantineWh,
        priorReturnedQtyByItem: prior,
        itemFallbackCosts,
        idempotencyKey: returnIdemKeyRef.current || makeBizId('idem_cn'),
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted Credit Note ${res.docNumber} (${returnCondition}).`);
      setReturnSourceInv(null);
      returnIdemKeyRef.current = '';
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post credit note.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-bold text-ink">{bt.salesTitle}</h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => openNewDoc('quotation')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.newQuotation}
          </button>
          <button
            type="button"
            onClick={() => openNewDoc('invoice')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.newInvoice}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          {errorMsg}
        </div>
      )}
      {infoMsg && (
        <div className="rounded-lg border border-ok/30 bg-ok-soft px-3 py-2 text-xs text-ok">
          {infoMsg}
        </div>
      )}

      {/* Field Sales Bridge */}
      {unbilledFieldSales.length > 0 && (
        <div className="rounded-xl border border-line bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-semibold text-ink">{bt.fieldSalesBridgeTitle}</h3>
              <p className="text-xs text-ink-muted">{bt.fieldSalesBridgeDesc}</p>
            </div>
          </div>
          <div className="mt-3 divide-y divide-line">
            {unbilledFieldSales.slice(0, 4).map((fs) => (
              <div key={fs.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                <div>
                  <span className="font-medium text-ink">{fs.shopName}</span>
                  <span className="text-ink-muted"> · {fs.product} × {fs.quantity} · ₹{fs.saleAmount} · {fs.routeDate}</span>
                </div>
                <button
                  type="button"
                  onClick={() => openNewDoc('invoice', fs)}
                  className="inline-flex items-center gap-1 rounded-lg border border-brand px-2.5 py-1 text-xs font-medium text-brand hover:bg-brand-soft"
                >
                  <FileText className="h-3.5 w-3.5" />
                  {bt.createFromFieldSale}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={bt.searchPlaceholder}
          className="rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink w-56"
        />
        {(['all', 'invoice', 'quotation', 'credit_note'] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setFilterType(t)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium capitalize ${
              filterType === t ? 'bg-brand-dark text-white' : 'bg-surface border border-line text-ink-muted'
            }`}
          >
            {t.replace('_', ' ')}
          </button>
        ))}
      </div>

      {/* Document Table */}
      <div className="rounded-xl border border-line bg-surface overflow-x-auto">
        {filteredDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12 px-4 text-center text-xs text-ink-muted">
            <FileText className="h-7 w-7 opacity-40" />
            <p className="font-medium text-ink">No sales invoices, quotations, or credit notes yet.</p>
            <p>Create your first GST invoice or quotation draft using the buttons above.</p>
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2.5 font-medium">{bt.docNumber}</th>
                <th className="px-3 py-2.5 font-medium">{bt.date}</th>
                <th className="px-3 py-2.5 font-medium">{bt.party}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.taxable}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.gst}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.total}</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.balance}</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium text-right">{bt.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {filteredDocs.map((d) => (
                <tr key={d.id} className="hover:bg-surface-muted/40">
                  <td className="px-3 py-2.5 font-mono font-medium text-ink">
                    {d.docNumber || bt.draftOfflineLabel}
                    <div className="font-sans text-[10px] text-ink-muted uppercase">
                      {d.docType.replace('_', ' ')}
                      {d.returnCondition ? ` · ${d.returnCondition}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-ink-muted">{d.docDate}</td>
                  <td className="px-3 py-2.5 font-medium text-ink">
                    {d.partySnapshot.name}
                    <div className="text-[10px] font-normal text-ink-muted">
                      {d.placeOfSupplyName} · {d.taxDirection === 'inter_state' ? 'IGST' : 'CGST/SGST'}
                      {d.salesmanName ? ` · ${d.salesmanName}` : ''}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right">{formatPaiseINR(d.taxableTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right">{formatPaiseINR(d.taxTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{formatPaiseINR(d.grandTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right text-warn">{formatPaiseINR(d.balancePaise)}</td>
                  <td className="px-3 py-2.5 capitalize">
                    <span
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                        d.status === 'posted'
                          ? 'bg-ok-soft text-ok'
                          : d.status === 'converted'
                            ? 'bg-brand-soft text-brand'
                            : 'bg-warn-soft text-warn'
                      }`}
                    >
                      {d.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setPrintDoc(d)}
                        title={bt.printInvoice}
                        className="rounded border border-line p-1 text-ink-muted hover:text-brand"
                      >
                        <Printer className="h-3.5 w-3.5" />
                      </button>
                      {d.status === 'draft' && (
                        <button
                          type="button"
                          onClick={() => openEditDraft(d)}
                          title="Edit Draft"
                          className="rounded border border-line p-1 text-ink-muted hover:text-brand"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {((d.docType === 'invoice' && d.status === 'draft') ||
                        canConvertSalesDoc(d, 'invoice')) && (
                        <button
                          type="button"
                          disabled={submitting || postingDisabled}
                          onClick={() => handleConvertOrPost(d)}
                          title={d.docType === 'invoice' ? bt.postInvoice : bt.convertToInvoice}
                          className="rounded border border-line p-1 text-ink-muted hover:text-ok disabled:opacity-40"
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                        </button>
                      )}
                      {canConvertSalesDoc(d, 'credit_note') && (
                        <button
                          type="button"
                          disabled={submitting || postingDisabled}
                          onClick={() => openCreditNoteModal(d)}
                          title={bt.issueCreditNote}
                          className="rounded border border-line p-1 text-ink-muted hover:text-danger disabled:opacity-40"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Document Builder Modal */}
      {showBuilder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-base font-bold text-ink">
                {editingDraftId
                  ? `Edit ${builderType.replace('_', ' ')} Draft`
                  : builderType === 'quotation'
                    ? bt.newQuotation
                    : bt.newInvoice}
              </h3>
              <button type="button" onClick={() => setShowBuilder(false)} className="text-xs text-ink-muted hover:text-ink">
                {bt.close}
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-[11px] font-medium text-ink-muted">{bt.party}</label>
                  <button
                    type="button"
                    onClick={() => setShowQuickCustomer(true)}
                    className="inline-flex items-center gap-0.5 text-[11px] font-medium text-brand hover:underline"
                  >
                    <UserPlus className="h-3 w-3" /> Quick Add
                  </button>
                </div>
                <select
                  value={partyId}
                  onChange={(e) => setPartyId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
                >
                  {customerParties.length === 0 && <option value="">No customers yet — click Quick Add</option>}
                  {customerParties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.stateName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">{bt.date}</label>
                <input
                  type="date"
                  value={docDate}
                  onChange={(e) => setDocDate(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line px-2.5 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Tax mode</label>
                <select
                  value={priceMode}
                  onChange={(e) => setPriceMode(e.target.value as PriceTaxMode)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
                >
                  <option value="exclusive">{bt.taxExclusive}</option>
                  <option value="inclusive">{bt.taxInclusive}</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Stock Location</label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
                >
                  {dataset.warehouses
                    .filter((w) => w.active && w.kind !== 'quarantine')
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {draftLines.map((line, idx) => {
                const avail = line.trackStock
                  ? getItemStockQty(dataset.stockMovements, line.itemId, warehouseId)
                  : null;
                return (
                  <div key={line.lineId} className="grid grid-cols-12 gap-2 items-center rounded-lg border border-line p-2 text-xs">
                    <div className="col-span-4 space-y-0.5">
                      <select
                        value={line.itemId}
                        onChange={(e) => {
                          const item = dataset.items.find((i) => i.id === e.target.value);
                          if (!item) return;
                          setDraftLines((prev) =>
                            prev.map((l, i) =>
                              i === idx
                                ? {
                                    ...l,
                                    itemId: item.id,
                                    name: item.name,
                                    sku: item.sku,
                                    hsnSac: item.hsnSac,
                                    unit: item.unit,
                                    unitPricePaise: item.sellingPricePaise,
                                    discountPct: item.defaultDiscountPct ?? 0,
                                    gstClassification: item.gstClassification,
                                    gstRatePct: item.gstRatePct,
                                    trackStock: item.trackStock,
                                  }
                                : l,
                            ),
                          );
                        }}
                        className="w-full rounded border border-line px-2 py-1"
                      >
                        {dataset.items.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.name} ({it.sku})
                          </option>
                        ))}
                        {line.itemId === 'field_custom' && (
                          <option value="field_custom">{line.name}</option>
                        )}
                      </select>
                      {avail !== null && (
                        <div className="text-[10px] text-ink-muted">
                          Available in location: <span className="font-semibold text-ink">{avail} {line.unit}</span>
                        </div>
                      )}
                    </div>
                    <input
                      type="number"
                      min="0.001"
                      step="1"
                      value={line.qty}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, qty: Math.max(0, Number(e.target.value)) } : l)),
                        )
                      }
                      className="col-span-2 rounded border border-line px-2 py-1 text-right tabular-nums"
                      placeholder={bt.qty}
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.unitPricePaise / 100}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, unitPricePaise: Math.max(0, parseRupeesToPaise(e.target.value)) } : l,
                          ),
                        )
                      }
                      className="col-span-2 rounded border border-line px-2 py-1 text-right tabular-nums"
                      placeholder={bt.rate}
                    />
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={line.discountPct ?? 0}
                      onChange={(e) =>
                        setDraftLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, discountPct: Math.min(100, Math.max(0, Number(e.target.value))) } : l,
                          ),
                        )
                      }
                      className="col-span-1 rounded border border-line px-1.5 py-1 text-right tabular-nums"
                      placeholder="%"
                    />
                    <div className="col-span-2 text-right font-medium tabular-nums">
                      {formatPaiseINR(computedPreview.lines[idx]?.lineTotalPaise ?? 0)}
                      <div className="text-[10px] text-ink-muted">GST {line.gstRatePct}%</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDraftLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-ink-muted hover:text-danger"
                      aria-label={bt.deleteLabel}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
              <button
                type="button"
                disabled={dataset.items.length === 0}
                onClick={() => {
                  const first = dataset.items.find((i) => i.active) ?? dataset.items[0];
                  if (!first) return;
                  setDraftLines((prev) => [
                    ...prev,
                    {
                      lineId: makeBizId('ln'),
                      itemId: first.id,
                      name: first.name,
                      sku: first.sku,
                      hsnSac: first.hsnSac,
                      unit: first.unit,
                      qty: 1,
                      unitPricePaise: first.sellingPricePaise,
                      discountPct: first.defaultDiscountPct ?? 0,
                      gstClassification: first.gstClassification,
                      gstRatePct: first.gstRatePct,
                      trackStock: first.trackStock,
                    },
                  ]);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-line px-3 py-1.5 text-xs font-medium text-brand hover:bg-brand-soft/50 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                {dataset.items.length === 0 ? 'Add items in Inventory first' : bt.addLine}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-line pt-3">
              <div className="space-y-2">
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Notes / remarks"
                  className="w-full rounded-lg border border-line px-3 py-1.5 text-xs"
                />
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-ink-muted">Invoice discount (₹):</span>
                  <input
                    type="number"
                    min="0"
                    value={invDiscountRs}
                    onChange={(e) => setInvDiscountRs(e.target.value)}
                    className="w-24 rounded border border-line px-2 py-1 text-right tabular-nums"
                  />
                </div>
                <p className="text-[11px] text-ink-muted">
                  {taxDirection === 'intra_state' ? bt.intraState : taxDirection === 'inter_state' ? bt.interState : bt.exempt}
                </p>
              </div>
              <div className="space-y-1 text-xs text-right tabular-nums">
                <div className="flex justify-between">
                  <span className="text-ink-muted">{bt.taxable}</span>
                  <span>{formatPaiseINR(computedPreview.taxableTotalPaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">{bt.gst}</span>
                  <span>{formatPaiseINR(computedPreview.taxTotalPaise)}</span>
                </div>
                {computedPreview.roundOffPaise !== 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">{bt.roundOff}</span>
                    <span>{formatPaiseINR(computedPreview.roundOffPaise)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-line pt-1.5 text-sm font-bold">
                  <span>{bt.grandTotal}</span>
                  <span>{formatPaiseINR(computedPreview.grandTotalPaise)}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                disabled={submitting}
                onClick={handleSaveDraft}
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted disabled:opacity-40"
              >
                {bt.saveDraft}
              </button>
              {builderType === 'invoice' && (
                <button
                  type="button"
                  disabled={submitting || postingDisabled}
                  onClick={handlePostInvoice}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-40"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {bt.postInvoice}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Customer Modal */}
      {showQuickCustomer && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h4 className="font-bold text-ink">Quick Add Customer</h4>
              <button type="button" onClick={() => setShowQuickCustomer(false)}>
                <X className="h-4 w-4 text-ink-muted" />
              </button>
            </div>
            <input
              value={qcName}
              onChange={(e) => setQcName(e.target.value)}
              placeholder="Customer / Shop Name *"
              className="w-full rounded-lg border border-line px-3 py-2"
            />
            <input
              value={qcPhone}
              onChange={(e) => setQcPhone(e.target.value)}
              placeholder="Phone (optional)"
              className="w-full rounded-lg border border-line px-3 py-2"
            />
            <input
              value={qcGstin}
              onChange={(e) => setQcGstin(e.target.value)}
              placeholder="GSTIN (optional)"
              className="w-full rounded-lg border border-line px-3 py-2 font-mono uppercase"
            />
            <select
              value={qcStateCode}
              onChange={(e) => setQcStateCode(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={s.code}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowQuickCustomer(false)}
                className="rounded-lg border border-line px-3 py-1.5"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleQuickAddCustomer}
                className="rounded-lg bg-brand px-3 py-1.5 font-semibold text-white"
              >
                Save Customer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Sales Return (Credit Note) Modal */}
      {returnSourceInv && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <div>
                <h3 className="text-sm font-bold text-ink">Customer Sales Return (Credit Note)</h3>
                <p className="text-[11px] text-ink-muted">
                  Against {returnSourceInv.docNumber} · {returnSourceInv.partySnapshot.name}
                </p>
              </div>
              <button type="button" onClick={() => setReturnSourceInv(null)}>
                <X className="h-4 w-4 text-ink-muted" />
              </button>
            </div>

            <div className="space-y-2">
              {returnSourceInv.lines.map((l) => {
                const prior = computePriorReturnedQtyByItem(dataset.salesDocs, returnSourceInv.id);
                const eligible = Math.max(0, l.qty - (prior[l.itemId] ?? 0));
                return (
                  <div key={l.lineId} className="flex items-center justify-between gap-2 rounded-lg border border-line p-2">
                    <div>
                      <div className="font-medium text-ink">{l.name}</div>
                      <div className="text-[11px] text-ink-muted">
                        Billed: {l.qty} {l.unit} · Eligible: {eligible} {l.unit}
                      </div>
                    </div>
                    <input
                      type="number"
                      min="0"
                      max={eligible}
                      step="1"
                      value={returnQtyMap[l.itemId] ?? 0}
                      onChange={(e) =>
                        setReturnQtyMap((prev) => ({
                          ...prev,
                          [l.itemId]: Math.max(0, Number(e.target.value)),
                        }))
                      }
                      className="w-20 rounded border border-line px-2 py-1 text-right tabular-nums"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="text-[11px] font-medium text-ink-muted">Returned Stock Condition</label>
                <select
                  value={returnCondition}
                  onChange={(e) => setReturnCondition(e.target.value as ReturnStockCondition)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5"
                >
                  <option value="saleable">Saleable (Restock to Saleable Inventory)</option>
                  <option value="damaged">Damaged (Route to Quarantine — 0 Saleable Stock)</option>
                  <option value="quarantine">Expired / Quarantine (Route to Quarantine)</option>
                  <option value="lost">Lost / Written Off (No Restock)</option>
                </select>
              </div>
              <div>
                <label className="text-[11px] font-medium text-ink-muted">Return Reason *</label>
                <input
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="e.g. Damaged pack / Shop rejected"
                  className="mt-1 w-full rounded-lg border border-line px-2.5 py-1.5"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-line pt-3">
              <button
                type="button"
                onClick={() => setReturnSourceInv(null)}
                className="rounded-lg border border-line px-3 py-1.5"
              >
                {bt.cancel}
              </button>
              <button
                type="button"
                disabled={submitting || postingDisabled}
                onClick={handleSubmitCreditNote}
                className="inline-flex items-center gap-1.5 rounded-lg bg-danger px-4 py-1.5 font-semibold text-white hover:opacity-90 disabled:opacity-40"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Post Credit Note
              </button>
            </div>
          </div>
        </div>
      )}

      {printDoc && (
        <InvoicePrintModal doc={printDoc} bt={bt} onClose={() => setPrintDoc(null)} />
      )}
    </div>
  );
}
