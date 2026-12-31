import { useEffect, useState } from 'react';
import { INDIAN_STATES, type BusinessSettings } from '../../businessTypes';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import type { BusinessStrings } from '../../i18n/businessTranslations';
import { getIndianFinancialYear, isValidGstinFormat, resolveStateName } from '../../utils/billing';
import { getIndiaDateString } from '../../utils/routes';
import type { BusinessEnvInfo } from '../../utils/businessEnv';
import { runBusinessMigrationDryRun, type MigrationDryRunReport } from '../../utils/businessMigration';
import { countSyntheticRecords } from '../../utils/sampleDataCleanup';

interface BusinessSettingsViewProps {
  dataset: BusinessDataset;
  envInfo: BusinessEnvInfo | null;
  bt: BusinessStrings;
  onUpdateDataset: (next: BusinessDataset) => void;
  onSafeCleanup?: () => Promise<void>;
}

export function BusinessSettingsView({
  dataset,
  envInfo,
  bt,
  onUpdateDataset,
  onSafeCleanup,
}: BusinessSettingsViewProps) {
  const [form, setForm] = useState<BusinessSettings>(dataset.settings);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [dryRun, setDryRun] = useState<MigrationDryRunReport | null>(null);

  useEffect(() => {
    setForm(dataset.settings);
    setDryRun(null);
  }, [dataset.settings]);

  const handleRunDryRun = () => {
    setDryRun(runBusinessMigrationDryRun(dataset, { targetEnv: 'dry_run' }));
  };

  const handleDownloadManifest = () => {
    if (!dryRun) return;
    const blob = new Blob([JSON.stringify(dryRun.manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${dryRun.manifest.manifestId}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = () => {
    setMsg('');
    setErr('');
    if (form.gstRegistered && form.gstin.trim() && !isValidGstinFormat(form.gstin)) {
      setErr('Invalid GSTIN format.');
      return;
    }
    const updated: BusinessSettings = {
      ...form,
      gstin: form.gstin.trim().toUpperCase(),
      stateName: resolveStateName(form.stateCode),
      updatedAtMs: Date.now(),
    };
    onUpdateDataset({ ...dataset, settings: updated });
    setMsg(bt.settingsSaved);
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div>
        <h2 className="text-base font-bold text-ink">{bt.settingsTitle}</h2>
        <p className="text-xs text-ink-muted">{bt.historicalSnapshotNote}</p>
      </div>

      {err && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">{err}</p>}
      {msg && <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">{msg}</p>}

      <div className="rounded-xl border border-line bg-surface p-5 space-y-3 text-xs">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.legalName}</label>
            <input
              value={form.legalName}
              onChange={(e) => setForm({ ...form, legalName: e.target.value })}
              className="mt-1 w-full rounded-lg border border-line px-3 py-2"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.gstin}</label>
            <input
              value={form.gstin}
              onChange={(e) => setForm({ ...form, gstin: e.target.value })}
              className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-mono uppercase"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.stateLabel}</label>
            <select
              value={form.stateCode}
              onChange={(e) => setForm({ ...form, stateCode: e.target.value })}
              className="mt-1 w-full rounded-lg border border-line bg-surface px-3 py-2"
            >
              {INDIAN_STATES.map((s) => (
                <option key={s.code} value={s.code}>{s.name} ({s.code})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.fyLabel}</label>
            <div className="mt-1 rounded-lg border border-line bg-surface-muted px-3 py-2 font-mono">
              FY {getIndianFinancialYear(getIndiaDateString(), form.fyStartMonth)}
            </div>
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.invoicePrefix}</label>
            <input
              value={form.invoicePrefix}
              onChange={(e) => setForm({ ...form, invoicePrefix: e.target.value })}
              maxLength={6}
              className="mt-1 w-full rounded-lg border border-line px-3 py-2 font-mono uppercase"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">{bt.upiIdLabel}</label>
            <input
              value={form.upiId}
              onChange={(e) => setForm({ ...form, upiId: e.target.value })}
              className="mt-1 w-full rounded-lg border border-line px-3 py-2"
            />
          </div>
          <div>
            <label className="text-[11px] font-medium text-ink-muted">Salesman Max Discount Limit (%)</label>
            <input
              type="number"
              min="0"
              max="100"
              value={form.maxSalesmanDiscountPct ?? 10}
              onChange={(e) =>
                setForm({
                  ...form,
                  maxSalesmanDiscountPct: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                })
              }
              className="mt-1 w-full rounded-lg border border-line px-3 py-2 tabular-nums"
            />
          </div>
        </div>

        <div>
          <label className="text-[11px] font-medium text-ink-muted">{bt.bankDetailsLabel}</label>
          <input
            value={form.bankDetails}
            onChange={(e) => setForm({ ...form, bankDetails: e.target.value })}
            className="mt-1 w-full rounded-lg border border-line px-3 py-2"
          />
        </div>
        <div>
          <label className="text-[11px] font-medium text-ink-muted">{bt.termsLabel}</label>
          <textarea
            rows={3}
            value={form.invoiceTerms}
            onChange={(e) => setForm({ ...form, invoiceTerms: e.target.value })}
            className="mt-1 w-full rounded-lg border border-line px-3 py-2"
          />
        </div>
        <div>
          <label className="text-[11px] font-medium text-ink-muted">{bt.footerLabel}</label>
          <input
            value={form.invoiceFooter}
            onChange={(e) => setForm({ ...form, invoiceFooter: e.target.value })}
            className="mt-1 w-full rounded-lg border border-line px-3 py-2"
          />
        </div>

        <div className="flex flex-wrap gap-5 pt-1">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.roundOffEnabled}
              onChange={(e) => setForm({ ...form, roundOffEnabled: e.target.checked })}
            />
            <span>{bt.roundOffEnabled}</span>
          </label>
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={form.allowNegativeStock}
              onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
            />
            <span>{bt.allowNegativeStock}</span>
          </label>
        </div>

        <div className="pt-2">
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-brand px-4 py-2 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            {bt.save}
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-line bg-surface p-5 space-y-3 text-xs">
        <div>
          <h3 className="text-sm font-bold text-ink">{bt.dataIntegrityTitle}</h3>
          <p className="mt-0.5 text-ink-muted">{bt.dataIntegrityDesc}</p>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-1.5 border-y border-line py-2.5 text-[11px]">
          <span className="text-ink-muted">
            Mode: <strong className="text-ink">{envInfo ? bt[envInfo.labelKey] : bt.envEmulator}</strong>
          </span>
          <span className="text-ink-muted">
            Project: <strong className="font-mono text-ink">{envInfo?.projectId ?? '—'}</strong>
          </span>
        </div>
        <p className="text-[11px] text-warn">{bt.liveWritesBlockedNote}</p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleRunDryRun}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            {bt.runDryRunBtn}
          </button>
          {dryRun && (
            <button
              type="button"
              onClick={handleDownloadManifest}
              className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              {bt.downloadManifestBtn}
            </button>
          )}
        </div>

        {dryRun && (
          <div className="space-y-2.5 pt-1">
            <p className={`rounded-lg px-3 py-2 text-xs font-medium ${dryRun.valid ? 'bg-ok-soft text-ok' : 'bg-danger-soft text-danger'}`}>
              {dryRun.valid ? bt.dryRunPassed : bt.dryRunFailed} ({bt.errorsLabel}: {dryRun.errorCount}, {bt.warningsLabel}: {dryRun.warningCount})
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 text-[11px]">
              <div className="rounded-lg border border-line bg-surface-muted px-3 py-2">
                <div className="text-ink-muted">{bt.trialBalanceLabel}</div>
                <div className={`font-semibold ${dryRun.trialBalanceBalanced ? 'text-ok' : 'text-danger'}`}>
                  {dryRun.trialBalanceBalanced ? bt.balancedLabel : bt.mismatchLabel}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted px-3 py-2">
                <div className="text-ink-muted">{bt.balanceSheetLabel}</div>
                <div className={`font-semibold ${dryRun.balanceSheetBalanced ? 'text-ok' : 'text-danger'}`}>
                  {dryRun.balanceSheetBalanced ? bt.balancedLabel : bt.mismatchLabel}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-surface-muted px-3 py-2">
                <div className="text-ink-muted">{bt.stockLedgerLabel}</div>
                <div className={`font-semibold ${dryRun.stockReconciled ? 'text-ok' : 'text-danger'}`}>
                  {dryRun.stockReconciled ? bt.balancedLabel : bt.mismatchLabel}
                </div>
              </div>
            </div>
            <div className="max-h-48 overflow-auto rounded-lg border border-line">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-surface-muted text-ink-muted">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Collection</th>
                    <th className="px-2.5 py-1.5 font-medium text-right">Records</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {dryRun.collections.map((c) => (
                    <tr key={c.collection}>
                      <td className="px-2.5 py-1 font-mono text-ink">{c.collection}</td>
                      <td className="px-2.5 py-1 text-right font-mono text-ink">{c.sourceCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
      {envInfo?.mode === 'preview' && onSafeCleanup && (
        <div className="rounded-xl border border-line bg-surface p-5 space-y-2.5 text-xs">
          <h3 className="text-sm font-bold text-ink">Safe Sample Data Cleanup (Local Preview)</h3>
          <p className="text-ink-muted">
            Detected synthetic sample records in local business dataset:{' '}
            <strong className="text-ink">
              {
                countSyntheticRecords(
                  { shops: [], routes: [], visits: [], sales: [], shopLogs: [], saleLogs: [] },
                  dataset,
                ).businessSynthetic
              }
            </strong>
            . Running cleanup exports a recovery snapshot and cleanup manifest JSON first, removes only verified synthetic IDs, and preserves all user-created records.
          </p>
          <button
            type="button"
            onClick={onSafeCleanup}
            className="rounded-lg border border-line bg-surface px-3 py-2 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            Export Snapshot & Clean Synthetic Records
          </button>
        </div>
      )}
    </div>
  );
}
