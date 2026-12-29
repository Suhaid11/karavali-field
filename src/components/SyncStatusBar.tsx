import { useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type { Translations } from '../i18n/translations';
import type { QueuedOperation, ShopUpsertPayload, SaleUpsertPayload, VisitActionPayload } from '../utils/offlineQueue';
import { formatIndiaTime } from '../utils/routes';

interface SyncStatusBarProps {
  t: Translations;
  isOnline: boolean;
  operations: QueuedOperation[];
  syncing: boolean;
  lastSyncMs: number | null;
  onRetryAll: () => void;
  onRetryOne: (opId: string) => void;
  onRemoveOne: (opId: string) => void;
}

function getOpLabel(t: Translations, op: QueuedOperation): { kind: string; name: string } {
  if (op.type === 'shop_upsert') {
    const p = op.payload as ShopUpsertPayload;
    return { kind: t.syncOpShop, name: p.shop?.shopName || op.targetId };
  }
  if (op.type === 'visit_action') {
    const p = op.payload as VisitActionPayload;
    return { kind: t.syncOpVisit, name: `${p.shop?.shopName || op.targetId} (${p.mode})` };
  }
  const p = op.payload as SaleUpsertPayload;
  return { kind: t.syncOpSale, name: p.visit?.shopName || op.targetId };
}

export function SyncStatusBar({
  t,
  isOnline,
  operations,
  syncing,
  lastSyncMs,
  onRetryAll,
  onRetryOne,
  onRemoveOne,
}: SyncStatusBarProps) {
  const [expanded, setExpanded] = useState(false);

  const unsynced = operations.filter((o) => o.state !== 'synced');
  const pendingCount = unsynced.filter((o) => o.state === 'pending').length;
  const syncingCount = unsynced.filter((o) => o.state === 'syncing').length;
  const failedCount = unsynced.filter((o) => o.state === 'failed').length;
  const attentionCount = unsynced.filter((o) => o.state === 'requires_attention').length;

  if (isOnline && unsynced.length === 0) {
    return null;
  }

  const hasProblem = failedCount > 0 || attentionCount > 0;
  const bannerClasses = hasProblem
    ? 'bg-danger-soft text-danger border-danger/25'
    : 'bg-warn-soft text-warn border-warn/25';

  return (
    <div
      className={`border-b text-xs ${bannerClasses}`}
      role="status"
      aria-live="polite"
      data-testid="sync-status-bar"
    >
      <div className="px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-semibold">
          {syncing || syncingCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" />
          ) : hasProblem ? (
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <CloudOff className="h-3.5 w-3.5 shrink-0" />
          )}

          {!isOnline && <span>{t.syncStatusLocalOnly}</span>}

          {pendingCount > 0 && (
            <span className="tabular-nums">
              {pendingCount} {t.syncStatusPendingCount}
            </span>
          )}
          {syncingCount > 0 && (
            <span className="tabular-nums">
              {syncingCount} {t.syncStatusSyncingCount}
            </span>
          )}
          {failedCount > 0 && (
            <span className="tabular-nums">
              {failedCount} {t.syncStatusFailedCount}
            </span>
          )}
          {attentionCount > 0 && (
            <span className="tabular-nums">
              {attentionCount} {t.syncStatusAttentionCount}
            </span>
          )}

          {lastSyncMs && (
            <span className="font-normal opacity-80 tabular-nums">
              · {t.syncStatusLastSynced}: {formatIndiaTime(lastSyncMs)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {unsynced.length > 0 && isOnline && (
            <button
              type="button"
              onClick={onRetryAll}
              disabled={syncing}
              data-testid="sync-retry-btn"
              className="min-h-[30px] px-2.5 rounded-lg bg-surface border border-current/25 text-ink text-xs font-semibold hover:bg-canvas inline-flex items-center gap-1 disabled:opacity-50"
            >
              <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
              <span>{t.syncRetryNow}</span>
            </button>
          )}
          {unsynced.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="min-h-[30px] px-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1 hover:bg-black/5"
            >
              <span>{t.syncDetailsToggle}</span>
              {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          )}
        </div>
      </div>

      {expanded && unsynced.length > 0 && (
        <div className="px-4 pb-3 pt-1 space-y-1.5 border-t border-current/15 bg-surface/90 text-ink">
          {unsynced.map((op) => {
            const label = getOpLabel(t, op);
            return (
              <div
                key={op.opId}
                className="rounded-xl border border-line bg-canvas px-3 py-2 flex flex-wrap items-start justify-between gap-2"
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="font-semibold text-ink truncate">
                    {label.kind}: {label.name}
                  </div>
                  <div className="text-[11px] text-ink-muted flex flex-wrap gap-x-2">
                    <span className="font-medium capitalize">{op.state.replace('_', ' ')}</span>
                    {op.retryCount > 0 && <span>· retries: {op.retryCount}</span>}
                    <span>· {formatIndiaTime(op.updatedAtMs)}</span>
                  </div>
                  {op.state === 'requires_attention' && (
                    <div className="text-[11px] text-danger font-medium">
                      {op.conflictReason || t.syncConflictNote}
                    </div>
                  )}
                  {op.lastError && op.state !== 'requires_attention' && (
                    <div className="text-[11px] text-danger break-words">{op.lastError}</div>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isOnline && (
                    <button
                      type="button"
                      onClick={() => onRetryOne(op.opId)}
                      className="min-h-[30px] px-2.5 rounded-lg border border-line bg-surface text-xs font-semibold text-brand hover:bg-brand-soft"
                    >
                      {t.syncRetryNow}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveOne(op.opId)}
                    aria-label={`${t.syncDismiss} ${label.name}`}
                    className="min-h-[30px] min-w-[30px] rounded-lg border border-line bg-surface text-ink-muted hover:text-danger hover:bg-danger-soft inline-flex items-center justify-center"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
