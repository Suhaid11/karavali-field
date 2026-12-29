import { Printer, X } from 'lucide-react';
import type { SalesDocument } from '../../businessTypes';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import { amountInWordsINR, formatPaiseINR } from '../../utils/billing';

interface InvoicePrintModalProps {
  doc: SalesDocument;
  bt: BusinessStrings;
  onClose: () => void;
}

export function InvoicePrintModal({ doc, bt, onClose }: InvoicePrintModalProps) {
  const isIntra = doc.taxDirection === 'intra_state';
  const heading =
    doc.docType === 'quotation'
      ? 'QUOTATION / ESTIMATE'
      : doc.docType === 'sales_order'
        ? 'SALES ORDER'
        : doc.docType === 'delivery_challan'
          ? 'DELIVERY CHALLAN'
          : doc.docType === 'credit_note'
            ? 'CREDIT NOTE'
            : bt.taxInvoiceHeading;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 print:static print:bg-white print:p-0">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-surface shadow-xl print:max-h-none print:max-w-none print:rounded-none print:shadow-none">
        {/* Non-print toolbar */}
        <div className="flex items-center justify-between border-b border-line px-4 py-3 print:hidden">
          <span className="text-sm font-semibold text-ink">{doc.docNumber || bt.draftOfflineLabel}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover"
            >
              <Printer className="h-3.5 w-3.5" />
              {bt.printInvoice}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={bt.close}
              className="rounded-lg border border-line p-1.5 text-ink-muted hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Printable CBIC Rule 46 Body */}
        <div className="p-6 text-xs text-ink space-y-4">
          <div className="flex items-start justify-between border-b border-line pb-4">
            <div>
              <h2 className="text-lg font-bold text-ink">{doc.sellerSnapshot.legalName}</h2>
              <p className="mt-0.5 text-ink-muted">{doc.sellerSnapshot.addressLine1}</p>
              <p className="text-ink-muted">
                {doc.sellerSnapshot.city} — {doc.sellerSnapshot.pinCode} ({doc.sellerSnapshot.stateName} · {doc.sellerSnapshot.stateCode})
              </p>
              <p className="mt-1 tabular-nums">
                {doc.sellerSnapshot.gstin ? `GSTIN: ${doc.sellerSnapshot.gstin}` : 'Unregistered'}
                {doc.sellerSnapshot.phone ? ` · Ph: ${doc.sellerSnapshot.phone}` : ''}
              </p>
            </div>
            <div className="text-right">
              <p className="text-sm font-bold tracking-wide text-brand-dark">{heading}</p>
              <p className="mt-1 font-mono text-xs font-semibold tabular-nums">
                {doc.docNumber || bt.draftOfflineLabel}
              </p>
              <p className="mt-0.5 text-ink-muted tabular-nums">
                {bt.date}: {doc.docDate} · FY {doc.financialYear}
              </p>
              {doc.dueDate && (
                <p className="text-ink-muted tabular-nums">{bt.dueDate}: {doc.dueDate}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 border-b border-line pb-3">
            <div>
              <p className="font-semibold text-ink-muted uppercase tracking-wider text-[10px]">Bill To</p>
              <p className="mt-0.5 text-sm font-semibold">{doc.partySnapshot.name}</p>
              <p className="text-ink-muted">{doc.partySnapshot.billingAddress}</p>
              <p className="text-ink-muted">
                {doc.partySnapshot.city} {doc.partySnapshot.pinCode} ({doc.partySnapshot.stateName} · {doc.partySnapshot.stateCode})
              </p>
              <p className="mt-0.5 tabular-nums">
                {doc.partySnapshot.gstin ? `GSTIN: ${doc.partySnapshot.gstin}` : 'Unregistered'}
                {doc.partySnapshot.phone ? ` · ${doc.partySnapshot.phone}` : ''}
              </p>
            </div>
            <div className="text-right">
              <p className="font-semibold text-ink-muted uppercase tracking-wider text-[10px]">{bt.placeOfSupply}</p>
              <p className="mt-0.5 font-medium">{doc.placeOfSupplyName} ({doc.placeOfSupplyCode})</p>
              <p className="mt-1 text-ink-muted">
                {doc.taxDirection === 'intra_state'
                  ? bt.intraState
                  : doc.taxDirection === 'inter_state'
                    ? bt.interState
                    : bt.exempt}
              </p>
              {doc.linkedVisitId && (
                <p className="mt-1 text-[11px] text-ink-muted">Ref Visit: {doc.linkedVisitId}</p>
              )}
            </div>
          </div>

          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-y border-ink/20 bg-surface-muted text-[11px]">
                <th className="py-2 px-1.5 font-semibold">#</th>
                <th className="py-2 px-1.5 font-semibold">{bt.item}</th>
                <th className="py-2 px-1.5 font-semibold">{bt.hsnSac}</th>
                <th className="py-2 px-1.5 font-semibold text-right">{bt.qty}</th>
                <th className="py-2 px-1.5 font-semibold text-right">{bt.rate}</th>
                <th className="py-2 px-1.5 font-semibold text-right">{bt.taxable}</th>
                {isIntra ? (
                  <>
                    <th className="py-2 px-1.5 font-semibold text-right">CGST</th>
                    <th className="py-2 px-1.5 font-semibold text-right">SGST</th>
                  </>
                ) : (
                  <th className="py-2 px-1.5 font-semibold text-right">IGST</th>
                )}
                <th className="py-2 px-1.5 font-semibold text-right">{bt.total}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {doc.lines.map((l, idx) => (
                <tr key={l.lineId}>
                  <td className="py-2 px-1.5">{idx + 1}</td>
                  <td className="py-2 px-1.5">
                    <div className="font-medium">{l.name}</div>
                    {l.discountPct > 0 && (
                      <div className="text-[10px] text-ink-muted">Disc: {l.discountPct}%</div>
                    )}
                  </td>
                  <td className="py-2 px-1.5">{l.hsnSac}</td>
                  <td className="py-2 px-1.5 text-right">{l.qty} {l.unit}</td>
                  <td className="py-2 px-1.5 text-right">{formatPaiseINR(l.unitPricePaise)}</td>
                  <td className="py-2 px-1.5 text-right">{formatPaiseINR(l.taxablePaise)}</td>
                  {isIntra ? (
                    <>
                      <td className="py-2 px-1.5 text-right">{formatPaiseINR(l.cgstPaise)}</td>
                      <td className="py-2 px-1.5 text-right">{formatPaiseINR(l.sgstPaise)}</td>
                    </>
                  ) : (
                    <td className="py-2 px-1.5 text-right">{formatPaiseINR(l.igstPaise)}</td>
                  )}
                  <td className="py-2 px-1.5 text-right font-medium">{formatPaiseINR(l.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-line pt-3">
            <div className="space-y-2">
              <div>
                <p className="text-[10px] uppercase text-ink-muted font-semibold">{bt.amountInWords}</p>
                <p className="font-medium">{amountInWordsINR(doc.grandTotalPaise)}</p>
              </div>
              {doc.sellerSnapshot.bankDetails && (
                <div>
                  <p className="text-[10px] uppercase text-ink-muted font-semibold">{bt.bankDetailsLabel}</p>
                  <p className="text-ink-muted">{doc.sellerSnapshot.bankDetails}</p>
                  {doc.sellerSnapshot.upiId && (
                    <p className="text-ink-muted">UPI: {doc.sellerSnapshot.upiId}</p>
                  )}
                </div>
              )}
              {doc.sellerSnapshot.invoiceTerms && (
                <div>
                  <p className="text-[10px] uppercase text-ink-muted font-semibold">{bt.termsLabel}</p>
                  <p className="whitespace-pre-line text-[11px] text-ink-muted">{doc.sellerSnapshot.invoiceTerms}</p>
                </div>
              )}
            </div>

            <div className="space-y-1 tabular-nums sm:text-right">
              <div className="flex justify-between sm:justify-end sm:gap-8">
                <span className="text-ink-muted">{bt.taxable}</span>
                <span>{formatPaiseINR(doc.taxableTotalPaise)}</span>
              </div>
              {isIntra ? (
                <>
                  <div className="flex justify-between sm:justify-end sm:gap-8">
                    <span className="text-ink-muted">CGST</span>
                    <span>{formatPaiseINR(doc.cgstTotalPaise)}</span>
                  </div>
                  <div className="flex justify-between sm:justify-end sm:gap-8">
                    <span className="text-ink-muted">SGST</span>
                    <span>{formatPaiseINR(doc.sgstTotalPaise)}</span>
                  </div>
                </>
              ) : (
                <div className="flex justify-between sm:justify-end sm:gap-8">
                  <span className="text-ink-muted">IGST</span>
                  <span>{formatPaiseINR(doc.igstTotalPaise)}</span>
                </div>
              )}
              {doc.roundOffPaise !== 0 && (
                <div className="flex justify-between sm:justify-end sm:gap-8">
                  <span className="text-ink-muted">{bt.roundOff}</span>
                  <span>{formatPaiseINR(doc.roundOffPaise)}</span>
                </div>
              )}
              <div className="flex justify-between sm:justify-end sm:gap-8 border-t border-ink/20 pt-2 text-sm font-bold">
                <span>{bt.grandTotal}</span>
                <span>{formatPaiseINR(doc.grandTotalPaise)}</span>
              </div>
              <div className="flex justify-between sm:justify-end sm:gap-8 text-ok">
                <span>{bt.paid}</span>
                <span>{formatPaiseINR(doc.paidPaise)}</span>
              </div>
              <div className="flex justify-between sm:justify-end sm:gap-8 font-semibold text-warn">
                <span>{bt.balance}</span>
                <span>{formatPaiseINR(doc.balancePaise)}</span>
              </div>
            </div>
          </div>

          <div className="flex items-end justify-between border-t border-line pt-6 text-[11px] text-ink-muted">
            <p>{doc.sellerSnapshot.invoiceFooter}</p>
            <div className="text-right">
              <p className="font-semibold text-ink">For {doc.sellerSnapshot.legalName}</p>
              <p className="mt-6">Authorised Signatory</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
