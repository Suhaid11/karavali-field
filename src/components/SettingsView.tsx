import { useState } from 'react';
import { LogOut, Navigation, RefreshCw } from 'lucide-react';
import type { AppUser, AuthMode, LanguageCode, UserRole } from '../types';
import { LANGUAGE_OPTIONS, type Translations } from '../i18n/translations';
import type { GoogleMapsTravelMode } from '../utils/googleMapsNavigation';
import { loadNavTravelMode, saveNavTravelMode } from '../utils/teamManagement';
import { PWAInstallButton } from './PWAInstallButton';
import {
  SystemDiagnosticsPanel,
  type SystemDiagnosticsPanelProps,
} from './SystemDiagnosticsPanel';

interface SettingsViewProps {
  t: Translations;
  user: AppUser;
  authMode: AuthMode;
  lang: LanguageCode;
  isOnline: boolean;
  offlineQueueCount: number;
  organizationId: string;
  provisioning: SystemDiagnosticsPanelProps['provisioning'];
  collectionDiagnostics: SystemDiagnosticsPanelProps['collections'];
  onForceRefreshPermissions: SystemDiagnosticsPanelProps['onForceRefreshPermissions'];
  onRunServerReadCheck: SystemDiagnosticsPanelProps['onRunServerReadCheck'];
  onChangeLang: (lang: LanguageCode) => void;
  onSwitchPreviewRole: (role: UserRole) => void;
  onSyncOfflineQueue: () => void;
  onSignOut: () => void;
}

