/**
 * Phase 5.5 Blank Master Data Excel/CSV Templates & Validated Bulk Importer.
 *
 * Uses the existing `xlsx` library (no new dependencies).
 * - Templates are 100% BLANK (headers + validation hints sheet ONLY — zero synthetic sample rows!).
 * - Supports Customers, Suppliers, Parties, Items, and Opening Stock.
 * - Enforces formula-injection neutralization, duplicate checks, GST/HSN validation,
 *   integer-paise conversion, and dry-run validation before explicit confirmation.
 */
import * as XLSX from 'xlsx';
import type {
  BusinessItem,
  GstClassification,
  Party,
  PartyType,
  Warehouse,
} from '../businessTypes';
import { isValidGstinFormat, resolveStateName, rupeesToPaise } from './billing';
import { makeBizId } from './businessStore';

export type ImportTemplateKind = 'customers' | 'suppliers' | 'parties' | 'items' | 'opening_stock';

export interface TemplateColumnSpec {
  key: string;
  header: string;
  required: boolean;
  hint: string;
}

export const TEMPLATE_SPECS: Record<ImportTemplateKind, { label: string; columns: TemplateColumnSpec[] }> = {
  customers: {
    label: 'Customers',
    columns: [
      { key: 'name', header: 'Name*', required: true, hint: 'Customer or shop name (required)' },
      { key: 'phone', header: 'Phone', required: false, hint: '10-digit mobile or landline' },
      { key: 'gstin', header: 'GSTIN', required: false, hint: '15-char GSTIN (optional)' },
      { key: 'stateCode', header: 'State Code', required: false, hint: '2-digit code, e.g. 29 for Karnataka' },
      { key: 'billingAddress', header: 'Address', required: false, hint: 'Billing street address' },
      { key: 'city', header: 'City', required: false, hint: 'City or town' },
      { key: 'pinCode', header: 'PIN Code', required: false, hint: '6-digit PIN code' },
      { key: 'creditDays', header: 'Credit Days', required: false, hint: 'Whole days >= 0 (default 0)' },
      { key: 'creditLimitRs', header: 'Credit Limit (INR)', required: false, hint: 'Rupees >= 0 (default 0)' },
      { key: 'notes', header: 'Remarks', required: false, hint: 'Optional notes' },
    ],
  },
  suppliers: {
    label: 'Suppliers',
    columns: [
      { key: 'name', header: 'Name*', required: true, hint: 'Supplier business name (required)' },
      { key: 'phone', header: 'Phone', required: false, hint: '10-digit phone' },
      { key: 'gstin', header: 'GSTIN', required: false, hint: '15-char GSTIN (optional)' },
      { key: 'stateCode', header: 'State Code', required: false, hint: '2-digit code, e.g. 29 for Karnataka' },
      { key: 'billingAddress', header: 'Address', required: false, hint: 'Supplier address' },
      { key: 'city', header: 'City', required: false, hint: 'City or town' },
      { key: 'pinCode', header: 'PIN Code', required: false, hint: '6-digit PIN code' },
      { key: 'creditDays', header: 'Credit Days', required: false, hint: 'Whole days >= 0 (default 0)' },
      { key: 'notes', header: 'Remarks', required: false, hint: 'Optional notes' },
    ],
  },
  parties: {
    label: 'Parties (Customers & Suppliers)',
    columns: [
      { key: 'name', header: 'Name*', required: true, hint: 'Party name (required)' },
      { key: 'type', header: 'Type*', required: true, hint: 'customer | supplier | both' },
      { key: 'phone', header: 'Phone', required: false, hint: '10-digit phone' },
      { key: 'gstin', header: 'GSTIN', required: false, hint: '15-char GSTIN (optional)' },
      { key: 'stateCode', header: 'State Code', required: false, hint: '2-digit code, e.g. 29' },
      { key: 'billingAddress', header: 'Address', required: false, hint: 'Address' },
      { key: 'city', header: 'City', required: false, hint: 'City' },
      { key: 'pinCode', header: 'PIN Code', required: false, hint: '6-digit PIN' },
      { key: 'creditDays', header: 'Credit Days', required: false, hint: 'Whole days >= 0' },
      { key: 'notes', header: 'Remarks', required: false, hint: 'Optional notes' },
    ],
  },
  items: {
    label: 'Items / Products',
    columns: [
      { key: 'name', header: 'Product Name*', required: true, hint: 'Item name (required)' },
      { key: 'unit', header: 'Unit*', required: true, hint: 'pcs, box, kg, ltr, pack, bag' },
      { key: 'sellingPriceRs', header: 'Selling Rate (INR)*', required: true, hint: 'Default selling price in rupees >= 0' },
      { key: 'gstClassification', header: 'GST Classification*', required: true, hint: 'taxable | exempt | nil_rated | non_gst' },
      { key: 'gstRatePct', header: 'GST Rate %*', required: true, hint: '0, 5, 12, 18, or 28' },
      { key: 'sku', header: 'SKU', required: false, hint: 'Unique SKU code (optional)' },
      { key: 'barcode', header: 'Barcode', required: false, hint: 'Unique barcode (optional)' },
      { key: 'purchaseCostRs', header: 'Purchase Cost (INR)', required: false, hint: 'Admin cost in rupees >= 0' },
      { key: 'hsnSac', header: 'HSN / SAC', required: false, hint: '4-8 digit HSN/SAC code' },
      { key: 'category', header: 'Category', required: false, hint: 'Product category' },
      { key: 'defaultDiscountPct', header: 'Default Discount %', required: false, hint: '0 to 100' },
      { key: 'minStock', header: 'Min Stock', required: false, hint: 'Reorder threshold >= 0' },
      { key: 'remarks', header: 'Remarks', required: false, hint: 'Optional remarks' },
    ],
  },
  opening_stock: {
    label: 'Opening Stock',
    columns: [
      { key: 'itemSkuOrName', header: 'Item SKU or Name*', required: true, hint: 'Must match an existing Item SKU or exact Name' },
      { key: 'warehouseCodeOrName', header: 'Warehouse Code or Name*', required: true, hint: 'Must match existing Warehouse (e.g. MAIN)' },
      { key: 'qty', header: 'Opening Qty*', required: true, hint: 'Positive number > 0' },
      { key: 'unitCostRs', header: 'Unit Cost (INR)*', required: true, hint: 'Unit valuation cost in rupees >= 0' },
      { key: 'asOfDate', header: 'Date (YYYY-MM-DD)', required: false, hint: 'Defaults to today (IST)' },
      { key: 'remarks', header: 'Remarks', required: false, hint: 'Optional opening stock note' },
    ],
  },
};

