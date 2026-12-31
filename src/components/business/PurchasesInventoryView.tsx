import { useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  FileSpreadsheet,
  Loader2,
  PackageCheck,
  Plus,
  RotateCcw,
  Scale,
  Trash2,
  Truck,
  UserPlus,
  X,
} from 'lucide-react';
import type { AppUser } from '../../types';
import {
  INDIAN_STATES,
  type BusinessItem,
  type GstClassification,
  type Party,
  type PaymentMode,
  type PriceTaxMode,
  type PurchaseDocument,
} from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import {
  calculateDocumentTotals,
  determineTaxDirection,
  formatPaiseINR,
  getIndianFinancialYear,
  isValidGstinFormat,
  makePartySnapshot,
  parseRupeesToPaise,
  resolveStateName,
  type LineInput,
} from '../../utils/billing';
import {
  buildItemStockSummaries,
  getItemAvgCostPaise,
  getItemStockQty,
  isDuplicateSupplierBill,
  makeSupplierInvoiceKey,
} from '../../utils/inventory';
import {
  buildStockCustodyMatrix,
  findOrCreateSalesmanWarehouse,
  getMainWarehouse,
} from '../../utils/distributorOps';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';
import type { ImportTemplateKind } from '../../utils/masterDataImport';

export type InventorySubTab =
  | 'items'
  | 'custody'
  | 'opening'
  | 'allocate'
  | 'ledger'
  | 'adjust'
  | 'transfer'
  | 'warehouses';

interface PurchasesInventoryViewProps {
  mode: 'purchases' | 'inventory';
  initialInvTab?: InventorySubTab;
  dataset: BusinessDataset;
  repo: BusinessRepository;
  users: AppUser[];
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  bt: BusinessStrings;
  onRefreshDataset: () => Promise<void>;
  onOpenImport?: (kind: ImportTemplateKind) => void;
}

