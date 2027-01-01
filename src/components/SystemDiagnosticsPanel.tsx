import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AppUser, AuthMode } from '../types';
import { firebaseConfig } from '../firebase';
import {
  getAuthDiagnosticsSummary,
  subscribeAuthDiagnostics,
  type AuthDiagnosticsSummary,
} from '../utils/authDiagnostics';
import type {
  AdminProvisioningDiagnosis,
  CollectionDiagnosticEntry,
} from '../utils/firestoreDiagnostics';

export interface SystemDiagnosticsPanelProps {
  user: AppUser;
  authMode: AuthMode;
  isOnline: boolean;
  organizationId: string;
  provisioning: AdminProvisioningDiagnosis | null;
  collections: CollectionDiagnosticEntry[];
  onForceRefreshPermissions: () => Promise<void>;
  onRunServerReadCheck: () => Promise<{
    ok: boolean;
    source: 'server' | 'cache' | 'local' | 'error';
    docCount: number;
    errorCode?: string;
    message: string;
    checkedAtMs: number;
  }>;
}

interface TrustedHealthSnapshot {
  checked: boolean;
  reachable: boolean;
  mode: string;
  status: string;
  projectId: string | null;
}

function formatSyncTime(ms: number | null): string {
  if (!ms) return 'Never';
  try {
    return new Date(ms).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return String(ms);
  }
}

function formatPersistenceLabel(mode: AuthDiagnosticsSummary['persistenceMode']): string {
  switch (mode) {
    case 'local':
      return 'browserLocalPersistence';
    case 'session':
      return 'browserSessionPersistence (fallback)';
    case 'failed':
      return 'Storage unavailable';
    default:
      return 'Configuring…';
  }
}

function formatStateLabel(state: CollectionDiagnosticEntry['state']): string {
  switch (state) {
    case 'loading':
      return 'Loading';
    case 'loaded_records':
      return 'Loaded';
    case 'loaded_empty':
      return 'Loaded (0 records)';
    case 'permission_denied':
      return 'Permission Denied';
    case 'auth_expired':
      return 'Auth Expired';
    case 'org_membership_missing':
      return 'Org Missing / Mismatch';
    case 'wrong_project':
      return 'Wrong Project';
    case 'missing_index':
      return 'Missing Index';
    case 'network_unavailable':
      return 'Network Unavailable';
    case 'trusted_server_unavailable':
      return 'Trusted API 503';
    case 'preview_local':
      return 'Preview (Local Storage)';
  }
}

/**
 * Admin-Only System Diagnostics Panel (Phase 5.9 + Auth Lifecycle Diagnostics).
 *
 * SECURITY INVARIANT:
 * Displays runtime Firebase project ID, Firestore database ID, Auth persistence &
 * lifecycle diagnostics (masked UIDs), role/claim/org provisioning health, and
 * per-collection query diagnostics. NEVER renders API keys, ID tokens, refresh tokens,
 * cookies, or private secrets.
 */