const VALID_GST_RATES = new Set([0, 3, 5, 12, 18, 28]);
const VALID_GST_CLASS = new Set<GstClassification>(['taxable', 'exempt', 'nil_rated', 'non_gst']);

function cleanCellString(val: unknown, maxLen = 160): string {
  const raw = String(val ?? '').trim();
  // Neutralize spreadsheet formula prefix characters on import as well
  const safe = raw.replace(/^[=+\-@]+/, '').trim();
  return safe.slice(0, maxLen);
}

/**
 * Generates a BLANK Excel workbook (headers + instructions sheet ONLY — zero sample data rows).
 */
export function buildBlankTemplateWorkbook(kind: ImportTemplateKind): XLSX.WorkBook {
  const spec = TEMPLATE_SPECS[kind];
  const wb = XLSX.utils.book_new();
  const dataWs = XLSX.utils.aoa_to_sheet([spec.columns.map((c) => c.header)]);
  XLSX.utils.book_append_sheet(wb, dataWs, 'Template');

  const hintsRows = [
    ['Column Header', 'Required', 'Format / Validation Rule'],
    ...spec.columns.map((c) => [c.header, c.required ? 'YES' : 'Optional', c.hint]),
  ];
  const hintsWs = XLSX.utils.aoa_to_sheet(hintsRows);
  XLSX.utils.book_append_sheet(wb, hintsWs, 'Instructions');
  return wb;
}

/**
 * Generates a BLANK CSV template string (header row ONLY — zero sample rows).
 */
export function buildBlankTemplateCsv(kind: ImportTemplateKind): string {
  const spec = TEMPLATE_SPECS[kind];
  return `${spec.columns.map((c) => `"${c.header.replace(/"/g, '""')}"`).join(',')}\n`;
}