export function PurchasesInventoryView({
  mode,
  initialInvTab = 'items',
  dataset,
  repo,
  users,
  actorUid,
  actorName,
  postingDisabled = false,
  bt,
  onRefreshDataset,
  onOpenImport,
}: PurchasesInventoryViewProps) {
  const [invTab, setInvTab] = useState<InventorySubTab>(initialInvTab);
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const opIdemKeyRef = useRef('');

  const mainWh = useMemo(() => getMainWarehouse(dataset.warehouses), [dataset.warehouses]);
  const suppliers = useMemo(
    () => dataset.parties.filter((p) => p.type !== 'customer' && p.active),
    [dataset.parties],
  );
  const salesmen = useMemo(
    () => users.filter((u) => u.role === 'salesman' && u.active),
    [users],
  );

  // Multi-line Purchase Bill Modal
  const [showBillModal, setShowBillModal] = useState(false);
  const [supId, setSupId] = useState(suppliers[0]?.id ?? '');
  const [supInvNo, setSupInvNo] = useState('');
  const [billDate, setBillDate] = useState(getIndiaDateString());
  const [billPriceMode, setBillPriceMode] = useState<PriceTaxMode>('exclusive');
  const [billWhId, setBillWhId] = useState(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
  const [billDiscountRs, setBillDiscountRs] = useState('0');
  const [billPaidRs, setBillPaidRs] = useState('0');
  const [billPayMode, setBillPayMode] = useState<PaymentMode>('bank');
  const [billNotes, setBillNotes] = useState('');
  const [billLines, setBillLines] = useState<LineInput[]>([]);

  // Inline Quick Add Supplier Modal
  const [showQuickSupplier, setShowQuickSupplier] = useState(false);
  const [qsName, setQsName] = useState('');
  const [qsPhone, setQsPhone] = useState('');
  const [qsGstin, setQsGstin] = useState('');
  const [qsStateCode, setQsStateCode] = useState(dataset.settings.stateCode || '29');

  // Add Item Modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemName, setItemName] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemBarcode, setItemBarcode] = useState('');
  const [itemHsn, setItemHsn] = useState('');
  const [itemCategory, setItemCategory] = useState('General');
  const [itemUnit, setItemUnit] = useState('pcs');
  const [itemGstClass, setItemGstClass] = useState<GstClassification>('taxable');
  const [itemGst, setItemGst] = useState('5');
  const [itemSellRs, setItemSellRs] = useState('');
  const [itemCostRs, setItemCostRs] = useState('');
  const [itemDefDisc, setItemDefDisc] = useState('0');
  const [itemMinStock, setItemMinStock] = useState('0');
  const [itemRemarks, setItemRemarks] = useState('');

  // Opening Stock Form
  const [openItemId, setOpenItemId] = useState(dataset.items.find((i) => i.trackStock)?.id ?? '');
  const [openWhId, setOpenWhId] = useState(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
  const [openQty, setOpenQty] = useState('');
  const [openCostRs, setOpenCostRs] = useState('');
  const [openDate, setOpenDate] = useState(getIndiaDateString());
  const [openReason, setOpenReason] = useState('Opening stock');

  // Salesman Stock Allocation Form (multi-item batch transfer Main -> Salesman)
  const [allocSalesmanUid, setAllocSalesmanUid] = useState(salesmen[0]?.uid ?? '');
  const [allocFromWhId, setAllocFromWhId] = useState(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
  const [allocDate, setAllocDate] = useState(getIndiaDateString());
  const [allocRef, setAllocRef] = useState('');
  const [allocRemarks, setAllocRemarks] = useState('');
  const [allocRows, setAllocRows] = useState<Array<{ rowId: string; itemId: string; qty: string }>>([]);

  // Stock adjustment & transfer state
  const [adjItemId, setAdjItemId] = useState(dataset.items.find((i) => i.trackStock)?.id ?? '');
  const [adjWhId, setAdjWhId] = useState(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
  const [adjDir, setAdjDir] = useState<'in' | 'out'>('in');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  const [trItemId, setTrItemId] = useState(dataset.items.find((i) => i.trackStock)?.id ?? '');
  const [trFromWh, setTrFromWh] = useState(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
  const [trToWh, setTrToWh] = useState(dataset.warehouses[1]?.id ?? dataset.warehouses[0]?.id ?? '');
  const [trQty, setTrQty] = useState('1');
  const [trReason, setTrReason] = useState('');

  const stockSummaries = useMemo(
    () => buildItemStockSummaries(dataset.items, dataset.stockMovements),
    [dataset.items, dataset.stockMovements],
  );
  const custodyMatrix = useMemo(
    () => buildStockCustodyMatrix(dataset.items, dataset.warehouses, dataset.stockMovements),
    [dataset.items, dataset.warehouses, dataset.stockMovements],
  );
  const salesmanWarehouses = useMemo(
    () => dataset.warehouses.filter((w) => w.kind === 'salesman' && w.active),
    [dataset.warehouses],
  );

  const selectedSupplier = suppliers.find((s) => s.id === supId) ?? suppliers[0];
  const billTaxDir = useMemo(
    () =>
      determineTaxDirection(
        selectedSupplier?.stateCode ?? dataset.settings.stateCode,
        dataset.settings.stateCode,
        true,
      ),
    [selectedSupplier, dataset.settings.stateCode],
  );
  const billPreview = useMemo(
    () =>
      calculateDocumentTotals(billLines, {
        taxDirection: billTaxDir,
        priceMode: billPriceMode,
        invoiceDiscountPaise: parseRupeesToPaise(billDiscountRs),
        roundOffEnabled: dataset.settings.roundOffEnabled,
      }),
    [billLines, billTaxDir, billPriceMode, billDiscountRs, dataset.settings.roundOffEnabled],
  );

  const openNewPurchaseModal = () => {
    setErrorMsg('');
    setInfoMsg('');
    opIdemKeyRef.current = makeBizId('idem_pb');
    setBillDate(getIndiaDateString());
    setSupInvNo('');
    setBillDiscountRs('0');
    setBillPaidRs('0');
    setBillNotes('');
    setBillWhId(mainWh?.id ?? dataset.warehouses[0]?.id ?? '');
    if (!supId && suppliers[0]) setSupId(suppliers[0].id);
    const first = dataset.items.find((i) => i.active);
    setBillLines(
      first
        ? [
            {
              lineId: makeBizId('pl'),
              itemId: first.id,
              name: first.name,
              sku: first.sku,
              hsnSac: first.hsnSac,
              unit: first.unit,
              qty: 1,
              unitPricePaise: first.purchaseCostPaise,
              discountPct: 0,
              gstClassification: first.gstClassification,
              gstRatePct: first.gstRatePct,
              trackStock: first.trackStock,
            },
          ]
        : [],
    );
    setShowBillModal(true);
  };

  const handleQuickAddSupplier = async () => {
    setErrorMsg('');
    if (qsName.trim().length < 2) {
      setErrorMsg('Supplier name must be at least 2 characters.');
      return;
    }
    if (qsGstin.trim() && !isValidGstinFormat(qsGstin)) {
      setErrorMsg('Invalid GSTIN format.');
      return;
    }
    const nowMs = Date.now();
    const newParty: Party = {
      id: makeBizId('party'),
      type: 'supplier',
      name: qsName.trim(),
      contactPerson: '',
      phone: qsPhone.trim(),
      email: '',
      gstin: qsGstin.trim().toUpperCase(),
      billingAddress: '',
      shippingAddress: '',
      city: '',
      pinCode: '',
      stateCode: qsStateCode,
      stateName: resolveStateName(qsStateCode),
      creditDays: 15,
      creditLimitPaise: 0,
      openingBalancePaise: 0,
      openingBalanceSide: 'cr',
      notes: '',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await repo.saveParty(newParty, actorUid);
    await onRefreshDataset();
    setSupId(newParty.id);
    setQsName('');
    setQsPhone('');
    setQsGstin('');
    setShowQuickSupplier(false);
  };

  const handleCreatePurchaseBill = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Purchase bill posting in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    if (!selectedSupplier) {
      setErrorMsg('Select or quick-add a supplier first.');
      return;
    }
    if (billLines.length === 0 || billLines.some((l) => !Number.isFinite(l.qty) || l.qty <= 0)) {
      setErrorMsg('Add at least one purchase line item with positive quantity.');
      return;
    }
    const wh = dataset.warehouses.find((w) => w.id === billWhId) ?? mainWh;
    if (!wh) {
      setErrorMsg('Select a valid warehouse.');
      return;
    }

    const fy = getIndianFinancialYear(billDate, dataset.settings.fyStartMonth);
    if (supInvNo.trim() && isDuplicateSupplierBill(dataset.purchaseDocs, selectedSupplier.id, supInvNo, fy)) {
      setErrorMsg(bt.dupSupplierBillError);
      return;
    }

    const paidPaise = parseRupeesToPaise(billPaidRs);
    if (paidPaise > billPreview.grandTotalPaise) {
      setErrorMsg('Immediate payment cannot exceed bill grand total.');
      return;
    }

    if (!opIdemKeyRef.current) opIdemKeyRef.current = makeBizId('idem_pb');
    const baseKey = opIdemKeyRef.current;
    const nowMs = Date.now();
    const billId = `pb_${baseKey}`;
    const billDraft: PurchaseDocument = {
      id: billId,
      docType: 'purchase_bill',
      docNumber: '',
      supplierInvoiceNo: supInvNo.trim() || `SUP-${baseKey.slice(-6).toUpperCase()}`,
      supplierInvoiceKey: makeSupplierInvoiceKey(
        selectedSupplier.id,
        supInvNo.trim() || `SUP-${baseKey.slice(-6).toUpperCase()}`,
        fy,
      ),
      financialYear: fy,
      docDate: billDate,
      dueDate: billDate,
      status: 'draft',
      partyId: selectedSupplier.id,
      partySnapshot: makePartySnapshot(selectedSupplier),
      taxDirection: billTaxDir,
      priceMode: billPriceMode,
      warehouseId: wh.id,
      ...billPreview,
      paidPaise: 0,
      balancePaise: billPreview.grandTotalPaise,
      notes: billNotes.trim(),
      stockAlreadyReceived: false,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postPurchaseBill({
        billDraft,
        settings: dataset.settings,
        warehouse: wh,
        idempotencyKey: `${baseKey}_bill`,
        actorUid,
        actorName,
      });

      if (paidPaise > 0) {
        const cbAcc =
          dataset.cashBankAccounts.find((a) => (billPayMode === 'cash' ? a.kind === 'cash' : a.kind !== 'cash')) ??
          dataset.cashBankAccounts[0];
        if (cbAcc) {
          await repo.postPayment({
            id: `pay_${baseKey}`,
            direction: 'out',
            paymentDate: billDate,
            party: selectedSupplier,
            mode: billPayMode,
            account: cbAcc,
            reference: `PB-${res.docNumber}`,
            amountPaise: paidPaise,
            allocations: [{ docId: res.docId, docKind: 'purchase_bill', amountPaise: paidPaise }],
            notes: `Immediate payment on ${res.docNumber}`,
            idempotencyKey: `${baseKey}_pay`,
            actorUid,
            actorName,
          });
        }
      }

      await onRefreshDataset();
      setInfoMsg(`Posted Purchase Bill ${res.docNumber} atomically — stock & ITC journal updated.`);
      opIdemKeyRef.current = '';
      setShowBillModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post purchase bill.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePostDebitNote = async (bill: PurchaseDocument) => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Debit Note posting in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const wh = dataset.warehouses.find((w) => w.id === bill.warehouseId) ?? mainWh;
    if (!wh) return;
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today, dataset.settings.fyStartMonth);
    const nowMs = Date.now();
    const dnId = makeBizId('dn');
    const dnDraft: PurchaseDocument = {
      ...bill,
      id: dnId,
      docType: 'debit_note',
      docNumber: '',
      financialYear: fy,
      docDate: today,
      dueDate: today,
      status: 'draft',
      originalBillId: bill.id,
      paidPaise: 0,
      balancePaise: bill.grandTotalPaise,
      notes: `Purchase return against ${bill.docNumber}`,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postDebitNote({
        debitNoteDraft: dnDraft,
        settings: dataset.settings,
        warehouse: wh,
        idempotencyKey: `dn_${bill.id}`,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setInfoMsg(`Posted Debit Note ${res.docNumber} against ${bill.docNumber}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post debit note.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleAddItem = async () => {
    setErrorMsg('');
    setInfoMsg('');
    const name = itemName.trim();
    const sku = itemSku.trim().toUpperCase();
    const barcode = itemBarcode.trim();
    if (name.length < 2) {
      setErrorMsg('Item name is required (min 2 characters).');
      return;
    }
    if (dataset.items.some((i) => i.name.trim().toLowerCase() === name.toLowerCase())) {
      setErrorMsg(`Duplicate item name: ${name}`);
      return;
    }
    if (sku && dataset.items.some((i) => i.sku.trim().toUpperCase() === sku)) {
      setErrorMsg(`Duplicate SKU: ${sku}`);
      return;
    }
    if (barcode && dataset.items.some((i) => i.barcode.trim() === barcode)) {
      setErrorMsg(`Duplicate barcode: ${barcode}`);
      return;
    }
    const sellPaise = parseRupeesToPaise(itemSellRs);
    const costPaise = parseRupeesToPaise(itemCostRs);
    if (sellPaise < 0 || costPaise < 0) {
      setErrorMsg('Selling price and purchase cost must be >= 0.');
      return;
    }
    const nowMs = Date.now();
    const gstPct = itemGstClass === 'taxable' ? Math.max(0, Math.min(28, Number(itemGst) || 0)) : 0;
    const newItem: BusinessItem = {
      id: makeBizId('item'),
      kind: 'product',
      name,
      sku: sku || `SKU-${String(dataset.items.length + 1).padStart(4, '0')}`,
      barcode,
      unit: itemUnit.trim() || 'pcs',
      hsnSac: itemHsn.trim(),
      category: itemCategory.trim() || 'General',
      gstClassification: itemGstClass,
      gstRatePct: gstPct,
      sellingPricePaise: sellPaise,
      purchaseCostPaise: costPaise,
      defaultDiscountPct: Math.min(100, Math.max(0, Number(itemDefDisc) || 0)),
      trackStock: true,
      minStock: Math.max(0, Number(itemMinStock) || 0),
      defaultWarehouseId: mainWh?.id ?? 'wh_main',
      remarks: itemRemarks.trim(),
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    await repo.saveItem(newItem, actorUid);
    await onRefreshDataset();
    setItemName('');
    setItemSku('');
    setItemBarcode('');
    setItemHsn('');
    setItemSellRs('');
    setItemCostRs('');
    setItemRemarks('');
    setShowItemModal(false);
    setInfoMsg(`Added item "${newItem.name}" (${newItem.sku}).`);
  };

  const handlePostOpeningStock = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Opening stock posting in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const item = dataset.items.find((i) => i.id === openItemId);
    const wh = dataset.warehouses.find((w) => w.id === openWhId) ?? mainWh;
    const qty = Number(openQty);
    const unitCostPaise = openCostRs.trim() ? parseRupeesToPaise(openCostRs) : (item?.purchaseCostPaise ?? 0);
    if (!item || !wh) {
      setErrorMsg('Select an item and warehouse.');
      return;
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      setErrorMsg('Opening stock quantity must be > 0.');
      return;
    }
    if (unitCostPaise < 0) {
      setErrorMsg('Unit cost cannot be negative.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postOpeningStock({
        id: makeBizId('open'),
        item,
        warehouse: wh,
        qty,
        unitCostPaise,
        movementDate: openDate,
        reason: openReason.trim() || 'Opening stock',
        idempotencyKey: `ui_open_${item.id}_${wh.id}`,
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setOpenQty('');
      setOpenCostRs('');
      setInfoMsg(`Posted Opening Stock for ${item.name} (${qty} ${item.unit}) in ${wh.name} (${res.docNumber}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to post opening stock.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleAllocateToSalesman = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Stock allocation in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const salesman = salesmen.find((u) => u.uid === allocSalesmanUid);
    const fromWh = dataset.warehouses.find((w) => w.id === allocFromWhId) ?? mainWh;
    if (!salesman || !fromWh) {
      setErrorMsg('Select a salesman and source warehouse.');
      return;
    }
    const validRows = allocRows
      .map((r) => ({
        ...r,
        item: dataset.items.find((i) => i.id === r.itemId),
        qtyNum: Number(r.qty),
      }))
      .filter((r) => r.item && Number.isFinite(r.qtyNum) && r.qtyNum > 0);
    if (validRows.length === 0) {
      setErrorMsg('Add at least one item with a positive allocation quantity.');
      return;
    }

    // Validate available stock before posting
    for (const r of validRows) {
      const avail = getItemStockQty(dataset.stockMovements, r.item!.id, fromWh.id);
      if (!dataset.settings.allowNegativeStock && avail < r.qtyNum) {
        setErrorMsg(
          `Insufficient warehouse stock for ${r.item!.name}: available ${avail} ${r.item!.unit}, requested ${r.qtyNum}.`,
        );
        return;
      }
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const { warehouse: smWh, created } = findOrCreateSalesmanWarehouse(
        dataset.warehouses,
        salesman.uid,
        salesman.displayName,
      );
      if (created) {
        await repo.saveWarehouse(smWh, actorUid);
      }
      const batchId = makeBizId('alloc');
      const reasonText = [
        `Stock allocation to ${salesman.displayName}`,
        allocRef.trim() ? `Ref: ${allocRef.trim()}` : '',
        allocRemarks.trim(),
      ]
        .filter(Boolean)
        .join(' · ');

      for (let i = 0; i < validRows.length; i++) {
        const r = validRows[i];
        await repo.postStockTransfer({
          transferPairId: `${batchId}_${i + 1}`,
          item: r.item!,
          fromWarehouse: fromWh,
          toWarehouse: smWh,
          qty: r.qtyNum,
          movementDate: allocDate,
          reason: reasonText,
          allowNegativeStock: dataset.settings.allowNegativeStock,
          idempotencyKey: `idem_${batchId}_${i + 1}`,
          actorUid,
        });
      }
      await onRefreshDataset();
      setAllocRows([]);
      setAllocRef('');
      setAllocRemarks('');
      setInfoMsg(`Allocated ${validRows.length} item line(s) from ${fromWh.name} to ${salesman.displayName}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Stock allocation failed.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleStockAdjust = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Stock adjustment in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    const item = dataset.items.find((i) => i.id === adjItemId);
    const wh = dataset.warehouses.find((w) => w.id === adjWhId);
    const qty = Math.abs(Number(adjQty) || 0);
    if (!item || !wh || qty <= 0) {
      setErrorMsg('Select item, warehouse, and positive quantity.');
      return;
    }
    if (!adjReason.trim()) {
      setErrorMsg('Adjustment reason is required for audit trail.');
      return;
    }
    const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, wh.id, item.purchaseCostPaise);
    const signedQty = adjDir === 'in' ? qty : -qty;

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const res = await repo.postStockAdjustment({
        id: makeBizId('adj'),
        item,
        warehouse: wh,
        qtyDelta: signedQty,
        unitCostPaise: avgCost,
        movementDate: getIndiaDateString(),
        reason: adjReason.trim(),
        allowNegativeStock: dataset.settings.allowNegativeStock,
        idempotencyKey: makeBizId('idem_adj'),
        actorUid,
        actorName,
      });
      await onRefreshDataset();
      setAdjReason('');
      setInfoMsg(`Stock adjustment & balanced journal posted (${res.docNumber}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Stock adjustment failed.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  const handleTransfer = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    setInfoMsg('');
    if (postingDisabled) {
      setErrorMsg('Stock transfer in Emulator mode is blocked pending Java 21+ verification.');
      return;
    }
    if (trFromWh === trToWh) {
      setErrorMsg('Choose two different stock locations.');
      return;
    }
    const item = dataset.items.find((i) => i.id === trItemId);
    const fromW = dataset.warehouses.find((w) => w.id === trFromWh);
    const toW = dataset.warehouses.find((w) => w.id === trToWh);
    const qty = Math.abs(Number(trQty) || 0);
    if (!item || !fromW || !toW || qty <= 0) {
      setErrorMsg('Select item, source, destination, and positive quantity.');
      return;
    }

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      await repo.postStockTransfer({
        transferPairId: makeBizId('tr'),
        item,
        fromWarehouse: fromW,
        toWarehouse: toW,
        qty,
        movementDate: getIndiaDateString(),
        reason: trReason.trim() || `Transfer ${fromW.code} → ${toW.code}`,
        allowNegativeStock: dataset.settings.allowNegativeStock,
        idempotencyKey: makeBizId('idem_tr'),
        actorUid,
      });
      await onRefreshDataset();
      setTrReason('');
      setInfoMsg(`Transferred ${qty} ${item.unit} of ${item.name} from ${fromW.name} to ${toW.name}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Stock transfer failed.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
  };

  if (mode === 'purchases') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">{bt.purchasesTitle}</h2>
          <button
            type="button"
            onClick={openNewPurchaseModal}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.newPurchaseBill}
          </button>
        </div>

        {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}
        {infoMsg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{infoMsg}</p>}

        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          {dataset.purchaseDocs.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-ink-muted space-y-1">
              <p className="font-medium text-ink">No purchase bills or debit notes recorded yet.</p>
              <p>Record supplier purchase bills to increase warehouse inventory and track GST Input Tax Credit.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-3 py-2.5">{bt.docNumber}</th>
                  <th className="px-3 py-2.5">{bt.supplierInvoiceNo}</th>
                  <th className="px-3 py-2.5">{bt.date}</th>
                  <th className="px-3 py-2.5">{bt.suppliers}</th>
                  <th className="px-3 py-2.5 text-right">{bt.taxable}</th>
                  <th className="px-3 py-2.5 text-right">{bt.gst}</th>
                  <th className="px-3 py-2.5 text-right">{bt.total}</th>
                  <th className="px-3 py-2.5 text-right">{bt.balance}</th>
                  <th className="px-3 py-2.5 text-right">{bt.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {dataset.purchaseDocs.map((p) => (
                  <tr key={p.id}>
                    <td className="px-3 py-2.5 font-mono font-medium">
                      {p.docNumber}
                      <div className="font-sans text-[10px] uppercase text-ink-muted">{p.docType.replace('_', ' ')}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-ink-muted">{p.supplierInvoiceNo}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{p.docDate}</td>
                    <td className="px-3 py-2.5 font-medium">{p.partySnapshot.name}</td>
                    <td className="px-3 py-2.5 text-right">{formatPaiseINR(p.taxableTotalPaise)}</td>
                    <td className="px-3 py-2.5 text-right">{formatPaiseINR(p.taxTotalPaise)}</td>
                    <td className="px-3 py-2.5 text-right font-semibold">{formatPaiseINR(p.grandTotalPaise)}</td>
                    <td className="px-3 py-2.5 text-right text-danger">{formatPaiseINR(p.balancePaise)}</td>
                    <td className="px-3 py-2.5 text-right">
                      {p.docType === 'purchase_bill' && p.status === 'posted' && (
                        <button
                          type="button"
                          disabled={submitting || postingDisabled}
                          onClick={() => handlePostDebitNote(p)}
                          title="Purchase Return (Debit Note)"
                          className="inline-flex items-center gap-1 rounded border border-line px-2 py-1 text-[11px] text-ink-muted hover:border-danger hover:text-danger disabled:opacity-40"
                        >
                          <RotateCcw className="h-3 w-3" /> Return
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {showBillModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
            <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-4 text-xs">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <h3 className="text-sm font-bold">{bt.newPurchaseBill}</h3>
                <button type="button" onClick={() => setShowBillModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
              </div>
              {errorMsg && <p className="rounded bg-danger-soft px-2.5 py-1.5 text-danger">{errorMsg}</p>}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-4">
                <div>
                  <div className="flex items-center justify-between">
                    <label className="text-[11px] text-ink-muted">Supplier</label>
                    <button
                      type="button"
                      onClick={() => setShowQuickSupplier(true)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-brand hover:underline"
                    >
                      <UserPlus className="h-3 w-3" /> Quick Add
                    </button>
                  </div>
                  <select value={supId} onChange={(e) => setSupId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5">
                    {suppliers.length === 0 && <option value="">No suppliers yet — Quick Add</option>}
                    {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="text-[11px] text-ink-muted">{bt.supplierInvoiceNo}</label>
                  <input value={supInvNo} onChange={(e) => setSupInvNo(e.target.value)} placeholder="e.g. SUP/26-27/019" className="mt-1 w-full rounded-lg border border-line px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="text-[11px] text-ink-muted">Bill Date</label>
                  <input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-2.5 py-1.5" />
                </div>
                <div>
                  <label className="text-[11px] text-ink-muted">Destination Warehouse</label>
                  <select value={billWhId} onChange={(e) => setBillWhId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5">
                    {dataset.warehouses.filter((w) => w.kind !== 'quarantine').map((w) => (
                      <option key={w.id} value={w.id}>{w.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">Purchase Line Items</span>
                  <button
                    type="button"
                    onClick={() => setShowItemModal(true)}
                    className="text-[11px] font-medium text-brand hover:underline"
                  >
                    + Quick Add Item
                  </button>
                </div>
                {billLines.map((line, idx) => (
                  <div key={line.lineId} className="grid grid-cols-12 gap-2 items-center rounded-lg border border-line p-2">
                    <select
                      value={line.itemId}
                      onChange={(e) => {
                        const it = dataset.items.find((i) => i.id === e.target.value);
                        if (!it) return;
                        setBillLines((prev) =>
                          prev.map((l, i) =>
                            i === idx
                              ? {
                                  ...l,
                                  itemId: it.id,
                                  name: it.name,
                                  sku: it.sku,
                                  hsnSac: it.hsnSac,
                                  unit: it.unit,
                                  unitPricePaise: it.purchaseCostPaise,
                                  gstClassification: it.gstClassification,
                                  gstRatePct: it.gstRatePct,
                                  trackStock: it.trackStock,
                                }
                              : l,
                          ),
                        );
                      }}
                      className="col-span-4 rounded border border-line px-2 py-1"
                    >
                      {dataset.items.map((it) => <option key={it.id} value={it.id}>{it.name} ({it.unit})</option>)}
                    </select>
                    <input
                      type="number"
                      min="0.001"
                      value={line.qty}
                      onChange={(e) =>
                        setBillLines((prev) => prev.map((l, i) => (i === idx ? { ...l, qty: Math.max(0, Number(e.target.value)) } : l)))
                      }
                      placeholder="Qty"
                      className="col-span-2 rounded border border-line px-2 py-1 text-right tabular-nums"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={line.unitPricePaise / 100}
                      onChange={(e) =>
                        setBillLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, unitPricePaise: Math.max(0, parseRupeesToPaise(e.target.value)) } : l)),
                        )
                      }
                      placeholder="Cost ₹"
                      className="col-span-2 rounded border border-line px-2 py-1 text-right tabular-nums"
                    />
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={line.discountPct ?? 0}
                      onChange={(e) =>
                        setBillLines((prev) =>
                          prev.map((l, i) => (i === idx ? { ...l, discountPct: Math.min(100, Math.max(0, Number(e.target.value))) } : l)),
                        )
                      }
                      placeholder="Disc %"
                      className="col-span-1 rounded border border-line px-1 py-1 text-right tabular-nums"
                    />
                    <div className="col-span-2 text-right font-medium tabular-nums">
                      {formatPaiseINR(billPreview.lines[idx]?.lineTotalPaise ?? 0)}
                      <div className="text-[10px] text-ink-muted">GST {line.gstRatePct}%</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setBillLines((prev) => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-ink-muted hover:text-danger"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  disabled={dataset.items.length === 0}
                  onClick={() => {
                    const first = dataset.items.find((i) => i.active) ?? dataset.items[0];
                    if (!first) return;
                    setBillLines((prev) => [
                      ...prev,
                      {
                        lineId: makeBizId('pl'),
                        itemId: first.id,
                        name: first.name,
                        sku: first.sku,
                        hsnSac: first.hsnSac,
                        unit: first.unit,
                        qty: 1,
                        unitPricePaise: first.purchaseCostPaise,
                        discountPct: 0,
                        gstClassification: first.gstClassification,
                        gstRatePct: first.gstRatePct,
                        trackStock: first.trackStock,
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-line px-3 py-1.5 text-brand disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Line
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-line pt-3">
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <select value={billPriceMode} onChange={(e) => setBillPriceMode(e.target.value as PriceTaxMode)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5">
                      <option value="exclusive">Tax Exclusive</option>
                      <option value="inclusive">Tax Inclusive</option>
                    </select>
                    <input value={billDiscountRs} onChange={(e) => setBillDiscountRs(e.target.value)} type="number" min="0" placeholder="Bill discount ₹" className="rounded-lg border border-line px-2.5 py-1.5" />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input value={billPaidRs} onChange={(e) => setBillPaidRs(e.target.value)} type="number" min="0" placeholder="Paid now ₹ (0 = Credit)" className="rounded-lg border border-line px-2.5 py-1.5" />
                    <select value={billPayMode} onChange={(e) => setBillPayMode(e.target.value as PaymentMode)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5">
                      <option value="bank">Bank</option>
                      <option value="upi">UPI</option>
                      <option value="cash">Cash</option>
                    </select>
                  </div>
                  <input value={billNotes} onChange={(e) => setBillNotes(e.target.value)} placeholder="Notes (optional)" className="w-full rounded-lg border border-line px-2.5 py-1.5" />
                </div>
                <div className="space-y-1 text-right tabular-nums">
                  <div className="flex justify-between"><span className="text-ink-muted">Taxable</span><span>{formatPaiseINR(billPreview.taxableTotalPaise)}</span></div>
                  <div className="flex justify-between"><span className="text-ink-muted">GST ITC</span><span>{formatPaiseINR(billPreview.taxTotalPaise)}</span></div>
                  <div className="flex justify-between border-t border-line pt-1 text-sm font-bold">
                    <span>Grand Total</span>
                    <span>{formatPaiseINR(billPreview.grandTotalPaise)}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-2">
                <button type="button" onClick={() => setShowBillModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
                <button
                  type="button"
                  disabled={submitting || postingDisabled}
                  onClick={handleCreatePurchaseBill}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 font-semibold text-white disabled:opacity-40"
                >
                  {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Post Purchase Bill
                </button>
              </div>
            </div>
          </div>
        )}

        {showQuickSupplier && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3">
            <div className="w-full max-w-sm rounded-xl bg-surface p-4 shadow-xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <h4 className="font-bold text-ink">Quick Add Supplier</h4>
                <button type="button" onClick={() => setShowQuickSupplier(false)}><X className="h-4 w-4 text-ink-muted" /></button>
              </div>
              <input value={qsName} onChange={(e) => setQsName(e.target.value)} placeholder="Supplier Name *" className="w-full rounded-lg border border-line px-3 py-2" />
              <input value={qsPhone} onChange={(e) => setQsPhone(e.target.value)} placeholder="Phone (optional)" className="w-full rounded-lg border border-line px-3 py-2" />
              <input value={qsGstin} onChange={(e) => setQsGstin(e.target.value)} placeholder="GSTIN (optional)" className="w-full rounded-lg border border-line px-3 py-2 font-mono uppercase" />
              <select value={qsStateCode} onChange={(e) => setQsStateCode(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
                {INDIAN_STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
              </select>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowQuickSupplier(false)} className="rounded-lg border border-line px-3 py-1.5">Cancel</button>
                <button type="button" onClick={handleQuickAddSupplier} className="rounded-lg bg-brand px-3 py-1.5 font-semibold text-white">Save Supplier</button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold text-ink">{bt.inventoryTitle}</h2>
        <div className="flex flex-wrap gap-2">
          {onOpenImport && (
            <button
              type="button"
              onClick={() => onOpenImport(invTab === 'opening' ? 'opening_stock' : 'items')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Import Excel/CSV
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowItemModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.addItem}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {([
          ['items', bt.itemsTab],
          ['custody', 'Custody Matrix'],
          ['opening', 'Opening Stock'],
          ['allocate', 'Assign to Salesman'],
          ['ledger', bt.stockLedgerTab],
          ['adjust', bt.adjustTab],
          ['transfer', bt.transferTab],
          ['warehouses', bt.warehousesTab],
        ] as Array<[InventorySubTab, string]>).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setInvTab(key);
              setErrorMsg('');
              setInfoMsg('');
            }}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              invTab === key ? 'bg-brand-dark text-white' : 'border border-line bg-surface text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}
      {infoMsg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{infoMsg}</p>}

      {invTab === 'items' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          {dataset.items.length === 0 ? (
            <div className="py-12 px-4 text-center text-xs text-ink-muted space-y-2">
              <p className="font-medium text-ink">No items in catalog yet.</p>
              <p>Add products individually or download a blank Excel/CSV template to import your inventory.</p>
            </div>
          ) : (
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-3 py-2.5">{bt.item}</th>
                  <th className="px-3 py-2.5">{bt.hsnSac}</th>
                  <th className="px-3 py-2.5 text-right">{bt.gst}</th>
                  <th className="px-3 py-2.5 text-right">{bt.sellingPrice}</th>
                  <th className="px-3 py-2.5 text-right">{bt.avgCost}</th>
                  <th className="px-3 py-2.5 text-right">{bt.onHand}</th>
                  <th className="px-3 py-2.5 text-right">{bt.stockValue}</th>
                  <th className="px-3 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {dataset.items.map((item) => {
                  const st = stockSummaries.find((s) => s.itemId === item.id);
                  return (
                    <tr key={item.id}>
                      <td className="px-3 py-2.5">
                        <div className="font-semibold text-ink">{item.name}</div>
                        <div className="text-[11px] text-ink-muted font-mono">
                          {item.sku} · {item.unit}{item.category ? ` · ${item.category}` : ''}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-ink-muted">{item.hsnSac || '—'}</td>
                      <td className="px-3 py-2.5 text-right">{item.gstRatePct}%</td>
                      <td className="px-3 py-2.5 text-right font-medium">{formatPaiseINR(item.sellingPricePaise)}</td>
                      <td className="px-3 py-2.5 text-right text-ink-muted">
                        {st ? formatPaiseINR(st.avgUnitCostPaise) : formatPaiseINR(item.purchaseCostPaise)}
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold">{st ? st.totalQty : '—'}</td>
                      <td className="px-3 py-2.5 text-right">{st ? formatPaiseINR(st.totalValuePaise) : '—'}</td>
                      <td className="px-3 py-2.5">
                        {st ? (
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                              st.stockStatus === 'ok'
                                ? 'bg-ok-soft text-ok'
                                : st.stockStatus === 'low'
                                  ? 'bg-warn-soft text-warn'
                                  : 'bg-danger-soft text-danger'
                            }`}
                          >
                            {st.stockStatus === 'ok'
                              ? bt.stockStatusOk
                              : st.stockStatus === 'low'
                                ? bt.stockStatusLow
                                : bt.stockStatusOut}
                          </span>
                        ) : (
                          <span className="text-ink-muted">Service</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {invTab === 'custody' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          {custodyMatrix.length === 0 ? (
            <p className="py-10 text-center text-xs text-ink-muted">No stock-tracked items to display in the Custody Matrix.</p>
          ) : (
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-3 py-2.5">Item</th>
                  <th className="px-3 py-2.5 text-right">Main Warehouse</th>
                  {salesmanWarehouses.map((sw) => (
                    <th key={sw.id} className="px-3 py-2.5 text-right">
                      {sw.assignedSalesmanName || sw.name}
                    </th>
                  ))}
                  <th className="px-3 py-2.5 text-right">Quarantine / Damaged</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Total Custody</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {custodyMatrix.map((row) => (
                  <tr key={row.itemId}>
                    <td className="px-3 py-2.5">
                      <div className="font-semibold text-ink">{row.itemName}</div>
                      <div className="text-[11px] text-ink-muted font-mono">{row.sku} · {row.unit}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right font-medium">{row.mainQty}</td>
                    {salesmanWarehouses.map((sw) => (
                      <td key={sw.id} className="px-3 py-2.5 text-right text-brand font-medium">
                        {row.byWarehouseId[sw.id] ?? 0}
                      </td>
                    ))}
                    <td className="px-3 py-2.5 text-right text-warn">{row.quarantineQty}</td>
                    <td className="px-3 py-2.5 text-right font-bold text-ink">{row.totalQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {invTab === 'opening' && (
        <div className="max-w-xl rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <PackageCheck className="h-4 w-4 text-brand" />
            <div>
              <h3 className="text-sm font-semibold text-ink">Set Opening Stock (Atomic)</h3>
              <p className="text-[11px] text-ink-muted">
                Creates an immutable opening movement + balanced Opening Stock journal (Dr Inventory / Cr Capital). Duplicate opening entries for the same item + warehouse are blocked.
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <select value={openItemId} onChange={(e) => setOpenItemId(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
              <option value="">Select Item *</option>
              {dataset.items.filter((i) => i.trackStock && i.active).map((i) => (
                <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>
              ))}
            </select>
            <select value={openWhId} onChange={(e) => setOpenWhId(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
              {dataset.warehouses.filter((w) => w.kind !== 'quarantine').map((w) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <input type="number" min="0.001" step="1" value={openQty} onChange={(e) => setOpenQty(e.target.value)} placeholder="Opening Qty *" className="rounded-lg border border-line px-3 py-2" />
            <input type="number" min="0" step="0.01" value={openCostRs} onChange={(e) => setOpenCostRs(e.target.value)} placeholder="Unit Cost ₹ (optional)" className="rounded-lg border border-line px-3 py-2" />
            <input type="date" value={openDate} onChange={(e) => setOpenDate(e.target.value)} className="rounded-lg border border-line px-3 py-2" />
            <input value={openReason} onChange={(e) => setOpenReason(e.target.value)} placeholder="Remarks" className="rounded-lg border border-line px-3 py-2" />
          </div>
          {openItemId && openWhId && (
            <div className="rounded-lg bg-surface-muted px-3 py-2 text-[11px] text-ink-muted tabular-nums">
              Current on-hand in selected warehouse:{' '}
              <strong className="text-ink">{getItemStockQty(dataset.stockMovements, openItemId, openWhId)}</strong>
              {' · '}
              Resulting opening value:{' '}
              <strong className="text-ink">
                {formatPaiseINR(
                  Math.round(
                    (Number(openQty) || 0) *
                      (openCostRs.trim()
                        ? parseRupeesToPaise(openCostRs)
                        : (dataset.items.find((i) => i.id === openItemId)?.purchaseCostPaise ?? 0)),
                  ),
                )}
              </strong>
            </div>
          )}
          <button
            type="button"
            disabled={submitting || postingDisabled}
            onClick={handlePostOpeningStock}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Post Opening Stock
          </button>
        </div>
      )}

      {invTab === 'allocate' && (
        <div className="max-w-2xl rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <Truck className="h-4 w-4 text-brand" />
            <div>
              <h3 className="text-sm font-semibold text-ink">Allocate Stock to Salesman</h3>
              <p className="text-[11px] text-ink-muted">
                Atomically transfers stock from Warehouse to the Salesman's field custody location (paired transfer_out + transfer_in, zero revenue distortion).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div>
              <label className="text-[11px] text-ink-muted">Salesman *</label>
              <select value={allocSalesmanUid} onChange={(e) => setAllocSalesmanUid(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5">
                {salesmen.length === 0 && <option value="">No active salesmen</option>}
                {salesmen.map((u) => <option key={u.uid} value={u.uid}>{u.displayName}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-ink-muted">Source Warehouse</label>
              <select value={allocFromWhId} onChange={(e) => setAllocFromWhId(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5">
                {dataset.warehouses.filter((w) => w.kind !== 'salesman' && w.kind !== 'quarantine').map((w) => (
                  <option key={w.id} value={w.id}>{w.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-ink-muted">Dispatch Date</label>
              <input type="date" value={allocDate} onChange={(e) => setAllocDate(e.target.value)} className="mt-1 w-full rounded-lg border border-line px-2.5 py-1.5" />
            </div>
          </div>

          <div className="space-y-2">
            {allocRows.map((row, idx) => {
              const avail = row.itemId ? getItemStockQty(dataset.stockMovements, row.itemId, allocFromWhId) : 0;
              const it = dataset.items.find((i) => i.id === row.itemId);
              return (
                <div key={row.rowId} className="grid grid-cols-12 gap-2 items-center rounded-lg border border-line p-2">
                  <select
                    value={row.itemId}
                    onChange={(e) =>
                      setAllocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, itemId: e.target.value } : r)))
                    }
                    className="col-span-6 rounded border border-line px-2 py-1"
                  >
                    {dataset.items.filter((i) => i.trackStock && i.active).map((i) => (
                      <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>
                    ))}
                  </select>
                  <div className="col-span-3 text-[11px] text-ink-muted tabular-nums">
                    Avail: <strong className="text-ink">{avail} {it?.unit ?? ''}</strong>
                  </div>
                  <input
                    type="number"
                    min="0.001"
                    value={row.qty}
                    onChange={(e) =>
                      setAllocRows((prev) => prev.map((r, i) => (i === idx ? { ...r, qty: e.target.value } : r)))
                    }
                    placeholder="Qty"
                    className="col-span-2 rounded border border-line px-2 py-1 text-right tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setAllocRows((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 flex justify-center text-ink-muted hover:text-danger"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
            <button
              type="button"
              disabled={dataset.items.filter((i) => i.trackStock && i.active).length === 0}
              onClick={() => {
                const first = dataset.items.find((i) => i.trackStock && i.active);
                if (!first) return;
                setAllocRows((prev) => [...prev, { rowId: makeBizId('al'), itemId: first.id, qty: '1' }]);
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed border-line px-3 py-1.5 text-brand disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> Add Item to Allocation
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input value={allocRef} onChange={(e) => setAllocRef(e.target.value)} placeholder="Dispatch Ref / Slip No (optional)" className="rounded-lg border border-line px-3 py-2" />
            <input value={allocRemarks} onChange={(e) => setAllocRemarks(e.target.value)} placeholder="Remarks (optional)" className="rounded-lg border border-line px-3 py-2" />
          </div>

          <button
            type="button"
            disabled={submitting || postingDisabled || allocRows.length === 0}
            onClick={handleAllocateToSalesman}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Confirm Stock Allocation
          </button>
        </div>
      )}

      {invTab === 'ledger' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          {dataset.stockMovements.length === 0 ? (
            <p className="py-10 text-center text-xs text-ink-muted">No stock movements recorded yet.</p>
          ) : (
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-line bg-surface-muted text-ink-muted">
                <tr>
                  <th className="px-3 py-2">{bt.date}</th>
                  <th className="px-3 py-2">{bt.item}</th>
                  <th className="px-3 py-2">Location</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2">Ref / Reason</th>
                  <th className="px-3 py-2 text-right">{bt.qty} Δ</th>
                  <th className="px-3 py-2 text-right">{bt.stockValue} Δ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {[...dataset.stockMovements].reverse().map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2 text-ink-muted">{m.movementDate}</td>
                    <td className="px-3 py-2 font-medium">{m.itemName}</td>
                    <td className="px-3 py-2 text-ink-muted">{m.warehouseName}</td>
                    <td className="px-3 py-2 capitalize">
                      {m.movementType.replace('_', ' ')}
                      {m.condition ? ` (${m.condition})` : ''}
                    </td>
                    <td className="px-3 py-2 text-[11px]">
                      <div className="font-mono">{m.refDocNumber}</div>
                      <div className="text-ink-muted">{m.reason}</div>
                    </td>
                    <td className={`px-3 py-2 text-right font-semibold ${m.qtyDelta >= 0 ? 'text-ok' : 'text-danger'}`}>
                      {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                    </td>
                    <td className="px-3 py-2 text-right">{formatPaiseINR(m.valueDeltaPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {invTab === 'adjust' && (
        <div className="max-w-lg rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Scale className="h-4 w-4" />
            {bt.postAdjustment}
          </h3>
          <select value={adjItemId} onChange={(e) => setAdjItemId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
            <option value="">Select Item</option>
            {dataset.items.filter((i) => i.trackStock).map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
          <select value={adjWhId} onChange={(e) => setAdjWhId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
            {dataset.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <select value={adjDir} onChange={(e) => setAdjDir(e.target.value as 'in' | 'out')} className="rounded-lg border border-line bg-surface px-3 py-2">
              <option value="in">{bt.adjustmentTypeIn}</option>
              <option value="out">{bt.adjustmentTypeOut}</option>
            </select>
            <input type="number" min="0.001" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} className="rounded-lg border border-line px-3 py-2" placeholder={bt.qty} />
          </div>
          <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder={`${bt.reason} *`} className="w-full rounded-lg border border-line px-3 py-2" />
          <button
            type="button"
            disabled={submitting || postingDisabled}
            onClick={handleStockAdjust}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {bt.postAdjustment}
          </button>
        </div>
      )}

      {invTab === 'transfer' && (
        <div className="max-w-lg rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <ArrowLeftRight className="h-4 w-4" />
            {bt.postTransfer}
          </h3>
          <select value={trItemId} onChange={(e) => setTrItemId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
            <option value="">Select Item</option>
            {dataset.items.filter((i) => i.trackStock).map((i) => (
              <option key={i.id} value={i.id}>{i.name}</option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-[11px] text-ink-muted">{bt.fromWarehouse}</label>
              <select value={trFromWh} onChange={(e) => setTrFromWh(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2">
                {dataset.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[11px] text-ink-muted">{bt.toWarehouse}</label>
              <select value={trToWh} onChange={(e) => setTrToWh(e.target.value)} className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2">
                {dataset.warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
          </div>
          <input type="number" min="0.001" value={trQty} onChange={(e) => setTrQty(e.target.value)} className="w-full rounded-lg border border-line px-3 py-2" placeholder={bt.qty} />
          <input value={trReason} onChange={(e) => setTrReason(e.target.value)} className="w-full rounded-lg border border-line px-3 py-2" placeholder="Transfer remarks (optional)" />
          <button
            type="button"
            disabled={submitting || postingDisabled}
            onClick={handleTransfer}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {bt.postTransfer}
          </button>
        </div>
      )}

      {invTab === 'warehouses' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {dataset.warehouses.map((w) => (
            <div key={w.id} className="rounded-xl border border-line bg-surface p-4 text-xs">
              <p className="text-sm font-semibold text-ink">{w.name}</p>
              <p className="mt-0.5 font-mono text-ink-muted">
                {w.code} · {w.kind ?? (w.isDefault ? 'main' : 'other')}
                {w.isDefault ? ' · Default' : ''}
              </p>
              <p className="mt-1 text-ink-muted">{w.address}</p>
            </div>
          ))}
        </div>
      )}

      {showItemModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3">
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold">{bt.addItem}</h3>
              <button type="button" onClick={() => setShowItemModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="Product Name *" className="w-full rounded-lg border border-line px-3 py-2" />
            <div className="grid grid-cols-2 gap-2">
              <input value={itemSku} onChange={(e) => setItemSku(e.target.value)} placeholder="SKU (optional)" className="rounded-lg border border-line px-3 py-2 font-mono uppercase" />
              <input value={itemBarcode} onChange={(e) => setItemBarcode(e.target.value)} placeholder="Barcode (optional)" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemUnit} onChange={(e) => setItemUnit(e.target.value)} placeholder="Unit (pcs/box/kg) *" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemHsn} onChange={(e) => setItemHsn(e.target.value)} placeholder="HSN/SAC (optional)" className="rounded-lg border border-line px-3 py-2 font-mono" />
              <select value={itemGstClass} onChange={(e) => setItemGstClass(e.target.value as GstClassification)} className="rounded-lg border border-line bg-surface px-3 py-2">
                <option value="taxable">Taxable</option>
                <option value="exempt">Exempt</option>
                <option value="nil_rated">Nil Rated</option>
                <option value="non_gst">Non-GST</option>
              </select>
              <select value={itemGst} onChange={(e) => setItemGst(e.target.value)} disabled={itemGstClass !== 'taxable'} className="rounded-lg border border-line bg-surface px-3 py-2 disabled:opacity-50">
                {['0', '3', '5', '12', '18', '28'].map((r) => <option key={r} value={r}>GST {r}%</option>)}
              </select>
              <input value={itemSellRs} onChange={(e) => setItemSellRs(e.target.value)} type="number" min="0" step="0.01" placeholder="Default Sell Rate ₹ *" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemCostRs} onChange={(e) => setItemCostRs(e.target.value)} type="number" min="0" step="0.01" placeholder="Purchase Cost ₹ (Admin)" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemDefDisc} onChange={(e) => setItemDefDisc(e.target.value)} type="number" min="0" max="100" placeholder="Default Disc %" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemMinStock} onChange={(e) => setItemMinStock(e.target.value)} type="number" min="0" placeholder="Min Stock Alert" className="rounded-lg border border-line px-3 py-2" />
            </div>
            <input value={itemCategory} onChange={(e) => setItemCategory(e.target.value)} placeholder="Category (optional)" className="w-full rounded-lg border border-line px-3 py-2" />
            <input value={itemRemarks} onChange={(e) => setItemRemarks(e.target.value)} placeholder="Remarks (optional)" className="w-full rounded-lg border border-line px-3 py-2" />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowItemModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
              <button type="button" onClick={handleAddItem} className="rounded-lg bg-brand px-4 py-1.5 font-semibold text-white">{bt.save}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
