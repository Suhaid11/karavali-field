import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Route,
  Search,
  Shield,
  UserCheck,
  UserMinus,
  UserX,
  X,
} from 'lucide-react';
import type { AppUser, RoutePlan, UserRole } from '../types';
import type { Translations } from '../i18n/translations';
import {
  DEFAULT_TEAM_PAGE_SIZE,
  filterSalesmen,
  listAdminsSorted,
  listPendingAccessUsers,
  paginateItems,
  resolveUserAccountStatus,
  summarizeTeam,
  type SalesmanFilterTab,
} from '../utils/teamManagement';
import { formatRegistrationDate } from '../utils/authFlow';

interface TeamViewProps {
  t: Translations;
  currentUser: AppUser;
  organizationId: string;
  users: AppUser[];
  routes?: RoutePlan[];
  shopCountsByUid: Record<string, number>;
  provisioningNotice?: string | null;
  adminProvisioningEnabled?: boolean;
  onUpdateRole: (uid: string, role: UserRole) => void;
  onToggleActive: (uid: string, active: boolean) => void;
  onRejectUser?: (uid: string, reason: string) => void;
  onOpenRoutes?: () => void;
}

type ConfirmActionType =
  | 'make_admin'
  | 'revoke_admin'
  | 'approve_salesman'
  | 'reactivate_user'
  | 'suspend_user'
  | 'reject_salesman';

interface PendingConfirmAction {
  type: ConfirmActionType;
  member: AppUser;
}

