import { ArrowRight, History, Loader2, X } from 'lucide-react';
import type { FieldChangeEntry } from '../types';
import type { Translations } from '../i18n/translations';
import { formatIndiaDateLabel, formatIndiaTime, getIndiaDateString } from '../utils/routes';

export interface ChangeLogItem {
  id: string;
  title: string;
  changedByName: string;
  changedByRole: 'admin' | 'salesman';
  changedAtMs: number;
  changes: FieldChangeEntry[];
}

interface ChangeLogModalProps {
  t: Translations;
  heading: string;
  subtitle: string;
  items: ChangeLogItem[];
  loading?: boolean;
  onClose: () => void;
}

const FIELD_LABEL_MAP = (t: Translations): Record<string, string> => ({
  shopName: t.shopName,
  ownerName: t.ownerName,
  phone: t.phone,
  floorUnit: t.floorUnit,
  street: t.street,
  area: t.area,
  landmark: t.landmark,
  town: t.town,
  pinCode: t.pinCode,
  lat: 'Latitude',
  lng: 'Longitude',
  gpsAccuracyM: t.gpsAccuracyLabel,
  photo: t.photoSection,
  remarks: t.shopRemarksLabel,
  product: t.productLabel,
  quantity: t.quantityLabel,
  saleAmount: t.saleAmountLabel,
  cashAmount: t.cashLabel,
  upiAmount: t.upiLabel,
  balanceAmount: t.balanceLabel,
  remark: t.remarkLabel,
  extraRemark: t.extraRemarkLabel,
});

export function ChangeLogModal({
  t,
  heading,
  subtitle,
  items,
  loading = false,
  onClose,
}: ChangeLogModalProps) {
  const fieldLabels = FIELD_LABEL_MAP(t);

  return (
    <div
      className="fixed inset-0 z-[1150] bg-ink/50 flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="changelog-modal-title"
    >
      <div className="w-full sm:max-w-xl max-h-[90dvh] bg-surface rounded-t-3xl sm:rounded-2xl border border-line flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-line flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <h2 id="changelog-modal-title" className="text-lg font-bold text-ink flex items-center gap-2">
              <History className="h-5 w-5 text-brand shrink-0" />
              <span className="truncate">{heading}</span>
            </h2>
            <p className="text-xs text-ink-muted truncate mt-0.5">{subtitle}</p>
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

        <div className="flex-1 overflow-y-auto px-5 py-4">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-sm text-ink-muted">
              <Loader2 className="h-4 w-4 animate-spin text-brand" />
              <span>Loading...</span>
            </div>
          ) : items.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <History className="h-8 w-8 text-ink-muted/40 mx-auto" />
              <p className="text-sm text-ink-muted">{t.noChangesLogged}</p>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {items.map((item) => {
                const istDate = getIndiaDateString(item.changedAtMs);
                return (
                  <div key={item.id} className="py-3.5 first:pt-0 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-semibold text-ink">
                        {item.changedByName}{' '}
                        <span className="font-normal text-ink-muted">
                          ({item.changedByRole === 'admin' ? t.adminRole : t.salesmanRole})
                        </span>
                      </div>
                      <div className="text-ink-muted tabular-nums">
                        {formatIndiaDateLabel(istDate)} · {formatIndiaTime(item.changedAtMs)}
                      </div>
                    </div>

                    <div className="rounded-xl bg-canvas border border-line divide-y divide-line/80">
                      {item.changes.map((c, idx) => (
                        <div key={`${item.id}-${c.field}-${idx}`} className="px-3 py-2 text-xs space-y-1">
                          <div className="font-bold text-ink">{fieldLabels[c.field] || c.field}</div>
                          <div className="flex flex-wrap items-center gap-1.5 break-all">
                            <span className="text-ink-muted line-through">
                              {c.oldValue || '—'}
                            </span>
                            <ArrowRight className="h-3 w-3 text-brand shrink-0" />
                            <span className="font-semibold text-ink">
                              {c.newValue || '—'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t border-line shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-11 w-full rounded-xl border border-line bg-surface text-sm font-semibold text-ink hover:bg-surface-muted transition-colors"
          >
            {t.close}
          </button>
        </div>
      </div>
    </div>
  );
}
