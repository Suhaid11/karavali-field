import { MapPin, ShieldCheck, Store } from 'lucide-react';
import type { LanguageCode } from '../types';
import { LANGUAGE_OPTIONS, type Translations } from '../i18n/translations';
import { PWAInstallButton } from './PWAInstallButton';
import { KaravaliFieldMark } from './KaravaliFieldLogo';

interface LoginViewProps {
  t: Translations;
  lang: LanguageCode;
  onChangeLang: (lang: LanguageCode) => void;
  onGoogleSignIn: () => void;
  onStartPreview: () => void;
  signingIn: boolean;
  errorMessage: string | null;
}

export function LoginView({
  t,
  lang,
  onChangeLang,
  onGoogleSignIn,
  onStartPreview,
  signingIn,
  errorMessage,
}: LoginViewProps) {
  return (
    <div className="min-h-dvh bg-canvas flex flex-col">
      <header className="h-14 px-4 sm:px-8 flex items-center justify-between border-b border-line bg-surface">
        <div className="flex items-center gap-2.5 shrink-0">
          <KaravaliFieldMark className="h-8 w-8 shrink-0" />
          <span className="font-display font-extrabold text-lg tracking-tight text-brand-dark whitespace-nowrap">
            {t.appName}
          </span>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-surface-muted" role="group" aria-label={t.language}>
          {LANGUAGE_OPTIONS.map((option) => (
            <button
              key={option.code}
              type="button"
              onClick={() => onChangeLang(option.code)}
              className={`min-h-[34px] px-2.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                lang === option.code
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-5 sm:p-10">
        <div className="w-full max-w-4xl grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-brand">
              <span className="inline-block h-2 w-6 rounded-sm bg-[#FACC15]" aria-hidden="true" />
              <span>{t.tagline}</span>
            </div>
            <h1 className="text-3xl sm:text-4xl font-extrabold text-brand-dark tracking-tight leading-tight">
              {t.signInTitle}
            </h1>
            <p className="text-base text-ink-muted leading-relaxed max-w-xl">
              {t.signInSubtitle}
            </p>

            <div className="grid sm:grid-cols-3 gap-4 pt-3 border-t border-line">
              <div className="space-y-1.5">
                <MapPin className="h-5 w-5 text-brand" />
                <div className="text-sm font-bold text-ink">{t.loginMapTitle}</div>
                <div className="text-xs text-ink-muted leading-relaxed">
                  {t.loginMapDesc}
                </div>
              </div>
              <div className="space-y-1.5">
                <ShieldCheck className="h-5 w-5 text-brand" />
                <div className="text-sm font-bold text-ink">Role-based access</div>
                <div className="text-xs text-ink-muted leading-relaxed">
                  Admins share full organisation data. Salesmen add active shops directly to their assigned routes.
                </div>
              </div>
              <div className="space-y-1.5">
                <Store className="h-5 w-5 text-brand" />
                <div className="text-sm font-bold text-ink">Sunlight-ready PWA</div>
                <div className="text-xs text-ink-muted leading-relaxed">
                  Offline-ready for Bengaluru traffic in English, Kannada, and Hindi.
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <div className="rounded-2xl bg-surface border border-line p-6 sm:p-7 space-y-4 shadow-sm">
              <button
                type="button"
                onClick={onGoogleSignIn}
                disabled={signingIn}
                className="h-12 w-full rounded-xl bg-brand text-white text-sm font-bold hover:bg-brand-hover active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 disabled:opacity-60"
              >
                <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#FFFFFF" d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z" />
                </svg>
                <span>{signingIn ? '...' : t.signInGoogle}</span>
              </button>

              {errorMessage && (
                <div className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-xs text-danger font-medium" role="alert">
                  {errorMessage}
                </div>
              )}

              <div className="relative py-1 flex items-center">
                <div className="flex-1 border-t border-line" />
                <span className="px-3 text-xs text-ink-muted">or</span>
                <div className="flex-1 border-t border-line" />
              </div>

              <button
                type="button"
                onClick={onStartPreview}
                className="h-12 w-full rounded-xl border border-line bg-surface text-ink text-sm font-bold hover:bg-surface-muted transition-colors"
              >
                {t.tryPreview}
              </button>

              <p className="text-xs text-ink-muted leading-relaxed text-center">
                {t.previewNote}
              </p>

              <PWAInstallButton t={t} />
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
