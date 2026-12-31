import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  BookOpen,
  Briefcase,
  CreditCard,
  FileSpreadsheet,
  Loader2,
  Package,
  Receipt,
  RefreshCw,
  Settings,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  AppUser,
  LanguageCode,
  RoutePlan,
  SaleEntry,
  Shop,
  VisitRecord,
} from '../../types';
import type { BusinessDataset } from '../../data/sampleBusinessData';
import { BUSINESS_TRANSLATIONS } from '../../i18n/businessTranslations';
import type { BusinessRepository } from '../../repositories/businessRepository';
import { createBusinessRepository } from '../../repositories/createBusinessRepository';
import {
  BusinessLoadError,
  type BusinessLoadErrorCode,
} from '../../repositories/firestoreBusinessRepository';
import { buildSheetRows } from '../../utils/sales';
import {
  readStoredBusinessEnvChoice,
  writeStoredBusinessEnvChoice,
  type BusinessEnvInfo,
} from '../../utils/businessEnv';
import { countSyntheticRecords, runSafeSampleDataCleanup } from '../../utils/sampleDataCleanup';
import type { ImportTemplateKind } from '../../utils/masterDataImport';
import { BusinessAnalyticsView } from './BusinessAnalyticsView';
import { SalesBillingView } from './SalesBillingView';
import { QuickPosView } from './QuickPosView';
import { PurchasesInventoryView, type InventorySubTab } from './PurchasesInventoryView';
import { PartiesView } from './PartiesView';
import { ExpensesPaymentsView } from './ExpensesPaymentsView';
import { AccountingGstView } from './AccountingGstView';
import { BusinessSettingsView } from './BusinessSettingsView';
import { MasterDataImportModal } from './MasterDataImportModal';

export type BusinessSection =
  | 'overview'
  | 'sales'
  | 'pos'
  | 'purchases'
  | 'parties'
  | 'inventory'
  | 'expenses'
  | 'payments'
  | 'accounting'
  | 'settings';

interface BusinessSuiteViewProps {
  lang: LanguageCode;
  shops: Shop[];
  routes: RoutePlan[];
  visits: VisitRecord[];
  saleEntries: SaleEntry[];
  users: AppUser[];
  actorUid: string;
  actorName: string;
  onDrillToSheet: () => void;
}

