import type {
  FieldChangeEntry,
  RoutePlan,
  SaleEntry,
  SaleEntryDraft,
  Shop,
  ShopDraft,
  UserRole,
  VisitRecord,
} from '../types';
import { formatIndiaTime, getIndiaDateString, isRouteScheduledOnDate } from './routes';

/**
 * Integer-safe paise helpers eliminate IEEE-754 half-cent drift (e.g. 1.005, 0.1 + 0.2)
 * without changing Firestore rupee number storage.
 */
export function toPaise(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const sign = value < 0 ? -1 : 1;
  return sign * Math.round((Math.abs(value) + Number.EPSILON) * 100);
}

export function fromPaise(paise: number): number {
  if (!Number.isFinite(paise)) return 0;
  return Math.round(paise) / 100;
}

export function roundCurrency(value: number): number {
  return fromPaise(toPaise(value));
}

export function roundQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

export function computeSaleBalance(saleAmount: number, cashAmount: number, upiAmount: number): number {
  return fromPaise(toPaise(saleAmount) - toPaise(cashAmount) - toPaise(upiAmount));
}

/**
 * Neutralizes spreadsheet formula injection when exporting untrusted strings to .xlsx / .csv.
 */
export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string | number {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export interface SaleValidationErrors {
  product?: 'required_product';
  quantity?: 'invalid_quantity';
  saleAmount?: 'invalid_amount';
  cashAmount?: 'invalid_amount';
  upiAmount?: 'invalid_amount';
  overpayment?: 'overpayment';
}

export function validateSaleDraft(draft: SaleEntryDraft): SaleValidationErrors {
  const errors: SaleValidationErrors = {};
  const product = draft.product.trim();
  const qty = Number(draft.quantity);
  const rawSale = Number(draft.saleAmount);
  const rawCash = Number(draft.cashAmount);
  const rawUpi = Number(draft.upiAmount);
  const salePaise = toPaise(rawSale);
  const cashPaise = toPaise(rawCash);
  const upiPaise = toPaise(rawUpi);

  if (product.length < 1 || product.length > 120) {
    errors.product = 'required_product';
  }
  if (!Number.isFinite(qty) || qty < 0 || qty > 1000000) {
    errors.quantity = 'invalid_quantity';
  }
  if (!Number.isFinite(rawSale) || salePaise < 0 || salePaise > 10000000 * 100) {
    errors.saleAmount = 'invalid_amount';
  }
  if (!Number.isFinite(rawCash) || cashPaise < 0 || cashPaise > 10000000 * 100) {
    errors.cashAmount = 'invalid_amount';
  }
  if (!Number.isFinite(rawUpi) || upiPaise < 0 || upiPaise > 10000000 * 100) {
    errors.upiAmount = 'invalid_amount';
  }
  if (!errors.saleAmount && !errors.cashAmount && !errors.upiAmount) {
    if (cashPaise + upiPaise > salePaise) {
      errors.overpayment = 'overpayment';
    }
  }
  return errors;
}

export function sanitizeSaleDraft(draft: SaleEntryDraft): SaleEntryDraft & { balanceAmount: number } {
  const saleAmount = roundCurrency(Number(draft.saleAmount));
  const cashAmount = roundCurrency(Number(draft.cashAmount));
  const upiAmount = roundCurrency(Number(draft.upiAmount));
  return {
    product: draft.product.trim().slice(0, 120),
    quantity: roundQuantity(Number(draft.quantity)),
    saleAmount,
    cashAmount,
    upiAmount,
    balanceAmount: computeSaleBalance(saleAmount, cashAmount, upiAmount),
    remark: draft.remark.trim().slice(0, 500),
    extraRemark: draft.extraRemark.trim().slice(0, 500),
  };
}

/**
 * Admin can edit any sale entry anytime.
 * Salesman can only edit their own entry on the same India calendar date (IST).
 */
export function canEditSaleEntry(
  role: UserRole,
  currentUid: string,
  visitSalesmanUid: string,
  routeDateIst: string,
  nowMs: number = Date.now(),
): boolean {
  if (role === 'admin') return true;
  if (currentUid !== visitSalesmanUid) return false;
  return routeDateIst === getIndiaDateString(nowMs);
}

const SHOP_DIFF_FIELDS: Array<{ key: keyof Shop; label: string }> = [
  { key: 'shopName', label: 'shopName' },
  { key: 'ownerName', label: 'ownerName' },
  { key: 'phone', label: 'phone' },
  { key: 'floorUnit', label: 'floorUnit' },
  { key: 'street', label: 'street' },
  { key: 'area', label: 'area' },
  { key: 'landmark', label: 'landmark' },
  { key: 'town', label: 'town' },
  { key: 'pinCode', label: 'pinCode' },
  { key: 'lat', label: 'lat' },
  { key: 'lng', label: 'lng' },
  { key: 'gpsAccuracyM', label: 'gpsAccuracyM' },
  { key: 'photoUrl', label: 'photo' },
  { key: 'remarks', label: 'remarks' },
];

export function diffShopChanges(
  previous: Shop,
  next: ShopDraft,
  photoChangedOverride?: boolean,
): FieldChangeEntry[] {
  const changes: FieldChangeEntry[] = [];
  for (const { key, label } of SHOP_DIFF_FIELDS) {
    if (key === 'photoUrl') {
      const prevPhoto = previous.photoUrl ? 'saved' : '';
      const nextPhoto = next.photoUrl ? 'saved' : '';
      if (photoChangedOverride || prevPhoto !== nextPhoto) {
        changes.push({
          field: label,
          oldValue: previous.photoUrl ? 'Photo present' : 'No photo',
          newValue: next.photoUrl ? (photoChangedOverride ? 'Photo updated' : 'Photo present') : 'Photo removed',
        });
      }
      continue;
    }

    const oldRaw = previous[key];
    const newRaw = next[key as keyof ShopDraft];
    if (key === 'lat' || key === 'lng') {
      const oldNum = typeof oldRaw === 'number' ? oldRaw.toFixed(6) : '';
      const newNum = typeof newRaw === 'number' ? newRaw.toFixed(6) : '';
      if (oldNum !== newNum) {
        changes.push({ field: label, oldValue: oldNum, newValue: newNum });
      }
      continue;
    }
    const oldVal = oldRaw === undefined || oldRaw === null ? '' : String(oldRaw).trim();
    const newVal = newRaw === undefined || newRaw === null ? '' : String(newRaw).trim();
    if (oldVal !== newVal) {
      changes.push({ field: label, oldValue: oldVal, newValue: newVal });
    }
  }
  return changes;
}

const SALE_DIFF_FIELDS: Array<keyof SaleEntryDraft | 'balanceAmount'> = [
  'product',
  'quantity',
  'saleAmount',
  'cashAmount',
  'upiAmount',
  'balanceAmount',
  'remark',
  'extraRemark',
];

export function diffSaleChanges(
  previous: SaleEntry | null,
  next: SaleEntryDraft & { balanceAmount: number },
): FieldChangeEntry[] {
  const changes: FieldChangeEntry[] = [];
  for (const field of SALE_DIFF_FIELDS) {
    const oldRaw = previous ? previous[field] : '';
    const newRaw = next[field];
    const oldVal = oldRaw === undefined || oldRaw === null ? '' : String(oldRaw).trim();
    const newVal = newRaw === undefined || newRaw === null ? '' : String(newRaw).trim();
    if (oldVal !== newVal) {
      changes.push({ field, oldValue: oldVal, newValue: newVal });
    }
  }
  return changes;
}

export interface SheetRow {
  visitId: string;
  routeId: string;
  routeDate: string;
  salesmanUid: string;
  salesmanName: string;
  routeName: string;
  shopId: string;
  shopName: string;
  area: string;
  checkInIst: string;
  checkOutIst: string;
  status: VisitRecord['status'];
  product: string;
  quantity: number | null;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  balanceAmount: number;
  remarks: string;
  flagged: boolean;
  flagText: string;
  mapLink: string;
  visit: VisitRecord;
  sale: SaleEntry | null;
}

export interface SheetTotals {
  rowCount: number;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  balanceAmount: number;
}

export function buildMapLink(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=17/${lat.toFixed(6)}/${lng.toFixed(6)}`;
}

export function buildSheetRows(
  visits: VisitRecord[],
  salesByVisitId: Record<string, SaleEntry | undefined>,
): SheetRow[] {
  const sorted = [...visits].sort((a, b) => {
    if (a.routeDate !== b.routeDate) return b.routeDate.localeCompare(a.routeDate);
    return (b.checkInAtMs ?? b.createdAtMs) - (a.checkInAtMs ?? a.createdAtMs);
  });

  return sorted.map((v) => {
    const sale = salesByVisitId[v.id] || null;
    const remarkParts = [
      v.skipReason ? `Skip: ${v.skipReason}` : '',
      v.noSaleReason ? `No sale: ${v.noSaleReason}` : '',
      v.remark || '',
      sale?.remark || '',
      sale?.extraRemark || '',
    ].filter((s) => s.trim().length > 0);

    return {
      visitId: v.id,
      routeId: v.routeId,
      routeDate: v.routeDate,
      salesmanUid: v.salesmanUid,
      salesmanName: v.salesmanName,
      routeName: v.routeName,
      shopId: v.shopId,
      shopName: v.shopName,
      area: v.shopArea,
      checkInIst: v.checkInAtMs ? formatIndiaTime(v.checkInAtMs) : '—',
      checkOutIst: v.checkOutAtMs ? formatIndiaTime(v.checkOutAtMs) : '—',
      status: v.status,
      product: sale?.product || '',
      quantity: sale ? sale.quantity : null,
      saleAmount: sale ? roundCurrency(sale.saleAmount) : 0,
      cashAmount: sale ? roundCurrency(sale.cashAmount) : 0,
      upiAmount: sale ? roundCurrency(sale.upiAmount) : 0,
      balanceAmount: sale ? roundCurrency(sale.balanceAmount) : 0,
      remarks: remarkParts.join(' | '),
      flagged: v.flagged,
      flagText: v.flagged ? (v.flagReasonText || 'Flagged') : '',
      mapLink: buildMapLink(v.shopLat, v.shopLng),
      visit: v,
      sale,
    };
  });
}

export function computeSheetTotals(rows: SheetRow[]): SheetTotals {
  let salePaise = 0;
  let cashPaise = 0;
  let upiPaise = 0;
  let balancePaise = 0;
  for (const r of rows) {
    salePaise += toPaise(r.saleAmount);
    cashPaise += toPaise(r.cashAmount);
    upiPaise += toPaise(r.upiAmount);
    balancePaise += toPaise(r.balanceAmount);
  }
  return {
    rowCount: rows.length,
    saleAmount: fromPaise(salePaise),
    cashAmount: fromPaise(cashPaise),
    upiAmount: fromPaise(upiPaise),
    balanceAmount: fromPaise(balancePaise),
  };
}

export interface SalesmanCloseoutRow {
  salesmanUid: string;
  salesmanName: string;
  visitCount: number;
  completedVisits: number;
  noSaleVisits: number;
  skippedVisits: number;
  openVisits: number;
  flaggedVisits: number;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  balanceAmount: number;
}

export interface DailyCloseoutDayRow {
  routeDate: string;
  visitCount: number;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  balanceAmount: number;
}

export interface DailyCloseoutReconciliation {
  outstandingSales: SheetRow[];
  unusualPayments: SheetRow[];
  incompleteVisits: SheetRow[];
  flaggedVisits: SheetRow[];
}

export interface DailyCloseoutSummary {
  totalSale: number;
  totalCash: number;
  totalUpi: number;
  totalBalance: number;
  completedVisits: number;
  noSaleVisits: number;
  skippedVisits: number;
  openVisits: number;
  flaggedVisits: number;
  assignedStops: number | null;
  completionPct: number | null;
  bySalesman: SalesmanCloseoutRow[];
  byDay: DailyCloseoutDayRow[];
  reconciliation: DailyCloseoutReconciliation;
}

function enumerateDatesBetween(fromDate: string, toDate: string): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate)) return [];
  const start = Date.parse(`${fromDate}T00:00:00Z`);
  const end = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return [];
  const out: string[] = [];
  const maxDays = 62;
  for (let ms = start, i = 0; ms <= end && i < maxDays; ms += 86_400_000, i++) {
    out.push(new Date(ms).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Builds an honest Admin Daily Operations / Sales Closeout summary solely from stored rows
 * and scheduled routes (never fabricates missing historical planned stops for unbounded ranges).
 */
export function buildDailyCloseoutSummary(
  rows: SheetRow[],
  options: {
    routes?: RoutePlan[];
    fromDate?: string;
    toDate?: string;
    salesmanFilter?: string;
    routeFilter?: string;
  } = {},
): DailyCloseoutSummary {
  const totals = computeSheetTotals(rows);
  let completedVisits = 0;
  let noSaleVisits = 0;
  let skippedVisits = 0;
  let openVisits = 0;
  let flaggedVisits = 0;

  const salesmanMap = new Map<
    string,
    {
      salesmanUid: string;
      salesmanName: string;
      visitCount: number;
      completedVisits: number;
      noSaleVisits: number;
      skippedVisits: number;
      openVisits: number;
      flaggedVisits: number;
      salePaise: number;
      cashPaise: number;
      upiPaise: number;
      balancePaise: number;
    }
  >();

  const dayMap = new Map<
    string,
    {
      routeDate: string;
      visitCount: number;
      salePaise: number;
      cashPaise: number;
      upiPaise: number;
      balancePaise: number;
    }
  >();

  const outstandingSales: SheetRow[] = [];
  const unusualPayments: SheetRow[] = [];
  const incompleteVisits: SheetRow[] = [];
  const flaggedList: SheetRow[] = [];

  for (const r of rows) {
    if (r.status === 'visited') completedVisits++;
    else if (r.status === 'no_sale') noSaleVisits++;
    else if (r.status === 'skipped') skippedVisits++;
    else if (r.status === 'open') openVisits++;
    if (r.flagged) {
      flaggedVisits++;
      flaggedList.push(r);
    }

    if (r.status === 'open') incompleteVisits.push(r);
    if (toPaise(r.balanceAmount) > 0) outstandingSales.push(r);

    if (r.sale) {
      const sP = toPaise(r.sale.saleAmount);
      const cP = toPaise(r.sale.cashAmount);
      const uP = toPaise(r.sale.upiAmount);
      const bP = toPaise(r.sale.balanceAmount);
      const mathMismatch = sP - cP - uP !== bP;
      const paymentWithoutSale = sP === 0 && (cP > 0 || uP > 0);
      const saleOnNoSaleVisit = r.status === 'no_sale' && sP > 0;
      const saleOnSkippedVisit = r.status === 'skipped' && sP > 0;
      if (mathMismatch || paymentWithoutSale || saleOnNoSaleVisit || saleOnSkippedVisit) {
        unusualPayments.push(r);
      }
    }

    const sKey = r.salesmanUid || r.salesmanName;
    let sAcc = salesmanMap.get(sKey);
    if (!sAcc) {
      sAcc = {
        salesmanUid: r.salesmanUid,
        salesmanName: r.salesmanName,
        visitCount: 0,
        completedVisits: 0,
        noSaleVisits: 0,
        skippedVisits: 0,
        openVisits: 0,
        flaggedVisits: 0,
        salePaise: 0,
        cashPaise: 0,
        upiPaise: 0,
        balancePaise: 0,
      };
      salesmanMap.set(sKey, sAcc);
    }
    sAcc.visitCount++;
    if (r.status === 'visited') sAcc.completedVisits++;
    else if (r.status === 'no_sale') sAcc.noSaleVisits++;
    else if (r.status === 'skipped') sAcc.skippedVisits++;
    else if (r.status === 'open') sAcc.openVisits++;
    if (r.flagged) sAcc.flaggedVisits++;
    sAcc.salePaise += toPaise(r.saleAmount);
    sAcc.cashPaise += toPaise(r.cashAmount);
    sAcc.upiPaise += toPaise(r.upiAmount);
    sAcc.balancePaise += toPaise(r.balanceAmount);

    let dAcc = dayMap.get(r.routeDate);
    if (!dAcc) {
      dAcc = {
        routeDate: r.routeDate,
        visitCount: 0,
        salePaise: 0,
        cashPaise: 0,
        upiPaise: 0,
        balancePaise: 0,
      };
      dayMap.set(r.routeDate, dAcc);
    }
    dAcc.visitCount++;
    dAcc.salePaise += toPaise(r.saleAmount);
    dAcc.cashPaise += toPaise(r.cashAmount);
    dAcc.upiPaise += toPaise(r.upiAmount);
    dAcc.balancePaise += toPaise(r.balanceAmount);
  }

  let assignedStops: number | null = null;
  let completionPct: number | null = null;
  if (options.routes && options.fromDate && options.toDate) {
    const dates = enumerateDatesBetween(options.fromDate, options.toDate);
    if (dates.length > 0) {
      let count = 0;
      for (const date of dates) {
        for (const route of options.routes) {
          if (options.salesmanFilter && options.salesmanFilter !== 'all' && route.salesmanUid !== options.salesmanFilter) {
            continue;
          }
          if (options.routeFilter && options.routeFilter !== 'all' && route.id !== options.routeFilter) {
            continue;
          }
          if (isRouteScheduledOnDate(route, date)) {
            count += route.shopIds.length;
          }
        }
      }
      assignedStops = count;
      if (count > 0) {
        completionPct = Math.min(100, Math.round(((completedVisits + noSaleVisits) / count) * 100));
      }
    }
  }

  const bySalesman: SalesmanCloseoutRow[] = Array.from(salesmanMap.values())
    .map((acc) => ({
      salesmanUid: acc.salesmanUid,
      salesmanName: acc.salesmanName,
      visitCount: acc.visitCount,
      completedVisits: acc.completedVisits,
      noSaleVisits: acc.noSaleVisits,
      skippedVisits: acc.skippedVisits,
      openVisits: acc.openVisits,
      flaggedVisits: acc.flaggedVisits,
      saleAmount: fromPaise(acc.salePaise),
      cashAmount: fromPaise(acc.cashPaise),
      upiAmount: fromPaise(acc.upiPaise),
      balanceAmount: fromPaise(acc.balancePaise),
    }))
    .sort((a, b) => b.saleAmount - a.saleAmount || a.salesmanName.localeCompare(b.salesmanName));

  const byDay: DailyCloseoutDayRow[] = Array.from(dayMap.values())
    .map((acc) => ({
      routeDate: acc.routeDate,
      visitCount: acc.visitCount,
      saleAmount: fromPaise(acc.salePaise),
      cashAmount: fromPaise(acc.cashPaise),
      upiAmount: fromPaise(acc.upiPaise),
      balanceAmount: fromPaise(acc.balancePaise),
    }))
    .sort((a, b) => b.routeDate.localeCompare(a.routeDate));

  return {
    totalSale: totals.saleAmount,
    totalCash: totals.cashAmount,
    totalUpi: totals.upiAmount,
    totalBalance: totals.balanceAmount,
    completedVisits,
    noSaleVisits,
    skippedVisits,
    openVisits,
    flaggedVisits,
    assignedStops,
    completionPct,
    bySalesman,
    byDay,
    reconciliation: {
      outstandingSales,
      unusualPayments,
      incompleteVisits,
      flaggedVisits: flaggedList,
    },
  };
}

export function formatINR(amount: number): string {
  const rounded = roundCurrency(amount);
  const isWhole = toPaise(rounded) % 100 === 0;
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: isWhole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}
