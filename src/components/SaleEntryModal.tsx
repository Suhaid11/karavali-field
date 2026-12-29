import { useState } from 'react';
import { AlertTriangle, IndianRupee, Loader2, X } from 'lucide-react';
import type { SaleEntry, SaleEntryDraft, UserRole, VisitRecord } from '../types';
import type { Translations } from '../i18n/translations';
import {
  computeSaleBalance,
  formatINR,
  sanitizeSaleDraft,
  validateSaleDraft,
  type SaleValidationErrors,
} from '../utils/sales';

interface SaleEntryModalProps {
  t: Translations;
  role: UserRole;
  visit: VisitRecord;
  existingSale: SaleEntry | null;
  onClose: () => void;
  onSave: (draft: SaleEntryDraft & { balanceAmount: number }) => Promise<void>;
}

function parseNonNegInput(raw: string): number {
  if (raw.trim() === '') return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? n : NaN;
}

export function SaleEntryModal({
  t,
  role,
  visit,
  existingSale,
  onClose,
  onSave,
}: SaleEntryModalProps) {
  const [product, setProduct] = useState(existingSale?.product || '');
  const [quantityStr, setQuantityStr] = useState(
    existingSale ? String(existingSale.quantity) : '1',
  );
  const [saleStr, setSaleStr] = useState(existingSale ? String(existingSale.saleAmount) : '');
  const [cashStr, setCashStr] = useState(existingSale ? String(existingSale.cashAmount) : '0');
  const [upiStr, setUpiStr] = useState(existingSale ? String(existingSale.upiAmount) : '0');
  const [remark, setRemark] = useState(existingSale?.remark || '');
  const [extraRemark, setExtraRemark] = useState(existingSale?.extraRemark || '');
  const [errors, setErrors] = useState<SaleValidationErrors>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const saleNum = parseNonNegInput(saleStr);
  const cashNum = parseNonNegInput(cashStr);
  const upiNum = parseNonNegInput(upiStr);
  const liveBalance =
    Number.isFinite(saleNum) && Number.isFinite(cashNum) && Number.isFinite(upiNum)
      ? computeSaleBalance(saleNum, cashNum, upiNum)
      : 0;
  const liveOverpaid = liveBalance < 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawDraft: SaleEntryDraft = {
      product,
      quantity: parseNonNegInput(quantityStr),
      saleAmount: saleNum,
      cashAmount: cashNum,
      upiAmount: upiNum,
      remark,
      extraRemark,
    };
    const nextErrors = validateSaleDraft(rawDraft);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const clean = sanitizeSaleDraft(rawDraft);
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(clean);
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Failed to save sale entry.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[1150] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sale-entry-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h2 id="sale-entry-title" className="text-lg font-bold text-ink flex items-center gap-2">
              <IndianRupee className="h-5 w-5 text-brand shrink-0" />
              <span>{existingSale ? t.editSale : t.addSale}</span>
            </h2>
            <p className="text-xs text-ink-muted truncate mt-0.5">
              {visit.shopName} · {visit.routeDate}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.close}
            className="min-h-[44px] min-w-[44px] -mr-2 rounded-xl flex items-center justify-center text-ink-muted hover:bg-surface-muted hover:text-ink transition-colors"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <div className="rounded-xl bg-brand-soft/60 border border-brand/20 px-3.5 py-2.5 text-xs text-ink-muted">
              {role === 'admin' ? t.adminOnlyPastSale : t.sameDayEditNote}
            </div>

            <div>
              <label htmlFor="sale-product" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.productLabel} *
              </label>
              <input
                id="sale-product"
                type="text"
                required
                value={product}
                onChange={(e) => {
                  setProduct(e.target.value);
                  setErrors((p) => ({ ...p, product: undefined }));
                }}
                placeholder={t.productPlaceholder}
                maxLength={120}
                className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
              />
              {errors.product && <p className="mt-1 text-xs text-danger">{t.errProductRequired}</p>}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sale-qty" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.quantityLabel} *
                </label>
                <input
                  id="sale-qty"
                  type="number"
                  min={0}
                  step="any"
                  inputMode="decimal"
                  required
                  value={quantityStr}
                  onChange={(e) => {
                    setQuantityStr(e.target.value);
                    setErrors((p) => ({ ...p, quantity: undefined }));
                  }}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.quantity && <p className="mt-1 text-xs text-danger">{t.errNegativeOrInvalid}</p>}
              </div>

              <div>
                <label htmlFor="sale-amount" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.saleAmountLabel} *
                </label>
                <input
                  id="sale-amount"
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  required
                  value={saleStr}
                  onChange={(e) => {
                    setSaleStr(e.target.value);
                    setErrors((p) => ({ ...p, saleAmount: undefined, overpayment: undefined }));
                  }}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.saleAmount && <p className="mt-1 text-xs text-danger">{t.errNegativeOrInvalid}</p>}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="sale-cash" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.cashLabel}
                </label>
                <input
                  id="sale-cash"
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={cashStr}
                  onChange={(e) => {
                    setCashStr(e.target.value);
                    setErrors((p) => ({ ...p, cashAmount: undefined, overpayment: undefined }));
                  }}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.cashAmount && <p className="mt-1 text-xs text-danger">{t.errNegativeOrInvalid}</p>}
              </div>

              <div>
                <label htmlFor="sale-upi" className="block text-xs font-semibold text-ink-muted mb-1">
                  {t.upiLabel}
                </label>
                <input
                  id="sale-upi"
                  type="number"
                  min={0}
                  step="0.01"
                  inputMode="decimal"
                  value={upiStr}
                  onChange={(e) => {
                    setUpiStr(e.target.value);
                    setErrors((p) => ({ ...p, upiAmount: undefined, overpayment: undefined }));
                  }}
                  className="h-11 w-full rounded-xl border border-line bg-surface px-3.5 text-sm font-mono tabular-nums text-ink focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
                {errors.upiAmount && <p className="mt-1 text-xs text-danger">{t.errNegativeOrInvalid}</p>}
              </div>
            </div>

            {/* Live balance readout */}
            <div
              className={`rounded-xl px-4 py-3 border flex items-center justify-between ${
                liveOverpaid
                  ? 'bg-danger-soft border-danger/40 text-danger'
                  : 'bg-canvas border-line text-ink'
              }`}
              data-testid="sale-balance-readout"
            >
              <span className="text-xs font-bold uppercase tracking-wide">{t.balanceLabel}</span>
              <span className="text-xl font-bold tabular-nums">{formatINR(liveBalance)}</span>
            </div>

            {(liveOverpaid || errors.overpayment) && (
              <div
                className="rounded-xl bg-danger-soft text-danger px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2"
                role="alert"
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{t.errOverpayment}</span>
              </div>
            )}

            <div>
              <label htmlFor="sale-remark" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.remarkLabel}
              </label>
              <textarea
                id="sale-remark"
                rows={2}
                value={remark}
                onChange={(e) => setRemark(e.target.value)}
                placeholder={t.remarkPlaceholder}
                maxLength={500}
                className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand resize-none"
              />
            </div>

            <div>
              <label htmlFor="sale-extra-remark" className="block text-xs font-semibold text-ink-muted mb-1">
                {t.extraRemarkLabel}
              </label>
              <textarea
                id="sale-extra-remark"
                rows={2}
                value={extraRemark}
                onChange={(e) => setExtraRemark(e.target.value)}
                placeholder={t.extraRemarkPlaceholder}
                maxLength={500}
                className="w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand resize-none"
              />
            </div>

            {saveError && (
              <div className="rounded-xl bg-danger-soft text-danger px-3.5 py-2.5 text-xs font-medium" role="alert">
                {saveError}
              </div>
            )}
          </div>

          <div className="px-5 py-3 border-t border-line bg-surface flex flex-col-reverse sm:flex-row gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="h-12 w-full sm:w-32 shrink-0 rounded-xl border border-line bg-surface text-ink text-sm font-semibold hover:bg-surface-muted transition-colors"
            >
              {t.cancel}
            </button>
            <button
              type="submit"
              disabled={saving || liveOverpaid}
              className="h-12 w-full sm:flex-1 shrink-0 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{t.saveSale}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
