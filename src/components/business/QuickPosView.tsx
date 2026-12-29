import { useMemo, useState } from 'react';
import { Printer, ShoppingCart, Trash2 } from 'lucide-react';
import type { PaymentMode, PaymentRecord, SalesDocument, StockMovement } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import {
  allocateNextDocumentNumber,
  calculateDocumentTotals,
  formatPaiseINR,
  getIndianFinancialYear,
  makePartySnapshot,
  makeSellerSnapshot,
  type LineInput,
} from '../../utils/billing';
import { checkOutboundStockAllowed, getItemAvgCostPaise, getItemStockQty } from '../../utils/inventory';
import { buildPaymentJournal, buildSalesInvoiceJournal } from '../../utils/accounting';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';
import { InvoicePrintModal } from './InvoicePrintModal';

interface QuickPosViewProps {
  dataset: BusinessDataset;
  actorUid: string;
  actorName: string;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => void;
}

export function QuickPosView({
  dataset,
  actorUid,
  actorName,
  bt,
  onUpdateDataset,
}: QuickPosViewProps) {
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<LineInput[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('upi');
  const [errorMsg, setErrorMsg] = useState('');
  const [lastReceipt, setLastReceipt] = useState<SalesDocument | null>(null);

  const defaultWh = dataset.warehouses.find((w) => w.isDefault) ?? dataset.warehouses[0];
  const walkInParty = dataset.parties.find((p) => p.type !== 'supplier') ?? dataset.parties[0];

  const matchingItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return dataset.items.filter(
      (i) =>
        i.active &&
        (!q ||
          i.name.toLowerCase().includes(q) ||
          i.sku.toLowerCase().includes(q) ||
          i.barcode.toLowerCase().includes(q)),
    );
  }, [dataset.items, query]);

  const addToCart = (itemId: string) => {
    setErrorMsg('');
    const item = dataset.items.find((i) => i.id === itemId);
    if (!item) return;
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.itemId === item.id);
      if (idx >= 0) {
        return prev.map((l, i) => (i === idx ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          lineId: makeBizId('pos'),
          itemId: item.id,
          name: item.name,
          sku: item.sku,
          hsnSac: item.hsnSac,
          unit: item.unit,
          qty: 1,
          unitPricePaise: item.sellingPricePaise,
          gstClassification: item.gstClassification,
          gstRatePct: item.gstRatePct,
          trackStock: item.trackStock,
        },
      ];
    });
  };

  const totals = useMemo(
    () =>
      calculateDocumentTotals(cart, {
        taxDirection: 'intra_state',
        priceMode: 'inclusive',
        roundOffEnabled: dataset.settings.roundOffEnabled,
      }),
    [cart, dataset.settings.roundOffEnabled],
  );

  const handleCheckout = () => {
    setErrorMsg('');
    if (cart.length === 0 || !walkInParty || !defaultWh) return;

    for (const l of totals.lines) {
      const item = dataset.items.find((i) => i.id === l.itemId);
      if (item && item.trackStock) {
        const chk = checkOutboundStockAllowed(
          dataset.stockMovements,
          item,
          defaultWh.id,
          l.qty,
          dataset.settings.allowNegativeStock,
        );
        if (!chk.allowed) {
          setErrorMsg(`${bt.negativeStockBlocked} (${item.name}: ${chk.availableQty} left)`);
          return;
        }
      }
    }

    const nowMs = Date.now();
    const today = getIndiaDateString(nowMs);
    const fy = getIndianFinancialYear(today);
    let sequences = dataset.sequences;
    const invSeq = allocateNextDocumentNumber(sequences, 'invoice', dataset.settings.invoicePrefix, fy);
    sequences = invSeq.updatedSequences;
    const invId = makeBizId('pos_inv');

    const invoice: SalesDocument = {
      id: invId,
      docType: 'invoice',
      docNumber: invSeq.nextNumber,
      financialYear: fy,
      docDate: today,
      dueDate: today,
      status: 'posted',
      partyId: walkInParty.id,
      partySnapshot: makePartySnapshot(walkInParty),
      sellerSnapshot: makeSellerSnapshot(dataset.settings),
      placeOfSupplyCode: dataset.settings.stateCode,
      placeOfSupplyName: dataset.settings.stateName,
      taxDirection: 'intra_state',
      priceMode: 'inclusive',
      warehouseId: defaultWh.id,
      ...totals,
      paidPaise: totals.grandTotalPaise,
      balancePaise: 0,
      notes: 'Counter POS quick sale',
      isPosSale: true,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      postedAtMs: nowMs,
    };

    const nextMoves: StockMovement[] = [...dataset.stockMovements];
    let cogsPaise = 0;
    invoice.lines.forEach((l, idx) => {
      const item = dataset.items.find((i) => i.id === l.itemId);
      if (item && item.trackStock) {
        const avgCost = getItemAvgCostPaise(dataset.stockMovements, item.id, defaultWh.id, item.purchaseCostPaise);
        const lineCogs = Math.round(l.qty * avgCost);
        cogsPaise += lineCogs;
        nextMoves.push({
          id: makeBizId(`sm_pos_${idx}`),
          itemId: item.id,
          itemName: item.name,
          sku: item.sku,
          warehouseId: defaultWh.id,
          warehouseName: defaultWh.name,
          movementType: 'sale_invoice',
          movementDate: today,
          qtyDelta: -l.qty,
          unitCostPaise: avgCost,
          valueDeltaPaise: -lineCogs,
          refDocType: 'sales_invoice',
          refDocId: invId,
          refDocNumber: invoice.docNumber,
          reason: 'Counter POS sale',
          createdByUid: actorUid,
          createdAtMs: nowMs + idx,
        });
      }
    });

    const paySeq = allocateNextDocumentNumber(sequences, 'payment_in', 'RC', fy);
    sequences = paySeq.updatedSequences;
    const cbAcc = dataset.cashBankAccounts.find((a) =>
      paymentMode === 'cash' ? a.kind === 'cash' : a.kind === 'upi' || a.kind === 'bank',
    ) ?? dataset.cashBankAccounts[0];
    const payRec: PaymentRecord = {
      id: makeBizId('pay_pos'),
      direction: 'in',
      paymentNumber: paySeq.nextNumber,
      financialYear: fy,
      paymentDate: today,
      partyId: walkInParty.id,
      partyName: walkInParty.name,
      mode: paymentMode,
      accountId: cbAcc.id,
      accountName: cbAcc.name,
      reference: `POS-${invoice.docNumber}`,
      amountPaise: invoice.grandTotalPaise,
      allocatedPaise: invoice.grandTotalPaise,
      unallocatedAdvancePaise: 0,
      allocations: [{ docId: invId, docNumber: invoice.docNumber, docKind: 'sales_invoice', amountPaise: invoice.grandTotalPaise }],
      idempotencyKey: `pos_${invId}`,
      notes: 'Instant POS receipt',
      status: 'posted',
      createdByUid: actorUid,
      createdAtMs: nowMs,
    };

    const je1Seq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = je1Seq.updatedSequences;
    const je1 = buildSalesInvoiceJournal(invoice, cogsPaise, je1Seq.nextNumber, actorUid, nowMs);
    const je2Seq = allocateNextDocumentNumber(sequences, 'journal', 'JE', fy);
    sequences = je2Seq.updatedSequences;
    const je2 = buildPaymentJournal(payRec, je2Seq.nextNumber, actorUid, nowMs + 1);

    onUpdateDataset({
      ...dataset,
      salesDocs: [invoice, ...dataset.salesDocs],
      payments: [payRec, ...dataset.payments],
      stockMovements: nextMoves,
      journals: [...dataset.journals, je1, je2],
      sequences,
      auditLogs: [
        {
          id: makeBizId('bal'),
          entityType: 'pos_sale',
          entityId: invId,
          action: 'post',
          summary: `POS sale ${invoice.docNumber} (${formatPaiseINR(invoice.grandTotalPaise)}, ${paymentMode.toUpperCase()})`,
          actorUid,
          actorName,
          createdAtMs: nowMs,
        },
        ...dataset.auditLogs,
      ],
    });
    setLastReceipt(invoice);
    setCart([]);
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-base font-bold text-ink">{bt.posTitle}</h2>
        <p className="text-xs text-ink-muted">{bt.posSubtitle}</p>
      </div>

      {errorMsg && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">{errorMsg}</div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* Item picker */}
        <div className="lg:col-span-2 space-y-3">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                const exact = dataset.items.find(
                  (i) => i.barcode === query.trim() || i.sku.toLowerCase() === query.trim().toLowerCase(),
                );
                if (exact) {
                  addToCart(exact.id);
                  setQuery('');
                }
              }
            }}
            placeholder={bt.barcodePlaceholder}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink"
          />

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            {matchingItems.map((item) => {
              const qtyLeft = item.trackStock
                ? getItemStockQty(dataset.stockMovements, item.id, defaultWh?.id)
                : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => addToCart(item.id)}
                  className="rounded-xl border border-line bg-surface p-3 text-left hover:border-brand transition-colors"
                >
                  <p className="text-xs font-semibold text-ink line-clamp-2">{item.name}</p>
                  <p className="mt-1 text-[11px] text-ink-muted">{item.sku} · GST {item.gstRatePct}%</p>
                  <div className="mt-2 flex items-center justify-between tabular-nums">
                    <span className="text-sm font-bold text-brand">{formatPaiseINR(item.sellingPricePaise)}</span>
                    {qtyLeft !== null && (
                      <span className={`text-[11px] ${qtyLeft <= item.minStock ? 'text-warn font-medium' : 'text-ink-muted'}`}>
                        {qtyLeft} {item.unit}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Cart */}
        <div className="rounded-xl border border-line bg-surface p-4 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
                <ShoppingCart className="h-4 w-4" />
                Cart ({cart.length})
              </span>
              {cart.length > 0 && (
                <button type="button" onClick={() => setCart([])} className="text-xs text-danger hover:underline">
                  {bt.clearCart}
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="py-8 text-center text-xs text-ink-muted">{bt.cartEmpty}</p>
            ) : (
              <div className="divide-y divide-line">
                {cart.map((l, idx) => (
                  <div key={l.lineId} className="flex items-center justify-between gap-2 py-2 text-xs">
                    <div className="min-w-0">
                      <p className="truncate font-medium text-ink">{l.name}</p>
                      <p className="text-[11px] text-ink-muted tabular-nums">
                        {formatPaiseINR(l.unitPricePaise)} × {l.qty}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, qty: Math.max(1, c.qty - 1) } : c)),
                          )
                        }
                        className="h-6 w-6 rounded border border-line text-center"
                      >
                        −
                      </button>
                      <span className="w-6 text-center tabular-nums">{l.qty}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c)),
                          )
                        }
                        className="h-6 w-6 rounded border border-line text-center"
                      >
                        +
                      </button>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((_, i) => i !== idx))}
                        className="text-ink-muted hover:text-danger ml-1"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 border-t border-line pt-3">
            <div className="space-y-1 text-xs tabular-nums">
              <div className="flex justify-between">
                <span className="text-ink-muted">{bt.taxable}</span>
                <span>{formatPaiseINR(totals.taxableTotalPaise)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-muted">{bt.gst} (incl.)</span>
                <span>{formatPaiseINR(totals.taxTotalPaise)}</span>
              </div>
              <div className="flex justify-between text-base font-bold pt-1">
                <span>{bt.grandTotal}</span>
                <span>{formatPaiseINR(totals.grandTotalPaise)}</span>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1.5">
              {(['cash', 'upi', 'card'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPaymentMode(m)}
                  className={`rounded-lg py-1.5 text-xs font-medium uppercase ${
                    paymentMode === m ? 'bg-brand-dark text-white' : 'border border-line text-ink-muted'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={cart.length === 0}
              onClick={handleCheckout}
              className="w-full rounded-lg bg-brand py-2.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-40"
            >
              {bt.completeCounterSale}
            </button>

            {lastReceipt && (
              <button
                type="button"
                onClick={() => setLastReceipt(lastReceipt)}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-line py-1.5 text-xs text-ink hover:bg-surface-muted"
              >
                <Printer className="h-3.5 w-3.5" />
                {lastReceipt.docNumber} · {bt.printInvoice}
              </button>
            )}
          </div>
        </div>
      </div>

      {lastReceipt && (
        <InvoicePrintModal doc={lastReceipt} bt={bt} onClose={() => setLastReceipt(null)} />
      )}
    </div>
  );
}
