import { useState } from 'react';
import { Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import type { Translations } from '../i18n/translations';

interface PWAInstallButtonProps {
  t: Translations;
  compact?: boolean;
}

export function PWAInstallButton({ t, compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center justify-center gap-2 rounded-xl bg-brand text-white font-semibold hover:bg-brand-hover transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'min-h-[44px] px-3 text-sm' : 'h-12 w-full px-4 text-sm'
        }`}
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{t.installApp}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex items-center justify-center gap-2 rounded-xl border border-line bg-surface text-ink font-semibold hover:bg-surface-muted transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'min-h-[44px] px-3 text-sm' : 'h-12 w-full px-4 text-sm'
          }`}
        >
          <Download className="h-4 w-4 shrink-0" />
          <span>{t.installOnIOS}</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[1200] flex items-end sm:items-center justify-center bg-ink/40 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
          >
            <div className="w-full max-w-sm rounded-2xl bg-surface border border-line p-6">
              <h2 id="ios-install-title" className="text-lg font-bold text-ink">
                {t.iosGuideTitle}
              </h2>
              <ol className="mt-3 space-y-2 text-sm text-ink-muted list-decimal list-inside leading-relaxed">
                <li>{t.iosGuideStep1}</li>
                <li>{t.iosGuideStep2}</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 h-12 w-full rounded-xl bg-brand text-white text-sm font-semibold hover:bg-brand-hover transition-colors"
              >
                {t.close}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
