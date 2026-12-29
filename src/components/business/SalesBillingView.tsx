import { useMemo, useState } from 'react';
import { ArrowRightLeft, FileText, Plus, Printer, RotateCcw, Trash2 } from 'lucide-react';
import type { SaleEntry } from '../../types';
import type {
  PriceTaxMode,
  SalesDocType,
  SalesDocument,
  StockMovement,
} from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import {
  allocateNextDocumentNumber,
  calculateDocumentTotals,
  canConvertSalesDoc,
  determineTaxDirection,
  formatPaiseINR,
  getIndianFinancialYear,
  isSaleEntryAlreadyInvoiced,
  makePartySnapshot,
  makeSellerSnapshot,
  parseRupeesToPaise,
  resolveStateName,
  type LineInput,
} from '../../utils/billing';
import { checkOutboundStockAllowed, getItemAvgCostPaise } from '../../utils/inventory';
import { buildCreditNoteJournal, buildSalesInvoiceJournal } from '../../utils/accounting';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';
import { InvoicePrintModal } from './InvoicePrintModal';

interface SalesBillingViewProps {
  dataset: BusinessDataset;
  fieldSales: SaleEntry[];
  actorUid: string;
  actorName: string;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => void;
}

export function SalesBillingView({
  dataset,
  fieldSales,
  actorUid,
  actorName,
  bt,
  onUpdateDataset,
}: SalesBillingViewProps) {
  const [filterType, setFilterType] = useState<'all' | SalesDocType>('all');
  const [search, setSearch] = useState('');
  const [printDoc, setPrintDoc] = useState<SalesDocument | null>(null);
  const [showBuilder, setShowBuilder] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Builder state
  const [builderType, setBuilderType] = useState<SalesDocType>('invoice');
  const [partyId, setPartyId] = useState<string>(
    dataset.parties.find((p) => p.type !== 'supplier')?.id ?? '',
  );
  const [warehouseId, setWarehouseId] = useState<string>(
    dataset.warehouses.find((w) => w.isDefault)?.id ?? dataset.warehouses[0]?.id ?? '',
  );
  const [priceMode, setPriceMode] = useState<PriceTaxMode>('exclusive');
  const [docDate, setDocDate] = useState<string>(getIndiaDateString());
  const [invDiscountRs, setInvDiscountRs] = useState<string>('0');
  const [notes, setNotes] = useState('');
  const [linkedSaleEntry, setLinkedSaleEntry] = useState<SaleEntry | null>(null);
  const [draftLines, setDraftLines] = useState<LineInput[]>(() => {
    const firstItem = dataset.items[0];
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
        discountPct: 0,
        gstClassification: firstItem.gstClassification,
        gstRatePct: firstItem.gstRatePct,
        trackStock: firstItem.trackStock,
      },
    ];
  });

  const customerParties = useMemo(
    () => dataset.parties.filter((p) => p.type !== 'supplier'),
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

  const openNewDoc = (type: SalesDocType, fromSale?: SaleEntry) => {
    setErrorMsg('');
    setBuilderType(type);
    setDocDate(fromSale?.routeDate || getIndiaDateString());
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
          hsnSac: '1512',
          unit: 'Unit',
          qty: Math.max(1, fromSale.quantity || 1),
          unitPricePaise: Math.round(
            (parseRupeesToPaise(fromSale.saleAmount) / Math.max(1, fromSale.quantity || 1)),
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
    }
    setShowBuilder(true);
  };

  const handleSaveDoc = (postNow: boolean) => {
    setErrorMsg('');
    if (!selectedParty) {
      setErrorMsg('Please select a customer party.');
      return;
    }
    if (draftLines.length === 0) {
      setErrorMsg('Add at least one line item.');
      return;
    }
    if (linkedSaleEntry && isSaleEntryAlreadyInvoiced(dataset.salesDocs, linkedSaleEntry.id)) {
      setErrorMsg('This field sale entry is already invoiced.');
      return;
    }

    const wh = dataset.warehouses.find((w) => w.id === warehouseId) ?? dataset.warehouses[0];
    // Negative-stock guard when posting an invoice
    if (postNow && builderType === 'invoice') {
      for (const l of computedPreview.lines) {
        const item = dataset.items.find((i) => i.id === l.itemId);
        if (item && item.trackStock) {
          const check = checkOutboundStockAllowed(
            dataset.stockMovements,
            item,
            wh.id,
            l.qty,
            dataset.settings.allowNegativeStock,
          );
          if (!check.allowed) {
            setErrorMsg(`${bt.negativeStockBlocked} (${item.name}: available ${check.availableQty} ${item.unit})`);
            return;
          }
        }
      }
    }

    const fy = getIndianFinancialYear(docDate);
    let sequences = dataset.sequences;
    let docNumber = '';
    const prefixMap: Record<SalesDocType, string> = {
      quotation: dataset.settings.quotationPrefix,
      sales_order: dataset.settings.orderPrefix,
      delivery_challan: dataset.settings.challanPrefix,
      invoice: dataset.settings.invoicePrefix,
      credit_note: dataset.settings.creditNotePrefix,
    };
    if (postNow || builderType !== 'invoice') {
      const seqRes = allocateNextDocumentNumber(sequences, builderType, prefixMap[builderType], fy);
      sequences = seqRes.updatedSequences;
      docNumber = seqRes.nextNumber;
    }

    const nowMs = Date.now();
    const dueDays = selectedParty.creditDays || 0;
    const dueDate = new Date(Date.parse(`${docDate}T00:00:00Z`) + dueDays * 86_400_000)
      .toISOString()
      .slice(0, 10);

    const newDoc: SalesDocument = {
      id: makeBizId(builderType),
      docType: builderType,
      docNumber,
      financialYear: fy,
      docDate,
      dueDate,
      status: postNow ? 'posted' : 'draft',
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
      linkedVisitId: linkedSaleEntry?.visitId,
      linkedSaleEntryId: linkedSaleEntry?.id,
      salesmanUid: linkedSaleEntry?.salesmanUid,
      salesmanName: linkedSaleEntry?.salesmanName,
      offlineDraft: !postNow && builderType === 'invoice',
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      postedAtMs: postNow ? nowMs : undefined,
    };

    const nextMoves: StockMovement[] = [...dataset.stockMovements];
    const nextJournals = [...dataset.journals];

    if (postNow && builderType === 'invoice') {
      let cogsPaise = 0;
      computedPreview.lines.forEach((l, idx) => {
        const item = dataset.items.find((i) => i.id === l.itemId);
        if (item && item.trackStock) {
          const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, wh.id, item.purchaseCostPaise);
          const lineCogs = Math.round(l.qty * avgCost);
          cogsPaise += lineCogs;
          nextMoves.push({
            id: makeBizId(`sm_${idx}`),
            itemId: item.id,
            itemName: item.name,
            sku: item.sku,
            warehouseId: wh.id,
            warehouseName: wh.name,
            movementType: 'sale_invoice',
            movementDate: docDate,
            qtyDelta: -l.qty,
            unitCostPaise: avgCost,
            valueDeltaPaise: -lineCogs,
            refDocType: 'sales_invoice',
            refDocId: newDoc.id,
            refDocNumber: newDoc.docNumber,
            reason: 'Invoice finalized',
            createdByUid: actorUid,
            createdAtMs: nowMs + idx,
          });
        }
      });
      const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
      sequences = jeSeq.updatedSequences;
      nextJournals.push(buildSalesInvoiceJournal(newDoc, cogsPaise, jeSeq.nextNumber, actorUid, nowMs));
    }

    onUpdateDataset({
      ...dataset,
      salesDocs: [newDoc, ...dataset.salesDocs],
      stockMovements: nextMoves,
      journals: nextJournals,
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: builderType,
          entityId: newDoc.id,
          action: postNow ? 'post' : 'draft',
          summary: `${postNow ? 'Posted' : 'Saved draft'} ${builderType} ${docNumber || '(no serial)'} for ${selectedParty.name} (${formatPaiseINR(newDoc.grandTotalPaise)})`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
    setShowBuilder(false);
    setLinkedSaleEntry(null);
  };

  const handleConvertToInvoice = (source: SalesDocument) => {
    if (!canConvertSalesDoc(source, 'invoice')) return;
    setErrorMsg('');
    const nowMs = Date.now();
    const today = getIndiaDateString(nowMs);
    const fy = getIndianFinancialYear(today);
    const wh = dataset.warehouses.find((w) => w.id === source.warehouseId) ?? dataset.warehouses[0];

    for (const l of source.lines) {
      const item = dataset.items.find((i) => i.id === l.itemId);
      if (item && item.trackStock) {
        const check = checkOutboundStockAllowed(dataset.stockMovements, item, wh.id, l.qty, dataset.settings.allowNegativeStock);
        if (!check.allowed) {
          setErrorMsg(`${bt.negativeStockBlocked} (${item.name}: available ${check.availableQty})`);
          return;
        }
      }
    }

    let sequences = dataset.sequences;
    const invSeq = allocateNextDocumentNumber(sequences, 'invoice', dataset.settings.invoicePrefix, fy);
    sequences = invSeq.updatedSequences;
    const invId = makeBizId('invoice');

    const invoice: SalesDocument = {
      ...source,
      id: invId,
      docType: 'invoice',
      docNumber: invSeq.nextNumber,
      financialYear: fy,
      docDate: today,
      status: 'posted',
      convertedFromId: source.id,
      convertedFromType: source.docType,
      convertedToId: undefined,
      paidPaise: 0,
      balancePaise: source.grandTotalPaise,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      postedAtMs: nowMs,
    };

    const nextMoves = [...dataset.stockMovements];
    let cogsPaise = 0;
    invoice.lines.forEach((l, idx) => {
      const item = dataset.items.find((i) => i.id === l.itemId);
      if (item && item.trackStock) {
        const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, wh.id, item.purchaseCostPaise);
        const lineCogs = Math.round(l.qty * avgCost);
        cogsPaise += lineCogs;
        nextMoves.push({
          id: makeBizId(`sm_conv_${idx}`),
          itemId: item.id,
          itemName: item.name,
          sku: item.sku,
          warehouseId: wh.id,
          warehouseName: wh.name,
          movementType: 'sale_invoice',
          movementDate: today,
          qtyDelta: -l.qty,
          unitCostPaise: avgCost,
          valueDeltaPaise: -lineCogs,
          refDocType: 'sales_invoice',
          refDocId: invId,
          refDocNumber: invoice.docNumber,
          reason: `Converted from ${source.docNumber}`,
          createdByUid: actorUid,
          createdAtMs: nowMs + idx,
        });
      }
    });

    const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = jeSeq.updatedSequences;
    const je = buildSalesInvoiceJournal(invoice, cogsPaise, jeSeq.nextNumber, actorUid, nowMs);

    onUpdateDataset({
      ...dataset,
      salesDocs: [
        invoice,
        ...dataset.salesDocs.map((d) =>
          d.id === source.id ? { ...d, status: 'converted' as const, convertedToId: invId, updatedAtMs: nowMs } : d,
        ),
      ],
      stockMovements: nextMoves,
      journals: [...dataset.journals, je],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: 'invoice',
          entityId: invId,
          action: 'convert',
          summary: `Converted ${source.docNumber} → ${invoice.docNumber}`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
  };

  const handleIssueCreditNote = (inv: SalesDocument) => {
    if (!canConvertSalesDoc(inv, 'credit_note')) return;
    const nowMs = Date.now();
    const today = getIndiaDateString(nowMs);
    const fy = getIndianFinancialYear(today);
    let sequences = dataset.sequences;
    const cnSeq = allocateNextDocumentNumber(sequences, 'credit_note', dataset.settings.creditNotePrefix, fy);
    sequences = cnSeq.updatedSequences;
    const cnId = makeBizId('credit_note');
    const cn: SalesDocument = {
      ...inv,
      id: cnId,
      docType: 'credit_note',
      docNumber: cnSeq.nextNumber,
      financialYear: fy,
      docDate: today,
      status: 'posted',
      originalInvoiceId: inv.id,
      restockOnReturn: true,
      convertedToId: undefined,
      paidPaise: 0,
      balancePaise: inv.grandTotalPaise,
      notes: `Credit Note against ${inv.docNumber}`,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      postedAtMs: nowMs,
    };

    const nextMoves = [...dataset.stockMovements];
    const wh = dataset.warehouses.find((w) => w.id === inv.warehouseId) ?? dataset.warehouses[0];
    let restockValue = 0;
    cn.lines.forEach((l, idx) => {
      const item = dataset.items.find((i) => i.id === l.itemId);
      if (item && item.trackStock) {
        const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, wh.id, item.purchaseCostPaise);
        const val = Math.round(l.qty * avgCost);
        restockValue += val;
        nextMoves.push({
          id: makeBizId(`sm_cn_${idx}`),
          itemId: item.id,
          itemName: item.name,
          sku: item.sku,
          warehouseId: wh.id,
          warehouseName: wh.name,
          movementType: 'sale_return',
          movementDate: today,
          qtyDelta: l.qty,
          unitCostPaise: avgCost,
          valueDeltaPaise: val,
          refDocType: 'credit_note',
          refDocId: cnId,
          refDocNumber: cn.docNumber,
          reason: `Return against ${inv.docNumber}`,
          createdByUid: actorUid,
          createdAtMs: nowMs + idx,
        });
      }
    });

    const jeSeq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = jeSeq.updatedSequences;
    const je = buildCreditNoteJournal(cn, restockValue, jeSeq.nextNumber, actorUid, nowMs);

    onUpdateDataset({
      ...dataset,
      salesDocs: [
        cn,
        ...dataset.salesDocs.map((d) =>
          d.id === inv.id
            ? { ...d, balancePaise: 0, convertedToId: cnId, updatedAtMs: nowMs }
            : d,
        ),
      ],
      stockMovements: nextMoves,
      journals: [...dataset.journals, je],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: 'credit_note',
          entityId: cnId,
          action: 'post',
          summary: `Issued Credit Note ${cn.docNumber} against ${inv.docNumber}`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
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
                  <div className="font-sans text-[10px] text-ink-muted uppercase">{d.docType.replace('_', ' ')}</div>
                </td>
                <td className="px-3 py-2.5 text-ink-muted">{d.docDate}</td>
                <td className="px-3 py-2.5 font-medium text-ink">
                  {d.partySnapshot.name}
                  <div className="text-[10px] font-normal text-ink-muted">
                    {d.placeOfSupplyName} · {d.taxDirection === 'inter_state' ? 'IGST' : 'CGST/SGST'}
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
                    {canConvertSalesDoc(d, 'invoice') && (
                      <button
                        type="button"
                        onClick={() => handleConvertToInvoice(d)}
                        title={bt.convertToInvoice}
                        className="rounded border border-line p-1 text-ink-muted hover:text-ok"
                      >
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {canConvertSalesDoc(d, 'credit_note') && (
                      <button
                        type="button"
                        onClick={() => handleIssueCreditNote(d)}
                        title={bt.issueCreditNote}
                        className="rounded border border-line p-1 text-ink-muted hover:text-danger"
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
      </div>

      {/* Document Builder Modal */}
      {showBuilder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
          <div className="max-h-[92vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <h3 className="text-base font-bold text-ink">
                {builderType === 'quotation' ? bt.newQuotation : bt.newInvoice}
              </h3>
              <button type="button" onClick={() => setShowBuilder(false)} className="text-xs text-ink-muted hover:text-ink">
                {bt.close}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">{bt.party}</label>
                <select
                  value={partyId}
                  onChange={(e) => setPartyId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
                >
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
                <label className="block text-[11px] font-medium text-ink-muted">Warehouse</label>
                <select
                  value={warehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs"
                >
                  {dataset.warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{w.name}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="space-y-2">
              {draftLines.map((line, idx) => (
                <div key={line.lineId} className="grid grid-cols-12 gap-2 items-center rounded-lg border border-line p-2 text-xs">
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
                                gstClassification: item.gstClassification,
                                gstRatePct: item.gstRatePct,
                                trackStock: item.trackStock,
                              }
                            : l,
                        ),
                      );
                    }}
                    className="col-span-4 rounded border border-line px-2 py-1"
                  >
                    {dataset.items.map((it) => (
                      <option key={it.id} value={it.id}>{it.name}</option>
                    ))}
                    {line.itemId === 'field_custom' && (
                      <option value="field_custom">{line.name}</option>
                    )}
                  </select>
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
                    step="1"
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
                        prev.map((l, i) => (i === idx ? { ...l, discountPct: Math.min(100, Math.max(0, Number(e.target.value))) } : l)),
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
              ))}
              <button
                type="button"
                onClick={() => {
                  const first = dataset.items[0];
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
                      discountPct: 0,
                      gstClassification: first.gstClassification,
                      gstRatePct: first.gstRatePct,
                      trackStock: first.trackStock,
                    },
                  ]);
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-dashed border-line px-3 py-1.5 text-xs font-medium text-brand hover:bg-brand-soft/50"
              >
                <Plus className="h-3.5 w-3.5" />
                {bt.addLine}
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
                onClick={() => handleSaveDoc(false)}
                className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                {bt.saveDraft}
              </button>
              <button
                type="button"
                onClick={() => handleSaveDoc(true)}
                className="rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
              >
                {bt.postInvoice}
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