const EMULATOR_LOAD_TIMEOUT_MS = 4500;

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function downloadJsonFile(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function BusinessSuiteView({
  lang,
  shops,
  routes,
  visits,
  saleEntries,
  users,
  actorUid,
  actorName,
  onDrillToSheet,
}: BusinessSuiteViewProps) {
  const bt = BUSINESS_TRANSLATIONS[lang] ?? BUSINESS_TRANSLATIONS.en;
  const [section, setSection] = useState<BusinessSection>('overview');
  const [invInitialTab, setInvInitialTab] = useState<InventorySubTab>('items');
  const [envMode, setEnvMode] = useState<'preview' | 'emulator'>(() => readStoredBusinessEnvChoice());
  const [dataset, setDataset] = useState<BusinessDataset | null>(null);
  const [loadedScopeKey, setLoadedScopeKey] = useState<string>('');
  const [loading, setLoading] = useState<boolean>(true);
  const [saving, setSaving] = useState<boolean>(false);
  const [repoError, setRepoError] = useState<string | null>(null);
  const [repoErrorCode, setRepoErrorCode] = useState<BusinessLoadErrorCode | null>(null);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [importKind, setImportKind] = useState<ImportTemplateKind | null>(null);
  const savingRef = useRef<boolean>(false);

  const scopeKey = `${envMode}:${actorUid}`;

  const repoInit = useMemo<{ repo: BusinessRepository | null; initError: string | null }>(() => {
    try {
      return {
        repo: createBusinessRepository({ useEmulator: envMode === 'emulator' }),
        initError: null,
      };
    } catch (err) {
      return {
        repo: null,
        initError: err instanceof Error ? err.message : 'Unable to initialize business repository.',
      };
    }
  }, [envMode]);

  const envInfo: BusinessEnvInfo | null = repoInit.repo?.env ?? null;

  useEffect(() => {
    let cancelled = false;
    setDataset(null);
    setLoadedScopeKey('');
    setRepoError(repoInit.initError);
    setRepoErrorCode(repoInit.initError ? 'unknown' : null);

    if (!repoInit.repo) {
      setLoading(false);
      return;
    }

    setLoading(true);
    const loadPromise = repoInit.repo.loadFullDataset();
    const guarded =
      envMode === 'emulator'
        ? withTimeout(
            loadPromise,
            EMULATOR_LOAD_TIMEOUT_MS,
            `Firestore Emulator unreachable at ${repoInit.repo.env.emulatorHost ?? '127.0.0.1:8080'} (${repoInit.repo.env.projectId}). Start the local emulator or switch back to Preview data (local).`,
          )
        : loadPromise;

    guarded
      .then((loaded) => {
        if (cancelled) return;
        setDataset(loaded);
        setLoadedScopeKey(scopeKey);
        setRepoError(null);
        setRepoErrorCode(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setDataset(null);
        setLoadedScopeKey('');
        if (err instanceof BusinessLoadError) {
          setRepoErrorCode(err.code);
          setRepoError(err.message);
        } else {
          const msg = err instanceof Error ? err.message : 'Failed to load business dataset.';
          setRepoErrorCode(envMode === 'emulator' ? 'emulator_unavailable' : 'unknown');
          setRepoError(msg);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoInit, envMode, scopeKey, reloadNonce]);

  const handleEnvChange = (nextMode: 'preview' | 'emulator') => {
    if (nextMode === envMode || savingRef.current) return;
    writeStoredBusinessEnvChoice(nextMode);
    setEnvMode(nextMode);
  };

  const refreshDataset = useCallback(async () => {
    if (!repoInit.repo) return;
    const fresh = await repoInit.repo.loadFullDataset();
    setDataset(fresh);
    setLoadedScopeKey(scopeKey);
  }, [repoInit, scopeKey]);

  const handleUpdateDataset = async (next: BusinessDataset) => {
    if (!repoInit.repo || !dataset || loadedScopeKey !== scopeKey || savingRef.current) {
      return;
    }
    savingRef.current = true;
    setSaving(true);
    setRepoError(null);
    try {
      await repoInit.repo.commitDatasetChange(dataset, next, actorUid);
      setDataset(next);
    } catch (err) {
      setRepoError(
        err instanceof Error
          ? err.message
          : 'Failed to save business changes. No data was marked committed.',
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleSafeCleanup = async () => {
    if (!repoInit.repo || !dataset || envMode !== 'preview' || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setRepoError(null);
    setCleanupNotice(null);
    try {
      const result = runSafeSampleDataCleanup(
        { shops, routes, visits, sales: saleEntries, shopLogs: [], saleLogs: [] },
        dataset,
      );
      downloadJsonFile(`${result.manifest.manifestId}_recovery_snapshot.json`, result.snapshot);
      downloadJsonFile(`${result.manifest.manifestId}_cleanup_manifest.json`, result.manifest);
      await repoInit.repo.commitDatasetChange(dataset, result.cleanedBusiness, actorUid);
      setDataset(result.cleanedBusiness);
      setLoadedScopeKey(scopeKey);
      setCleanupNotice(
        `Removed ${result.manifest.totalRemovedSynthetic} verified synthetic record(s); preserved ${result.manifest.totalPreservedUserRecords} user record(s). Recovery snapshot & manifest exported.`,
      );
    } catch (err) {
      setRepoError(err instanceof Error ? err.message : 'Safe cleanup failed.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const syntheticCount = useMemo(
    () =>
      dataset
        ? countSyntheticRecords(
            { shops, routes, visits, sales: saleEntries, shopLogs: [], saleLogs: [] },
            dataset,
          ).businessSynthetic
        : 0,
    [dataset, shops, routes, visits, saleEntries],
  );

  const salesByVisitId = useMemo(() => {
    const map: Record<string, SaleEntry> = {};
    for (const s of saleEntries) {
      map[s.visitId] = s;
    }
    return map;
  }, [saleEntries]);

  const sheetRows = useMemo(
    () => buildSheetRows(visits, salesByVisitId),
    [visits, salesByVisitId],
  );

  const navItems: Array<{ id: BusinessSection; label: string; icon: typeof BarChart3 }> = [
    { id: 'overview', label: bt.navOverview, icon: BarChart3 },
    { id: 'sales', label: bt.navSales, icon: Receipt },
    { id: 'pos', label: bt.navPos, icon: ShoppingCart },
    { id: 'purchases', label: bt.navPurchases, icon: ShoppingBag },
    { id: 'parties', label: bt.navParties, icon: Users },
    { id: 'inventory', label: bt.navInventory, icon: Package },
    { id: 'expenses', label: bt.navExpenses, icon: Wallet },
    { id: 'payments', label: bt.navPayments, icon: CreditCard },
    { id: 'accounting', label: bt.navAccounting, icon: BookOpen },
    { id: 'settings', label: bt.navSettings, icon: Settings },
  ];

  const activeEnvLabel = envInfo ? bt[envInfo.labelKey] : bt.envEmulator;
  const isReadyDataset = !loading && dataset !== null && loadedScopeKey === scopeKey && repoInit.repo !== null;
  // Emulator official posting stays explicitly gated until Java 21+ Emulator verification passes
  const postingDisabled = envMode === 'emulator';

  return (
    <div className="mx-auto w-full max-w-[1440px] overflow-x-hidden px-3 py-4 pb-20 sm:px-6 lg:pb-6 space-y-4">
      {/* Header banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3 print:hidden">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Briefcase className="h-5 w-5 shrink-0 text-brand" />
            <h1 className="text-lg font-bold text-ink">{bt.businessTitle}</h1>
          </div>
          <p className="mt-0.5 text-xs text-ink-muted break-words">
            {bt.businessSubtitle} · <span className="font-semibold text-ink">{activeEnvLabel}</span>
            {envMode === 'preview' ? ` · Clean Local Workspace` : ` · ${bt.emulatorDraftOnlyNotice}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!isReadyDataset}
            onClick={() => setImportKind('items')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted disabled:opacity-40"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-brand" />
            Import Excel/CSV
          </button>
          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-muted">
            <span className="sr-only">{bt.envSelectorLabel}</span>
            <select
              aria-label={bt.envSelectorLabel}
              value={envMode}
              disabled={saving}
              onChange={(e) => handleEnvChange(e.target.value === 'emulator' ? 'emulator' : 'preview')}
              className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink focus:border-brand focus:outline-none disabled:opacity-60"
            >
              <option value="preview">{bt.envPreview}</option>
              <option value="emulator">{bt.envEmulator}</option>
            </select>
          </label>
          {saving && (
            <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {bt.savingData}
            </span>
          )}
          {envMode === 'preview' && syntheticCount > 0 && (
            <button
              type="button"
              disabled={saving || loading}
              onClick={handleSafeCleanup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-warn/40 bg-warn-soft px-2.5 py-1.5 text-xs font-medium text-warn whitespace-nowrap disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Clean {syntheticCount} Synthetic
            </button>
          )}
        </div>
      </div>

      {/* Admin Quick-Action Operations Bar */}
      {isReadyDataset && (
        <div className="flex flex-wrap items-center gap-1.5 print:hidden">
          <button
            type="button"
            onClick={() => setSection('parties')}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-brand"
          >
            + Add Party
          </button>
          <button
            type="button"
            onClick={() => {
              setInvInitialTab('items');
              setSection('inventory');
            }}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-brand"
          >
            + Add Item
          </button>
          <button
            type="button"
            onClick={() => {
              setInvInitialTab('opening');
              setSection('inventory');
            }}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-brand"
          >
            + Opening Stock
          </button>
          <button
            type="button"
            onClick={() => setSection('purchases')}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-brand"
          >
            + New Purchase
          </button>
          <button
            type="button"
            onClick={() => {
              setInvInitialTab('allocate');
              setSection('inventory');
            }}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-brand hover:bg-brand-soft"
          >
            + Assign Stock to Salesman
          </button>
          <button
            type="button"
            onClick={() => setSection('sales')}
            className="rounded-lg bg-brand px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-hover"
          >
            + New Invoice
          </button>
          <button
            type="button"
            onClick={() => setSection('payments')}
            className="rounded-lg border border-line bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:border-brand"
          >
            + Record Payment
          </button>
        </div>
      )}

      {cleanupNotice && (
        <div className="rounded-xl border border-ok/30 bg-ok-soft px-4 py-2.5 text-xs text-ok print:hidden">
          {cleanupNotice}
        </div>
      )}

      {repoError && (
        <div
          role="alert"
          data-testid="biz-repo-error"
          data-error-code={repoErrorCode ?? 'unknown'}
          className={`flex flex-wrap items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs print:hidden ${
            repoErrorCode === 'emulator_empty'
              ? 'border-warn/40 bg-warn-soft text-warn'
              : 'border-danger/30 bg-danger-soft text-danger'
          }`}
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold break-words">
                {repoErrorCode === 'emulator_empty'
                  ? bt.emulatorEmptyTitle
                  : repoErrorCode === 'permission_denied'
                    ? bt.permissionDeniedTitle
                    : repoErrorCode === 'emulator_unavailable'
                      ? bt.emulatorUnavailableTitle
                      : repoError}
              </p>
              <p className="text-[11px] opacity-90 break-words">
                {repoErrorCode === 'emulator_empty'
                  ? bt.emulatorEmptyHint
                  : repoErrorCode === 'permission_denied'
                    ? bt.permissionDeniedHint
                    : envMode === 'emulator'
                      ? bt.emulatorErrorHint
                      : repoError}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded-lg border border-current/30 bg-surface px-2.5 py-1 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <RefreshCw className="h-3 w-3" />
              {bt.retryBtn}
            </button>
            {envMode === 'emulator' && (
              <button
                type="button"
                onClick={() => handleEnvChange('preview')}
                className="rounded-lg bg-brand px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-hover"
              >
                {bt.envPreview}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile horizontal scrollable rail */}
      <nav aria-label={bt.businessTitle} className="flex w-full max-w-full gap-1.5 overflow-x-auto pb-1 lg:hidden print:hidden">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                active ? 'bg-brand text-white' : 'border border-line bg-surface text-ink-muted'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Desktop workspace sidebar + content */}
      <div className="grid min-w-0 w-full grid-cols-1 gap-5 lg:grid-cols-[224px_minmax(0,1fr)]">
        <aside className="hidden lg:block print:hidden">
          <nav aria-label={bt.businessTitle} className="sticky top-20 space-y-1 rounded-xl border border-line bg-surface p-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors ${
                    active
                      ? 'bg-brand-soft text-brand font-semibold'
                      : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        <section className="min-w-0">
          {loading ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 rounded-xl border border-line bg-surface p-8 text-xs text-ink-muted">
              <Loader2 className="h-5 w-5 animate-spin text-brand" />
              <span>{bt.loadingData}</span>
            </div>
          ) : !isReadyDataset || !dataset || !repoInit.repo ? (
            <div
              data-testid="biz-empty-unavailable"
              data-error-code={repoErrorCode ?? 'unknown'}
              className="flex min-h-[240px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface p-8 text-center text-xs text-ink-muted"
            >
              <AlertCircle className={`h-6 w-6 ${repoErrorCode === 'emulator_empty' ? 'text-warn' : 'text-danger/80'}`} />
              <p className="max-w-md font-medium text-ink">
                {repoErrorCode === 'emulator_empty'
                  ? bt.emulatorEmptyTitle
                  : repoErrorCode === 'permission_denied'
                    ? bt.permissionDeniedTitle
                    : repoErrorCode === 'emulator_unavailable'
                      ? bt.emulatorUnavailableTitle
                      : activeEnvLabel}
              </p>
              <p className="max-w-md">
                {repoErrorCode === 'emulator_empty'
                  ? bt.emulatorEmptyHint
                  : repoErrorCode === 'permission_denied'
                    ? bt.permissionDeniedHint
                    : bt.emulatorErrorHint}
              </p>
            </div>
          ) : (
            <div key={scopeKey}>
              {section === 'overview' && (
                <BusinessAnalyticsView
                  dataset={dataset}
                  sheetRows={sheetRows}
                  routes={routes}
                  users={users}
                  bt={bt}
                  onDrillToSheet={onDrillToSheet}
                  onNavigateSection={(sec) => setSection(sec as BusinessSection)}
                />
              )}
              {section === 'sales' && (
                <SalesBillingView
                  dataset={dataset}
                  repo={repoInit.repo}
                  fieldSales={saleEntries}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onUpdateDataset={handleUpdateDataset}
                  onRefreshDataset={refreshDataset}
                />
              )}
              {section === 'pos' && (
                <QuickPosView
                  dataset={dataset}
                  repo={repoInit.repo}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                />
              )}
              {section === 'purchases' && (
                <PurchasesInventoryView
                  mode="purchases"
                  dataset={dataset}
                  repo={repoInit.repo}
                  users={users}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                  onOpenImport={(k) => setImportKind(k)}
                />
              )}
              {section === 'inventory' && (
                <PurchasesInventoryView
                  key={`inv_${invInitialTab}`}
                  mode="inventory"
                  initialInvTab={invInitialTab}
                  dataset={dataset}
                  repo={repoInit.repo}
                  users={users}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                  onOpenImport={(k) => setImportKind(k)}
                />
              )}
              {section === 'parties' && (
                <PartiesView
                  dataset={dataset}
                  repo={repoInit.repo}
                  shops={shops}
                  actorUid={actorUid}
                  actorName={actorName}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                  onOpenImport={(k) => setImportKind(k)}
                />
              )}
              {section === 'expenses' && (
                <ExpensesPaymentsView
                  mode="expenses"
                  dataset={dataset}
                  repo={repoInit.repo}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                />
              )}
              {section === 'payments' && (
                <ExpensesPaymentsView
                  mode="payments"
                  dataset={dataset}
                  repo={repoInit.repo}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                />
              )}
              {section === 'accounting' && (
                <AccountingGstView
                  dataset={dataset}
                  repo={repoInit.repo}
                  actorUid={actorUid}
                  actorName={actorName}
                  postingDisabled={postingDisabled}
                  bt={bt}
                  onRefreshDataset={refreshDataset}
                />
              )}
              {section === 'settings' && (
                <BusinessSettingsView
                  dataset={dataset}
                  envInfo={envInfo}
                  bt={bt}
                  onUpdateDataset={handleUpdateDataset}
                  onSafeCleanup={envMode === 'preview' ? handleSafeCleanup : undefined}
                />
              )}
            </div>
          )}
        </section>
      </div>

      {importKind && dataset && repoInit.repo && (
        <MasterDataImportModal
          initialKind={importKind}
          dataset={dataset}
          repo={repoInit.repo}
          actorUid={actorUid}
          actorName={actorName}
          postingDisabled={postingDisabled}
          onRefreshDataset={refreshDataset}
          onClose={() => setImportKind(null)}
        />
      )}
    </div>
  );
}
export default BusinessSuiteView;
