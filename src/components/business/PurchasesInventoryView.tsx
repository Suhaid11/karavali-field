import { useMemo, useState } from 'react';
import { ArrowLeftRight, Plus, Scale, X } from 'lucide-react';
import type { BusinessItem, PurchaseDocument, StockMovement } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import {
  allocateNextDocumentNumber,
  calculateDocumentTotals,
  determineTaxDirection,
  formatPaiseINR,
  getIndianFinancialYear,
  makePartySnapshot,
  parseRupeesToPaise,
} from '../../utils/billing';
import {
  buildItemStockSummaries,
  buildTransferMovements,
  checkOutboundStockAllowed,
  getItemAvgCostPaise,
  isDuplicateSupplierBill,
  makeSupplierInvoiceKey,
} from '../../utils/inventory';
import { buildPurchaseBillJournal, buildStockAdjustmentJournal } from '../../utils/accounting';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';

interface PurchasesInventoryViewProps {
  mode: 'purchases' | 'inventory';
  dataset: BusinessDataset;
  actorUid: string;
  actorName: string;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => void;
}

export function PurchasesInventoryView({
  mode,
  dataset,
  actorUid,
  actorName,
  bt,
  onUpdateDataset,
}: PurchasesInventoryViewProps) {
  const [invTab, setInvTab] = useState<'items' | 'ledger' | 'adjust' | 'transfer' | 'warehouses'>('items');
  const [errorMsg, setErrorMsg] = useState('');
  const [infoMsg, setInfoMsg] = useState('');

  // Purchase bill modal
  const [showBillModal, setShowBillModal] = useState(false);
  const suppliers = useMemo(() => dataset.parties.filter((p) => p.type !== 'customer'), [dataset.parties]);
  const [supId, setSupId] = useState(suppliers[0]?.id ?? '');
  const [supInvNo, setSupInvNo] = useState('');
  const [billItemId, setBillItemId] = useState(dataset.items[0]?.id ?? '');
  const [billQty, setBillQty] = useState('10');
  const [billRateRs, setBillRateRs] = useState('');

  // Add item modal
  const [showItemModal, setShowItemModal] = useState(false);
  const [itemName, setItemName] = useState('');
  const [itemSku, setItemSku] = useState('');
  const [itemHsn, setItemHsn] = useState('1512');
  const [itemUnit, setItemUnit] = useState('Box');
  const [itemGst, setItemGst] = useState('5');
  const [itemSellRs, setItemSellRs] = useState('100');
  const [itemCostRs, setItemCostRs] = useState('80');
  const [itemMinStock, setItemMinStock] = useState('10');

  // Stock adjustment & transfer state
  const [adjItemId, setAdjItemId] = useState(dataset.items.find((i) => i.trackStock)?.id ?? '');
  const [adjWhId, setAdjWhId] = useState(dataset.warehouses[0]?.id ?? '');
  const [adjDir, setAdjDir] = useState<'in' | 'out'>('in');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');

  const [trItemId, setTrItemId] = useState(dataset.items.find((i) => i.trackStock)?.id ?? '');
  const [trFromWh, setTrFromWh] = useState(dataset.warehouses[0]?.id ?? '');
  const [trToWh, setTrToWh] = useState(dataset.warehouses[1]?.id ?? dataset.warehouses[0]?.id ?? '');
  const [trQty, setTrQty] = useState('1');

  const stockSummaries = useMemo(
    () => buildItemStockSummaries(dataset.items, dataset.stockMovements),
    [dataset.items, dataset.stockMovements],
  );

  const handleCreatePurchaseBill = () => {
    setErrorMsg('');
    const supplier = suppliers.find((p) => p.id === supId);
    const item = dataset.items.find((i) => i.id === billItemId);
    if (!supplier || !item) return;
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today);

    if (supInvNo.trim() && isDuplicateSupplierBill(dataset.purchaseDocs, supplier.id, supInvNo, fy)) {
      setErrorMsg(bt.dupSupplierBillError);
      return;
    }

    const qty = Math.max(0.001, Number(billQty) || 0);
    const ratePaise = billRateRs.trim() ? parseRupeesToPaise(billRateRs) : item.purchaseCostPaise;
    const taxDir = determineTaxDirection(supplier.stateCode, dataset.settings.stateCode, true);
    const calc = calculateDocumentTotals(
      [
        {
          lineId: makeBizId('pl'),
          itemId: item.id,
          name: item.name,
          sku: item.sku,
          hsnSac: item.hsnSac,
          unit: item.unit,
          qty,
          unitPricePaise: ratePaise,
          gstClassification: item.gstClassification,
          gstRatePct: item.gstRatePct,
          trackStock: item.trackStock,
        },
      ],
      { taxDirection: taxDir, priceMode: 'exclusive', roundOffEnabled: dataset.settings.roundOffEnabled },
    );

    let sequences = dataset.sequences;
    const pbSeq = allocateNextDocumentNumber(sequences, 'purchase_bill', dataset.settings.billPrefix, fy);
    sequences = pbSeq.updatedSequences;
    const wh = dataset.warehouses.find((w) => w.isDefault) ?? dataset.warehouses[0];
    const nowMs = Date.now();

    const bill: PurchaseDocument = {
      id: makeBizId('pb'),
      docType: 'purchase_bill',
      docNumber: pbSeq.nextNumber,
      supplierInvoiceNo: supInvNo.trim() || pbSeq.nextNumber,
      supplierInvoiceKey: makeSupplierInvoiceKey(supplier.id, supInvNo.trim() || pbSeq.nextNumber, fy),
      financialYear: fy,
      docDate: today,
      dueDate: today,
      status: 'posted',
      partyId: supplier.id,
      partySnapshot: makePartySnapshot(supplier),
      taxDirection: taxDir,
      priceMode: 'exclusive',
      warehouseId: wh.id,
      ...calc,
      paidPaise: 0,
      balancePaise: calc.grandTotalPaise,
      notes: '',
      stockAlreadyReceived: false,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      postedAtMs: nowMs,
    };

    const nextMoves = [...dataset.stockMovements];
    if (item.trackStock) {
      nextMoves.push({
        id: makeBizId('sm_pb'),
        itemId: item.id,
        itemName: item.name,
        sku: item.sku,
        warehouseId: wh.id,
        warehouseName: wh.name,
        movementType: 'purchase_bill',
        movementDate: today,
        qtyDelta: qty,
        unitCostPaise: ratePaise,
        valueDeltaPaise: Math.round(qty * ratePaise),
        refDocType: 'purchase_bill',
        refDocId: bill.id,
        refDocNumber: bill.docNumber,
        reason: `Supplier bill ${bill.supplierInvoiceNo}`,
        createdByUid: actorUid,
        createdAtMs: nowMs,
      });
    }

    const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = jeSeq.updatedSequences;
    const je = buildPurchaseBillJournal(bill, jeSeq.nextNumber, actorUid, nowMs);

    onUpdateDataset({
      ...dataset,
      purchaseDocs: [bill, ...dataset.purchaseDocs],
      stockMovements: nextMoves,
      journals: [...dataset.journals, je],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: 'purchase_bill',
          entityId: bill.id,
          action: 'post',
          summary: `Posted purchase bill ${bill.docNumber} (${formatPaiseINR(bill.grandTotalPaise)})`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
    setSupInvNo('');
    setBillRateRs('');
    setShowBillModal(false);
  };

  const handleAddItem = () => {
    setErrorMsg('');
    if (!itemName.trim() || !itemSku.trim()) {
      setErrorMsg('Item name and SKU are required.');
      return;
    }
    const nowMs = Date.now();
    const newItem: BusinessItem = {
      id: makeBizId('item'),
      kind: 'product',
      name: itemName.trim(),
      sku: itemSku.trim().toUpperCase(),
      barcode: '',
      unit: itemUnit.trim() || 'Unit',
      hsnSac: itemHsn.trim(),
      category: 'General',
      gstClassification: 'taxable',
      gstRatePct: Math.max(0, Math.min(28, Number(itemGst) || 0)),
      sellingPricePaise: Math.max(0, parseRupeesToPaise(itemSellRs)),
      purchaseCostPaise: Math.max(0, parseRupeesToPaise(itemCostRs)),
      trackStock: true,
      minStock: Math.max(0, Number(itemMinStock) || 0),
      defaultWarehouseId: dataset.warehouses[0]?.id ?? 'wh_main',
      active: true,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    onUpdateDataset({ ...dataset, items: [newItem, ...dataset.items] });
    setItemName('');
    setItemSku('');
    setShowItemModal(false);
  };

  const handleStockAdjust = () => {
    setErrorMsg('');
    setInfoMsg('');
    const item = dataset.items.find((i) => i.id === adjItemId);
    const wh = dataset.warehouses.find((w) => w.id === adjWhId);
    if (!item || !wh) return;
    const qty = Math.abs(Number(adjQty) || 0);
    if (qty <= 0) return;
    if (adjDir === 'out') {
      const chk = checkOutboundStockAllowed(dataset.stockMovements, item, wh.id, qty, dataset.settings.allowNegativeStock);
      if (!chk.allowed) {
        setErrorMsg(`${bt.negativeStockBlocked} (${chk.availableQty} ${item.unit})`);
        return;
      }
    }
    const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, wh.id, item.purchaseCostPaise);
    const signedQty = adjDir === 'in' ? qty : -qty;
    const signedVal = Math.round(signedQty * avgCost);
    const today = getIndiaDateString();
    const fy = getIndianFinancialYear(today);
    const nowMs = Date.now();
    const move: StockMovement = {
      id: makeBizId('sm_adj'),
      itemId: item.id,
      itemName: item.name,
      sku: item.sku,
      warehouseId: wh.id,
      warehouseName: wh.name,
      movementType: adjDir === 'in' ? 'adjustment_in' : 'adjustment_out',
      movementDate: today,
      qtyDelta: signedQty,
      unitCostPaise: avgCost,
      valueDeltaPaise: signedVal,
      refDocType: 'stock_adjustment',
      refDocId: makeBizId('adj'),
      refDocNumber: `ADJ-${today}`,
      reason: adjReason.trim() || 'Physical count adjustment',
      createdByUid: actorUid,
      createdAtMs: nowMs,
    };

    const jeSeq = allocateNextDocumentNumber(dataset.sequences, 'journal', 'JE', fy);
    const je = buildStockAdjustmentJournal({
      id: makeBizId('je_adj'),
      entryNumber: jeSeq.nextNumber,
      entryDate: today,
      valueDeltaPaise: signedVal,
      description: `Stock adjustment ${item.sku} (${signedQty > 0 ? '+' : ''}${signedQty})`,
      actorUid,
      nowMs,
    });

    onUpdateDataset({
      ...dataset,
      stockMovements: [...dataset.stockMovements, move],
      journals: [...dataset.journals, je],
      sequences: jeSeq.updatedSequences,
    });
    setAdjReason('');
    setInfoMsg('Stock adjustment and balanced journal posted.');
  };

  const handleTransfer = () => {
    setErrorMsg('');
    setInfoMsg('');
    if (trFromWh === trToWh) {
      setErrorMsg('Choose two different warehouses.');
      return;
    }
    const item = dataset.items.find((i) => i.id === trItemId);
    const fromW = dataset.warehouses.find((w) => w.id === trFromWh);
    const toW = dataset.warehouses.find((w) => w.id === trToWh);
    if (!item || !fromW || !toW) return;
    const qty = Math.abs(Number(trQty) || 0);
    if (qty <= 0) return;
    const chk = checkOutboundStockAllowed(dataset.stockMovements, item, fromW.id, qty, dataset.settings.allowNegativeStock);
    if (!chk.allowed) {
      setErrorMsg(`${bt.negativeStockBlocked} (${fromW.name}: ${chk.availableQty})`);
      return;
    }
    const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, fromW.id, item.purchaseCostPaise);
    const [outMove, inMove] = buildTransferMovements({
      transferPairId: makeBizId('tr'),
      item,
      fromWarehouse: fromW,
      toWarehouse: toW,
      qty,
      unitCostPaise: avgCost,
      movementDate: getIndiaDateString(),
      reason: `Transfer ${fromW.code} → ${toW.code}`,
      actorUid,
    });
    onUpdateDataset({
      ...dataset,
      stockMovements: [...dataset.stockMovements, outMove, inMove],
    });
    setInfoMsg(`Transferred ${qty} ${item.unit} from ${fromW.name} to ${toW.name}.`);
  };

  if (mode === 'purchases') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink">{bt.purchasesTitle}</h2>
          <button
            type="button"
            onClick={() => setShowBillModal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            <Plus className="h-3.5 w-3.5" />
            {bt.newPurchaseBill}
          </button>
        </div>

        {errorMsg && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</p>}

        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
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
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dataset.purchaseDocs.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2.5 font-mono font-medium">{p.docNumber}</td>
                  <td className="px-3 py-2.5 font-mono text-ink-muted">{p.supplierInvoiceNo}</td>
                  <td className="px-3 py-2.5 text-ink-muted">{p.docDate}</td>
                  <td className="px-3 py-2.5 font-medium">{p.partySnapshot.name}</td>
                  <td className="px-3 py-2.5 text-right">{formatPaiseINR(p.taxableTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right">{formatPaiseINR(p.taxTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{formatPaiseINR(p.grandTotalPaise)}</td>
                  <td className="px-3 py-2.5 text-right text-danger">{formatPaiseINR(p.balancePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {showBillModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
            <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <h3 className="text-sm font-bold">{bt.newPurchaseBill}</h3>
                <button type="button" onClick={() => setShowBillModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
              </div>
              {errorMsg && <p className="rounded bg-danger-soft px-2.5 py-1.5 text-danger">{errorMsg}</p>}
              <select value={supId} onChange={(e) => setSupId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <input value={supInvNo} onChange={(e) => setSupInvNo(e.target.value)} placeholder={bt.supplierInvoiceNo} className="w-full rounded-lg border border-line px-3 py-2" />
              <select value={billItemId} onChange={(e) => setBillItemId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
                {dataset.items.map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input value={billQty} onChange={(e) => setBillQty(e.target.value)} type="number" min="1" placeholder={bt.qty} className="rounded-lg border border-line px-3 py-2" />
                <input value={billRateRs} onChange={(e) => setBillRateRs(e.target.value)} type="number" min="0" placeholder="Unit cost ₹ (optional)" className="rounded-lg border border-line px-3 py-2" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowBillModal(false)} className="rounded-lg border border-line px-3 py-1.5">{bt.cancel}</button>
                <button type="button" onClick={handleCreatePurchaseBill} className="rounded-lg bg-brand px-4 py-1.5 font-semibold text-white">{bt.save}</button>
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
        <button
          type="button"
          onClick={() => setShowItemModal(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          {bt.addItem}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {([
          ['items', bt.itemsTab],
          ['ledger', bt.stockLedgerTab],
          ['adjust', bt.adjustTab],
          ['transfer', bt.transferTab],
          ['warehouses', bt.warehousesTab],
        ] as const).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setInvTab(key);
              setErrorMsg('');
              setInfoMsg('');
            }}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              invTab === key ? 'bg-brand-dark text-white' : 'border border-line bg-surface text-ink-muted'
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
                      <div className="text-[11px] text-ink-muted font-mono">{item.sku} · {item.unit}</div>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-ink-muted">{item.hsnSac}</td>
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
        </div>
      )}

      {invTab === 'ledger' && (
        <div className="rounded-xl border border-line bg-surface overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums">
            <thead className="border-b border-line bg-surface-muted text-ink-muted">
              <tr>
                <th className="px-3 py-2">{bt.date}</th>
                <th className="px-3 py-2">{bt.item}</th>
                <th className="px-3 py-2">Warehouse</th>
                <th className="px-3 py-2">Type</th>
                <th className="px-3 py-2">Ref</th>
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
                  <td className="px-3 py-2 capitalize">{m.movementType.replace('_', ' ')}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{m.refDocNumber}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${m.qtyDelta >= 0 ? 'text-ok' : 'text-danger'}`}>
                    {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                  </td>
                  <td className="px-3 py-2 text-right">{formatPaiseINR(m.valueDeltaPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {invTab === 'adjust' && (
        <div className="max-w-lg rounded-xl border border-line bg-surface p-4 space-y-3 text-xs">
          <h3 className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink">
            <Scale className="h-4 w-4" />
            {bt.postAdjustment}
          </h3>
          <select value={adjItemId} onChange={(e) => setAdjItemId(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-3 py-2">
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
            <input type="number" min="1" value={adjQty} onChange={(e) => setAdjQty(e.target.value)} className="rounded-lg border border-line px-3 py-2" placeholder={bt.qty} />
          </div>
          <input value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder={bt.reason} className="w-full rounded-lg border border-line px-3 py-2" />
          <button type="button" onClick={handleStockAdjust} className="rounded-lg bg-brand px-4 py-2 font-semibold text-white">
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
          <input type="number" min="1" value={trQty} onChange={(e) => setTrQty(e.target.value)} className="w-full rounded-lg border border-line px-3 py-2" placeholder={bt.qty} />
          <button type="button" onClick={handleTransfer} className="rounded-lg bg-brand px-4 py-2 font-semibold text-white">
            {bt.postTransfer}
          </button>
        </div>
      )}

      {invTab === 'warehouses' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {dataset.warehouses.map((w) => (
            <div key={w.id} className="rounded-xl border border-line bg-surface p-4 text-xs">
              <p className="text-sm font-semibold text-ink">{w.name}</p>
              <p className="mt-0.5 font-mono text-ink-muted">{w.code}{w.isDefault ? ' · Default' : ''}</p>
              <p className="mt-1 text-ink-muted">{w.address}</p>
            </div>
          ))}
        </div>
      )}

      {showItemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="w-full max-w-md rounded-xl bg-surface p-5 shadow-xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <h3 className="text-sm font-bold">{bt.addItem}</h3>
              <button type="button" onClick={() => setShowItemModal(false)}><X className="h-4 w-4 text-ink-muted" /></button>
            </div>
            <input value={itemName} onChange={(e) => setItemName(e.target.value)} placeholder="Item name" className="w-full rounded-lg border border-line px-3 py-2" />
            <div className="grid grid-cols-2 gap-2">
              <input value={itemSku} onChange={(e) => setItemSku(e.target.value)} placeholder={bt.sku} className="rounded-lg border border-line px-3 py-2" />
              <input value={itemHsn} onChange={(e) => setItemHsn(e.target.value)} placeholder={bt.hsnSac} className="rounded-lg border border-line px-3 py-2" />
              <input value={itemUnit} onChange={(e) => setItemUnit(e.target.value)} placeholder="Unit" className="rounded-lg border border-line px-3 py-2" />
              <select value={itemGst} onChange={(e) => setItemGst(e.target.value)} className="rounded-lg border border-line bg-surface px-3 py-2">
                {['0', '5', '12', '18', '28'].map((r) => <option key={r} value={r}>GST {r}%</option>)}
              </select>
              <input value={itemSellRs} onChange={(e) => setItemSellRs(e.target.value)} type="number" placeholder="Sell price ₹" className="rounded-lg border border-line px-3 py-2" />
              <input value={itemCostRs} onChange={(e) => setItemCostRs(e.target.value)} type="number" placeholder="Purchase cost ₹" className="rounded-lg border border-line px-3 py-2" />
            </div>
            <input value={itemMinStock} onChange={(e) => setItemMinStock(e.target.value)} type="number" placeholder={bt.minStock} className="w-full rounded-lg border border-line px-3 py-2" />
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