export function TeamView({
  t,
  currentUser,
  organizationId,
  users,
  routes = [],
  shopCountsByUid,
  provisioningNotice,
  adminProvisioningEnabled = true,
  onUpdateRole,
  onToggleActive,
  onRejectUser,
  onOpenRoutes,
}: TeamViewProps) {
  const [salesmanTab, setSalesmanTab] = useState<SalesmanFilterTab>('active');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');

  const summary = useMemo(() => summarizeTeam(users, routes), [users, routes]);
  const admins = useMemo(() => listAdminsSorted(users), [users]);
  const pendingAccessUsers = useMemo(() => listPendingAccessUsers(users), [users]);
  const filteredSalesmen = useMemo(
    () => filterSalesmen(users, salesmanTab, searchQuery),
    [users, salesmanTab, searchQuery],
  );
  const paginatedSalesmen = useMemo(
    () => paginateItems(filteredSalesmen, page, DEFAULT_TEAM_PAGE_SIZE),
    [filteredSalesmen, page],
  );

  const handleSelectTab = (tab: SalesmanFilterTab) => {
    setSalesmanTab(tab);
    setPage(1);
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setPage(1);
  };

  const openConfirm = (type: ConfirmActionType, member: AppUser) => {
    if ((type === 'make_admin' || type === 'revoke_admin') && !adminProvisioningEnabled) {
      return;
    }
    setRejectionReason(member.rejectionReason || '');
    setConfirmAction({ type, member });
  };

  const executeConfirm = () => {
    if (!confirmAction) return;
    const { type, member } = confirmAction;
    if (type === 'make_admin') {
      onUpdateRole(member.uid, 'admin');
    } else if (type === 'revoke_admin') {
      onUpdateRole(member.uid, 'salesman');
    } else if (type === 'approve_salesman' || type === 'reactivate_user') {
      onToggleActive(member.uid, true);
    } else if (type === 'suspend_user') {
      onToggleActive(member.uid, false);
    } else if (type === 'reject_salesman') {
      if (onRejectUser) {
        onRejectUser(member.uid, rejectionReason.trim());
      } else {
        onToggleActive(member.uid, false);
      }
    }
    setConfirmAction(null);
    setRejectionReason('');
  };

  const salesmanTabs: { key: SalesmanFilterTab; label: string; count: number }[] = [
    { key: 'active', label: t.activeTab, count: summary.activeSalesmen },
    { key: 'pending_approval', label: t.pendingApprovalTab, count: summary.pendingAccessCount },
    { key: 'suspended', label: t.suspendedTab, count: summary.suspendedSalesmen },
    { key: 'rejected', label: t.rejectedTab, count: summary.rejectedSalesmen },
  ];

  const getConfirmCopy = (action: PendingConfirmAction) => {
    const targetRoutes = summary.routesBySalesmanUid[action.member.uid] || [];
    switch (action.type) {
      case 'make_admin':
        return {
          title: `Grant full organisation Admin access?`,
          body: `${action.member.displayName} (${action.member.email}) will receive equal Admin authority across every shop, route, salesman, product, warehouse, inventory transfer, and Business Suite report in ${organizationId}. They must click Refresh Permissions or sign in again for the new Admin claim to take effect.`,
          tone: 'brand' as const,
        };
      case 'revoke_admin':
        return {
          title: `Revoke Admin privileges?`,
          body: `${action.member.displayName} (${action.member.email}) will be moved to the Salesman role, removed from the admins directory, and have active refresh tokens revoked.`,
          tone: 'danger' as const,
        };
      case 'approve_salesman':
        return {
          title:
            action.member.role === 'pending'
              ? `Assign Salesman role & approve account?`
              : `Approve Salesman account?`,
          body: `${action.member.displayName} (${action.member.email}) will become an active Salesman in ${organizationId} with access to their assigned routes (${targetRoutes.length} currently assigned), shops, visits, and field billing.`,
          tone: 'ok' as const,
        };
      case 'reactivate_user':
        return {
          title: `Reactivate account?`,
          body: `${action.member.displayName} (${action.member.email}) will regain active ${action.member.role === 'admin' ? 'Admin' : 'Salesman'} access in ${organizationId}.`,
          tone: 'ok' as const,
        };
      case 'suspend_user':
        return {
          title: `Suspend team member?`,
          body: `${action.member.displayName} (${action.member.email}) will immediately lose operational access and have active refresh tokens revoked until reactivated by an Admin.`,
          tone: 'danger' as const,
        };
      case 'reject_salesman':
        return {
          title: `Reject access request?`,
          body: `${action.member.displayName} (${action.member.email}) will be marked as rejected and blocked from accessing any operational data in ${organizationId}.`,
          tone: 'danger' as const,
        };
    }
  };

  const adminProvisioningDisabledHint =
    'Admin promotion/revocation requires the authorised server provisioning path (KARAVALI_ADMIN_PROVISIONING_MODE is disabled) or scripts/provision-live-admins.mjs so Firebase Auth custom claims stay synchronized.';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-ink tracking-tight">{t.teamTitle}</h1>
          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-ink-muted">
            <span>
              Org: <strong className="text-ink">{organizationId}</strong>
            </span>
            <span data-testid="active-admin-count">
              Active Admins: <strong className="text-brand tabular-nums">{summary.activeAdmins}</strong>
            </span>
          </div>
        </div>
        <p className="text-sm text-ink-muted leading-relaxed max-w-3xl">
          All active Admins share equal operational authority across this organisation with no primary-admin or owner restrictions.
          New Google sign-ins start in Pending Access with zero operational permissions until an Admin assigns them a role.
        </p>
      </div>

      {/* Overview KPI strip — clean flat metrics, tabular-nums, zero pill clutter */}
      <section
        aria-label="Team overview"
        data-testid="team-overview-metrics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
      >
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-[11px] font-medium text-ink-muted">Active Admins</div>
          <div className="mt-1 text-2xl font-bold text-ink tabular-nums">{summary.activeAdmins}</div>
          <div className="text-[11px] text-ink-muted tabular-nums">{summary.totalAdmins} total</div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-[11px] font-medium text-ink-muted">Active Salesmen</div>
          <div className="mt-1 text-2xl font-bold text-ok tabular-nums" data-testid="active-salesmen-count">
            {summary.activeSalesmen}
          </div>
          <div className="text-[11px] text-ink-muted tabular-nums">10+ capacity supported</div>
        </div>
        <button
          type="button"
          onClick={() => handleSelectTab('pending_approval')}
          className={`text-left rounded-xl border p-3.5 transition-colors ${
            summary.pendingAccessCount > 0
              ? 'bg-warn-soft border-warn/40 hover:border-warn'
              : 'bg-surface border-line hover:bg-surface-muted'
          }`}
        >
          <div className="text-[11px] font-medium text-ink-muted">Pending Access</div>
          <div
            className={`mt-1 text-2xl font-bold tabular-nums ${
              summary.pendingAccessCount > 0 ? 'text-warn' : 'text-ink'
            }`}
            data-testid="pending-salesmen-count"
          >
            {summary.pendingAccessCount}
          </div>
          <div className="text-[11px] text-ink-muted">Awaiting role review</div>
        </button>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-[11px] font-medium text-ink-muted">Suspended / Rejected</div>
          <div className="mt-1 text-2xl font-bold text-ink tabular-nums">
            {summary.suspendedSalesmen + summary.rejectedSalesmen}
          </div>
          <div className="text-[11px] text-ink-muted tabular-nums">
            {summary.suspendedSalesmen} susp · {summary.rejectedSalesmen} rej
          </div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-[11px] font-medium text-ink-muted">Unassigned Salesmen</div>
          <div className="mt-1 text-2xl font-bold text-ink tabular-nums">
            {summary.unassignedActiveSalesmen}
          </div>
          <div className="text-[11px] text-ink-muted">No route assigned</div>
        </div>
        <div className="rounded-xl bg-surface border border-line p-3.5">
          <div className="text-[11px] font-medium text-ink-muted">Active Routes</div>
          <div className="mt-1 text-2xl font-bold text-brand tabular-nums">
            {summary.totalAssignedRoutes}
          </div>
          {onOpenRoutes ? (
            <button
              type="button"
              onClick={onOpenRoutes}
              className="mt-0.5 text-[11px] font-semibold text-brand hover:underline"
            >
              Manage routes →
            </button>
          ) : (
            <div className="text-[11px] text-ink-muted">Assigned coverage</div>
          )}
        </div>
      </section>

      {!adminProvisioningEnabled && (
        <div
          role="note"
          data-testid="admin-promotion-disabled-notice"
          className="rounded-xl border border-line bg-surface-muted px-4 py-3 text-xs text-ink-muted leading-relaxed"
        >
          <strong className="text-ink font-semibold">Admin role promotion is gated:</strong>{' '}
          {adminProvisioningDisabledHint} Assigning Salesman access, rejecting pending requests, and suspending Salesmen remain available directly below.
        </div>
      )}

      {provisioningNotice && (
        <div
          role="status"
          data-testid="team-provisioning-notice"
          className="rounded-xl border border-warn/40 bg-warn-soft px-4 py-3 text-xs text-warn font-medium"
        >
          {provisioningNotice}
        </div>
      )}

      {/* Prominent Pending Access Discovery Section — immediately surfaces ALL newly signed-in unassigned & pending accounts */}
      {pendingAccessUsers.length > 0 && (
        <section
          aria-labelledby="pending-access-heading"
          data-testid="team-pending-access-section"
          className="space-y-2.5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="pending-access-heading" className="text-base font-bold text-ink">
              Pending Access Requests
            </h2>
            <span className="text-xs font-medium text-warn tabular-nums">
              {pendingAccessUsers.length} awaiting Admin review · Zero operational access until approved
            </span>
          </div>

          <div className="rounded-2xl bg-surface border border-warn/40 divide-y divide-line overflow-hidden">
            {pendingAccessUsers.map((member) => {
              const joined = formatRegistrationDate(member.createdAt);
              const isUnassigned = member.role === 'pending';
              return (
                <div
                  key={member.uid}
                  data-testid={`pending-access-row-${member.uid}`}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-ink truncate">
                        {member.displayName}
                      </span>
                      <span className="text-xs font-semibold text-warn">
                        · {isUnassigned ? 'Pending Access (Unassigned)' : t.pendingApprovalTab}
                      </span>
                    </div>
                    <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-all">{member.email}</span>
                      {joined && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">Joined {joined}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {currentUser.role === 'admin' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        data-testid={`pending-access-approve-${member.uid}`}
                        onClick={() => openConfirm('approve_salesman', member)}
                        className="min-h-[40px] px-3 rounded-xl border border-ok/40 bg-ok-soft text-ok text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        <span>{isUnassigned ? 'Assign Salesman' : t.approveUser}</span>
                      </button>
                      <button
                        type="button"
                        disabled={!adminProvisioningEnabled}
                        title={!adminProvisioningEnabled ? adminProvisioningDisabledHint : undefined}
                        data-testid={`pending-access-make-admin-${member.uid}`}
                        onClick={() => openConfirm('make_admin', member)}
                        className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <Shield className="h-3.5 w-3.5 text-brand" />
                        <span>{t.makeAdmin}</span>
                      </button>
                      <button
                        type="button"
                        data-testid={`pending-access-reject-${member.uid}`}
                        onClick={() => openConfirm('reject_salesman', member)}
                        className="min-h-[40px] px-3 rounded-xl border border-danger/30 bg-danger-soft text-danger text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <UserMinus className="h-3.5 w-3.5" />
                        <span>{t.rejectUser}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Section 1: Organisation Admins */}
      <section aria-labelledby="admins-section-heading" className="space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="admins-section-heading" className="text-base font-bold text-ink">
            {t.adminsSectionTitle}
          </h2>
          <span className="text-xs text-ink-muted tabular-nums">
            {admins.length} {admins.length === 1 ? 'Admin' : 'Admins'} · Equal full organisation authority
          </span>
        </div>

        <div
          data-testid="team-admins-section"
          className="rounded-2xl bg-surface border border-line divide-y divide-line overflow-hidden"
        >
          {admins.map((member) => {
            const isSelf = member.uid === currentUser.uid;
            const status = resolveUserAccountStatus(member);
            const isActive = status === 'active' && member.active;
            const shopCount = shopCountsByUid[member.uid] || 0;
            const isLastActiveAdmin = isActive && summary.activeAdmins <= 1;

            return (
              <div
                key={member.uid}
                data-testid={`team-member-${member.uid}`}
                className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-ink truncate">
                      {member.displayName}
                    </span>
                    {isSelf && (
                      <span className="text-xs font-medium text-brand">· {t.you}</span>
                    )}
                  </div>
                  <div className="mt-1 text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-all">{member.email}</span>
                    {member.phone && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{member.phone}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-brand">{t.adminRole}</span>
                    <span aria-hidden="true">·</span>
                    <span className={isActive ? 'text-ok font-medium' : 'text-danger font-semibold'}>
                      {isActive ? t.activeTab : t.suspendedTab}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {shopCount} {t.shops.toLowerCase()}
                    </span>
                    {formatRegistrationDate(member.createdAt) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Joined {formatRegistrationDate(member.createdAt)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {!isSelf && currentUser.role === 'admin' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isLastActiveAdmin || !adminProvisioningEnabled}
                      title={
                        isLastActiveAdmin
                          ? t.lastAdminProtected
                          : !adminProvisioningEnabled
                            ? adminProvisioningDisabledHint
                            : undefined
                      }
                      onClick={() => openConfirm('revoke_admin', member)}
                      className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Shield className="h-3.5 w-3.5 text-brand" />
                      <span>{t.makeSalesman}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isLastActiveAdmin || !adminProvisioningEnabled}
                      title={
                        isLastActiveAdmin
                          ? t.lastAdminProtected
                          : !adminProvisioningEnabled
                            ? adminProvisioningDisabledHint
                            : undefined
                      }
                      onClick={() => openConfirm(isActive ? 'suspend_user' : 'reactivate_user', member)}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed ${
                        isActive
                          ? 'border-line bg-surface text-ink hover:bg-danger-soft hover:text-danger hover:border-danger/30'
                          : 'border-ok/40 bg-ok-soft text-ok hover:opacity-90'
                      }`}
                    >
                      {isActive ? (
                        <UserX className="h-3.5 w-3.5 text-danger" />
                      ) : (
                        <UserCheck className="h-3.5 w-3.5 text-ok" />
                      )}
                      <span>{isActive ? t.suspendUser : t.reactivateUser}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Section 2: Field Salesmen & Team Directory (Scalable 10+ directory with tabs, search & pagination) */}
      <section aria-labelledby="salesmen-section-heading" className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 id="salesmen-section-heading" className="text-base font-bold text-ink">
              {t.salesmenSectionTitle}
            </h2>
            <p className="text-xs text-ink-muted">
              Supports 10+ field salesmen per organisation. Approve pending sign-ins before assigning routes or van stock.
            </p>
          </div>
          <div className="relative w-full sm:w-80">
            <Search className="h-4 w-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder={t.searchTeamPlaceholder}
              aria-label={t.searchTeamPlaceholder}
              data-testid="team-salesman-search"
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-line bg-surface text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand"
            />
          </div>
        </div>

        {/* Lifecycle Filter Tabs */}
        <div
          role="tablist"
          aria-label="Salesman account status filters"
          className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-surface-muted border border-line"
        >
          {salesmanTabs.map((tab) => {
            const active = salesmanTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`salesman-tab-${tab.key}`}
                onClick={() => handleSelectTab(tab.key)}
                className={`min-h-[40px] px-3 rounded-lg text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 ${
                  active
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <span className="truncate">{tab.label}</span>
                <span
                  className={`tabular-nums font-mono text-[11px] ${
                    tab.key === 'pending_approval' && tab.count > 0
                      ? 'text-warn font-bold'
                      : 'text-ink-muted'
                  }`}
                >
                  ({tab.count})
                </span>
              </button>
            );
          })}
        </div>

        {/* Salesman / Pending Rows */}
        <div
          data-testid="team-salesmen-section"
          className="rounded-2xl bg-surface border border-line divide-y divide-line overflow-hidden"
        >
          {paginatedSalesmen.items.length === 0 ? (
            <div className="p-8 text-center text-sm text-ink-muted" data-testid="team-salesmen-empty">
              {searchQuery.trim()
                ? `No team members match "${searchQuery.trim()}" in ${salesmanTabs.find((x) => x.key === salesmanTab)?.label}.`
                : `No team members in ${salesmanTabs.find((x) => x.key === salesmanTab)?.label}.`}
            </div>
          ) : (
            paginatedSalesmen.items.map((member) => {
              const status = resolveUserAccountStatus(member);
              const memberRoutes = summary.routesBySalesmanUid[member.uid] || [];
              const shopCount = shopCountsByUid[member.uid] || 0;
              const isUnassigned = member.role === 'pending';

              return (
                <div
                  key={member.uid}
                  data-testid={`team-member-${member.uid}`}
                  className="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="text-sm font-semibold text-ink truncate">
                        {member.displayName}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          status === 'active'
                            ? 'text-ok'
                            : status === 'pending_approval'
                              ? 'text-warn'
                              : 'text-danger'
                        }`}
                      >
                        ·{' '}
                        {status === 'active'
                          ? t.activeTab
                          : status === 'pending_approval'
                            ? isUnassigned
                              ? 'Pending Access (Unassigned)'
                              : t.pendingApprovalTab
                            : status === 'rejected'
                              ? t.rejectedTab
                              : t.suspendedTab}
                      </span>
                    </div>

                    <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="break-all">{member.email}</span>
                      {member.phone && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{member.phone}</span>
                        </>
                      )}
                      {!isUnassigned && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-ink">
                            <Route className="h-3 w-3 text-ink-muted shrink-0" aria-hidden="true" />
                            {memberRoutes.length > 0 ? (
                              <span className="tabular-nums">
                                {memberRoutes.length} {t.assignedRoutesLabel.toLowerCase()}
                                {memberRoutes.length <= 2
                                  ? ` (${memberRoutes.map((r) => r.name).join(', ')})`
                                  : ''}
                              </span>
                            ) : (
                              <span className="text-ink-muted">{t.unassignedLabel}</span>
                            )}
                          </span>
                        </>
                      )}
                      {member.assignedWarehouseId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-ink">Van: {member.assignedWarehouseId}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {shopCount} {t.shops.toLowerCase()}
                      </span>
                      {formatRegistrationDate(member.createdAt) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums" data-testid={`team-joined-${member.uid}`}>
                            Joined {formatRegistrationDate(member.createdAt)}
                          </span>
                        </>
                      )}
                    </div>

                    {status === 'rejected' && member.rejectionReason && (
                      <div className="text-xs text-danger">
                        Reason: {member.rejectionReason}
                      </div>
                    )}
                  </div>

                  {currentUser.role === 'admin' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {status === 'pending_approval' && (
                        <>
                          <button
                            type="button"
                            data-testid={`approve-salesman-${member.uid}`}
                            onClick={() => openConfirm('approve_salesman', member)}
                            className="min-h-[40px] px-3 rounded-xl border border-ok/40 bg-ok-soft text-ok text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            <span>{isUnassigned ? 'Assign Salesman' : t.approveUser}</span>
                          </button>
                          <button
                            type="button"
                            disabled={!adminProvisioningEnabled}
                            title={!adminProvisioningEnabled ? adminProvisioningDisabledHint : undefined}
                            data-testid={`make-admin-${member.uid}`}
                            onClick={() => openConfirm('make_admin', member)}
                            className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Shield className="h-3.5 w-3.5 text-brand" />
                            <span>{t.makeAdmin}</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`reject-salesman-${member.uid}`}
                            onClick={() => openConfirm('reject_salesman', member)}
                            className="min-h-[40px] px-3 rounded-xl border border-danger/30 bg-danger-soft text-danger text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            <span>{t.rejectUser}</span>
                          </button>
                        </>
                      )}

                      {status === 'active' && (
                        <>
                          <button
                            type="button"
                            disabled={!adminProvisioningEnabled}
                            title={!adminProvisioningEnabled ? adminProvisioningDisabledHint : undefined}
                            data-testid={`make-admin-${member.uid}`}
                            onClick={() => openConfirm('make_admin', member)}
                            className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            <Shield className="h-3.5 w-3.5 text-brand" />
                            <span>{t.makeAdmin}</span>
                          </button>
                          <button
                            type="button"
                            data-testid={`suspend-salesman-${member.uid}`}
                            onClick={() => openConfirm('suspend_user', member)}
                            className="min-h-[40px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-danger-soft hover:text-danger hover:border-danger/30 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <UserX className="h-3.5 w-3.5 text-danger" />
                            <span>{t.suspendUser}</span>
                          </button>
                        </>
                      )}

                      {(status === 'suspended' || status === 'rejected') && (
                        <button
                          type="button"
                          data-testid={`reactivate-salesman-${member.uid}`}
                          onClick={() => openConfirm('reactivate_user', member)}
                          className="min-h-[40px] px-3 rounded-xl border border-ok/40 bg-ok-soft text-ok text-xs font-semibold hover:opacity-90 transition-opacity inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <UserCheck className="h-3.5 w-3.5" />
                          <span>{isUnassigned ? 'Assign Salesman' : t.reactivateUser}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Pagination footer for 10+ salesmen */}
        {paginatedSalesmen.totalItems > 0 && (
          <div
            data-testid="team-salesmen-pagination"
            className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-ink-muted"
          >
            <span className="tabular-nums">
              Showing {paginatedSalesmen.startIndex}–{paginatedSalesmen.endIndex} of{' '}
              {paginatedSalesmen.totalItems} salesmen
            </span>
            {paginatedSalesmen.totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="team-page-prev"
                  disabled={paginatedSalesmen.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-ink font-semibold inline-flex items-center gap-1 hover:bg-surface-muted disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>{t.previousPage}</span>
                </button>
                <span className="font-mono tabular-nums text-ink px-1">
                  {paginatedSalesmen.page} / {paginatedSalesmen.totalPages}
                </span>
                <button
                  type="button"
                  data-testid="team-page-next"
                  disabled={paginatedSalesmen.page >= paginatedSalesmen.totalPages}
                  onClick={() => setPage((p) => Math.min(paginatedSalesmen.totalPages, p + 1))}
                  className="min-h-[38px] px-3 rounded-lg border border-line bg-surface text-ink font-semibold inline-flex items-center gap-1 hover:bg-surface-muted disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <span>{t.nextPage}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Confirmation Dialog — prevents accidental Admin promotions, revocations, approvals, or rejections */}
      {confirmAction && (() => {
        const copy = getConfirmCopy(confirmAction);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="team-confirm-title"
            data-testid="team-confirm-dialog"
            className="fixed inset-0 z-[1200] bg-ink/50 flex items-center justify-center p-4"
          >
            <div className="w-full max-w-md rounded-2xl bg-surface border border-line p-5 sm:p-6 space-y-4 shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div
                    className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
                      copy.tone === 'danger'
                        ? 'bg-danger-soft text-danger'
                        : copy.tone === 'ok'
                          ? 'bg-ok-soft text-ok'
                          : 'bg-brand-soft text-brand'
                    }`}
                  >
                    {copy.tone === 'danger' ? (
                      <AlertTriangle className="h-4.5 w-4.5" />
                    ) : (
                      <Shield className="h-4.5 w-4.5" />
                    )}
                  </div>
                  <h3 id="team-confirm-title" className="text-base font-bold text-ink">
                    {copy.title}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmAction(null)}
                  aria-label={t.teamConfirmCancel}
                  className="h-8 w-8 rounded-lg text-ink-muted hover:bg-surface-muted flex items-center justify-center"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl bg-canvas border border-line px-3.5 py-2.5 text-xs">
                <div className="font-semibold text-ink">{confirmAction.member.displayName}</div>
                <div className="text-ink-muted break-all">{confirmAction.member.email}</div>
              </div>

              <p className="text-xs text-ink-muted leading-relaxed">{copy.body}</p>

              {confirmAction.type === 'reject_salesman' && (
                <div className="space-y-1">
                  <label htmlFor="team-rejection-reason" className="block text-xs font-semibold text-ink">
                    Rejection note (optional)
                  </label>
                  <textarea
                    id="team-rejection-reason"
                    data-testid="team-rejection-reason-input"
                    rows={2}
                    maxLength={240}
                    value={rejectionReason}
                    onChange={(e) => setRejectionReason(e.target.value)}
                    placeholder={t.teamRejectionReasonPlaceholder}
                    className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-brand"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  data-testid="team-confirm-cancel"
                  onClick={() => setConfirmAction(null)}
                  className="min-h-[42px] px-4 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors"
                >
                  {t.teamConfirmCancel}
                </button>
                <button
                  type="button"
                  data-testid="team-confirm-proceed"
                  onClick={executeConfirm}
                  className={`min-h-[42px] px-4 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90 ${
                    copy.tone === 'danger'
                      ? 'bg-danger'
                      : copy.tone === 'ok'
                        ? 'bg-ok'
                        : 'bg-brand'
                  }`}
                >
                  {t.teamConfirmProceed}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