export function downloadBlankTemplate(kind: ImportTemplateKind, format: 'xlsx' | 'csv'): void {
  if (format === 'xlsx') {
    const wb = buildBlankTemplateWorkbook(kind);
    XLSX.writeFile(wb, `karavali_field_blank_${kind}_template.xlsx`);
  } else {
    const csv = buildBlankTemplateCsv(kind);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `karavali_field_blank_${kind}_template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
}

export interface ParsedSheetTable {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseSpreadsheetBuffer(buffer: ArrayBuffer): ParsedSheetTable {
  const wb = XLSX.read(buffer, { type: 'array' });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return { headers: [], rows: [] };
  const ws = wb.Sheets[firstSheetName];
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  if (matrix.length === 0) return { headers: [], rows: [] };

  const headers = (matrix[0] || []).map((h) => String(h ?? '').trim()).filter(Boolean);
  const rows: Record<string, string>[] = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r] || [];
    const obj: Record<string, string> = {};
    let nonEmpty = false;
    headers.forEach((h, i) => {
      const val = String(line[i] ?? '').trim();
      if (val) nonEmpty = true;
      obj[h] = val;
    });
    if (nonEmpty) rows.push(obj);
  }
  return { headers, rows };
}

export function autoMapColumns(kind: ImportTemplateKind, headers: string[]): Record<string, string> {
  const spec = TEMPLATE_SPECS[kind];
  const mapping: Record<string, string> = {};
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

  for (const col of spec.columns) {
    const targetNorms = [norm(col.header), norm(col.key)];
    const found = headers.find((h) => targetNorms.includes(norm(h)));
    if (found) mapping[col.key] = found;
  }
  return mapping;
}

export interface ImportRowError {
  rowNumber: number;
  field: string;
  message: string;
}

export interface OpeningStockImportEntry {
  itemId: string;
  itemName: string;
  warehouseId: string;
  warehouseName: string;
  qty: number;
  unitCostPaise: number;
  movementDate: string;
  reason: string;
}

export interface DryRunImportResult {
  kind: ImportTemplateKind;
  totalRows: number;
  validCount: number;
  errorCount: number;
  errors: ImportRowError[];
  partiesToCreate: Party[];
  itemsToCreate: BusinessItem[];
  openingStockEntries: OpeningStockImportEntry[];
}

export function validateAndPrepareImport(params: {
  kind: ImportTemplateKind;
  rows: Record<string, string>[];
  columnMapping: Record<string, string>;
  existingParties: Party[];
  existingItems: BusinessItem[];
  warehouses: Warehouse[];
  defaultDate: string;
  nowMs?: number;
}): DryRunImportResult {
  const { kind, rows, columnMapping, existingParties, existingItems, warehouses, defaultDate } = params;
  const nowMs = params.nowMs ?? Date.now();
  const errors: ImportRowError[] = [];
  const partiesToCreate: Party[] = [];
  const itemsToCreate: BusinessItem[] = [];
  const openingStockEntries: OpeningStockImportEntry[] = [];

  const getVal = (row: Record<string, string>, key: string): string => {
    const header = columnMapping[key];
    return header ? String(row[header] ?? '').trim() : '';
  };

  if (kind === 'customers' || kind === 'suppliers' || kind === 'parties') {
    const seenNamePhone = new Set(
      existingParties.map((p) => `${p.name.trim().toLowerCase()}::${p.phone.replace(/\D/g, '')}`),
    );
    rows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const name = cleanCellString(getVal(row, 'name'), 120);
      const phone = getVal(row, 'phone').replace(/[^0-9+\-\s]/g, '').trim().slice(0, 15);
      const gstin = getVal(row, 'gstin').toUpperCase().trim();
      const stateCode = getVal(row, 'stateCode').replace(/\D/g, '').slice(0, 2) || '29';
      const pinCode = getVal(row, 'pinCode').replace(/\D/g, '').slice(0, 6);
      const creditDays = Number(getVal(row, 'creditDays') || '0');
      const creditLimitRs = Number(getVal(row, 'creditLimitRs') || '0');

      let type: PartyType = kind === 'customers' ? 'customer' : kind === 'suppliers' ? 'supplier' : 'customer';
      if (kind === 'parties') {
        const rawType = getVal(row, 'type').toLowerCase();
        if (rawType === 'customer' || rawType === 'supplier' || rawType === 'both') {
          type = rawType;
        } else {
          errors.push({ rowNumber: rowNum, field: 'type', message: 'Type must be customer, supplier, or both.' });
          return;
        }
      }

      let rowHasErr = false;
      if (name.length < 2) {
        errors.push({ rowNumber: rowNum, field: 'name', message: 'Name is required (min 2 chars).' });
        rowHasErr = true;
      }
      if (gstin && !isValidGstinFormat(gstin)) {
        errors.push({ rowNumber: rowNum, field: 'gstin', message: `Invalid GSTIN format: ${gstin}` });
        rowHasErr = true;
      }
      if (!Number.isFinite(creditDays) || creditDays < 0) {
        errors.push({ rowNumber: rowNum, field: 'creditDays', message: 'Credit days must be >= 0.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(creditLimitRs) || creditLimitRs < 0) {
        errors.push({ rowNumber: rowNum, field: 'creditLimitRs', message: 'Credit limit must be >= 0.' });
        rowHasErr = true;
      }
      const dupKey = `${name.toLowerCase()}::${phone.replace(/\D/g, '')}`;
      if (seenNamePhone.has(dupKey)) {
        errors.push({ rowNumber: rowNum, field: 'name', message: `Duplicate party detected: ${name}` });
        rowHasErr = true;
      }
      if (rowHasErr) return;

      seenNamePhone.add(dupKey);
      partiesToCreate.push({
        id: makeBizId('party'),
        type,
        name,
        contactPerson: '',
        phone,
        email: '',
        gstin,
        billingAddress: cleanCellString(getVal(row, 'billingAddress'), 180),
        shippingAddress: '',
        city: cleanCellString(getVal(row, 'city'), 80),
        pinCode,
        stateCode,
        stateName: resolveStateName(stateCode),
        creditDays: Math.round(creditDays),
        creditLimitPaise: rupeesToPaise(creditLimitRs),
        openingBalancePaise: 0,
        openingBalanceSide: type === 'supplier' ? 'cr' : 'dr',
        notes: cleanCellString(getVal(row, 'notes'), 300),
        active: true,
        createdAtMs: nowMs + idx,
        updatedAtMs: nowMs + idx,
      });
    });
  } else if (kind === 'items') {
    const seenNames = new Set(existingItems.map((i) => i.name.trim().toLowerCase()));
    const seenSkus = new Set(existingItems.map((i) => i.sku.trim().toUpperCase()).filter(Boolean));
    const seenBarcodes = new Set(existingItems.map((i) => i.barcode.trim()).filter(Boolean));
    const defaultWhId = warehouses.find((w) => w.isDefault || w.kind === 'main')?.id || warehouses[0]?.id || 'wh_main';

    rows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const name = cleanCellString(getVal(row, 'name'), 120);
      const unit = cleanCellString(getVal(row, 'unit'), 24) || 'pcs';
      const sellRs = Number(getVal(row, 'sellingPriceRs'));
      const costRs = Number(getVal(row, 'purchaseCostRs') || '0');
      const rawClass = (getVal(row, 'gstClassification').toLowerCase() || 'taxable') as GstClassification;
      const gstRate = Number(getVal(row, 'gstRatePct') || '0');
      const sku = cleanCellString(getVal(row, 'sku'), 40).toUpperCase();
      const barcode = cleanCellString(getVal(row, 'barcode'), 48);
      const hsnSac = getVal(row, 'hsnSac').replace(/[^0-9]/g, '').slice(0, 8);
      const category = cleanCellString(getVal(row, 'category'), 60);
      const defaultDisc = Number(getVal(row, 'defaultDiscountPct') || '0');
      const minStock = Number(getVal(row, 'minStock') || '0');
      const remarks = cleanCellString(getVal(row, 'remarks'), 300);

      let rowHasErr = false;
      if (name.length < 2) {
        errors.push({ rowNumber: rowNum, field: 'name', message: 'Product name is required.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(sellRs) || sellRs < 0) {
        errors.push({ rowNumber: rowNum, field: 'sellingPriceRs', message: 'Selling rate must be a number >= 0.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(costRs) || costRs < 0) {
        errors.push({ rowNumber: rowNum, field: 'purchaseCostRs', message: 'Purchase cost must be >= 0.' });
        rowHasErr = true;
      }
      if (!VALID_GST_CLASS.has(rawClass)) {
        errors.push({ rowNumber: rowNum, field: 'gstClassification', message: 'Must be taxable, exempt, nil_rated, or non_gst.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(gstRate) || !VALID_GST_RATES.has(gstRate)) {
        errors.push({ rowNumber: rowNum, field: 'gstRatePct', message: 'GST rate must be 0, 3, 5, 12, 18, or 28.' });
        rowHasErr = true;
      }
      if (rawClass !== 'taxable' && gstRate !== 0) {
        errors.push({ rowNumber: rowNum, field: 'gstRatePct', message: 'Exempt/Nil/Non-GST items must have 0% GST rate.' });
        rowHasErr = true;
      }
      if (hsnSac && (hsnSac.length < 4 || hsnSac.length > 8)) {
        errors.push({ rowNumber: rowNum, field: 'hsnSac', message: 'HSN/SAC must be 4–8 digits if provided.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(defaultDisc) || defaultDisc < 0 || defaultDisc > 100) {
        errors.push({ rowNumber: rowNum, field: 'defaultDiscountPct', message: 'Default discount must be 0–100%.' });
        rowHasErr = true;
      }
      if (seenNames.has(name.toLowerCase())) {
        errors.push({ rowNumber: rowNum, field: 'name', message: `Duplicate item name: ${name}` });
        rowHasErr = true;
      }
      if (sku && seenSkus.has(sku)) {
        errors.push({ rowNumber: rowNum, field: 'sku', message: `Duplicate SKU: ${sku}` });
        rowHasErr = true;
      }
      if (barcode && seenBarcodes.has(barcode)) {
        errors.push({ rowNumber: rowNum, field: 'barcode', message: `Duplicate barcode: ${barcode}` });
        rowHasErr = true;
      }
      if (rowHasErr) return;

      seenNames.add(name.toLowerCase());
      if (sku) seenSkus.add(sku);
      if (barcode) seenBarcodes.add(barcode);

      itemsToCreate.push({
        id: makeBizId('item'),
        kind: 'product',
        name,
        sku: sku || `SKU-${String(existingItems.length + itemsToCreate.length + 1).padStart(4, '0')}`,
        barcode,
        unit,
        hsnSac,
        category,
        gstClassification: rawClass,
        gstRatePct: rawClass === 'taxable' ? gstRate : 0,
        sellingPricePaise: rupeesToPaise(sellRs),
        purchaseCostPaise: rupeesToPaise(costRs),
        defaultDiscountPct: defaultDisc,
        trackStock: true,
        minStock: Math.max(0, Number.isFinite(minStock) ? minStock : 0),
        defaultWarehouseId: defaultWhId,
        remarks,
        active: true,
        createdAtMs: nowMs + idx,
        updatedAtMs: nowMs + idx,
      });
    });
  } else if (kind === 'opening_stock') {
    const seenPairs = new Set<string>();
    rows.forEach((row, idx) => {
      const rowNum = idx + 2;
      const itemKey = getVal(row, 'itemSkuOrName').toLowerCase();
      const whKey = getVal(row, 'warehouseCodeOrName').toLowerCase();
      const qty = Number(getVal(row, 'qty'));
      const costRs = Number(getVal(row, 'unitCostRs'));
      const asOfDate = getVal(row, 'asOfDate') || defaultDate;
      const remarks = cleanCellString(getVal(row, 'remarks'), 240);

      const item = existingItems.find(
        (i) => i.sku.toLowerCase() === itemKey || i.name.toLowerCase() === itemKey,
      );
      const wh = warehouses.find(
        (w) => w.code.toLowerCase() === whKey || w.name.toLowerCase() === whKey || w.id.toLowerCase() === whKey,
      );

      let rowHasErr = false;
      if (!item) {
        errors.push({ rowNumber: rowNum, field: 'itemSkuOrName', message: `Item not found: ${getVal(row, 'itemSkuOrName')}` });
        rowHasErr = true;
      }
      if (!wh) {
        errors.push({ rowNumber: rowNum, field: 'warehouseCodeOrName', message: `Warehouse not found: ${getVal(row, 'warehouseCodeOrName')}` });
        rowHasErr = true;
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        errors.push({ rowNumber: rowNum, field: 'qty', message: 'Opening qty must be > 0.' });
        rowHasErr = true;
      }
      if (!Number.isFinite(costRs) || costRs < 0) {
        errors.push({ rowNumber: rowNum, field: 'unitCostRs', message: 'Unit cost must be >= 0.' });
        rowHasErr = true;
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(asOfDate)) {
        errors.push({ rowNumber: rowNum, field: 'asOfDate', message: 'Date must be YYYY-MM-DD.' });
        rowHasErr = true;
      }
      if (item && wh) {
        const pair = `${item.id}::${wh.id}`;
        if (seenPairs.has(pair)) {
          errors.push({ rowNumber: rowNum, field: 'itemSkuOrName', message: `Duplicate opening stock row for ${item.name} in ${wh.name}.` });
          rowHasErr = true;
        }
        seenPairs.add(pair);
      }
      if (rowHasErr || !item || !wh) return;

      openingStockEntries.push({
        itemId: item.id,
        itemName: item.name,
        warehouseId: wh.id,
        warehouseName: wh.name,
        qty,
        unitCostPaise: rupeesToPaise(costRs),
        movementDate: asOfDate,
        reason: remarks || 'Bulk opening stock import',
      });
    });
  }

  const validCount =
    partiesToCreate.length + itemsToCreate.length + openingStockEntries.length;

  return {
    kind,
    totalRows: rows.length,
    validCount,
    errorCount: errors.length,
    errors,
    partiesToCreate,
    itemsToCreate,
    openingStockEntries,
  };
}
