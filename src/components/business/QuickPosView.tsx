import { useMemo, useRef, useState } from 'react';
import { Loader2, Printer, ShoppingCart, Trash2 } from 'lucide-react';
import type { PaymentMode, SalesDocument } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import {
  calculateDocumentTotals,
  formatPaiseINR,
  getIndianFinancialYear,
  makePartySnapshot,
  makeSellerSnapshot,
  type LineInput,
} from '../../utils/billing';
import { getItemStockQty } from '../../utils/inventory';
import { getMainWarehouse } from '../../utils/distributorOps';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';
import { InvoicePrintModal } from './InvoicePrintModal';

interface QuickPosViewProps {
  dataset: BusinessDataset;
  repo: BusinessRepository;
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  bt: BusinessStrings;
  onRefreshDataset: () => Promise<void>;
}

export function QuickPosView({
  dataset,
  repo,
  actorUid,
  actorName,
  postingDisabled = false,
  bt,
  onRefreshDataset,
}: QuickPosViewProps) {
  const [query, setQuery] = useState('');
  const [cart, setCart] = useState<LineInput[]>([]);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('upi');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<SalesDocument | null>(null);
  const submitLockRef = useRef(false);
  const posIdemKeyRef = useRef<string>('');

  const defaultWh = getMainWarehouse(dataset.warehouses);
  const walkInParty = dataset.parties.find((p) => p.type !== 'supplier' && p.active) ?? dataset.parties[0];

  const itemFallbackCosts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const it of dataset.items) map[it.id] = it.purchaseCostPaise;
    return map;
  }, [dataset.items]);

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
    posIdemKeyRef.current = '';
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
          discountPct: item.defaultDiscountPct ?? 0,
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

  const handleCheckout = async () => {
    if (submitLockRef.current) return;
    setErrorMsg('');
    if (postingDisabled) {
      setErrorMsg('Counter POS posting is blocked in Emulator mode until Java 21+ verification completes.');
      return;
    }
    if (cart.length === 0) return;
    if (!walkInParty) {
      setErrorMsg('Add at least one customer party before completing a POS sale.');
      return;
    }
    if (!defaultWh) {
      setErrorMsg('No active warehouse found.');
      return;
    }

    const cbAcc =
      dataset.cashBankAccounts.find((a) =>
        paymentMode === 'cash' ? a.kind === 'cash' : a.kind === 'upi' || a.kind === 'bank',
      ) ?? dataset.cashBankAccounts[0];
    if (!cbAcc) {
      setErrorMsg('No Cash/UPI/Bank account configured.');
      return;
    }

    const nowMs = Date.now();
    const today = getIndiaDateString(nowMs);
    const fy = getIndianFinancialYear(today, dataset.settings.fyStartMonth);
    if (!posIdemKeyRef.current) {
      posIdemKeyRef.current = makeBizId('idem_pos');
    }
    const baseKey = posIdemKeyRef.current;
    const invId = `pos_${baseKey}`;

    const invoiceDraft: SalesDocument = {
      id: invId,
      docType: 'invoice',
      docNumber: '',
      financialYear: fy,
      docDate: today,
      dueDate: today,
      status: 'draft',
      partyId: walkInParty.id,
      partySnapshot: makePartySnapshot(walkInParty),
      sellerSnapshot: makeSellerSnapshot(dataset.settings),
      placeOfSupplyCode: dataset.settings.stateCode,
      placeOfSupplyName: dataset.settings.stateName,
      taxDirection: 'intra_state',
      priceMode: 'inclusive',
      warehouseId: defaultWh.id,
      ...totals,
      paidPaise: 0,
      balancePaise: totals.grandTotalPaise,
      notes: 'Counter POS quick sale',
      isPosSale: true,
      createdByUid: actorUid,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };

    submitLockRef.current = true;
    setSubmitting(true);
    try {
      const invRes = await repo.postSalesInvoice({
        invoiceDraft,
        settings: dataset.settings,
        warehouse: defaultWh,
        itemFallbackCosts,
        idempotencyKey: `${baseKey}_inv`,
        actorUid,
        actorName,
      });

      await repo.postPayment({
        id: `pay_${baseKey}`,
        direction: 'in',
        paymentDate: today,
        party: walkInParty,
        mode: paymentMode,
        account: cbAcc,
        reference: `POS-${invRes.docNumber}`,
        amountPaise: totals.grandTotalPaise,
        allocations: [
          {
            docId: invRes.docId,
            docKind: 'sales_invoice',
            amountPaise: totals.grandTotalPaise,
          },
        ],
        notes: 'Instant POS receipt',
        idempotencyKey: `${baseKey}_pay`,
        actorUid,
        actorName,
      });

      await onRefreshDataset();
      const refreshed = await repo.loadFullDataset();
      const savedInv = refreshed.salesDocs.find((d) => d.id === invRes.docId) ?? {
        ...invoiceDraft,
        docNumber: invRes.docNumber,
        status: 'posted' as const,
        paidPaise: totals.grandTotalPaise,
        balancePaise: 0,
      };
      setLastReceipt(savedInv);
      setCart([]);
      posIdemKeyRef.current = '';
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to complete counter sale.');
    } finally {
      submitLockRef.current = false;
      setSubmitting(false);
    }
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

          {matchingItems.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface p-8 text-center text-xs text-ink-muted">
              No active items found. Add items in Inventory or import them via Excel/CSV.
            </div>
          ) : (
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
          )}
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
              disabled={cart.length === 0 || submitting || postingDisabled}
              onClick={handleCheckout}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-brand py-2.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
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