export function SystemDiagnosticsPanel({
  user,
  authMode,
  isOnline,
  organizationId,
  provisioning,
  collections,
  onForceRefreshPermissions,
  onRunServerReadCheck,
}: SystemDiagnosticsPanelProps) {
  const [refreshingToken, setRefreshingToken] = useState(false);
  const [runningReadTest, setRunningReadTest] = useState(false);
  const [authDiag, setAuthDiag] = useState<AuthDiagnosticsSummary>(() => getAuthDiagnosticsSummary());
  const [serverReadResult, setServerReadResult] = useState<{
    ok: boolean;
    source: 'server' | 'cache' | 'local' | 'error';
    docCount: number;
    errorCode?: string;
    message: string;
    checkedAtMs: number;
  } | null>(null);
  const [trustedHealth, setTrustedHealth] = useState<TrustedHealthSnapshot>({
    checked: false,
    reachable: false,
    mode: 'unknown',
    status: 'checking',
    projectId: null,
  });

  useEffect(() => {
    setAuthDiag(getAuthDiagnosticsSummary());
    return subscribeAuthDiagnostics(() => {
      setAuthDiag(getAuthDiagnosticsSummary());
    });
  }, []);

  const probeTrustedHealth = useCallback(async () => {
    try {
      const resp = await fetch('/api/health', { cache: 'no-store' });
      const data = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      setTrustedHealth({
        checked: true,
        reachable: resp.ok,
        mode: String(data.trustedPostingMode || 'disabled'),
        status: String(data.trustedPostingStatus || (resp.ok ? 'ok' : `http_${resp.status}`)),
        projectId: typeof data.trustedPostingProjectId === 'string' ? data.trustedPostingProjectId : null,
      });
    } catch {
      setTrustedHealth({
        checked: true,
        reachable: false,
        mode: 'unreachable',
        status: 'network_error',
        projectId: null,
      });
    }
  }, []);

  useEffect(() => {
    void probeTrustedHealth();
  }, [probeTrustedHealth]);

  const handleRefreshTokenClick = async () => {
    setRefreshingToken(true);
    try {
      await onForceRefreshPermissions();
    } finally {
      setRefreshingToken(false);
    }
  };

  const handleServerReadTest = async () => {
    setRunningReadTest(true);
    try {
      const res = await onRunServerReadCheck();
      setServerReadResult(res);
    } finally {
      setRunningReadTest(false);
    }
  };

  const repositoryType =
    authMode === 'preview' ? 'PreviewLocalStorageRepository' : 'FirestoreSharedOrgRepository';
  const recentAuthEvents = [...authDiag.events].reverse().slice(0, 15);

  return (
    <section
      data-testid="system-diagnostics-panel"
      className="rounded-2xl bg-surface border border-line p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-ink flex items-center gap-2">
            <Database className="h-4 w-4 text-brand shrink-0" />
            <span>System Diagnostics (Admin Only)</span>
          </h2>
          <p className="text-xs text-ink-muted leading-relaxed">
            Safe runtime verification for Firebase project alignment, Auth persistence, multi-admin
            organisation membership, and live Firestore query status. API keys and auth tokens are never shown.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {authMode === 'firebase' && (
            <button
              type="button"
              onClick={handleRefreshTokenClick}
              disabled={refreshingToken}
              data-testid="diag-refresh-permissions-btn"
              className="min-h-[38px] px-3 rounded-xl border border-line bg-surface hover:bg-surface-muted text-xs font-semibold text-ink inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 text-brand ${refreshingToken ? 'animate-spin' : ''}`} />
              <span>{refreshingToken ? 'Refreshing…' : 'Refresh Permissions'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleServerReadTest}
            disabled={runningReadTest}
            data-testid="diag-server-read-test-btn"
            className="min-h-[38px] px-3 rounded-xl bg-brand text-white hover:bg-brand-hover text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
          >
            <Server className="h-3.5 w-3.5" />
            <span>{runningReadTest ? 'Testing…' : 'Test Server Read'}</span>
          </button>
        </div>
      </div>

      {/* Explicit Preview Mode Banner */}
      {authMode === 'preview' && (
        <div
          data-testid="diag-preview-warning"
          className="rounded-xl border border-warn/40 bg-warn-soft px-3.5 py-2.5 text-xs text-warn flex items-start gap-2"
        >
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Preview / Local Mode active.</span> Data shown here is stored only
            in this browser&apos;s <code className="font-mono">localStorage</code> and is never synced with
            Firebase Firestore. Sign in with Firebase to access shared multi-admin organisation data.
          </div>
        </div>
      )}

      {/* Runtime Environment & Firebase Project Identity */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="rounded-xl border border-line bg-canvas p-3 space-y-1.5">
          <div className="font-bold text-ink">Firebase &amp; Repository Identity</div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Firebase Project ID</span>
            <span className="font-mono font-semibold text-ink" data-testid="diag-project-id">
              {firebaseConfig.projectId}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Firestore Database ID</span>
            <span className="font-mono text-ink">(default)</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Auth Domain</span>
            <span className="font-mono text-ink truncate">{firebaseConfig.authDomain}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">App Origin</span>
            <span className="font-mono text-ink truncate" data-testid="diag-app-origin">
              {authDiag.origin}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Auth Persistence</span>
            <span
              className={`font-mono font-semibold ${
                authDiag.persistenceMode === 'local'
                  ? 'text-ok'
                  : authDiag.persistenceMode === 'session'
                    ? 'text-warn'
                    : 'text-ink-muted'
              }`}
              data-testid="diag-auth-persistence"
            >
              {formatPersistenceLabel(authDiag.persistenceMode)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Environment Mode</span>
            <span className="font-mono font-semibold text-brand" data-testid="diag-env-mode">
              {authMode}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Repository</span>
            <span className="font-mono text-ink">{repositoryType}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Network</span>
            <span className={isOnline ? 'text-ok font-semibold' : 'text-danger font-semibold'}>
              {isOnline ? 'Online' : 'Offline'}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-canvas p-3 space-y-1.5">
          <div className="font-bold text-ink">Authoritative Identity &amp; Organisation</div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Authenticated UID</span>
            <span className="font-mono text-ink truncate max-w-[180px]" title={user.uid}>
              {user.uid}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Active Organisation ID</span>
            <span className="font-mono font-semibold text-ink" data-testid="diag-org-id">
              {organizationId}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Resolved Role</span>
            <span className="font-mono font-semibold text-brand">{user.role}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Auth Custom Claim Role</span>
            <span className="font-mono text-ink" data-testid="diag-claim-role">
              {authMode === 'preview'
                ? 'n/a (preview)'
                : provisioning?.tokenClaimRole || 'missing'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">admins/&#123;uid&#125; Active</span>
            <span className="font-mono text-ink">
              {authMode === 'preview'
                ? 'n/a (preview)'
                : provisioning?.hasAdminRecord
                  ? provisioning.adminRecordActive
                    ? 'true'
                    : 'false (inactive)'
                  : 'missing'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Trusted Server API</span>
            <span className="font-mono text-ink truncate" title={trustedHealth.status}>
              {trustedHealth.checked
                ? `${trustedHealth.mode} (${trustedHealth.status})`
                : 'Checking…'}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Unexpected Null Auth Drops</span>
            <span
              className={`font-mono font-semibold ${
                authDiag.unexpectedNullAuthCount > 0 ? 'text-danger' : 'text-ok'
              }`}
              data-testid="diag-unexpected-null-auth"
            >
              {authDiag.unexpectedNullAuthCount}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-ink-muted">Last Explicit Sign-Out</span>
            <span className="font-mono text-ink-muted truncate">
              {authDiag.lastSignOutSource || 'None this session'}
            </span>
          </div>
        </div>
      </div>

      {/* Provisioning Health Issues */}
      {authMode === 'firebase' && provisioning && (
        <div
          className={`rounded-xl border p-3.5 text-xs space-y-2 ${
            provisioning.issues.length === 0
              ? 'border-ok/30 bg-ok-soft text-ok'
              : 'border-danger/40 bg-danger-soft text-danger'
          }`}
          data-testid="diag-provisioning-status"
        >
          <div className="font-bold flex items-center gap-1.5">
            {provisioning.issues.length === 0 ? (
              <>
                <ShieldCheck className="h-4 w-4 shrink-0" />
                <span>Admin provisioning verified (Auth claim, users/&#123;uid&#125;, admins/&#123;uid&#125;, and organisation match).</span>
              </>
            ) : (
              <>
                <ShieldAlert className="h-4 w-4 shrink-0" />
                <span>Incomplete Admin provisioning detected ({provisioning.issues.length} issue{provisioning.issues.length === 1 ? '' : 's'}).</span>
              </>
            )}
          </div>
          {provisioning.issues.length > 0 && (
            <ul className="space-y-1.5 pl-5 list-disc text-ink">
              {provisioning.issues.map((issue) => (
                <li key={issue.code}>
                  <span className="font-semibold text-danger">{issue.title}:</span> {issue.detail}{' '}
                  <span className="text-ink-muted">{issue.action}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Server-Confirmed Read Test Result */}
      {serverReadResult && (
        <div
          data-testid="diag-server-read-result"
          className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-start gap-2 ${
            serverReadResult.ok
              ? 'border-ok/30 bg-ok-soft text-ok'
              : 'border-danger/40 bg-danger-soft text-danger'
          }`}
        >
          {serverReadResult.ok ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          )}
          <div className="space-y-0.5">
            <div className="font-semibold">
              {serverReadResult.message} (source: <code className="font-mono">{serverReadResult.source}</code>,
              docs: <span className="tabular-nums">{serverReadResult.docCount}</span>)
            </div>
            <div className="text-[11px] opacity-80">
              Checked at {formatSyncTime(serverReadResult.checkedAtMs)}
              {serverReadResult.errorCode ? ` · code: ${serverReadResult.errorCode}` : ''}
            </div>
          </div>
        </div>
      )}

      {/* Live Collection Query Diagnostics Table */}
      <div className="space-y-2">
        <div className="text-xs font-bold text-ink">Collection Query Status</div>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-muted text-ink-muted border-b border-line">
              <tr>
                <th className="px-3 py-2 font-semibold">Collection</th>
                <th className="px-3 py-2 font-semibold">Query Scope</th>
                <th className="px-3 py-2 font-semibold">State</th>
                <th className="px-3 py-2 font-semibold text-right">Docs</th>
                <th className="px-3 py-2 font-semibold">Source</th>
                <th className="px-3 py-2 font-semibold">Error Code</th>
                <th className="px-3 py-2 font-semibold">Last Sync</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-surface">
              {collections.map((entry) => {
                const isErr =
                  entry.state === 'permission_denied' ||
                  entry.state === 'auth_expired' ||
                  entry.state === 'org_membership_missing' ||
                  entry.state === 'wrong_project' ||
                  entry.state === 'missing_index' ||
                  entry.state === 'network_unavailable' ||
                  entry.state === 'trusted_server_unavailable';
                return (
                  <tr key={entry.collectionPath}>
                    <td className="px-3 py-2 font-mono font-semibold text-ink">
                      {entry.collectionPath}
                    </td>
                    <td className="px-3 py-2 font-mono text-[11px] text-ink-muted max-w-[200px] truncate" title={entry.queryScope}>
                      {entry.queryScope}
                    </td>
                    <td className={`px-3 py-2 font-semibold ${isErr ? 'text-danger' : 'text-ok'}`}>
                      {formatStateLabel(entry.state)}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-right text-ink">
                      {entry.docCount}
                    </td>
                    <td className="px-3 py-2 font-mono text-ink-muted">{entry.dataSource}</td>
                    <td className="px-3 py-2 font-mono text-danger">
                      {entry.errorCode || '—'}
                    </td>
                    <td className="px-3 py-2 font-mono tabular-nums text-ink-muted">
                      {formatSyncTime(entry.lastSyncMs)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Safe Auth Lifecycle Diagnostics Trail */}
      <div className="space-y-2" data-testid="diag-auth-lifecycle-section">
        <div className="text-xs font-bold text-ink flex items-center gap-1.5">
          <Activity className="h-3.5 w-3.5 text-brand" />
          <span>Auth Session Lifecycle Trail (Safe / Masked UIDs — Zero Tokens)</span>
        </div>
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full text-left text-xs">
            <thead className="bg-surface-muted text-ink-muted border-b border-line">
              <tr>
                <th className="px-3 py-2 font-semibold">Time</th>
                <th className="px-3 py-2 font-semibold">Event</th>
                <th className="px-3 py-2 font-semibold">UID</th>
                <th className="px-3 py-2 font-semibold">Persistence</th>
                <th className="px-3 py-2 font-semibold">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line bg-surface">
              {recentAuthEvents.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-3 text-center text-ink-muted">
                    No auth lifecycle events recorded yet.
                  </td>
                </tr>
              ) : (
                recentAuthEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="px-3 py-1.5 font-mono tabular-nums text-ink-muted whitespace-nowrap">
                      {formatSyncTime(ev.timestampMs)}
                    </td>
                    <td className="px-3 py-1.5 font-mono font-semibold text-ink whitespace-nowrap">
                      {ev.event}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-ink-muted whitespace-nowrap">
                      {ev.uidMasked || 'none'}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-ink-muted whitespace-nowrap">
                      {ev.persistenceMode}
                    </td>
                    <td className="px-3 py-1.5 font-mono text-[11px] text-ink-muted max-w-[280px] truncate">
                      {Object.entries(ev.detail)
                        .filter(([, v]) => v !== null && v !== '')
                        .map(([k, v]) => `${k}=${String(v)}`)
                        .join(' · ') || '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