export function SettingsView({
  t,
  user,
  authMode,
  lang,
  isOnline,
  offlineQueueCount,
  organizationId,
  provisioning,
  collectionDiagnostics,
  onForceRefreshPermissions,
  onRunServerReadCheck,
  onChangeLang,
  onSwitchPreviewRole,
  onSyncOfflineQueue,
  onSignOut,
}: SettingsViewProps) {
  const [navTravelMode, setNavTravelMode] = useState<GoogleMapsTravelMode>(() => loadNavTravelMode());
  const handleSelectNavMode = (mode: GoogleMapsTravelMode) => {
    setNavTravelMode(saveNavTravelMode(mode));
  };

  const navModes: { value: GoogleMapsTravelMode; label: string }[] = [
    { value: 'driving', label: t.navModeDriving },
    { value: 'two-wheeler', label: t.navModeTwoWheeler },
    { value: 'walking', label: t.navModeWalking },
  ];

  const phases = [
    { label: t.phase1Label, status: t.phaseStatusActive, active: true },
    { label: t.phase2Label, status: t.phaseStatusActive, active: true },
    { label: t.phase3Label, status: t.phaseStatusActive, active: true },
    { label: t.phase4Label, status: t.phaseStatusReady, active: true },
    { label: t.phase5Label, status: t.phaseStatusActive, active: true },
  ];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      <h1 className="text-2xl font-bold text-ink">{t.settings}</h1>

      <section className="rounded-2xl bg-surface border border-line p-5 space-y-3">
        <div className="text-base font-bold text-ink">{user.displayName}</div>
        <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
          <span>{user.email}</span>
          <span aria-hidden="true">·</span>
          <span className="font-semibold text-brand">
            {user.role === 'admin' ? t.adminRole : t.salesmanRole}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-ink">{organizationId}</span>
          <span aria-hidden="true">·</span>
          <span>{isOnline ? t.onlineLabel : t.offlineLabel}</span>
          {authMode === 'preview' && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-warn">{t.previewBanner}</span>
            </>
          )}
        </div>

        {authMode === 'preview' && (
          <div className="pt-3 border-t border-line flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-ink">{t.switchRole}</span>
            <div className="flex items-center gap-1 p-1 rounded-xl bg-surface-muted" role="group" aria-label={t.switchRole}>
              <button
                type="button"
                onClick={() => onSwitchPreviewRole('admin')}
                className={`min-h-[38px] px-3.5 text-xs font-semibold rounded-lg transition-colors ${
                  user.role === 'admin' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.adminRole}
              </button>
              <button
                type="button"
                onClick={() => onSwitchPreviewRole('salesman')}
                className={`min-h-[38px] px-3.5 text-xs font-semibold rounded-lg transition-colors ${
                  user.role === 'salesman' ? 'bg-surface text-ink shadow-xs' : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.salesmanRole}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="rounded-2xl bg-surface border border-line p-5 space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.language}</h2>
        <div className="grid grid-cols-3 gap-2">
          {LANGUAGE_OPTIONS.map((option) => (
            <button
              key={option.code}
              type="button"
              onClick={() => onChangeLang(option.code)}
              className={`h-12 rounded-xl border text-sm font-semibold transition-colors ${
                lang === option.code
                  ? 'border-brand bg-brand-soft text-brand'
                  : 'border-line bg-surface text-ink hover:bg-surface-muted'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </section>

      <section className="rounded-2xl bg-surface border border-line p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Navigation className="h-4 w-4 text-brand shrink-0" aria-hidden="true" />
          <h2 className="text-sm font-bold text-ink">{t.navTravelModeTitle}</h2>
        </div>
        <div
          className="grid grid-cols-3 gap-2"
          role="group"
          aria-label={t.navTravelModeTitle}
          data-testid="nav-travel-mode-selector"
        >
          {navModes.map((mode) => (
            <button
              key={mode.value}
              type="button"
              data-testid={`nav-mode-${mode.value}`}
              aria-pressed={navTravelMode === mode.value}
              onClick={() => handleSelectNavMode(mode.value)}
              className={`h-11 rounded-xl border text-xs sm:text-sm font-semibold transition-colors ${
                navTravelMode === mode.value
                  ? 'border-brand bg-brand-soft text-brand'
                  : 'border-line bg-surface text-ink hover:bg-surface-muted'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
      </section>

      {user.role === 'admin' && (
        <SystemDiagnosticsPanel
          user={user}
          authMode={authMode}
          isOnline={isOnline}
          organizationId={organizationId}
          provisioning={provisioning}
          collections={collectionDiagnostics}
          onForceRefreshPermissions={onForceRefreshPermissions}
          onRunServerReadCheck={onRunServerReadCheck}
        />
      )}

      {offlineQueueCount > 0 && (
        <section className="rounded-2xl bg-surface border border-line p-5 flex items-center justify-between gap-4">
          <div>
            <div className="text-sm font-bold text-ink">{t.syncPending}</div>
            <div className="text-xs text-ink-muted tabular-nums mt-0.5">
              {offlineQueueCount} {t.shops.toLowerCase()}
            </div>
          </div>
          <button
            type="button"
            onClick={onSyncOfflineQueue}
            disabled={!isOnline}
            className="min-h-[44px] px-4 rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors inline-flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className="h-4 w-4" />
            <span>Sync</span>
          </button>
        </section>
      )}

      <section className="rounded-2xl bg-surface border border-line p-5 space-y-3">
        <h2 className="text-sm font-bold text-ink">{t.phasesTitle}</h2>
        <ul className="divide-y divide-line">
          {phases.map((phase) => (
            <li key={phase.label} className="py-2.5 flex items-center justify-between gap-3 text-sm">
              <span className={phase.active ? 'font-semibold text-ink' : 'text-ink-muted'}>
                {phase.label}
              </span>
              <span className={`text-xs shrink-0 ${phase.active ? 'font-semibold text-brand' : 'text-ink-muted'}`}>
                {phase.status}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-3">
        <PWAInstallButton t={t} />
        <button
          type="button"
          onClick={onSignOut}
          className="h-12 w-full rounded-xl border border-line bg-surface text-danger text-sm font-semibold hover:bg-danger-soft transition-colors flex items-center justify-center gap-2"
        >
          <LogOut className="h-4 w-4" />
          <span>{authMode === 'preview' ? t.exitPreview : t.signOut}</span>
        </button>
      </div>
    </div>
  );
}

