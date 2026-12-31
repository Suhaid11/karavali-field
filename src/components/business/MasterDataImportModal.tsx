import { useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessRepository } from '../../repositories/businessRepository';
import {
  autoMapColumns,
  downloadBlankTemplate,
  parseSpreadsheetBuffer,
  TEMPLATE_SPECS,
  validateAndPrepareImport,
  type DryRunImportResult,
  type ImportTemplateKind,
} from '../../utils/masterDataImport';
import { makeBizId } from '../../utils/businessStore';
import { getIndiaDateString } from '../../utils/routes';

interface MasterDataImportModalProps {
  initialKind?: ImportTemplateKind;
  dataset: BusinessDataset;
  repo: BusinessRepository;
  actorUid: string;
  actorName: string;
  postingDisabled?: boolean;
  onRefreshDataset: () => Promise<void>;
  onClose: () => void;
}

const TEMPLATE_KINDS: ImportTemplateKind[] = [
  'items',
  'customers',
  'suppliers',
  'parties',
  'opening_stock',
];

export function MasterDataImportModal({
  initialKind = 'items',
  dataset,
  repo,
  actorUid,
  actorName,
  postingDisabled = false,
  onRefreshDataset,
  onClose,
}: MasterDataImportModalProps) {
  const [kind, setKind] = useState<ImportTemplateKind>(initialKind);
  const [fileName, setFileName] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [dryRun, setDryRun] = useState<DryRunImportResult | null>(null);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [resultMsg, setResultMsg] = useState('');

  const spec = TEMPLATE_SPECS[kind];

  const handleKindChange = (nextKind: ImportTemplateKind) => {
    setKind(nextKind);
    setDryRun(null);
    setErrorMsg('');
    setResultMsg('');
    if (headers.length > 0) {
      setMapping(autoMapColumns(nextKind, headers));
    }
  };

  const handleFileChange = async (file: File | null) => {
    setErrorMsg('');
    setResultMsg('');
    setDryRun(null);
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg('File too large. Keep Excel/CSV uploads under 5 MB.');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      const parsed = parseSpreadsheetBuffer(buf);
      if (parsed.headers.length === 0) {
        setErrorMsg('No column headers detected in the uploaded spreadsheet.');
        return;
      }
      setFileName(file.name);
      setHeaders(parsed.headers);
      setRows(parsed.rows);
      setMapping(autoMapColumns(kind, parsed.headers));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to parse spreadsheet file.');
    }
  };

  const handleDryRun = () => {
    setErrorMsg('');
    setResultMsg('');
    if (rows.length === 0) {
      setErrorMsg('Upload a populated file with at least one data row first.');
      return;
    }
    const res = validateAndPrepareImport({
      kind,
      rows,
      columnMapping: mapping,
      existingParties: dataset.parties,
      existingItems: dataset.items,
      warehouses: dataset.warehouses,
      defaultDate: getIndiaDateString(),
    });
    setDryRun(res);
  };

  const canConfirm = useMemo(() => {
    if (!dryRun || dryRun.validCount === 0 || importing) return false;
    if (kind === 'opening_stock' && postingDisabled) return false;
    return true;
  }, [dryRun, importing, kind, postingDisabled]);

  const handleConfirmImport = async () => {
    if (!dryRun || !canConfirm) return;
    setImporting(true);
    setErrorMsg('');
    setResultMsg('');
    try {
      if (kind === 'customers' || kind === 'suppliers' || kind === 'parties') {
        for (const party of dryRun.partiesToCreate) {
          await repo.saveParty(party, actorUid);
        }
        await onRefreshDataset();
        setResultMsg(`Imported ${dryRun.partiesToCreate.length} ${spec.label.toLowerCase()} successfully.`);
      } else if (kind === 'items') {
        for (const item of dryRun.itemsToCreate) {
          await repo.saveItem(item, actorUid);
        }
        await onRefreshDataset();
        setResultMsg(`Imported ${dryRun.itemsToCreate.length} items successfully.`);
      } else if (kind === 'opening_stock') {
        let posted = 0;
        const failures: string[] = [];
        for (const entry of dryRun.openingStockEntries) {
          const item = dataset.items.find((i) => i.id === entry.itemId);
          const wh = dataset.warehouses.find((w) => w.id === entry.warehouseId);
          if (!item || !wh) continue;
          try {
            await repo.postOpeningStock({
              id: makeBizId('open'),
              item,
              warehouse: wh,
              qty: entry.qty,
              unitCostPaise: entry.unitCostPaise,
              movementDate: entry.movementDate,
              reason: entry.reason,
              idempotencyKey: `imp_open_${item.id}_${wh.id}_${entry.movementDate}`,
              actorUid,
              actorName,
            });
            posted += 1;
          } catch (err) {
            failures.push(
              `${entry.itemName} (${entry.warehouseName}): ${err instanceof Error ? err.message : 'failed'}`,
            );
          }
        }
        await onRefreshDataset();
        if (failures.length > 0) {
          setErrorMsg(`Posted ${posted} opening stock rows; ${failures.length} skipped: ${failures.slice(0, 3).join(' | ')}`);
        } else {
          setResultMsg(`Posted ${posted} opening stock entries atomically.`);
        }
      }
      setDryRun(null);
      setRows([]);
      setFileName('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3">
      <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-surface p-5 shadow-xl space-y-4 text-xs">
        <div className="flex items-center justify-between border-b border-line pb-3">
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-5 w-5 text-brand" />
            <div>
              <h3 className="text-sm font-bold text-ink">Master Data & Opening Stock Import</h3>
              <p className="text-[11px] text-ink-muted">
                Blank Excel/CSV templates (headers + instructions only, zero sample rows) with dry-run validation.
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-ink-muted hover:text-ink" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step 1: Select Template Type & Download Blank Template */}
        <div className="space-y-2 rounded-xl border border-line bg-surface-muted/40 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {TEMPLATE_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleKindChange(k)}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                    kind === k ? 'bg-brand text-white' : 'border border-line bg-surface text-ink-muted hover:text-ink'
                  }`}
                >
                  {TEMPLATE_SPECS[k].label}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => downloadBlankTemplate(kind, 'xlsx')}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5" />
                Blank .xlsx
              </button>
              <button
                type="button"
                onClick={() => downloadBlankTemplate(kind, 'csv')}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5" />
                Blank .csv
              </button>
            </div>
          </div>
          <p className="text-[11px] text-ink-muted">
            Required columns: <span className="font-medium text-ink">{spec.columns.filter((c) => c.required).map((c) => c.header).join(', ')}</span>
          </p>
        </div>

        {/* Step 2: Upload Excel/CSV */}
        <div className="space-y-2">
          <label className="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-line bg-surface-muted/30 p-5 text-center hover:border-brand">
            <Upload className="h-5 w-5 text-brand" />
            <span className="font-medium text-ink">
              {fileName ? `${fileName} (${rows.length} rows detected)` : 'Upload filled .xlsx or .csv file'}
            </span>
            <span className="text-[11px] text-ink-muted">Max 5 MB · No auto-import until you preview & confirm</span>
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
            />
          </label>
        </div>

        {/* Step 3: Column Mapping */}
        {headers.length > 0 && (
          <div className="space-y-2 rounded-xl border border-line p-3.5">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-ink">Column Mapping</h4>
              <button
                type="button"
                onClick={handleDryRun}
                className="rounded-lg bg-brand-dark px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
              >
                Run Dry-Run Validation
              </button>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {spec.columns.map((col) => (
                <label key={col.key} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-ink">
                    {col.header} {col.required ? '' : '(opt)'}
                  </span>
                  <select
                    value={mapping[col.key] ?? ''}
                    onChange={(e) => {
                      setMapping((prev) => ({ ...prev, [col.key]: e.target.value }));
                      setDryRun(null);
                    }}
                    className="w-44 rounded-lg border border-line bg-surface px-2 py-1 text-xs"
                  >
                    <option value="">— Skip —</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* Step 4: Dry-Run Validation Summary */}
        {dryRun && (
          <div className="space-y-2.5 rounded-xl border border-line p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                {dryRun.errorCount === 0 ? (
                  <CheckCircle2 className="h-4 w-4 text-ok" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-warn" />
                )}
                <span>
                  Dry-Run Complete: {dryRun.validCount} valid / {dryRun.totalRows} total rows · {dryRun.errorCount} errors
                </span>
              </div>
              {kind === 'opening_stock' && postingDisabled && (
                <span className="text-[11px] font-medium text-warn">
                  Emulator official posting is blocked pending Java 21+ verification.
                </span>
              )}
            </div>

            {dryRun.errors.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-danger/30 bg-danger-soft/50 p-2.5 text-[11px] text-danger space-y-1">
                {dryRun.errors.slice(0, 30).map((e, i) => (
                  <div key={`${e.rowNumber}_${e.field}_${i}`}>
                    Row {e.rowNumber} ({e.field}): {e.message}
                  </div>
                ))}
                {dryRun.errors.length > 30 && (
                  <div className="font-semibold">...and {dryRun.errors.length - 30} more errors.</div>
                )}
              </div>
            )}
          </div>
        )}

        {errorMsg && (
          <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
            {errorMsg}
          </div>
        )}
        {resultMsg && (
          <div className="rounded-lg border border-ok/30 bg-ok-soft px-3 py-2 text-xs text-ok">
            {resultMsg}
          </div>
        )}

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            Close
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirmImport}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-40"
          >
            {importing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Confirm Import ({dryRun?.validCount ?? 0} valid rows)
          </button>
        </div>
      </div>
    </div>
  );
}
