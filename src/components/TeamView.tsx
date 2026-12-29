import { Shield, UserCheck, UserX } from 'lucide-react';
import type { AppUser, UserRole } from '../types';
import type { Translations } from '../i18n/translations';

interface TeamViewProps {
  t: Translations;
  currentUser: AppUser;
  users: AppUser[];
  shopCountsByUid: Record<string, number>;
  onUpdateRole: (uid: string, role: UserRole) => void;
  onToggleActive: (uid: string, active: boolean) => void;
}

export function TeamView({
  t,
  currentUser,
  users,
  shopCountsByUid,
  onUpdateRole,
  onToggleActive,
}: TeamViewProps) {
  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-ink">{t.teamTitle}</h1>
        <p className="mt-1 text-sm text-ink-muted leading-relaxed">{t.teamSubtitle}</p>
      </div>

      <div className="rounded-2xl bg-surface border border-line divide-y divide-line overflow-hidden">
        {users.map((member) => {
          const isSelf = member.uid === currentUser.uid;
          const shopCount = shopCountsByUid[member.uid] || 0;
          return (
            <div
              key={member.uid}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-base font-semibold text-ink truncate">
                    {member.displayName}
                  </span>
                  {isSelf && (
                    <span className="text-xs font-medium text-brand">· {t.you}</span>
                  )}
                </div>
                <div className="mt-1 text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>{member.email}</span>
                  {member.phone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{member.phone}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className={member.role === 'admin' ? 'font-semibold text-brand' : 'font-medium text-ink'}>
                    {member.role === 'admin' ? t.adminRole : t.salesmanRole}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className={member.active ? 'text-ok font-medium' : 'text-warn font-semibold'}>
                    {member.active ? t.active : t.pendingApprovalStatus}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {shopCount} {t.shops.toLowerCase()}
                  </span>
                </div>
              </div>

              {!isSelf && currentUser.role === 'admin' && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateRole(member.uid, member.role === 'admin' ? 'salesman' : 'admin')
                    }
                    className="min-h-[42px] px-3 rounded-xl border border-line bg-surface text-xs font-semibold text-ink hover:bg-surface-muted transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Shield className="h-3.5 w-3.5 text-brand" />
                    <span>{member.role === 'admin' ? t.makeSalesman : t.makeAdmin}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleActive(member.uid, !member.active)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                      member.active
                        ? 'border-line bg-surface text-ink hover:bg-danger-soft hover:text-danger hover:border-danger/30'
                        : 'border-ok/40 bg-ok-soft text-ok hover:opacity-90'
                    }`}
                  >
                    {member.active ? (
                      <UserX className="h-3.5 w-3.5 text-danger" />
                    ) : (
                      <UserCheck className="h-3.5 w-3.5 text-ok" />
                    )}
                    <span>{member.active ? t.disableUser : t.approveUser}</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
